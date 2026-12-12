// A rota é precificada uma vez por malha e regime. O sorteio determina o
// quanto de cada rota é servido. Não acionamos a âncora contábil da Fase 2.
import { calculatePhysicalCosts } from './physical-cost-engine.js';
import { calculateInventoryCost } from '../core/model-configuration.js';
import { runTaxCalculation } from '../core/tax/tax-orchestrator.js';

function revenue(flows) {
  return flows.reduce(
    (sum, f) =>
      sum + (f.destination_uf ? Math.max(0, Number(f.annual_revenue ?? f.revenue ?? 0)) : 0),
    0
  );
}

export function preparePairedCosts({ companyId, scenario, baselineBundle, templates }) {
  const changes = { ...scenario.changes, demand_multiplier: 1, freight_multiplier: 1 };
  const unitScenario = { ...scenario, changes };
  const costs = baselineBundle.costs.costs;
  if (
    [costs.inventory_cost, costs.storage_cost].some(
      (v) => v == null || !Number.isFinite(Number(v)) || Number(v) < 0
    )
  )
    throw new Error('Faltam custos válidos de estoque ou armazenagem.');
  // CIF por faixa muda de preço com o peso da remessa. As bases atuais
  // não contêm esse peso na Empresa 2. Não linearizar novas bases por engano.
  if (
    companyId === 'empresa2' &&
    templates.some((f) => Number(f.annual_weight_kg ?? f.weight_kg) > 0)
  )
    throw new Error(
      'Peso CIF disponível. Recalcule por faixa de remessa antes de usar a análise pareada.'
    );
  const physical = calculatePhysicalCosts({
    companyId,
    scenario: unitScenario,
    baselineBundle,
    rebuilt: { flows: templates },
  });
  if (physical.calculation_method === 'heuristic_fallback')
    throw new Error('Nenhuma rota pôde ser precificada individualmente.');
  // A taxa de referência é imposto-base / receita-base. Templates enumeram
  // alternativas mutuamente exclusivas e não constituem uma nova receita.
  const baseTax = baselineBundle.tax_results?.tax_results || costs;
  const baseRevenue = revenue(baselineBundle.flows);
  if (!(baseRevenue > 0) && changes.tax_mode !== 'disabled')
    throw new Error('Receita de referência ausente para o cálculo fiscal.');
  const tax = runTaxCalculation({
    scenario: unitScenario,
    baselineBundle,
    flows: templates,
    baseTaxBlock: {
      ...baseTax,
      total_tax_impact:
        baseRevenue > 0
          ? (Number(baseTax.total_tax_impact ?? 0) * revenue(templates)) / baseRevenue
          : 0,
    },
    demandMultiplier: 1,
    taxMode: changes.tax_mode,
    taxRegime: changes.tax_regime,
  });
  const taxById = new Map(tax.flow_breakdown.map((row) => [row.flow_id, row.total_tax]));
  const logistics = new Map(physical.flow_cost_detail.map((row) => [row.flow_id, row]));
  const rates = new Map();
  for (const f of templates) {
    const row = logistics.get(f.flow_id);
    const taxCost =
      taxById.get(f.flow_id) ?? (tax.tax_mode === 'disabled' || !revenue([f]) ? 0 : null);
    if (
      !row ||
      !f.flow_id ||
      rates.has(f.flow_id) ||
      !Number.isFinite(taxCost) ||
      !Number.isFinite(row.transfer_cost + row.distribution_cost) ||
      ['missing_rate', 'missing_cif_row', 'zero_rate'].includes(row.method ?? row.dist_method)
    )
      throw new Error('Fluxo sem identificador único, tarifa ou vínculo fiscal para a simulação.');
    rates.set(f.flow_id, {
      distribution: row.distribution_cost,
      transfer: row.transfer_cost,
      tax: taxCost,
    });
  }
  return {
    diagnostics: {
      route_count: rates.size,
      methods: physical.diagnostics.flow_method_counts,
      transfer_methods: physical.diagnostics.transfer_method_counts,
      tax_regime: tax.tax_regime,
      tax_matches: tax.tax_input_match_summary ?? null,
      fiscal_coverage_limited: tax.tax_coverage?.coverage_limited ?? null,
      storage_annual: physical.storage_cost,
    },
    // Cada montante tem unidade R$/ano ao ritmo do mês, antes de somar 1/12.
    price({ flows, servedRatio }, inputs) {
      let distribution = 0,
        transfer = 0,
        tax = 0;
      for (const f of flows) {
        const rate = rates.get(f.flow_id);
        if (!rate || !(f.scale >= 0) || !Number.isFinite(f.scale))
          throw new Error('Escala ou rota de atendimento inválida.');
        distribution += rate.distribution * f.scale;
        transfer += rate.transfer * f.scale;
        tax += rate.tax * f.scale;
      }
      const inventory = calculateInventoryCost({
        baseInventoryCost: costs.inventory_cost,
        demandMultiplier: servedRatio,
        inventoryDays: inputs.inventory_days,
        wacc: inputs.wacc,
      });
      const components = {
        distribution: distribution * inputs.freight_multiplier,
        transfer: transfer * inputs.freight_multiplier,
        storage: physical.storage_cost,
        inventory,
        tax: tax * inputs.tax_multiplier,
      };
      const total = Object.values(components).reduce((a, b) => a + b, 0);
      if (!Number.isFinite(total) || !Number.isFinite(servedRatio) || servedRatio < 0)
        throw new Error('Custo ou volume de atendimento inválido.');
      return { total, components };
    },
  };
}

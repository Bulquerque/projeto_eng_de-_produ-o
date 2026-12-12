// A rota é precificada uma vez por malha e regime. O sorteio determina o
// quanto de cada rota é servido. Não acionamos a âncora contábil da Fase 2.
import { calculatePhysicalCosts } from './physical-cost-engine.js';
import { calculateInventoryCost } from '../core/model-configuration.js';
import { runTaxCalculation } from '../core/tax/tax-orchestrator.js';
import {
  storageVariable,
  storageByCdCost,
  inventoryMerchandiseBasis,
  resolveLogisticsRate,
  logisticsDiagnostics,
} from './paired-logistics.js';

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
    changes.distribution_fraction != null &&
    (!Number.isFinite(Number(changes.distribution_fraction)) ||
      Number(changes.distribution_fraction) < 0 ||
      Number(changes.distribution_fraction) > 1)
  )
    throw new Error('distribution_fraction deve estar entre 0 e 1.');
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
  // Rateio exploratório. O fixo médio desaparece com o CD. O variável
  // acompanha somente as unidades movimentadas nos CDs, inclusive após realocação.
  if (changes.fixed_share != null) {
    const retail = companyId === 'empresa1';
    const load = baselineBundle.flows
      .filter(
        (f) =>
          !['factory_to_cd', 'factory_to_destination'].includes(f.flow_type) &&
          ![1001, 3001].includes(Number(f.origin_code))
      )
      .reduce((sum, f) => sum + (retail ? f.annual_weight_kg : (f.annual_revenue ?? f.revenue)), 0);
    if (!(load > 0)) throw Error('Falta volume para ratear a armazenagem.');
    const tariff = {
      fixed_monthly:
        (costs.storage_cost * changes.fixed_share) / (12 * baselineBundle.model.active_cds.length),
      [retail ? 'variable_per_kg' : 'variable_per_brl']:
        (costs.storage_cost * (1 - changes.fixed_share)) / load,
    };
    changes.storage_by_cd = Object.fromEntries(changes.active_cds.map((cd) => [cd, tariff]));
  }
  const explicitStorage = storageByCdCost({
    companyId,
    flows: [],
    changes,
    fallback: physical.storage_cost,
  });
  const inventoryBasis = inventoryMerchandiseBasis(
    changes,
    costs.inventory_cost,
    revenue(baselineBundle.flows)
  );
  const rates = new Map();
  const viaCd = (f) =>
    f.flow_type !== 'factory_to_cd' &&
    f.flow_type !== 'factory_to_destination' &&
    ![1001, 3001].includes(Number(f.origin_code));
  const viaRevenue = revenue(baselineBundle.flows.filter(viaCd));
  if (changes.freight_budget) {
    if (
      !(viaRevenue > 0 && baseRevenue > 0) ||
      ![costs.distribution_cost, costs.transfer_cost].every((v) => Number.isFinite(v) && v >= 0)
    )
      throw Error('Orçamento de frete ou base de rateio ausente.');
    changes.distribution_fraction = costs.distribution_cost / baseRevenue;
  }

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
      ...resolveLogisticsRate(f, row, changes),
      ...(changes.freight_budget
        ? { transfer: viaCd(f) ? (costs.transfer_cost * revenue([f])) / viaRevenue : 0 }
        : {}),
      storage: storageVariable(f, changes),
      tax: taxCost,
    });
  }
  return {
    diagnostics: {
      route_count: rates.size,
      freight_budget: changes.freight_budget
        ? {
            distribution_per_brl: changes.distribution_fraction,
            transfer_per_brl_via_cd: costs.transfer_cost / viaRevenue,
          }
        : null,
      methods: physical.diagnostics.flow_method_counts,
      transfer_methods: changes.transfer_rates
        ? { explicit: rates.size }
        : physical.diagnostics.transfer_method_counts,
      transfer_excluded: companyId === 'empresa1' && !changes.transfer_rates,
      tax_regime: tax.tax_regime,
      es_origin_templates: templates.filter((t) => t.origin_uf === 'ES').length,
      transfer_overrides: [...rates.values()].filter((v) => v.explicit_transfer).length,
      tax_matches: tax.tax_input_match_summary ?? null,
      fiscal_coverage_limited: tax.tax_coverage?.coverage_limited ?? null,
      storage_annual_fixed: explicitStorage.cost,
      inventory_method: inventoryBasis.method,
      storage_method:
        changes.fixed_share != null ? 'aggregate_fixed_share' : explicitStorage.method,
      logistics: logisticsDiagnostics(physical.flow_cost_detail),
      storage_warnings: explicitStorage.warnings,
      reconstruction: (() => {
        const baseFlows = baselineBundle.flows;
        const observed = new Map(
          baseFlows
            .filter(
              (f) =>
                f.flow_id != null && Number.isFinite(f.distribution_cost) && f.distribution_cost > 0
            )
            .map((f) => [f.flow_id, f.distribution_cost])
        );
        const errors = [];
        for (const t of templates) {
          const actual = observed.get(t.reference_flow_id);
          if (t.reallocation_status === 'unchanged' && actual && companyId === 'empresa1')
            errors.push(Math.abs(rates.get(t.flow_id).distribution - actual) / actual);
        }
        return {
          same_cd_flow_count: errors.length,
          distribution_mape_pct: errors.length
            ? (100 * errors.reduce((a, b) => a + b, 0)) / errors.length
            : null,
          excluded_flow_count: baseFlows.length - errors.length,
        };
      })(),
    },
    // Cada montante tem unidade R$/ano ao ritmo do mês, antes de somar 1/12.
    price({ flows, servedRatio }, inputs) {
      let storage = explicitStorage.cost,
        distribution = 0,
        transfer = 0,
        tax = 0;
      for (const f of flows) {
        const rate = rates.get(f.flow_id);
        if (!rate || !(f.scale >= 0) || !Number.isFinite(f.scale))
          throw new Error('Escala ou rota de atendimento inválida.');
        storage += rate.storage * f.scale;
        distribution += rate.distribution * f.scale;
        transfer += rate.transfer * f.scale;
        tax += rate.tax * f.scale;
      }
      const inventory =
        inventoryBasis.cmv == null
          ? calculateInventoryCost({
              baseInventoryCost: inventoryBasis.legacyCost,
              demandMultiplier: servedRatio,
              inventoryDays: inputs.inventory_days,
              wacc: inputs.wacc,
            })
          : ((inventoryBasis.cmv * servedRatio * inputs.inventory_days) / 365) * inputs.wacc;
      const components = {
        distribution: distribution * inputs.freight_multiplier,
        transfer: transfer * inputs.freight_multiplier,
        storage: storage * (inputs.storage_multiplier ?? 1),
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

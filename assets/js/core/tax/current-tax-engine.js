import { groupBy, safeNumber } from '../common.js';
import { TAX_HEURISTIC_DEFAULTS } from '../model-configuration.js';

function normalizeText(value) {
  return String(value ?? '')
    .trim()
    .toUpperCase();
}

function normalizeTaxRate(value) {
  const numeric = safeNumber(value, 0);
  return numeric > 1 ? numeric / 100 : numeric;
}

function firstValue(row, keys) {
  for (const key of keys) {
    if (row?.[key] !== undefined && row?.[key] !== null && row?.[key] !== '') return row[key];
  }
  return null;
}

function observedRate(row) {
  const direct = safeNumber(
    firstValue(row, [
      'Alq ICMS - Original',
      'alq_icms_original',
      'Alq ICMS Efetiva',
      'alq_icms_efetiva',
      'aliquota_icms_interestadual_base',
    ]),
    0
  );
  if (direct > 0) return normalizeTaxRate(direct);
  const taxValue = safeNumber(firstValue(row, ['Vlr ICMS - Original', 'vlr_icms_original']), 0);
  const revenue = safeNumber(
    firstValue(row, ['Receita Líquida', 'receita_liquida', 'Vlr. Total SD2']),
    0
  );
  return taxValue > 0 && revenue > 0 ? normalizeTaxRate(taxValue / revenue) : 0;
}

function componentValue(row, keys) {
  const value = firstValue(row, keys);
  if (value === null) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function currentTaxComponents(row) {
  return {
    icms: componentValue(row, ['Vlr ICMS - Original', 'vlr_icms_original', 'icms_value']),
    icms_st: componentValue(row, ['Vlr ICMS-ST', 'vlr_icms_st', 'icms_st_value']),
    ipi: componentValue(row, ['Vlr IPI', 'vlr_ipi', 'ipi_value']),
    pis: componentValue(row, ['Vlr PIS', 'vlr_pis', 'pis_value']),
    cofins: componentValue(row, ['Vlr COFINS', 'vlr_cofins', 'cofins_value']),
    iss: componentValue(row, ['Vlr ISS', 'vlr_iss', 'iss_value']),
  };
}

function buildObservedTaxIndex(taxData) {
  const exact = new Map();
  const byDestination = new Map(),
    lanes = new Map();
  for (const row of taxData || []) {
    const destination = normalizeText(firstValue(row, ['UF_DESTINO', 'UF Destino']));
    const origin = normalizeText(firstValue(row, ['UF_ORIGEM', 'UF Origem']));
    const category = normalizeText(firstValue(row, ['CATEGORIA_NCM', 'Categoria NCM']));
    const rate = observedRate(row);
    if (!destination || !(rate > 0)) continue;
    const weightedRevenue = safeNumber(
      firstValue(row, ['Receita Líquida', 'receita_liquida', 'Vlr. Total SD2']),
      0
    );
    const entry = { rate, weight: Math.max(weightedRevenue, 1) };
    const laneKey = origin + '|' + destination;
    if (origin) lanes.set(laneKey, [...(lanes.get(laneKey) || []), entry]);
    const exactKey = `${origin}|${destination}|${category}`;
    exact.set(exactKey, [...(exact.get(exactKey) || []), entry]);
    byDestination.set(destination, [...(byDestination.get(destination) || []), entry]);
  }
  const weightedRate = (rows) => {
    if (!rows?.length) return null;
    const totalWeight = rows.reduce((sum, row) => sum + row.weight, 0);
    return totalWeight > 0
      ? rows.reduce((sum, row) => sum + row.rate * row.weight, 0) / totalWeight
      : null;
  };
  return { exact, lanes, byDestination, weightedRate };
}

export function calculateCurrentTax({
  fiscalFlows = [],
  baseTaxBlock = {},
  demandMultiplier = 1,
  baselineBundle = {},
  esOriginIncentive = null,
} = {}) {
  const totalTax = safeNumber(baseTaxBlock.total_tax_impact, 0);
  const totalRevenue = fiscalFlows.reduce((sum, flow) => sum + safeNumber(flow.gross_revenue), 0);
  const isEmpresa1 = baselineBundle?.model?.company_id === 'empresa1';
  const referenceRateReconciled = totalRevenue > 0 && totalTax > 0;
  const referenceRate = referenceRateReconciled
    ? totalTax / totalRevenue
    : TAX_HEURISTIC_DEFAULTS.prosthesis_sales_tax_proxy;

  const taxData = baselineBundle?.core_data?.tax_data || [];
  const hasDetailedTax = Array.isArray(taxData) && taxData.length > 0;
  const observedIndex = buildObservedTaxIndex(hasDetailedTax ? taxData : []);
  const matchCounts = { exact: 0, origin_destination_proxy: 0, destination_proxy: 0, fallback: 0 };

  const flowBreakdown = fiscalFlows.map((flow) => {
    const grossRevenue = safeNumber(flow.gross_revenue);
    let current = 0;

    let source = 'parametric_reference_rate';
    let appliedRate = referenceRate;

    if (isEmpresa1 && hasDetailedTax) {
      const originUf = String(flow.origin_uf || '')
        .trim()
        .toUpperCase();
      const destUf = String(flow.destination_uf || '')
        .trim()
        .toUpperCase();
      const match = taxData.find(
        (row) =>
          normalizeText(firstValue(row, ['UF_ORIGEM', 'uf_origem', 'UF Origem'])) === originUf &&
          normalizeText(firstValue(row, ['UF_DESTINO', 'uf_destino', 'UF Destino'])) === destUf
      );
      const observed = match ? observedRate(match) : 0;
      if (observed > 0) {
        appliedRate = observed;
        source = 'observed_origin_destination';
        matchCounts.exact += 1;
      } else {
        source = 'parametric_reference_rate';
        matchCounts.fallback += 1;
      }
    } else if (hasDetailedTax) {
      const origin = normalizeText(flow.origin_uf);
      const destination = normalizeText(flow.destination_uf);
      const category = normalizeText(flow.fiscal_category);
      const exactRows =
        origin && destination && category
          ? observedIndex.exact.get(`${origin}|${destination}|${category}`)
          : null;
      const exactRate = observedIndex.weightedRate(exactRows);
      const laneRate = observedIndex.weightedRate(
        observedIndex.lanes.get(origin + '|' + destination)
      );
      const destinationRate = observedIndex.weightedRate(
        observedIndex.byDestination.get(destination)
      );
      if (exactRate != null) {
        appliedRate = exactRate;
        source = 'observed_origin_destination_category';
        matchCounts.exact += 1;
      } else if (laneRate != null) {
        appliedRate = laneRate;
        source = 'observed_origin_destination_proxy';
        matchCounts.origin_destination_proxy++;
      } else if (destinationRate != null) {
        appliedRate = destinationRate;
        source = 'observed_destination_proxy';
        matchCounts.destination_proxy += 1;
      } else {
        matchCounts.fallback += 1;
      }
    } else {
      matchCounts.fallback += 1;
    }
    const incentiveRate =
      esOriginIncentive?.enabled === true && normalizeText(flow.origin_uf) === 'ES'
        ? safeNumber(esOriginIncentive.rate_reduction, 0)
        : 0;
    current =
      grossRevenue *
      appliedRate *
      (1 - Math.max(0, Math.min(1, incentiveRate))) *
      safeNumber(demandMultiplier, 1);
    const sourceRow = taxData.find(
      (row) =>
        normalizeText(firstValue(row, ['UF_ORIGEM', 'uf_origem', 'UF Origem'])) ===
          normalizeText(flow.origin_uf) &&
        normalizeText(firstValue(row, ['UF_DESTINO', 'uf_destino', 'UF Destino'])) ===
          normalizeText(flow.destination_uf)
    );
    const components = sourceRow ? currentTaxComponents(sourceRow) : {};
    const componentCount = Object.values(components).filter((value) => value != null).length;
    return {
      flow_id: flow.flow_id,
      destination_uf: flow.destination_uf,
      fiscal_category: flow.fiscal_category,
      current_tax: current,
      total_tax: current,
      tax_rate: appliedRate,
      origin_incentive_applied: incentiveRate > 0,
      origin_incentive_rate_reduction: incentiveRate,
      tax_input_source: source,
      tax_input_confidence: source.startsWith('observed_')
        ? isEmpresa1
          ? 'external_official_reference'
          : 'observed_tenant'
        : referenceRateReconciled
          ? 'reconciled_baseline_parameter'
          : 'default_parameter',
      current_tax_components: components,
      current_tax_component_coverage: componentCount,
      current_tax_calculation_method: 'effective_rate_aggregate',
    };
  });
  const totalCurrentTax = flowBreakdown.reduce((sum, row) => sum + safeNumber(row.current_tax), 0);
  const byDestination = groupBy(flowBreakdown, (row) => row.destination_uf);
  const byCategory = groupBy(flowBreakdown, (row) => row.fiscal_category);
  return {
    total_current_tax: totalCurrentTax,
    total_tax: totalCurrentTax,
    flow_breakdown: flowBreakdown,
    tax_breakdown_by_destination_uf: Object.fromEntries(
      Object.entries(byDestination).map(([key, rows]) => [
        key,
        rows.reduce((sum, row) => sum + safeNumber(row.current_tax), 0),
      ])
    ),
    tax_breakdown_by_fiscal_category: Object.fromEntries(
      Object.entries(byCategory).map(([key, rows]) => [
        key,
        rows.reduce((sum, row) => sum + safeNumber(row.current_tax), 0),
      ])
    ),
    tax_breakdown_by_component: {
      current_tax: totalCurrentTax,
      cbs_total: 0,
      ibs_total: 0,
      selective_tax_total: 0,
      credits_total: 0,
    },
    current_tax_components: Object.fromEntries(
      ['icms', 'icms_st', 'ipi', 'pis', 'cofins', 'iss'].map((component) => {
        const values = flowBreakdown
          .map((row) => row.current_tax_components?.[component])
          .filter((value) => value != null);
        return [
          component,
          {
            total: values.reduce((sum, value) => sum + value, 0),
            observed_flow_count: values.length,
          },
        ];
      })
    ),
    current_tax_component_status:
      'components_are_reported_when_present_but_total_current_tax_remains_effective_rate_aggregate',
    tax_input_match_summary: {
      ...matchCounts,
      observed_flow_count:
        matchCounts.exact + matchCounts.origin_destination_proxy + matchCounts.destination_proxy,
      fallback_flow_count: matchCounts.fallback,
      reference_rate: referenceRate,
      reference_rate_source: referenceRateReconciled
        ? 'reconciled_baseline_tax_over_revenue'
        : TAX_HEURISTIC_DEFAULTS.prosthesis_sales_tax_source,
    },
  };
}

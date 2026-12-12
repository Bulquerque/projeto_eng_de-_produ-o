import { safeNumber } from '../core/common.js';

export function scoreScenarios({ companyId, objective, normalizedMetrics = [] }) {
  const weights = { ...(objective?.weights || {}) };
  for (const key of Object.keys(weights)) if (!(safeNumber(weights[key]) > 0)) delete weights[key];
  // total_cost already includes tax; avoid counting that same cost a second time.
  if (safeNumber(weights.total_cost) > 0 && safeNumber(weights.tax_impact) > 0)
    delete weights.tax_impact;
  // The current quality evaluator derives risk_level directly from quality_score.
  if (safeNumber(weights.service_quality) > 0 && safeNumber(weights.operational_risk) > 0)
    delete weights.operational_risk;
  const remainingTotal = Object.values(weights).reduce(
    (sum, weight) => sum + safeNumber(weight),
    0
  );
  if (remainingTotal > 0) {
    for (const metric of Object.keys(weights))
      weights[metric] = safeNumber(weights[metric]) / remainingTotal;
  }
  const warnings = [];
  const invalidRows = normalizedMetrics.filter((row) =>
    Object.keys(weights).some((metric) => !Number.isFinite(row[`${metric}_score`]))
  );
  const validRows = normalizedMetrics.filter((row) => !invalidRows.includes(row));
  if (invalidRows.length)
    warnings.push(`${invalidRows.length} cenário(s) ignorado(s) por métricas inválidas.`);
  let sharedRank = 0;
  const scored_scenarios = validRows
    .map((row) => {
      const score_components = {};
      let final = 0;
      for (const [metric, weight] of Object.entries(weights)) {
        const component = safeNumber(row[`${metric}_score`]) * safeNumber(weight);
        score_components[metric] = component;
        final += component;
      }
      return {
        scenario_id: row.scenario_id,
        scenario_name: row.scenario_name,
        company_id: companyId,
        final_score: final,
        score_components,
        rank: null,
      };
    })
    .sort((a, b) => b.final_score - a.final_score)
    .map((record, index, rows) => {
      if (index === 0 || rows[index - 1].final_score !== record.final_score) sharedRank = index + 1;
      return { ...record, rank: sharedRank };
    });
  if (!scored_scenarios.length) warnings.push('Nenhum cenário para ranquear.');
  return { company_id: companyId, scored_scenarios, warnings, errors: [] };
}
export function getBestScenario(scored) {
  return (scored?.scored_scenarios || [])[0] || null;
}

import { normalizeMetrics } from './metric-normalizer.js';
import { scoreScenarios } from './scenario-scoring.js';

/** Pure ranking for independently simulated alternatives (e.g. paired mesh runs).
 * Rows must contain actual simulated metrics; default criteria are cost, service and risk.
 */
export function rankSimulatedScenarios({
  scenarios = [],
  weights = { total_cost: 1 / 3, service_quality: 1 / 3, overload: 1 / 3 },
  metricDirections = {
    total_cost: 'lower_is_better',
    service_quality: 'higher_is_better',
    overload: 'lower_is_better',
  },
  companyId,
} = {}) {
  const selectedMetrics = Object.keys(weights || {}).filter(
    (metric) => Number(weights[metric]) > 0
  );
  const invalidScenarios = scenarios.filter((row) =>
    selectedMetrics.some(
      (metric) => typeof row?.[metric] !== 'number' || !Number.isFinite(row[metric])
    )
  );
  const validScenarios = scenarios.filter((row) => !invalidScenarios.includes(row));
  const normalized = normalizeMetrics({
    companyId,
    scenarioMetrics: validScenarios,
    metricDirections,
  });
  const scored = scoreScenarios({
    companyId,
    objective: { weights },
    normalizedMetrics: normalized.normalized_metrics,
  });
  return {
    ranked_scenarios: scored.scored_scenarios,
    minmax: normalized.minmax,
    warnings: [...normalized.warnings, ...scored.warnings],
    errors: invalidScenarios.map(
      (row) => `Métricas inválidas no cenário ${row.scenario_id || '(sem id)'}.`
    ),
  };
}

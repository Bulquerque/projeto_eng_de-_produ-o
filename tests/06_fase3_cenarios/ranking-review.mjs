import assert from 'node:assert/strict';
import { scoreScenarios } from '../../assets/js/phase4/scenario-scoring.js';
import { findParetoFrontier } from '../../assets/js/phase4/tradeoff-frontier.js';
import { rankSimulatedScenarios } from '../../assets/js/phase4/metric-ranking.js';

const legacy = scoreScenarios({
  companyId: 'x',
  objective: {
    weights: { total_cost: 0.5, tax_impact: 0.5, service_quality: 0, operational_risk: 0 },
  },
  normalizedMetrics: [
    {
      scenario_id: 'a',
      total_cost_score: 80,
      tax_impact_score: 0,
      service_quality_score: 90,
      operational_risk_score: 0,
    },
    {
      scenario_id: 'b',
      total_cost_score: 80,
      tax_impact_score: 100,
      service_quality_score: 90,
      operational_risk_score: 100,
    },
  ],
});
assert.equal(
  legacy.scored_scenarios[0].final_score,
  80,
  'remaining weights are rescaled after removing duplicate criteria'
);
assert.deepEqual(
  legacy.scored_scenarios.map((r) => r.rank),
  [1, 1],
  'equal scores share rank'
);

const ranked = rankSimulatedScenarios({
  scenarios: [
    { scenario_id: 'a', total_cost: 10, service_quality: 80, overload: 30 },
    { scenario_id: 'b', total_cost: 12, service_quality: 70, overload: 50 },
  ],
});
assert.equal(ranked.ranked_scenarios.length, 2);
assert.equal(ranked.ranked_scenarios[0].scenario_id, 'a');
const withMissing = rankSimulatedScenarios({
  scenarios: [
    { scenario_id: 'good', total_cost: 10, service_quality: 80, overload: 30 },
    { scenario_id: 'missing', total_cost: null, service_quality: 90, overload: 10 },
  ],
});
assert.equal(withMissing.ranked_scenarios.length, 1);
assert.match(withMissing.errors[0], /missing/);

const frontier = findParetoFrontier(
  [
    { id: 'a', cost: 10, service: 80 },
    { id: 'b', cost: 12, service: 70 },
    { id: 'c', cost: 10, service: 80 },
    { id: 'd', cost: 9, service: 75 },
  ],
  { cost: 'lower_is_better', service: 'higher_is_better' }
);
assert.deepEqual(
  frontier.filter((r) => r.is_frontier_candidate).map((r) => r.id),
  ['a', 'c', 'd']
);
assert.equal(
  findParetoFrontier([{ id: 'null', cost: null, service: 80 }], {
    cost: 'lower_is_better',
    service: 'higher_is_better',
  })[0].is_frontier_candidate,
  false
);

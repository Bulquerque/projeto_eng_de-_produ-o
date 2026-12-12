import { annualShock, applyShock } from '../../assets/js/app/services/paired-external.js';
import { driverAssociations } from '../../assets/js/phase3/paired-associations.js';
import assert from 'node:assert/strict';
import { runPairedMonteCarlo } from '../../assets/js/phase3/paired-monte-carlo.js';
import { buildBaselineScenario } from '../../assets/js/phase4/optimizer-utils.js';
import { summarizePairs, convergenceTable } from '../../assets/js/phase3/paired-statistics.js';
import { runScenario } from '../../assets/js/phase3/scenario-simulator.js';
import { prepareDemandOperation } from '../../assets/js/phase3/demand-operation.js';
import { calculatePhysicalCosts } from '../../assets/js/phase3/physical-cost-engine.js';
import { runTaxCalculation } from '../../assets/js/core/tax/tax-orchestrator.js';

const near = (a, b) =>
  assert(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), 'Valores divergentes');
const fake = {
  model: { company_id: 'empresa1', scenario_id: 'demo', active_cds: ['A', 'B'] },
  costs: {
    costs: { total_with_tax: 10000, storage_cost: 120, inventory_cost: 200, total_tax_impact: 72 },
  },
  flows: ['A', 'B'].map((cd, i) => ({
    flow_id: cd,
    cd,
    destination: 'D' + i,
    destination_uf: 'SP',
    origin_uf: 'SP',
    monthly_weight_kg: 10,
    annual_weight_kg: 120,
    annual_revenue: 1200,
  })),
  core_data: {
    distance_matrix: ['A', 'B'].flatMap((cd, i) =>
      [0, 1].map((k) => ({
        ORIGEM: cd,
        DESTINO: 'D' + k,
        UF_ORIGEM: 'SP',
        'Distancia(KM)': 50 + i * 100,
        'Frete (R$/Kg)': 2 + i,
      }))
    ),
  },
};
const companyId = 'empresa1';
const selectedScenario = buildBaselineScenario(companyId, fake);
const run = (config = {}, overrides = {}) =>
  runPairedMonteCarlo({
    companyId,
    selectedScenario,
    baselineBundle: fake,
    iterations: 15,
    seed: 7,
    config,
    ...overrides,
  });
const a = run();
assert.deepEqual(run(), a);
assert.deepEqual(run({}, { iterations: 20 }).samples.slice(0, 15), a.samples);
assert.notDeepEqual(run({}, { seed: 8 }).samples, a.samples);
assert(
  a.samples.every(
    (s) => s.saving_pct === 0 && s.baseline_cost === s.cost && s.budget_saving_pct !== 0
  )
);
assert.equal(a.summary.mean_saving_pct, 0);
assert.equal(a.summary.probability_positive, 0);
assert(a.summary.wilson_high > 0);
assert.equal(a.monthly.length, 12);
assert.equal(a.sensitivity.length, 5);
const deterministic = { mode: 'demand', seasonal: false, transferFactor: 0 };
const single = run(deterministic).samples[0];
near(single.components.distribution, 600);
near(single.components.tax, 72);
near(single.components.inventory, 200);
near(single.components.storage, 120);
near(single.demand, 20);
const change = (changes) => ({
  ...selectedScenario,
  changes: { ...selectedScenario.changes, ...changes },
});
const doubled = run(deterministic, { selectedScenario: change({ demand_multiplier: 2 }) })
  .samples[0];
for (const key of ['inventory', 'distribution', 'transfer', 'tax'])
  near(doubled.components[key], 2 * single.components[key]);
near(doubled.components.storage, single.components.storage);
near(doubled.demand, 2 * single.demand);
near(run({ ...deterministic, seasonal: true }).summary.mean_cost, single.cost);
const closure = { selectedScenario: change({ active_cds: ['A'], closed_cds: ['B'] }) };
const partial = run({ ...deterministic, utilization: 0.8, target: 0.5 }, closure);
near(partial.summary.mean_fill_rate, 0.625);
assert.equal(partial.summary.probability_target, 1);
assert.equal(partial.summary.comparable_iterations, 0);
assert.equal(partial.summary.probability_positive, null);
assert(partial.samples.every((s) => s.cost < s.baseline_cost && s.saving_pct === null));
const full = run(deterministic, closure);
assert(full.summary.mean_saving_pct > 0);
assert.equal(full.summary.comparable_iterations, 15);
assert.equal(
  run({ ...deterministic, utilization: 0.8 }).summary.mean_cost,
  run(deterministic).summary.mean_cost
);
const noBudget = structuredClone(fake);
noBudget.costs.costs.total_with_tax = 0;
assert.equal(run({}, { baselineBundle: noBudget }).summary.mean_budget_saving_pct, null);
assert.throws(() => run({ profile: 'nulo' }));
assert.throws(() => run({ spread: { wacc: -1 } }));
assert.throws(() => run({}, { iterations: 0 }));
assert.throws(() => run({}, { selectedScenario: change({ inventory_days: NaN }) }));
const provenance = {
  source: 'synthetic',
  company_id: companyId,
  unit: 'multipliers',
  period_start: '2024-01',
  period_end: '2024-12',
};
const history = {
  provenance,
  observations: [
    { freight_multiplier: 1, tax_multiplier: 1.1 },
    { freight_multiplier: 0.8, tax_multiplier: 0.9 },
  ],
};
const historical = run({ history });
assert.equal(historical.diagnostics.drivers.joint_observations, 2);
for (const { inputs } of historical.samples)
  near(inputs.tax_multiplier - inputs.freight_multiplier, 0.1);
assert.throws(() =>
  run({ history: { ...history, provenance: { ...provenance, company_id: 'empresa2' } } })
);
assert.throws(() => run({ history: { provenance, wacc: [null, '', 0.15] } }));
const gaussian = run({ mode: 'premises' });
assert.equal(gaussian.diagnostics.associations.length, 5);
assert.equal(a.diagnostics.associations.length, 4);
assert.equal(run(deterministic).diagnostics.associations.length, 0);
const [assoc] = driverAssociations(
  [1, 1, 2, 4].map((x) => ({ inputs: { x }, cost: 7 - x, saving_pct: x === 2 ? null : 3 * x })),
  { annual_drivers: ['x'], clipped: { x: 0 } }
);
near(assoc.cost_rho, -1);
near(assoc.saving_rho, 1);
assert.equal(assoc.n_saving, 3);
const [flat] = driverAssociations(
  [
    { inputs: { x: 1 }, cost: 3, saving_pct: null },
    { inputs: { x: 1 }, cost: 5, saving_pct: null },
  ],
  { annual_drivers: ['x'], clipped: { x: 0 } }
);
assert.equal(flat.cost_rho, null);
assert.equal(flat.saving_rho, null);
for (let i = 0; i < a.samples.length; i++) {
  assert.equal(a.samples[i].inputs.demand_multiplier, 1);
  for (const key of ['freight_multiplier', 'inventory_days', 'wacc', 'tax_multiplier'])
    assert.equal(a.samples[i].inputs[key], gaussian.samples[i].inputs[key]);
}
const rows = Array.from({ length: 1000 }, (_, i) => ({
  ...single,
  cost: i % 10 === 0 ? 3 : 2,
  saving_pct: i % 2 ? 5 : -5,
}));
const summary = summarizePairs(rows, 1000, 10, 'kg');
near(summary.cvar95_cost, 3);
near(summary.probability_positive, 0.5);
assert(summary.wilson_low < 0.5 && summary.wilson_high > 0.5);
assert.equal(convergenceTable(rows).at(-1).stable, true);
assert.equal(
  convergenceTable(rows.map((r, i) => (i < 300 ? r : { ...r, cost: 12 }))).at(-1).stable,
  false
);
console.log('PAIRED_PUBLIC_OK');

if (process.argv.includes('--internal')) {
  const { decryptJson } = await import('../../scripts/protected-bundle.mjs');
  const { loadRuntimeBundle } = await import('../runtime_bundle_support.mjs');
  for (const companyId of ['empresa1', 'empresa2']) {
    const baselineBundle = loadRuntimeBundle({ companyId, decryptJson });
    const base = buildBaselineScenario(companyId, baselineBundle);
    const before = runScenario({ companyId, scenario: base, baselineBundle }).total_with_tax;
    for (const tax_regime of ['current', 'disabled', 'reform_full_2033', 'transition_2031']) {
      const scenario = {
        ...base,
        changes: {
          ...base.changes,
          tax_regime,
          tax_mode: tax_regime === 'disabled' ? 'disabled' : 'current',
        },
      };
      const args = { companyId, baselineBundle, scenario };
      const op = prepareDemandOperation({ ...args, options: deterministic });
      const rebuilt = op.runMonth({ seed: 1, month: 1, draw: 1, deterministic: true });
      const physical = calculatePhysicalCosts({ ...args, rebuilt });
      const taxes = runTaxCalculation({
        scenario,
        baselineBundle,
        flows: rebuilt.flows,
        baseTaxBlock: baselineBundle.tax_results.tax_results,
        taxRegime: tax_regime,
        taxMode: scenario.changes.tax_mode,
      });
      const r = runPairedMonteCarlo({
        ...args,
        selectedScenario: scenario,
        iterations: 3,
        config: { ...deterministic, utilization: 0.8 },
      });
      assert.equal(r.summary.mean_saving_pct, 0);
      assert.equal(r.summary.mean_fill_rate, 1);
      near(r.summary.components.tax, taxes.total_tax_impact);
      for (const key of ['distribution', 'inventory', 'storage', 'transfer'])
        near(r.summary.components[key], physical[key + '_cost']);
      if (companyId === 'empresa2') assert.equal(r.summary.distance_coverage, null);
    }
    const after = runScenario({ companyId, scenario: base, baselineBundle }).total_with_tax;
    assert.equal(before, after);
    assert.equal(before, baselineBundle.costs.costs.total_with_tax);
  }
  console.log('PAIRED_INTERNAL_OK');
}

const testShock = { externalYear: 2022, exposure: 0.5, mode: 'premises' };
const macro = annualShock('empresa1', testShock);
near(macro.wacc, 0.0390625);
near(macro.demand, 0);
near(macro.freight, 0.22224323983498173);
const volume = annualShock('empresa2', { ...testShock, mode: 'demand', externalYear: 2023 });
near(volume.demand, 0.022769887499999975);
near(volume.wacc, 0);
near(volume.freight, 0);
const prior = { changes: { freight_multiplier: 1, demand_multiplier: 1, wacc: 0.15 } };
near(applyShock(prior, macro).changes.wacc, 0.1890625);
near(prior.changes.wacc, 0.15);
assert.equal(applyShock(prior, null), prior);
assert.throws(() => annualShock('empresa1', { ...testShock, externalYear: 2030 }));

import './fiscal-review.mjs';
import './logistics-review.mjs';
import './ranking-review.mjs';
import { reviewedRun } from '../../assets/js/phase3/paired-comparison.js';
import { retailExample } from '../../assets/js/app/services/paired-demo.js';
const reviewed = {
  ...retailExample(),
  iterations: 35,
  config: {
    mode: 'combined',
    compare: 'close',
    weights: { total_cost: 1, service_quality: 1, overload: 1 },
    premiseLaw: 'triangular',
    triangles: {
      freight_multiplier: [0.92, 1, 1.08],
      storage_multiplier: [0.6, 1, 1.4],
      wacc: [0.08, 0.11, 0.14],
      inventory_days: [51, 60, 69],
    },
  },
};
const review = reviewedRun(reviewed);
assert.equal(review.diagnostics.fit.national.n, 10);
assert.equal(review.diagnostics.fit.national.covered, 4);
assert.equal(review.diagnostics.comparison.rows.length, 4);
assert.equal(review.diagnostics.comparison.errors.length, 0);
assert(review.diagnostics.comparison.rows.some((r) => r.pareto));
assert(
  review.samples.every(
    (s) =>
      s.inputs.wacc >= 0.08 &&
      s.inputs.wacc <= 0.14 &&
      s.inputs.storage_multiplier >= 0.6 &&
      s.inputs.storage_multiplier <= 1.4
  )
);
assert.equal(a.summary.robust_share, 0);
assert.equal(a.summary.paired_difference.mean, 0);
assert.throws(() => reviewedRun({ ...reviewed, config: { ...reviewed.config, triangles: {} } }));
assert.throws(() => reviewedRun({ ...reviewed, config: { strict: true } }));
assert.throws(() => reviewedRun({ ...reviewed, config: { tariffs: '{"active_cds":[]}' } }));
import { runMonteCarloSimulation } from '../../assets/js/phase3/monte-carlo-engine.js';
import { calculateRobustness } from '../../assets/js/phase5/robustness-scorer.js';
const original = retailExample();
original.selectedScenario.changes.active_cds = original.baselineBundle.model.active_cds;
original.selectedScenario.changes.closed_cds = [];
const legacyPair = runMonteCarloSimulation({ ...original, iterations: 50 });
assert.equal(legacyPair.summary.probability_saving_positive, 0);
assert.equal(calculateRobustness({ monteCarlo: legacyPair }).robustness_score, 0);
assert(legacyPair.samples.every((v) => v.total_with_tax === v.baseline_total_with_tax));
const runFixed = (config) =>
  reviewedRun({
    ...retailExample(),
    iterations: 3,
    config: { mode: 'demand', seasonal: false, transferFactor: 0, ...config },
  });
const tariff = JSON.stringify({
  storage_by_cd: Object.fromEntries(
    ['Norte', 'Sul', 'Centro'].map((cd) => [cd, { fixed_monthly: 100, variable_per_kg: 0.2 }])
  ),
});
const applied = runFixed({ tariffs: tariff, cmv: 60, pooling: 25, utilization: 0.7 });
near(applied.summary.components.storage, 2400 + 0.2 * 12 * applied.summary.mean_served);
near(
  applied.summary.components.inventory,
  ((applied.summary.mean_served * 120 * 0.6 * 0.75 * 60) / 365) * 0.15
);
near(
  runFixed({ regime: 'reform_2026' }).summary.components.tax,
  runFixed({ regime: 'current' }).summary.components.tax
);
assert(
  runFixed({ regime: 'reform_full_2033', credit: 80 }).summary.components.tax <
    runFixed({ regime: 'reform_full_2033', credit: 10 }).summary.components.tax
);
assert.throws(() =>
  runFixed({
    tariffs: JSON.stringify({
      storage_by_cd: { Norte: { fixed_monthly: 100, variable_per_kg: 1 } },
    }),
  })
);
const splitCost = runFixed({ fixedShare: 50 });
near(splitCost.summary.components.storage, 9450 * (0.5 + (0.5 * 2) / 3));
assert.equal(splitCost.summary.components.transfer, 0);
assert.equal(splitCost.diagnostics.candidate.transfer_excluded, true);
assert.throws(() => runFixed({ fixedShare: 50, tariffs: tariff }));
assert.throws(() =>
  runFixed({
    tariffs: JSON.stringify({ transfer_rates: { Norte: { source: 'teste', rate_per_kg: 2 } } }),
  })
);
assert.equal(runFixed({ mode: 'premises' }).config.months, 1);

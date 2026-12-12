import { annualShock, applyShock } from '../assets/js/app/services/paired-external.js';
import fs from 'node:fs';
import { decryptJson } from './protected-bundle.mjs';
import { loadRuntimeBundle } from '../tests/runtime_bundle_support.mjs';
import { buildBaselineScenario } from '../assets/js/phase4/optimizer-utils.js';
import { sameCdLabel } from '../assets/js/core/cd-utils.js';
import { runPairedMonteCarlo } from '../assets/js/phase3/paired-monte-carlo.js';

function alternative(companyId, bundle) {
  const base = buildBaselineScenario(companyId, bundle);
  const cds = base.changes.active_cds;
  const load = (cd) =>
    bundle.flows
      .filter(
        (f) =>
          f.flow_type !== 'factory_to_cd' &&
          ![1001, 3001].includes(Number(f.origin_code)) &&
          sameCdLabel(f.cd, cd)
      )
      .reduce((sum, f) => sum + (companyId === 'empresa1' ? f.annual_weight_kg : f.revenue), 0);
  const smallest = cds.filter((cd) => load(cd) > 0).sort((a, b) => load(a) - load(b))[0];
  if (!smallest) throw new Error('Não há CD com carga de referência.');
  return {
    ...base,
    scenario_id: companyId + '_smallest_closure',
    scenario_name: 'Fechamento do menor CD por carga de referência',
    scenario_type: 'manual',
    changes: {
      ...base.changes,
      active_cds: cds.filter((cd) => cd !== smallest),
      closed_cds: [smallest],
    },
  };
}
process.umask(0o077);
const dir = 'entregaveis/risco-pareado';
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const shocks = JSON.parse(fs.readFileSync('data/uncertainty/externas/choques.json', 'utf8'));
const rows = [];
for (const companyId of ['empresa1', 'empresa2']) {
  const baselineBundle = loadRuntimeBundle({ companyId, decryptJson });
  const scenario = alternative(companyId, baselineBundle);
  const simulate = (year, exposure, mode) => {
    const shock = annualShock(companyId, {
      mode: mode === 'P' ? 'premises' : 'demand',
      exposure,
      externalYear: year === 'controle' ? null : year,
    });
    const { changes } = applyShock(scenario, shock);
    const result = runPairedMonteCarlo({
      companyId,
      baselineBundle,
      selectedScenario: { ...scenario, changes },
      seed: 42,
      iterations: 1000,
      config:
        mode === 'P'
          ? { mode: 'premises' }
          : { mode: 'demand', utilization: 0.9, reallocate: true },
    });
    const s = result.summary;
    if (s.valid_iterations !== 1000) throw Error('Trajetórias inválidas.');
    return {
      companyId,
      mode,
      year,
      exposure,
      freight_multiplier: changes.freight_multiplier,
      wacc: changes.wacc,
      demand_multiplier: changes.demand_multiplier,
      mean_cost: s.mean_cost,
      p95_cost: s.p95_cost,
      mean_fill_rate: s.mean_fill_rate,
      probability_target: s.probability_target,
      mean_unserved: s.mean_unserved,
      comparable: s.comparable_iterations,
      mean_saving_pct: s.mean_saving_pct,
    };
  };
  for (const mode of ['P', 'D']) {
    const control = simulate('controle', 0, mode);
    rows.push(control);
    for (const year of shocks.slice(1)) {
      for (const exposure of [0.5, 1]) rows.push(simulate(year.year, exposure, mode));
    }
  }
}
fs.writeFileSync(
  dir + '/estresse-externo.csv',
  [Object.keys(rows[0]), ...rows.map((r) => Object.values(r))].map((r) => r.join(',')).join('\n') +
    '\n'
);
console.log(rows.length, 'condições com 1.000 trajetórias válidas por condição');

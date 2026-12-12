// Roda somente sobre os insumos reduzidos do pacote privado, sem acesso à internet.
import fs from 'node:fs';
import path from 'node:path';
import { buildBaselineScenario } from '../assets/js/phase4/optimizer-utils.js';
import { reviewedRun } from '../assets/js/phase3/paired-comparison.js';
import { sameCdLabel } from '../assets/js/core/cd-utils.js';
import { annualShock, applyShock } from '../assets/js/app/services/paired-external.js';
process.umask(0o077);
const root = process.argv[2] || '..';
const dir = path.join(root, process.argv[3] || 'recalculado');
fs.mkdirSync(dir, { recursive: true });
const save = (name, obj) =>
  fs.writeFileSync(path.join(dir, name + '.json'), JSON.stringify(obj, null, 2) + '\n');
function csv(name, rows) {
  if (!rows.length) return;
  const keys = Array.from(new Set(rows.flatMap(Object.keys)));
  const cell = (x) =>
    x == null
      ? ''
      : typeof x === 'number'
        ? String(x).replace('.', ',')
        : '"' + String(x).replaceAll('"', '""') + '"';
  fs.writeFileSync(
    path.join(dir, name + '.csv'),
    '\uFEFF' +
      [keys.join(';'), ...rows.map((r) => keys.map((k) => cell(r[k])).join(';'))].join('\n') +
      '\n'
  );
}
const flat = (row) =>
  Object.fromEntries(Object.entries(row).filter(([, x]) => x == null || typeof x !== 'object'));
const results = [],
  months = [],
  steps = [],
  associations = [],
  sensitivity = [],
  ranking = [],
  recon = [],
  ks = [];
for (const companyId of ['empresa1', 'empresa2']) {
  const baselineBundle = JSON.parse(
    fs.readFileSync(path.join(root, '04_bases', companyId + '.json'), 'utf8')
  );
  const original = buildBaselineScenario(companyId, baselineBundle);
  const all = original.changes.active_cds;
  const retail = companyId === 'empresa1';
  const volume = (cd) =>
    baselineBundle.flows
      .filter((f) => sameCdLabel(f.cd, cd))
      .reduce((s, f) => s + (retail ? f.annual_weight_kg : f.revenue), 0);
  const smallest = all.filter((cd) => volume(cd) > 0).sort((a, b) => volume(a) - volume(b))[0];
  const candidate = all.filter((x) => x !== smallest);
  const single = all.filter(
    (x) => x === 'Red-ES' || baselineBundle.flows.some((f) => f.cd === x && f.cd_uf === 'ES')
  );
  const days = original.changes.inventory_days;
  const central = {
    mode: 'combined',
    regime: 'current',
    distribution: 'triangular',
    premiseLaw: 'triangular',
    triangles: {
      freight_multiplier: [0.92, 1, 1.08],
      storage_multiplier: [0.6, 1, 1.4],
      inventory_days: [days - 9, days, days + 9],
      wacc: [0.08, 0.11, 0.14],
    },
    fixedShare: 50,
    freightBudget: !retail,
    weights: { total_cost: 1, service_quality: 1, overload: 1 },
  };
  const records = {};
  const run = function (id, label, overrides = {}, N = 1000, seed = 42, active = candidate) {
    const config = { ...central, ...overrides };
    const shock = annualShock(companyId, config);
    config.externalRateShift = shock?.wacc ?? 0;
    const selectedScenario = applyShock(
      {
        ...original,
        scenario_id: id,
        changes: {
          ...original.changes,
          active_cds: active,
          closed_cds: all.filter((x) => !active.includes(x)),
        },
      },
      shock
    );
    const { samples, ...r } = reviewedRun({
      companyId,
      baselineBundle,
      selectedScenario,
      config,
      iterations: N,
      seed,
    });
    if (samples.length !== N || r.diagnostics.comparison?.errors.length)
      throw Error(companyId + ' / ' + id + ' contém casos inválidos');
    if (id === 'B0' && samples.some((s) => s.saving_brl !== 0))
      throw Error('Falha ao comparar referência idêntica.');
    const tag = { empresa: companyId, experimento: id };
    const s = r.summary,
      d = s.paired_difference;
    records[id] = { label, shock, ...r };
    results.push({
      ...tag,
      descricao: label,
      seed,
      N,
      cds: active.length,
      fechados: selectedScenario.changes.closed_cds.join(' + '),
      ...flat(s),
      delta_medio: d.mean,
      delta_dp: d.sd,
      ic_inf: d.ci95?.[0],
      ic_sup: d.ci95?.[1],
      p05: d.quantiles?.[0],
      p50: d.quantiles?.[1],
      p95: d.quantiles?.[2],
      robust_inf: s.robust_ci95[0],
      robust_sup: s.robust_ci95[1],
      ...s.components,
    });
    const append = (to, from) => to.push(...from.map((x) => ({ ...tag, ...flat(x) })));
    if (config.mode !== 'premises') append(months, r.monthly);
    append(
      steps,
      r.convergence.map((x) => ({
        ...x,
        ...Object.fromEntries(Object.entries(x.delta || {}).map(([k, v]) => ['mudanca_' + k, v])),
      }))
    );
    append(associations, r.diagnostics.associations);
    append(sensitivity, r.sensitivity);
    append(recon, s.reconciliation);
    if (r.diagnostics.comparison) append(ranking, r.diagnostics.comparison.rows);
    const fit = r.diagnostics.fit;
    if (fit)
      append(
        ks,
        [{ uf: 'BR', ...fit.national }, ...fit.regions].map((x) => ({
          serie: fit.source,
          lei: r.config.distribution,
          ...x,
        }))
      );
    csv(
      companyId + '_' + id,
      samples.map((x) => ({ ...flat(x), ...x.inputs, ...x.components }))
    );
    console.log(companyId, id, N, s.comparable_iterations, s.mean_saving_pct);
  };
  run('B0', 'Controle de identidade', {}, 1000, 42, all);
  run('P1', 'Somente premissas', { mode: 'premises' });
  run('P2', 'Normais com cortes e armazenagem fixa', { mode: 'premises', premiseLaw: 'normal' });
  run('D1', 'Somente demanda mensal', { mode: 'demand' });
  run('C1', 'Combinado sem limite', {}, 5000);
  run('C2', 'Réplica independente de C1', {}, 5000, 137);
  run('L1', 'Utilização de 80% com realocação', { utilization: 0.8 });
  run('L2', 'Utilização de 80% sem realocação', { utilization: 0.8, reallocate: false });
  run('L3', 'Utilização de 95% com realocação', { utilization: 0.95 });
  run('L4', 'Utilização de 70% com realocação', { utilization: 0.7 });
  run('A1', 'Demanda uniforme', { distribution: 'uniform' });
  run('A2', 'Demanda lognormal', { distribution: 'lognormal' });
  run('A3', 'Variância da demanda dobrada', { transferFactor: Math.sqrt(2) });
  run('A4', 'Dependência temporal setorial', { temporalRho: 'auto' });
  run('A5', 'Estresse externo de 2022 com repasse parcial', { externalYear: 2022, exposure: 0.5 });
  run('A6', 'Armazenagem toda variável', { fixedShare: 0 });
  run('A7', 'Armazenagem toda fixa', { fixedShare: 100 });
  run('A8', 'CMV hipotético de 60% e consolidação de 10%', { cmv: 60, pooling: 10 });
  run('A9', 'Regra original de armazenagem e frete sem rateio', {
    fixedShare: null,
    freightBudget: false,
  });
  run('R1', 'Retirar um CD por vez', { compare: 'close' });
  run('R2', 'Manter um CD por vez', { compare: 'single' }, 1000, 42, single);
  run('F0', 'CD único ES sem tributos', { regime: 'disabled' }, 1000, 42, single);
  run('F1', 'CD único ES com incentivo hipotético de 25%', { es: 25 }, 1000, 42, single);
  for (const [index, regime] of [
    'reform_2026',
    'reform_2027_2028',
    'transition_2029',
    'transition_2030',
    'transition_2031',
    'transition_2032',
    'reform_full_2033',
  ].entries())
    run('T' + (index + 1), 'CD único ES · ' + regime, { regime }, 1000, 42, single);
  if (retail) run('A10', 'Prioridade pelo menor frete por kg', { routeRule: 'lowest_freight' });
  save(companyId, records);
}
for (const [name, rows] of Object.entries({
  resultados: results,
  mensal: months,
  convergencia: steps,
  spearman: associations,
  sensibilidade: sensitivity,
  ranking,
  reconciliacao: recon,
  aderencia: ks,
}))
  csv(name, rows);

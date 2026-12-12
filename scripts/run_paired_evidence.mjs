// Local only. Never include raw flows, names of CDs or credentials in reports.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { decryptJson } from './protected-bundle.mjs';
import { loadRuntimeBundle } from '../tests/runtime_bundle_support.mjs';
import { buildBaselineScenario } from '../assets/js/phase4/optimizer-utils.js';
import { sameCdLabel } from '../assets/js/core/cd-utils.js';
import { runMonteCarloSimulation } from '../assets/js/phase3/monte-carlo-engine.js';
import { runScenario } from '../assets/js/phase3/scenario-simulator.js';
import { runPairedMonteCarlo } from '../assets/js/phase3/paired-monte-carlo.js';
import { DEMAND_PROFILES } from '../assets/js/phase3/demand-profiles.js';

process.umask(0o077);
const dir = 'entregaveis/risco-pareado';
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
const quick = process.argv.includes('--quick');
const standard = quick ? 50 : 1000;
const long = quick ? 100 : 20000;
const hash = (path) => createHash('sha256').update(fs.readFileSync(path)).digest('hex');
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
const study = {
  date: new Date().toISOString(),
  n: standard,
  policy:
    'Fechar somente o CD com menor carga positiva na referência, sem otimizar pelo resultado.',
  hashes: Object.fromEntries(
    [
      'data/uncertainty/profiles.json',
      'data/uncertainty/ibge/manifest.json',
      'assets/js/phase3/demand-profiles.js',
      'assets/js/phase3/demand-laws.js',
      'assets/js/phase3/demand-network.js',
      'assets/js/phase3/demand-operation.js',
      'assets/js/phase3/paired-associations.js',
      'assets/js/phase3/paired-costs.js',
      'assets/js/phase3/paired-inputs.js',
      'assets/js/phase3/paired-monte-carlo.js',
      'assets/js/phase3/paired-statistics.js',
      'assets/js/phase3/monte-carlo-engine.js',
      'assets/js/phase5/sensitivity-engine.js',
      'scripts/run_paired_evidence.mjs',
    ].map((path) => [path, hash(path)])
  ),
  companies: {},
};
for (const companyId of ['empresa1', 'empresa2']) {
  const baselineBundle = loadRuntimeBundle({ companyId, decryptJson });
  const selectedScenario = alternative(companyId, baselineBundle);
  const common = { companyId, selectedScenario, baselineBundle };
  const original = runScenario({ ...common, scenario: selectedScenario });
  if (original.errors.length) throw new Error('Cenário original inválido.');
  const budget = baselineBundle.costs.costs.total_with_tax;
  const legacy = runMonteCarloSimulation({
    ...common,
    iterations: quick ? 50 : 300,
    seed: 42,
    deterministicResult: original,
  });
  if (!legacy.summary || legacy.summary.iterations_valid !== legacy.summary.iterations_requested)
    throw new Error('Amostras legadas inválidas.');
  const records = (study.companies[companyId] = {
    active_cds: selectedScenario.changes.active_cds.length,
    E0: {
      label: 'Determinístico original',
      summary: {
        valid_iterations: 1,
        mean_cost: original.total_with_tax,
        mean_budget_saving_pct: 100 * (1 - original.total_with_tax / budget),
      },
    },
    E1: {
      label: 'Monte Carlo legado',
      summary: {
        valid_iterations: legacy.summary.iterations_valid,
        mean_cost: legacy.summary.mean_total_with_tax,
        mean_budget_saving_pct: legacy.summary.mean_saving_pct,
      },
    },
  });
  const samplesFile = dir + '/' + (quick ? 'piloto-' : '') + companyId + '-trajetorias.csv';
  const exportSamples = process.argv.includes('--samples');
  if (exportSamples) fs.writeFileSync(samplesFile, '', { mode: 0o600 });
  const run = (
    id,
    label,
    config,
    iterations = standard,
    seed = 42,
    scenario = selectedScenario
  ) => {
    const start = performance.now();
    const r = runPairedMonteCarlo({
      ...common,
      selectedScenario: scenario,
      seed,
      iterations,
      config,
    });
    if (r.invalid_draws.length) throw new Error('Trajetória inválida em ' + id);
    if (exportSamples) {
      const flatten = ({ inputs, components, ...sample }) => ({
        experiment: id,
        ...sample,
        ...inputs,
        ...Object.fromEntries(
          Object.entries(components).map(([name, cost]) => ['cost_' + name, cost])
        ),
      });
      const rows = r.samples.map(flatten);
      const header = fs.statSync(samplesFile).size ? '' : Object.keys(rows[0]).join(',') + '\n';
      fs.appendFileSync(
        samplesFile,
        header + rows.map((row) => Object.values(row).join(',')).join('\n') + '\n'
      );
    }
    records[id] = {
      label,
      config: r.config,
      summary: r.summary,
      convergence: r.convergence,
      associations: r.diagnostics.associations,
      elapsed_ms: Math.round(performance.now() - start),
    };
    if (['E7', 'P'].includes(id))
      Object.assign(records[id], {
        monthly: r.monthly,
        sensitivity: r.sensitivity,
        drivers: r.diagnostics.drivers,
        base: r.diagnostics.base,
        candidate: r.diagnostics.candidate,
      });
    console.log(
      companyId,
      id,
      records[id].elapsed_ms,
      'ms',
      r.summary.comparable_iterations,
      'pares comparáveis'
    );
    return r.summary;
  };
  const cap = { mode: 'combined', utilization: 0.8 };
  const demand = { mode: 'demand', seasonal: false };
  run('P', 'Premissas pareadas', { mode: 'premises' });
  for (const profile of ['conservative', 'balanced', 'broad']) {
    run('P_' + profile, 'Premissas · ' + profile, { mode: 'premises', profile }, long);
  }
  for (const utilization of [0.7, 0.8, 0.9, 0.95]) {
    for (const reallocate of [false, true]) {
      run(
        'D' + Math.round(100 * utilization) + (reallocate ? 'R' : 'F'),
        'Só demanda · ' +
          Math.round(100 * utilization) +
          '% ' +
          (reallocate ? 'com realocação' : 'sem realocação'),
        { mode: 'demand', utilization, reallocate }
      );
    }
  }
  run('E2', 'Triangular agregada', { ...demand, rho: 1, byUF: false });
  run('E3', 'Destinos independentes', { ...demand, rho: 0 });
  run('E4', 'Dependência regional', demand);
  run('E5', 'Com sazonalidade', { mode: 'demand' });
  run('E6', 'Com capacidade e realocação', { ...cap, mode: 'demand' });
  run('E7', 'Com todas as premissas', cap, long);
  run('E7b', 'Segunda semente', cap, long, 177);
  const control = run(
    'controle',
    'Referência × referência',
    cap,
    standard,
    42,
    buildBaselineScenario(companyId, baselineBundle)
  );
  if (control.mean_saving_pct !== 0 || control.probability_positive !== 0)
    throw new Error('Falha no controle pareado');
  const rho = DEMAND_PROFILES[companyId].rho ?? 0.5;
  for (const [id, label, patch] of [
    ['base', 'Referência para sensibilidade', {}],
    ...[0.7, 0.9, 0.95].map((u) => [
      'u' + Math.round(u * 100),
      'Utilização ' + Math.round(u * 100) + '%',
      { utilization: u },
    ]),
    ['uniforme', 'Uniforme com os mesmos momentos', { distribution: 'uniform' }],
    ['lognormal', 'Lognormal com os mesmos momentos', { distribution: 'lognormal' }],
    ['fixa', 'Sem realocação de excedentes', { reallocate: false }],
    ...['low', 'moderate', 'high', 'M2', 'M3'].map((p) => [p, 'Perfil ' + p, { demandProfile: p }]),
    ['principal', 'Proxy nacional principal', { rho, byUF: false }],
    ['alternativa', 'Proxy nacional alternativa', { rho, proxy: 1, byUF: false }],
    ['reduzida', 'Amplitude × 0,5', { transferFactor: 0.5 }],
    ['ampliada', 'Amplitude × 1,5', { transferFactor: 1.5 }],
    ['temporal', 'Dependência temporal da proxy', { temporalRho: 'auto' }],
    ['indep', 'Independência espacial', { rho: 0 }],
    ['comum', 'Choque comum', { rho: 1 }],
    ['conservador', 'Premissas conservadoras', { profile: 'conservative' }],
    ['amplo', 'Premissas amplas', { profile: 'broad' }],
  ])
    run('E8_' + id, label, { ...cap, ...patch });
}
const path = dir + (quick ? '/piloto' : '/experimentos');
fs.writeFileSync(path + '.json', JSON.stringify(study, null, 2) + '\n');
const lines = [
  '# Comparação de custo e atendimento',
  '',
  'Uso interno. Simulações exploratórias. ' + study.policy,
  'A economia pareada é condicional à meta anual de 98% e à mesma falta por destino e mês. A diferença orçamentária inclui eventuais faltas e mudanças de escopo. Valores ausentes aparecem como traço.',
  'E0 e E1 seguem a metodologia antiga. P isola as premissas anuais. P_conservative, P_balanced e P_broad variam apenas as dispersões. D cruza utilização e realocação sem perturbar custos unitários. E2 a E6 isolam etapas da demanda. E7 combina os dois grupos. E8 varia uma hipótese por vez, com a mesma semente. As duas proxies nacionais usam a mesma correlação.',
  '',
];
function num(x, d = 2) {
  return Number.isFinite(x)
    ? x.toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d })
    : '—';
}
for (const [companyId, records] of Object.entries(study.companies)) {
  lines.push(
    '## Empresa ' + companyId.at(-1),
    '',
    'A alternativa mantém ' +
      records.active_cds +
      ' CDs. Atendimento medido em ' +
      (companyId === 'empresa1'
        ? 'kg.'
        : 'valor a preços constantes. Os canais diretos não consomem capacidade dos CDs.'),
    '',
    '| Etapa | Hipótese | N | Custo médio anual (R$) | Dif. orçamento (%) | Atendimento (%) | P(meta) (%) | Pares | Economia (%) | P(economia > 0) (%) |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|'
  );
  for (const [id, { summary: s, label }] of Object.entries(records)) {
    if (!s) continue;
    lines.push(
      '| ' +
        [
          id,
          label,
          s.valid_iterations,
          num(s.mean_cost),
          num(s.mean_budget_saving_pct),
          num(100 * s.mean_fill_rate, 4),
          num(100 * s.probability_target),
          s.comparable_iterations ?? '—',
          num(s.mean_saving_pct, 4),
          s.probability_positive == null ? '—' : num(100 * s.probability_positive),
        ].join(' | ') +
        ' |'
    );
  }
  lines.push(
    '',
    '### Precisão numérica de E7',
    '',
    '| Semente | N | Média (R$) | P95 (R$) | Atendimento (%) | P(economia > 0) (%) | Estável frente ao marco anterior |',
    '|---|---:|---:|---:|---:|---:|---|'
  );
  for (const run of [records.E7, records.E7b]) {
    for (const p of run.convergence)
      lines.push(
        '| ' +
          [
            run.config.seed,
            p.iterations,
            num(p.mean_cost),
            num(p.p95_cost),
            num(100 * p.mean_fill_rate, 4),
            p.probability_positive == null ? '—' : num(100 * p.probability_positive),
            p.stable == null ? 'Inconclusivo' : p.stable ? 'Sim' : 'Não',
          ].join(' | ') +
          ' |'
      );
  }
  lines.push('');
}
fs.writeFileSync(path + '.md', lines.join('\n'));

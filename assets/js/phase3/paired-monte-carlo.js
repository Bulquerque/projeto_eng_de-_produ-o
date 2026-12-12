import { fitCheck } from './paired-fit.js';
import { driverAssociations } from './paired-associations.js';
import { validateScenario } from './scenario-validator.js';
import { prepareDemandOperation } from './demand-operation.js';
import { preparePremises } from './paired-inputs.js';
import { preparePairedCosts } from './paired-costs.js';
import { summarizePairs, convergenceTable } from './paired-statistics.js';
import { pairedSensitivity } from '../phase5/sensitivity-engine.js';

const defaults = {
  mode: 'combined',
  profile: 'balanced',
  demandProfile: 'M1',
  proxy: 0,
  rho: null,
  temporalRho: 0,
  byUF: true,
  transferFactor: 1,
  seasonal: true,
  utilization: null,
  reallocate: true,
  target: 0.98,
  distanceKm: 500,
};

function validate(args, options, iterations, seed) {
  const validation = validateScenario(args);
  if (!validation.valid) throw new Error(validation.errors.map((e) => e.message).join(' '));
  if (
    !['empresa1', 'empresa2'].includes(args.companyId) ||
    args.baselineBundle.model.company_id !== args.companyId
  )
    throw new Error('Base de empresa incompatível.');
  if (
    !Number.isInteger(iterations) ||
    iterations < 1 ||
    iterations > 20000 ||
    !Number.isInteger(seed) ||
    seed < 0 ||
    seed > 4294967295
  )
    throw new Error('Informe de 1 a 20.000 trajetórias e uma semente inteira de 32 bits.');
  if (
    !['premises', 'demand', 'combined'].includes(options.mode) ||
    !['balanced', 'conservative', 'broad'].includes(options.profile) ||
    !Number.isFinite(options.target) ||
    options.target < 0 ||
    options.target > 1 ||
    !Number.isFinite(options.distanceKm) ||
    options.distanceKm < 0 ||
    !Number.isFinite(options.transferFactor) ||
    options.transferFactor < 0 ||
    options.transferFactor > 2
  )
    throw new Error('Parâmetros de risco ou atendimento inválidos.');
}

function prepareNetwork(args) {
  const op = prepareDemandOperation(args);
  const costs = preparePairedCosts({ ...args, templates: op.templates });
  return {
    metadata: op.metadata,
    diagnostics: costs.diagnostics,
    run(address, inputs) {
      const result = op.runMonth({
        ...address,
        demandMultiplier: inputs.demand_multiplier,
        compact: true,
      });
      return { service: result.service, ...costs.price(result, inputs) };
    },
  };
}

function sameService(a, b) {
  const eps = 1e-9 * Math.max(1, a.demanded);
  if (Math.abs(a.demanded - b.demanded) > eps || a.unit !== b.unit)
    throw new Error('As redes não receberam a mesma demanda.');
  const x = a.unserved_by_destination,
    y = b.unserved_by_destination;
  return x.length === y.length && x.every((loss, i) => Math.abs(loss - y[i]) <= eps);
}

function ratio(a, b) {
  return b > 0 ? a / b : null;
}

function runPair({
  base,
  candidate,
  seed,
  draw,
  inputs,
  canonicalCost,
  options,
  deterministic = false,
}) {
  const single = deterministic || options.mode === 'premises';
  const months = single ? 1 : 12;
  const monthly = [];
  const components = { distribution: 0, transfer: 0, inventory: 0, storage: 0, tax: 0 };
  let cost = 0,
    baselineCost = 0,
    requested = 0,
    served = 0,
    baseServed = 0,
    reallocated = 0,
    unserved = 0;
  let distance = 0,
    within = 0,
    hasDistance = false,
    same = true,
    overloaded = false,
    baseOverloaded = false;
  for (let month = 1; month <= months; month++) {
    const address = { seed, draw, month, deterministic };
    const b = base.run(address, inputs);
    const c = base === candidate ? b : candidate.run(address, inputs);
    const s = c.service;
    if (!sameService(s, b.service)) same = false;
    monthly.push(s);
    requested += s.demanded;
    served += s.served;
    unserved += s.unserved;
    baseServed += b.service.served;
    reallocated += s.reallocated;
    overloaded ||= s.overloaded;
    baseOverloaded ||= b.service.overloaded;
    if (Number.isFinite(s.distance_coverage)) {
      hasDistance = true;
      distance += s.served * (s.distance_km ?? 0);
      within += s.distance_coverage * s.demanded;
    }
    baselineCost += b.total / months;
    cost += c.total / months;
    for (const key of Object.keys(components)) components[key] += c.components[key] / months;
  }
  if (!(requested > 0)) throw new Error('Demanda anual nula. Atendimento indefinido.');
  if (!(baselineCost > 0)) throw new Error('Custo físico de referência não positivo.');
  const fill = served / requested,
    baselineFill = baseServed / requested;
  const target = fill + 1e-12 >= options.target,
    baseTarget = baselineFill + 1e-12 >= options.target;
  const comparable = same && target && baseTarget;
  const delta = Math.abs(baselineCost - cost) <= 1e-12 * baselineCost ? 0 : baselineCost - cost;
  return {
    monthly,
    sample: {
      draw_id: seed + '/' + draw,
      inputs,
      components,
      cost,
      baseline_cost: baselineCost,
      saving_brl: comparable ? delta : null,
      saving_pct: comparable ? (100 * delta) / baselineCost : null,
      budget_saving_pct: canonicalCost > 0 ? (100 * (canonicalCost - cost)) / canonicalCost : null,
      comparison_status: !same ? 'different_service' : !comparable ? 'below_target' : 'comparable',
      fill_rate: fill,
      baseline_fill_rate: baselineFill,
      met_target: Number(target),
      baseline_met_target: Number(baseTarget),
      overloaded: Number(overloaded),
      baseline_overloaded: Number(baseOverloaded),
      demand: requested / months,
      served: served / months,
      reallocated: reallocated / months,
      unserved: unserved / months,
      distance_km: hasDistance ? ratio(distance, served) : null,
      distance_coverage: hasDistance ? within / requested : null,
    },
  };
}

function reportWarnings({ summary, options, companyId, audit, canonicalCost }) {
  const warnings = [
    'Resultados exploratórios. A referência física segue a mesma política da candidata. O orçamento canônico permanece fixo e pode ter escopo fiscal diferente.',
    'Consulte o método de armazenagem e a base de estoque nos diagnósticos. Não há acúmulo mensal. A taxa de carregamento é uma premissa.',
    companyId === 'empresa1'
      ? 'O varejo exige tarifas próprias para incluir a transferência. A tributação usa referência externa. Cobertura por distância não mede pontualidade.'
      : 'Atendimento ponderado por faturamento. Sem peso por destino, o frete usa percentual de receita. Canais diretos ficam sem limite de CD. Confira o rateio ou a transferência incremental nos diagnósticos.',
  ];
  if (options.mode !== 'premises')
    warnings.push(
      options.triangle
        ? 'Os limites da triangular são hipóteses manuais. Valide a sazonalidade e a dependência antes de extrapolar.'
        : 'As proxies setoriais principais apresentaram baixa cobertura fora da amostra. A distribuição e os parâmetros exigem validação empresarial.'
    );
  if (audit.parametric_drivers.length)
    warnings.push(
      'As dispersões das premissas são hipóteses de sensibilidade. O choque fiscal é aplicado após o cálculo dos tributos.'
    );
  if (options.utilization != null)
    warnings.push('Capacidade derivada da utilização presumida, exceto quando informada.');
  if (summary.invalid_iterations)
    warnings.push(
      'Há trajetórias inválidas. Verifique os motivos antes de interpretar o resultado.'
    );
  if (summary.comparable_iterations < summary.valid_iterations)
    warnings.push(
      'A economia considera somente pares que atingem a meta anual com a mesma falta por destino em cada mês. Custos de atendimento parcial não indicam vantagem.'
    );
  if (!canonicalCost)
    warnings.push('Orçamento inválido ou ausente. Comparação orçamentária indisponível.');
  return warnings;
}

export function runPairedMonteCarlo({
  companyId,
  selectedScenario,
  baselineBundle,
  iterations = 1000,
  seed = 42,
  config = {},
  onProgress,
} = {}) {
  const { history, ...settings } = config;
  const options = { ...defaults, ...settings };
  const args = { companyId, scenario: selectedScenario, baselineBundle, options };
  validate(args, options, iterations, seed);
  const changes = selectedScenario.changes;
  const premises = preparePremises({ companyId, changes, options, seed, history });
  const active = baselineBundle.model.active_cds;
  const reference = {
    ...selectedScenario,
    changes: { ...changes, inventory_pooling: false, active_cds: active, closed_cds: [] },
  };
  const base = prepareNetwork({ ...args, scenario: reference });
  const candidate =
    active.length === changes.active_cds.length &&
    active.every((cd) => changes.active_cds.includes(cd))
      ? base
      : prepareNetwork(args);
  const budget = Number(baselineBundle.costs.costs.total_with_tax);
  const canonicalCost = Number.isFinite(budget) && budget > 0 ? budget : null;
  const common = { base, candidate, seed, canonicalCost, options };
  const samples = [],
    invalid_draws = [];
  const totals = Array.from({ length: 12 }, (_, i) => ({
    month: i + 1,
    demand: 0,
    served: 0,
    reallocated: 0,
    unserved: 0,
    fill_rate: 0,
  }));
  for (let draw = 1; draw <= iterations; draw++) {
    const inputs = premises.sample(draw);
    try {
      const result = runPair({ ...common, draw, inputs });
      samples.push(result.sample);
      for (let i = 0; i < 12; i++) {
        const s = result.monthly[i % result.monthly.length];
        totals[i].demand += s.demanded;
        totals[i].served += s.served;
        totals[i].unserved += s.unserved;
        totals[i].reallocated += s.reallocated;
        totals[i].fill_rate += s.fill_rate;
      }
    } catch (error) {
      invalid_draws.push({ draw_id: seed + '/' + draw, reason: error.message });
    }
    if (onProgress && (draw === iterations || draw % Math.ceil(iterations / 100) === 0))
      onProgress(draw / iterations);
  }
  if (!samples.length) throw new Error('Nenhuma trajetória válida. ' + invalid_draws[0].reason);
  const monthly = totals.map((row) => ({
    month: row.month,
    mean_demand: row.demand / samples.length,
    mean_served: row.served / samples.length,
    mean_reallocated: row.reallocated / samples.length,
    mean_unserved: row.unserved / samples.length,
    mean_fill_rate: row.fill_rate / samples.length,
  }));
  const evaluate = (inputs) => runPair({ ...common, inputs, draw: 1, deterministic: true }).sample;
  const center = evaluate(premises.base);
  const summary = summarizePairs(samples, iterations, canonicalCost, base.metadata.unit);
  const centralBase = base.run({ seed, draw: 1, month: 1, deterministic: true }, premises.base);
  const budgetComponents = baselineBundle.costs.costs;
  summary.reconciliation = Object.entries(centralBase.components).map(([key, amount]) => {
    const budget = budgetComponents[key === 'tax' ? 'tax_impact' : key + '_cost'];
    return {
      key,
      amount,
      budget: Number.isFinite(budget) ? budget : null,
      gap_pct: budget > 0 ? 100 * (amount / budget - 1) : null,
    };
  });
  summary.reference_cost = center.baseline_cost;
  summary.reference_gap_pct = canonicalCost
    ? (100 * (center.baseline_cost - canonicalCost)) / canonicalCost
    : null;
  const warnings = reportWarnings({
    summary,
    options,
    companyId,
    audit: premises.audit,
    canonicalCost,
  });
  return {
    company_id: companyId,
    scenario_id: selectedScenario.scenario_id,
    forecast: false,
    decision_use: 'exploratory_only',
    config: {
      ...options,
      iterations,
      seed,
      model: 'paired-v1',
      rng: 'mulberry32-v1/driver + indexed Gaussian copula',
      months: options.mode === 'premises' ? 1 : 12,
    },
    summary,
    samples,
    invalid_draws,
    monthly,
    convergence: convergenceTable(samples),
    sensitivity: pairedSensitivity({
      base: premises.base,
      spread: premises.spread,
      triangles: premises.audit.triangles,
      evaluate,
    }),
    diagnostics: {
      fit: options.mode === 'premises' ? null : fitCheck(candidate.metadata.profile),
      associations: driverAssociations(samples, premises.audit),
      drivers: premises.audit,
      base: base.diagnostics,
      candidate: candidate.diagnostics,
      operation: candidate.metadata,
    },
    warnings,
  };
}

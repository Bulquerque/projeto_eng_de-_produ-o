import { runPairedMonteCarlo } from './paired-monte-carlo.js';
import { rankSimulatedScenarios } from '../phase4/metric-ranking.js';
import { findParetoFrontier } from '../phase4/tradeoff-frontier.js';
import { resolveTaxModeForRegime } from '../core/tax-reform-config.js';

function reviewedChanges(changes, c) {
  let tables;
  try {
    tables = JSON.parse(c.tariffs?.trim() || '{}');
  } catch {
    throw Error('Corrija o JSON das tarifas.');
  }
  if (!tables || Array.isArray(tables) || typeof tables !== 'object')
    throw Error('Informe um objeto de tarifas.');
  for (const [key, entries] of Object.entries(tables)) {
    if (
      !['storage_by_cd', 'transfer_rates', 'freight_segments'].includes(key) ||
      !entries ||
      typeof entries !== 'object' ||
      Array.isArray(entries) ||
      !Object.keys(entries).length
    )
      throw Error('Tabela de tarifas desconhecida ou vazia.');
    for (const v of Object.values(entries)) {
      if (
        !v ||
        typeof v !== 'object' ||
        Array.isArray(v) ||
        (key === 'freight_segments' && !(Number.isFinite(v.multiplier) && v.multiplier > 0))
      )
        throw Error('Confira as linhas das tarifas e os multiplicadores de frete.');
    }
  }
  const out = { ...changes, ...tables };
  if (c.regime) {
    out.tax_regime = c.regime;
    out.tax_mode = resolveTaxModeForRegime(c.regime);
  }
  for (const key of ['cmv', 'pooling', 'es', 'distributionPct', 'credit', 'fixedShare']) {
    const v = c[key];
    if (v != null && (!Number.isFinite(v) || v < 0 || v > 100))
      throw Error('Informe percentuais entre 0 e 100.');
  }
  if (c.credit != null) {
    if (['current', 'disabled', 'reform_2026'].includes(out.tax_regime ?? 'current'))
      throw Error('Para testar créditos, selecione um regime a partir de 2027.');
    out.credit_override = c.credit / 100;
  }
  if (c.es > 0) {
    if (['disabled', 'reform_full_2033'].includes(out.tax_regime))
      throw Error('O regime escolhido não usa ICMS de origem. Retire o incentivo.');
    out.esOriginIncentive = { enabled: true, rate_reduction: c.es / 100 };
  }
  if (c.cmv != null) out.inventory_cost_fraction = c.cmv / 100;
  if (c.pooling > 0) {
    if (!out.inventory_cost_fraction && !out.inventory_merchandise_cost)
      throw Error('Informe o custo da mercadoria para simular a consolidação de estoque.');
    out.inventory_pooling = true;
    out.inventory_pooling_factor = 1 - c.pooling / 100;
  }
  if (c.distributionPct != null) out.distribution_fraction = c.distributionPct / 100;
  if (c.fixedShare != null) {
    if (out.storage_by_cd)
      throw Error('Escolha tarifas por CD ou partição da armazenagem agregada.');
    out.fixed_share = c.fixedShare / 100;
  }
  if (c.strict) out.strict_transfer = true;
  return out;
}

const directions = {
  total_cost: 'lower_is_better',
  service_quality: 'higher_is_better',
  overload: 'lower_is_better',
};
export function reviewedRun(args) {
  const { selectedScenario, config: c, baselineBundle, companyId } = args;
  const changes = reviewedChanges(selectedScenario.changes, c);
  if (companyId === 'empresa2' && changes.transfer_rates)
    throw Error('A indústria não dispõe de peso por remessa nas rotas de distribuição.');
  if (companyId === 'empresa1' && changes.distribution_fraction != null)
    throw Error('A distribuição do varejo usa tarifas por kg.');
  if (c.freightBudget) {
    if (companyId !== 'empresa2' || changes.distribution_fraction != null)
      throw Error('O rateio do orçamento industrial exige o percentual de distribuição em branco.');
    changes.freight_budget = true;
  }
  const all = baselineBundle.model.active_cds;
  const key = (cds) => JSON.stringify([...cds].sort());
  const known = new Set([key(all), key(changes.active_cds)]);
  const extra = [];
  if (c.compare)
    for (const cd of all) {
      const active = c.compare === 'single' ? [cd] : all.filter((v) => v !== cd);
      if (!active.length || known.has(key(active))) continue;
      known.add(key(active));
      extra.push({ name: (c.compare === 'single' ? 'Só ' : 'Sem ') + cd, active });
    }
  const execute = (params, index) =>
    runPairedMonteCarlo({
      ...args,
      selectedScenario: { ...selectedScenario, changes: params },
      onProgress: (f) => args.onProgress?.((index + f) / (1 + extra.length)),
    });
  const result = execute(changes, 0);
  result.diagnostics.network = { active: changes.active_cds, reference: all };
  if (!c.compare) return result;
  const weights = { ...c.weights };
  const sum = Object.values(weights).reduce((a, b) => a + b, 0);
  if (
    !(sum > 0) ||
    Object.keys(directions).some((k) => !Number.isFinite(weights[k]) || weights[k] < 0)
  )
    throw Error('Escolha pesos não negativos com soma positiva.');
  for (const k of Object.keys(directions)) weights[k] /= sum;
  const s = result.summary;
  const rows = [
    {
      scenario_id: 'base',
      scenario_name: 'Referência',
      total_cost: s.mean_baseline_cost,
      service_quality: s.baseline_fill_rate,
      overload: s.baseline_probability_overload,
      robust: 0,
      eligible: !s.invalid_iterations && s.baseline_probability_target === 1,
    },
  ];
  function add(name, r) {
    const m = r.summary;
    rows.push({
      scenario_id: String(rows.length),
      scenario_name: name,
      total_cost: m.mean_cost,
      service_quality: m.mean_fill_rate,
      overload: m.probability_overload,
      robust: m.robust_share,
      eligible: !m.invalid_iterations && m.comparable_iterations === m.valid_iterations,
    });
  }
  if (key(all) !== key(changes.active_cds)) add('Candidata', result);
  const errors = [];
  extra.forEach(({ name, active }, i) => {
    try {
      add(
        name,
        execute(
          { ...changes, active_cds: active, closed_cds: all.filter((cd) => !active.includes(cd)) },
          i + 1
        )
      );
    } catch (e) {
      errors.push({ name, reason: e.message });
    }
  });
  const valid = rows.filter((r) => r.eligible);
  const ranking = rankSimulatedScenarios({
    scenarios: valid,
    companyId,
    weights,
    metricDirections: directions,
  });
  const frontier = findParetoFrontier(valid, directions);
  for (const r of rows) {
    const score = ranking.ranked_scenarios.find((v) => v.scenario_id === r.scenario_id);
    if (score)
      Object.assign(r, {
        rank: score.rank,
        score: score.final_score,
        pareto: frontier.find((v) => v.scenario_id === r.scenario_id)?.is_frontier_candidate,
      });
  }
  result.diagnostics.comparison = {
    weights,
    rows: rows.sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity)),
    errors,
  };
  return result;
}

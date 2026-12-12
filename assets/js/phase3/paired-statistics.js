import { quantile, standardDeviation } from './monte-carlo-engine.js';

function mean(rows, key) {
  let sum = 0,
    count = 0;
  for (const row of rows)
    if (Number.isFinite(row[key])) {
      sum += row[key];
      count++;
    }
  return count ? sum / count : null;
}

function wilson(p, n) {
  if (!n) return [null, null];
  const z = 1.96;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const margin = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / d;
  return [Math.max(0, c - margin), Math.min(1, c + margin)];
}

function metrics(samples) {
  const costs = samples.map((row) => row.cost).sort((a, b) => a - b);
  const savings = samples
    .map((row) => row.saving_pct)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const n = savings.length;
  return {
    iterations: samples.length,
    comparable_iterations: n,
    mean_cost: mean(samples, 'cost'),
    p95_cost: costs.length ? quantile(costs, 0.95) : null,
    mean_fill_rate: mean(samples, 'fill_rate'),
    probability_positive: n ? savings.filter((v) => v > 0).length / n : null,
    costs,
    savings,
  };
}

export function summarizePairs(samples, requested, canonicalCost, unit) {
  const { costs, savings, ...totals } = metrics(samples);
  const n = costs.length;
  const [wilson_low, wilson_high] = wilson(totals.probability_positive, savings.length);
  const deltas = samples
    .map((s) => s.saving_brl)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const pairedMean = mean(samples, 'saving_brl');
  const pairedError =
    deltas.length > 1 ? standardDeviation(deltas) / Math.sqrt(deltas.length) : null;
  const joint = samples.filter((s) => s.saving_brl > 0).length;
  const se = n > 1 ? standardDeviation(costs) / Math.sqrt(n) : null;
  // Integral empírica do quantil no último 5%, inclusive o peso
  // fracionário da observação na fronteira (também para empates).
  const tail = n * 0.05;
  let loss = 0;
  for (let i = 0; i < tail; i++) loss += Math.min(1, tail - i) * costs[n - i - 1];
  return {
    ...totals,
    paired_difference: {
      mean: pairedMean,
      sd: deltas.length > 1 ? standardDeviation(deltas) : null,
      ci95:
        pairedError == null
          ? null
          : [pairedMean - 1.96 * pairedError, pairedMean + 1.96 * pairedError],
      quantiles: deltas.length ? [0.05, 0.5, 0.95].map((q) => quantile(deltas, q)) : null,
    },
    robust_share: n ? joint / n : null,
    robust_ci95: wilson(n ? joint / n : 0, n),
    unit,
    canonical_cost: canonicalCost,
    valid_iterations: n,
    invalid_iterations: requested - n,
    mean_baseline_cost: mean(samples, 'baseline_cost'),
    mean_budget_saving_pct: mean(samples, 'budget_saving_pct'),
    mean_saving_pct: mean(samples, 'saving_pct'),
    p10_saving_pct: savings.length ? quantile(savings, 0.1) : null,
    p50_saving_pct: savings.length ? quantile(savings, 0.5) : null,
    p90_saving_pct: savings.length ? quantile(savings, 0.9) : null,
    cvar95_cost: n ? loss / tail : null,
    standard_error_cost: se,
    cost_ci95: se == null ? null : [totals.mean_cost - 1.96 * se, totals.mean_cost + 1.96 * se],
    wilson_low,
    wilson_high,
    baseline_fill_rate: mean(samples, 'baseline_fill_rate'),
    probability_target: mean(samples, 'met_target'),
    probability_overload: mean(samples, 'overloaded'),
    baseline_probability_target: mean(samples, 'baseline_met_target'),
    baseline_probability_overload: mean(samples, 'baseline_overloaded'),
    mean_demand: mean(samples, 'demand'),
    mean_unserved: mean(samples, 'unserved'),
    mean_reallocated: mean(samples, 'reallocated'),
    mean_served: mean(samples, 'served'),
    mean_distance_km: mean(samples, 'distance_km'),
    distance_coverage: mean(samples, 'distance_coverage'),
    components: Object.fromEntries(
      ['transfer', 'distribution', 'storage', 'inventory', 'tax'].map((key) => [
        key,
        mean(
          samples.map((row) => row.components),
          key
        ),
      ])
    ),
  };
}

export function convergenceTable(samples) {
  const rows = [];
  for (const n of new Set([300, 1000, 5000, 10000, 20000, samples.length])) {
    if (!n || n > samples.length) continue;
    const { costs: _costs, savings: _savings, ...row } = metrics(samples.slice(0, n));
    const prev = rows.at(-1);
    row.stable = null;
    if (
      prev &&
      n >= 1000 &&
      prev.comparable_iterations >= 300 &&
      row.comparable_iterations >= 300
    ) {
      row.delta = {
        cost: Math.abs(row.mean_cost / prev.mean_cost - 1),
        p95: Math.abs(row.p95_cost / prev.p95_cost - 1),
        service: Math.abs(row.mean_fill_rate - prev.mean_fill_rate),
        probability: Math.abs(row.probability_positive - prev.probability_positive),
      };
      row.stable =
        row.delta.cost <= 0.002 &&
        row.delta.p95 <= 0.01 &&
        row.delta.service <= 0.002 &&
        row.delta.probability <= 0.01;
    }
    rows.push(row);
  }
  return rows;
}

import { HOLDOUT } from './demand-holdout.js';
import { createRng } from './monte-carlo-engine.js';

function cdf(x, p, law) {
  const { mean, sd, a, m, b } = p;
  if (law === 'uniform')
    return Math.max(0, Math.min(1, 0.5 + (x - mean) / (2 * Math.sqrt(3) * sd)));
  if (law === 'lognormal') {
    const variance = Math.log1p((sd / mean) ** 2);
    const z = (Math.log(x / mean) + variance / 2) / Math.sqrt(variance);
    const t = 1 / (1 + 0.2316419 * Math.abs(z));
    const tail =
      (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) *
      t *
      (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
    return z < 0 ? tail : 1 - tail;
  }
  if (x <= a) return 0;
  if (x >= b) return 1;
  return x <= m ? (x - a) ** 2 / ((b - a) * (m - a)) : 1 - (b - x) ** 2 / ((b - a) * (b - m));
}

function ks(u) {
  u.sort((a, b) => a - b);
  return Math.max(...u.map((v, i) => Math.max(v - i / u.length, (i + 1) / u.length - v)));
}
let reference;
function test(values, p, law) {
  if (!values?.length || !(p.sd > 0)) return null;
  const n = values.length;
  if (!reference || reference.n !== n) {
    const rng = createRng('KS-holdout-v1');
    reference = { n, dist: Array.from({ length: 9999 }, () => ks(Array.from({ length: n }, rng))) };
  }
  const u = values.map((x) => cdf(x, p, law));
  const d = ks(u);
  return {
    n,
    d,
    p: (1 + reference.dist.filter((x) => x >= d).length) / 10000,
    covered: u.filter((x) => x >= 0.05 && x <= 0.95).length,
  };
}
export function fitCheck(profile) {
  const sample = HOLDOUT[profile.source];
  if (!sample) return null;
  const national = test(sample.BR, profile, profile.distribution);
  if (!national) return null;
  const regions = Object.entries(profile.byUF || {}).map(([uf, p]) => ({
    uf,
    ...test(sample[uf], p, profile.distribution),
  }));
  return {
    source: profile.source,
    national,
    regions,
    period: '2026-01/2026-10',
    replications: 9999,
  };
}

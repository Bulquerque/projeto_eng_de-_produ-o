import { DEMAND_PROFILES } from './demand-profiles.js';

function checked(value, min, max, name) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`Parâmetro inválido de demanda: ${name}.`);
  }
  return value;
}

function validateTriangle(triangle) {
  if (!triangle || typeof triangle !== 'object') throw new RangeError('Triangular inválida.');
  const { a, m, b } = triangle;
  checked(a, 0, Infinity, 'mínimo');
  checked(m, 0, Infinity, 'moda');
  checked(b, 0, Infinity, 'máximo');
  if (a > m || m > b) throw new RangeError('A triangular exige 0 ≤ mínimo ≤ moda ≤ máximo.');
}

function moments({ a, m, b }) {
  const mean = (a + m + b) / 3;
  const variance = ((a - m) ** 2 + (a - b) ** 2 + (m - b) ** 2) / 36;
  const sd = Math.sqrt(Math.max(0, variance));
  return { mean, variance: Math.max(0, variance), sd, cv: mean === 0 ? 0 : sd / mean };
}

function withMoments(triangle, distribution) {
  const stats = moments(triangle);
  if (distribution === 'uniform' && stats.mean - Math.sqrt(3 * stats.variance) < -1e-12) {
    throw new RangeError('A uniforme não pode manter estes momentos com suporte não negativo.');
  }
  return { ...triangle, ...stats };
}

export function triangularQuantile(u, triangle) {
  checked(u, 0, 1, 'probabilidade');
  validateTriangle(triangle);
  return quantile(u, triangle);
}

function quantile(u, { a, m, b }) {
  if (b === a) return m;
  return u <= (m - a) / (b - a)
    ? a + Math.sqrt(u * (b - a) * (m - a))
    : b - Math.sqrt((1 - u) * (b - a) * (b - m));
}

function lawQuantile(z, params, distribution) {
  const { mean, variance } = params;
  if (variance === 0) return mean;
  if (distribution === 'uniform') return mean + Math.sqrt(3 * variance) * (2 * normalCdf(z) - 1);
  if (distribution === 'lognormal') {
    const sigma2 = Math.log1p(variance / (mean * mean));
    const mu = Math.log(mean) - sigma2 / 2;
    return Math.exp(mu + Math.sqrt(sigma2) * z);
  }
  return quantile(normalCdf(z), params);
}

function transformTriangle(params, factor, seasonal) {
  const scale = (x) => 1 + factor * (x - 1);
  const triangle = { a: scale(params.a), m: scale(params.m), b: scale(params.b) };
  validateTriangle(triangle);
  if (seasonal?.length !== 12 || seasonal.some((s) => !(Number.isFinite(s) && s > 0))) {
    throw new RangeError('A sazonalidade requer doze fatores positivos.');
  }
  return { ...triangle, seasonal: [...seasonal] };
}

export function resolveDemandProfile(companyId, options = {}) {
  const main = DEMAND_PROFILES[companyId];
  const proxy = options.proxy ?? 0;
  const source = proxy === 0 ? main : main?.alternatives?.[proxy - 1];
  if (!source || !Number.isInteger(proxy)) throw new RangeError('Proxy indisponível.');
  const profile = options.demandProfile ?? 'M1';
  const params = profile === 'M1' ? source : source.profiles?.[profile];
  if (!params) throw new RangeError('Perfil de demanda indisponível.');
  const distribution = options.distribution ?? 'triangular';
  if (!['triangular', 'uniform', 'lognormal'].includes(distribution)) {
    throw new RangeError('Distribuição de demanda indisponível.');
  }
  const factor = checked(options.transferFactor ?? 1, 0, Infinity, 'transferência');
  if (options.triangle && factor !== 1) {
    throw new RangeError('Fator de amplitude manual deve ser 1.');
  }
  const manualTriangle = options.triangle != null;
  const selected = manualTriangle ? options.triangle : params;
  validateTriangle(selected);
  const rho = checked(options.rho ?? source.rho ?? 0.5, 0, 1, 'correlação espacial');
  const temporal = options.temporalRho === 'auto' ? source.temporalRho : options.temporalRho;
  const regional = !manualTriangle && options.byUF !== false && proxy === 0 && source.byUF;
  const national = withMoments(transformTriangle(selected, factor, source.seasonal), distribution);
  return {
    source: source.source,
    label: source.label,
    profile,
    proxy,
    transferFactor: factor,
    distribution,
    ...national,
    rho,
    rho_source: options.rho != null ? 'scenario' : source.rho == null ? 'assumption' : 'proxy',
    temporalRho: checked(temporal ?? 0, -1, 1, 'correlação temporal'),
    byUF: regional
      ? Object.fromEntries(
          Object.entries(regional).map(([uf, p]) => [
            uf,
            withMoments(
              transformTriangle(profile === 'M1' ? p : p.profiles[profile], factor, p.seasonal),
              distribution
            ),
          ])
        )
      : null,
  };
}

// A stream is addressed by (seed, trajectory, month, destination). Never advance
// a shared generator while searching routes or comparing candidate networks.
function mix32(x) {
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
  return (x ^ (x >>> 16)) >>> 0;
}

function hashKey(key) {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193);
  return h;
}

function innovation(address, stream) {
  const state = mix32(address ^ stream);
  const u = (mix32(state + 0x9e3779b9) + 0.5) / 4294967296;
  const v = (mix32(state + 0x3c6ef372) + 0.5) / 4294967296;
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Standard normal CDF, polynomial approximation (Abramowitz & Stegun 26.2.17).
function normalCdf(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const p =
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  const tail = (Math.exp((-z * z) / 2) * p) / Math.sqrt(2 * Math.PI);
  return z < 0 ? tail : 1 - tail;
}

export function prepareDemandSampler(destinations, profile, options) {
  const { rho, temporalRho } = profile;
  const commonWeight = Math.sqrt(rho);
  const localWeight = Math.sqrt(1 - rho);
  const innovationWeight = Math.sqrt(1 - temporalRho ** 2);
  const streams = destinations.map(({ key }) => hashKey('local/' + key));
  const common = hashKey('market');
  const triangles = destinations.map(({ uf }) => profile.byUF?.[uf] ?? profile);
  const seasonal = options.seasonal !== false;
  const stochastic = options.mode !== 'premises';

  return function drawFactors({ seed, draw, month, demandMultiplier = 1, deterministic = false }) {
    if (![seed, draw, month].every(Number.isSafeInteger) || month < 1 || month > 12 || draw < 1) {
      throw new RangeError(
        'Informe semente e trajetória inteiras, trajetória positiva e mês de 1 a 12.'
      );
    }
    checked(demandMultiplier, 0, Infinity, 'multiplicador');
    const values = new Float64Array(destinations.length);
    if (!stochastic || deterministic) return values.fill(demandMultiplier);
    // The first month is stationary. Replaying the preceding innovations also
    // makes direct access to month 12 equivalent to a full sequential run.
    const trajectory = mix32(mix32(seed ^ 0x92d68ca2) ^ draw);
    for (let t = temporalRho ? 1 : month; t <= month; t++) {
      const address = mix32(trajectory ^ t);
      const market = commonWeight * innovation(address, common);
      for (let j = 0; j < values.length; j++) {
        const z = market + localWeight * innovation(address, streams[j]);
        values[j] = t === 1 ? z : temporalRho * values[j] + innovationWeight * z;
      }
    }
    for (let j = 0; j < values.length; j++) {
      const p = triangles[j];
      values[j] =
        demandMultiplier *
        (seasonal ? p.seasonal[month - 1] : 1) *
        lawQuantile(values[j], p, profile.distribution ?? 'triangular');
    }
    return values;
  };
}

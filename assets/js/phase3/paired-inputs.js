import { premiseTriangles, drawTriangle } from './paired-triangles.js';
import { buildMonteCarloConfig, createRng, gaussian } from './monte-carlo-engine.js';

function validDate(s) {
  return (
    typeof s === 'string' &&
    /^\d{4}-\d{2}(-\d{2})?$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().startsWith(s)
  );
}

export function preparePremises({ companyId, changes, options, seed, history }) {
  const legacy = buildMonteCarloConfig({ profile: options.profile, historicalData: history });
  const source = legacy.historical_data;
  const drivers = Object.keys(legacy.spread);
  const active = drivers.filter(
    (d) => options.mode !== 'demand' && (options.mode === 'premises' || d !== 'demand_multiplier')
  );
  const provenance = legacy.historical_provenance;
  const base = Object.fromEntries(
    drivers.map((d) => [d, d === 'tax_multiplier' ? 1 : Number(changes[d])])
  );
  const triangles = premiseTriangles(options, base);
  if (triangles.storage_multiplier) active.push('storage_multiplier');
  const spread = { ...legacy.spread };
  if (options.spread) {
    for (const [d, v] of Object.entries(options.spread)) {
      if (!drivers.includes(d) || !Number.isFinite(v) || v < 0)
        throw new Error('Dispersão inválida para a premissa.');
      spread[d] = v;
    }
  }
  if (
    drivers.some(
      (d) =>
        !Number.isFinite(base[d]) ||
        (d === 'wacc' && base[d] > 1) ||
        (d === 'inventory_days' && base[d] > 365)
    )
  )
    throw new Error(
      'Confira as premissas. A taxa é decimal e o estoque deve estar entre 0 e 365 dias.'
    );
  const empirical = active.filter((d) => legacy.historical_drivers.includes(d));
  if (
    history &&
    active.length &&
    (!empirical.length ||
      provenance?.company_id !== companyId ||
      !validDate(provenance?.period_start) ||
      !validDate(provenance?.period_end) ||
      Date.parse(provenance.period_start) > Date.parse(provenance.period_end))
  )
    throw new Error(
      'Histórico incompatível. Confira empresa, fonte, unidade, datas e observações válidas.'
    );
  for (const [key, t] of Object.entries(triangles)) {
    if (empirical.includes(key)) throw Error('Escolha histórico ou triangular para cada premissa.');
    base[key] = t.m;
    spread[key] = ['inventory_days', 'wacc'].includes(key) ? t.sd : t.m ? t.sd / t.m : 0;
  }
  const joint = (source.observations || []).filter((row) =>
    empirical.every((d) => Number.isFinite(row[d]))
  );
  const jointSampling = joint.length >= 2 && empirical.length > 1;
  const clipped = Object.fromEntries(active.map((d) => [d, 0]));
  // A mesma chave reproduz o choque, mesmo quando outra premissa passa
  // a ser histórica ou a demanda passa a ser simulada por destino.
  function sample(draw) {
    const result = { ...base };
    const rngFor = (d) => createRng('paired/v1/' + seed + '/' + draw + '/' + d);
    const row = jointSampling ? joint[Math.floor(rngFor('joint')() * joint.length)] : null;
    for (const d of active) {
      const rng = rngFor(d);
      if (triangles[d]) {
        result[d] = drawTriangle(rng, triangles[d]);
        continue;
      }
      if (empirical.includes(d)) {
        result[d] = row?.[d] ?? source[d][Math.floor(rng() * source[d].length)];
        continue;
      }
      const additive = d === 'inventory_days' || d === 'wacc';
      const value = base[d] + gaussian(rng) * spread[d] * (additive ? 1 : base[d]);
      const bounds = {
        freight_multiplier: [0.6 * base[d], 1.8 * base[d]],
        demand_multiplier: [0.6 * base[d], 1.6 * base[d]],
        inventory_days: [0, 365],
        wacc: [0, 1],
        tax_multiplier: [0.7, 1.35],
      };
      const [lo, hi] = bounds[d];
      result[d] = Math.max(lo, Math.min(value, hi));
      if (result[d] !== value) clipped[d]++;
    }
    return result;
  }
  return {
    sample,
    base,
    spread,
    audit: {
      centers: base,
      triangles,
      annual_drivers: active,
      spread,
      clipped,
      parametric_drivers: active.filter((d) => !empirical.includes(d)),
      historical_drivers: empirical,
      historical_counts: Object.fromEntries(empirical.map((d) => [d, source[d].length])),
      historical_provenance: empirical.length ? provenance : null,
      rejected_values: legacy.historical_rejected_value_count,
      joint_observations: jointSampling ? joint.length : 0,
      sampling: jointSampling
        ? 'joint_bootstrap'
        : empirical.length
          ? 'marginal_bootstrap'
          : triangles.storage_multiplier
            ? 'triangular_and_normal'
            : 'independent_normal',
    },
  };
}

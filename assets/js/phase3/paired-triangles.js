import { triangularQuantile } from './demand-laws.js';
export const triangleKeys = ['freight_multiplier', 'storage_multiplier', 'inventory_days', 'wacc'];
export function premiseTriangles(config, centers) {
  if (config.mode === 'demand' || config.premiseLaw !== 'triangular') return {};
  const triangles = {};
  for (const key of triangleKeys) {
    const values = config.triangles?.[key];
    if (
      !Array.isArray(values) ||
      values.length !== 3 ||
      !values.every((x) => Number.isFinite(x) && x >= 0) ||
      (key === 'freight_multiplier' && values[1] === 0) ||
      values[0] > values[1] ||
      values[1] > values[2] ||
      values[2] > (key === 'wacc' ? 1 : key === 'inventory_days' ? 365 : Infinity)
    )
      throw Error('Confira os limites das premissas triangulares. Use mínimo ≤ moda ≤ máximo.');
    const adjusted = values.map((v) =>
      key === 'freight_multiplier'
        ? v * centers.freight_multiplier
        : key === 'wacc'
          ? v + (config.externalRateShift ?? 0)
          : v
    );
    if (adjusted[0] < 0 || (key === 'wacc' && adjusted[2] > 1))
      throw Error('Choque de juros incompatível com os limites da triangular.');
    const [a, m, b] = adjusted;
    triangles[key] = {
      a,
      m,
      b,
      mean: (a + b + m) / 3,
      sd: Math.sqrt(((a - m) ** 2 + (b - a) ** 2 + (b - m) ** 2) / 36),
    };
  }
  return triangles;
}
export function drawTriangle(rng, t) {
  return triangularQuantile(rng(), t);
}

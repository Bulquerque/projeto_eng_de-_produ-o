// Empates recebem o posto médio, inclusive nos limites dos choques normais.
function ranks(values) {
  const order = values.map((_, i) => i).sort((i, j) => values[i] - values[j]);
  const result = new Float64Array(values.length);
  for (let start = 0; start < order.length; ) {
    let end = start + 1;
    while (end < order.length && values[order[start]] === values[order[end]]) end++;
    for (let j = start; j < end; j++) result[order[j]] = (start + end - values.length) / 2;
    start = end;
  }
  return result;
}

function correlation(x, y) {
  let xx = 0,
    xy = 0,
    yy = 0;
  for (let j = 0; j < x.length; j++) {
    xx += x[j] * x[j];
    xy += x[j] * y[j];
    yy += y[j] * y[j];
  }
  return xx && yy ? xy / Math.sqrt(xx * yy) : null;
}

export function driverAssociations(samples, audit) {
  if (!samples.length || !audit.annual_drivers.length) return [];
  const costs = ranks(samples.map((s) => s.cost));
  const eligible = samples.filter((s) => Number.isFinite(s.saving_pct));
  const saving = ranks(eligible.map((s) => s.saving_pct));
  return audit.annual_drivers
    .map((driver) => {
      const values = samples.map((s) => s.inputs[driver]);
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      const sd =
        values.length > 1
          ? Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (values.length - 1))
          : null;
      return {
        driver,
        mean,
        sd,
        clipped: audit.clipped[driver],
        n: values.length,
        n_saving: eligible.length,
        cost_rho: correlation(ranks(values), costs),
        saving_rho: correlation(ranks(eligible.map((s) => s.inputs[driver])), saving),
      };
    })
    .sort((a, b) => Math.abs(b.cost_rho) - Math.abs(a.cost_rho));
}

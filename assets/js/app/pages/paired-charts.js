const COLORS = {
  navy: '#173451',
  teal: '#078477',
  amber: '#c88624',
  grid: '#dce5eb',
  muted: '#657789',
};
const numberFmt = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const moneyFmt = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0,
});
const pctFmt = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 });
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const fmt = (value) => numberFmt.format(value);
const money = (value) => moneyFmt.format(value);
const pct = (value) => `${pctFmt.format(value)}%`;
const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
  );

function quantile(values, probability) {
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * probability;
  const low = Math.floor(index);
  return sorted[low] + (sorted[Math.ceil(index)] - sorted[low]) * (index - low);
}

function niceStep(range, target = 5) {
  if (!(range > 0)) return 1;
  const raw = range / target;
  const power = 10 ** Math.floor(Math.log10(raw));
  const fraction = raw / power;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * power;
}

function axisTicks(min, max, count = 5) {
  const step = niceStep(max - min, count);
  const start = Math.ceil(min / step) * step;
  const ticks = [];
  for (let value = start, i = 0; value <= max + step * 1e-8 && i < 12; value += step, i += 1)
    ticks.push(value);
  return ticks;
}

function svgAxis({
  width,
  height,
  left,
  right,
  top,
  bottom,
  xMin,
  xMax,
  yMax,
  xLabel,
  yLabel,
  moneyAxis = false,
  xFormat,
}) {
  const x = (value) => left + ((value - xMin) / (xMax - xMin || 1)) * (width - left - right);
  const y = (value) => height - bottom - (value / (yMax || 1)) * (height - top - bottom);
  let markup = '';
  axisTicks(0, yMax, 4).forEach((tick) => {
    markup += `<line x1="${left}" x2="${width - right}" y1="${y(tick)}" y2="${y(tick)}" class="pc-grid"/><text x="${left - 8}" y="${y(tick) + 4}" class="pc-tick" text-anchor="end">${moneyAxis && tick ? tick.toExponential(1).replace('.', ',') : fmt(tick)}</text>`;
  });
  axisTicks(xMin, xMax, 5).forEach((tick) => {
    markup += `<line x1="${x(tick)}" x2="${x(tick)}" y1="${top}" y2="${height - bottom}" class="pc-grid pc-grid-vertical"/><text x="${x(tick)}" y="${height - bottom + 20}" class="pc-tick" text-anchor="middle">${moneyAxis ? tick.toLocaleString('pt-BR', { notation: 'compact', maximumSignificantDigits: 5 }) : xFormat ? escape(xFormat(tick)) : pct(tick)}</text>`;
  });
  markup += `<text x="${(left + width - right) / 2}" y="${height - 4}" class="pc-axis-label" text-anchor="middle">${escape(xLabel)}</text>`;
  markup += `<text x="15" y="${(top + height - bottom) / 2}" class="pc-axis-label" text-anchor="middle" transform="rotate(-90 15 ${(top + height - bottom) / 2})">${escape(yLabel)}</text>`;
  return { markup, x, y };
}

function density(values, xMin, xMax, points = 100) {
  const bandwidth = Math.max((xMax - xMin) / 18, 1e-9);
  const out = [];
  for (let i = 0; i <= points; i += 1) {
    const x = xMin + ((xMax - xMin) * i) / points;
    const d =
      values.reduce((sum, value) => {
        const z = (value - x) / bandwidth;
        return sum + Math.exp(-0.5 * z * z);
      }, 0) /
      (values.length * bandwidth * Math.sqrt(2 * Math.PI));
    out.push([x, d]);
  }
  return out;
}

function distributionPanel(baseCosts, candidateCosts, invalidBase, invalidCandidate) {
  const values = [...baseCosts, ...candidateCosts];
  if (!values.length)
    return `<section class="pc-panel"><div class="pc-panel-head"><div><p class="pc-kicker">CUSTOS ANUAIS</p><h3>Distribuição de custos</h3></div></div><p class="pc-empty">Sem custos anuais válidos para comparar.</p></section>`;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const spread = hi - lo;
  const pad = spread ? spread * 0.08 : Math.max(Math.abs(lo) * 0.06, 1);
  const xMin = lo - pad;
  const xMax = hi + pad || xMin + 1;
  const width = 760;
  const height = 318;
  const left = 94;
  const right = 64;
  const top = 24;
  const bottom = 55;
  const curves = [
    { label: 'Base física', values: baseCosts, color: COLORS.navy, dash: '' },
    {
      label: 'Candidata',
      values: candidateCosts,
      color: COLORS.teal,
      dash: ' stroke-dasharray="7 5"',
    },
  ].filter((curve) => curve.values.length);
  const points = curves.map((curve) => ({ ...curve, points: density(curve.values, xMin, xMax) }));
  const maxY =
    Math.max(...points.flatMap((curve) => curve.points.map((point) => point[1]))) * 1.14 || 1;
  const axis = svgAxis({
    width,
    height,
    left,
    right,
    top,
    bottom,
    xMin,
    xMax,
    yMax: maxY,
    xLabel: 'Custo anual · R$',
    yLabel: 'Densidade',
    moneyAxis: true,
  });
  const lines = points
    .map((curve) => {
      const path = curve.points
        .map(
          ([x, y], index) => `${index ? 'L' : 'M'}${axis.x(x).toFixed(2)},${axis.y(y).toFixed(2)}`
        )
        .join(' ');
      const fillPath = `${path} L${axis.x(xMax).toFixed(2)},${axis.y(0).toFixed(2)} L${axis.x(xMin).toFixed(2)},${axis.y(0).toFixed(2)} Z`;
      const title = `${curve.label}: ${curve.values.length} simulações, média ${money(curve.values.reduce((a, b) => a + b, 0) / curve.values.length)}`;
      return `<path d="${fillPath}" class="pc-density-fill" fill="${curve.color}"/><path d="${path}" class="pc-density-line" stroke="${curve.color}"${curve.dash}><title>${escape(title)}</title></path>`;
    })
    .join('');
  const legend = curves
    .map(
      (curve) =>
        `<span class="pc-legend-item"><i style="--pc-legend:${curve.color}"></i>${curve.label}<b>${curve.values.length}</b></span>`
    )
    .join('');
  const notes = [
    invalidBase ? `${invalidBase} trajetória(s) sem custo válido na base` : '',
    invalidCandidate ? `${invalidCandidate} sem custo válido na candidata` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const flat = values.every((value) => value === values[0]);
  return `<section class="pc-panel"><div class="pc-panel-head"><div><p class="pc-kicker">CUSTOS ANUAIS</p><h3>Distribuição dos custos</h3><p>Curvas de frequência suavizadas na mesma escala monetária.</p></div><span class="pc-unit">R$ · anual</span></div><div class="pc-legend">${legend}</div>${flat ? `<p class="pc-empty">Todos os custos válidos são iguais (${money(values[0])}). As curvas coincidem em um único ponto.</p>` : ''}<div class="pc-svg-scroll"><svg class="pc-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Distribuições de frequência dos custos anuais da base física e da candidata, em reais, na mesma escala"><title>Distribuição comparativa de custos anuais</title>${axis.markup}${lines}</svg></div>${notes ? `<p class="pc-footnote">${escape(notes)}.</p>` : ''}</section>`;
}

function histogramPanel(savings, omitted) {
  if (!savings.length)
    return `<section class="pc-panel"><div class="pc-panel-head"><div><p class="pc-kicker">ECONOMIA PAREADA</p><h3>Distribuição da economia</h3></div></div><p class="pc-empty">Sem pares comparáveis com economia disponível.${omitted ? ` ${omitted} registro(s) foram excluídos por economia ausente ou inválida.` : ''}</p></section>`;
  const min = Math.min(...savings);
  const max = Math.max(...savings);
  const constant = min === max;
  const span = max - min;
  const pad = constant ? Math.max(Math.abs(min) * 0.18, 1) : span * 0.08;
  const xMin = Math.min(min - pad, 0);
  const xMax = Math.max(max + pad, 0);
  const binCount =
    constant || savings.length < 5
      ? 1
      : Math.max(4, Math.min(12, Math.ceil(Math.sqrt(savings.length))));
  const edges = [];
  if (xMin < 0 && xMax > 0) {
    if (binCount === 1) {
      edges.push(xMin, 0, xMax);
    } else {
      const negativeBins = Math.max(
        1,
        Math.min(binCount - 1, Math.round((binCount * Math.abs(xMin)) / (xMax - xMin)))
      );
      const positiveBins = binCount - negativeBins;
      for (let index = 0; index <= negativeBins; index += 1)
        edges.push(xMin + (Math.abs(xMin) * index) / negativeBins);
      for (let index = 1; index <= positiveBins; index += 1)
        edges.push((xMax * index) / positiveBins);
    }
  } else {
    for (let index = 0; index <= binCount; index += 1)
      edges.push(xMin + ((xMax - xMin) * index) / binCount);
  }
  const bins = edges.slice(0, -1).map((low, index) => ({ low, high: edges[index + 1], count: 0 }));
  savings.forEach((value) => {
    const found = edges.findIndex((edge, i) => i < edges.length - 1 && value < edges[i + 1]);
    const index = found < 0 ? bins.length - 1 : found;
    bins[index].count += 1;
  });
  const mean = savings.reduce((sum, value) => sum + value, 0) / savings.length;
  const p10 = quantile(savings, 0.1);
  const median = quantile(savings, 0.5);
  const p90 = quantile(savings, 0.9);
  const width = 760;
  const height = 318;
  const left = 75;
  const right = 34;
  const top = 32;
  const bottom = 55;
  const yMax = Math.max(...bins.map((bin) => bin.count), 1) * 1.18;
  const axis = svgAxis({
    width,
    height,
    left,
    right,
    top,
    bottom,
    xMin,
    xMax,
    yMax,
    xLabel: 'Economia pareada · %',
    yLabel: 'Trajetórias',
    xFormat: (value) => `${fmt(value)}%`,
  });
  const zeroX = axis.x(0);
  const bars = bins
    .map((bin) => {
      const x = axis.x(bin.low) + 1;
      const end = axis.x(bin.high) - 1;
      const barY = axis.y(bin.count);
      const color = savings.every((value) => value === 0)
        ? COLORS.muted
        : bin.high <= 0
          ? COLORS.amber
          : COLORS.teal;
      return `<rect x="${x}" y="${barY}" width="${Math.max(1, end - x)}" height="${axis.y(0) - barY}" rx="3" fill="${color}" class="pc-bar"><title>${escape(`${fmt(bin.low)} a ${fmt(bin.high)}%: ${bin.count} trajetórias`)}</title></rect>`;
    })
    .join('');
  const refs = [
    { name: 'Média', value: mean, color: COLORS.navy, dash: '' },
    { name: 'P10', value: p10, color: '#8899a8', dash: ' stroke-dasharray="3 4"' },
    { name: 'P50', value: median, color: COLORS.teal, dash: ' stroke-dasharray="5 4"' },
    { name: 'P90', value: p90, color: COLORS.amber, dash: ' stroke-dasharray="3 4"' },
  ].filter((ref) => ref.value >= xMin && ref.value <= xMax);
  const referenceLines = refs
    .map(
      (ref) =>
        `<line x1="${axis.x(ref.value)}" x2="${axis.x(ref.value)}" y1="${top}" y2="${height - bottom}" stroke="${ref.color}" stroke-width="2"${ref.dash}><title>${ref.name}: ${fmt(ref.value)}%</title></line>`
    )
    .join('');
  const zero =
    zeroX >= left && zeroX <= width - right
      ? `<line x1="${zeroX}" x2="${zeroX}" y1="${top}" y2="${height - bottom}" class="pc-zero"><title>Economia zero</title></line>`
      : '';
  const summary = `<div class="pc-summary"><span>Média <b>${fmt(mean)}%</b></span><span>P10 <b>${fmt(p10)}%</b></span><span>Mediana <b>${fmt(median)}%</b></span><span>P90 <b>${fmt(p90)}%</b></span><span class="pc-positive">${savings.filter((value) => value > 0).length} positivas</span><span class="pc-negative">${savings.filter((value) => value < 0).length} negativas</span></div>`;
  const label = savings.length === 1 ? '1 par comparável' : `${savings.length} pares comparáveis`;
  return `<section class="pc-panel"><div class="pc-panel-head"><div><p class="pc-kicker">ECONOMIA PAREADA</p><h3>Distribuição da economia</h3><p>${label}. Economia expressa em percentual da referência.</p></div><span class="pc-unit">%</span></div><div class="pc-legend pc-reference-legend"><span><i class="pc-swatch pc-positive-swatch"></i>Economia positiva</span><span><i class="pc-swatch pc-negative-swatch"></i>Economia negativa</span><span><i class="pc-swatch pc-zero-swatch"></i>Zero</span></div><div class="pc-svg-scroll"><svg class="pc-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Histograma da economia pareada em percentual da referência, com eixo zero e linhas para média, P10, mediana e P90"><title>Histograma da economia pareada</title>${axis.markup}${bars}${zero}${referenceLines}</svg></div>${summary}${omitted ? `<p class="pc-footnote">${omitted} trajetórias ficaram fora do histograma por falta de economia comparável.</p>` : ''}${constant || savings.length < 5 ? '<p class="pc-footnote">A amostra é pequena ou constante. As barras usam uma faixa por sinal para evitar sugerir detalhe sem suporte.</p>' : ''}</section>`;
}

export function renderPairedCharts(result) {
  const samples = Array.isArray(result?.samples) ? result.samples : [];
  const baseCosts = samples.map((sample) => sample?.baseline_cost).filter(finite);
  const candidateCosts = samples.map((sample) => sample?.cost).filter(finite);
  const savings = samples.map((sample) => sample?.saving_pct).filter(finite);
  const invalidBase = samples.length - baseCosts.length;
  const invalidCandidate = samples.length - candidateCosts.length;
  const omitted = samples.length - savings.length;
  return `<div class="ni-paired-charts" aria-label="Gráficos de custo anual e economia pareada">${distributionPanel(baseCosts, candidateCosts, invalidBase, invalidCandidate)}${histogramPanel(savings, omitted)}</div>`;
}

import { formatNumber } from '../view-helpers.js';

export const DISTRIBUTIONS = {
  triangular: 'Triangular',
  uniform: 'Uniforme',
  lognormal: 'Lognormal',
};

// Densidade marginal antes da sazonalidade. A lognormal tem cauda aberta.
export function densityPreview(p) {
  const { a, m, b, distribution, mean, sd, cv } = p;
  const logVar = Math.log1p(cv * cv);
  const mu = Math.log(mean) - logVar / 2;
  const width = Math.sqrt(3) * sd;
  const left =
    distribution === 'uniform'
      ? mean - width
      : distribution === 'lognormal'
        ? Math.exp(mu - 3.25 * Math.sqrt(logVar))
        : a;
  const right =
    distribution === 'uniform'
      ? mean + width
      : distribution === 'lognormal'
        ? Math.exp(mu + 3.25 * Math.sqrt(logVar))
        : b;
  const scale = Math.max(1, 2 / (p.transferFactor || 1));
  const start = Math.max(0, mean - (mean - left) * scale);
  const end = mean + (right - mean) * scale;
  const pos = (x) => (sd ? 38 + (324 * (x - start)) / (end - start) : 200);
  let line;
  if (!sd) line = 'M200 121V18';
  else if (distribution === 'triangular') line = `M${pos(left)} 121L${pos(m)} 18L${pos(right)} 121`;
  else if (distribution === 'uniform') line = `M${pos(left)} 121V33H${pos(right)}V121`;
  else {
    const mode = Math.exp(mu - logVar);
    const density = (x) => Math.exp(-((Math.log(x) - mu) ** 2) / (2 * logVar)) / x;
    const points = Array.from({ length: 121 }, (_, i) => {
      const x = left + ((right - left) * i) / 120;
      return pos(x).toFixed(2) + ' ' + (121 - (103 * density(x)) / density(mode)).toFixed(2);
    });
    line = `M${pos(left)} 121L${points.join('L')}L${pos(right)} 121`;
  }
  const tick = (x) => formatNumber(x, 3) + '×';
  const description = sd ? DISTRIBUTIONS[distribution] : 'Demanda constante';
  const limits = sd
    ? '<text x="38" y="143">' +
      tick(start) +
      '</text><text x="362" y="143">' +
      tick(end) +
      '</text>'
    : '<text x="200" y="143">' + tick(mean) + '</text>';
  return `<div class="paired-density">
    <div class="paired-density-title"><strong>${description}</strong><span>${p.byUF ? 'Referência nacional' : 'Multiplicador'}</span></div>
    <svg viewBox="0 0 400 158" role="img" aria-label="Densidade da demanda. Média ${tick(mean)}, desvio padrão ${tick(sd)}.">
      <path d="M38 18H362 M38 52H362 M38 86H362" stroke="#d9eae6" stroke-dasharray="3 4" />
      <path d="M24 121H376" stroke="#92b5b2"/>
      <path d="${line}" stroke="#00776a" fill="#a2ecce" fill-opacity=".58" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M${pos(mean)} 14V122" stroke="#005851" stroke-width="1.7" stroke-dasharray="4 3"/>
      <g font-size="13" text-anchor="middle" fill="#35545a">${limits}</g>
    </svg>
    <div class="paired-statline"><span>Média <b>${tick(mean)}</b></span><span>Desvio padrão <b>${formatNumber(sd * 100, 2)}%</b></span><span>Variância <b>${formatNumber(p.variance, 7)}</b></span></div>
    <p>${distribution === 'lognormal' ? 'Curva até ±3,25 desvios em log. A cauda superior é aberta.' : distribution === 'uniform' ? 'Densidade constante de ' + tick(left) + ' a ' + tick(right) + '.' : sd ? 'Moda de ' + tick(m) + '. A linha tracejada marca a média.' : 'Sem variação aleatória entre sorteios.'}</p>
  </div>`;
}

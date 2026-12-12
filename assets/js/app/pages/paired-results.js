import { renderPairedCharts } from './paired-charts.js';
import { DISTRIBUTIONS } from './paired-density.js';
import {
  escapeHtml as esc,
  formatBRL,
  formatNumber,
  formatPct,
  kpi,
  table,
} from '../view-helpers.js';

const MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const DRIVERS = {
  freight_multiplier: 'Frete ×',
  demand_multiplier: 'Demanda ×',
  inventory_days: 'Estoque (dias)',
  wacc: 'Taxa de carregamento',
  tax_multiplier: 'Impacto tributário ×',
};
const number = (value, decimals = 0) =>
  Number.isFinite(value) ? formatNumber(value, decimals) : '—';
const rate = (value) => (Number.isFinite(value) ? formatPct(value * 100, 2) : '—');
const pct = (value) => formatPct(value, 2);
const row = (cells) => `<tr>${cells.map((cell) => `<td>${esc(cell)}</td>`).join('')}</tr>`;
const metrics = (entries) =>
  `<dl class="ni-paired-metrics">${entries
    .map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`)
    .join('')}</dl>`;

function monthlyChart(monthly, unit) {
  if (!monthly.length) return '';
  const max = Math.max(...monthly.map((item) => item.mean_demand));
  if (!(max > 0)) return '';
  const height = (value) =>
    Number.isFinite(value) ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  const bars = monthly.map((item) => {
    const month = MONTHS[item.month - 1];
    const title = `${month} · ${number(item.mean_demand)} ${unit} · ${rate(item.mean_fill_rate)} de atendimento`;
    return `<div title="${esc(title)}"><div class="ni-paired-stack">
      <i style="height:${height(item.mean_unserved)}%"></i>
      <i style="height:${height(item.mean_reallocated)}%"></i>
      <i style="height:${height(item.mean_served - item.mean_reallocated)}%"></i>
    </div><span>${esc(month)}</span></div>`;
  });
  return `<section class="ni-card ni-workspace-panel" data-testid="paired-monthly">
    <h2>Demanda média por mês · ${esc(unit)}</h2>
    <div class="ni-paired-key"><span>Atendimento direto</span><span>Realocação</span><span>Sem atendimento</span></div>
    <div class="ni-paired-bars" aria-hidden="true">${bars.join('')}</div>
    <details><summary>Consultar volumes e taxas por mês</summary>
    ${table(
      ['Mês', 'Demanda', 'Atendida', 'Realocada¹', 'Sem atendimento', 'Taxa'],
      monthly.map((item) =>
        row([
          MONTHS[item.month - 1],
          number(item.mean_demand),
          number(item.mean_served),
          number(item.mean_reallocated),
          number(item.mean_unserved),
          rate(item.mean_fill_rate),
        ])
      )
    )}
    <p>¹ A realocação já integra o total atendido.</p></details>
  </section>`;
}

function sensitivityPanel(items) {
  if (!items.length) return '';
  const rows = items
    .map((item) => {
      const input = (x) => (item.driver === 'wacc' ? rate(x) : number(x, 2));
      const diff =
        Number.isFinite(item.high_cost) && Number.isFinite(item.low_cost)
          ? Math.abs(item.high_cost - item.low_cost)
          : null;
      return { item, diff, range: `${input(item.low)} → ${input(item.high)}` };
    })
    .sort((a, b) => (b.diff ?? -1) - (a.diff ?? -1));
  const max = rows[0].diff || 1;
  const bars = rows
    .filter((entry) => entry.diff != null)
    .map(
      ({ item, diff }) =>
        `<div><span>${esc(DRIVERS[item.driver] || item.driver)}</span><i><b style="width:${(diff / max) * 100}%"></b></i><strong>${esc(formatBRL(diff, true))}</strong></div>`
    );
  return `<section class="ni-card ni-workspace-panel" data-testid="paired-sensitivity">
    <h2>Sensibilidade das premissas</h2>
    <p>Diferença absoluta entre custos anuais ao variar uma premissa por vez, uma dispersão abaixo e acima do valor central. A demanda de referência é uniforme. O fator tributário incide após o cálculo fiscal.</p>
    <div class="ni-paired-range">${bars.join('')}</div>
    <details><summary>Ver extremos e economia pareada</summary>
    ${table(
      [
        'Premissa',
        'Faixa',
        'Custo inferior¹',
        'Custo superior¹',
        'Economia inferior¹',
        'Economia superior¹',
      ],
      rows.map(({ item, range }) =>
        row([
          DRIVERS[item.driver] || item.driver,
          range,
          formatBRL(item.low_cost),
          formatBRL(item.high_cost),
          pct(item.low_saving_pct),
          pct(item.high_saving_pct),
        ])
      )
    )}
    <p>¹ Os extremos se referem ao valor da premissa. Diferenças de serviço podem alterar o custo. Compare a economia apenas nas células com atendimento comparável.</p>
    </details>
  </section>`;
}

function convergencePanel(steps, summary) {
  const last = steps.filter((item) => typeof item.stable === 'boolean').at(-1);
  const message = !last
    ? 'Estabilidade ainda não verificada. A comparação exige ao menos 1.000 trajetórias válidas e 300 pares comparáveis em cada marco.'
    : `No marco de ${number(last.iterations)} trajetórias, ${last.stable ? 'as tolerâncias foram atendidas' : 'a estabilidade não foi demonstrada'}.`;
  return `<section class="ni-card ni-workspace-panel" data-testid="paired-convergence">
    <h2>Precisão numérica</h2>
    <p>${message} O erro padrão do custo médio é ${formatBRL(summary.standard_error_cost)}. ${summary.cost_ci95 ? `IC de 95% da média simulada de ${formatBRL(summary.cost_ci95[0])} a ${formatBRL(summary.cost_ci95[1])}.` : ''} ${summary.comparable_iterations ? `O intervalo de Wilson de 95% para a probabilidade de economia nos pares comparáveis é ${rate(summary.wilson_low)} a ${rate(summary.wilson_high)}.` : 'O intervalo de Wilson exige pelo menos um par comparável.'}</p>
    ${
      steps.length
        ? table(
            [
              'Trajetórias',
              'Custo médio',
              'P95 do custo',
              'Atendimento',
              'P(economia > 0)',
              'Estabilidade',
            ],
            steps.map((step) =>
              row([
                number(step.iterations),
                formatBRL(step.mean_cost),
                formatBRL(step.p95_cost),
                rate(step.mean_fill_rate),
                rate(step.probability_positive),
                step.stable == null ? '—' : step.stable ? 'Sim' : 'Não demonstrada',
              ])
            )
          )
        : ''
    }
    <p>Mais trajetórias reduzem o erro da simulação. A adequação da proxy e da capacidade presumida precisa de validação independente.</p>
  </section>`;
}

export function renderPairedResults(result, settings, companyId) {
  const { summary: s, monthly = [], sensitivity = [], convergence = [], warnings = [] } = result;
  const { config, seed, iterations } = settings;
  const weight = companyId !== 'empresa2';
  const unit = weight ? 'kg' : 'R$';
  const mode = { premises: 'Premissas', demand: 'Demanda estocástica', combined: 'Combinado' }[
    config.mode
  ];
  const scope =
    config.utilization == null
      ? 'sem limite de capacidade'
      : `${rate(config.utilization)} de utilização presumida`;
  const comparable = s.comparable_iterations;
  const comparableNote = comparable
    ? `Economia calculada em ${number(comparable)} pares com serviço comparável e dentro da meta.`
    : 'Sem pares comparáveis dentro da meta. Economia indisponível.';
  return `<header class="ni-paired-status" id="niPairedStatus" tabindex="-1" data-testid="paired-results">
    <div><h2>${esc(mode)} · ${number(s.valid_iterations)} de ${number(iterations)} trajetórias válidas</h2>
    <p>${config.mode === 'premises' ? '' : esc(DISTRIBUTIONS[config.distribution || 'triangular']) + ' · '}Semente ${esc(seed)} · ${scope} · ${number(s.invalid_iterations)} inválidas</p></div>
    <button class="ni-button secondary" type="button" data-action="export-paired">Exportar análise em JSON</button>
  </header>
  ${warnings.length ? `<details class="ni-workspace-secondary-analytics"><summary>Ressalvas desta execução</summary><ul>${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
  <section class="ni-workspace-kpis" aria-label="Resultados pareados">
    ${kpi('Custo anual médio', formatBRL(s.mean_cost, true), 'Cenário simulado')}
    ${kpi('Economia média', pct(s.mean_saving_pct), 'Pares comparáveis')}
    ${kpi('P(economia > 0)', rate(s.probability_positive), 'Pares comparáveis')}
    ${kpi(weight ? 'Fill rate médio' : 'Cobertura média', rate(s.mean_fill_rate), weight ? 'Em kg' : 'Receita a preços constantes')}
  </section>
  <p class="ni-note" data-testid="paired-scope">${comparableNote} O custo de uma malha com menor atendimento pode cair por deixar demanda sem serviço.</p>
  ${renderPairedCharts(result)}
  <div class="ni-workspace-grid">
    <section class="ni-card ni-workspace-panel">
      <h2>Custos e economia anual</h2>
      ${metrics([
        ['Referência física média', formatBRL(s.mean_baseline_cost)],
        ['Custo no percentil 95', formatBRL(s.p95_cost)],
        ['Custo médio na cauda de 5%', formatBRL(s.cvar95_cost)],
        [
          'Economia · P10 / P50 / P90',
          [s.p10_saving_pct, s.p50_saving_pct, s.p90_saving_pct].map(pct).join(' / '),
        ],
        ['Orçamento fixo', formatBRL(s.canonical_cost)],
        ['Diferença média vs. orçamento', pct(s.mean_budget_saving_pct)],
      ])}
      <p>A economia usa a malha de referência recalculada em cada trajetória. A diferença contra o orçamento fixo é apenas descritiva.</p>
    </section>
    <section class="ni-card ni-workspace-panel" data-testid="paired-service">
      <h2>Atendimento anual e médias mensais</h2>
      ${metrics([
        ['Atendimento da referência', rate(s.baseline_fill_rate)],
        [`P(atingir meta de ${rate(config.target)})`, rate(s.probability_target)],
        ['P(sobrecarga antes de realocar)', rate(s.probability_overload)],
        [`Demanda mensal · ${unit}`, number(s.mean_demand)],
        [`Atendida · ${unit}`, number(s.mean_served)],
        [`Realocada · ${unit}`, number(s.mean_reallocated)],
        [`Sem atendimento · ${unit}`, number(s.mean_unserved)],
        ...(weight
          ? [
              [`Cobertura até ${number(config.distanceKm)} km`, rate(s.distance_coverage)],
              ['Distância média ponderada (km)', number(s.mean_distance_km, 1)],
            ]
          : []),
      ])}
      <p>Sobrecarga em ao menos um mês da trajetória. ${weight ? 'Cobertura por distância não mede prazo de entrega.' : 'A cobertura de receita pressupõe preços constantes.'}</p>
    </section>
  </div>
  ${config.mode === 'premises' ? '' : monthlyChart(monthly, unit)}
  ${sensitivityPanel(sensitivity)}
  ${convergencePanel(convergence, s)}
  <p>${companyId === 'empresa_mock' ? 'Dados sintéticos para demonstração.' : 'O JSON inclui resultados protegidos da empresa. Guarde-o em local privado.'}</p>`;
}

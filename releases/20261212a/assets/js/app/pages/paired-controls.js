import { reviewFields, parseReview, refreshReview } from './paired-review.js';
import { annualShock, shockText } from '../services/paired-external.js';
import { densityPreview, DISTRIBUTIONS } from './paired-density.js';
import { DEMAND_PROFILES } from '../../paired-engine/phase3/demand-profiles.js';
import { missingCapacityCds } from '../../paired-engine/phase3/demand-network.js';
import { resolveDemandProfile } from '../../paired-engine/phase3/demand-laws.js';
import { buildMonteCarloConfig } from '../../paired-engine/phase3/monte-carlo-engine.js';
import { escapeHtml as esc, formatNumber, table } from '../view-helpers.js';

const MODES = {
  premises: [
    'Premissas',
    'Frete, demanda agregada, estoque, taxa de carregamento e impacto tributário.',
  ],
  demand: ['Demanda estocástica', 'Demanda mensal por destino, com as demais premissas fixas.'],
  combined: ['Combinado', 'Demanda por destino e incerteza nas premissas de custo.'],
};
const METHOD = {
  premises:
    'Choques anuais com limites de engenharia. Os desvios dos perfis são hipóteses de sensibilidade. Um único fator de demanda vale para todos os destinos e meses.',
  demand:
    'Doze meses com demanda por destino. Os custos unitários ficam fixos. As dispersões das premissas servem apenas à análise de sensibilidade separada.',
  combined:
    'Doze meses com demanda por destino e choques anuais de custo. O fator agregado de demanda fica fixo para evitar dupla contagem.',
};
const DEFAULT_SETTINGS = {
  iterations: 1000,
  seed: 42,
  config: {
    mode: 'combined',
    distribution: 'triangular',
    profile: 'balanced',
    demandProfile: 'M1',
    proxy: 0,
    rho: null,
    temporalRho: 0,
    byUF: true,
    seasonal: true,
    transferFactor: 1,
    utilization: null,
    reallocate: true,
    target: 0.98,
    distanceKm: 500,
    capacities: {},
  },
};

export function parsePairedForm(form) {
  const fields = form.elements;
  const value = (name) => fields.namedItem(name)?.value;
  const checked = (name) => Boolean(fields.namedItem(name)?.checked);
  const manual =
    value('mode') !== 'premises' && value('distribution') === 'triangular' && checked('manual');
  const utilization = Number(value('utilization')) || null;
  const capacities =
    utilization === null
      ? {}
      : Object.fromEntries(
          [...form.querySelectorAll('[data-capacity-cd]')].map((input) => [
            input.dataset.capacityCd,
            input.valueAsNumber,
          ])
        );
  return {
    iterations: Number(value('iterations')),
    seed: Number(value('seed')),
    config: {
      ...parseReview(form),
      mode: value('mode'),
      externalYear: Number(value('externalYear')) || null,
      exposure: Number(value('exposure')) || 0.5,
      distribution: value('distribution'),
      triangle: manual
        ? {
            a: Number(value('minimum')),
            m: Number(value('mostLikely')),
            b: Number(value('maximum')),
          }
        : null,
      profile: value('profile'),
      demandProfile: value('demandProfile'),
      proxy: Number(value('proxy')),
      rho: value('rho') === 'auto' ? null : Number(value('rho')),
      byUF: !manual && checked('byUF') && !fields.namedItem('byUF').disabled,
      temporalRho: checked('temporalRho') ? 'auto' : 0,
      seasonal: checked('seasonal'),
      transferFactor: manual ? 1 : Math.sqrt(Number(value('varianceScale')) / 100),
      utilization,
      capacities,
      reallocate: utilization !== null && checked('reallocate'),
      target: Number(value('target')) / 100,
      distanceKm: Number(value('distanceKm') ?? 500),
      spread: Object.fromEntries(
        ['freight_multiplier', 'demand_multiplier', 'inventory_days', 'wacc', 'tax_multiplier'].map(
          (driver) => [driver, Number(value(`spread_${driver}`))]
        )
      ),
    },
  };
}

function select(name, label, options, selected) {
  const items = Object.entries(options).map(
    ([key, text]) =>
      `<option value="${esc(key)}"${String(selected) === key ? ' selected' : ''}>${esc(text)}</option>`
  );
  return `<label>${esc(label)}<select name="${name}">${items.join('')}</select></label>`;
}

function numeric(name, label, value, min, max, step = 1) {
  return `<label>${esc(label)}<input name="${name}" required type="number" value="${esc(value)}" min="${min}" max="${max}" step="${step}"></label>`;
}

function toggle(name, label, checked, disabled = false) {
  return `<label class="ni-paired-toggle"><input type="checkbox" name="${name}"${checked ? ' checked' : ''}${disabled ? ' disabled' : ''}>${esc(label)}</label>`;
}

function triangularPreview(companyId, config) {
  try {
    const profile = resolveDemandProfile(companyId, config);
    const tri = profile.distribution === 'triangular';
    const region = Object.entries(profile.byUF || {}).map(
      ([uf, v]) =>
        '<tr><td>' +
        esc(uf) +
        '</td><td>' +
        formatNumber(v.mean, 4) +
        '</td><td>' +
        formatNumber(v.sd * 100, 2) +
        '%</td><td>' +
        formatNumber(v.variance, 7) +
        '</td></tr>'
    );
    return `${densityPreview(profile)}
      ${tri ? '<div class="paired-limits">' + ['Mínimo', 'Moda', 'Máximo'].map((label, i) => '<span>' + label + ' <b>' + formatNumber([profile.a, profile.m, profile.b][i], 4) + '×</b></span>').join('') + '</div>' : ''}
      <p class="paired-meta">${config.triangle ? 'Limites manuais' : esc(profile.source)} · ρ espacial = ${formatNumber(profile.rho, 2)}${profile.rho_source === 'proxy' ? ' (proxy)' : profile.rho_source === 'scenario' ? ' (manual)' : ' (hipótese)'} · ρ temporal = ${formatNumber(profile.temporalRho, 2)}</p>
      ${region.length ? `<details><summary>Ajustes por UF · ${region.length}</summary>${table(['UF', 'Média', 'Desvio', 'Variância'], region)}</details>` : ''}
      <p>${profile.byUF ? 'Cada destino usa a curva de sua UF. ' : ''}A cobertura fora da amostra foi baixa nas proxies nacionais principais. ${companyId === 'empresa1' ? 'Varejo geral, 4 de 10 meses' : 'Produção de cosméticos, 3 de 10 meses'} dentro da faixa P5–P95 em 2026.</p>`;
  } catch (error) {
    return `<p role="alert">${esc(error.message)}</p>`;
  }
}

export function refreshPairedControls(form) {
  const companyId = form.dataset.company;
  const { mode, proxy, utilization } = parsePairedForm(form).config;
  const stress = parsePairedForm(form).config;
  form.querySelector('[data-shock-preview]').textContent = shockText(
    annualShock(companyId, stress)
  );
  form.elements.namedItem('exposure').disabled = !stress.externalYear;
  refreshReview(form, stress);
  const group = form.querySelector('[data-triangular]');
  form.querySelector('[data-mode-guide]').textContent = METHOD[mode];
  group.hidden = group.disabled = mode === 'premises';
  const capacities = form.querySelector('[data-capacities]');
  capacities.hidden = capacities.disabled = utilization == null;
  const regional = form.elements.namedItem('byUF');
  const field = (name) => form.elements.namedItem(name);
  const triangular = field('distribution').value === 'triangular';
  const manual = triangular && field('manual').checked;
  field('manual').disabled = !triangular;
  form.querySelector('[data-manual-toggle]').hidden = !triangular;
  for (const [key, hide] of [
    ['manual', !manual],
    ['calibration', manual],
  ]) {
    const node = form.querySelector('[data-' + key + ']');
    node.hidden = node.disabled = hide;
  }
  if (regional) regional.disabled = proxy !== 0 || manual;
  form.querySelector('[data-variance-value]').textContent = field('varianceScale').value + '%';
  const triangle = field('minimum');
  triangle.setCustomValidity(
    manual &&
      !(
        triangle.valueAsNumber <= field('mostLikely').valueAsNumber &&
        field('mostLikely').valueAsNumber <= field('maximum').valueAsNumber &&
        field('maximum').valueAsNumber > 0
      )
      ? 'Use mínimo ≤ moda ≤ máximo e máximo positivo.'
      : ''
  );
  const preview = form.querySelector('[data-triangle-preview]');
  if (!group.hidden) preview.innerHTML = triangularPreview(companyId, parsePairedForm(form).config);
}

export function resetPairedSpreadForProfile(form) {
  const preset = buildMonteCarloConfig({
    profile: form.elements.namedItem('profile').value,
  }).spread;
  for (const [driver, value] of Object.entries(preset)) {
    const input = form.elements.namedItem(`spread_${driver}`);
    if (input) input.value = String(value);
  }
}

export function renderPairedControls(state) {
  const companyId = state.context.company_id;
  const scenario = state.data.selected_scenario;
  const primary = DEMAND_PROFILES[companyId];
  const proxies = [primary, ...(primary.alternatives || [])].map((row) => row.label);
  const { iterations, seed, config: c } = state.ui.paired_config || DEFAULT_SETTINGS;
  const initial = resolveDemandProfile(companyId, c);
  const manual = c.triangle;
  const variance = Math.round(100 * (c.transferFactor ?? 1) ** 2);
  const spread = c.spread || buildMonteCarloConfig({ profile: c.profile }).spread;
  const modes = Object.entries(MODES).map(
    ([key, [label, description]]) =>
      `<label><input name="mode" type="radio" required value="${key}"${key === c.mode ? ' checked' : ''}><span><strong>${label}</strong>${description}</span></label>`
  );
  const missing = missingCapacityCds({ companyId, scenario, baselineBundle: state.data.baseline });
  const weight = companyId === 'empresa1';
  const unit = weight ? 'kg' : 'R$';
  const caps = missing
    .map(
      (cd) =>
        `<label>${esc(cd)} · ${unit}/mês<input type="number" required min="0" step="any" data-capacity-cd="${esc(cd)}" value="${esc(c.capacities?.[cd] ?? '')}"></label>`
    )
    .join('');
  const hidden = ' hidden disabled';
  return `<form id="niPairedForm" class="ni-card ni-form ni-paired-form" data-company="${companyId}">
    <fieldset><legend>O que deve variar em cada trajetória?</legend>
      <div class="ni-paired-modes">${modes.join('')}</div>
      <p class="paired-guide" data-mode-guide aria-live="polite">${METHOD[c.mode]}</p>
    </fieldset>
    <div class="ni-form-grid">
      ${numeric('iterations', 'Trajetórias anuais', iterations, 1, 20000)}
      ${numeric('seed', 'Semente', seed, 1, 4294967295)}
      ${select('profile', 'Dispersão das premissas', { conservative: 'Conservadora', balanced: 'Equilibrada', broad: 'Ampla' }, c.profile)}
    </div>
    <p>A mesma semente reproduz os sorteios. Com 1.000 pares independentes, a margem aproximada de 95% para uma proporção é de até 3,1 pontos percentuais. Com 300, chega a 5,7. Confira a convergência e a quantidade de pares elegíveis.</p>
    ${reviewFields(c, scenario, weight, state.data.baseline.model?.active_cds ?? scenario.changes.active_cds)}
    <details class="ni-paired-spread"><summary>Hipóteses de engenharia · conferir e editar desvios</summary>
      <p>Desvios assumidos antes dos limites, sem estimação histórica empresarial. Frete, demanda e tributos usam desvios relativos. Estoque varia em dias e a taxa em unidades decimais (0,02 equivale a 2 pontos percentuais).</p>
      <div class="ni-form-grid">
        ${numeric('spread_freight_multiplier', 'Frete · relativo', spread.freight_multiplier, 0, 1, 0.005)}
        ${numeric('spread_demand_multiplier', 'Demanda agregada · relativo', spread.demand_multiplier, 0, 1, 0.005)}
        ${numeric('spread_inventory_days', 'Estoque · dias', spread.inventory_days, 0, 365, 1)}
        ${numeric('spread_wacc', 'Taxa de carregamento · decimal', spread.wacc, 0, 1, 'any')}
        ${numeric('spread_tax_multiplier', 'Impacto tributário · relativo', spread.tax_multiplier, 0, 1, 0.005)}
      </div>
    </details>
    <fieldset><legend>Estresse com dados públicos</legend>
      <div class="ni-form-grid">
      ${select('externalYear', 'Variação anual', { 0: 'Sem choque adicional', 2022: '2022 sobre 2021', 2023: '2023 sobre 2022', 2024: '2024 sobre 2023', 2025: '2025 sobre 2024' }, c.externalYear || 0)}
      <fieldset${c.externalYear ? '' : ' data-off'}>${select('exposure', 'Repasse hipotético', { 0.5: '50% · parcial', 1: '100% · integral' }, c.exposure ?? 0.5).replace('<select ', c.externalYear ? '<select ' : '<select disabled ')}</fieldset>
      </div>
      <p class="paired-guide" data-shock-preview aria-live="polite">${shockText(annualShock(companyId, c))}</p>
      <details><summary>Como entram os dados da ANP, do Banco Central e do IBGE?</summary>
      <p>Premissas usa a variação do preço nacional de revenda do diesel S10 para o frete e a diferença da meta Selic para a taxa de carregamento. Demanda usa a variação do índice nacional de ${weight ? 'varejo geral' : 'produção de cosméticos'} para deslocar o nível anual, mesmo ao trocar a curva mensal. Combinado aplica os três choques.</p>
      <p>Comparamos médias anuais de 12 meses. O repasse é uma hipótese de estresse. Diesel cobre parte do frete e Selic não equivale ao custo de capital da empresa. As distribuições continuam ativas ao redor dos novos valores.</p></details>
    </fieldset>
    <fieldset data-triangular${c.mode === 'premises' ? hidden : ''}>
      <legend>Distribuição da demanda mensal</legend>
      <p class="paired-guide">O IBGE fornece a variação setorial. O ajuste principal usa o coeficiente de variação dos resíduos de 2022 a 2024. A transferência para a empresa é uma hipótese. A curva mostra o multiplicador antes da sazonalidade.</p>
      <div class="paired-law-grid"><div class="paired-law-options">
      ${select('distribution', 'Distribuição', DISTRIBUTIONS, c.distribution ?? 'triangular')}
      ${select('proxy', 'Referência setorial', proxies, c.proxy)}
      <div data-manual-toggle${initial.distribution === 'triangular' ? '' : ' hidden'}>${toggle('manual', 'Definir mínimo, moda e máximo', Boolean(manual))}</div>
      <fieldset data-manual${manual ? '' : hidden}>
        <div class="paired-triple">${numeric('minimum', 'Mínimo ×', initial.a, 0, 100, 'any')}${numeric('mostLikely', 'Moda ×', initial.m, 0, 100, 'any')}${numeric('maximum', 'Máximo ×', initial.b, 0, 100, 'any')}</div>
        <p>Os três valores substituem o ajuste regional. A média pode mudar. 1,00 equivale à demanda de referência.</p>
      </fieldset>
      <fieldset data-calibration${manual ? hidden : ''}>
        ${select('demandProfile', 'Ajuste da dispersão', { M1: 'Momentos · M1', low: 'Bootstrap · P10', moderate: 'Bootstrap · P50', high: 'Bootstrap · P90', M2: 'Quantis · M2', M3: 'Suporte ampliado · M3' }, c.demandProfile)}
        <label class="paired-slider">Variância relativa <output data-variance-value>${variance}%</output>
          <input name="varianceScale" type="range" min="0" max="400" step="1" value="${variance}">
        </label>
        <div class="paired-ticks"><span>0%</span><button type="button" data-action="reset-variance">Restaurar 100%</button><span>400%</span></div>
        <p>100% preserva a variância estimada. 400% dobra o desvio padrão. A uniforme e a lognormal mantêm os momentos da triangular.</p>
      </fieldset>
      </div>
      <div data-triangle-preview aria-live="polite">${triangularPreview(companyId, c)}</div></div>
      <div class="paired-dependence">
        ${select(
          'rho',
          'Dependência entre destinos',
          {
            auto: 'Automática',
            0: 'Independentes',
            0.5: 'Intermediária · 0,5',
            1: 'Choque comum',
          },
          c.rho ?? 'auto'
        )}

      <div class="ni-paired-switches">
        ${toggle('seasonal', 'Usar sazonalidade', c.seasonal)}
        ${toggle('temporalRho', 'Usar dependência temporal da proxy', c.temporalRho === 'auto')}
        ${weight ? toggle('byUF', 'Ajuste por UF · proxy principal', c.byUF, c.proxy !== 0 || Boolean(manual)) : ''}
      </div>
      </div>
    </fieldset>
    <fieldset><legend>Capacidade e atendimento</legend>
      <div class="ni-form-grid">
        ${select('utilization', 'Utilização presumida', { none: 'Sem limite', 0.7: '70%', 0.8: '80%', 0.9: '90%', 0.95: '95%' }, c.utilization ?? 'none')}
        ${numeric('target', 'Meta de atendimento (%)', Number((c.target * 100).toFixed(2)), 0, 100, 0.01)}
        ${weight ? numeric('distanceKm', 'Raio de cobertura (km)', c.distanceKm, 1, 50000) : ''}
      </div>
      <fieldset data-capacities${c.utilization == null ? hidden : ''}>
        ${toggle('reallocate', 'Realocar por rotas elegíveis com capacidade disponível', c.reallocate)}
        <p>Capacidade mensal hipotética = carga de referência do CD ÷ utilização. A 80%, há espaço para mais 25% da carga inicial. A 95%, a margem cai para 5,3%. ${caps ? 'Informe a capacidade de cada CD sem carga de referência.' : ''}</p>
        ${caps ? `<div class="ni-form-grid">${caps}</div>` : ''}
      </fieldset>
      <p>${weight ? 'O atendimento é medido em kg. O raio indica cobertura geográfica.' : 'O atendimento usa receita a preços constantes. Não há peso ou distância confiável para esse indicador.'} A meta é uma hipótese de serviço, sem medição de prazo de entrega.</p>
    </fieldset>
    <div class="ni-actions"><button type="submit" class="ni-button primary" data-testid="paired-run">Executar Monte Carlo pareado</button></div>
  </form>`;
}

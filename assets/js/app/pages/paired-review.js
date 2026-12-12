import { escapeHtml as esc, formatBRL, formatNumber, table } from '../view-helpers.js';
const drivers = {
  freight_multiplier: 'Frete ×',
  storage_multiplier: 'Armazenagem ×',
  inventory_days: 'Estoque · dias',
  wacc: 'Taxa anual · decimal',
};
const names = ['cmv', 'pooling', 'es', 'distributionPct', 'credit', 'fixedShare'];
const criteria = {
  total_cost: 'Custo total',
  service_quality: 'Atendimento',
  overload: 'Sobrecarga',
};
const select = (name, label, options, value) =>
  `<label>${label}<select name="${name}">${Object.entries(options)
    .map(([k, v]) => `<option value="${k}" ${value === k ? 'selected' : ''}>${v}</option>`)
    .join('')}</select></label>`;
const input = (name, label, value, max = 100, required = false) =>
  `<label>${label}<input type="number" name="${name}" min="0" max="${max}" step="any" value="${esc(value ?? '')}" ${required ? 'required' : ''}></label>`;
export function reviewFields(c, scenario, weight, cds) {
  const days = Number(scenario.changes.inventory_days ?? 60);
  const defaults = {
    freight_multiplier: [0.92, 1, 1.08],
    storage_multiplier: [0.6, 1, 1.4],
    inventory_days: [Math.max(0, days - 9), days, Math.min(365, days + 9)],
    wacc: [0.08, 0.11, 0.14],
  };
  const law = c.premiseLaw ?? 'triangular';
  return `<fieldset data-cost-laws ${c.mode === 'demand' ? 'hidden disabled' : ''}><legend>Distribuições anuais de custo</legend>
 ${select('premiseLaw', 'Frete, armazenagem, estoque e taxa', { triangular: 'Triangular · limites editáveis', normal: 'Normal com cortes · armazenagem fixa' }, law)}
 <fieldset data-cost-triangles ${law === 'triangular' ? '' : 'hidden disabled'}>
 <p>Faixas exploratórias. Armazenagem e taxa seguem os intervalos da revisão. Frete ±8% e estoque ±9 dias são hipóteses ajustáveis. A moda substitui a premissa central de dias e taxa. O frete multiplica o cenário. O estresse externo desloca frete e taxa.</p>
 ${Object.entries(drivers)
   .map(
     ([key, label]) =>
       `<div class="paired-triple">${(c.triangles?.[key] ?? defaults[key]).map((v, i) => input(key + i, label + ' · ' + ['mín.', 'moda', 'máx.'][i], v, key === 'wacc' ? 1 : key === 'inventory_days' ? 365 : 100, true)).join('')}</div>`
   )
   .join('')}
 <p>As curvas acima substituem os desvios correspondentes. Tributos e demanda agregada, quando ativos, mantêm a normal com cortes.</p></fieldset></fieldset>
 <details class="paired-review"><summary>Custos por CD, estoque e política fiscal</summary>
 <p>Campos vazios mantêm as premissas da base. Sem tarifas próprias, o resultado depende de aproximações. Use apenas parâmetros compatíveis com o período e a unidade da base.</p>
 <div class="ni-form-grid">
 ${select('regime', 'Regime das duas malhas', { '': 'Do cenário', current: 'Atual', reform_2026: '2026 · compensação integral', reform_2027_2028: '2027–2028', transition_2029: '2029', transition_2030: '2030', transition_2031: '2031', transition_2032: '2032', reform_full_2033: '2033', disabled: 'Sem tributos' }, c.regime)}
 ${input('es', 'Redução de ICMS na origem ES (%)', c.es)}
 ${input('credit', 'Crédito sobre CBS e IBS elegíveis (%)', c.credit)}
 ${input('fixedShare', 'Parcela fixa da armazenagem (%)', c.fixedShare)}
 ${input('cmv', 'Custo da mercadoria / receita (%)', c.cmv)}
 ${input('pooling', 'Redução de estoque por consolidação (%)', c.pooling)}
 ${weight ? select('routeRule', 'Prioridade de atendimento', { original: 'Manter CD e depois menor distância', lowest_freight: 'Menor tarifa por kg entre CDs ativos' }, c.routeRule) : input('distributionPct', 'Distribuição / receita (%)', c.distributionPct)}
 </div>
 ${weight ? '' : '<label class="ni-paired-toggle"><input type="checkbox" name="freightBudget" ' + (c.freightBudget ? 'checked' : '') + '>Ratear o orçamento industrial de frete</label><p>Distribuição por receita total e transferência por receita via CD. Deixe o percentual de distribuição vazio. A coincidência na referência é construída e não valida tarifas.</p>'}
 <p>Ao informar a parcela fixa, o custo de armazenagem da referência se divide entre o fixo médio por CD e o variável por unidade atendida via CD. É uma hipótese de rateio. Para tarifas específicas, deixe esse campo vazio.</p>
 <p>Consolidação só para malhas alteradas, com custo da mercadoria informado. Incentivo opcional sobre a parcela de ICMS do ES. A transição usa pesos de engenharia e compensação integral em 2026. A partir de 2027, o crédito informado substitui o percentual da categoria nos fluxos elegíveis. O regime atual aproxima ICMS. PIS, Cofins, ISS e IPI não estão recompostos integralmente. Compare as malhas dentro de cada regime.</p>
 <p>CDs da referência · ${esc(cds.join(' · '))}</p>
 <label>Tarifas por CD e segmento · JSON opcional<textarea rows="5" name="tariffs" spellcheck="false" placeholder="{}">${esc(c.tariffs ?? '')}</textarea></label>
 <p>Em storage_by_cd, inclua todos os CDs com custo fixo mensal e custo por ${weight ? 'kg' : 'real de receita'}. Em freight_segments, informe o fator de distribuição por UF de destino ou pela chave CD→UF, que tem prioridade. Exemplo de formato com valores fictícios</p>
 <pre>${esc(JSON.stringify({ storage_by_cd: { [cds[0] ?? 'CD']: { fixed_monthly: 1000, [weight ? 'variable_per_kg' : 'variable_per_brl']: 0.02 } }, freight_segments: { SP: { multiplier: 1.05 } }, ...(weight ? { transfer_rates: { [cds[0] ?? 'CD']: { rate_per_kg: 0.1, source: 'Cotação de exemplo' } } } : {}) }, null, 2))}</pre>
 ${weight ? `<label class="ni-paired-toggle"><input type="checkbox" name="strict" ${c.strict ? 'checked' : ''}>Bloquear simulação sem tarifa própria de transferência por CD com fonte</label>` : ''}
 </details>
 <details class="paired-review"><summary>Comparar alternativas e ajustar pesos</summary>
 ${select('compare', 'Malhas adicionais', { '': 'Somente o par selecionado', close: 'Fechar um CD de cada vez', single: 'Manter um único CD de cada vez' }, c.compare)}
 <p>Cada malha recebe a mesma sequência de sorteios. O tempo cresce com o número de alternativas. Pesos iguais são um ponto de partida exploratório. O sistema normaliza a soma.</p>
 <div class="ni-form-grid">${Object.entries(criteria)
   .map(([key, label]) => input('weight_' + key, label, c.weights?.[key] ?? 1, 100, true))
   .join('')}</div></details>`;
}
export function parseReview(form) {
  const field = (k) => form.elements.namedItem(k);
  const val = (k) => field(k)?.value;
  return {
    premiseLaw: val('premiseLaw'),
    triangles: Object.fromEntries(
      Object.keys(drivers).map((k) => [k, [0, 1, 2].map((i) => Number(val(k + i)))])
    ),
    regime: val('regime'),
    tariffs: val('tariffs'),
    freightBudget: !!field('freightBudget')?.checked,
    strict: !!field('strict')?.checked,
    routeRule: val('routeRule'),
    compare: val('compare'),
    weights: Object.fromEntries(Object.keys(criteria).map((k) => [k, Number(val('weight_' + k))])),
    ...Object.fromEntries(names.map((k) => [k, val(k) ? Number(val(k)) : null])),
  };
}
export function refreshReview(form, c) {
  for (const [key, hide] of [
    ['cost-laws', c.mode === 'demand'],
    ['cost-triangles', c.premiseLaw !== 'triangular'],
  ]) {
    const group = form.querySelector('[data-' + key + ']');
    group.hidden = group.disabled = hide;
  }
}
const n = (x, d = 2) => (Number.isFinite(x) ? formatNumber(x, d) : '—');
const pct = (x) => (Number.isFinite(x) ? n(100 * x) + '%' : '—');
const cash = (x) => (Number.isFinite(x) ? formatBRL(x) : '—');
const row = (values) => '<tr>' + values.map((v) => '<td>' + esc(v) + '</td>').join('') + '</tr>';
export function reviewResults(r) {
  const s = r.summary,
    d = s.paired_difference;
  if (!d) return '';
  const { fit, comparison: g, base, candidate } = r.diagnostics;
  const fitRow = (name, t) => row([name, t.n ?? '—', n(t.d, 3), n(t.p, 4), t.covered ?? '—']);
  const check = base.reconstruction;
  return `<section class="ni-card ni-workspace-panel" data-testid="paired-audit">
 <h2>Economia anual em reais</h2>
 <p>Referência menos candidata. Valores positivos indicam redução de custo. A robustez mede a parcela de todas as trajetórias válidas que simultaneamente são comparáveis e geram economia.</p>
 ${table(['Média', 'Desvio', 'P5 / P50 / P95', 'IC 95% da média¹', 'Robustez', 'IC 95% de Wilson'], [row([cash(d.mean), cash(d.sd), d.quantiles?.map(cash).join(' / ') ?? '—', d.ci95?.map(cash).join(' a ') ?? '—', pct(s.robust_share), s.robust_ci95.map(pct).join(' a ')])])}
 <p>¹ Aproximação normal para o erro de simulação da média dos pares comparáveis. A incerteza nas hipóteses permanece.</p>
 <h3>Conferência das bases</h3>
 <p>Regime · ${esc(candidate.tax_regime)}. ${candidate.fiscal_coverage_limited ? 'Cobertura fiscal limitada. ' : ''}Desvio da referência física central frente ao orçamento · ${n(s.reference_gap_pct)}%. O escopo pode variar. Compare malhas dentro do mesmo regime.</p>
 <p>${candidate.storage_method === 'aggregate_fixed_share' ? 'Rateio de armazenagem com ' + n(r.config.fixedShare) + '% de parcela fixa.' : candidate.storage_method?.startsWith('explicit') ? 'Armazenagem fixa e variável por CD.' : 'Armazenagem estimada pelas regras da base, sem tarifa marginal própria.'} ${r.config.cmv != null ? 'Estoque calculado sobre o custo informado.' : 'Estoque com custo legado, sem confirmação do valor da mercadoria.'} ${r.company_id === 'empresa2' ? (candidate.freight_budget ? 'Frete rateado pelo orçamento. Distribuição de ' + n(100 * candidate.freight_budget.distribution_per_brl) + '% sobre a receita e transferência de ' + n(100 * candidate.freight_budget.transfer_per_brl_via_cd) + '% sobre a receita via CD.' : 'Frete sem peso CIF · ' + n(r.config.distributionPct ?? 2.5) + '% da receita antes de segmentação. Transferência incremental apenas nas realocações.') : r.config.strict ? 'Transferência com tarifa exigida.' : candidate.transfer_excluded ? 'Transferência excluída por falta de tarifa.' : 'Transferência por kg com fonte informada.'}</p>
 <details><summary>Conferir a referência por componente</summary>
 ${table(
   ['Componente', 'Orçamento', 'Modelo central', 'Desvio (%)'],
   s.reconciliation.map((t) =>
     row([
       {
         transfer: 'Transferência',
         distribution: 'Distribuição',
         storage: 'Armazenagem',
         inventory: 'Estoque',
         tax: 'Tributos',
       }[t.key],
       cash(t.budget),
       cash(t.amount),
       n(t.gap_pct),
     ])
   )
 )}
 <p>Desvio = (modelo central ÷ orçamento − 1) × 100. Confira escopo fiscal, utilização, preços e tarifas antes de interpretar a diferença. A referência inclui a política e os choques selecionados.</p>
 ${r.company_id === 'empresa2' ? '' : '<p>Transferência própria em ' + candidate.transfer_overrides + ' de ' + candidate.route_count + ' rotas candidatas. Sem tarifas para toda a rede, a transferência fica fora da comparação. O valor contábil zero no modelo representa exclusão.</p>'}
 <p>Rotas candidatas com origem ES · ${candidate.es_origin_templates}. Sem categoria e alíquota explícitas, o Imposto Seletivo fica fora do cálculo.</p></details>
 <p>Reconstrução da distribuição no mesmo CD · erro percentual absoluto médio ${check?.distribution_mape_pct != null ? n(check.distribution_mape_pct) + '% em ' + check.same_cd_flow_count + ' fluxos' : 'indisponível'}. A conferência interna pode reutilizar insumos da própria base.</p>
 </section>
 ${
   r.config.mode === 'premises'
     ? ''
     : `<section class="ni-card ni-workspace-panel" data-testid="paired-fit"><h2>Aderência da demanda fora da amostra</h2>
 ${
   fit
     ? `<p>${esc(fit.source)} · resíduos de janeiro a outubro de 2026. Teste de Kolmogorov–Smirnov da distribuição selecionada. A linha Brasil testa a curva nacional.</p>
 ${table(['Série', 'Meses', 'D', 'p estimado', 'Dentro de P5–P95'], [fitRow('Brasil', fit.national)])}
 ${
   fit.regions.length
     ? `<details><summary>Aderência das curvas estaduais</summary>${table(
         ['UF', 'Meses', 'D', 'p estimado', 'Dentro de P5–P95'],
         fit.regions.map((v) => fitRow(v.uf, v))
       )}</details>`
     : ''
 }
 <p>Um p pequeno indica incompatibilidade sob a hipótese de meses independentes e parâmetros fixos. Usamos 9.999 réplicas. Amostra curta, autocorrelação, ajustes manuais e múltiplos testes limitam a interpretação. A proxy setorial não valida a demanda empresarial.</p>`
     : '<p>Teste indisponível para curva constante ou série ausente.</p>'
 }</section>`
 }
 ${
   g
     ? `<section class="ni-card ni-workspace-panel" data-testid="paired-frontier"><h2>Comparação de malhas</h2>
 <p>Pesos de custo, atendimento e sobrecarga · ${Object.values(g.weights).map(pct).join(' / ')}. Min–máx de 0 a 100 entre elegíveis, com 50 para critérios constantes. A soma ponderada usa o tributo uma vez, no custo total.</p>
 ${table(
   ['Malha', 'Custo médio', 'Atendimento', 'Sobrecarga', 'Robustez', 'Pareto', 'Pontos', 'Posição'],
   g.rows.map((v) =>
     row([
       v.scenario_name,
       cash(v.total_cost),
       pct(v.service_quality),
       pct(v.overload),
       pct(v.robust),
       v.eligible ? (v.pareto ? 'Sim' : 'Não') : '—',
       n(v.score, 4),
       v.rank ?? '—',
     ])
   )
 )}
 <p>Somente malhas com todas as trajetórias válidas, comparáveis à referência e na meta entram na classificação. Pareto considera os três critérios. Pontuações iguais dividem posição. ${g.rows[1]?.eligible && g.rows[0].score - g.rows[1].score < 0.02 ? 'A diferença entre as duas primeiras é inferior a 0,02 ponto.' : ''}</p>
 ${g.errors.map((e) => `<p>${esc(e.name)} · ${esc(e.reason)}</p>`).join('')}</section>`
     : ''
 }`;
}

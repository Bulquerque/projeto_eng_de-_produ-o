import { retailExample } from '../services/paired-demo.js';
import { escapeHtml as esc, sectionTabs } from '../view-helpers.js';
import { renderPairedControls } from './paired-controls.js';
import { renderPairedResults } from './paired-results.js';

function panel(state) {
  const demo = state.context.company_id === 'empresa_mock';
  if (demo && !state.ui.paired_running && (state.ui.loading || !state.data.baseline)) {
    return '<section class="ni-card ni-workspace-panel" role="status">Preparando a rede de demonstração…</section>';
  }
  if (
    !demo &&
    (!state.data.selected_scenario || !state.data.scenario_result || state.ui.scenario_draft_dirty)
  ) {
    return `<section class="ni-card ni-workspace-panel"><h2>Defina a malha candidata</h2>
      <p>Simule o cenário desejado antes de comparar as duas malhas. A seleção acima também permite carregar um cenário existente.</p>
      <a class="ni-button primary" href="#/network/scenarios/build" data-route="#/network/scenarios/build">Construir cenário</a></section>`;
  }
  if (state.ui.paired_running) {
    return `<section class="ni-card ni-workspace-panel" role="status">
      <h2>Simulando as duas malhas</h2>
      <progress id="niPairedProgress" aria-label="Progresso da simulação" max="100" value="0"></progress>
      <p>Permaneça nesta aba. Ao sair, a simulação será interrompida.</p>
      <button class="ni-button secondary" type="button" data-action="cancel-paired">Cancelar simulação</button>
    </section>`;
  }
  const result = state.data.paired_risk;
  let controls;
  try {
    if (demo) {
      const { companyId, baselineBundle, selectedScenario } = retailExample();
      controls = renderPairedControls({
        ...state,
        context: { company_id: companyId },
        data: { selected_scenario: selectedScenario, baseline: baselineBundle },
      });
    } else controls = renderPairedControls(state);
  } catch (error) {
    return `<p role="alert" class="ni-alert error">Não foi possível preparar a malha. ${esc(error.message)}</p>`;
  }
  if (result)
    return `<details class="ni-workspace-secondary-analytics"><summary>Rever parâmetros ou simular novamente</summary>${controls}</details>
    ${renderPairedResults(result, state.ui.paired_config, state.context.company_id)}`;
  return `${state.ui.paired_error ? `<p role="alert" id="niPairedStatus" tabindex="-1" class="ni-alert error">${esc(state.ui.paired_error)}</p>` : ''}${controls}`;
}

export function renderPairedRisk(state) {
  const demo = state.context.company_id === 'empresa_mock';
  const scenario = demo ? retailExample().selectedScenario : state.data.selected_scenario;
  return `<section class="ni-workspace-page ni-paired" data-testid="page-paired">
    <header class="ni-page-heading ni-workspace-header">
      <div class="ni-workspace-header-copy">
        <p class="ni-eyebrow">Cenários · Monte Carlo pareado</p>
        <h1>Custo e nível de serviço</h1>
        <p>Compare duas malhas sob a mesma demanda e os mesmos choques de custo.</p>
      </div>
      <aside class="ni-workspace-header-context">
        <span>Malha candidata</span>
        <strong>${esc(scenario?.scenario_name || scenario?.scenario_id || 'Aguardando simulação')}</strong>
        <small>Análise exploratória · 12 meses</small>
      </aside>
    </header>
    <div class="ni-workspace-tabs">${sectionTabs('scenarios', state.ui.route)}</div>
    ${demo ? '<div class="paired-demo"><strong>Demonstração</strong> Rede fictícia de varejo com seis destinos. Selecione uma empresa no topo para analisar a operação real.</div>' : ''}
    ${panel(state)}
  </section>`;
}

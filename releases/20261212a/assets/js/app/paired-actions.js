import { runPairedWorker } from './services/paired-runner.js';
import { retailExample } from './services/paired-demo.js';
export function createPairedActions({ root, store, getProvider, operationGuard, showToast }) {
  let pending = null;
  const { beginAction, isCurrentAction, finishAction } = operationGuard;

  function cancelPaired() {
    pending?.abort();
  }

  async function runPaired(settings) {
    const activeProvider = getProvider();
    const current = store.getState();
    const companyId = current.context.company_id;
    const selectedScenario = current.data.selected_scenario;
    const demo = companyId === 'empresa_mock';
    if (
      !activeProvider ||
      (!demo &&
        (!activeProvider.runPairedRisk || !selectedScenario || !current.data.scenario_result))
    ) {
      showToast('Selecione e simule um cenário de uma empresa protegida.', 'error');
      return;
    }
    const action = beginAction('paired', activeProvider, companyId);
    if (!action) return;
    const controller = new AbortController();
    pending = controller;
    store.update((state) => {
      state.ui.loading = true;
      state.ui.paired_running = true;
      state.ui.paired_config = settings;
      state.ui.paired_error = null;
      state.data.paired_risk = null;
    });
    try {
      const execute = demo
        ? ({ signal, onProgress }) =>
            runPairedWorker({ ...settings, ...retailExample() }, { signal, onProgress })
        : (args) => activeProvider.runPairedRisk(args);
      const result = await execute({
        ...settings,
        selectedScenario,
        signal: controller.signal,
        onProgress(percent) {
          if (!isCurrentAction(action)) return;
          const progress = root.querySelector('#niPairedProgress');
          if (progress) progress.value = percent;
        },
      });
      if (!isCurrentAction(action) || controller.signal.aborted) return;
      if (demo) {
        result.company_id = companyId;
        result.decision_use = 'demo_only';
        result.warnings = [
          'Demonstração com rede e valores sintéticos. Não use como evidência empresarial.',
          ...result.warnings.slice(0, 2),
          ...result.warnings.slice(3),
        ];
      }
      store.update(
        (state) => {
          if (state.data.selected_scenario === selectedScenario) state.data.paired_risk = result;
        },
        { notify: false }
      );
    } catch (error) {
      if (!isCurrentAction(action) || controller.signal.aborted) return;
      store.update(
        (state) => {
          state.ui.paired_error = error.message || 'Não foi possível executar a análise.';
        },
        { notify: false }
      );
    } finally {
      if (pending === controller) pending = null;
      if (isCurrentAction(action)) {
        store.update((state) => {
          state.ui.loading = false;
          state.ui.paired_running = false;
        });
        root.querySelector('#niPairedStatus')?.focus();
      }
      finishAction(action);
    }
  }

  async function exportPaired() {
    const state = store.getState();
    const result = state.data.paired_risk;
    if (!result) return;
    const companyId = state.context.company_id;
    const { triggerBrowserDownload } = await import('../phase5/export-center.js');
    if (store.getState().data.paired_risk !== result) return;
    const { summary, config, sensitivity, monthly, convergence, warnings, samples } = result;
    const report = {
      company_id: companyId,
      scenario_id: result.scenario_id,
      decision_use: result.decision_use,
      input: state.ui.paired_config,
      config,
      summary,
      sensitivity,
      monthly,
      convergence,
      warnings,
      samples,
      diagnostics: result.diagnostics,
      invalid_draws: result.invalid_draws,
    };
    triggerBrowserDownload(
      'monte-carlo-pareado-' + companyId + '.json',
      JSON.stringify(report, null, 2),
      'application/json'
    );
  }

  return { runPaired, cancelPaired, exportPaired };
}

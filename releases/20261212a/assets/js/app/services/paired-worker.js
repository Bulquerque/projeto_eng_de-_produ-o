import { annualShock, applyShock } from './paired-external.js';
import { reviewedRun } from '../../paired-engine/phase3/paired-comparison.js';

// One run per worker. Keep the protected bundle in memory only for this run.
self.onmessage = ({ data }) => {
  let sent = 0;
  try {
    const shock = annualShock(data.companyId, data.config);
    const result = reviewedRun({
      ...data,
      config: { ...data.config, externalRateShift: shock?.wacc ?? 0 },
      selectedScenario: applyShock(data.selectedScenario, shock),
      onProgress(fraction) {
        const progress = Math.floor(fraction * 100);
        if (progress <= sent) return;
        sent = progress;
        self.postMessage({ progress });
      },
    });
    result.diagnostics.external_shock = shock;
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error.message || 'Falha na simulação pareada.' });
  }
};

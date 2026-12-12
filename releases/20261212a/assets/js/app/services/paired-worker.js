import { runPairedMonteCarlo } from '../../paired-engine/phase3/paired-monte-carlo.js';

// One run per worker. Keep the protected bundle in memory only for this run.
self.onmessage = ({ data }) => {
  let sent = 0;
  try {
    const result = runPairedMonteCarlo({
      ...data,
      onProgress(fraction) {
        const progress = Math.floor(fraction * 100);
        if (progress <= sent) return;
        sent = progress;
        self.postMessage({ progress });
      },
    });
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error.message || 'Falha na simulação pareada.' });
  }
};

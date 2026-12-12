export function runPairedWorker(input, { signal, onProgress } = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  const worker = new Worker(new URL('./paired-worker.js', import.meta.url), { type: 'module' });
  let abort;
  return new Promise((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => {
      if (data.error) reject(new Error(data.error));
      else if (data.result) resolve(data.result);
      else onProgress?.(data.progress);
    };
    worker.onerror = worker.onmessageerror = () =>
      reject(
        new Error('Falha ao executar a simulação no navegador. Recarregue e tente novamente.')
      );
    worker.postMessage(input);
  }).finally(() => {
    signal?.removeEventListener('abort', abort);
    worker.terminate();
  });
}

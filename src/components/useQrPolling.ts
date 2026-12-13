import { useCallback, useEffect, useRef } from 'react';

// One owner per QR request, including the period before the image is ready.
export function useQrPolling() {
  const current = useRef<AbortController | null>(null);
  const stopQrPoll = useCallback(() => {
    current.current?.abort();
    current.current = null;
  }, []);
  useEffect(() => stopQrPoll, [stopQrPoll]);

  const beginQr = useCallback(() => {
    stopQrPoll();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    const poll = (check: () => Promise<void>, delay: number) => {
      if (signal.aborted) return;
      const run = async () => {
        if (signal.aborted) return;
        try {
          await check();
        } catch { /* retry transient failures while this QR is still active */ }
        if (!signal.aborted) timer = window.setTimeout(run, delay);
      };
      let timer = window.setTimeout(run, delay);
      signal.addEventListener('abort', () => window.clearTimeout(timer), { once: true });
    };
    return { signal, poll };
  }, [stopQrPoll]);
  return { beginQr, stopQrPoll };
}

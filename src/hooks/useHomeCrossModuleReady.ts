import { useEffect, useState } from 'react';

const HOME_CROSS_MODULE_DELAY_MS = 300;

export function useHomeCrossModuleReady(enabled: boolean) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => setReady(true), HOME_CROSS_MODULE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [enabled]);

  return ready;
}

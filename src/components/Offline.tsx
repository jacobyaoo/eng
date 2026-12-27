import { tr } from '../i18n';
import { useEffect, useState } from 'react';

// Only Home can activate a waiting version. Other tabs may still be studying.
export function OfflineNotice() {
  const [waiting, setWaiting] = useState<ServiceWorker>();
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  useEffect(() => {
    const controller = new AbortController();
    const options = { signal: controller.signal };
    function connection() {
      setOffline(!navigator.onLine);
    }
    window.addEventListener('online', connection, options);
    window.addEventListener('offline', connection, options);
    if ('serviceWorker' in navigator && document.querySelector('link[rel="manifest"]')) {
      navigator.serviceWorker
        .register('/sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          if (options.signal.aborted) return;
          function watch() {
            if (reg.waiting && reg.active) setWaiting(reg.waiting);
            const worker = reg.installing;
            worker?.addEventListener(
              'statechange',
              () => {
                if (worker.state === 'installed' && reg.active) setWaiting(worker);
              },
              options,
            );
          }
          watch();
          reg.addEventListener('updatefound', watch, options);
          document.addEventListener(
            'visibilitychange',
            () => {
              if (!document.hidden && navigator.onLine) void reg.update().catch(() => {});
            },
            options,
          );
        })
        .catch(() => {
          if (!options.signal.aborted) setFailed(true);
        });
    }
    return () => controller.abort();
  }, []);
  function activate() {
    if (!waiting) return;
    if (waiting.state === 'activated' || waiting.state === 'redundant') return location.reload();
    waiting.addEventListener('statechange', () => {
      if (waiting.state === 'activated') location.reload();
    });
    waiting.postMessage({ type: 'SKIP_WAITING' });
  }
  if (waiting)
    return (
      <button className="update-ready" onClick={activate}>
        {tr('Update ready · Refresh ↻')}
      </button>
    );
  if (offline || failed)
    return (
      <small role="status">
        {offline
          ? tr('Offline · Progress saved on this device')
          : tr('Offline install unavailable · Reopen online to retry')}
      </small>
    );
  return null;
}

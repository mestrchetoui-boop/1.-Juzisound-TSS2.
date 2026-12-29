/* Juzisound TSS-2 — Live In-App OTA Cache Interceptor
 * Serves synced web bundle assets from Cache Storage ("juzisound-live-ota-v1") first
 * so in-app updates apply instantly and stay 100% offline on stage without touching IndexedDB.
 */
const OTA_CACHE_NAME = 'juzisound-live-ota-v1';

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Only intercept same-origin requests
  if (url.origin !== self.location.origin) return;

  // Never intercept dev internals, API endpoints, or the service worker scripts themselves
  const p = url.pathname;
  if (
    p.startsWith('/@') ||
    p.startsWith('/src/') ||
    p.startsWith('/node_modules/') ||
    p.startsWith('/api/') ||
    p.endsWith('/sw.js') ||
    p.endsWith('/ota-sw.js') ||
    p.endsWith('/registerSW.js') ||
    p.endsWith('/version.json') ||
    p.endsWith('/ota-manifest.json')
  ) {
    return;
  }

  // Skip Vite dev server port 3000 so live editing stays fresh
  if (url.hostname === 'localhost' && url.port === '3000') return;

  event.respondWith(
    (async () => {
      try {
        const hasOta = await caches.has(OTA_CACHE_NAME);
        if (hasOta) {
          const otaCache = await caches.open(OTA_CACHE_NAME);
          const isNav = req.mode === 'navigate' || p === '/' || p.endsWith('/index.html');
          if (isNav) {
            const hit =
              (await otaCache.match('/index.html', { ignoreSearch: true })) ||
              (await otaCache.match('/', { ignoreSearch: true }));
            if (hit) return hit;
          } else {
            const hit =
              (await otaCache.match(p, { ignoreSearch: true })) ||
              (await otaCache.match(req, { ignoreSearch: true }));
            if (hit) return hit;
          }
        }
      } catch {
        // Fall through to network / Workbox caches
      }

      try {
        return await fetch(req);
      } catch (err) {
        const fallback = await caches.match(req, { ignoreSearch: true });
        if (fallback) return fallback;
        if (req.mode === 'navigate') {
          const navFallback = await caches.match('/index.html', { ignoreSearch: true });
          if (navFallback) return navFallback;
        }
        throw err;
      }
    })()
  );
});

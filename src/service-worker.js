/* Journey's offline worker. */
const CACHE_NAME = `journey-shell-${__JOURNEY_BUILD_ID__}`;
const scope = self.registration.scope;
const indexUrl = new URL('index.html', scope).href;
const rootUrl = new URL('./', scope).href;
const shellFiles = [...new Map(
  self.__WB_MANIFEST.map((entry) => [new URL(entry.url, scope).href, entry])
).values()];

async function cacheShell() {
  const cache = await caches.open(CACHE_NAME);
  await Promise.all(shellFiles.map(async (entry) => {
    const url = new URL(entry.url, scope).href;
    const response = await fetch(new Request(url, { cache: 'no-store' }));
    if (!response.ok) throw new Error(`Journey shell asset failed: ${entry.url}`);
    await cache.put(url, response);
  }));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    await cacheShell();
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await self.clients.claim();
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name !== CACHE_NAME && (name.startsWith('journey-shell-') || name.startsWith('workbox-precache-')))
      .map((name) => caches.delete(name)));
  })());
});

async function handleNavigation(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response?.ok) {
      await cache.put(indexUrl, response.clone());
      await cache.put(rootUrl, response.clone());
    }
    return response;
  } catch {
    const cached = (await cache.match(indexUrl, { ignoreVary: true })) || (await cache.match(rootUrl, { ignoreVary: true }));
    if (cached) return cached;
    return new Response(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Journey · 离线</title><body style="font-family:sans-serif;padding:3rem;background:#f5f8fc;color:#17212b"><h1>Journey 暂时离线</h1><p>本机记录仍然安全。请联网后再打开一次，让页面完成首次安装。</p></body></html>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}

async function handleAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  const url = new URL(request.url);
  const refresh = url.pathname.endsWith('/app.js') || url.pathname.endsWith('/styles.css');
  if (refresh) {
    try {
      const response = await fetch(request, { cache: 'no-store' });
      if (response?.ok) {
        await cache.put(request, response.clone());
        return response;
      }
    } catch {
      // The current build's cached shell is the offline fallback.
    }
  }
  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response?.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(handleNavigation(request));
    return;
  }
  event.respondWith(handleAsset(request));
});

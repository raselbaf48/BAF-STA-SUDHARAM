const PWA_SW_VERSION = 'v33';
const IDENTITY_CACHE = 'baf-pwa-identity-v1';
const SHELL_FALLBACK_CACHE = `baf-shell-${PWA_SW_VERSION}`;
let activeOfficePwaData = null;

function dataUrlToUint8Array(dataUrl) {
  try {
    const parts = String(dataUrl || '').split(',');
    if (parts.length < 2) return null;
    const raw = atob(parts[1]);
    const arr = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      arr[i] = raw.charCodeAt(i);
    }
    return arr;
  } catch (e) {
    return null;
  }
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((k) => k !== SHELL_FALLBACK_CACHE && k !== IDENTITY_CACHE).map((k) => caches.delete(k))
        );
      } catch (e) {}
      await self.clients.claim();
      try {
        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clients) {
          client.postMessage({ type: 'SW_UPDATED', version: PWA_SW_VERSION });
        }
      } catch (e) {}
    })()
  );
});

self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data) return;

  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'SET_PWA_OFFICE_IDENTITY') {
    activeOfficePwaData = {
      manifestJson: data.manifestJson || null,
      icon192Bytes: data.icon192DataUrl ? dataUrlToUint8Array(data.icon192DataUrl) : null,
      icon512Bytes: data.icon512DataUrl ? dataUrlToUint8Array(data.icon512DataUrl) : null,
      maskable192Bytes: data.maskable192DataUrl ? dataUrlToUint8Array(data.maskable192DataUrl) : null,
      maskable512Bytes: data.maskable512DataUrl ? dataUrlToUint8Array(data.maskable512DataUrl) : null,
      is155Office: Boolean(data.is155Office),
    };
    // Persist so identity/icons survive a service-worker restart
    // (in-memory state is lost; install may happen in a later session).
    event.waitUntil(
      (async () => {
        try {
          const cache = await caches.open(IDENTITY_CACHE);
          const put = (key, bytes, type) =>
            bytes ? cache.put(key, new Response(bytes, { headers: { 'Content-Type': type } })) : Promise.resolve();
          await Promise.all([
            activeOfficePwaData.manifestJson
              ? cache.put('/__pwa_identity_manifest__', new Response(JSON.stringify(activeOfficePwaData.manifestJson), { headers: { 'Content-Type': 'application/manifest+json' } }))
              : Promise.resolve(),
            put('/__pwa_icon_192__', activeOfficePwaData.icon192Bytes, 'image/png'),
            put('/__pwa_icon_512__', activeOfficePwaData.icon512Bytes, 'image/png'),
            put('/__pwa_maskable_192__', activeOfficePwaData.maskable192Bytes, 'image/png'),
            put('/__pwa_maskable_512__', activeOfficePwaData.maskable512Bytes, 'image/png'),
          ]);
        } catch (e) {}
      })()
    );
  }
});

self.addEventListener('fetch', (event) => {
  try {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    const p = url.pathname;

    // 1. Intercept Web App Manifest requests (/manifest.json or /api/pwa-manifest)
    if (p === '/manifest.json' || p === '/api/pwa-manifest') {
      if (activeOfficePwaData && activeOfficePwaData.manifestJson) {
        event.respondWith(
          new Response(JSON.stringify(activeOfficePwaData.manifestJson), {
            status: 200,
            headers: {
              'Content-Type': 'application/manifest+json; charset=utf-8',
              'Cache-Control': 'no-cache, no-store, must-revalidate',
            },
          })
        );
        return;
      }
      // Identity persisted from an earlier session (SW restarted):
      // serve it so install keeps the office name/logo. Otherwise ask
      // the network (Pages Function builds it from the query string);
      // if that returns HTML (no function), fall back to static.
      event.respondWith(
        (async () => {
          try {
            const cache = await caches.open(IDENTITY_CACHE);
            const hit = await cache.match('/__pwa_identity_manifest__');
            if (hit) {
              return new Response(await hit.text(), {
                status: 200,
                headers: {
                  'Content-Type': 'application/manifest+json; charset=utf-8',
                  'Cache-Control': 'no-cache, no-store, must-revalidate',
                },
              });
            }
          } catch (e) {}
          try {
            const net = await fetch(req, { cache: 'no-store' });
            const ct = net.headers.get('content-type') || '';
            if (net.ok && ct.includes('json')) return net;
          } catch (e) {}
          return fetch('/manifest.json', { cache: 'no-store' });
        })()
      );
      return;
    }

    // 2. Intercept Active Office 192x192 / 512x512 Icon requests for ALL offices
    if (
      p === '/api/pwa-active-icon-192.png' ||
      p === '/api/pwa-active-icon-512.png' ||
      p === '/api/pwa-active-maskable-512.png' ||
      p.startsWith('/api/pwa-icon/')
    ) {
      const isMask = p.includes('maskable');
      const is192 = p.includes('192');
      const cacheKey = isMask
        ? is192
          ? '/__pwa_maskable_192__'
          : '/__pwa_maskable_512__'
        : is192
          ? '/__pwa_icon_192__'
          : '/__pwa_icon_512__';
      const memBytes = activeOfficePwaData
        ? isMask
          ? is192
            ? activeOfficePwaData.maskable192Bytes || activeOfficePwaData.icon192Bytes
            : activeOfficePwaData.maskable512Bytes || activeOfficePwaData.icon512Bytes
          : is192
            ? activeOfficePwaData.icon192Bytes
            : activeOfficePwaData.icon512Bytes
        : null;
      event.respondWith(
        (async () => {
          const pngHeaders = {
            'Content-Type': 'image/png',
            'Cache-Control': 'no-cache, no-store, must-revalidate',
          };
          if (memBytes) return new Response(memBytes, { status: 200, headers: pngHeaders });
          try {
            const cache = await caches.open(IDENTITY_CACHE);
            const hit = await cache.match(cacheKey);
            if (hit) return new Response(await hit.arrayBuffer(), { status: 200, headers: pngHeaders });
          } catch (e) {}
          try {
            const net = await fetch(req, { cache: 'no-store' });
            const ct = net.headers.get('content-type') || '';
            if (net.ok && ct.includes('image')) return net;
          } catch (e) {}
          return fetch(is192 ? '/pwa-192x192-trans.png' : '/pwa-512x512-trans.png', { cache: 'no-store' });
        })()
      );
      return;
    }

    // 3. Network-first (no-store) for HTML page navigations so Live App & PWA always receive newly deployed code immediately
    if (url.origin === self.location.origin && (req.mode === 'navigate' || p === '/' || p === '/index.html')) {
      event.respondWith(
        fetch(req, { cache: 'no-store' })
          .then((networkRes) => {
            if (networkRes && networkRes.ok) {
              const copy = networkRes.clone();
              caches.open(SHELL_FALLBACK_CACHE).then((c) => c.put('/index.html', copy)).catch(() => {});
            }
            return networkRes;
          })
          .catch(async () => {
            const cached = await caches.match('/index.html');
            return cached || new Response('Offline', { status: 503, statusText: 'Offline' });
          })
      );
      return;
    }
  } catch (e) {}
});

// Real-Time Live App & PWA Auto-Updater
// Detects newly deployed versions via:
// 1. Service Worker updates (sw.js updateViaCache: 'none')
// 2. Production index.html bundle hash changes (works on Cloudflare Pages / static hosts & Cloud Run)
// 3. Server SSE buildId changes (/api/realtime/events & /api/app-build-version)

const RELOADED_SIG_SESSION_KEY = 'baf_live_reloaded_sig_v1';
const LAST_SEEN_SIG_KEY = 'baf_live_last_seen_sig_v1';

let isInitialized = false;
let initialBuildId: string | null = null;
let initialBundleSig: string | null = null;
let reloadScheduled = false;

function extractProductionBundleSignature(htmlText: string): string | null {
  try {
    const matches = Array.from(
      htmlText.matchAll(/<(?:script|link)[^>]+(?:src|href)=["'](\/assets\/[^"']+)["']/gi)
    ).map((m) => m[1]);
    if (matches.length === 0) return null;
    return matches.sort().join('|');
  } catch {
    return null;
  }
}

function getCurrentDocumentBundleSignature(): string | null {
  if (typeof document === 'undefined') return null;
  try {
    const urls: string[] = [];
    document.querySelectorAll('script[src], link[rel="stylesheet"][href], link[rel="modulepreload"][href]').forEach((el) => {
      const val = el.getAttribute('src') || el.getAttribute('href') || '';
      if (val.includes('/assets/')) {
        urls.push(val);
      }
    });
    if (urls.length === 0) return null;
    return urls.sort().join('|');
  } catch {
    return null;
  }
}

let activeBannerEl: HTMLDivElement | null = null;
let pendingUpdateSig: string | null = null;

function applyPendingUpdate(targetSig: string) {
  if (reloadScheduled) return;
  reloadScheduled = true;

  try {
    window.sessionStorage.setItem(RELOADED_SIG_SESSION_KEY, targetSig);
    window.localStorage.setItem(LAST_SEEN_SIG_KEY, targetSig.replace(/^bundle:/, ''));
  } catch {}

  try {
    window.dispatchEvent(new CustomEvent('baf_prepare_auto_logout', { detail: { isAutoLogout: false } }));
  } catch {}

  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistration().then((reg) => {
        if (reg?.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }).catch(() => {});
    }
  } catch {}

  setTimeout(() => {
    window.location.reload();
  }, 150);
}

function showUpdatingToastAndReload(targetSig: string) {
  if (reloadScheduled) return;
  try {
    const lastReloaded = window.sessionStorage.getItem(RELOADED_SIG_SESSION_KEY);
    if (lastReloaded && lastReloaded === targetSig) {
      return;
    }
  } catch {}

  pendingUpdateSig = targetSig;
  // Web update: show the "New version available / Update Now" popup like
  // the other apps — no silent auto reload. Update Now reloads onto the
  // latest build. (APK/EXE shell updates keep their own install prompt in
  // main.tsx checkNativeAppUpdate.)

  // If the overlay is already rendered, just keep its latest targetSig updated
  if (activeBannerEl && document.body?.contains(activeBannerEl)) {
    return;
  }

  // Full-screen, blocking update overlay (same behaviour as OfficeMate):
  // the moment a new deployment is detected, nothing else is visible or
  // usable until "Update Now" reloads the app onto the latest build.
  try {
    const banner = document.createElement('div');
    banner.id = 'baf-live-update-banner';
    banner.style.cssText = [
      'position:fixed',
      'inset:0',
      'z-index:99999',
      'background:#060B16',
      'display:flex',
      'align-items:center',
      'justify-content:center',
      'padding:24px',
      'font-family:system-ui, sans-serif',
      'color:#E2E8F0',
    ].join(';');

    const card = document.createElement('div');
    card.style.cssText = [
      'width:min(92vw, 400px)',
      'background:#0B1322',
      'border:1px solid rgba(16,185,129,0.45)',
      'border-radius:18px',
      'box-shadow:0 24px 60px rgba(0,0,0,0.7)',
      'padding:28px 24px',
      'text-align:center',
    ].join(';');

    const title = document.createElement('div');
    title.textContent = 'New version available';
    title.style.cssText = 'font-weight:700;font-size:22px;color:#FFFFFF';
    const sub = document.createElement('div');
    sub.textContent =
      'BAF STATION SUDHARAM has been updated. Update now to use the latest version.';
    sub.style.cssText = 'font-size:14px;color:#94A3B8;margin-top:8px;line-height:1.45';
    card.appendChild(title);
    card.appendChild(sub);

    const updateBtn = document.createElement('button');
    updateBtn.type = 'button';
    updateBtn.textContent = 'Update Now';
    updateBtn.style.cssText = [
      'background:#059669',
      'color:#04150D',
      'border:none',
      'border-radius:12px',
      'padding:13px 18px',
      'font-weight:700',
      'font-size:16px',
      'cursor:pointer',
      'width:100%',
      'margin-top:20px',
    ].join(';');
    updateBtn.onclick = () => {
      updateBtn.disabled = true;
      updateBtn.textContent = 'Updating…';
      applyPendingUpdate(pendingUpdateSig || targetSig);
    };
    card.appendChild(updateBtn);

    banner.appendChild(card);
    document.body?.appendChild(banner);
    activeBannerEl = banner;
  } catch {}
}

async function checkHtmlBundleUpdate(): Promise<void> {
  if (typeof window === 'undefined' || !navigator.onLine) return;
  if (!initialBundleSig) return; // Skip in Vite dev mode where /assets/*.js doesn't exist

  try {
    const res = await fetch(`/?_live_v=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
    });
    if (!res.ok) return;
    const html = await res.text();
    const remoteSig = extractProductionBundleSignature(html);
    if (remoteSig && remoteSig !== initialBundleSig) {
      showUpdatingToastAndReload(`bundle:${remoteSig}`);
    }
  } catch {}
}

async function checkServerBuildVersion(): Promise<void> {
  if (typeof window === 'undefined' || !navigator.onLine) return;
  try {
    const res = await fetch(`/api/app-build-version?_t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
    });
    if (!res.ok) return;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return;
    const data = await res.json();
    const buildId = data?.buildId ? String(data.buildId) : '';
    if (!buildId) return;

    if (!initialBuildId) {
      initialBuildId = buildId;
      return;
    }
    if (buildId !== initialBuildId) {
      showUpdatingToastAndReload(`build:${buildId}`);
    }
  } catch {}
}

export function initLiveAppUpdater(): void {
  if (typeof window === 'undefined' || isInitialized) return;
  isInitialized = true;

  initialBundleSig = getCurrentDocumentBundleSignature();
  // App reopened after a deploy: SW network-first already loaded the new
  // bundle, so remote==current and no popup would ever show. Compare with
  // the last session's bundle instead and show the update popup once.
  try {
    const lastSeen = window.localStorage.getItem(LAST_SEEN_SIG_KEY);
    if (initialBundleSig && lastSeen && lastSeen !== initialBundleSig) {
      setTimeout(() => showUpdatingToastAndReload(`bundle:${initialBundleSig}`), 800);
    } else if (initialBundleSig && !lastSeen) {
      window.localStorage.setItem(LAST_SEEN_SIG_KEY, initialBundleSig);
    }
  } catch {}

  let swReg: ServiceWorkerRegistration | null = null;
  let initialSwControllerScript = navigator.serviceWorker?.controller?.scriptURL || null;

  // 1. Register / update Service Worker with updateViaCache: 'none'
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('/sw.js?v=33', { updateViaCache: 'none' })
      .then((reg) => {
        swReg = reg;
        reg.update().catch(() => {});

        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          if (!newWorker) return;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              newWorker.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });
      })
      .catch(() => {});

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      const nextUrl = navigator.serviceWorker.controller?.scriptURL || 'updated';
      if (initialSwControllerScript && nextUrl !== initialSwControllerScript) {
        void checkHtmlBundleUpdate();
        void checkServerBuildVersion();
      }
      initialSwControllerScript = nextUrl;
    });

    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type === 'SW_UPDATED') {
        void checkHtmlBundleUpdate();
        void checkServerBuildVersion();
      }
    });
  }

  // 2. Listen to server SSE buildId changes so deploys reload Live App & PWA immediately
  const handleSseRealtimeEvent = (e: Event) => {
    const detail = (e as CustomEvent)?.detail;
    const nextBuildId = detail?.buildId ? String(detail.buildId) : '';
    if (!nextBuildId) return;
    if (!initialBuildId) {
      initialBuildId = nextBuildId;
      return;
    }
    if (nextBuildId !== initialBuildId) {
      showUpdatingToastAndReload(`build:${nextBuildId}`);
    }
  };
  window.addEventListener('baf_server_build_id', handleSseRealtimeEvent);

  const runUpdateChecks = () => {
    if (document.visibilityState === 'hidden') return;
    if (swReg) {
      swReg.update().catch(() => {});
    }
    void checkHtmlBundleUpdate();
    void checkServerBuildVersion();
  };

  // Initial baseline check
  void checkServerBuildVersion();

  // Check whenever user returns to the Live App or opens the installed PWA from background
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      runUpdateChecks();
    }
  });
  window.addEventListener('focus', runUpdateChecks);
  window.addEventListener('online', runUpdateChecks);

  // Periodic background check every 30 seconds while open
  setTimeout(runUpdateChecks, 2000);
  setInterval(runUpdateChecks, 15_000);
}

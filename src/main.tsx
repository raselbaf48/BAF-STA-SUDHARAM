import React, { Component, ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { installApiInterceptor } from './services/apiBridge';
import { installSafeStorageProtection } from './utils/safeStorage';
import { initLiveAppUpdater } from './utils/liveAppUpdater';
import { installKeyboardSafeScroll } from './utils/keyboardSafeScroll';
import { isChunkLoadError, recoverFromStaleChunk } from './utils/chunkRecovery';
import { getNativeBridge, isWailsShell, NativeDownloaderBridge } from './utils/nativeBridge';

// Initialize Universal API Bridge and Safe Storage Protection
try {
  installSafeStorageProtection();
  installApiInterceptor();
  initLiveAppUpdater();
  installKeyboardSafeScroll();

  // Stale chunk after a deploy: Vite fires vite:preloadError when a lazy
  // chunk (or its CSS) no longer exists on the server. Clear shell caches
  // and reload once onto the new build instead of showing a dead view.
  if (typeof window !== 'undefined') {
    window.addEventListener('vite:preloadError', (event) => {
      event.preventDefault();
      recoverFromStaleChunk();
    });
  }

  // Suppress false-positive Vite HMR WebSocket connection notices in iframe preview
  if (typeof window !== 'undefined') {
    window.addEventListener('unhandledrejection', (event) => {
      const reason = event?.reason;
      const msg = String(reason?.message || reason || '');
      if (
        msg.includes('WebSocket closed without opened') ||
        msg.includes('failed to connect to websocket') ||
        msg.includes('@vite/client') ||
        msg.includes('resource-exhausted') ||
        msg.includes('Quota limit exceeded') ||
        msg.includes('Quota exceeded') ||
        msg.includes('maximum backoff delay') ||
        msg.includes('INTERNAL ASSERTION FAILED') ||
        msg.includes('ID: c050') ||
        msg.includes('ID: b815')
      ) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    });
  }
} catch (err) {
  console.warn('Initialization skipped:', err);
}

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class AppErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  declare props: ErrorBoundaryProps;
  declare state: ErrorBoundaryState;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: any) {
    console.error('App Error Caught:', error, errorInfo);
    if (isChunkLoadError(error)) recoverFromStaleChunk();
  }

  handleReset = () => {
    // Safe restart: only session (temporary) state is cleared. localStorage is
    // intentionally preserved — it holds the app's local database and the
    // pending cloud-sync queue, so clearing it would destroy unsynced data.
    try {
      sessionStorage.clear();
    } catch {}
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-center p-6 text-center">
          <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-xl p-6 shadow-2xl space-y-4">
            <div className="w-12 h-12 rounded-full bg-amber-500/20 text-amber-400 flex items-center justify-center mx-auto text-2xl font-bold">
              !
            </div>
            <h2 className="text-xl font-bold tracking-wide">BAF STATION SUDHARAM</h2>
            <p className="text-sm text-slate-300">
              দুঃখিত, অ্যাপে একটি সমস্যা হয়েছে। (Something went wrong.)
            </p>
            <p className="text-xs text-slate-400">
              নিচের বোতামে অ্যাপটি আবার চালু করুন — আপনার সব ডেটা ও pending sync নিরাপদে থাকবে, কিছুই মুছবে না।
            </p>
            <div className="pt-2 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full py-2.5 px-4 bg-sky-600 hover:bg-sky-500 text-white font-medium rounded-lg transition-colors cursor-pointer"
              >
                Reload Application
              </button>
              <button
                type="button"
                onClick={this.handleReset}
                className="w-full py-2 px-4 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs rounded-lg transition-colors cursor-pointer"
              >
                Safe Restart (ডেটা মুছবে না)
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Native app (APK) update check: inside the Android app, compare the
// installed version with the latest version published on the website
// (/app-version.json). When a newer app exists, show a full-screen
// prompt with only "Update Now"; it hands the APK address to the native
// bridge, which downloads it with the system DownloadManager (progress
// in the notification bar) and opens the installer when done. The Play
// Store build reports channel "play" and is skipped — Play delivers its
// updates automatically. (Adapted from OfficeMate; web/PWA updates are
// handled by liveAppUpdater above.)
function showAppVersionOverlay(
  info: { versionName: string; apkUrl: string },
  bridge: NativeDownloaderBridge,
) {
  if (document.getElementById('om-app-version-overlay')) return;
  const overlay = document.createElement('div');
  overlay.id = 'om-app-version-overlay';
  overlay.style.cssText = [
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
  title.textContent = 'New app version available';
  title.style.cssText = 'font-weight:700;font-size:22px;color:#FFFFFF';
  const sub = document.createElement('div');
  sub.textContent = `BAF STATION SUDHARAM ${info.versionName} is ready. Update now — the download will show in your notification bar, then the installer will open.`;
  sub.style.cssText = 'font-size:14px;color:#94A3B8;margin-top:8px;line-height:1.45';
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
  updateBtn.addEventListener('click', () => {
    updateBtn.textContent = 'Downloading…';
    updateBtn.disabled = true;
    try {
      bridge.downloadUpdate?.(info.apkUrl);
    } catch {
      // The native side toasts the outcome either way.
    }
    window.setTimeout(() => overlay.remove(), 1500);
  });
  card.appendChild(title);
  card.appendChild(sub);
  card.appendChild(updateBtn);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

function checkNativeAppUpdate() {
  const bridge = getNativeBridge();
  if (
    !bridge ||
    typeof bridge.getVersionCode !== 'function' ||
    typeof bridge.downloadUpdate !== 'function'
  ) {
    return;
  }
  try {
    if (bridge.getDistributionChannel?.() === 'play') return;
  } catch {
    // Older shells have no channel method — they are direct installs.
  }
  let installed = 0;
  try {
    installed = bridge.getVersionCode() || 0;
  } catch {
    return;
  }
  if (!installed) return;
  void fetch(`/app-version.json?t=${Date.now()}`, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then(
      (
        info: {
          versionCode?: number;
          versionName?: string;
          apkUrl?: string;
        } | null,
      ) => {
        if (
          info &&
          typeof info.versionCode === 'number' &&
          info.versionCode > installed &&
          typeof info.apkUrl === 'string'
        ) {
          showAppVersionOverlay(
            { versionName: info.versionName ?? '', apkUrl: info.apkUrl },
            bridge,
          );
        }
      },
    )
    .catch(() => {});
}

checkNativeAppUpdate();

// PC app (Wails shell) update check: the shell redirects here with
// ?pcVersion=<code> (older shells have none = version 1). Compare with
// exeVersionCode in /app-version.json; newer -> prompt to download the
// latest Setup.exe installer.
function checkPcAppUpdate() {
  try {
    if (!isWailsShell()) return;
    const param = new URLSearchParams(window.location.search).get('pcVersion');
    if (param) localStorage.setItem('baf_pc_version_code', param);
    const installed = Number(param || localStorage.getItem('baf_pc_version_code') || 1) || 1;
    void fetch(`/app-version.json?t=${Date.now()}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((info: { exeVersionCode?: number; exeVersionName?: string; exeUrl?: string } | null) => {
        if (!info || typeof info.exeVersionCode !== 'number' || info.exeVersionCode <= installed || typeof info.exeUrl !== 'string') return;
        if (document.getElementById('om-pc-version-overlay')) return;
        const overlay = document.createElement('div');
        overlay.id = 'om-pc-version-overlay';
        overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(6,11,22,0.88);display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,sans-serif;color:#E2E8F0';
        const card = document.createElement('div');
        card.style.cssText = 'width:min(92vw,400px);background:#0B1322;border:1px solid rgba(16,185,129,0.45);border-radius:18px;padding:28px 24px;text-align:center';
        const title = document.createElement('div');
        title.textContent = 'New PC version available';
        title.style.cssText = 'font-weight:700;font-size:22px;color:#FFFFFF';
        const sub = document.createElement('div');
        sub.textContent = `BAF STATION SUDHARAM PC ${info.exeVersionName || ''} is ready. Download the installer and run it to update.`;
        sub.style.cssText = 'font-size:14px;color:#94A3B8;margin-top:8px;line-height:1.45';
        const btn = document.createElement('button');
        btn.type = 'button'; btn.textContent = 'Download Update';
        btn.style.cssText = 'background:#059669;color:#04150D;border:none;border-radius:12px;padding:13px 18px;font-weight:700;font-size:16px;cursor:pointer;width:100%;margin-top:20px';
        btn.addEventListener('click', () => { window.open(info.exeUrl, '_blank'); overlay.remove(); });
        const later = document.createElement('button');
        later.type = 'button'; later.textContent = 'Later';
        later.style.cssText = 'background:transparent;color:#94A3B8;border:none;padding:10px;font-weight:700;font-size:14px;cursor:pointer;width:100%;margin-top:6px';
        later.addEventListener('click', () => overlay.remove());
        card.appendChild(title); card.appendChild(sub); card.appendChild(btn); card.appendChild(later);
        overlay.appendChild(card); document.body.appendChild(overlay);
      }).catch(() => {});
  } catch { /* ignore */ }
}
checkPcAppUpdate();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);



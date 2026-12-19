/**
 * Native Android shell bridge + the single file-download path.
 *
 * The Android app (Capacitor shell loading the live site) exposes
 * `window.OfficeMateDownloader` — the exact same bridge object/method
 * names as the OfficeMate app — with:
 *   saveBase64File(base64, filename, mimeType) → device Downloads folder
 *   getVersionCode() / getVersionName()
 *   downloadUpdate(apkUrl) → DownloadManager + installer
 *   getDistributionChannel() → 'direct' | 'play'
 *
 * LESSON (from OfficeMate): any export that does not go through
 * triggerFileDownload (pdf.save, file-saver saveAs, plain anchor blob
 * downloads) silently fails inside the Android WebView. Every export in
 * this app must route through here.
 */

export interface NativeDownloaderBridge {
  saveBase64File: (base64: string, filename: string, mimeType: string) => void;
  getVersionCode?: () => number;
  getVersionName?: () => string;
  downloadUpdate?: (apkUrl: string) => void;
  getDistributionChannel?: () => string;
  setLauncherOffice?: (office: string) => void;
}

export function getNativeBridge(): NativeDownloaderBridge | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { OfficeMateDownloader?: NativeDownloaderBridge };
  return w.OfficeMateDownloader ?? null;
}

export function getNativeDownloader(): NativeDownloaderBridge | null {
  const bridge = getNativeBridge();
  return typeof bridge?.saveBase64File === 'function' ? bridge : null;
}

/** True inside the Capacitor Android shell (even an old one without the bridge). */
export function isNativeAppShell(): boolean {
  if (typeof window === 'undefined') return false;
  if (getNativeBridge()) return true;
  const w = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
  };
  try {
    return w.Capacitor?.isNativePlatform?.() === true;
  } catch {
    return false;
  }
}

/** True inside the Windows (Wails/WebView2) desktop app. */
export function isWailsShell(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'wails' in window ||
    'go' in window ||
    !!(window as unknown as { chrome?: { webview?: unknown } }).chrome?.webview
  );
}

export function triggerFileDownload(
  blob: Blob,
  filename: string,
  opts?: { skipRecord?: boolean },
): void {
  if (!opts?.skipRecord) {
    // Keep an in-app copy on the Downloads page (fire-and-forget: a failed
    // record must never break the export itself).
    void import('../services/downloads')
      .then((m) => m.recordDownload(blob, filename))
      .catch(() => {});
  }

  // Inside the Android app, the WebView cannot save blob: downloads at
  // all — hand the file to the native bridge, which writes it to the
  // device's Downloads folder with a notification.
  const nativeDownloader = getNativeDownloader();
  if (nativeDownloader) {
    void blobToBase64(blob)
      .then((base64) =>
        nativeDownloader.saveBase64File(
          base64,
          filename,
          blob.type || 'application/octet-stream',
        ),
      )
      .catch(() => anchorDownload(blob, filename));
    return;
  }

  // Inside an old version of the Android app there is no native bridge,
  // and the WebView silently swallows the normal download — the user
  // sees nothing happen. Say so clearly instead: the file is safe on
  // the Downloads page, and the app itself needs updating.
  if (isNativeAppShell()) {
    showAppUpdateNeeded(filename);
    return;
  }

  anchorDownload(blob, filename);
}

function showAppUpdateNeeded(filename: string): void {
  if (typeof document === 'undefined') return;
  if (document.getElementById('om-app-update-needed')) return;
  const overlay = document.createElement('div');
  overlay.id = 'om-app-update-needed';
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:99998',
    'background:rgba(3,7,17,0.88)',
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
    'border:1px solid rgba(245,158,11,0.55)',
    'border-radius:18px',
    'padding:26px 22px',
    'text-align:center',
  ].join(';');
  const title = document.createElement('div');
  title.textContent = 'App update needed';
  title.style.cssText = 'font-weight:700;font-size:20px;color:#FFFFFF';
  const sub = document.createElement('div');
  sub.textContent =
    `"${filename}" could not be saved to this phone because this app version is old. ` +
    'The file is safe in this app — open the Downloads page to view or share it. ' +
    'To save files directly to the phone, install the latest Office Management app from the website.';
  sub.style.cssText = 'font-size:14px;color:#CBD5E1;margin-top:10px;line-height:1.5';
  const okBtn = document.createElement('button');
  okBtn.textContent = 'OK';
  okBtn.style.cssText = [
    'background:#F59E0B',
    'color:#1A1002',
    'border:none',
    'border-radius:12px',
    'padding:12px 18px',
    'font-weight:700',
    'font-size:15px',
    'cursor:pointer',
    'width:100%',
    'margin-top:18px',
  ].join(';');
  okBtn.addEventListener('click', () => overlay.remove());
  card.appendChild(title);
  card.appendChild(sub);
  card.appendChild(okBtn);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () =>
      reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsDataURL(blob);
  });
}

function anchorDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Tell the Android shell which office is active so the launcher icon/name
 * can match it (activity-alias switch): '155' → "155 UASU BAF" shield,
 * anything else → generic "Office Management" crest. No-op on web/old APK.
 */
export function setNativeLauncherOffice(officeCode: string): void {
  try {
    getNativeBridge()?.setLauncherOffice?.(officeCode);
  } catch {
    /* old shell without the method */
  }
}

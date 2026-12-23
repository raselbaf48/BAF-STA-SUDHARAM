import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Monitor,
  Smartphone,
  FileArchive,
  FileJson,
  FileSpreadsheet,
  FileText,
  File as FileIcon,
  Inbox,
  Share2,
  Eye,
  Trash2,
  X,
} from 'lucide-react';
import { isNativeAppShell, isWailsShell, triggerFileDownload } from '../utils/nativeBridge';
import {
  clearAllDownloads,
  formatBytes,
  listDownloads,
  removeDownload,
  StoredDownload,
} from '../services/downloads';

/**
 * Downloads safety-net page (adapted from OfficeMate): every exported
 * file is recorded in IndexedDB by triggerFileDownload, so it can be
 * downloaded again, shared or deleted here — even if the original
 * save to the device silently failed inside the Android app.
 */

function kindIcon(kind: string) {
  switch (kind) {
    case 'ZIP':
      return FileArchive;
    case 'Backup':
      return FileJson;
    case 'CSV':
    case 'Excel':
      return FileSpreadsheet;
    case 'PDF':
    case 'Word':
      return FileText;
    default:
      return FileIcon;
  }
}

function formatDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const DownloadsView: React.FC = () => {
  const [items, setItems] = useState<StoredDownload[]>([]);
  const [loading, setLoading] = useState(true);
  const [pendingDelete, setPendingDelete] = useState<StoredDownload | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setItems(await listDownloads());
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const totalSize = useMemo(
    () => items.reduce((sum, it) => sum + (it.size || 0), 0),
    [items],
  );

  const handleView = (rec: StoredDownload) => {
    const url = URL.createObjectURL(rec.blob);
    const win = window.open(url, '_blank');
    if (!win) triggerFileDownload(rec.blob, rec.filename, { skipRecord: true });
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  const handleDownloadAgain = (rec: StoredDownload) => {
    triggerFileDownload(rec.blob, rec.filename, { skipRecord: true });
  };

  const handleShare = async (rec: StoredDownload) => {
    try {
      const file = new File([rec.blob], rec.filename, { type: rec.mimeType });
      const nav = navigator as Navigator & {
        canShare?: (data: { files: File[] }) => boolean;
        share?: (data: { files: File[] }) => Promise<void>;
      };
      if (nav.canShare && nav.share && nav.canShare({ files: [file] })) {
        await nav.share({ files: [file] });
      } else {
        triggerFileDownload(rec.blob, rec.filename, { skipRecord: true });
      }
    } catch {
      // Share sheet dismissed by the user — nothing to report.
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    setPendingDelete(null);
    await removeDownload(target.id);
    await refresh();
  };

  const handleConfirmClear = async () => {
    setConfirmClear(false);
    await clearAllDownloads();
    await refresh();
  };

  const confirmOpen = pendingDelete !== null || confirmClear;

  // Always-available app install (reinstall path): the login-page Install
  // button hides permanently once tapped (flag + cookie) and the web
  // cannot detect that the installed PC/Android app was later
  // uninstalled — so Downloads always offers the installer again.
  // Hidden only inside the native Android app / Windows (Wails) app
  // themselves, where installing again makes no sense.
  const [iosHint, setIosHint] = useState('');
  const downloadPlatform: 'android' | 'ios' | 'desktop' = /Android/i.test(navigator.userAgent || '')
    ? 'android'
    : /iPhone|iPad|iPod/i.test(navigator.userAgent || '')
      ? 'ios'
      : 'desktop';
  const showInstallCard = !isNativeAppShell() && !isWailsShell();
  const installButtonClass =
    'flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-colors bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400 cursor-pointer';

  const installCard = showInstallCard ? (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 bg-white border-slate-200 dark:bg-slate-900 dark:border-slate-800">
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-900 dark:text-white">
          {downloadPlatform === 'android'
            ? 'Install Android App'
            : downloadPlatform === 'ios'
              ? 'Install iPhone App'
              : 'Install PC App'}
        </p>
        <p className="mt-0.5 text-[13px] text-slate-500 dark:text-slate-400">
          {iosHint ||
            (downloadPlatform === 'desktop'
              ? 'Download the setup and open it to install — use this to reinstall if the desktop app was uninstalled.'
              : 'Download the app and tap the download notification to install — use this to reinstall if the app was uninstalled.')}
        </p>
      </div>
      {downloadPlatform === 'android' ? (
        <a href="/BAF-STA-SUDHARAM.apk" download className={installButtonClass}>
          <Smartphone className="h-4 w-4" />
          Install Android App
          <Download className="h-4 w-4" />
        </a>
      ) : downloadPlatform === 'ios' ? (
        <button
          type="button"
          onClick={() =>
            setIosHint(
              'In Safari, tap the Share button, then "Add to Home Screen" — BAF STATION SUDHARAM will appear on your phone like an app.',
            )
          }
          className={installButtonClass}
        >
          <Smartphone className="h-4 w-4" />
          Install iPhone App
          <Download className="h-4 w-4" />
        </button>
      ) : (
        <a href="/BAF-STA-SUDHARAM-Setup.exe" download className={installButtonClass}>
          <Monitor className="h-4 w-4" />
          Install PC App
          <Download className="h-4 w-4" />
        </a>
      )}
    </div>
  ) : null;

  return (
    <div className="mx-auto w-full max-w-4xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white">Downloads</h2>
          <p className="mt-0.5 text-[13px] text-slate-500 dark:text-slate-400">
            Files you exported from BAF STATION SUDHARAM, saved inside the app on
            this device.
            {items.length > 0
              ? ` ${items.length} file${items.length === 1 ? '' : 's'} · ${formatBytes(totalSize)}`
              : ''}
          </p>
        </div>
        {items.length > 0 ? (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            className="flex items-center gap-2 rounded-lg border px-3 py-2 text-[13px] font-medium transition-colors border-red-200 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 dark:hover:bg-red-900/40 cursor-pointer"
          >
            <Trash2 className="h-4 w-4" />
            Clear all
          </button>
        ) : null}
      </div>

      {installCard}

      {loading ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">Loading…</p>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-2xl border px-6 py-14 text-center bg-white border-slate-200 dark:bg-slate-900 dark:border-slate-800">
          <Inbox className="h-10 w-10 text-slate-300 dark:text-slate-700" />
          <p className="text-sm font-medium text-slate-900 dark:text-white">No downloads yet</p>
          <p className="max-w-sm text-[13px] text-slate-500 dark:text-slate-400">
            Whenever you export a document, spreadsheet or backup, a copy will
            be kept here so you can view, download or share it again later.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((rec) => {
            const Icon = kindIcon(rec.kind);
            return (
              <div
                key={rec.id}
                className="flex items-center gap-3 rounded-2xl border px-4 py-3 bg-white border-slate-200 dark:bg-slate-900 dark:border-slate-800"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-900/50 dark:text-emerald-300">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p
                    className="truncate text-sm font-semibold text-slate-900 dark:text-white"
                    title={rec.filename}
                  >
                    {rec.filename}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {rec.kind} · {formatDateTime(rec.createdAt)} · {formatBytes(rec.size)}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleView(rec)}
                    title="View"
                    className="flex items-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">View</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadAgain(rec)}
                    title="Download again"
                    className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-colors bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-500 dark:text-slate-950 dark:hover:bg-emerald-400 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Download</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShare(rec)}
                    title="Share"
                    className="rounded-lg border p-2 transition-colors border-slate-200 text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Share2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingDelete(rec)}
                    title="Delete"
                    className="rounded-lg border p-2 transition-colors border-slate-200 text-red-500 hover:bg-red-50 dark:border-slate-700 dark:text-red-300 dark:hover:bg-red-950/40 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {confirmOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl p-5">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {confirmClear ? 'Clear all downloads?' : 'Delete this download?'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setPendingDelete(null);
                  setConfirmClear(false);
                }}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                title="Cancel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
              {confirmClear
                ? 'Every file saved in Downloads will be removed from this device. This cannot be undone.'
                : `"${pendingDelete?.filename}" will be removed from the app's Downloads. This cannot be undone.`}
            </p>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingDelete(null);
                  setConfirmClear(false);
                }}
                className="flex-1 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-sm font-bold hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() =>
                  void (confirmClear ? handleConfirmClear() : handleConfirmDelete())
                }
                className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-sm font-bold hover:bg-red-500 transition-colors cursor-pointer"
              >
                {confirmClear ? 'Clear all' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

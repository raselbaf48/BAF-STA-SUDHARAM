/**
 * In-app Downloads registry (safety net, adapted from OfficeMate).
 *
 * Every file the app exports passes through `triggerFileDownload`
 * (src/utils/nativeBridge.ts), which records a copy here in IndexedDB so
 * the Downloads view can list, re-download, share or delete exported
 * files later. This matters most inside the Android app, where a plain
 * browser-style blob download can silently fail; the in-app copy is
 * never lost.
 *
 * Records are scoped to the signed-in user (BD No from the session) so
 * one user's exports are not shown to another user on a shared device.
 * Exports made before sign-in fall under a device-level bucket.
 */

export interface StoredDownload {
  id: string;
  owner: string;
  filename: string;
  mimeType: string;
  size: number;
  kind: string;
  createdAt: string;
  blob: Blob;
}

const DB_NAME = 'office-management-downloads';
const DB_VERSION = 1;
const STORE = 'downloads';
const MAX_RECORDS_PER_OWNER = 100;

function currentOwnerKey(): string {
  try {
    const raw = window.sessionStorage.getItem('baf_user_session');
    if (raw) {
      const session = JSON.parse(raw) as { bdNo?: string; userId?: string };
      const id = String(session.bdNo || session.userId || '')
        .replace(/^BD\/?/i, '')
        .trim();
      if (id) return `user:${id.toLowerCase()}`;
    }
  } catch {}
  return 'device';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('owner', 'owner', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
}

function tx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T> | void,
): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        let result: T | undefined;
        const req = run(transaction.objectStore(STORE));
        if (req) {
          req.onsuccess = () => {
            result = req.result;
          };
          req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
        }
        transaction.oncomplete = () => {
          db.close();
          resolve(result);
        };
        transaction.onerror = () => {
          db.close();
          reject(transaction.error ?? new Error('IndexedDB transaction failed'));
        };
      }),
  );
}

export function downloadKindFor(filename: string, mimeType: string): string {
  const lower = (filename || '').toLowerCase();
  if (lower.endsWith('.json') || mimeType.includes('json')) return 'Backup';
  if (lower.endsWith('.csv') || mimeType.includes('csv')) return 'CSV';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return 'Excel';
  if (lower.endsWith('.zip') || mimeType.includes('zip')) return 'ZIP';
  if (lower.endsWith('.pdf') || mimeType.includes('pdf')) return 'PDF';
  if (lower.endsWith('.docx') || lower.endsWith('.doc')) return 'Word';
  return 'File';
}

export async function recordDownload(blob: Blob, filename: string): Promise<void> {
  try {
    const record: StoredDownload = {
      id: `dl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      owner: currentOwnerKey(),
      filename,
      mimeType: blob.type || 'application/octet-stream',
      size: blob.size,
      kind: downloadKindFor(filename, blob.type || ''),
      createdAt: new Date().toISOString(),
      blob,
    };
    await tx('readwrite', (store) => store.put(record));
    // Prune oldest records beyond the cap so the registry cannot grow
    // without bound on the device.
    const mine = await listDownloads();
    if (mine.length > MAX_RECORDS_PER_OWNER) {
      const excess = mine.slice(MAX_RECORDS_PER_OWNER);
      await tx('readwrite', (store) => {
        excess.forEach((rec) => store.delete(rec.id));
      });
    }
  } catch {
    // Recording a download must never break the export itself.
  }
}

export async function listDownloads(): Promise<StoredDownload[]> {
  const owner = currentOwnerKey();
  const all = await tx<StoredDownload[]>('readonly', (store) => store.getAll());
  return (all ?? [])
    .filter((rec) => rec.owner === owner)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export async function removeDownload(id: string): Promise<void> {
  await tx('readwrite', (store) => store.delete(id));
}

export async function clearAllDownloads(): Promise<void> {
  const mine = await listDownloads();
  await tx('readwrite', (store) => {
    mine.forEach((rec) => store.delete(rec.id));
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

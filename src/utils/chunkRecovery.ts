// Stale-chunk auto-recovery.
//
// After a new deploy, an already-open app (or a cached index.html) still
// references the previous build's hashed chunk files, which no longer exist
// on the server. Opening a lazy tab (e.g. Tournament) then fails with a
// chunk-load error and the error boundary shows "Failed to load view" — and
// a plain Retry can never fix it, because React.lazy caches the rejected
// import promise. The only cure is a fresh load of the new index.html.
//
// recoverFromStaleChunk() clears the shell caches, asks the service worker
// to update, and reloads ONCE. A sessionStorage timestamp guard prevents a
// reload loop if the chunk is genuinely broken; the manual Retry button
// (hardRetryStaleChunk) always forces the clear + reload.

const RECOVERY_KEY = 'baf_chunk_recovery_at_v1';
const RECOVERY_COOLDOWN_MS = 2 * 60 * 1000;
const IDENTITY_CACHE = 'baf-pwa-identity-v1';

export function isChunkLoadError(error: unknown): boolean {
  const msg = String((error as any)?.message || error || '');
  return (
    /failed to fetch dynamically imported module/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /importing a module script failed/i.test(msg) ||
    /failed to load module script/i.test(msg) ||
    /chunkloaderror/i.test(msg) ||
    /loading chunk [\w-]+ failed/i.test(msg) ||
    /unable to preload css/i.test(msg) ||
    /vite:preloaderror/i.test(msg)
  );
}

async function clearShellCachesAndUpdateSw(): Promise<void> {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((k) => k !== IDENTITY_CACHE).map((k) => caches.delete(k).catch(() => false)),
      );
    }
  } catch {}
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.update().catch(() => {});
        if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
    }
  } catch {}
}

/**
 * Auto-recover from a stale chunk: clear shell caches + reload, at most
 * once per cooldown window. Returns true when a reload is on its way.
 */
export function recoverFromStaleChunk(): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RECOVERY_KEY) || 0);
    if (last && Date.now() - last < RECOVERY_COOLDOWN_MS) return false;
    window.sessionStorage.setItem(RECOVERY_KEY, String(Date.now()));
  } catch {}
  void clearShellCachesAndUpdateSw().finally(() => {
    window.location.reload();
  });
  return true;
}

/** Manual Retry: always clear caches and reload, ignoring the cooldown. */
export function hardRetryStaleChunk(): void {
  try {
    window.sessionStorage.setItem(RECOVERY_KEY, String(Date.now()));
  } catch {}
  void clearShellCachesAndUpdateSw().finally(() => {
    window.location.reload();
  });
}

/**
 * Wrap a React.lazy loader so a stale-chunk failure auto-recovers (cache
 * clear + one reload) instead of landing on "Failed to load view".
 */
export function withChunkRecovery<T>(loader: () => Promise<T>): () => Promise<T> {
  return () =>
    loader().catch((error) => {
      if (isChunkLoadError(error) && recoverFromStaleChunk()) {
        // Reload is coming; never resolve so no error UI flashes first.
        return new Promise<T>(() => {});
      }
      throw error;
    });
}

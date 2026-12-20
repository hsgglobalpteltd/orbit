/**
 * Ephemeral in-memory cache only.
 * Per AGENTS.md, business data must NEVER be stored in localStorage;
 * use `Orbit/shared/lib/offlineSync.ts` (IndexedDB) for persistent client caching.
 */
const memoryStore = new Map<string, { data: unknown; updatedAt: number }>();

export function readLocalCache<T>(key: string): T | null {
  const hit = memoryStore.get(key);
  return hit ? (hit.data as T) : null;
}

export function writeLocalCache<T>(key: string, data: T): void {
  memoryStore.set(key, { data, updatedAt: Date.now() });
}

export async function cacheFirstFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  onBackgroundUpdate?: (fresh: T) => void
): Promise<T> {
  const cached = readLocalCache<T>(key);
  if (cached !== null) {
    const prevJson = JSON.stringify(cached);
    fetcher()
      .then((fresh) => {
        writeLocalCache(key, fresh);
        if (onBackgroundUpdate && JSON.stringify(fresh) !== prevJson) {
          onBackgroundUpdate(fresh);
        }
      })
      .catch(() => {});
    return cached;
  }

  const fresh = await fetcher();
  writeLocalCache(key, fresh);
  return fresh;
}

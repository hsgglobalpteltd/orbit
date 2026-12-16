const PREFIX = "orbit_local_cache_v1:";

export function readLocalCache<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: T };
    return parsed && "data" in parsed ? (parsed.data as T) : null;
  } catch {
    return null;
  }
}

export function writeLocalCache<T>(key: string, data: T): void {
  try {
    localStorage.setItem(
      PREFIX + key,
      JSON.stringify({ data, updatedAt: Date.now() })
    );
  } catch {
    // Ignore quota or private mode storage errors
  }
}

/**
 * Returns cached local data immediately if available while revalidating from
 * the Worker (KV cache) in the background. Calls `onBackgroundUpdate` when
 * fresh data arrives and differs from the cached snapshot.
 */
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
      .catch(() => {
        // Keep local cache on transient background network error
      });
    return cached;
  }

  const fresh = await fetcher();
  writeLocalCache(key, fresh);
  return fresh;
}

import {
  checkAndSyncVersions,
  clearOfflineDb,
  enqueueOfflineMutation,
  flushOfflineOutbox,
  getIdbTableRows,
  listOfflineOutbox,
  writeIdbTableRows,
} from "../../../../shared/lib/offlineSync";
import { WORKER_URL } from "../api/client";

export const OA_DB_NAME = "orbit_app_db";

export async function clearOaOfflineDb(): Promise<void> {
  await clearOfflineDb(OA_DB_NAME);
}

export async function getOaOutboxCount(): Promise<number> {
  const items = await listOfflineOutbox(OA_DB_NAME);
  return items.length;
}

export async function flushOaOutbox(): Promise<{ flushed: number; remaining: number }> {
  const token = typeof localStorage !== "undefined" ? localStorage.getItem("ib_auth_token") : null;
  const res = await flushOfflineOutbox({
    dbName: OA_DB_NAME,
    apiBase: WORKER_URL,
    getHeaders: (): Record<string, string> =>
      token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (res.flushed > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("oa-fulfillment-updated"));
  }
  return res;
}

export async function syncOaFulfillmentVersions(force = false): Promise<void> {
  if (typeof navigator !== "undefined" && !navigator.onLine) return;
  const token = typeof localStorage !== "undefined" ? localStorage.getItem("ib_auth_token") : null;
  if (!token) return;

  const { updatedModules } = await checkAndSyncVersions({
    dbName: OA_DB_NAME,
    apiBase: WORKER_URL,
    getHeaders: () => ({ Authorization: `Bearer ${token}` }),
    activeModules: ["fulfillment", "catalog"],
    trackedModules: ["fulfillment", "catalog"],
    force,
  });

  if (updatedModules.length > 0 && typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("oa-fulfillment-updated"));
  }
}

export async function cacheOaSnapshot<T>(key: string, data: T): Promise<void> {
  await writeIdbTableRows(OA_DB_NAME, key, [data], Date.now());
}

export async function readOaSnapshot<T>(key: string): Promise<T | null> {
  const rows = await getIdbTableRows<T>(OA_DB_NAME, key);
  return rows.length > 0 ? rows[0] : null;
}

/**
 * Executes an OA mutation with X-Idempotency-Key.
 * If offline or network fails in a basement, queues the mutation in IndexedDB `offline_outbox`
 * so it auto-flushes FIFO when signal returns.
 */
export async function oaMutationFetch<T = Record<string, unknown>>(
  url: string,
  options: {
    method?: string;
    body?: unknown;
    label?: string;
  } = {}
): Promise<T & { queued?: boolean }> {
  const method = (options.method || "POST").toUpperCase();
  const bodyStr = options.body !== undefined ? JSON.stringify(options.body) : undefined;
  const idempotencyKey =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  const token = typeof localStorage !== "undefined" ? localStorage.getItem("ib_auth_token") : null;
  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    await enqueueOfflineMutation(OA_DB_NAME, {
      idempotency_key: idempotencyKey,
      url,
      method,
      body: bodyStr,
      label: options.label,
    });
    return { queued: true } as T & { queued?: boolean };
  }

  try {
    const res = await fetch(url, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Idempotency-Key": idempotencyKey,
        ...authHeaders,
      },
      body: bodyStr,
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      throw new Error((errBody as { error?: string }).error || `HTTP ${res.status}`);
    }

    const data = (await res.json().catch(() => ({}))) as T;
    return data as T & { queued?: boolean };
  } catch (err) {
    // Only queue on network failure (TypeError: Failed to fetch), never on 4xx/5xx server errors
    if (err instanceof TypeError) {
      await enqueueOfflineMutation(OA_DB_NAME, {
        idempotency_key: idempotencyKey,
        url,
        method,
        body: bodyStr,
        label: options.label,
      });
      return { queued: true } as T & { queued?: boolean };
    }
    throw err;
  }
}

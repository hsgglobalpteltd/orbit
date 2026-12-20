import type { QueryClient } from "@tanstack/react-query";

export type SyncModule =
  | "orders_active"
  | "fulfillment"
  | "returns"
  | "consignment"
  | "invoices"
  | "catalog"
  | "buyers"
  | "suppliers"
  | "warehouse"
  | "tiktok";

export const STORE_RQ = "rq_cache";
export const STORE_TABLES = "tables";
export const STORE_VERSIONS = "versions";
export const STORE_META = "meta";
export const STORE_OUTBOX = "offline_outbox";

const DB_VERSION = 2;

export interface RqCacheEntry {
  key: string;
  queryKey: unknown[];
  data: unknown;
  dataUpdatedAt: number;
}

export interface TableSnapshotEntry {
  name: string;
  rows: unknown[];
  synced_at: number;
}

export interface ModuleVersionEntry {
  module: string;
  version: number;
  stale: boolean;
  synced_at: number;
}

export interface OfflineOutboxItem {
  id: string;
  idempotency_key: string;
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: string;
  client_timestamp: number;
  label?: string;
  attempts: number;
  last_error?: string;
}

const openHandles = new Map<string, Promise<IDBDatabase>>();
const resolvedDbs = new Map<string, IDBDatabase>();

export function openAppOfflineDb(dbName: string): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("IndexedDB unavailable"));
  }
  const existing = openHandles.get(dbName);
  if (existing) return existing;

  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_RQ)) {
        db.createObjectStore(STORE_RQ, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORE_TABLES)) {
        db.createObjectStore(STORE_TABLES, { keyPath: "name" });
      }
      if (!db.objectStoreNames.contains(STORE_VERSIONS)) {
        db.createObjectStore(STORE_VERSIONS, { keyPath: "module" });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        db.createObjectStore(STORE_OUTBOX, { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      resolvedDbs.set(dbName, db);
      db.onversionchange = () => {
        db.close();
        resolvedDbs.delete(dbName);
        openHandles.delete(dbName);
      };
      resolve(db);
    };
    req.onerror = () => {
      openHandles.delete(dbName);
      reject(req.error || new Error(`Failed to open IndexedDB (${dbName})`));
    };
  });

  openHandles.set(dbName, p);
  return p;
}

export async function clearOfflineDb(dbName: string): Promise<void> {
  if (typeof indexedDB === "undefined") return;
  try {
    const db = resolvedDbs.get(dbName);
    if (db) {
      db.close();
      resolvedDbs.delete(dbName);
    }
    openHandles.delete(dbName);
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(dbName);
      req.onsuccess = () => resolve();
      req.onerror = () => resolve();
      req.onblocked = () => resolve();
    });
  } catch {
    // Non-fatal
  }
}

export async function hydrateQueryClientFromIdb(
  dbName: string,
  queryClient: QueryClient
): Promise<void> {
  try {
    const db = await openAppOfflineDb(dbName);
    const entries = await new Promise<RqCacheEntry[]>((resolve, reject) => {
      const tx = db.transaction(STORE_RQ, "readonly");
      const req = tx.objectStore(STORE_RQ).getAll();
      req.onsuccess = () => resolve((req.result as RqCacheEntry[]) || []);
      req.onerror = () => reject(req.error);
    });
    for (const entry of entries) {
      if (Array.isArray(entry?.queryKey) && entry.data !== undefined) {
        queryClient.setQueryData(entry.queryKey, entry.data, {
          updatedAt: entry.dataUpdatedAt || Date.now(),
        });
      }
    }
  } catch {
    // Non-fatal
  }
}

export async function persistQueryToIdb(
  dbName: string,
  queryKey: unknown[],
  data: unknown,
  dataUpdatedAt: number
): Promise<void> {
  try {
    const keyStr = JSON.stringify(queryKey);
    const lower = keyStr.toLowerCase();
    if (lower.includes("auth") || lower.includes("password")) return;
    const db = await openAppOfflineDb(dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_RQ, "readwrite");
      tx.objectStore(STORE_RQ).put({
        key: keyStr,
        queryKey,
        data,
        dataUpdatedAt,
      } satisfies RqCacheEntry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal
  }
}

export async function getIdbTableRows<T = unknown>(
  dbName: string,
  tableName: string
): Promise<T[]> {
  try {
    const db = await openAppOfflineDb(dbName);
    const entry = await new Promise<TableSnapshotEntry | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_TABLES, "readonly");
      const req = tx.objectStore(STORE_TABLES).get(tableName);
      req.onsuccess = () => resolve(req.result as TableSnapshotEntry | undefined);
      req.onerror = () => reject(req.error);
    });
    return (entry?.rows as T[]) || [];
  } catch {
    return [];
  }
}

export async function writeIdbTableRows(
  dbName: string,
  tableName: string,
  rows: unknown[],
  syncedAt = Date.now()
): Promise<void> {
  try {
    const db = await openAppOfflineDb(dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TABLES, "readwrite");
      tx.objectStore(STORE_TABLES).put({
        name: tableName,
        rows: Array.isArray(rows) ? rows : [],
        synced_at: syncedAt,
      } satisfies TableSnapshotEntry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal
  }
}

export async function getIdbVersions(
  dbName: string
): Promise<Record<string, ModuleVersionEntry>> {
  try {
    const db = await openAppOfflineDb(dbName);
    const rows = await new Promise<ModuleVersionEntry[]>((resolve, reject) => {
      const tx = db.transaction(STORE_VERSIONS, "readonly");
      const req = tx.objectStore(STORE_VERSIONS).getAll();
      req.onsuccess = () => resolve((req.result as ModuleVersionEntry[]) || []);
      req.onerror = () => reject(req.error);
    });
    const out: Record<string, ModuleVersionEntry> = {};
    for (const r of rows) {
      if (r?.module) out[r.module] = r;
    }
    return out;
  } catch {
    return {};
  }
}

export async function getIdbMeta<T = unknown>(
  dbName: string,
  key: string
): Promise<T | null> {
  try {
    const db = await openAppOfflineDb(dbName);
    const row = await new Promise<{ key: string; value: T } | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readonly");
      const req = tx.objectStore(STORE_META).get(key);
      req.onsuccess = () => resolve(req.result as { key: string; value: T } | undefined);
      req.onerror = () => reject(req.error);
    });
    return row ? row.value : null;
  } catch {
    return null;
  }
}

export async function setIdbMeta<T = unknown>(
  dbName: string,
  key: string,
  value: T
): Promise<void> {
  try {
    const db = await openAppOfflineDb(dbName);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, "readwrite");
      tx.objectStore(STORE_META).put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal
  }
}

export interface CheckAndSyncOptions {
  dbName: string;
  apiBase?: string;
  getHeaders?: () => Record<string, string>;
  activeModules: SyncModule[];
  trackedModules?: SyncModule[];
  queryClient?: QueryClient;
  moduleQueryKeys?: Partial<Record<SyncModule, unknown[][]>>;
  force?: boolean;
}

const activeSyncByDb = new Map<
  string,
  Promise<{ updatedModules: SyncModule[]; staleModules: SyncModule[] }>
>();
const pendingSyncByDb = new Map<string, CheckAndSyncOptions>();

export async function checkAndSyncVersions(
  opts: CheckAndSyncOptions
): Promise<{ updatedModules: SyncModule[]; staleModules: SyncModule[] }> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { updatedModules: [], staleModules: [] };
  }

  const inFlight = activeSyncByDb.get(opts.dbName);
  if (inFlight) {
    const prevPending = pendingSyncByDb.get(opts.dbName);
    const mergedActive = prevPending
      ? Array.from(new Set([...prevPending.activeModules, ...opts.activeModules]))
      : opts.activeModules;
    pendingSyncByDb.set(opts.dbName, {
      ...opts,
      activeModules: mergedActive,
      force: Boolean(prevPending?.force || opts.force),
    });
    return inFlight;
  }

  const runPromise = (async () => {
    const firstResult = await runCheckAndSyncVersions(opts);
    const allUpdated = new Set<SyncModule>(firstResult.updatedModules);
    const allStale = new Set<SyncModule>(firstResult.staleModules);

    while (pendingSyncByDb.has(opts.dbName)) {
      const nextOpts = pendingSyncByDb.get(opts.dbName)!;
      pendingSyncByDb.delete(opts.dbName);
      if (typeof navigator !== "undefined" && !navigator.onLine) break;
      const nextResult = await runCheckAndSyncVersions(nextOpts);
      for (const m of nextResult.updatedModules) allUpdated.add(m);
      for (const m of nextResult.staleModules) allStale.add(m);
    }

    return {
      updatedModules: Array.from(allUpdated),
      staleModules: Array.from(allStale),
    };
  })();

  activeSyncByDb.set(opts.dbName, runPromise);
  try {
    return await runPromise;
  } finally {
    activeSyncByDb.delete(opts.dbName);
    pendingSyncByDb.delete(opts.dbName);
  }
}

async function runCheckAndSyncVersions(
  opts: CheckAndSyncOptions
): Promise<{ updatedModules: SyncModule[]; staleModules: SyncModule[] }> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { updatedModules: [], staleModules: [] };
  }

  const base = opts.apiBase || "";
  const headers = opts.getHeaders ? opts.getHeaders() : {};
  const tracked = opts.trackedModules || opts.activeModules;

  try {
    const verRes = await fetch(`${base}/api/sync/versions`, { headers });
    if (!verRes.ok) return { updatedModules: [], staleModules: [] };
    const verJson = (await verRes.json()) as {
      versions?: Record<string, number>;
      server_time?: number;
    };
    const kvVersions = verJson.versions || {};
    const idbVersions = await getIdbVersions(opts.dbName);

    const activeSet = new Set(opts.activeModules);
    const toFetchNow: SyncModule[] = [];
    const toMarkStale: SyncModule[] = [];

    for (const mod of tracked) {
      const kvVer = Number(kvVersions[mod] || 0);
      const idbEntry = idbVersions[mod];
      const idbVer = Number(idbEntry?.version || 0);
      const isChanged =
        opts.force ||
        kvVer > idbVer ||
        (activeSet.has(mod) && (!idbEntry || Boolean(idbEntry.stale)));
      if (!isChanged) continue;
      if (activeSet.has(mod)) {
        toFetchNow.push(mod);
      } else if (!idbEntry?.stale) {
        toMarkStale.push(mod);
      }
    }

    const db = await openAppOfflineDb(opts.dbName);
    if (toMarkStale.length > 0) {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_VERSIONS, "readwrite");
        const store = tx.objectStore(STORE_VERSIONS);
        for (const mod of toMarkStale) {
          const existing = idbVersions[mod];
          store.put({
            module: mod,
            version: existing?.version || 0,
            stale: true,
            synced_at: existing?.synced_at || 0,
          } satisfies ModuleVersionEntry);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    }

    if (toFetchNow.length === 0) {
      return { updatedModules: [], staleModules: toMarkStale };
    }

    const deltaRes = await fetch(
      `${base}/api/sync/kv-delta?modules=${encodeURIComponent(toFetchNow.join(","))}`,
      { headers }
    );
    if (!deltaRes.ok) {
      return { updatedModules: [], staleModules: toMarkStale };
    }

    const deltaJson = (await deltaRes.json()) as {
      synced_at?: number;
      versions?: Record<string, number>;
      modules?: Record<string, Record<string, unknown[]>>;
    };
    const syncedAt = deltaJson.synced_at || Date.now();
    const returnedVersions = deltaJson.versions || kvVersions;

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_TABLES, STORE_VERSIONS], "readwrite");
      const tableStore = tx.objectStore(STORE_TABLES);
      const verStore = tx.objectStore(STORE_VERSIONS);

      for (const mod of toFetchNow) {
        const tablesObj = deltaJson.modules?.[mod] || {};
        for (const [tableName, rows] of Object.entries(tablesObj)) {
          tableStore.put({
            name: tableName,
            rows: Array.isArray(rows) ? rows : [],
            synced_at: syncedAt,
          } satisfies TableSnapshotEntry);
        }
        verStore.put({
          module: mod,
          version: Number(returnedVersions[mod] || syncedAt),
          stale: false,
          synced_at: syncedAt,
        } satisfies ModuleVersionEntry);
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });

    if (opts.queryClient && opts.moduleQueryKeys) {
      for (const mod of toFetchNow) {
        const keys = opts.moduleQueryKeys[mod] || [];
        for (const qk of keys) {
          void opts.queryClient.invalidateQueries({ queryKey: qk });
        }
      }
    }

    return { updatedModules: toFetchNow, staleModules: toMarkStale };
  } catch {
    return { updatedModules: [], staleModules: [] };
  }
}

export async function enqueueOfflineMutation(
  dbName: string,
  input: {
    idempotency_key?: string;
    url: string;
    method: string;
    headers?: Record<string, string>;
    body?: string;
    label?: string;
  }
): Promise<OfflineOutboxItem> {
  const idempotencyKey =
    input.idempotency_key ||
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`);

  const item: OfflineOutboxItem = {
    id: `outbox_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    idempotency_key: idempotencyKey,
    url: input.url,
    method: input.method.toUpperCase(),
    headers: input.headers,
    body: input.body,
    client_timestamp: Date.now(),
    label: input.label,
    attempts: 0,
  };

  const db = await openAppOfflineDb(dbName);
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_OUTBOX, "readwrite");
    tx.objectStore(STORE_OUTBOX).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("orbit-outbox-updated"));
  }
  return item;
}

export async function listOfflineOutbox(dbName: string): Promise<OfflineOutboxItem[]> {
  try {
    const db = await openAppOfflineDb(dbName);
    const items = await new Promise<OfflineOutboxItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_OUTBOX, "readonly");
      const req = tx.objectStore(STORE_OUTBOX).getAll();
      req.onsuccess = () => resolve((req.result as OfflineOutboxItem[]) || []);
      req.onerror = () => reject(req.error);
    });
    return items.sort((a, b) => a.client_timestamp - b.client_timestamp);
  } catch {
    return [];
  }
}

const activeFlushByDb = new Map<
  string,
  Promise<{ flushed: number; remaining: number }>
>();

export async function flushOfflineOutbox(opts: {
  dbName: string;
  apiBase?: string;
  getHeaders?: () => Record<string, string>;
  onFlushedItem?: (item: OfflineOutboxItem) => void;
}): Promise<{ flushed: number; remaining: number }> {
  const inFlight = activeFlushByDb.get(opts.dbName);
  if (inFlight) return inFlight;

  const runPromise = (async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      const pending = await listOfflineOutbox(opts.dbName);
      return { flushed: 0, remaining: pending.length };
    }

    const queue = await listOfflineOutbox(opts.dbName);
    if (queue.length === 0) return { flushed: 0, remaining: 0 };

    const base = opts.apiBase || "";
    const extraHeaders = opts.getHeaders ? opts.getHeaders() : {};
    let flushed = 0;

    for (const item of queue) {
      try {
        const targetUrl = item.url.startsWith("http") ? item.url : `${base}${item.url}`;
        const res = await fetch(targetUrl, {
          method: item.method,
          headers: {
            "Content-Type": "application/json",
            ...extraHeaders,
            ...(item.headers || {}),
            "X-Idempotency-Key": item.idempotency_key,
          },
          body: item.body,
        });

        if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)) {
          // Succeeded (or permanent 4xx validation error) — remove from outbox
          const db = await openAppOfflineDb(opts.dbName);
          await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_OUTBOX, "readwrite");
            tx.objectStore(STORE_OUTBOX).delete(item.id);
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          });
          if (res.ok) {
            flushed++;
            opts.onFlushedItem?.(item);
          }
        } else {
          // 5xx or 429 — stop FIFO flush and retry later
          break;
        }
      } catch {
        // Network offline / dropped — stop FIFO flush and retry on next online event
        break;
      }
    }

    const remaining = (await listOfflineOutbox(opts.dbName)).length;
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("orbit-outbox-updated"));
    }
    return { flushed, remaining };
  })();

  activeFlushByDb.set(opts.dbName, runPromise);
  try {
    return await runPromise;
  } finally {
    activeFlushByDb.delete(opts.dbName);
  }
}

import type { QueryClient } from "@tanstack/react-query";
import { apiFetch } from "./api";
import { getAuthToken, getOrCreateSessionId, isAuthenticated } from "./session";
import {
  checkAndSyncVersions,
  clearOfflineDb,
  getIdbMeta,
  getIdbTableRows,
  hydrateQueryClientFromIdb,
  persistQueryToIdb,
  setIdbMeta,
  writeIdbTableRows,
  type SyncModule,
} from "../../../shared/lib/offlineSync";

export const PANEL_DB_NAME = "orbit_panel_db";

const ALL_PANEL_MODULES: SyncModule[] = [
  "orders_active",
  "fulfillment",
  "returns",
  "consignment",
  "invoices",
  "catalog",
  "buyers",
  "suppliers",
  "warehouse",
  "tiktok",
];

const MODULE_QUERY_KEYS: Partial<Record<SyncModule, unknown[][]>> = {
  orders_active: [["orders"], ["trade-orders"], ["orders-trade"], ["b2c-orders"], ["non-sales-orders"]],
  fulfillment: [["orders-fulfillment"], ["fulfillment"], ["picker-orders"], ["driver-orders"]],
  returns: [["return-orders"], ["orders-return"]],
  consignment: [["consignment-orders"], ["orders-consignment"], ["consignment-ledger"]],
  invoices: [["invoices"], ["credit-notes"], ["accounting-docs"]],
  catalog: [["buyer-listing-catalog"], ["catalog-products"], ["retail-products"]],
  buyers: [["buyers"], ["buyer-registries"], ["buyer-addresses"], ["buyer-listing"]],
  suppliers: [["suppliers"], ["supplier-listing"]],
  warehouse: [["warehouse"], ["warehouse-inventory"], ["warehouse-stock-card"], ["warehouse-transactions"]],
  tiktok: [["tiktok-orders"], ["tiktok"]],
};

export function getActiveModulesForPath(pathname: string): SyncModule[] {
  if (pathname.startsWith("/orders/manage")) return ["fulfillment", "orders_active"];
  if (pathname.startsWith("/orders/trade")) return ["orders_active", "buyers", "catalog"];
  if (pathname.startsWith("/orders/consignment")) return ["consignment", "buyers"];
  if (pathname.startsWith("/orders/tiktok")) return ["tiktok"];
  if (pathname.startsWith("/orders/")) return ["orders_active"];
  if (pathname.startsWith("/operations/")) return ["fulfillment"];
  if (pathname.startsWith("/trade/registry")) return ["buyers", "suppliers"];
  if (pathname.startsWith("/trade/supplier-listing")) return ["suppliers", "catalog"];
  if (pathname.startsWith("/trade/") || pathname.startsWith("/goods/")) return ["catalog", "buyers"];
  if (pathname.startsWith("/warehouse")) return ["warehouse", "catalog"];
  if (pathname.startsWith("/documents")) return ["invoices"];
  return ["orders_active", "fulfillment"];
}

export async function hydrateQueryClientFromIndexedDb(
  queryClient: QueryClient
): Promise<void> {
  try {
    localStorage.removeItem("orbit_panel_rq_cache_v1");
  } catch {
    // Ignore storage errors
  }
  await hydrateQueryClientFromIdb(PANEL_DB_NAME, queryClient);
}

export async function persistQueryToIndexedDb(
  queryKey: unknown[],
  data: unknown,
  dataUpdatedAt: number
): Promise<void> {
  await persistQueryToIdb(PANEL_DB_NAME, queryKey, data, dataUpdatedAt);
}

export async function getOfflineTableRows<T = unknown>(tableName: string): Promise<T[]> {
  return getIdbTableRows<T>(PANEL_DB_NAME, tableName);
}

export async function clearPanelOfflineDb(): Promise<void> {
  await clearOfflineDb(PANEL_DB_NAME);
}

export async function syncPanelVersions(
  queryClient: QueryClient,
  force = false,
  pathnameOverride?: string
): Promise<void> {
  if (!isAuthenticated()) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;

  const pathname =
    pathnameOverride ?? (typeof window !== "undefined" ? window.location.pathname : "/");
  const activeModules = getActiveModulesForPath(pathname);

  await checkAndSyncVersions({
    dbName: PANEL_DB_NAME,
    apiBase:
      import.meta.env.VITE_API_BASE_URL ||
      (import.meta.env.DEV ? "" : "https://orbit.hsgglobalpteltd.workers.dev"),
    getHeaders: () => {
      const token = getAuthToken();
      const headers: Record<string, string> = {
        "X-Session-ID": getOrCreateSessionId(),
      };
      if (token) headers["Authorization"] = `Bearer ${token}`;
      return headers;
    },
    activeModules,
    trackedModules: ALL_PANEL_MODULES,
    queryClient,
    moduleQueryKeys: MODULE_QUERY_KEYS,
    force,
  });
}

export async function syncOfflineBootstrap(
  queryClient: QueryClient,
  force = false
): Promise<void> {
  if (!isAuthenticated()) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) return;

  try {
    if (!force) {
      const lastBootstrapAt = await getIdbMeta<number>(PANEL_DB_NAME, "last_bootstrap_at");
      if (lastBootstrapAt && Date.now() - lastBootstrapAt < 15 * 60_000) {
        await syncPanelVersions(queryClient, false);
        return;
      }
    }

    const res = await apiFetch<{
      synced_at: number;
      tables: Record<string, unknown[]>;
    }>("/api/sync/bootstrap");

    for (const [name, rows] of Object.entries(res.tables || {})) {
      await writeIdbTableRows(PANEL_DB_NAME, name, Array.isArray(rows) ? rows : [], res.synced_at);
    }
    await setIdbMeta(PANEL_DB_NAME, "last_bootstrap_at", res.synced_at);

    if (Array.isArray(res.tables?.buyer_registries)) {
      queryClient.setQueryData(["buyers"], (old: unknown) =>
        old ?? { buyers: res.tables.buyer_registries }
      );
    }
    if (Array.isArray(res.tables?.catalog_products)) {
      queryClient.setQueryData(["buyer-listing-catalog"], (old: unknown) =>
        old ?? { products: res.tables.catalog_products }
      );
    }

    await syncPanelVersions(queryClient, false);
  } catch {
    // Non-blocking background sync
  }
}

export async function fetchArchivedTableRows<T = unknown>(
  table: string,
  before?: number,
  limit = 100
): Promise<T[]> {
  const params = new URLSearchParams({ table, limit: String(limit) });
  if (before && before > 0) params.set("before", String(before));
  const res = await apiFetch<{ rows: T[] }>(`/api/sync/archived?${params.toString()}`);
  return Array.isArray(res.rows) ? res.rows : [];
}

export interface SupabaseEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

export interface SupabaseQueryOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  select?: string;
  filters?: Record<string, string | number | boolean>;
  rawParams?: string[];
  body?: unknown;
  single?: boolean;
  order?: string;
  limit?: number;
  offset?: number;
}

export interface SupabasePagedResult<T> {
  data: T[];
  total: number;
}

const MF_ONLY_ORDER_COLS = new Set([
  "fulfillment_status",
  "fulfillment_type",
  "last_handled_by",
  "pod_details",
  "lat_lng",
]);

function normalizeOrderTableAndOptions(
  tableName: string,
  options: SupabaseQueryOptions
): { table: string; opts: SupabaseQueryOptions } {
  const table =
    tableName === "orders"
      ? "orders_delivery"
      : tableName === "consignment_orders"
        ? "orders_consignment"
        : tableName;
  if (table !== "orders_delivery") return { table, opts: options };

  const opts: SupabaseQueryOptions = { ...options };
  if (opts.select) {
    const cleaned = opts.select
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s && !MF_ONLY_ORDER_COLS.has(s));
    opts.select = cleaned.length > 0 ? cleaned.join(",") : "*";
  }
  if (opts.filters) {
    const nextFilters: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(opts.filters)) {
      if (!MF_ONLY_ORDER_COLS.has(k)) nextFilters[k] = v;
    }
    opts.filters = nextFilters;
  }
  if (Array.isArray(opts.rawParams)) {
    opts.rawParams = opts.rawParams.filter((p) => {
      const col = p.split("=")[0]?.trim() || "";
      return !MF_ONLY_ORDER_COLS.has(col);
    });
  }
  if (opts.body && typeof opts.body === "object") {
    const stripObj = (o: Record<string, unknown>) => {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(o)) {
        if (!MF_ONLY_ORDER_COLS.has(k)) copy[k] = v;
      }
      return copy;
    };
    opts.body = Array.isArray(opts.body)
      ? opts.body.map((item) =>
          item && typeof item === "object" ? stripObj(item as Record<string, unknown>) : item
        )
      : stripObj(opts.body as Record<string, unknown>);
  }
  return { table, opts };
}

function buildSupabaseUrl(
  env: SupabaseEnv,
  tableName: string,
  options: SupabaseQueryOptions
): string {
  const queryParams: string[] = [];

  if (options.select) {
    queryParams.push(`select=${options.select}`);
  }
  if (options.filters) {
    for (const [key, val] of Object.entries(options.filters)) {
      const strVal = String(val);
      if (/^(eq|neq|gt|gte|lt|lte|like|ilike|in)\./.test(strVal)) {
        const dotIdx = strVal.indexOf(".");
        const op = strVal.slice(0, dotIdx + 1);
        const raw = strVal.slice(dotIdx + 1);
        queryParams.push(`${key}=${op}${encodeURIComponent(raw)}`);
      } else {
        queryParams.push(`${key}=eq.${encodeURIComponent(strVal)}`);
      }
    }
  }
  if (options.rawParams) {
    queryParams.push(...options.rawParams);
  }
  if (options.order) {
    queryParams.push(`order=${options.order}`);
  }
  if (typeof options.limit === "number") {
    queryParams.push(`limit=${options.limit}`);
  }
  if (typeof options.offset === "number") {
    queryParams.push(`offset=${options.offset}`);
  }

  const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
  return `${env.SUPABASE_URL}/rest/v1/${tableName}${queryString}`;
}

/**
 * Queries Supabase PostgREST directly using service-role credentials.
 */
export async function supabaseQuery<T = unknown>(
  env: SupabaseEnv,
  tableName: string,
  options: SupabaseQueryOptions = {}
): Promise<T | null> {
  const { table, opts } = normalizeOrderTableAndOptions(tableName, options);
  const method = opts.method || "GET";
  const url = buildSupabaseUrl(env, table, opts);

  const headers: Record<string, string> = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
  };

  if (method === "POST" || method === "PATCH") {
    headers["Content-Type"] = "application/json";
    headers["Prefer"] = "return=representation";
  }

  const res = await fetch(url, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase ${method} ${table} failed (${res.status}): ${errText}`);
  }

  const text = await res.text();
  if (!text) return null;

  const data = JSON.parse(text);
  if (opts.single && Array.isArray(data)) {
    return (data[0] ?? null) as T | null;
  }
  return data as T;
}

const memoryCache = new Map<string, { expiresAt: number; value: unknown }>();

/**
 * Caches read-heavy static/lookup queries in worker isolate memory to reduce Supabase egress.
 */
export async function cachedWorkerValue<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<T> {
  const now = Date.now();
  const hit = memoryCache.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }
  const value = await loader();
  memoryCache.set(key, { expiresAt: now + ttlMs, value });
  return value;
}

export async function cachedKvValue<T>(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>
): Promise<T> {
  const now = Date.now();
  const isPermanent = ttlSeconds <= 0;
  if (!isPermanent) {
    const memHit = memoryCache.get(key);
    if (memHit && memHit.expiresAt > now) {
      return memHit.value as T;
    }
  }

  if (env.CACHE_KV) {
    try {
      const kvHit = await env.CACHE_KV.get<T>(key, "json");
      if (kvHit !== null) {
        if (!isPermanent) {
          memoryCache.set(key, {
            expiresAt: now + Math.min(ttlSeconds * 1000, 60_000),
            value: kvHit,
          });
        }
        return kvHit;
      }
    } catch {
      // Fall back to loader on transient KV read error
    }
  }

  const value = await loader();
  if (!isPermanent) {
    memoryCache.set(key, { expiresAt: now + Math.min(ttlSeconds * 1000, 60_000), value });
  }
  if (env.CACHE_KV) {
    try {
      if (isPermanent) {
        await env.CACHE_KV.put(key, JSON.stringify(value));
      } else {
        await env.CACHE_KV.put(key, JSON.stringify(value), {
          expirationTtl: Math.max(60, ttlSeconds),
        });
      }
    } catch {
      // Non-fatal if KV write fails
    }
  }
  return value;
}

/**
 * Mirrors an entire Supabase table 1:1 permanently in CACHE_KV under `table:<tableName>`.
 * Never expires automatically; updated/invalidated only when data in that table changes.
 */
export async function cachedTableMirror<T>(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  tableName: string,
  loader: () => Promise<T>
): Promise<T> {
  return cachedKvValue<T>(env, `table:${tableName}`, 0, loader);
}

export const SYNC_MODULES = [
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
] as const;

export type SyncModule = (typeof SYNC_MODULES)[number];

const TABLE_TO_MODULES: Record<string, SyncModule[]> = {
  orders_delivery: ["orders_active"],
  orders_delivery_300: ["orders_active"],
  orders: ["orders_active"],
  b2c_outputs: ["orders_active"],
  orders_fulfillment: ["fulfillment"],
  orders_fulfillment_hydrated: ["fulfillment"],
  driver_logs: ["fulfillment"],
  orders_return: ["returns"],
  return_orders: ["returns"],
  orders_consignment: ["consignment"],
  consignment_orders: ["consignment"],
  consignment_ledger: ["consignment"],
  consignment_scan_sales: ["consignment"],
  consignment_sheets: ["consignment"],
  invoices: ["invoices"],
  credit_notes: ["invoices"],
  catalog_products: ["catalog"],
  retail_products: ["catalog"],
  buyer_listing_items: ["catalog"],
  buyers: ["buyers"],
  buyer_chains: ["buyers"],
  buyer_registries: ["buyers"],
  buyer_addresses: ["buyers"],
  buyer_contacts: ["buyers"],
  buyer_price_sheets: ["buyers"],
  buyer_payment_terms: ["buyers"],
  suppliers: ["suppliers"],
  supplier_brands: ["suppliers"],
  supplier_contacts: ["suppliers"],
  supplier_listing_items: ["suppliers"],
  warehouse_stock_ledger: ["warehouse"],
  warehouse_stock_batches: ["warehouse"],
  warehouse_stock_takes: ["warehouse"],
  warehouse_transactions: ["warehouse"],
  warehouse_grn: ["warehouse"],
  warehouse_dispose_records: ["warehouse"],
  warehouse_supplier_orders: ["warehouse"],
  warehouse_supplier_documents: ["warehouse"],
  warehouse_supplier_payments: ["warehouse"],
  tiktok_orders: ["tiktok"],
  tiktok_orders_recent: ["tiktok"],
  tiktok_orders_output: ["tiktok"],
  warehouse_tiktok_outputs: ["tiktok"],
  tiktok_sales_compiled: ["tiktok"],
};

export function resolveModulesForTables(tableNames: string[]): SyncModule[] {
  const set = new Set<SyncModule>();
  for (const raw of tableNames) {
    const clean = raw.replace(/^table:/, "").trim();
    const mapped = TABLE_TO_MODULES[clean];
    if (mapped) {
      for (const m of mapped) set.add(m);
    }
  }
  return Array.from(set);
}

export async function bumpSyncVersions(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  modules: SyncModule[]
): Promise<void> {
  if (modules.length === 0) return;
  const nowStr = String(Date.now());
  const nowNum = Number(nowStr);
  await Promise.all(
    modules.map(async (mod) => {
      const key = `ver:${mod}`;
      memoryCache.set(key, { expiresAt: nowNum + 10_000, value: nowNum });
      if (env.CACHE_KV) {
        try {
          await env.CACHE_KV.put(key, nowStr);
        } catch {
          // Non-fatal
        }
      }
    })
  );
}

export async function readAllSyncVersions(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace }
): Promise<Record<SyncModule, number>> {
  const now = Date.now();
  const result = {} as Record<SyncModule, number>;
  await Promise.all(
    SYNC_MODULES.map(async (mod) => {
      const key = `ver:${mod}`;
      const mem = memoryCache.get(key);
      if (mem && mem.expiresAt > now) {
        result[mod] = Number(mem.value) || 0;
        return;
      }
      let ver = 0;
      if (env.CACHE_KV) {
        try {
          const raw = await env.CACHE_KV.get(key);
          ver = raw ? Number(raw) || 0 : 0;
        } catch {
          ver = 0;
        }
      }
      memoryCache.set(key, { expiresAt: now + 10_000, value: ver });
      result[mod] = ver;
    })
  );
  return result;
}

export async function invalidateTableCache(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  ...tableNames: string[]
): Promise<void> {
  await invalidateKvKeys(
    env,
    tableNames.map((t) => `table:${t}`)
  );
}

export async function invalidateKvKeys(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  keys: string[]
): Promise<void> {
  for (const k of keys) {
    memoryCache.delete(k);
    if (env.CACHE_KV) {
      try {
        await env.CACHE_KV.delete(k);
      } catch {
        // Non-fatal
      }
    }
  }
  const affectedModules = resolveModulesForTables(keys);
  if (affectedModules.length > 0) {
    await bumpSyncVersions(env, affectedModules);
  }
}

/**
 * Queries Supabase PostgREST with exact total row count via Content-Range header.
 */
export async function supabasePagedQuery<T = unknown>(
  env: SupabaseEnv,
  tableName: string,
  options: SupabaseQueryOptions = {}
): Promise<SupabasePagedResult<T>> {
  const { table, opts } = normalizeOrderTableAndOptions(tableName, options);
  const url = buildSupabaseUrl(env, table, opts);
  const res = await fetch(url, {
    method: "GET",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      Prefer: "count=exact",
    },
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase GET ${table} failed (${res.status}): ${errText}`);
  }

  const range = res.headers.get("Content-Range") || "";
  const totalMatch = range.match(/\/(\d+)$/);
  const data = (await res.json()) as T[];
  const total = totalMatch ? parseInt(totalMatch[1], 10) : data.length;

  return { data: Array.isArray(data) ? data : [], total };
}

/**
 * Generates the next sequential buyer address ID in `AID000001` format.
 */
export async function generateNextBuyerAddressId(env: SupabaseEnv): Promise<string> {
  const rows = await supabaseQuery<Array<{ id: string }>>(env, "buyer_addresses", {
    select: "id",
    order: "id.desc",
    limit: 50,
  });
  let maxNum = 0;
  for (const row of rows || []) {
    const m = /^AID(\d+)$/.exec(String(row.id || "").trim());
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  return `AID${String(maxNum + 1).padStart(6, "0")}`;
}

import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppEnv } from "./routes/users";
import { authRoutes, resolveSessionAccount } from "./routes/auth";
import { ordersRoutes } from "./routes/orders-trade";
import { ordersFulfillmentRoutes } from "./routes/orders-fulfillment";
import { returnOrdersRoutes } from "./routes/return-orders";
import { pickerRoutes } from "./routes/picker";
import { driverRoutes } from "./routes/driver";
import { buyersRoutes } from "./routes/buyers";
import { suppliersRoutes } from "./routes/suppliers";
import { buyerListingRoutes } from "./routes/buyer-listing";
import { tradeCampaignsRoutes } from "./routes/trade-campaigns";
import { catalogProductsRoutes } from "./routes/catalog-products";
import { supplierListingRoutes } from "./routes/supplier-listing";
import { ordersNonSalesRoutes } from "./routes/orders-non-sales";
import { b2bPortalRoutes } from "./routes/b2b-portal";
import { documentsRoutes } from "./routes/documents";
import { signStampRoutes } from "./routes/sign-stamp";
import { tiktokRoutes, syncTiktokFromIb } from "./routes/tiktok";
import { warehouseRoutes } from "./routes/warehouse";
import { consignmentRoutes } from "./routes/consignment";
import { publicApiRoutes, publicKeyAdminRoutes } from "./routes/public-api";
import { retailRoutes } from "./routes/orders-retail";
import { creditNotesRoutes, invoicesRoutes } from "./routes/invoices";
import {
  cachedTableMirror,
  invalidateTableCache,
  readAllSyncVersions,
  supabaseQuery,
  SYNC_MODULES,
  type SyncModule,
} from "./lib/supabase";
import { hydrateFulfillmentRows, type SlimFulfillmentRow } from "./lib/fulfillment-gate";

const app = new Hono<AppEnv>();

app.onError((err, c) => {
  console.error("Worker unhandled error:", err);
  return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
});

app.use(
  "/api/*",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowHeaders: [
      "Content-Type",
      "Authorization",
      "X-Session-ID",
      "X-Client-App",
      "X-Idempotency-Key",
      "Cache-Control",
      "Pragma",
    ],
  })
);

// Idempotency-Key deduplication for offline queue retries (Picker/Driver basement mode)
app.use("/api/*", async (c, next) => {
  const method = c.req.method.toUpperCase();
  const idemKey = c.req.header("X-Idempotency-Key")?.trim();
  if (!idemKey || method === "GET" || method === "OPTIONS" || method === "HEAD") {
    await next();
    return;
  }
  const kvKey = `idem:${idemKey}`;
  if (c.env.CACHE_KV) {
    try {
      const cached = await c.env.CACHE_KV.get<{ status: number; body: unknown }>(kvKey, "json");
      if (cached && typeof cached.status === "number") {
        c.header("X-Idempotency-Replayed", "true");
        return c.json(cached.body ?? { ok: true }, cached.status as 200);
      }
    } catch {
      // Proceed on transient KV error
    }
  }
  await next();
  if (c.res.ok && c.env.CACHE_KV) {
    try {
      const cloned = c.res.clone();
      const ct = cloned.headers.get("Content-Type") || "";
      if (ct.includes("application/json")) {
        const body = await cloned.json();
        await c.env.CACHE_KV.put(
          kvKey,
          JSON.stringify({ status: c.res.status, body }),
          { expirationTtl: 86400 }
        );
      }
    } catch {
      // Non-fatal if response body isn't JSON or KV write fails
    }
  }
});

app.get("/api/health", (c) => c.json({ status: "ok", service: "orbit" }));

app.get("/api/app-versions", async (c) => {
  const rows = await cachedTableMirror<Array<Record<string, unknown>>>(
    c.env,
    "orders_setting_versions",
    async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "orders_setting", {
        select: "id,op_version,ot_version,oa_version,updated_at",
        filters: { id: "default" },
        limit: 1,
      })) || []
  );
  const row = rows[0] || {};
  return c.json({
    op_version: String(row.op_version || "Orbit Panel - Demo Ver 26.1"),
    ot_version: String(row.ot_version || "Orbit Trade - Demo Ver 26.1"),
    oa_version: String(row.oa_version || "Orbit App - Demo Ver 26.1"),
    updated_at: row.updated_at ? Number(row.updated_at) : null,
  });
});

app.patch("/api/app-versions", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const now = Date.now();
  const patch: Record<string, unknown> = { updated_at: now };
  if (typeof body.op_version === "string" && body.op_version.trim()) {
    patch.op_version = body.op_version.trim();
  }
  if (typeof body.ot_version === "string" && body.ot_version.trim()) {
    patch.ot_version = body.ot_version.trim();
  }
  if (typeof body.oa_version === "string" && body.oa_version.trim()) {
    patch.oa_version = body.oa_version.trim();
  }

  const updated = await supabaseQuery<Record<string, unknown>>(c.env, "orders_setting", {
    method: "PATCH",
    filters: { id: "default" },
    body: patch,
    single: true,
  });
  await invalidateTableCache(c.env, "orders_setting_versions");

  return c.json({
    ok: true,
    op_version: String(updated?.op_version || patch.op_version || "Orbit Panel - Demo Ver 26.1"),
    ot_version: String(updated?.ot_version || patch.ot_version || "Orbit Trade - Demo Ver 26.1"),
    oa_version: String(updated?.oa_version || patch.oa_version || "Orbit App - Demo Ver 26.1"),
  });
});

app.get("/api/panel-sync-settings", async (c) => {
  const rows = await cachedTableMirror<Array<Record<string, unknown>>>(
    c.env,
    "orders_setting_sync",
    async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "orders_setting", {
        select: "id,sync_interval_minutes,idle_sleep_minutes,updated_at",
        filters: { id: "default" },
        limit: 1,
      })) || []
  );
  const row = rows[0] || {};
  const syncMins = Math.max(1, Math.min(120, Number(row.sync_interval_minutes) || 5));
  const idleMins = Math.max(1, Math.min(240, Number(row.idle_sleep_minutes) || 10));
  return c.json({
    sync_interval_minutes: syncMins,
    idle_sleep_minutes: idleMins,
    updated_at: row.updated_at ? Number(row.updated_at) : null,
  });
});

app.patch("/api/panel-sync-settings", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const now = Date.now();
  const patch: Record<string, unknown> = { updated_at: now };
  if (body.sync_interval_minutes !== undefined) {
    const n = Math.round(Number(body.sync_interval_minutes));
    if (Number.isFinite(n)) patch.sync_interval_minutes = Math.max(1, Math.min(120, n));
  }
  if (body.idle_sleep_minutes !== undefined) {
    const n = Math.round(Number(body.idle_sleep_minutes));
    if (Number.isFinite(n)) patch.idle_sleep_minutes = Math.max(1, Math.min(240, n));
  }

  const updated = await supabaseQuery<Record<string, unknown>>(c.env, "orders_setting", {
    method: "PATCH",
    filters: { id: "default" },
    body: patch,
    single: true,
  });
  await invalidateTableCache(c.env, "orders_setting_sync");

  return c.json({
    ok: true,
    sync_interval_minutes: Math.max(
      1,
      Math.min(120, Number(updated?.sync_interval_minutes ?? patch.sync_interval_minutes ?? 5))
    ),
    idle_sleep_minutes: Math.max(
      1,
      Math.min(240, Number(updated?.idle_sleep_minutes ?? patch.idle_sleep_minutes ?? 10))
    ),
  });
});

app.get("/api/under-construction", async (c) => {
  const rows = await cachedTableMirror<Array<Record<string, unknown>>>(
    c.env,
    "orders_setting_live_keys",
    async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "orders_setting", {
        select: "id,live_keys,updated_at",
        filters: { id: "default" },
        limit: 1,
      })) || []
  );
  const row = rows[0] || {};
  const liveKeys = Array.isArray(row.live_keys)
    ? row.live_keys.map((k) => String(k || "").trim()).filter(Boolean)
    : [];
  return c.json({
    live_keys: liveKeys,
    updated_at: row.updated_at ? Number(row.updated_at) : null,
  });
});

app.patch("/api/under-construction", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  const roleLower = String(account.role || "").trim().toLowerCase();
  if (roleLower !== "administrator" && roleLower !== "director" && roleLower !== "admin") {
    return c.json({ error: "Only Administrator can update Under Construction settings." }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const liveKeys = Array.isArray(body.live_keys)
    ? Array.from(new Set(body.live_keys.map((k) => String(k || "").trim()).filter(Boolean)))
    : [];

  const updated = await supabaseQuery<Record<string, unknown>>(c.env, "orders_setting", {
    method: "PATCH",
    filters: { id: "default" },
    body: {
      live_keys: liveKeys,
      updated_at: Date.now(),
    },
    single: true,
  });
  await invalidateTableCache(c.env, "orders_setting_live_keys");

  const savedKeys = Array.isArray(updated?.live_keys)
    ? updated.live_keys.map((k) => String(k || "").trim()).filter(Boolean)
    : liveKeys;

  return c.json({ ok: true, live_keys: savedKeys });
});

app.get("/api/company-details", async (c) => {
  const rows = await cachedTableMirror<Array<Record<string, unknown>>>(
    c.env,
    "orders_setting_company",
    async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "orders_setting", {
        select: "id,company_address,company_email,company_phone,updated_at",
        filters: { id: "default" },
        limit: 1,
      })) || []
  );
  const row = rows[0] || {};
  return c.json({
    company_name: "HSG GLOBAL PTE LTD",
    reg_no: "201627632D",
    address: String(
      row.company_address || "NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461"
    ),
    email: String(row.company_email || "sales@hsg-global.com"),
    phone: String(row.company_phone || "+65 8089 2248"),
    updated_at: row.updated_at ? Number(row.updated_at) : null,
  });
});

app.patch("/api/company-details", async (c) => {
  const account = await resolveSessionAccount(
    c.env,
    c.req.header("Authorization")
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }
  if (String(account.role || "").trim().toLowerCase() !== "administrator") {
    return c.json({ error: "Only Administrator can update company details." }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const now = Date.now();
  const patch: Record<string, unknown> = { updated_at: now };
  if (typeof body.address === "string" && body.address.trim()) {
    patch.company_address = body.address.trim();
  }
  if (typeof body.email === "string" && body.email.trim()) {
    patch.company_email = body.email.trim();
  }
  if (typeof body.phone === "string" && body.phone.trim()) {
    patch.company_phone = body.phone.trim();
  }

  const updated = await supabaseQuery<Record<string, unknown>>(c.env, "orders_setting", {
    method: "PATCH",
    filters: { id: "default" },
    body: patch,
    single: true,
  });
  await invalidateTableCache(c.env, "orders_setting_company");

  return c.json({
    ok: true,
    company_name: "HSG GLOBAL PTE LTD",
    reg_no: "201627632D",
    address: String(
      updated?.company_address ||
        patch.company_address ||
        "NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461"
    ),
    email: String(updated?.company_email || patch.company_email || "sales@hsg-global.com"),
    phone: String(updated?.company_phone || patch.company_phone || "+65 8089 2248"),
    updated_at: updated?.updated_at ? Number(updated.updated_at) : now,
  });
});
app.get("/api/app-auth/accounts", async (c) => {
  const rows = await cachedTableMirror<Array<Record<string, unknown>>>(
    c.env,
    "auth_accounts",
    async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "auth_accounts", {
        order: "created_at.asc",
      })) || []
  );
  const active = rows
    .filter((a) => a.active !== false)
    .map((a) => ({
      id: a.id,
      name: a.name,
      email: a.email,
      role: a.role,
      roles: a.role ? [String(a.role)] : [],
      permissions: a.permissions || {},
      photo_url: a.photo_url || "",
    }));
  return c.json(active);
});
app.route("/api/auth", authRoutes);
// Unified Orders & Fulfillment Namespace
app.route("/api/orders/fulfillment", ordersFulfillmentRoutes);
app.route("/api/orders/trade", ordersRoutes);
app.route("/api/orders/trade-consignment", consignmentRoutes);
app.route("/api/orders/retail", retailRoutes);
app.route("/api/orders/retail-tiktok", tiktokRoutes);
app.route("/api/orders/non-sales", ordersNonSalesRoutes);
// Unified Invoices & Credit Notes
app.route("/api/invoices", invoicesRoutes);
app.route("/api/credit-notes", creditNotesRoutes);
// Core supporting routes
app.route("/api/return-orders", returnOrdersRoutes);
app.route("/api/picker", pickerRoutes);
app.route("/api/driver", driverRoutes);
app.route("/api/buyers", buyersRoutes);
app.route("/api/suppliers", suppliersRoutes);
app.route("/api/buyer-listing", buyerListingRoutes);
app.route("/api/trade-campaigns", tradeCampaignsRoutes);
app.route("/api/catalog-products", catalogProductsRoutes);
app.route("/api/supplier-listing", supplierListingRoutes);
app.route("/api/b2b-portal", b2bPortalRoutes);
app.route("/api/documents", documentsRoutes);
app.route("/api/sign-stamp", signStampRoutes);
app.route("/api/warehouse", warehouseRoutes);
app.route("/api/public-keys", publicKeyAdminRoutes);
app.route("/api/public", publicApiRoutes);

// GET /api/sync/versions — Reads ONLY ver:* keys from CACHE_KV (0 Supabase queries)
app.get("/api/sync/versions", async (c) => {
  const versions = await readAllSyncVersions(c.env);
  return c.json({
    versions,
    server_time: Date.now(),
  });
});

// GET /api/sync/kv-delta?modules=catalog,buyers — Serves active CACHE_KV mirrors (is_archived=false)
app.get("/api/sync/kv-delta", async (c) => {
  const rawModules = String(c.req.query("modules") || "")
    .split(",")
    .map((m) => m.trim())
    .filter((m): m is SyncModule => (SYNC_MODULES as readonly string[]).includes(m));

  const requested = rawModules.length > 0 ? Array.from(new Set(rawModules)) : (["catalog"] as SyncModule[]);
  const needsAuth = requested.some((m) => m !== "catalog");
  if (needsAuth) {
    const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
    if (!account) return c.json({ error: "Unauthorized." }, 401);
  }

  const modulesData: Record<string, Record<string, unknown[]>> = {};

  await Promise.all(
    requested.map(async (mod) => {
      if (mod === "orders_active") {
        const ordersDelivery = await cachedTableMirror<unknown[]>(
          c.env,
          "orders_delivery_300",
          async () =>
            (await supabaseQuery<unknown[]>(c.env, "orders_delivery", {
              filters: { is_archived: "eq.false" },
              order: "create_date.desc",
              limit: 300,
            })) || []
        );
        modulesData[mod] = { orders_delivery: ordersDelivery };
      } else if (mod === "fulfillment") {
        const fulfillment = await cachedTableMirror<unknown[]>(
          c.env,
          "orders_fulfillment_hydrated",
          async () => {
            const slimRows =
              (await supabaseQuery<SlimFulfillmentRow[]>(c.env, "orders_fulfillment", {
                filters: { is_archived: "eq.false" },
                order: "created_at.desc",
                limit: 300,
              })) || [];
            const list = await hydrateFulfillmentRows(c.env, slimRows);
            list.sort((a, b) => (a.delivery_date || 0) - (b.delivery_date || 0));
            return list;
          }
        );
        modulesData[mod] = { orders_fulfillment: fulfillment };
      } else if (mod === "returns") {
        const returns = await cachedTableMirror<unknown[]>(c.env, "orders_return", async () =>
          (await supabaseQuery<unknown[]>(c.env, "orders_return", {
            filters: { is_archived: "eq.false" },
            order: "create_date.desc",
            limit: 300,
          })) || []
        );
        modulesData[mod] = { orders_return: returns };
      } else if (mod === "consignment") {
        const consignment = await cachedTableMirror<unknown[]>(
          c.env,
          "orders_consignment",
          async () =>
            (await supabaseQuery<unknown[]>(c.env, "orders_consignment", {
              filters: { is_archived: "eq.false" },
              order: "created_at.desc",
              limit: 300,
            })) || []
        );
        modulesData[mod] = { orders_consignment: consignment };
      } else if (mod === "invoices") {
        const [invoices, creditNotes] = await Promise.all([
          cachedTableMirror<unknown[]>(c.env, "invoices", async () =>
            (await supabaseQuery<unknown[]>(c.env, "invoices", {
              filters: { is_archived: "eq.false" },
              order: "created_at.desc",
              limit: 300,
            })) || []
          ),
          cachedTableMirror<unknown[]>(c.env, "credit_notes", async () =>
            (await supabaseQuery<unknown[]>(c.env, "credit_notes", {
              filters: { is_archived: "eq.false" },
              order: "created_at.desc",
              limit: 300,
            })) || []
          ),
        ]);
        modulesData[mod] = { invoices, credit_notes: creditNotes };
      } else if (mod === "catalog") {
        const catalogProducts = await cachedTableMirror<unknown[]>(
          c.env,
          "catalog_products",
          async () =>
            (await supabaseQuery<unknown[]>(c.env, "catalog_products", {
              order: "sku.asc",
              limit: 1000,
            })) || []
        );
        modulesData[mod] = { catalog_products: catalogProducts };
      } else if (mod === "buyers") {
        const [buyerRegistries, buyerAddresses] = await Promise.all([
          cachedTableMirror<unknown[]>(c.env, "buyer_registries", async () =>
            (await supabaseQuery<unknown[]>(c.env, "buyer_registries", {
              order: "buyer_name.asc",
              limit: 500,
            })) || []
          ),
          cachedTableMirror<unknown[]>(c.env, "buyer_addresses", async () =>
            (await supabaseQuery<unknown[]>(c.env, "buyer_addresses", {
              limit: 1000,
            })) || []
          ),
        ]);
        modulesData[mod] = {
          buyer_registries: buyerRegistries,
          buyer_addresses: buyerAddresses,
        };
      } else if (mod === "suppliers") {
        const suppliers = await cachedTableMirror<unknown[]>(c.env, "suppliers", async () =>
          (await supabaseQuery<unknown[]>(c.env, "suppliers", {
            order: "name.asc",
            limit: 500,
          })) || []
        );
        modulesData[mod] = { suppliers };
      } else if (mod === "warehouse") {
        const ledger = await cachedTableMirror<unknown[]>(
          c.env,
          "warehouse_stock_ledger",
          async () =>
            (await supabaseQuery<unknown[]>(c.env, "warehouse_stock_ledger", {
              filters: { is_archived: "eq.false" },
              limit: 500,
            })) || []
        );
        modulesData[mod] = { warehouse_stock_ledger: ledger };
      } else if (mod === "tiktok") {
        const tiktok = await cachedTableMirror<unknown[]>(c.env, "tiktok_orders", async () =>
          (await supabaseQuery<unknown[]>(c.env, "tiktok_orders", {
            filters: { is_archived: "eq.false" },
            order: "updated_at.desc",
            limit: 300,
          })) || []
        );
        modulesData[mod] = { tiktok_orders: tiktok };
      }
    })
  );

  const versions = await readAllSyncVersions(c.env);
  return c.json({
    synced_at: Date.now(),
    versions,
    modules: modulesData,
  });
});

// GET /api/sync/archived?table=...&before=... — Reads is_archived=true rows from Supabase
const ARCHIVABLE_TABLES: Record<string, string> = {
  orders_delivery: "updated_at",
  orders_fulfillment: "updated_at",
  orders_return: "updated_at",
  orders_consignment: "updated_at",
  invoices: "updated_at",
  credit_notes: "updated_at",
  tiktok_orders: "updated_at",
  tiktok_orders_output: "updated_at",
  warehouse_tiktok_outputs: "updated_at",
  b2c_outputs: "updated_at",
  driver_logs: "updated_at",
  warehouse_transactions: "updated_at",
  warehouse_supplier_orders: "updated_at",
  warehouse_supplier_payments: "created_at",
  consignment_ledger: "created_at",
  consignment_scan_sales: "updated_at",
};

app.get("/api/sync/archived", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const table = String(c.req.query("table") || "").trim();
  const tsCol = ARCHIVABLE_TABLES[table];
  if (!tsCol) {
    return c.json({ error: "Invalid or non-archivable table." }, 400);
  }

  const before = Number(c.req.query("before") || 0);
  const limit = Math.min(500, Math.max(1, Number(c.req.query("limit") || 100) || 100));
  const filters: Record<string, string> = { is_archived: "eq.true" };
  if (Number.isFinite(before) && before > 0) {
    filters[tsCol] = `lt.${Math.floor(before)}`;
  }

  const rows =
    (await supabaseQuery<unknown[]>(c.env, table, {
      filters,
      order: `${tsCol}.desc`,
      limit,
    })) || [];

  return c.json({
    table,
    count: rows.length,
    rows,
  });
});

// GET /api/sync/bootstrap — Single-call indexed snapshot for Orbit Panel IndexedDB Offline Read-Only Cache
app.get("/api/sync/bootstrap", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const [
    ordersDelivery,
    ordersFulfillment,
    ordersReturn,
    ordersConsignment,
    invoices,
    creditNotes,
    buyerRegistries,
    buyerAddresses,
    catalogProducts,
  ] = await Promise.all([
    cachedTableMirror<unknown[]>(c.env, "orders_delivery_300", async () =>
      (await supabaseQuery<unknown[]>(c.env, "orders_delivery", {
        filters: { is_archived: "eq.false" },
        order: "create_date.desc",
        limit: 300,
      })) || []
    ),
    supabaseQuery<unknown[]>(c.env, "orders_fulfillment", {
      filters: { is_archived: "eq.false" },
      order: "created_at.desc",
      limit: 300,
    }).then((r) => r || []),
    supabaseQuery<unknown[]>(c.env, "orders_return", {
      filters: { is_archived: "eq.false" },
      order: "create_date.desc",
      limit: 300,
    }).then((r) => r || []),
    supabaseQuery<unknown[]>(c.env, "orders_consignment", {
      filters: { is_archived: "eq.false" },
      order: "created_at.desc",
      limit: 300,
    }).then((r) => r || []),
    supabaseQuery<unknown[]>(c.env, "invoices", {
      filters: { is_archived: "eq.false" },
      order: "created_at.desc",
      limit: 300,
    }).then((r) => r || []),
    supabaseQuery<unknown[]>(c.env, "credit_notes", {
      filters: { is_archived: "eq.false" },
      order: "created_at.desc",
      limit: 300,
    }).then((r) => r || []),
    cachedTableMirror<unknown[]>(c.env, "buyer_registries", async () =>
      (await supabaseQuery<unknown[]>(c.env, "buyer_registries", {
        order: "buyer_name.asc",
        limit: 500,
      })) || []
    ),
    cachedTableMirror<unknown[]>(c.env, "buyer_addresses", async () =>
      (await supabaseQuery<unknown[]>(c.env, "buyer_addresses", {
        limit: 1000,
      })) || []
    ),
    cachedTableMirror<unknown[]>(c.env, "catalog_products", async () =>
      (await supabaseQuery<unknown[]>(c.env, "catalog_products", {
        order: "sku.asc",
        limit: 1000,
      })) || []
    ),
  ]);

  return c.json({
    synced_at: Date.now(),
    tables: {
      orders_delivery: ordersDelivery,
      orders_fulfillment: ordersFulfillment,
      orders_return: ordersReturn,
      orders_consignment: ordersConsignment,
      invoices,
      credit_notes: creditNotes,
      buyer_registries: buyerRegistries,
      buyer_addresses: buyerAddresses,
      catalog_products: catalogProducts,
    },
  });
});

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledEvent, env: AppEnv["Bindings"], ctx: ExecutionContext) {
    ctx.waitUntil(
      syncTiktokFromIb(env, "all", 2).catch((err) => {
        console.error("Scheduled iB -> Orbit TikTok sync failed:", err);
      })
    );
  },
};

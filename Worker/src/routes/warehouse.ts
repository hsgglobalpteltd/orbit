import { Hono } from "hono";
import { checkAndReserveStockForDo } from "../lib/stock-gate";
import { assignNextMarkGroup } from "../lib/fulfillment-gate";
import {
  cachedTableMirror,
  invalidateKvKeys,
  invalidateTableCache,
  supabaseQuery,
} from "../lib/supabase";
import {
  getActiveStockBatches,
  getSgDatePrefix,
  getWarehouseLocations,
  moveBetweenBuckets,
  normalizeExpiryMonth,
  parsePackQty,
  recordStockMovement,
  resolveWarehouseForChannel,
  sumQtyEaBySku,
  validateStockAvailability,
  WAREHOUSE_LOCATIONS_KV_KEY,
  WAREHOUSE_SNAPSHOT_KV_KEY,
  type ExpiryBatchInput,
  type StockSnapshotRow,
  type WarehouseLocationRow,
} from "../lib/warehouse-ledger";
import type { AppEnv } from "./users";
import { resolveSessionAccount } from "./auth";
import { warehouseTxRoutes } from "./warehouse-tx";
import { warehouseStockTakeRoutes } from "./warehouse-stock-take";
import { createUnifiedInvoice, generateOrbitInvNumber } from "../lib/invoice-helpers";

export const warehouseRoutes = new Hono<AppEnv>();
warehouseRoutes.route("/", warehouseTxRoutes);
warehouseRoutes.route("/stock-takes", warehouseStockTakeRoutes);

const VALID_CHANNELS = ["B2B", "B2C", "TikTok", "Shopee"] as const;

interface CatalogProductLite {
  id: string;
  sku: string;
  product_name: string;
  brand: string;
  category: string;
  uom: string;
  pack_size: string;
  single_barcode?: string;
  carton_barcode?: string;
  image_url?: string;
  status: string;
}

interface LedgerRow {
  id: string;
  warehouse_id: string;
  warehouse_name: string;
  sku: string;
  product_id: string;
  product_name: string;
  bucket: string;
  direction: string;
  doc_type: string;
  doc_id: string;
  doc_no: string;
  qty_ea: number;
  balance_after_ea: number;
  unit_price_ea: number;
  transacted_at: number;
  created_by: string;
  remark: string;
}

interface SupplierOrderItem {
  line_type?: "product" | "fee";
  sku: string;
  product_name: string;
  uom?: string;
  pack_size?: string;
  packing?: number;
  description?: string;
  ordered_qty_ea: number;
  received_qty_ea: number;
  unit_price_ea: number;
}

interface SupplierOrderRow {
  id: string;
  so_number: string;
  warehouse_id: string;
  sheet_id?: string;
  sheet_name?: string;
  display_unit?: string;
  supplier_id: string;
  supplier_name: string;
  status: string;
  order_date: number;
  expected_date: number | null;
  items: SupplierOrderItem[];
  total_amount: number;
  remark: string;
  created_by: string;
  created_at: number;
  updated_at: number;
}

interface TiktokOutputRow {
  id: string;
  output_month: string;
  shop_name: string;
  warehouse_id: string;
  warehouse_name: string;
  customer_count?: number;
  customer_paid_amount?: number;
  order_count: number;
  total_qty_ea: number;
  items: Array<{ sku: string; product_name: string; qty_ea: number }>;
  million_ref: string;
  invoice_number: string;
  invoice_amount: number;
  invoice_file_url: string;
  payment_proof_urls?: Array<{ name: string; url: string; uploaded_at?: number }>;
  ads_records?: Array<{
    id: string;
    date: string;
    amount: number;
    image_url?: string;
    image_name?: string;
    created_at?: number;
  }>;
  status: string;
  stock_out_at: number | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

function getSgTodayStr(nowMs = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(nowMs));
}

async function generateRunningNo(
  env: AppEnv["Bindings"],
  table: string,
  col: string,
  prefixBase: string
): Promise<string> {
  const prefix = getSgDatePrefix(prefixBase);
  const rows =
    (await supabaseQuery<Array<Record<string, string>>>(env, table, {
      select: col,
      filters: { [col]: `like.${prefix}*` },
      order: `${col}.desc`,
      limit: 50,
    })) || [];
  let maxSeq = 0;
  for (const r of rows) {
    const val = String(r[col] || "");
    if (val.startsWith(prefix)) {
      const tail = val.slice(prefix.length).replace(/^-/, "");
      const n = parseInt(tail, 10);
      if (!Number.isNaN(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}-${String(maxSeq + 1).padStart(3, "0")}`;
}

async function getActorInfo(c: {
  env: AppEnv["Bindings"];
  req: { header: (k: string) => string | undefined };
}): Promise<{ name: string; role: string }> {
  const authHeader = c.req.header("Authorization");
  if (authHeader) {
    try {
      const acc = await resolveSessionAccount(c.env, authHeader);
      if (acc) return { name: acc.name || "Admin", role: String(acc.role || "") };
    } catch {
      // ignore
    }
  }
  return { name: "Admin", role: "" };
}

async function getActorName(c: {
  env: AppEnv["Bindings"];
  req: { header: (k: string) => string | undefined };
}): Promise<string> {
  return (await getActorInfo(c)).name;
}

async function uploadTxPhotos(
  env: AppEnv["Bindings"],
  rawPhotos: unknown,
  docNo: string,
  minPhotos = 1,
  maxPhotos = 8
): Promise<string[]> {
  const arr = Array.isArray(rawPhotos)
    ? rawPhotos.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    : [];
  if (arr.length < minPhotos || arr.length > maxPhotos) {
    throw new Error(`Please attach between ${minPhotos} and ${maxPhotos} photos.`);
  }
  const urls: string[] = [];
  for (let i = 0; i < arr.length; i++) {
    const p = arr[i].trim();
    if (p.startsWith("data:")) {
      const url = await uploadBase64ToR2(env, p, "warehouse/tx-photos", `${docNo}-${i + 1}`);
      urls.push(url);
    } else {
      urls.push(p);
    }
  }
  return urls;
}

async function uploadBase64ToR2(
  env: AppEnv["Bindings"],
  dataUrl: string,
  folder: string,
  baseName: string
): Promise<string> {
  if (!env.R2_BUCKET) throw new Error("R2_BUCKET is not configured.");
  const match = dataUrl.match(/^data:([a-zA-Z0-9/+.-]+);base64,(.+)$/);
  if (!match) throw new Error("Invalid file data.");
  const mime = match[1];
  const ext = mime.includes("pdf")
    ? "pdf"
    : mime.includes("png")
      ? "png"
      : mime.includes("webp")
        ? "webp"
        : "jpg";
  const binStr = atob(match[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

  const safeName = baseName.replace(/[^a-zA-Z0-9_-]/g, "-");
  const key = `${folder}/${safeName}-${Date.now()}.${ext}`;
  await env.R2_BUCKET.put(key, bytes, { httpMetadata: { contentType: mime } });
  return `/api/warehouse/file/${encodeURIComponent(key)}`;
}

function normalizeChannels(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const validSet = new Set(VALID_CHANNELS.map((c) => c.toLowerCase()));
  const out: string[] = [];
  for (const c of raw) {
    const str = String(c || "").trim();
    const matched = VALID_CHANNELS.find((v) => v.toLowerCase() === str.toLowerCase());
    if (matched && validSet.has(matched.toLowerCase()) && !out.includes(matched)) {
      out.push(matched);
    }
  }
  return out;
}

// Serve R2 uploaded warehouse files
warehouseRoutes.get("/file/:key", async (c) => {
  if (!c.env.R2_BUCKET) return c.json({ error: "Storage bucket not configured." }, 500);
  const key = decodeURIComponent(c.req.param("key") || "");
  if (!key) return c.json({ error: "Missing file key." }, 400);
  const obj = await c.env.R2_BUCKET.get(key);
  if (!obj) return c.json({ error: "File not found." }, 404);
  const headers = new Headers();
  headers.set("Content-Type", obj.httpMetadata?.contentType || "application/octet-stream");
  headers.set("Cache-Control", "public, max-age=31536000");
  return new Response(obj.body, { headers });
});

// ==================== WAREHOUSE LOCATIONS ====================
warehouseRoutes.get("/locations", async (c) => {
  const locations = await getWarehouseLocations(c.env);
  return c.json({ locations });
});

warehouseRoutes.post("/locations", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    address?: string;
    channels?: string[];
  };
  const name = String(body.name || "").trim();
  if (!name) return c.json({ error: "Warehouse name is required." }, 400);

  const channels = normalizeChannels(body.channels);
  const existing = await getWarehouseLocations(c.env);
  for (const loc of existing) {
    if (loc.is_active === false) continue;
    const conflict = channels.find((ch) =>
      (loc.channels || []).some((ec) => String(ec).toLowerCase() === ch.toLowerCase())
    );
    if (conflict) {
      return c.json(
        { error: `Channel "${conflict}" is already assigned to ${loc.name}.` },
        400
      );
    }
  }

  const now = Date.now();
  const record: WarehouseLocationRow = {
    id: `WH-${now}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    name,
    address: String(body.address || "").trim(),
    channels,
    is_active: true,
    created_at: now,
    updated_at: now,
  };

  await supabaseQuery(c.env, "warehouse_locations", { method: "POST", body: record });
  await invalidateTableCache(c.env, WAREHOUSE_LOCATIONS_KV_KEY);
  return c.json({ ok: true, location: record });
});

warehouseRoutes.patch("/locations/:id", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    address?: string;
    channels?: string[];
    is_active?: boolean;
  };

  const existing = await getWarehouseLocations(c.env);
  const target = existing.find((l) => l.id === id);
  if (!target) return c.json({ error: "Warehouse location not found." }, 404);

  const channels =
    body.channels !== undefined ? normalizeChannels(body.channels) : target.channels || [];
  const nextActive = body.is_active !== undefined ? Boolean(body.is_active) : target.is_active;

  if (nextActive) {
    for (const loc of existing) {
      if (loc.id === id || loc.is_active === false) continue;
      const conflict = channels.find((ch) =>
        (loc.channels || []).some((ec) => String(ec).toLowerCase() === ch.toLowerCase())
      );
      if (conflict) {
        return c.json(
          { error: `Channel "${conflict}" is already assigned to ${loc.name}.` },
          400
        );
      }
    }
  }

  const now = Date.now();
  const patch = {
    name: body.name !== undefined ? String(body.name).trim() || target.name : target.name,
    address: body.address !== undefined ? String(body.address).trim() : target.address,
    channels,
    is_active: nextActive,
    updated_at: now,
  };

  const updated = await supabaseQuery<WarehouseLocationRow>(c.env, "warehouse_locations", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });
  await invalidateTableCache(c.env, WAREHOUSE_LOCATIONS_KV_KEY);
  return c.json({ ok: true, location: updated });
});

// ==================== INVENTORY ====================
warehouseRoutes.get("/inventory", async (c) => {
  const dateParam = (c.req.query("date") || "").trim();
  const warehouseId = (c.req.query("warehouse_id") || "ALL").trim();
  const todayStr = getSgTodayStr();
  const targetDate = dateParam || todayStr;
  const isToday = targetDate === todayStr;

  const products = await cachedTableMirror<CatalogProductLite[]>(c.env, "catalog_products", async () => {
    return (
      (await supabaseQuery<CatalogProductLite[]>(c.env, "catalog_products", {
        order: "brand.asc,product_name.asc",
        limit: 5000,
      })) || []
    );
  });

  const activeProducts = products.filter(
    (p) => String(p.status || "").trim().toLowerCase() === "active"
  );

  // Sum or filter per SKU
  const aggMap = new Map<
    string,
    {
      start_qty_ea: number;
      available_qty_ea: number;
      on_hold_qty_ea: number;
      quarantine_qty_ea: number;
      last_updated_at: number;
    }
  >();
  let latestUpdate = 0;

  if (isToday) {
    const snapshots = await cachedTableMirror<StockSnapshotRow[]>(
      c.env,
      WAREHOUSE_SNAPSHOT_KV_KEY,
      async () =>
        (await supabaseQuery<StockSnapshotRow[]>(c.env, "warehouse_stock_snapshot", {
          limit: 10000,
        })) || []
    );
    for (const s of snapshots) {
      if (warehouseId !== "ALL" && (s.warehouse_id || "WH-MAIN") !== warehouseId) continue;
      const cur = aggMap.get(s.sku) || {
        start_qty_ea: 0,
        available_qty_ea: 0,
        on_hold_qty_ea: 0,
        quarantine_qty_ea: 0,
        last_updated_at: 0,
      };
      cur.start_qty_ea += Number(s.start_qty_ea) || 0;
      cur.available_qty_ea += Number(s.available_qty_ea) || 0;
      cur.on_hold_qty_ea += Number(s.on_hold_qty_ea) || 0;
      cur.quarantine_qty_ea += Number(s.quarantine_qty_ea) || 0;
      const ts = Number(s.last_updated_at) || 0;
      if (ts > cur.last_updated_at) cur.last_updated_at = ts;
      if (ts > latestUpdate) latestUpdate = ts;
      aggMap.set(s.sku, cur);
    }
  } else {
    const endMs = new Date(`${targetDate}T23:59:59.999+08:00`).getTime();
    const filters: Record<string, string> = {};
    if (Number.isFinite(endMs)) filters.transacted_at = `lte.${endMs}`;
    if (warehouseId !== "ALL") filters.warehouse_id = warehouseId;

    const ledgerRows =
      (await supabaseQuery<LedgerRow[]>(c.env, "warehouse_stock_ledger", {
        filters: Object.keys(filters).length > 0 ? filters : undefined,
        order: "transacted_at.asc",
        limit: 20000,
      })) || [];

    // Track per (warehouse_id, sku) first so START_QTY delta works accurately per warehouse
    const whSkuMap = new Map<
      string,
      {
        sku: string;
        start_qty_ea: number;
        available_qty_ea: number;
        on_hold_qty_ea: number;
        quarantine_qty_ea: number;
        last_updated_at: number;
      }
    >();

    for (const row of ledgerRows) {
      const key = `${row.warehouse_id || "WH-MAIN"}::${row.sku}`;
      const cur = whSkuMap.get(key) || {
        sku: row.sku,
        start_qty_ea: 0,
        available_qty_ea: 0,
        on_hold_qty_ea: 0,
        quarantine_qty_ea: 0,
        last_updated_at: 0,
      };
      const qty = Number(row.qty_ea) || 0;
      if (row.doc_type === "START_QTY") {
        const delta = qty - cur.start_qty_ea;
        cur.start_qty_ea = qty;
        cur.available_qty_ea += delta;
      } else {
        const signed = row.direction === "IN" ? qty : -qty;
        if (row.bucket === "AVAILABLE") cur.available_qty_ea += signed;
        else if (row.bucket === "ON_HOLD") cur.on_hold_qty_ea += signed;
        else if (row.bucket === "QUARANTINE") cur.quarantine_qty_ea += signed;
      }
      const ts = Number(row.transacted_at) || 0;
      if (ts > cur.last_updated_at) cur.last_updated_at = ts;
      if (ts > latestUpdate) latestUpdate = ts;
      whSkuMap.set(key, cur);
    }

    for (const entry of whSkuMap.values()) {
      const cur = aggMap.get(entry.sku) || {
        start_qty_ea: 0,
        available_qty_ea: 0,
        on_hold_qty_ea: 0,
        quarantine_qty_ea: 0,
        last_updated_at: 0,
      };
      cur.start_qty_ea += entry.start_qty_ea;
      cur.available_qty_ea += entry.available_qty_ea;
      cur.on_hold_qty_ea += entry.on_hold_qty_ea;
      cur.quarantine_qty_ea += entry.quarantine_qty_ea;
      if (entry.last_updated_at > cur.last_updated_at) cur.last_updated_at = entry.last_updated_at;
      aggMap.set(entry.sku, cur);
    }
  }

  // Fetch active expiry batches for inventory remarks & filtering
  const activeBatches = await getActiveStockBatches(c.env, warehouseId);
  const batchesBySku = new Map<string, Map<string, number>>();
  for (const b of activeBatches) {
    const exp = normalizeExpiryMonth(b.expiry_month);
    if (!exp) continue;
    const skuMap = batchesBySku.get(b.sku) || new Map<string, number>();
    skuMap.set(exp, (skuMap.get(exp) || 0) + (Number(b.qty_remaining_ea) || 0));
    batchesBySku.set(b.sku, skuMap);
  }

  const items = activeProducts.map((p) => {
    const snap = aggMap.get(p.sku);
    const packQty = parsePackQty(p.pack_size, p.uom);
    const expMap = batchesBySku.get(p.sku);
    const expiryBatches = expMap
      ? Array.from(expMap.entries())
          .filter(([, q]) => q > 0)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([expiry_month, qty_remaining_ea]) => ({ expiry_month, qty_remaining_ea }))
      : [];
    return {
      id: p.id,
      sku: p.sku,
      product_name: p.product_name,
      brand: p.brand || "Unbranded",
      category: p.category || "",
      uom: p.uom || "EA",
      pack_size: p.pack_size || "",
      pack_qty: packQty,
      single_barcode: p.single_barcode || "",
      carton_barcode: p.carton_barcode || "",
      image_url: p.image_url || "",
      start_qty_ea: snap ? snap.start_qty_ea : 0,
      available_qty_ea: snap ? snap.available_qty_ea : 0,
      on_hold_qty_ea: snap ? snap.on_hold_qty_ea : 0,
      quarantine_qty_ea: snap ? snap.quarantine_qty_ea : 0,
      earliest_expiry: expiryBatches[0]?.expiry_month || "",
      expiry_batches: expiryBatches,
      last_updated_at: snap ? snap.last_updated_at : 0,
    };
  });

  return c.json({
    date: targetDate,
    warehouse_id: warehouseId,
    is_today: isToday,
    last_updated_at: latestUpdate,
    items,
  });
});

// ==================== FIFO / EXPIRY BATCHES ====================
warehouseRoutes.get("/fifo", async (c) => {
  const warehouseId = (c.req.query("warehouse_id") || "ALL").trim();
  const windowParam = (c.req.query("window") || "ALL").trim().toUpperCase();
  const search = (c.req.query("search") || "").trim().toLowerCase();

  const [batches, products, locations] = await Promise.all([
    getActiveStockBatches(c.env, warehouseId),
    cachedTableMirror<CatalogProductLite[]>(c.env, "catalog_products", async () => {
      return (
        (await supabaseQuery<CatalogProductLite[]>(c.env, "catalog_products", {
          order: "brand.asc,product_name.asc",
          limit: 5000,
        })) || []
      );
    }),
    getWarehouseLocations(c.env),
  ]);

  const prodMap = new Map<string, CatalogProductLite>();
  for (const p of products) {
    if (p.sku) prodMap.set(p.sku, p);
  }
  const locMap = new Map<string, string>();
  for (const l of locations) {
    locMap.set(l.id, l.name);
  }

  const now = Date.now();
  const windowMaxDays =
    windowParam === "1M"
      ? 31
      : windowParam === "3M"
        ? 92
        : windowParam === "6M"
          ? 184
          : windowParam === "12M"
            ? 366
            : null;

  const records = batches
    .map((b) => {
      const prod = prodMap.get(b.sku);
      const exp = normalizeExpiryMonth(b.expiry_month);
      let daysLeft: number | null = null;
      if (exp) {
        const [yr, mo] = exp.split("-").map(Number);
        const endOfMonthMs = Date.UTC(yr, mo, 1, -8, 0, 0) - 1;
        daysLeft = Math.ceil((endOfMonthMs - now) / 86_400_000);
      }
      const packQty = prod ? parsePackQty(prod.pack_size, prod.uom) : 1;
      return {
        ...b,
        expiry_month: exp,
        warehouse_name: locMap.get(b.warehouse_id) || b.warehouse_name || b.warehouse_id,
        product_name: prod?.product_name || b.product_name || b.sku,
        brand: prod?.brand || "Unbranded",
        uom: prod?.uom || "EA",
        pack_size: prod?.pack_size || "",
        pack_qty: packQty,
        days_left: daysLeft,
      };
    })
    .filter((r) => {
      if (windowMaxDays !== null) {
        if (r.days_left === null || r.days_left > windowMaxDays) return false;
      }
      if (search) {
        const hay = `${r.sku} ${r.product_name} ${r.brand} ${r.source_doc_no} ${r.warehouse_name} ${r.expiry_month}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

  return c.json({ records });
});

// ==================== MANAGE STOCK ====================
warehouseRoutes.post("/start-qty", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    warehouse_id?: string;
    items?: Array<{
      sku: string;
      product_id?: string;
      product_name?: string;
      qty_ea: number;
      expiry_month?: string;
      expiry_batches?: ExpiryBatchInput[];
    }>;
    photos?: string[];
    remark?: string;
  };
  const items = Array.isArray(body.items) ? body.items.filter((it) => it.sku) : [];
  if (items.length === 0) return c.json({ error: "No items provided." }, 400);

  const whId = String(body.warehouse_id || "WH-MAIN").trim() || "WH-MAIN";
  const locs = await getWarehouseLocations(c.env);
  const whName = locs.find((l) => l.id === whId)?.name || whId;
  const actor = await getActorName(c);
  const now = Date.now();

  // Start Quantity is one-time only per SKU + Warehouse
  for (const it of items) {
    const existingLedger = await supabaseQuery<Array<{ id: string }>>(c.env, "warehouse_stock_ledger", {
      select: "id",
      filters: { warehouse_id: whId, sku: it.sku },
      limit: 1,
    });
    if (existingLedger && existingLedger.length > 0) {
      return c.json(
        {
          error: `Start Quantity already recorded or stock already exists for ${it.sku} in ${whName}. Use Adjustment instead.`,
        },
        400
      );
    }
  }

  const docNo = await generateRunningNo(c.env, "warehouse_transactions", "doc_no", "OPEN");
  let photoUrls: string[];
  try {
    photoUrls = await uploadTxPhotos(c.env, body.photos, docNo);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Invalid photos." }, 400);
  }

  const txId = `WHX-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
  const totalQtyEa = items.reduce((s, it) => s + Math.max(0, Number(it.qty_ea) || 0), 0);

  await supabaseQuery(c.env, "warehouse_transactions", {
    method: "POST",
    body: {
      id: txId,
      doc_no: docNo,
      tx_type: "START_QTY",
      warehouse_id: whId,
      warehouse_name: whName,
      to_warehouse_id: "",
      to_warehouse_name: "",
      so_id: "",
      grtn_number: "",
      reason: "",
      remark: body.remark || "Start Quantity set",
      items,
      photos: photoUrls,
      million_ref: "",
      is_sealed: false,
      total_qty_ea: totalQtyEa,
      tx_date: now,
      created_by: actor,
      created_at: now,
      updated_at: now,
    },
  });

  const results = [];
  for (const it of items) {
    const res = await recordStockMovement(c.env, {
      warehouse_id: whId,
      warehouse_name: whName,
      tx_id: txId,
      sku: it.sku,
      product_id: it.product_id,
      product_name: it.product_name,
      bucket: "AVAILABLE",
      direction: "IN",
      doc_type: "START_QTY",
      doc_no: docNo,
      qty_ea: Math.max(0, Number(it.qty_ea) || 0),
      transacted_at: now,
      created_by: actor,
      remark: body.remark || "Start Quantity set",
      expiry_month: it.expiry_month,
      expiry_batches: it.expiry_batches,
    });
    results.push(res.snapshot);
  }

  return c.json({ ok: true, tx_id: txId, doc_no: docNo, updated: results.length, snapshots: results });
});

warehouseRoutes.post("/stock-movement", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    warehouse_id?: string;
    from_warehouse_id?: string;
    to_warehouse_id?: string;
    movement_type: "IN" | "OUT" | "ADJUST_UP" | "ADJUST_DOWN" | "TRANSFER";
    source?: "GRTN" | "SO" | "WAREHOUSE" | "QUARANTINE" | "ADJUSTMENT" | "TRANSFER" | "NON_SALES";
    so_id?: string;
    grtn_number?: string;
    reason?: string;
    remark?: string;
    photos?: string[];
    nso_details?: {
      purpose?: string;
      recipient_name?: string;
      recipient_phone?: string;
      delivery_address?: string;
      postal_code?: string;
      delivery_instruction?: string;
      is_chargeable?: boolean;
      bill_to?: string;
      sov_number?: string;
    };
    items: Array<{
      sku: string;
      product_id?: string;
      product_name?: string;
      qty_ea: number;
      unit_price_ea?: number;
      expiry_month?: string;
      expiry_batches?: ExpiryBatchInput[];
    }>;
  };

  const items = Array.isArray(body.items)
    ? body.items.filter((it) => it.sku && (Number(it.qty_ea) || 0) > 0)
    : [];
  if (items.length === 0) {
    return c.json({ error: "Select at least one item with qty > 0 EA." }, 400);
  }

  const actorInfo = await getActorInfo(c);
  const actor = actorInfo.name;
  const roleLower = actorInfo.role.trim().toLowerCase();

  if (
    (body.movement_type === "ADJUST_UP" || body.movement_type === "ADJUST_DOWN") &&
    roleLower !== "manager" &&
    roleLower !== "director" &&
    roleLower !== "administrator"
  ) {
    return c.json({ error: "Only Manager, Director, or Administrator can perform Adjustments." }, 403);
  }

  const now = Date.now();
  const whId = String(body.warehouse_id || "WH-MAIN").trim() || "WH-MAIN";
  const locs = await getWarehouseLocations(c.env);
  const whName = locs.find((l) => l.id === whId)?.name || whId;

  const isNonSalesOut = body.movement_type === "OUT" && body.source === "NON_SALES";
  const minPhotos = isNonSalesOut ? 2 : 1;
  const maxPhotos = isNonSalesOut ? 4 : 8;

  let photoUrls: string[];
  try {
    photoUrls = await uploadTxPhotos(c.env, body.photos, `SMV-${now}`, minPhotos, maxPhotos);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Invalid photos." }, 400);
  }

  if (body.movement_type === "TRANSFER") {
    const fromId = String(body.from_warehouse_id || "").trim();
    const toId = String(body.to_warehouse_id || "").trim();
    if (!fromId || !toId) return c.json({ error: "Both From and To warehouses are required." }, 400);
    if (fromId === toId) return c.json({ error: "From and To warehouses must be different." }, 400);

    const check = await validateStockAvailability(c.env, {
      warehouse_id: fromId,
      bucket: "AVAILABLE",
      requiredBySku: sumQtyEaBySku(items),
      actionLabel: "Stock Transfer",
    });
    if (!check.ok) return c.json({ error: check.error, insufficient_items: check.insufficient }, 400);

    const fromName = locs.find((l) => l.id === fromId)?.name || fromId;
    const toName = locs.find((l) => l.id === toId)?.name || toId;
    const trfNo = await generateRunningNo(c.env, "warehouse_stock_ledger", "doc_no", "TRF");
    const txId = `WHX-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const totalQtyEa = items.reduce((s, it) => s + (Number(it.qty_ea) || 0), 0);

    await supabaseQuery(c.env, "warehouse_transactions", {
      method: "POST",
      body: {
        id: txId,
        doc_no: trfNo,
        tx_type: "TRANSFER",
        warehouse_id: fromId,
        warehouse_name: fromName,
        to_warehouse_id: toId,
        to_warehouse_name: toName,
        so_id: "",
        grtn_number: "",
        reason: "",
        remark: body.remark || "",
        items,
        photos: photoUrls,
        million_ref: "",
        is_sealed: false,
        total_qty_ea: totalQtyEa,
        tx_date: now,
        created_by: actor,
        created_at: now,
        updated_at: now,
      },
    });

    for (const it of items) {
      const qty = Number(it.qty_ea) || 0;
      const outRes = await recordStockMovement(c.env, {
        warehouse_id: fromId,
        warehouse_name: fromName,
        tx_id: txId,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: "OUT",
        doc_type: "TRANSFER_OUT",
        doc_no: trfNo,
        qty_ea: qty,
        transacted_at: now,
        created_by: actor,
        remark: body.remark || `Transfer to ${toName}`,
      });
      // Carry deducted FEFO batch expiry dates over to the destination warehouse
      await recordStockMovement(c.env, {
        warehouse_id: toId,
        warehouse_name: toName,
        tx_id: txId,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: "IN",
        doc_type: "TRANSFER_IN",
        doc_no: trfNo,
        qty_ea: qty,
        transacted_at: now + 1,
        created_by: actor,
        remark: body.remark || `Transfer from ${fromName}`,
        expiry_batches: outRes.deducted_batches,
      });
    }
    return c.json({ ok: true, type: "TRANSFER", tx_id: txId, doc_no: trfNo });
  }

  // Stock Out — Marketing / Sample / Internal Use (Auto Non-Sales Order with Delivered status)
  if (isNonSalesOut) {
    const nso = body.nso_details || {};
    const recipientName = String(nso.recipient_name || "").trim();
    if (!recipientName) {
      return c.json({ error: "Recipient name is required for Non-Sales Stock Out." }, 400);
    }
    const purpose = String(nso.purpose || body.reason || "Marketing").trim() || "Marketing";
    const deliveryAddress =
      String(nso.delivery_address || "").trim() || "Warehouse Pickup";
    const recipientPhone = String(nso.recipient_phone || "").trim();
    const postalCode = String(nso.postal_code || "").trim();
    const deliveryInstruction = String(nso.delivery_instruction || "").trim();
    const isChargeable = nso.is_chargeable === true;
    const billTo = isChargeable ? String(nso.bill_to || recipientName).trim() : "";
    const sovNumber = String(nso.sov_number || "").trim();

    const check = await validateStockAvailability(c.env, {
      warehouse_id: whId,
      bucket: "AVAILABLE",
      requiredBySku: sumQtyEaBySku(items),
      actionLabel: `Non-Sales Stock Out (${purpose})`,
    });
    if (!check.ok) {
      return c.json({ error: check.error, insufficient_items: check.insufficient }, 400);
    }

    const nsoPrefix = getSgDatePrefix("NSO", now);
    const existingNso =
      (await supabaseQuery<Array<{ doc_number: string }>>(c.env, "orders_delivery", {
        select: "doc_number",
        rawParams: [`doc_number=like.${nsoPrefix}*`],
        limit: 500,
      })) || [];
    let maxSeq = 0;
    for (const r of existingNso) {
      const tail = String(r.doc_number || "").slice(nsoPrefix.length);
      const m = tail.match(/^(\d+)$/);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
      }
    }
    const nsoNo = `${nsoPrefix}${String(maxSeq + 1).padStart(3, "0")}`;
    const gdnNo = `GDN-${nsoNo}`;
    const txId = `WHX-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const totalQtyEa = items.reduce((s, it) => s + (Number(it.qty_ea) || 0), 0);

    const nsoItems = items.map((it) => ({
      sku: String(it.sku || "").trim().toUpperCase(),
      product_name: String(it.product_name || it.sku || "").trim(),
      qty: Number(it.qty_ea) || 0,
      delivered_qty: Number(it.qty_ea) || 0,
      returned_qty: 0,
      uom: "EA",
      unit_price: Number(it.unit_price_ea) || 0,
      total_price: Math.round((Number(it.qty_ea) || 0) * (Number(it.unit_price_ea) || 0) * 100) / 100,
      tax_type: "SR9" as const,
    }));

    const podDetails = {
      picker_name: actor,
      picked_at: now,
      picking_proof_url: photoUrls[0] || "",
      driver_name: actor,
      completed_at: now,
      delivery_proof_url: photoUrls[1] || photoUrls[0] || "",
      proof_photos: photoUrls,
      warehouse_id: whId,
      warehouse_name: whName,
    };

    const orderLogs = [
      {
        action: "Non-Sales Order Created (Warehouse App)",
        actionBy: actor,
        remark: `Purpose: ${purpose} · ${deliveryAddress}`,
        timestamp: now,
      },
      {
        action: `Delivered (${gdnNo})`,
        actionBy: actor,
        remark: body.remark || `Auto-delivered via Warehouse Pickup (${photoUrls.length} photos)`,
        photoUrl: photoUrls[0] || "",
        timestamp: now,
      },
    ];

    await supabaseQuery(c.env, "orders_delivery", {
      method: "POST",
      body: {
        doc_number: nsoNo,
        channel: "Non-Sales",
        source: "warehouse-app",
        status: "Complete",
        po_number: purpose,
        create_date: now,
        delivery_date: now,
        buyer_details: {
          buyer_name: recipientName,
          recipient_name: recipientName,
          contact_phone: recipientPhone,
          delivery_address: deliveryAddress,
          postal_code: postalCode,
          chargeable: isChargeable ? "C" : "NC",
          bill_to: billTo,
        },
        order_items: {
          po_items: nsoItems,
          do_items: nsoItems,
          gdn_items: nsoItems,
        },
        ref_document: {
          do_number: nsoNo,
          do_date: now,
          gdn_number: gdnNo,
          gdn_date: now,
          sov_number: sovNumber,
        },
        final_invoice: {},
        channel_meta: {
          purpose,
          sov_number: sovNumber,
          fulfillment_type: "Normal",
          appointment_at: null,
          delivery_instruction: deliveryInstruction,
          remark: String(body.remark || "").trim(),
          is_chargeable: isChargeable,
          charge_split_mode: "single",
          bill_particulars: [],
          do_snapshot_url: "",
        },
        created_by: actor,
        logs: orderLogs,
        created_at: now,
        updated_at: now,
      },
    });

    const markGroup = await assignNextMarkGroup(c.env, "Deliver");
    await supabaseQuery(c.env, "orders_fulfillment", {
      method: "POST",
      body: {
        id: `MF-DEL-${nsoNo}`,
        type: "Deliver",
        delivery_order_id: nsoNo,
        return_order_id: null,
        consignment_order_id: null,
        receiver_name: recipientName,
        delivery_address: deliveryAddress,
        postal_code: postalCode,
        lat_lng: "",
        mark_group: markGroup,
        fulfillment_status: "Delivered",
        fulfillment_type: "Normal",
        deliver_method: "Warehouse Pickup",
        appointment_at: null,
        last_hand: actor,
        pod_details: podDetails,
        logs: orderLogs,
        created_at: now,
        updated_at: now,
      },
    });

    await supabaseQuery(c.env, "warehouse_transactions", {
      method: "POST",
      body: {
        id: txId,
        doc_no: nsoNo,
        tx_type: "OUT_NON_SALES",
        warehouse_id: whId,
        warehouse_name: whName,
        to_warehouse_id: "",
        to_warehouse_name: "",
        so_id: "",
        grtn_number: "",
        reason: purpose,
        remark: String(body.remark || `${purpose} — ${recipientName} (${deliveryAddress})`),
        items,
        photos: photoUrls,
        million_ref: "",
        is_sealed: false,
        nso_doc_no: nsoNo,
        total_qty_ea: totalQtyEa,
        tx_date: now,
        created_by: actor,
        created_at: now,
        updated_at: now,
      },
    });

    for (const it of items) {
      await recordStockMovement(c.env, {
        warehouse_id: whId,
        warehouse_name: whName,
        tx_id: txId,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: "OUT",
        doc_type: "NON_SALES",
        doc_id: nsoNo,
        doc_no: gdnNo,
        qty_ea: Number(it.qty_ea),
        transacted_at: now,
        created_by: actor,
        remark: body.remark || `Non-Sales (${purpose}) — ${recipientName}`,
      });
    }

    await invalidateTableCache(
      c.env,
      "orders_fulfillment_hydrated",
      "orders_delivery_300"
    );
    await invalidateKvKeys(c.env, ["orders_pending_counts_v1"]);

    return c.json({
      ok: true,
      type: "NON_SALES",
      tx_id: txId,
      doc_no: nsoNo,
      gdn_no: gdnNo,
      nso_doc_no: nsoNo,
    });
  }

  if (body.movement_type === "IN" && body.source === "GRTN") {
    const grtnNo = String(body.grtn_number || "").trim() || "GRTN-IN";
    const b2bWh = await resolveWarehouseForChannel(c.env, "B2B");
    const targetWhId = body.warehouse_id ? whId : b2bWh.warehouse_id;
    const targetWhName = body.warehouse_id ? whName : b2bWh.warehouse_name;

    const check = await validateStockAvailability(c.env, {
      warehouse_id: targetWhId,
      bucket: "QUARANTINE",
      requiredBySku: sumQtyEaBySku(items),
      actionLabel: "GRTN Stock In",
    });
    if (!check.ok) return c.json({ error: check.error, insufficient_items: check.insufficient }, 400);

    const txId = `WHX-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const totalQtyEa = items.reduce((s, it) => s + (Number(it.qty_ea) || 0), 0);

    await supabaseQuery(c.env, "warehouse_transactions", {
      method: "POST",
      body: {
        id: txId,
        doc_no: grtnNo,
        tx_type: "IN_GRTN",
        warehouse_id: targetWhId,
        warehouse_name: targetWhName,
        to_warehouse_id: "",
        to_warehouse_name: "",
        so_id: "",
        grtn_number: grtnNo,
        reason: "",
        remark: body.remark || "",
        items,
        photos: photoUrls,
        million_ref: "",
        is_sealed: false,
        total_qty_ea: totalQtyEa,
        tx_date: now,
        created_by: actor,
        created_at: now,
        updated_at: now,
      },
    });

    for (const it of items) {
      await moveBetweenBuckets(c.env, {
        warehouse_id: targetWhId,
        warehouse_name: targetWhName,
        tx_id: txId,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        fromBucket: "QUARANTINE",
        toBucket: "AVAILABLE",
        doc_type: "GRTN_IN",
        doc_no: grtnNo,
        qty_ea: Number(it.qty_ea),
        transacted_at: now,
        created_by: actor,
        remark: body.remark || `Stock In from GRTN ${grtnNo}`,
        expiry_month: it.expiry_month,
        expiry_batches: it.expiry_batches,
      });
    }
    return c.json({ ok: true, type: "GRTN_IN", tx_id: txId, doc_no: grtnNo });
  }

  if (body.movement_type === "IN" && body.source === "SO") {
    if (!body.so_id) return c.json({ error: "Supplier Order (so_id) is required." }, 400);
    const so = await supabaseQuery<SupplierOrderRow>(c.env, "warehouse_supplier_orders", {
      filters: { id: body.so_id },
      single: true,
      limit: 1,
    });
    if (!so) return c.json({ error: "Supplier Order not found." }, 404);

    const targetWhId = body.warehouse_id ? whId : so.warehouse_id || "WH-MAIN";
    const targetWhName = locs.find((l) => l.id === targetWhId)?.name || targetWhId;

    const existingGrns =
      (await supabaseQuery<Array<{ id: string; grn_seq: number }>>(c.env, "warehouse_grn", {
        filters: { so_id: so.id },
        order: "grn_seq.desc",
      })) || [];
    const nextSeq = (existingGrns[0]?.grn_seq || 0) + 1;
    const grnNumber = `${so.so_number}-GRN${nextSeq}`;
    const txId = `WHX-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

    const soItems = Array.isArray(so.items) ? [...so.items] : [];
    const grnItems: Array<{
      sku: string;
      product_name: string;
      ordered_qty_ea: number;
      received_qty_ea: number;
      extra_qty_ea: number;
      unit_price_ea: number;
    }> = [];

    let hasExtra = false;
    for (const it of items) {
      const qty = Number(it.qty_ea) || 0;
      const idx = soItems.findIndex((s) => s.sku === it.sku);
      const ordered = idx >= 0 ? Number(soItems[idx].ordered_qty_ea) || 0 : 0;
      const prevReceived = idx >= 0 ? Number(soItems[idx].received_qty_ea) || 0 : 0;
      const newReceived = prevReceived + qty;
      const extra = newReceived > ordered ? newReceived - ordered : 0;
      if (extra > 0) hasExtra = true;

      const unitPrice = idx >= 0 ? Number(soItems[idx].unit_price_ea) || 0 : Number(it.unit_price_ea) || 0;
      if (idx >= 0) {
        soItems[idx] = { ...soItems[idx], received_qty_ea: newReceived };
      }

      grnItems.push({
        sku: it.sku,
        product_name: it.product_name || soItems[idx]?.product_name || it.sku,
        ordered_qty_ea: ordered,
        received_qty_ea: qty,
        extra_qty_ea: extra,
        unit_price_ea: unitPrice,
      });

      await recordStockMovement(c.env, {
        warehouse_id: targetWhId,
        warehouse_name: targetWhName,
        tx_id: txId,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name || soItems[idx]?.product_name || it.sku,
        bucket: "AVAILABLE",
        direction: "IN",
        doc_type: "SO_GRN",
        doc_id: so.id,
        doc_no: grnNumber,
        qty_ea: qty,
        unit_price_ea: unitPrice,
        transacted_at: now,
        created_by: actor,
        remark: body.remark || `GRN${nextSeq} for ${so.so_number}`,
        expiry_month: it.expiry_month,
        expiry_batches: it.expiry_batches,
      });
    }

    const productSoItems = soItems.filter((s) => s.line_type !== "fee");
    const allReceived =
      productSoItems.length > 0 &&
      productSoItems.every((s) => (Number(s.received_qty_ea) || 0) >= (Number(s.ordered_qty_ea) || 0));
    const anyExtra =
      hasExtra ||
      productSoItems.some((s) => (Number(s.received_qty_ea) || 0) > (Number(s.ordered_qty_ea) || 0));
    const isPartial = !allReceived;
    const nextStatus = anyExtra
      ? "Received with Extra"
      : allReceived
        ? "Received"
        : "Partial";

    const grnRecord = {
      id: `GRN-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
      grn_number: grnNumber,
      warehouse_id: targetWhId,
      so_id: so.id,
      so_number: so.so_number,
      grn_seq: nextSeq,
      is_partial: isPartial,
      has_extra: anyExtra,
      items: grnItems,
      received_at: now,
      received_by: actor,
      remark: body.remark || "",
    };

    await supabaseQuery(c.env, "warehouse_grn", { method: "POST", body: grnRecord });
    await supabaseQuery(c.env, "warehouse_transactions", {
      method: "POST",
      body: {
        id: txId,
        doc_no: grnNumber,
        tx_type: "IN_SO",
        warehouse_id: targetWhId,
        warehouse_name: targetWhName,
        to_warehouse_id: "",
        to_warehouse_name: "",
        so_id: so.id,
        grtn_number: "",
        reason: "",
        remark: body.remark || `GRN${nextSeq} for ${so.so_number}`,
        items,
        photos: photoUrls,
        million_ref: "",
        is_sealed: false,
        total_qty_ea: items.reduce((s, it) => s + (Number(it.qty_ea) || 0), 0),
        tx_date: now,
        created_by: actor,
        created_at: now,
        updated_at: now,
      },
    });
    await supabaseQuery(c.env, "warehouse_supplier_orders", {
      method: "PATCH",
      filters: { id: so.id },
      body: { items: soItems, status: nextStatus, updated_at: now },
    });

    return c.json({ ok: true, type: "SO_GRN", tx_id: txId, grn: grnRecord, so_status: nextStatus });
  }

  if (body.movement_type === "OUT") {
    const sourceBucket = body.source === "QUARANTINE" ? "QUARANTINE" : "AVAILABLE";
    const check = await validateStockAvailability(c.env, {
      warehouse_id: whId,
      bucket: sourceBucket,
      requiredBySku: sumQtyEaBySku(items),
      actionLabel: sourceBucket === "QUARANTINE" ? "Dispose (Quarantine)" : "Dispose (Stock)",
    });
    if (!check.ok) return c.json({ error: check.error, insufficient_items: check.insufficient }, 400);

    const txType = sourceBucket === "QUARANTINE" ? "OUT_QUARANTINE" : "OUT_WAREHOUSE";
    const disposeNo = await generateRunningNo(c.env, "warehouse_dispose_records", "dispose_no", "DSP");
    const txId = `WHX-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

    await supabaseQuery(c.env, "warehouse_transactions", {
      method: "POST",
      body: {
        id: txId,
        doc_no: disposeNo,
        tx_type: txType,
        warehouse_id: whId,
        warehouse_name: whName,
        to_warehouse_id: "",
        to_warehouse_name: "",
        so_id: "",
        grtn_number: sourceBucket === "QUARANTINE" ? String(body.grtn_number || "") : "",
        reason: body.reason || "Damaged",
        remark: body.remark || "",
        items,
        photos: photoUrls,
        million_ref: "",
        is_sealed: false,
        total_qty_ea: items.reduce((s, it) => s + (Number(it.qty_ea) || 0), 0),
        tx_date: now,
        created_by: actor,
        created_at: now,
        updated_at: now,
      },
    });

    const createdDisposes = [];
    for (const it of items) {
      const rec = {
        id: `DSP-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
        dispose_no: disposeNo,
        warehouse_id: whId,
        warehouse_name: whName,
        sku: it.sku,
        product_name: it.product_name || it.sku,
        source_bucket: sourceBucket,
        source_doc_no: sourceBucket === "QUARANTINE" ? String(body.grtn_number || "") : "",
        qty_ea: Number(it.qty_ea),
        reason: body.reason || "Damaged",
        remark: body.remark || "",
        disposed_at: now,
        created_by: actor,
      };
      await supabaseQuery(c.env, "warehouse_dispose_records", { method: "POST", body: rec });
      await recordStockMovement(c.env, {
        warehouse_id: whId,
        warehouse_name: whName,
        tx_id: txId,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: sourceBucket,
        direction: "OUT",
        doc_type: "DISPOSE",
        doc_id: rec.id,
        doc_no: disposeNo,
        qty_ea: Number(it.qty_ea),
        transacted_at: now,
        created_by: actor,
        remark: body.remark || `Dispose (${sourceBucket}): ${rec.reason}`,
      });
      createdDisposes.push(rec);
    }
    return c.json({ ok: true, type: "DISPOSE", tx_id: txId, doc_no: disposeNo, records: createdDisposes });
  }

  if (body.movement_type === "ADJUST_UP" || body.movement_type === "ADJUST_DOWN") {
    const dir = body.movement_type === "ADJUST_UP" ? "IN" : "OUT";
    if (dir === "OUT") {
      const check = await validateStockAvailability(c.env, {
        warehouse_id: whId,
        bucket: "AVAILABLE",
        requiredBySku: sumQtyEaBySku(items),
        actionLabel: "Adjustment Down",
      });
      if (!check.ok) return c.json({ error: check.error, insufficient_items: check.insufficient }, 400);
    }
    const docNo = await generateRunningNo(c.env, "warehouse_stock_ledger", "doc_no", "ADJ");
    const txId = `WHX-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

    await supabaseQuery(c.env, "warehouse_transactions", {
      method: "POST",
      body: {
        id: txId,
        doc_no: docNo,
        tx_type: body.movement_type,
        warehouse_id: whId,
        warehouse_name: whName,
        to_warehouse_id: "",
        to_warehouse_name: "",
        so_id: "",
        grtn_number: "",
        reason: "",
        remark: body.remark || `Manual Adjustment (${dir})`,
        items,
        photos: photoUrls,
        million_ref: "",
        is_sealed: false,
        total_qty_ea: items.reduce((s, it) => s + (Number(it.qty_ea) || 0), 0),
        tx_date: now,
        created_by: actor,
        created_at: now,
        updated_at: now,
      },
    });

    for (const it of items) {
      await recordStockMovement(c.env, {
        warehouse_id: whId,
        warehouse_name: whName,
        tx_id: txId,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: dir,
        doc_type: body.movement_type,
        doc_no: docNo,
        qty_ea: Number(it.qty_ea),
        transacted_at: now,
        created_by: actor,
        remark: body.remark || `Manual Adjustment (${dir})`,
      });
    }
    return c.json({ ok: true, type: body.movement_type, tx_id: txId, doc_no: docNo });
  }

  return c.json({ error: "Unsupported stock movement request." }, 400);
});

// ==================== STOCK CARD & DISPOSE ====================
warehouseRoutes.get("/stock-card", async (c) => {
  const sku = (c.req.query("sku") || "").trim();
  const docType = (c.req.query("doc_type") || "").trim();
  const warehouseId = (c.req.query("warehouse_id") || "").trim();
  const fromDate = (c.req.query("from") || "").trim();
  const toDate = (c.req.query("to") || "").trim();

  const fromMs = fromDate ? new Date(`${fromDate}T00:00:00.000+08:00`).getTime() : 0;
  const toMs = toDate ? new Date(`${toDate}T23:59:59.999+08:00`).getTime() : Number.MAX_SAFE_INTEGER;

  const [catalogProducts, allLedger] = await Promise.all([
    cachedTableMirror<CatalogProductLite[]>(c.env, "catalog_products", async () => {
      return (
        (await supabaseQuery<CatalogProductLite[]>(c.env, "catalog_products", {
          order: "brand.asc,product_name.asc",
          limit: 5000,
        })) || []
      );
    }),
    supabaseQuery<LedgerRow[]>(c.env, "warehouse_stock_ledger", {
      filters: warehouseId && warehouseId !== "ALL" ? { warehouse_id: warehouseId } : undefined,
      order: "transacted_at.asc",
      limit: 20000,
    }),
  ]);

  const catalogMap = new Map<string, CatalogProductLite>();
  for (const p of catalogProducts || []) {
    if (p.sku) catalogMap.set(p.sku.trim(), p);
  }

  // Only registered products in catalog_products are included
  const registeredLedger = (allLedger || [])
    .filter((r) => catalogMap.has(String(r.sku || "").trim()))
    .map((r) => {
      const prod = catalogMap.get(String(r.sku || "").trim())!;
      return {
        ...r,
        product_name: prod.product_name || r.product_name || r.sku,
      };
    });

  // Compute Stock Summary per registered SKU across [fromMs, toMs]
  const summaryMap = new Map<
    string,
    {
      sku: string;
      product_name: string;
      start_balance_ea: number;
      in_ea: number;
      out_ea: number;
      net_ea: number;
      balance_ea: number;
    }
  >();

  // Initialize summary rows for filtered SKU(s) or all registered products with movements
  for (const r of registeredLedger) {
    if (sku && r.sku !== sku) continue;
    const ts = Number(r.transacted_at) || 0;
    if (ts > toMs) continue;

    let entry = summaryMap.get(r.sku);
    if (!entry) {
      entry = {
        sku: r.sku,
        product_name: r.product_name,
        start_balance_ea: 0,
        in_ea: 0,
        out_ea: 0,
        net_ea: 0,
        balance_ea: 0,
      };
      summaryMap.set(r.sku, entry);
    }

    const qty = Number(r.qty_ea) || 0;
    const signed = r.direction === "IN" ? qty : -qty;

    if (ts < fromMs) {
      entry.start_balance_ea += signed;
    } else {
      if (r.direction === "IN") entry.in_ea += qty;
      else entry.out_ea += qty;
    }
  }

  const summary = Array.from(summaryMap.values())
    .map((s) => ({
      ...s,
      net_ea: s.in_ea - s.out_ea,
      balance_ea: s.start_balance_ea + (s.in_ea - s.out_ea),
    }))
    .sort((a, b) => a.sku.localeCompare(b.sku));

  const records = registeredLedger
    .filter((r) => {
      if (sku && r.sku !== sku) return false;
      if (docType && r.doc_type !== docType) return false;
      const ts = Number(r.transacted_at) || 0;
      if (ts < fromMs || ts > toMs) return false;
      return true;
    })
    .reverse()
    .slice(0, 1000);

  return c.json({ records, summary });
});

warehouseRoutes.get("/dispose-records", async (c) => {
  const warehouseId = (c.req.query("warehouse_id") || "").trim();
  const filters: Record<string, string> = {};
  if (warehouseId && warehouseId !== "ALL") filters.warehouse_id = warehouseId;

  const [rows, txRows] = await Promise.all([
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "warehouse_dispose_records", {
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      order: "disposed_at.desc",
      limit: 1000,
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "warehouse_transactions", {
      select: "doc_no,million_ref,is_sealed,photos",
      rawParams: ["tx_type=in.(OUT_WAREHOUSE,OUT_QUARANTINE)"],
      order: "tx_date.desc",
      limit: 500,
    }),
  ]);

  const txByDoc = new Map<string, { million_ref: string; is_sealed: boolean; photos: string[] }>();
  for (const tx of txRows || []) {
    const docNo = String(tx.doc_no || "").trim();
    if (!docNo) continue;
    txByDoc.set(docNo, {
      million_ref: String(tx.million_ref || ""),
      is_sealed: Boolean(tx.is_sealed),
      photos: Array.isArray(tx.photos) ? (tx.photos as string[]) : [],
    });
  }

  const grouped = new Map<
    string,
    {
      id: string;
      dispose_no: string;
      warehouse_id: string;
      warehouse_name: string;
      source_bucket: string;
      source_doc_no: string;
      reason: string;
      remark: string;
      disposed_at: number;
      created_by: string;
      million_ref: string;
      is_sealed: boolean;
      photos: string[];
      total_qty_ea: number;
      items: Array<{ sku: string; product_name: string; qty_ea: number }>;
    }
  >();

  for (const r of rows || []) {
    const disposeNo = String(r.dispose_no || r.id || "").trim();
    if (!disposeNo) continue;
    const qtyEa = Number(r.qty_ea) || 0;
    const item = {
      sku: String(r.sku || ""),
      product_name: String(r.product_name || r.sku || ""),
      qty_ea: qtyEa,
    };
    const existing = grouped.get(disposeNo);
    if (existing) {
      existing.items.push(item);
      existing.total_qty_ea += qtyEa;
    } else {
      const txMeta = txByDoc.get(disposeNo);
      grouped.set(disposeNo, {
        id: disposeNo,
        dispose_no: disposeNo,
        warehouse_id: String(r.warehouse_id || ""),
        warehouse_name: String(r.warehouse_name || ""),
        source_bucket: String(r.source_bucket || "AVAILABLE"),
        source_doc_no: String(r.source_doc_no || ""),
        reason: String(r.reason || ""),
        remark: String(r.remark || ""),
        disposed_at: Number(r.disposed_at) || 0,
        created_by: String(r.created_by || ""),
        million_ref: txMeta?.million_ref || "",
        is_sealed: Boolean(txMeta?.is_sealed),
        photos: txMeta?.photos || [],
        total_qty_ea: qtyEa,
        items: [item],
      });
    }
  }

  return c.json({ records: Array.from(grouped.values()) });
});

// ==================== SUPPLIER ORDERS ====================
warehouseRoutes.get("/supplier-orders", async (c) => {
  const [orders, docs, payments, grns] = await Promise.all([
    supabaseQuery<SupplierOrderRow[]>(c.env, "warehouse_supplier_orders", {
      order: "created_at.desc",
      limit: 500,
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "warehouse_supplier_documents", {
      order: "doc_seq.asc,uploaded_at.asc",
      limit: 2000,
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "warehouse_supplier_payments", {
      order: "payment_date.desc",
      limit: 2000,
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "warehouse_grn", {
      order: "grn_seq.asc",
      limit: 2000,
    }),
  ]);

  const enriched = (orders || []).map((so) => ({
    ...so,
    documents: (docs || []).filter((d) => d.so_id === so.id),
    payments: (payments || []).filter((p) => p.so_id === so.id),
    grns: (grns || []).filter((g) => g.so_id === so.id),
  }));

  return c.json({ orders: enriched });
});

warehouseRoutes.post("/supplier-orders", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Partial<SupplierOrderRow>;
  if (!body.supplier_name) return c.json({ error: "Supplier name is required." }, 400);
  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) return c.json({ error: "At least one item is required." }, 400);

  const now = Date.now();
  const actor = await getActorName(c);
  const soNumber = await generateRunningNo(c.env, "warehouse_supplier_orders", "so_number", "SO");

  const normalizedItems: SupplierOrderItem[] = items.map((it) => ({
    line_type: it.line_type === "fee" ? "fee" : "product",
    sku: String(it.sku || (it.line_type === "fee" ? "FEE" : "")),
    product_name: String(it.product_name || ""),
    uom: String(it.uom || "EA"),
    pack_size: String(it.pack_size || ""),
    packing: Math.max(0, Number(it.packing) || 0),
    description: String(it.description || ""),
    ordered_qty_ea: Math.max(0, Number(it.ordered_qty_ea) || 0),
    received_qty_ea: 0,
    unit_price_ea: Math.max(0, Number(it.unit_price_ea) || 0),
  }));

  const totalAmount = normalizedItems.reduce(
    (sum, it) => sum + it.ordered_qty_ea * it.unit_price_ea,
    0
  );

  const record: SupplierOrderRow = {
    id: `SO-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
    so_number: soNumber,
    warehouse_id: String(body.warehouse_id || "WH-MAIN"),
    sheet_id: String(body.sheet_id || ""),
    sheet_name: String(body.sheet_name || ""),
    display_unit: body.display_unit === "CTN" ? "CTN" : "EA",
    supplier_id: String(body.supplier_id || ""),
    supplier_name: String(body.supplier_name || ""),
    status: String(body.status || "Ordered"),
    order_date: Number(body.order_date) || now,
    expected_date: body.expected_date ? Number(body.expected_date) : null,
    items: normalizedItems,
    total_amount: totalAmount,
    remark: String(body.remark || ""),
    created_by: actor,
    created_at: now,
    updated_at: now,
  };

  await supabaseQuery(c.env, "warehouse_supplier_orders", { method: "POST", body: record });
  return c.json({ ok: true, order: record });
});

warehouseRoutes.post("/supplier-orders/:id/documents", async (c) => {
  const soId = c.req.param("id");
  const so = await supabaseQuery<SupplierOrderRow>(c.env, "warehouse_supplier_orders", {
    filters: { id: soId },
    single: true,
    limit: 1,
  });
  if (!so) return c.json({ error: "Supplier Order not found." }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    doc_type: "INV" | "DN" | "CN";
    doc_number?: string;
    amount?: number;
    file_base64?: string;
    file_url?: string;
    remark?: string;
  };

  const docType = body.doc_type === "DN" ? "DN" : body.doc_type === "CN" ? "CN" : "INV";
  const existingDocs =
    (await supabaseQuery<Array<{ doc_seq: number }>>(c.env, "warehouse_supplier_documents", {
      filters: { so_id: so.id, doc_type: docType },
      order: "doc_seq.desc",
    })) || [];
  const nextSeq = (existingDocs[0]?.doc_seq || 0) + 1;
  const docLabel = `${docType} ${nextSeq}`;

  let fileUrl = String(body.file_url || "");
  if (body.file_base64 && body.file_base64.startsWith("data:")) {
    fileUrl = await uploadBase64ToR2(
      c.env,
      body.file_base64,
      "warehouse/supplier-docs",
      `${so.so_number}-${docType}${nextSeq}`
    );
  }

  const now = Date.now();
  const actor = await getActorName(c);
  const docRecord = {
    id: `SDOC-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
    so_id: so.id,
    so_number: so.so_number,
    doc_type: docType,
    doc_seq: nextSeq,
    doc_label: docLabel,
    doc_number: String(body.doc_number || ""),
    amount: Number(body.amount) || 0,
    file_url: fileUrl,
    remark: String(body.remark || ""),
    uploaded_by: actor,
    uploaded_at: now,
  };

  await supabaseQuery(c.env, "warehouse_supplier_documents", { method: "POST", body: docRecord });

  let nextStatus = so.status;
  if (docType === "INV" && (so.status === "Draft" || so.status === "Ordered")) {
    nextStatus = "Confirmed Order";
    await supabaseQuery(c.env, "warehouse_supplier_orders", {
      method: "PATCH",
      filters: { id: so.id },
      body: { status: nextStatus, updated_at: now },
    });
  }

  return c.json({ ok: true, document: docRecord, so_status: nextStatus });
});

warehouseRoutes.post("/supplier-orders/:id/payments", async (c) => {
  const soId = c.req.param("id");
  const so = await supabaseQuery<SupplierOrderRow>(c.env, "warehouse_supplier_orders", {
    filters: { id: soId },
    single: true,
    limit: 1,
  });
  if (!so) return c.json({ error: "Supplier Order not found." }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    payment_date?: number;
    amount: number;
    payment_method?: string;
    reference_no?: string;
    file_base64?: string;
    file_url?: string;
    remark?: string;
  };

  const amount = Number(body.amount) || 0;
  if (amount <= 0) return c.json({ error: "Payment amount must be > 0." }, 400);

  let fileUrl = String(body.file_url || "");
  if (body.file_base64 && body.file_base64.startsWith("data:")) {
    fileUrl = await uploadBase64ToR2(
      c.env,
      body.file_base64,
      "warehouse/supplier-payments",
      `${so.so_number}-PAY`
    );
  }

  const now = Date.now();
  const actor = await getActorName(c);
  const payment = {
    id: `SPAY-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
    so_id: so.id,
    so_number: so.so_number,
    payment_date: Number(body.payment_date) || now,
    amount,
    payment_method: String(body.payment_method || "Bank Transfer"),
    reference_no: String(body.reference_no || ""),
    file_url: fileUrl,
    remark: String(body.remark || ""),
    created_by: actor,
    created_at: now,
  };

  await supabaseQuery(c.env, "warehouse_supplier_payments", { method: "POST", body: payment });
  return c.json({ ok: true, payment });
});

warehouseRoutes.get("/sources", async (c) => {
  const [snapshots, sos, returnOrders, locations] = await Promise.all([
    supabaseQuery<StockSnapshotRow[]>(c.env, "warehouse_stock_snapshot", {
      filters: { quarantine_qty_ea: "gt.0" },
      limit: 1000,
    }),
    supabaseQuery<SupplierOrderRow[]>(c.env, "warehouse_supplier_orders", {
      order: "created_at.desc",
      limit: 200,
    }),
    supabaseQuery<
      Array<{
        doc_number: string;
        ref_document?: { grtn_number?: string };
        buyer_details?: { buyer_name?: string };
      }>
    >(c.env, "orders_return", {
      select: "doc_number,ref_document,buyer_details",
      order: "create_date.desc",
      limit: 100,
    }),
    getWarehouseLocations(c.env),
  ]);

  const grtns = (returnOrders || [])
    .filter((r) => r.ref_document?.grtn_number)
    .map((r) => ({
      grtn_number: r.ref_document!.grtn_number!,
      doc_number: r.doc_number,
      buyer_name: r.buyer_details?.buyer_name || "",
    }));

  return c.json({
    quarantine_snapshots: snapshots || [],
    supplier_orders: (sos || []).filter((s) => s.status !== "Received"),
    grtns,
    locations,
  });
});

function extractTiktokCustomerKey(raw: Record<string, unknown>, fallbackId: string): string {
  const candidate =
    raw.buyer_user_id ||
    raw.user_id ||
    raw.recipient_phone ||
    raw.buyer_email ||
    raw.recipient_name ||
    fallbackId;
  return String(candidate || fallbackId).trim().toLowerCase();
}

// ==================== TIKTOK MONTHLY OUTPUT RECORD ====================
warehouseRoutes.get("/tiktok-outputs", async (c) => {
  const month = (c.req.query("month") || "").trim();
  const filters: Record<string, string> = {};
  if (month) filters.output_month = month;

  const records =
    (await supabaseQuery<TiktokOutputRow[]>(c.env, "tiktok_orders_output", {
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      order: "output_month.desc,shop_name.asc",
      limit: 500,
    })) || [];

  const needsBackfill = records.filter(
    (r) => (!Number(r.customer_count) || !Number(r.customer_paid_amount)) && Number(r.order_count) > 0
  );
  if (needsBackfill.length > 0) {
    const months = Array.from(new Set(needsBackfill.map((r) => r.output_month).filter((m) => /^\d{4}-\d{2}$/.test(m))));
    for (const m of months) {
      const [yr, mo] = m.split("-").map(Number);
      const startMs = new Date(Date.UTC(yr, mo - 1, 1, -8, 0, 0)).getTime();
      const endMs = new Date(Date.UTC(yr, mo, 1, -8, 0, 0)).getTime() - 1;
      const monthOrders =
        (await supabaseQuery<Array<{ id: string; create_time: number | string; raw_data?: string | null }>>(
          c.env,
          "tiktok_orders",
          {
            select: "id,create_time,raw_data",
            rawParams: [`create_time=gte.${startMs}`, `create_time=lte.${endMs}`],
            limit: 5000,
          }
        )) || [];

      const byShop = new Map<string, { customers: Set<string>; paid: number }>();
      for (const row of monthOrders) {
        let raw: Record<string, unknown> = {};
        try {
          raw = row.raw_data ? (JSON.parse(row.raw_data) as Record<string, unknown>) : {};
        } catch {
          raw = {};
        }
        const status = String(raw.status || "").toUpperCase();
        if (status === "CANCELLED" || status === "CANCELED" || status === "UNPAID") continue;
        const sName = String(raw.shop_name || "").trim();
        if (!sName) continue;
        let entry = byShop.get(sName);
        if (!entry) {
          entry = { customers: new Set<string>(), paid: 0 };
          byShop.set(sName, entry);
        }
        entry.customers.add(extractTiktokCustomerKey(raw, row.id));
        entry.paid += Number(raw.total_amount) || 0;
      }

      for (const rec of needsBackfill.filter((r) => r.output_month === m)) {
        const stats = byShop.get(rec.shop_name);
        const custCount = stats?.customers.size || 0;
        const custPaid = Math.round((stats?.paid || 0) * 100) / 100;
        if (custCount > 0 || custPaid > 0) {
          rec.customer_count = custCount;
          rec.customer_paid_amount = custPaid;
          await supabaseQuery(c.env, "tiktok_orders_output", {
            method: "PATCH",
            filters: { id: rec.id },
            body: { customer_count: custCount, customer_paid_amount: custPaid },
          }).catch(() => {});
        }
      }
    }
  }

  const [shops, buyers, buyerAddresses] = await Promise.all([
    supabaseQuery<Array<{ seller_name?: string; buyer_id?: string; buyer_name?: string }>>(c.env, "tiktok_auth", {
      select: "seller_name,buyer_id,buyer_name",
      limit: 50,
    }).catch(() => []),
    supabaseQuery<
      Array<{
        id: string;
        buyer_name: string;
        company_details?: { company_name?: string } | null;
        payment_terms?: string;
        payment_terms_days?: number;
        default_billing_address_id?: string;
      }>
    >(c.env, "buyer_registries", {
      select: "id,buyer_name,company_details,payment_terms,payment_terms_days,default_billing_address_id",
      limit: 500,
    }).catch(() => []),
    supabaseQuery<Array<{ id: string; buyer_id: string; address_type?: string; address: string; postal_code?: string }>>(
      c.env,
      "buyer_addresses",
      {
        select: "id,buyer_id,address_type,address,postal_code",
        limit: 1000,
      }
    ).catch(() => []),
  ]);

  const shopByName = new Map((shops || []).map((s) => [String(s.seller_name || "").trim().toUpperCase(), s]));
  const buyerById = new Map((buyers || []).map((b) => [b.id, b]));
  const buyerByName = new Map((buyers || []).map((b) => [String(b.buyer_name || "").trim().toUpperCase(), b]));
  const addrById = new Map((buyerAddresses || []).map((a) => [a.id, a]));

  const enrichedRecords = records.map((rec) => {
    const linked = shopByName.get(String(rec.shop_name || "").trim().toUpperCase());
    if (!linked || (!linked.buyer_id && !linked.buyer_name)) return rec;
    const b =
      (linked.buyer_id ? buyerById.get(linked.buyer_id) : undefined) ||
      (linked.buyer_name ? buyerByName.get(linked.buyer_name.trim().toUpperCase()) : undefined);
    const addr = b?.default_billing_address_id
      ? addrById.get(b.default_billing_address_id)
      : undefined;
    const addrType = String(addr?.address_type || "").toLowerCase();
    const isValidBilling = addr && (addrType === "billing" || addrType === "both");
    const billingAddress = isValidBilling
      ? [addr.address, addr.postal_code ? `Singapore ${addr.postal_code}` : ""].filter(Boolean).join(", ")
      : "";
    const termPay = b
      ? String(b.payment_terms || "").trim() ||
        (Number.isFinite(Number(b.payment_terms_days)) ? `${Number(b.payment_terms_days)} Days` : "-")
      : "-";
    const companyName = String(b?.company_details?.company_name || "").trim();
    return {
      ...rec,
      buyer_name: companyName || b?.buyer_name || linked.buyer_name || "-",
      billing_address: billingAddress,
      term_pay: termPay,
    };
  });

  return c.json({ records: enrichedRecords });
});

function validateTiktokOutputMonthAllowed(month: string): string | null {
  const sgToday = getSgTodayStr();
  const [curYr, curMo, curDay] = sgToday.split("-").map(Number);
  const currentMonth = `${curYr}-${String(curMo).padStart(2, "0")}`;
  if (month >= currentMonth) {
    return "Current or future month cannot be fetched.";
  }
  const prevDate = new Date(Date.UTC(curYr, curMo - 2, 1));
  const prevMonth = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, "0")}`;
  if (month === prevMonth && curDay <= 7) {
    return "Previous month can only be fetched after the 7th of the month.";
  }
  return null;
}

async function computeTiktokOutputSummary(
  env: AppEnv["Bindings"],
  month: string,
  shopId: string,
  shopName: string
) {
  const [yr, mo] = month.split("-").map(Number);
  const startMs = new Date(Date.UTC(yr, mo - 1, 1, -8, 0, 0)).getTime();
  const endMs = new Date(Date.UTC(yr, mo, 1, -8, 0, 0)).getTime() - 1;

  const [rawOrders, mappings, catalogProducts] = await Promise.all([
    supabaseQuery<
      Array<{
        id: string;
        create_time: number | string;
        raw_data?: string | null;
        pack_data?: string | null;
      }>
    >(env, "tiktok_orders", {
      rawParams: [`create_time=gte.${startMs}`, `create_time=lte.${endMs}`],
      order: "create_time.desc",
      limit: 5000,
    }).then((r) => r || []),
    supabaseQuery<
      Array<{
        id: string;
        seller_sku: string;
        shop_id: string;
        items: Array<{ sku: string; name?: string; qty: number }>;
        is_assigned: boolean;
      }>
    >(env, "tiktok_sku_mappings", { limit: 5000 }).then((r) => r || []),
    supabaseQuery<
      Array<{ sku: string; product_name: string; land_price?: number; packing?: number }>
    >(env, "catalog_products", {
      select: "sku,product_name,land_price,packing",
      limit: 5000,
    }).then((r) => r || []),
  ]);

  const catalogBySku = new Map(
    catalogProducts.map((p) => [String(p.sku || "").trim().toUpperCase(), p])
  );
  const mappingByKey = new Map<string, Array<{ sku: string; name?: string; qty: number }>>();
  const mappingBySkuFallback = new Map<
    string,
    Array<{ sku: string; name?: string; qty: number }>
  >();
  for (const m of mappings) {
    if (!m.is_assigned || !Array.isArray(m.items) || m.items.length === 0) continue;
    const sSku = String(m.seller_sku || "").trim().toUpperCase();
    const sId = String(m.shop_id || "").trim();
    if (sSku && sId) mappingByKey.set(`${sSku}__${sId}`, m.items);
    if (sSku && !mappingBySkuFallback.has(sSku)) mappingBySkuFallback.set(sSku, m.items);
  }

  const itemAgg = new Map<
    string,
    {
      sku: string;
      product_name: string;
      qty_ea: number;
      sales_qty_ea: number;
      recovery_qty_ea: number;
      land_price: number;
      line_total: number;
    }
  >();
  const unmappedSet = new Set<string>();
  const unmappedOrders: Array<{
    order_id: string;
    create_time: number;
    item_index: number;
    product_name: string;
    seller_sku: string;
    quantity: number;
  }> = [];
  const customerSet = new Set<string>();
  let customerPaidRaw = 0;
  let orderCount = 0;

  for (const row of rawOrders) {
    let raw: Record<string, unknown> = {};
    let pack: Record<string, unknown> = {};
    try {
      raw = row.raw_data ? (JSON.parse(row.raw_data) as Record<string, unknown>) : {};
    } catch {
      raw = {};
    }
    try {
      pack = row.pack_data ? (JSON.parse(row.pack_data) as Record<string, unknown>) : {};
    } catch {
      pack = {};
    }

    const ctRaw = Number(row.create_time || raw.create_time || 0);
    const ctMs = ctRaw > 1e12 ? ctRaw : ctRaw * 1000;
    if (ctMs < startMs || ctMs > endMs) continue;

    const rowShopId = String(raw.shop_id || "").trim();
    const rowShopName = String(raw.shop_name || "").trim();
    if (shopId && rowShopId && rowShopId !== shopId && rowShopName !== shopName) continue;
    if (!rowShopId && rowShopName !== shopName) continue;
    if (!shopId && rowShopName !== shopName) continue;

    const status = String(raw.status || "").toUpperCase();
    if (status === "CANCELLED" || status === "CANCELED" || status === "UNPAID") continue;

    orderCount += 1;
    customerSet.add(extractTiktokCustomerKey(raw, row.id));
    customerPaidRaw += Number(raw.total_amount) || 0;
    const lineItems = Array.isArray(raw.items)
      ? (raw.items as Array<Record<string, unknown>>)
      : Array.isArray(raw.line_items)
        ? (raw.line_items as Array<Record<string, unknown>>)
        : Array.isArray(raw.item_list)
          ? (raw.item_list as Array<Record<string, unknown>>)
          : [];

    lineItems.forEach((it, idx) => {
      const sellerSku = String(it.seller_sku_set || it.seller_sku || it.sku_id || "")
        .trim()
        .toUpperCase();
      if (!sellerSku) return;
      const orderQty = Math.max(0, Number(it.quantity) || 1);
      const mapped =
        mappingByKey.get(`${sellerSku}__${rowShopId}`) ||
        mappingBySkuFallback.get(sellerSku);

      if (!mapped || mapped.length === 0) {
        unmappedSet.add(sellerSku);
        unmappedOrders.push({
          order_id: row.id,
          create_time: ctMs,
          item_index: idx,
          product_name: String(it.product_name || it.sku_name || "-"),
          seller_sku: sellerSku,
          quantity: orderQty,
        });
        return;
      }

      for (const mp of mapped) {
        const catSku = String(mp.sku || "").trim().toUpperCase();
        if (!catSku || catSku === "FREE_ITEM") continue;
        const qty = orderQty * Math.max(1, Number(mp.qty) || 1);
        const cat = catalogBySku.get(catSku);
        const landPrice = Math.round((Number(cat?.land_price) || 0) * 100) / 100;
        const prodName = cat?.product_name || mp.name || catSku;
        const prev = itemAgg.get(catSku);
        if (prev) {
          prev.qty_ea += qty;
          prev.sales_qty_ea += qty;
          prev.line_total = Math.round(prev.qty_ea * prev.land_price * 100) / 100;
        } else {
          itemAgg.set(catSku, {
            sku: catSku,
            product_name: prodName,
            qty_ea: qty,
            sales_qty_ea: qty,
            recovery_qty_ea: 0,
            land_price: landPrice,
            line_total: Math.round(qty * landPrice * 100) / 100,
          });
        }
      }
    });

    // Aggregate completed Recovery Jobs for this order (follows order's create_time month)
    const jobs = Array.isArray(raw.recovery_jobs)
      ? (raw.recovery_jobs as Array<Record<string, unknown>>)
      : [];
    for (const job of jobs) {
      if (String(job.status || "") !== "Completed") continue;
      const deliverItems = Array.isArray(job.deliver_items)
        ? (job.deliver_items as Array<Record<string, unknown>>)
        : [];
      for (const it of deliverItems) {
        if (it.deduct_stock !== true) continue;
        const catSku = String(it.sku || "").trim().toUpperCase();
        if (!catSku) continue;
        const cat = catalogBySku.get(catSku);
        const uom = String(it.uom || "EA").trim().toUpperCase();
        const packing = Math.max(1, Number(cat?.packing || 1));
        const qtyEa = Math.max(0, Number(it.qty || 0)) * (uom === "CTN" ? packing : 1);
        if (qtyEa <= 0) continue;
        const landPrice = Math.round((Number(cat?.land_price) || 0) * 100) / 100;
        const prodName = cat?.product_name || String(it.product_name || catSku);
        const prev = itemAgg.get(catSku);
        if (prev) {
          prev.qty_ea += qtyEa;
          prev.recovery_qty_ea += qtyEa;
          prev.line_total = Math.round(prev.qty_ea * prev.land_price * 100) / 100;
        } else {
          itemAgg.set(catSku, {
            sku: catSku,
            product_name: prodName,
            qty_ea: qtyEa,
            sales_qty_ea: 0,
            recovery_qty_ea: qtyEa,
            land_price: landPrice,
            line_total: Math.round(qtyEa * landPrice * 100) / 100,
          });
        }
      }
    }
  }

  const itemsArr = Array.from(itemAgg.values()).sort((a, b) => a.sku.localeCompare(b.sku));
  const totalQty = itemsArr.reduce((s, it) => s + it.qty_ea, 0);
  const totalAmount =
    Math.round(itemsArr.reduce((s, it) => s + it.line_total, 0) * 100) / 100;

  return {
    month,
    shop_id: shopId,
    shop_name: shopName,
    customer_count: customerSet.size,
    customer_paid_amount: Math.round(customerPaidRaw * 100) / 100,
    order_count: orderCount,
    total_qty: totalQty,
    total_amount: totalAmount,
    items: itemsArr,
    unmapped_skus: Array.from(unmappedSet).sort(),
    unmapped_orders: unmappedOrders,
  };
}

warehouseRoutes.post("/tiktok-outputs/preview", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    month?: string;
    shop_id?: string;
    shop_name?: string;
  };
  const month = String(body.month || "").trim();
  const shopId = String(body.shop_id || "").trim();
  const shopName = String(body.shop_name || "").trim();
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return c.json({ error: "Month must be in YYYY-MM format." }, 400);
  }
  const monthLockError = validateTiktokOutputMonthAllowed(month);
  if (monthLockError) {
    return c.json({ error: monthLockError }, 400);
  }
  if (!shopName) {
    return c.json({ error: "Shop is required." }, 400);
  }

  const existing = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
    filters: { output_month: month, shop_name: shopName },
    single: true,
    limit: 1,
  });
  if (existing) {
    return c.json(
      { error: `Summary output already exists for ${shopName} (${month}).` },
      409
    );
  }

  const summary = await computeTiktokOutputSummary(c.env, month, shopId, shopName);
  return c.json(summary);
});

warehouseRoutes.post("/tiktok-outputs/:id/refetch", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!existing) {
    return c.json({ error: "TikTok Output record not found." }, 404);
  }
  const hasDo = Boolean((existing.do_number || existing.million_ref || "").trim());
  const hasInv = Boolean((existing.invoice_number || "").trim());
  if (hasDo || hasInv) {
    return c.json(
      { error: "Cannot re-fetch once DO Number or Invoice Number has been entered." },
      400
    );
  }

  const summary = await computeTiktokOutputSummary(
    c.env,
    existing.output_month,
    "",
    existing.shop_name
  );
  const updated = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
    method: "PATCH",
    filters: { id },
    body: {
      customer_count: summary.customer_count,
      customer_paid_amount: summary.customer_paid_amount,
      order_count: summary.order_count,
      total_qty_ea: summary.total_qty,
      total_amount: summary.total_amount,
      items: summary.items,
      updated_at: Date.now(),
    },
    single: true,
  });

  return c.json({ ok: true, record: updated, unmapped_skus: summary.unmapped_skus });
});

warehouseRoutes.post("/tiktok-outputs", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    month?: string;
    shop_id?: string;
    shop_name?: string;
    customer_count?: number;
    customer_paid_amount?: number;
    order_count?: number;
    total_qty?: number;
    total_amount?: number;
    items?: Array<{
      sku: string;
      product_name: string;
      qty_ea: number;
      land_price?: number;
      line_total?: number;
    }>;
  };
  const month = String(body.month || "").trim();
  const shopId = String(body.shop_id || "").trim();
  const shopName = String(body.shop_name || "").trim();
  if (!/^\d{4}-\d{2}$/.test(month) || !shopName) {
    return c.json({ error: "Month (YYYY-MM) and Shop are required." }, 400);
  }
  const monthLockError = validateTiktokOutputMonthAllowed(month);
  if (monthLockError) {
    return c.json({ error: monthLockError }, 400);
  }

  const check = await computeTiktokOutputSummary(c.env, month, shopId, shopName);
  if (check.unmapped_skus.length > 0) {
    return c.json(
      {
        error: `Cannot save while unmapped Seller SKUs exist (${check.unmapped_skus.join(", ")}). Please fix them first.`,
      },
      400
    );
  }

  const existing = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
    filters: { output_month: month, shop_name: shopName },
    single: true,
    limit: 1,
  });
  if (existing) {
    return c.json(
      { error: `Summary output already exists for ${shopName} (${month}).` },
      409
    );
  }

  const tiktokWh = await resolveWarehouseForChannel(c.env, "TikTok");
  const actor = await getActorName(c);
  const now = Date.now();
  const items = Array.isArray(body.items) ? body.items : [];
  const totalQty =
    Number(body.total_qty) || items.reduce((s, i) => s + (Number(i.qty_ea) || 0), 0);
  const totalAmount =
    Math.round(
      (Number(body.total_amount) ||
        items.reduce((s, i) => s + (Number(i.line_total) || 0), 0)) * 100
    ) / 100;

  const rec = {
    id: `TKO-${month.replace("-", "")}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
    output_month: month,
    shop_name: shopName,
    warehouse_id: tiktokWh.warehouse_id,
    warehouse_name: tiktokWh.warehouse_name,
    customer_count: Number(body.customer_count) || 0,
    customer_paid_amount:
      Math.round((Number(body.customer_paid_amount) || check.customer_paid_amount || 0) * 100) / 100,
    order_count: Number(body.order_count) || 0,
    total_qty_ea: totalQty,
    total_amount: totalAmount,
    items,
    million_ref: "",
    do_number: "",
    do_file_url: "",
    invoice_number: "",
    invoice_amount: 0,
    invoice_file_url: "",
    status: "Draft",
    stock_out_at: null,
    created_by: actor,
    created_at: now,
    updated_at: now,
  };
  await supabaseQuery(c.env, "tiktok_orders_output", { method: "POST", body: rec });
  return c.json({ ok: true, record: rec });
});

warehouseRoutes.post("/tiktok-outputs/fetch", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { month?: string };
  const month = String(body.month || "").trim();
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return c.json({ error: "Month must be in YYYY-MM format." }, 400);
  }

  const [yr, mo] = month.split("-").map(Number);
  const startSec = Math.floor(new Date(Date.UTC(yr, mo - 1, 1, -8, 0, 0)).getTime() / 1000);
  const endSec = Math.floor(new Date(Date.UTC(yr, mo, 1, -8, 0, 0)).getTime() / 1000) - 1;

  const rawOrders =
    (await supabaseQuery<
      Array<{
        id: string;
        create_time: number | string;
        raw_data?: string | null;
        pack_data?: string | null;
      }>
    >(c.env, "tiktok_orders", {
      rawParams: [`create_time=gte.${startSec}`, `create_time=lte.${endSec}`],
      limit: 10000,
    })) || [];

  const shopAgg = new Map<
    string,
    {
      order_count: number;
      items: Map<string, { sku: string; product_name: string; qty_ea: number }>;
    }
  >();

  for (const row of rawOrders) {
    let raw: Record<string, unknown> = {};
    let pack: Record<string, unknown> = {};
    try {
      raw = row.raw_data ? (JSON.parse(row.raw_data) as Record<string, unknown>) : {};
    } catch {
      raw = {};
    }
    try {
      pack = row.pack_data ? (JSON.parse(row.pack_data) as Record<string, unknown>) : {};
    } catch {
      pack = {};
    }

    const status = String(raw.status || "").toUpperCase();
    if (status === "CANCELLED" || status === "UNPAID") continue;

    const shopName = String(raw.shop_name || "Unknown Shop").trim() || "Unknown Shop";
    const lineItems = Array.isArray(raw.line_items) ? (raw.line_items as Array<Record<string, unknown>>) : [];

    let shopEntry = shopAgg.get(shopName);
    if (!shopEntry) {
      shopEntry = { order_count: 0, items: new Map() };
      shopAgg.set(shopName, shopEntry);
    }
    shopEntry.order_count += 1;

    lineItems.forEach((it) => {
      const sku = String(it.seller_sku_set || it.seller_sku || it.sku_id || "").trim();
      if (!sku) return;
      const qty = Math.max(0, Number(it.quantity) || 1);
      const name = String(it.product_name || it.sku_name || sku);
      const existing = shopEntry!.items.get(sku);
      if (existing) {
        existing.qty_ea += qty;
      } else {
        shopEntry!.items.set(sku, { sku, product_name: name, qty_ea: qty });
      }
    });
  }

  const tiktokWh = await resolveWarehouseForChannel(c.env, "TikTok");
  const actor = await getActorName(c);
  const now = Date.now();
  const saved: TiktokOutputRow[] = [];

  for (const [shopName, data] of shopAgg.entries()) {
    const itemsArr = Array.from(data.items.values()).sort((a, b) => a.sku.localeCompare(b.sku));
    const totalQtyEa = itemsArr.reduce((sum, i) => sum + i.qty_ea, 0);

    const existing = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
      filters: { output_month: month, shop_name: shopName },
      single: true,
      limit: 1,
    });

    if (existing) {
      if (existing.status === "Confirmed") {
        saved.push(existing);
        continue;
      }
      const updated = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
        method: "PATCH",
        filters: { id: existing.id },
        body: {
          warehouse_id: tiktokWh.warehouse_id,
          warehouse_name: tiktokWh.warehouse_name,
          order_count: data.order_count,
          total_qty_ea: totalQtyEa,
          items: itemsArr,
          updated_at: now,
        },
        single: true,
      });
      if (updated) saved.push(updated);
    } else {
      const rec: TiktokOutputRow = {
        id: `TKO-${month.replace("-", "")}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
        output_month: month,
        shop_name: shopName,
        warehouse_id: tiktokWh.warehouse_id,
        warehouse_name: tiktokWh.warehouse_name,
        order_count: data.order_count,
        total_qty_ea: totalQtyEa,
        items: itemsArr,
        million_ref: "",
        invoice_number: "",
        invoice_amount: 0,
        invoice_file_url: "",
        status: "Draft",
        stock_out_at: null,
        created_by: actor,
        created_at: now,
        updated_at: now,
      };
      await supabaseQuery(c.env, "tiktok_orders_output", { method: "POST", body: rec });
      saved.push(rec);
    }
  }

  return c.json({ ok: true, month, shops_count: saved.length, records: saved });
});

warehouseRoutes.post("/tiktok-outputs/:id/confirm", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    do_number?: string;
    million_ref?: string;
  };
  const doNumber = String(body.do_number || body.million_ref || "").trim();
  if (!doNumber) return c.json({ error: "Million DO Number is required." }, 400);

  const existing = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!existing) return c.json({ error: "TikTok Output record not found." }, 404);
  if (existing.status === "Confirmed") {
    return c.json({ error: "This TikTok Output record already has a DO confirmed." }, 400);
  }

  const tiktokWh = await resolveWarehouseForChannel(c.env, "TikTok");
  const whId = existing.warehouse_id || tiktokWh.warehouse_id;
  const whName = existing.warehouse_name || tiktokWh.warehouse_name;

  const actor = await getActorName(c);
  const now = Date.now();
  let outputTransactedAt = now;
  const monthParts = String(existing.output_month || "").match(/^(\d{4})-(\d{2})$/);
  if (monthParts) {
    const yr = Number(monthParts[1]);
    const mo = Number(monthParts[2]);
    outputTransactedAt = new Date(Date.UTC(yr, mo, 1, -8, 0, 0)).getTime() - 1;
  }

  const check = await checkAndReserveStockForDo(c.env, {
    channel: "retail-tiktok",
    doc_number: existing.id,
    do_number: doNumber,
    create_date: outputTransactedAt,
    items: (existing.items || []).map((it) => ({
      sku: it.sku,
      product_name: it.product_name,
      qty_ea: Number(it.qty_ea || 0),
    })),
    action_by: actor,
    reserve_on_hold: false,
    action_label: "TikTok Monthly Output",
  });
  if (!check.ok) {
    return c.json({ error: check.error, insufficient: check.insufficient }, 400);
  }
  for (const it of existing.items || []) {
    if (!it.sku || (Number(it.qty_ea) || 0) <= 0) continue;
    await recordStockMovement(c.env, {
      warehouse_id: whId,
      warehouse_name: whName,
      sku: it.sku,
      product_name: it.product_name,
      bucket: "AVAILABLE",
      direction: "OUT",
      doc_type: "TIKTOK_OUTPUT",
      doc_id: existing.id,
      doc_no: doNumber,
      qty_ea: Number(it.qty_ea),
      transacted_at: outputTransactedAt,
      created_by: actor,
      remark: `TikTok Monthly Output (${existing.output_month} · ${existing.shop_name})`,
    });
  }

  const updated = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
    method: "PATCH",
    filters: { id },
    body: {
      do_number: doNumber,
      million_ref: doNumber,
      status: "Confirmed",
      stock_out_at: outputTransactedAt,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ ok: true, record: updated });
});

warehouseRoutes.post("/tiktok-outputs/:id/invoice", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!existing) return c.json({ error: "TikTok Output record not found." }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    invoice_number?: string;
    invoice_amount?: number;
    file_base64?: string;
    proof_files?: Array<{ name?: string; base64: string }>;
    existing_proof_urls?: Array<{ name: string; url: string; uploaded_at?: number }>;
  };

  let fileUrl = existing.invoice_file_url || "";
  if (body.file_base64 && body.file_base64.startsWith("data:")) {
    fileUrl = await uploadBase64ToR2(
      c.env,
      body.file_base64,
      "warehouse/tiktok-invoices",
      `${existing.output_month}-${existing.shop_name}`
    );
  }

  const now = Date.now();
  const mergedProofs: Array<{ name: string; url: string; uploaded_at?: number }> = Array.isArray(
    body.existing_proof_urls
  )
    ? body.existing_proof_urls
    : Array.isArray(existing.payment_proof_urls)
      ? existing.payment_proof_urls
      : [];

  if (Array.isArray(body.proof_files)) {
    for (const pf of body.proof_files) {
      if (!pf?.base64 || !pf.base64.startsWith("data:")) continue;
      const uploadedUrl = await uploadBase64ToR2(
        c.env,
        pf.base64,
        "warehouse/tiktok-invoices",
        `${existing.output_month}-${existing.shop_name}`
      );
      mergedProofs.push({
        name: String(pf.name || "Payout Proof").trim() || "Payout Proof",
        url: uploadedUrl,
        uploaded_at: now,
      });
    }
  }
  if (!fileUrl && mergedProofs.length > 0) {
    fileUrl = mergedProofs[0].url;
  }

  const invNum =
    body.invoice_number !== undefined ? String(body.invoice_number).trim() : existing.invoice_number;
  const invAmt =
    body.invoice_amount !== undefined ? Number(body.invoice_amount) || 0 : existing.invoice_amount;

  const updated = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
    method: "PATCH",
    filters: { id },
    body: {
      invoice_number: invNum,
      invoice_amount: invAmt,
      invoice_file_url: fileUrl,
      payment_proof_urls: mergedProofs,
      updated_at: now,
    },
    single: true,
  });

  const account = await resolveSessionAccount(c.env, c.req.header("Authorization")).catch(() => null);
  const actor = String(account?.name || account?.email || "Admin");
  const outItems = Array.isArray(existing.items) ? existing.items : [];
  const monthMatch = String(existing.output_month || "").match(/^(\d{4})-(\d{2})$/);
  const endOfMonthMs = monthMatch
    ? new Date(
        `${monthMatch[1]}-${monthMatch[2]}-${String(
          new Date(Date.UTC(Number(monthMatch[1]), Number(monthMatch[2]), 0)).getUTCDate()
        ).padStart(2, "0")}T23:59:59.000+08:00`
      ).getTime()
    : now;

  const authShop = await supabaseQuery<{ buyer_id?: string }>(c.env, "tiktok_auth", {
    select: "buyer_id",
    filters: { seller_name: existing.shop_name },
    limit: 1,
    single: true,
  }).catch(() => null);
  const shopBuyerId = String(authShop?.buyer_id || "").trim();
  const shopBuyer = shopBuyerId
    ? await supabaseQuery<{ company_code?: string; buyer_name?: string; payment_terms_days?: number }>(
        c.env,
        "buyer_registries",
        {
          select: "company_code,buyer_name,payment_terms_days",
          filters: { id: shopBuyerId },
          limit: 1,
          single: true,
        }
      ).catch(() => null)
    : null;

  await createUnifiedInvoice(c.env, {
    inv_number: generateOrbitInvNumber(),
    million_inv_number: invNum,
    buyer_details: {
      buyer_id: shopBuyerId,
      company_code: shopBuyer?.company_code || (shopBuyerId ? "" : "CASH"),
      buyer_name: shopBuyer?.buyer_name || existing.shop_name || "TikTok Shop",
      payment_terms_days: shopBuyer?.payment_terms_days || 0,
    },
    source: "TikTok",
    inv_date: endOfMonthMs,
    bill_to: shopBuyer?.buyer_name || existing.shop_name || "TikTok Shop",
    items: outItems.map((it) => ({
      sku: String(it.sku || ""),
      product_name: String(it.product_name || ""),
      qty: Number(it.qty_ea || 0),
      unit_price: Number((it as Record<string, unknown>).land_price || 0),
      tax_type: "SR9i",
    })),
    created_by: actor,
    links: [
      {
        ref_id: id,
        allocated_amount: invAmt,
      },
    ],
  }).catch((err) => console.error("createUnifiedInvoice (TikTok Output) failed:", err));

  return c.json({ ok: true, record: updated });
});

warehouseRoutes.post("/tiktok-outputs/:id/ads", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!existing) return c.json({ error: "TikTok Output record not found." }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    records?: Array<{
      id?: string;
      date?: string;
      amount?: number;
      image_url?: string;
      image_name?: string;
      image_base64?: string;
    }>;
  };

  const now = Date.now();
  const rawList = Array.isArray(body.records) ? body.records : [];
  const nextAds: Array<{
    id: string;
    date: string;
    amount: number;
    image_url: string;
    image_name: string;
    created_at: number;
  }> = [];

  for (const item of rawList) {
    const date = String(item?.date || "").trim();
    const amount = Math.round((Number(item?.amount) || 0) * 100) / 100;
    let imageUrl = String(item?.image_url || "").trim();
    const imageName = String(item?.image_name || "").trim();
    if (item?.image_base64 && item.image_base64.startsWith("data:")) {
      imageUrl = await uploadBase64ToR2(
        c.env,
        item.image_base64,
        "warehouse/tiktok-ads",
        `${existing.output_month}-${existing.shop_name}`
      );
    }
    if (!date && amount <= 0 && !imageUrl) continue;
    nextAds.push({
      id:
        String(item?.id || "").trim() ||
        `AD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
      date,
      amount,
      image_url: imageUrl,
      image_name: imageName,
      created_at: now,
    });
  }

  const updated = await supabaseQuery<TiktokOutputRow>(c.env, "tiktok_orders_output", {
    method: "PATCH",
    filters: { id },
    body: {
      ads_records: nextAds,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ ok: true, record: updated });
});



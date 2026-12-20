import {
  cachedTableMirror,
  invalidateTableCache,
  supabaseQuery,
  type SupabaseEnv,
} from "./supabase";

export type StockBucket = "AVAILABLE" | "ON_HOLD" | "QUARANTINE";
export type StockDirection = "IN" | "OUT";
export type StockDocType =
  | "START_QTY"
  | "SO_GRN"
  | "DO"
  | "GDN"
  | "GRTN"
  | "GRTN_IN"
  | "DISPOSE"
  | "ADJUST_UP"
  | "ADJUST_DOWN"
  | "NON_SALES"
  | "TRANSFER_OUT"
  | "TRANSFER_IN"
  | "TIKTOK_OUTPUT";

export interface WarehouseLocationRow {
  id: string;
  name: string;
  address: string;
  channels: string[];
  is_active: boolean;
  created_at: number;
  updated_at: number;
}

export interface StockSnapshotRow {
  warehouse_id: string;
  sku: string;
  product_id: string;
  start_qty_ea: number;
  available_qty_ea: number;
  on_hold_qty_ea: number;
  quarantine_qty_ea: number;
  last_updated_at: number;
}

export interface StockMovementInput {
  warehouse_id?: string;
  warehouse_name?: string;
  tx_id?: string;
  sku: string;
  product_id?: string;
  product_name?: string;
  bucket: StockBucket;
  direction: StockDirection;
  doc_type: StockDocType;
  doc_id?: string;
  doc_no?: string;
  qty_ea: number;
  unit_price_ea?: number;
  transacted_at?: number;
  created_by?: string;
  remark?: string;
}

export const WAREHOUSE_SNAPSHOT_KV_KEY = "warehouse_snapshot_v1";
export const WAREHOUSE_LOCATIONS_KV_KEY = "warehouse_locations_v1";

export function parsePackQty(packSize: unknown, uom?: unknown): number {
  const raw = String(packSize || "").trim();
  if (raw) {
    const match = raw.match(/\d+/);
    if (match) {
      const n = Number(match[0]);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  const uomRaw = String(uom || "").trim();
  if (uomRaw) {
    const match = uomRaw.match(/\d+/);
    if (match) {
      const n = Number(match[0]);
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return 1;
}

export function resolveLineItemQtyEa(item: {
  qty?: number;
  uom?: string;
  pack_size?: string;
  packing?: number | string;
}): number {
  const rawQty = Math.max(0, Number(item.qty) || 0);
  const uom = String(item.uom || "EA").trim().toUpperCase();
  if (uom === "CTN" || uom === "CARTON" || uom === "BOX") {
    const numPacking = Number(item.packing);
    if (Number.isFinite(numPacking) && numPacking > 0) {
      return rawQty * numPacking;
    }
    return rawQty * parsePackQty(item.pack_size, item.uom);
  }
  return rawQty;
}

export async function getWarehouseLocations(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace }
): Promise<WarehouseLocationRow[]> {
  if (env.CACHE_KV) {
    return cachedTableMirror<WarehouseLocationRow[]>(
      env as Parameters<typeof cachedTableMirror>[0],
      WAREHOUSE_LOCATIONS_KV_KEY,
      async () =>
        (await supabaseQuery<WarehouseLocationRow[]>(env, "warehouse_locations", {
          order: "created_at.asc",
        })) || []
    );
  }
  return (
    (await supabaseQuery<WarehouseLocationRow[]>(env, "warehouse_locations", {
      order: "created_at.asc",
    })) || []
  );
}

export async function resolveWarehouseForChannel(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  channel: string
): Promise<{ warehouse_id: string; warehouse_name: string }> {
  const locations = await getWarehouseLocations(env);
  const active = locations.filter((l) => l.is_active !== false);
  const norm = String(channel || "B2B").trim().toUpperCase();

  const match = active.find((l) =>
    Array.isArray(l.channels) &&
    l.channels.some((ch) => String(ch).trim().toUpperCase() === norm)
  );
  if (match) return { warehouse_id: match.id, warehouse_name: match.name };

  // Fallback to B2B warehouse, then first active, then WH-MAIN
  const b2bMatch = active.find((l) =>
    Array.isArray(l.channels) &&
    l.channels.some((ch) => String(ch).trim().toUpperCase() === "B2B")
  );
  if (b2bMatch) return { warehouse_id: b2bMatch.id, warehouse_name: b2bMatch.name };
  if (active[0]) return { warehouse_id: active[0].id, warehouse_name: active[0].name };
  return { warehouse_id: "WH-MAIN", warehouse_name: "Warehouse A" };
}

export async function getStockSnapshot(
  env: SupabaseEnv,
  warehouseId: string,
  sku: string,
  productId = ""
): Promise<StockSnapshotRow> {
  const existing = await supabaseQuery<StockSnapshotRow>(env, "warehouse_stock_snapshot", {
    filters: { warehouse_id: warehouseId, sku },
    single: true,
    limit: 1,
  });
  if (existing) {
    return {
      warehouse_id: existing.warehouse_id || warehouseId,
      sku: existing.sku,
      product_id: existing.product_id || productId,
      start_qty_ea: Number(existing.start_qty_ea) || 0,
      available_qty_ea: Number(existing.available_qty_ea) || 0,
      on_hold_qty_ea: Number(existing.on_hold_qty_ea) || 0,
      quarantine_qty_ea: Number(existing.quarantine_qty_ea) || 0,
      last_updated_at: Number(existing.last_updated_at) || 0,
    };
  }
  return {
    warehouse_id: warehouseId,
    sku,
    product_id: productId,
    start_qty_ea: 0,
    available_qty_ea: 0,
    on_hold_qty_ea: 0,
    quarantine_qty_ea: 0,
    last_updated_at: 0,
  };
}

export async function recordStockMovement(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  input: StockMovementInput
): Promise<{ snapshot: StockSnapshotRow; ledgerId: string }> {
  const sku = String(input.sku || "").trim();
  if (!sku) throw new Error("SKU is required for stock movement.");
  const warehouseId = String(input.warehouse_id || "WH-MAIN").trim() || "WH-MAIN";
  let warehouseName = String(input.warehouse_name || "").trim();
  if (!warehouseName) {
    const locs = await getWarehouseLocations(env);
    warehouseName = locs.find((l) => l.id === warehouseId)?.name || warehouseId;
  }

  const qty = Math.max(0, Number(input.qty_ea) || 0);
  const now = input.transacted_at || Date.now();

  const current = await getStockSnapshot(env, warehouseId, sku, input.product_id || "");
  if (input.doc_type !== "START_QTY" && (await isBeforeStockCutoff(env, input.transacted_at))) {
    return { snapshot: current, ledgerId: "SKIPPED_PRE_CUTOFF" };
  }
  const isNew = current.last_updated_at === 0;

  let nextAvailable = current.available_qty_ea;
  let nextOnHold = current.on_hold_qty_ea;
  let nextQuarantine = current.quarantine_qty_ea;
  let nextStart = current.start_qty_ea;

  if (input.doc_type === "START_QTY") {
    const delta = qty - current.start_qty_ea;
    nextStart = qty;
    nextAvailable = current.available_qty_ea + delta;
  } else {
    const signed = input.direction === "IN" ? qty : -qty;
    if (input.bucket === "AVAILABLE") nextAvailable += signed;
    else if (input.bucket === "ON_HOLD") nextOnHold += signed;
    else if (input.bucket === "QUARANTINE") nextQuarantine += signed;
  }

  const nextSnapshot: StockSnapshotRow = {
    warehouse_id: warehouseId,
    sku,
    product_id: current.product_id || input.product_id || "",
    start_qty_ea: nextStart,
    available_qty_ea: nextAvailable,
    on_hold_qty_ea: nextOnHold,
    quarantine_qty_ea: nextQuarantine,
    last_updated_at: now,
  };

  if (isNew) {
    await supabaseQuery(env, "warehouse_stock_snapshot", {
      method: "POST",
      body: nextSnapshot,
    });
  } else {
    await supabaseQuery(env, "warehouse_stock_snapshot", {
      method: "PATCH",
      filters: { warehouse_id: warehouseId, sku },
      body: {
        product_id: nextSnapshot.product_id,
        start_qty_ea: nextSnapshot.start_qty_ea,
        available_qty_ea: nextSnapshot.available_qty_ea,
        on_hold_qty_ea: nextSnapshot.on_hold_qty_ea,
        quarantine_qty_ea: nextSnapshot.quarantine_qty_ea,
        last_updated_at: nextSnapshot.last_updated_at,
      },
    });
  }

  const balanceAfter =
    input.bucket === "AVAILABLE"
      ? nextAvailable
      : input.bucket === "ON_HOLD"
        ? nextOnHold
        : nextQuarantine;

  const ledgerId = `WHL-${now}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  await supabaseQuery(env, "warehouse_stock_ledger", {
    method: "POST",
    body: {
      id: ledgerId,
      warehouse_id: warehouseId,
      warehouse_name: warehouseName,
      tx_id: String(input.tx_id || ""),
      sku,
      product_id: nextSnapshot.product_id,
      product_name: String(input.product_name || ""),
      bucket: input.bucket,
      direction: input.direction,
      doc_type: input.doc_type,
      doc_id: String(input.doc_id || ""),
      doc_no: String(input.doc_no || ""),
      qty_ea: qty,
      balance_after_ea: balanceAfter,
      unit_price_ea: Number(input.unit_price_ea) || 0,
      transacted_at: now,
      created_by: String(input.created_by || ""),
      remark: String(input.remark || ""),
    },
  });

  if (env.CACHE_KV) {
    await invalidateTableCache(env, WAREHOUSE_SNAPSHOT_KV_KEY);
  }

  return { snapshot: nextSnapshot, ledgerId };
}

export async function moveBetweenBuckets(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  params: {
    warehouse_id?: string;
    warehouse_name?: string;
    tx_id?: string;
    sku: string;
    product_id?: string;
    product_name?: string;
    fromBucket: StockBucket;
    toBucket: StockBucket;
    doc_type: StockDocType;
    doc_id?: string;
    doc_no?: string;
    qty_ea: number;
    transacted_at?: number;
    created_by?: string;
    remark?: string;
  }
): Promise<void> {
  const qty = Math.max(0, Number(params.qty_ea) || 0);
  if (qty <= 0) return;

  await recordStockMovement(env, {
    warehouse_id: params.warehouse_id,
    warehouse_name: params.warehouse_name,
    tx_id: params.tx_id,
    sku: params.sku,
    product_id: params.product_id,
    product_name: params.product_name,
    bucket: params.fromBucket,
    direction: "OUT",
    doc_type: params.doc_type,
    doc_id: params.doc_id,
    doc_no: params.doc_no,
    qty_ea: qty,
    transacted_at: params.transacted_at,
    created_by: params.created_by,
    remark: params.remark,
  });

  await recordStockMovement(env, {
    warehouse_id: params.warehouse_id,
    warehouse_name: params.warehouse_name,
    tx_id: params.tx_id,
    sku: params.sku,
    product_id: params.product_id,
    product_name: params.product_name,
    bucket: params.toBucket,
    direction: "IN",
    doc_type: params.doc_type,
    doc_id: params.doc_id,
    doc_no: params.doc_no,
    qty_ea: qty,
    transacted_at: (params.transacted_at || Date.now()) + 1,
    created_by: params.created_by,
    remark: params.remark,
  });
}

export async function recalculateWarehouseSnapshot(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  warehouseId: string,
  sku: string
): Promise<void> {
  const rows =
    (await supabaseQuery<
      Array<{
        doc_type: string;
        bucket: string;
        direction: string;
        qty_ea: number;
        transacted_at: number;
        product_id: string;
      }>
    >(env, "warehouse_stock_ledger", {
      filters: { warehouse_id: warehouseId, sku },
      order: "transacted_at.asc",
      limit: 20000,
    })) || [];

  let startQty = 0;
  let avail = 0;
  let onHold = 0;
  let quar = 0;
  let lastTs = 0;
  let productId = "";

  for (const r of rows) {
    if (r.product_id) productId = r.product_id;
    const qty = Number(r.qty_ea) || 0;
    if (r.doc_type === "START_QTY") {
      const delta = qty - startQty;
      startQty = qty;
      avail += delta;
    } else {
      const signed = r.direction === "IN" ? qty : -qty;
      if (r.bucket === "AVAILABLE") avail += signed;
      else if (r.bucket === "ON_HOLD") onHold += signed;
      else if (r.bucket === "QUARANTINE") quar += signed;
    }
    const ts = Number(r.transacted_at) || 0;
    if (ts > lastTs) lastTs = ts;
  }

  const existing = await supabaseQuery<StockSnapshotRow>(env, "warehouse_stock_snapshot", {
    filters: { warehouse_id: warehouseId, sku },
    single: true,
    limit: 1,
  });

  if (existing) {
    await supabaseQuery(env, "warehouse_stock_snapshot", {
      method: "PATCH",
      filters: { warehouse_id: warehouseId, sku },
      body: {
        start_qty_ea: startQty,
        available_qty_ea: avail,
        on_hold_qty_ea: onHold,
        quarantine_qty_ea: quar,
        last_updated_at: lastTs || Date.now(),
      },
    });
  } else if (rows.length > 0) {
    await supabaseQuery(env, "warehouse_stock_snapshot", {
      method: "POST",
      body: {
        warehouse_id: warehouseId,
        sku,
        product_id: productId,
        start_qty_ea: startQty,
        available_qty_ea: avail,
        on_hold_qty_ea: onHold,
        quarantine_qty_ea: quar,
        last_updated_at: lastTs || Date.now(),
      },
    });
  }

  if (env.CACHE_KV) {
    await invalidateTableCache(env, WAREHOUSE_SNAPSHOT_KV_KEY);
  }
}

export interface StockCutoffPending {
  requested_date: string;
  requested_by: string;
  requested_by_id: string;
  requested_at: number;
}

export interface StockCutoffLog {
  action: string;
  date: string;
  by: string;
  approved_by?: string;
  at: number;
}

export interface LockSettingsPending {
  lock_enabled: boolean;
  lock_mode: "3_months" | "custom_date" | string;
  lock_before_date: string;
  requested_by: string;
  requested_by_id: string;
  requested_at: number;
}

export interface WarehouseLockSettings {
  id: string;
  lock_enabled: boolean;
  lock_mode: "3_months" | "custom_date" | string;
  lock_before_date: string;
  lock_pending?: LockSettingsPending | null;
  stock_cutoff_date?: string;
  stock_cutoff_pending?: StockCutoffPending | null;
  stock_cutoff_logs?: StockCutoffLog[];
  updated_by: string;
  updated_at: number;
}

export function getStockCutoffMs(settings: WarehouseLockSettings): number | null {
  const dateStr = String(settings.stock_cutoff_date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const ms = new Date(`${dateStr}T00:00:00.000+08:00`).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export async function isBeforeStockCutoff(env: SupabaseEnv, tsMs?: number): Promise<boolean> {
  if (!tsMs || !Number.isFinite(tsMs) || tsMs <= 0) return false;
  const settings = await getWarehouseLockSettings(env);
  const cutoffMs = getStockCutoffMs(settings);
  if (cutoffMs === null) return false;
  return tsMs < cutoffMs;
}

export async function getWarehouseLockSettings(
  env: SupabaseEnv
): Promise<WarehouseLockSettings> {
  const row = await supabaseQuery<WarehouseLockSettings>(env, "warehouse_settings", {
    filters: { id: "default" },
    single: true,
    limit: 1,
  });
  return (
    row || {
      id: "default",
      lock_enabled: true,
      lock_mode: "3_months",
      lock_before_date: "",
      updated_by: "System",
      updated_at: 0,
    }
  );
}

export function getLockCutoffMs(settings: WarehouseLockSettings, nowMs = Date.now()): number | null {
  if (!settings.lock_enabled) return null;
  if (settings.lock_mode === "custom_date" && settings.lock_before_date) {
    const ms = new Date(`${settings.lock_before_date}T00:00:00.000+08:00`).getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  const d = new Date(nowMs);
  d.setMonth(d.getMonth() - 3);
  return d.getTime();
}

export function aggregateOrderItemsQtyEa(
  items: Array<{
    sku?: string;
    product_name?: string;
    qty?: number;
    uom?: string;
    pack_size?: string;
    packing?: number | string;
    exclude_from_do?: boolean;
  }>
): Map<string, { qty_ea: number; product_name: string }> {
  const map = new Map<string, { qty_ea: number; product_name: string }>();
  for (const it of items) {
    if (it.exclude_from_do) continue;
    const sku = String(it.sku || "").trim();
    if (!sku) continue;
    const qtyEa = resolveLineItemQtyEa(it);
    if (qtyEa <= 0) continue;
    const prev = map.get(sku);
    if (prev) {
      prev.qty_ea += qtyEa;
    } else {
      map.set(sku, {
        qty_ea: qtyEa,
        product_name: String(it.product_name || "").trim(),
      });
    }
  }
  return map;
}

export async function validateStockAvailability(
  env: SupabaseEnv,
  params: {
    warehouse_id: string;
    bucket?: StockBucket;
    requiredBySku: Map<string, number>;
    creditBackBySku?: Map<string, number>;
    actionLabel?: string;
    transacted_at?: number;
  }
): Promise<
  | { ok: true }
  | {
      ok: false;
      error: string;
      insufficient: Array<{ sku: string; needed_ea: number; available_ea: number }>;
    }
> {
  if (await isBeforeStockCutoff(env, params.transacted_at)) {
    return { ok: true };
  }
  const bucket = params.bucket || "AVAILABLE";
  const insufficient: Array<{ sku: string; needed_ea: number; available_ea: number }> = [];

  for (const [sku, neededRaw] of params.requiredBySku.entries()) {
    const needed = Math.max(0, Number(neededRaw) || 0);
    if (!sku || needed <= 0) continue;
    const snap = await getStockSnapshot(env, params.warehouse_id, sku);
    const currentBucketQty =
      bucket === "AVAILABLE"
        ? Number(snap.available_qty_ea) || 0
        : bucket === "QUARANTINE"
          ? Number(snap.quarantine_qty_ea) || 0
          : Number(snap.on_hold_qty_ea) || 0;
    const creditBack = params.creditBackBySku ? Number(params.creditBackBySku.get(sku)) || 0 : 0;
    const effectiveAvail = currentBucketQty + creditBack;
    if (effectiveAvail <= 0 || effectiveAvail < needed) {
      insufficient.push({
        sku,
        needed_ea: needed,
        available_ea: effectiveAvail,
      });
    }
  }

  if (insufficient.length > 0) {
    const label = params.actionLabel || "transaction";
    const bucketName =
      bucket === "QUARANTINE" ? "quarantine" : bucket === "ON_HOLD" ? "on-hold" : "available";
    const summary = insufficient
      .map((i) => `${i.sku} (need ${i.needed_ea} EA, ${bucketName} ${i.available_ea} EA)`)
      .join("; ");
    return {
      ok: false,
      error: `Insufficient ${bucketName} stock for ${label}: ${summary}. Cannot proceed with out-of-stock or negative items.`,
      insufficient,
    };
  }

  return { ok: true };
}

export function sumQtyEaBySku(
  items: Array<{ sku?: string; qty_ea?: number }>
): Map<string, number> {
  const map = new Map<string, number>();
  for (const it of items) {
    const sku = String(it.sku || "").trim();
    const qty = Math.max(0, Number(it.qty_ea) || 0);
    if (!sku || qty <= 0) continue;
    map.set(sku, (map.get(sku) || 0) + qty);
  }
  return map;
}

export async function applyGdnStockOut(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  params: {
    channel?: string;
    docNumber: string;
    gdnNo: string;
    hadDo: boolean;
    doItems: Array<{
      sku?: string;
      product_name?: string;
      qty?: number;
      uom?: string;
      pack_size?: string;
      packing?: number | string;
      exclude_from_do?: boolean;
    }>;
    gdnItems: Array<{
      sku?: string;
      product_name?: string;
      qty?: number;
      uom?: string;
      pack_size?: string;
      packing?: number | string;
      exclude_from_do?: boolean;
    }>;
    actionBy: string;
    transactedAt?: number;
  }
): Promise<void> {
  const wh = await resolveWarehouseForChannel(env, params.channel || "B2B");
  const now = params.transactedAt || Date.now();
  const gdnMap = aggregateOrderItemsQtyEa(params.gdnItems);
  const doMap = params.hadDo
    ? aggregateOrderItemsQtyEa(params.doItems)
    : new Map<string, { qty_ea: number; product_name: string }>();

  const allSkus = new Set<string>([...gdnMap.keys(), ...doMap.keys()]);
  for (const sku of allSkus) {
    const gdnEntry = gdnMap.get(sku);
    const doEntry = doMap.get(sku);
    const gdnQty = gdnEntry?.qty_ea || 0;
    const doQty = doEntry?.qty_ea || 0;
    const productName = gdnEntry?.product_name || doEntry?.product_name || "";

    if (doQty > 0) {
      const fromHoldOut = Math.min(doQty, gdnQty);
      if (fromHoldOut > 0) {
        await recordStockMovement(env, {
          warehouse_id: wh.warehouse_id,
          warehouse_name: wh.warehouse_name,
          sku,
          product_name: productName,
          bucket: "ON_HOLD",
          direction: "OUT",
          doc_type: "GDN",
          doc_id: params.docNumber,
          doc_no: params.gdnNo,
          qty_ea: fromHoldOut,
          transacted_at: now,
          created_by: params.actionBy,
          remark: `GDN ${params.gdnNo} Stock Out from On Hold`,
        });
      }
      const releaseToAvail = doQty - fromHoldOut;
      if (releaseToAvail > 0) {
        await moveBetweenBuckets(env, {
          warehouse_id: wh.warehouse_id,
          warehouse_name: wh.warehouse_name,
          sku,
          product_name: productName,
          fromBucket: "ON_HOLD",
          toBucket: "AVAILABLE",
          doc_type: "GDN",
          doc_id: params.docNumber,
          doc_no: params.gdnNo,
          qty_ea: releaseToAvail,
          transacted_at: now + 1,
          created_by: params.actionBy,
          remark: `GDN ${params.gdnNo} Short Delivery - Released Excess Hold`,
        });
      }
      const extraOut = gdnQty - fromHoldOut;
      if (extraOut > 0) {
        await recordStockMovement(env, {
          warehouse_id: wh.warehouse_id,
          warehouse_name: wh.warehouse_name,
          sku,
          product_name: productName,
          bucket: "AVAILABLE",
          direction: "OUT",
          doc_type: "GDN",
          doc_id: params.docNumber,
          doc_no: params.gdnNo,
          qty_ea: extraOut,
          transacted_at: now + 2,
          created_by: params.actionBy,
          remark: `GDN ${params.gdnNo} Extra Qty Stock Out`,
        });
      }
    } else if (gdnQty > 0) {
      await recordStockMovement(env, {
        warehouse_id: wh.warehouse_id,
        warehouse_name: wh.warehouse_name,
        sku,
        product_name: productName,
        bucket: "AVAILABLE",
        direction: "OUT",
        doc_type: "GDN",
        doc_id: params.docNumber,
        doc_no: params.gdnNo,
        qty_ea: gdnQty,
        transacted_at: now,
        created_by: params.actionBy,
        remark: `GDN ${params.gdnNo} Stock Out`,
      });
    }
  }
}

export async function applyConsignmentWarehouseStock(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  params: {
    supplier_id: string;
    buyer_id: string;
    order_type: "CO" | "COR";
    doc_number: string;
    note_number: string;
    items: Array<{
      sku?: string;
      product_name?: string;
      qty?: number;
      uom?: string;
      packing?: number | string;
    }>;
    actionBy: string;
    transactedAt?: number;
  }
): Promise<void> {
  // Only HSG Global consignment orders affect HSG Warehouse stock
  if (params.supplier_id !== "HSG") return;

  const [catalogRows, goodsRows, wh] = await Promise.all([
    supabaseQuery<Array<{ id: string; sku: string; product_name?: string }>>(
      env,
      "catalog_products",
      { select: "id,sku,product_name", limit: 5000 }
    ).then((r) => r || []),
    supabaseQuery<Array<{ sku: string; assigned_sku?: string }>>(
      env,
      "consignment_goods",
      {
        select: "sku,assigned_sku",
        filters: { supplier_id: "HSG", buyer_id: params.buyer_id },
        limit: 5000,
      }
    ).then((r) => r || []),
    resolveWarehouseForChannel(env, "B2B"),
  ]);

  const catalogBySku = new Map<string, { id: string; sku: string; product_name: string }>();
  for (const c of catalogRows) {
    const key = String(c.sku || "").trim().toUpperCase();
    if (key) {
      catalogBySku.set(key, {
        id: c.id,
        sku: key,
        product_name: String(c.product_name || key).trim(),
      });
    }
  }

  const assignedMap = new Map<string, string>();
  for (const g of goodsRows) {
    const skuKey = String(g.sku || "").trim().toUpperCase();
    const assigned = String(g.assigned_sku || "").trim().toUpperCase();
    if (skuKey && assigned) assignedMap.set(skuKey, assigned);
  }

  const now = params.transactedAt || Date.now();
  const isReturn = params.order_type === "COR";

  for (const item of params.items || []) {
    const rawSku = String(item.sku || "").trim().toUpperCase();
    if (!rawSku) continue;
    const candidateSku = assignedMap.get(rawSku) || rawSku;
    const catalogMatch = catalogBySku.get(candidateSku) || catalogBySku.get(rawSku);
    // Only adjust warehouse stock for items registered in HSG Global catalog_products
    if (!catalogMatch) continue;

    const qtyEa = resolveLineItemQtyEa(item);
    if (qtyEa <= 0) continue;

    await recordStockMovement(env, {
      warehouse_id: wh.warehouse_id,
      warehouse_name: wh.warehouse_name,
      sku: catalogMatch.sku,
      product_id: catalogMatch.id,
      product_name: catalogMatch.product_name || String(item.product_name || catalogMatch.sku),
      bucket: "AVAILABLE",
      direction: isReturn ? "IN" : "OUT",
      doc_type: isReturn ? "GRTN" : "GDN",
      doc_id: params.doc_number,
      doc_no: params.note_number,
      qty_ea: qtyEa,
      transacted_at: now,
      created_by: params.actionBy,
      remark: isReturn
        ? `Consignment Return ${params.note_number} (${params.doc_number}) Stock In`
        : `Consignment Delivery ${params.note_number} (${params.doc_number}) Stock Out`,
    });
  }
}

export function isTimestampLocked(settings: WarehouseLockSettings, tsMs: number): boolean {
  const cutoff = getLockCutoffMs(settings);
  if (cutoff === null) return false;
  return tsMs < cutoff;
}

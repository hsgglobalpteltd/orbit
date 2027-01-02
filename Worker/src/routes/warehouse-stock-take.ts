import { Hono } from "hono";
import {
  cachedTableMirror,
  invalidateTableCache,
  supabaseQuery,
} from "../lib/supabase";
import {
  getActiveStockBatches,
  getSgDatePrefix,
  getWarehouseLocations,
  normalizeExpiryMonth,
  rebalanceSkuBatchesFromStockTake,
  recordStockMovement,
  parsePackQty,
  WAREHOUSE_BATCHES_KV_KEY,
  WAREHOUSE_SNAPSHOT_KV_KEY,
  type StockSnapshotRow,
} from "../lib/warehouse-ledger";
import type { AppEnv } from "./users";
import { resolveSessionAccount } from "./auth";

export const warehouseStockTakeRoutes = new Hono<AppEnv>();

const LOCK_TTL_MS = 5 * 60 * 1000; // 5 minutes stale lock expiry

export interface StockTakeBatchEntry {
  expiry_month: string;
  qty_ea: number;
}

export interface StockTakeItemRow {
  sku: string;
  product_id: string;
  product_name: string;
  brand: string;
  pack_qty: number;
  image_url?: string;
  single_barcode?: string;
  carton_barcode?: string;
  system_qty_ea: number;
  system_batches: StockTakeBatchEntry[];
  counted_qty_ea: number | null;
  counted_batches: StockTakeBatchEntry[];
  discrepancy_ea: number;
  discrepancy_pct: number;
  reason: string;
  next_plan: string;
  counted_by: string;
  counted_at: number | null;
}

export interface StockTakeParticipant {
  user_id: string;
  name: string;
  joined_at: number;
}

export interface StockTakeLockInfo {
  user_id: string;
  user_name: string;
  locked_at: number;
}

export interface WarehouseStockTakeRow {
  id: string;
  doc_no: string;
  warehouse_id: string;
  warehouse_name: string;
  scope: "FULL" | "PARTIAL";
  status: "Counting" | "Draft" | "Submitted" | "Approved";
  host_user_id: string;
  host_user_name: string;
  participants: StockTakeParticipant[];
  active_locks: Record<string, StockTakeLockInfo>;
  items: StockTakeItemRow[];
  remark: string;
  submitted_by: string;
  submitted_at: number | null;
  approved_by: string;
  approved_at: number | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

function calcDiscrepancy(systemQtyEa: number, countedQtyEa: number | null) {
  const sys = Number(systemQtyEa) || 0;
  if (countedQtyEa === null || countedQtyEa === undefined) {
    return { discrepancy_ea: 0, discrepancy_pct: 0 };
  }
  const cnt = Number(countedQtyEa) || 0;
  const diff = cnt - sys;
  let pct = 0;
  if (sys > 0) {
    pct = Math.round((Math.abs(diff) / sys) * 10000) / 100;
  } else if (diff !== 0) {
    pct = 100;
  }
  return { discrepancy_ea: diff, discrepancy_pct: pct };
}

function pruneStaleLocks(
  rawLocks: Record<string, StockTakeLockInfo> | null | undefined,
  now = Date.now()
): Record<string, StockTakeLockInfo> {
  const out: Record<string, StockTakeLockInfo> = {};
  if (!rawLocks || typeof rawLocks !== "object") return out;
  for (const [sku, lock] of Object.entries(rawLocks)) {
    if (lock && now - (Number(lock.locked_at) || 0) <= LOCK_TTL_MS) {
      out[sku] = lock;
    }
  }
  return out;
}

function isManagerRole(role?: string): boolean {
  const r = String(role || "").trim().toLowerCase();
  return r === "administrator" || r === "director" || r === "manager";
}

async function resolveActor(c: {
  env: AppEnv["Bindings"];
  req: { header: (k: string) => string | undefined };
}): Promise<{ id: string; name: string; role: string }> {
  const authHeader = c.req.header("Authorization");
  if (authHeader) {
    try {
      const acc = await resolveSessionAccount(c.env, authHeader);
      if (acc) {
        return {
          id: String(acc.id || acc.email || acc.name || ""),
          name: String(acc.name || "Admin"),
          role: String(acc.role || ""),
        };
      }
    } catch {
      // ignore
    }
  }
  return { id: "", name: "Admin", role: "" };
}

async function generateStockTakeDocNo(env: AppEnv["Bindings"]): Promise<string> {
  const prefix = getSgDatePrefix("STK");
  const rows =
    (await supabaseQuery<Array<{ doc_no: string }>>(env, "warehouse_stock_takes", {
      select: "doc_no",
      filters: { doc_no: `like.${prefix}*` },
      order: "doc_no.desc",
      limit: 50,
    })) || [];
  let maxSeq = 0;
  for (const r of rows) {
    const val = String(r.doc_no || "");
    if (val.startsWith(prefix)) {
      const tail = val.slice(prefix.length).replace(/^-/, "");
      const n = parseInt(tail, 10);
      if (!Number.isNaN(n) && n > maxSeq) maxSeq = n;
    }
  }
  return `${prefix}-${String(maxSeq + 1).padStart(3, "0")}`;
}

/**
 * Optimistic Compare-And-Swap (CAS) updater for warehouse_stock_takes.
 * Eliminates JSONB lost-update races when multiple users lock or save SKUs simultaneously.
 */
async function patchStockTakeWithCas<TExtra = undefined>(
  env: AppEnv["Bindings"],
  id: string,
  compute: (
    existing: WarehouseStockTakeRow,
    now: number
  ) =>
    | { error: string; status: 400 | 403 | 404 }
    | { skipWrite: true; extra: TExtra; record: WarehouseStockTakeRow }
    | { patch: Record<string, unknown>; extra: TExtra },
  maxAttempts = 6
): Promise<
  | { ok: false; error: string; status: 400 | 403 | 404 | 409 }
  | { ok: true; record: WarehouseStockTakeRow; extra: TExtra }
> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const existing = await supabaseQuery<WarehouseStockTakeRow>(env, "warehouse_stock_takes", {
      filters: { id },
      single: true,
      limit: 1,
    });
    if (!existing) return { ok: false, error: "Stock Take session not found.", status: 404 };

    const prevUpdatedAt = Number(existing.updated_at) || 0;
    const now = Math.max(Date.now(), prevUpdatedAt + 1);
    const result = compute(existing, now);
    if ("error" in result) {
      return { ok: false, error: result.error, status: result.status };
    }
    if ("skipWrite" in result) {
      return { ok: true, record: result.record, extra: result.extra };
    }

    const updated = await supabaseQuery<WarehouseStockTakeRow>(env, "warehouse_stock_takes", {
      method: "PATCH",
      filters: { id, updated_at: String(prevUpdatedAt) },
      body: { ...result.patch, updated_at: now },
      single: true,
    });

    if (updated) {
      return { ok: true, record: updated, extra: result.extra };
    }
    // Concurrent update changed updated_at; retry with fresh state
  }
  return {
    ok: false,
    error: "High concurrency conflict while saving Stock Take. Please tap Save again.",
    status: 409,
  };
}

function sanitizeBatches(raw: unknown): StockTakeBatchEntry[] {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<string, number>();
  for (const entry of raw) {
    const r = (entry || {}) as { expiry_month?: unknown; qty_ea?: unknown };
    const qty = Math.max(0, Number(r.qty_ea) || 0);
    const exp = normalizeExpiryMonth(r.expiry_month);
    if (qty > 0) {
      merged.set(exp, (merged.get(exp) || 0) + qty);
    }
  }
  return Array.from(merged.entries())
    .map(([expiry_month, qty_ea]) => ({ expiry_month, qty_ea }))
    .sort((a, b) => {
      if (a.expiry_month && b.expiry_month) return a.expiry_month.localeCompare(b.expiry_month);
      if (a.expiry_month) return -1;
      if (b.expiry_month) return 1;
      return 0;
    });
}

// GET /api/warehouse/stock-takes
warehouseStockTakeRoutes.get("/", async (c) => {
  const warehouseId = (c.req.query("warehouse_id") || "").trim();
  const status = (c.req.query("status") || "").trim();
  const filters: Record<string, string> = {};
  if (warehouseId && warehouseId !== "ALL") filters.warehouse_id = warehouseId;
  if (status && status !== "ALL") filters.status = status;

  const rows =
    (await supabaseQuery<WarehouseStockTakeRow[]>(c.env, "warehouse_stock_takes", {
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      order: "created_at.desc",
      limit: 200,
    })) || [];

  const now = Date.now();
  const cleaned = rows.map((r) => ({
    ...r,
    active_locks: pruneStaleLocks(r.active_locks, now),
  }));

  return c.json({ records: cleaned });
});

// GET /api/warehouse/stock-takes/:id
warehouseStockTakeRoutes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const row = await supabaseQuery<WarehouseStockTakeRow>(c.env, "warehouse_stock_takes", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!row) return c.json({ error: "Stock Take session not found." }, 404);
  return c.json({
    record: {
      ...row,
      active_locks: pruneStaleLocks(row.active_locks),
    },
  });
});

// POST /api/warehouse/stock-takes (Start Counting / Create Stock Take)
warehouseStockTakeRoutes.post("/", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    warehouse_id?: string;
    scope?: "FULL" | "PARTIAL";
    remark?: string;
    status?: "Counting" | "Draft";
    skus?: string[];
  };

  const actor = await resolveActor(c);
  const now = Date.now();
  const locs = await getWarehouseLocations(c.env);
  const whId = String(body.warehouse_id || locs[0]?.id || "WH-MAIN").trim() || "WH-MAIN";
  const whName = locs.find((l) => l.id === whId)?.name || whId;
  const scope: "FULL" | "PARTIAL" =
    String(body.scope || "FULL").toUpperCase() === "PARTIAL" ? "PARTIAL" : "FULL";
  const initialStatus: "Counting" | "Draft" = body.status === "Draft" ? "Draft" : "Counting";

  const [catalogProducts, snapshots, batches] = await Promise.all([
    cachedTableMirror<
      Array<{
        id: string;
        sku: string;
        product_name: string;
        brand?: string;
        uom?: string;
        pack_size?: string;
        image_url?: string;
        single_barcode?: string;
        carton_barcode?: string;
        status?: string;
      }>
    >(c.env, "catalog_products", async () => {
      return (
        (await supabaseQuery<
          Array<{
            id: string;
            sku: string;
            product_name: string;
            brand?: string;
            uom?: string;
            pack_size?: string;
            image_url?: string;
            single_barcode?: string;
            carton_barcode?: string;
            status?: string;
          }>
        >(c.env, "catalog_products", {
          order: "brand.asc,product_name.asc",
          limit: 5000,
        })) || []
      );
    }),
    supabaseQuery<StockSnapshotRow[]>(c.env, "warehouse_stock_snapshot", {
      filters: { warehouse_id: whId },
      limit: 10000,
    }).then((r) => r || []),
    getActiveStockBatches(c.env, whId),
  ]);

  const snapBySku = new Map<string, StockSnapshotRow>();
  for (const s of snapshots) {
    snapBySku.set(s.sku, s);
  }

  const batchesBySku = new Map<string, Map<string, number>>();
  for (const b of batches) {
    const skuMap = batchesBySku.get(b.sku) || new Map<string, number>();
    const exp = normalizeExpiryMonth(b.expiry_month);
    skuMap.set(exp, (skuMap.get(exp) || 0) + (Number(b.qty_remaining_ea) || 0));
    batchesBySku.set(b.sku, skuMap);
  }

  const activeProducts = catalogProducts.filter(
    (p) => String(p.status || "").trim().toLowerCase() === "active"
  );
  const skuFilterSet =
    Array.isArray(body.skus) && body.skus.length > 0
      ? new Set(body.skus.map((s) => String(s || "").trim()))
      : null;

  const items: StockTakeItemRow[] = activeProducts
    .filter((p) => !skuFilterSet || skuFilterSet.has(p.sku))
    .map((p) => {
      const snap = snapBySku.get(p.sku);
      const sysQty = Number(snap?.available_qty_ea) || 0;
      const bMap = batchesBySku.get(p.sku);
      const sysBatches: StockTakeBatchEntry[] = bMap
        ? Array.from(bMap.entries())
            .filter(([, q]) => q > 0)
            .map(([expiry_month, qty_ea]) => ({ expiry_month, qty_ea }))
            .sort((a, b) => {
              if (a.expiry_month && b.expiry_month)
                return a.expiry_month.localeCompare(b.expiry_month);
              if (a.expiry_month) return -1;
              if (b.expiry_month) return 1;
              return 0;
            })
        : [];
      return {
        sku: p.sku,
        product_id: p.id || "",
        product_name: p.product_name || p.sku,
        brand: p.brand || "Unbranded",
        pack_qty: parsePackQty(p.pack_size, p.uom),
        image_url: p.image_url || "",
        single_barcode: p.single_barcode || "",
        carton_barcode: p.carton_barcode || "",
        system_qty_ea: sysQty,
        system_batches: sysBatches,
        counted_qty_ea: null,
        counted_batches: [],
        discrepancy_ea: 0,
        discrepancy_pct: 0,
        reason: "",
        next_plan: "",
        counted_by: "",
        counted_at: null,
      };
    });

  const docNo = await generateStockTakeDocNo(c.env);
  const id = `STK-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

  const record: WarehouseStockTakeRow = {
    id,
    doc_no: docNo,
    warehouse_id: whId,
    warehouse_name: whName,
    scope,
    status: initialStatus,
    host_user_id: actor.id || actor.name,
    host_user_name: actor.name,
    participants: [
      {
        user_id: actor.id || actor.name,
        name: actor.name,
        joined_at: now,
      },
    ],
    active_locks: {},
    items,
    remark: String(body.remark || "").trim(),
    submitted_by: "",
    submitted_at: null,
    approved_by: "",
    approved_at: null,
    created_by: actor.name,
    created_at: now,
    updated_at: now,
  };

  await supabaseQuery(c.env, "warehouse_stock_takes", { method: "POST", body: record });
  return c.json({ ok: true, record }, 201);
});

// POST /api/warehouse/stock-takes/:id/join (Count Together with Host)
warehouseStockTakeRoutes.post("/:id/join", async (c) => {
  const id = c.req.param("id");
  const actor = await resolveActor(c);
  const actorKey = actor.id || actor.name;

  const res = await patchStockTakeWithCas(c.env, id, (existing, now) => {
    if (existing.status !== "Counting" && existing.status !== "Draft") {
      return { error: "This Stock Take session is no longer open for counting.", status: 400 };
    }
    const participants = Array.isArray(existing.participants) ? [...existing.participants] : [];
    if (participants.some((p) => p.user_id === actorKey || p.name === actor.name)) {
      return { skipWrite: true, record: existing, extra: undefined };
    }
    participants.push({ user_id: actorKey, name: actor.name, joined_at: now });
    return { patch: { participants }, extra: undefined };
  });

  if (!res.ok) return c.json({ error: res.error }, res.status);
  return c.json({ ok: true, record: res.record });
});

// POST /api/warehouse/stock-takes/:id/lock (Live SKU Counting Presence)
warehouseStockTakeRoutes.post("/:id/lock", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    sku?: string;
    action?: "lock" | "unlock";
  };
  const sku = String(body.sku || "").trim();
  const action = body.action === "unlock" ? "unlock" : "lock";
  if (action === "lock" && !sku) {
    return c.json({ error: "SKU is required to lock." }, 400);
  }

  const actor = await resolveActor(c);
  const actorKey = actor.id || actor.name;

  const res = await patchStockTakeWithCas<{
    locked_by_other: boolean;
    locked_by?: StockTakeLockInfo;
    active_locks: Record<string, StockTakeLockInfo>;
  }>(c.env, id, (existing, now) => {
    const locks = pruneStaleLocks(existing.active_locks, now);
    if (action === "unlock") {
      if (sku) {
        if (locks[sku]?.user_id === actorKey || locks[sku]?.user_name === actor.name) {
          delete locks[sku];
        }
      } else {
        for (const [k, v] of Object.entries(locks)) {
          if (v.user_id === actorKey || v.user_name === actor.name) {
            delete locks[k];
          }
        }
      }
      return {
        patch: { active_locks: locks },
        extra: { locked_by_other: false, active_locks: locks },
      };
    }

    for (const [k, v] of Object.entries(locks)) {
      if (k !== sku && (v.user_id === actorKey || v.user_name === actor.name)) {
        delete locks[k];
      }
    }
    const existingLock = locks[sku];
    if (
      existingLock &&
      existingLock.user_id !== actorKey &&
      existingLock.user_name !== actor.name
    ) {
      return {
        skipWrite: true,
        record: existing,
        extra: { locked_by_other: true, locked_by: existingLock, active_locks: locks },
      };
    }
    locks[sku] = {
      user_id: actorKey,
      user_name: actor.name,
      locked_at: now,
    };
    return {
      patch: { active_locks: locks },
      extra: { locked_by_other: false, active_locks: locks },
    };
  });

  if (!res.ok) return c.json({ error: res.error }, res.status);
  return c.json({
    ok: true,
    locked_by_other: res.extra.locked_by_other,
    ...(res.extra.locked_by ? { locked_by: res.extra.locked_by } : {}),
    active_locks: res.extra.active_locks,
  });
});

// PATCH /api/warehouse/stock-takes/:id/item (Save SKU Count & Multi-Expiry Batches)
warehouseStockTakeRoutes.patch("/:id/item", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    sku?: string;
    counted_batches?: StockTakeBatchEntry[];
    counted_qty_ea?: number | null;
    reason?: string;
    next_plan?: string;
    release_lock?: boolean;
  };
  const sku = String(body.sku || "").trim();
  if (!sku) return c.json({ error: "SKU is required." }, 400);

  const actor = await resolveActor(c);
  const actorKey = actor.id || actor.name;
  const hasBatchPayload = Array.isArray(body.counted_batches);

  const res = await patchStockTakeWithCas<{ item: StockTakeItemRow }>(c.env, id, (existing, now) => {
    if (existing.status === "Approved") {
      return { error: "Approved Stock Take cannot be edited.", status: 403 };
    }
    const items = Array.isArray(existing.items) ? [...existing.items] : [];
    const idx = items.findIndex((it) => it.sku === sku);
    if (idx < 0) return { error: `SKU ${sku} not found in this Stock Take.`, status: 404 };

    const current = items[idx];
    const cleanBatches = hasBatchPayload
      ? sanitizeBatches(body.counted_batches)
      : current.counted_batches || [];

    let nextCountedQty: number | null;
    if (hasBatchPayload) {
      nextCountedQty = cleanBatches.reduce((sum, b) => sum + (Number(b.qty_ea) || 0), 0);
    } else if (body.counted_qty_ea !== undefined) {
      nextCountedQty =
        body.counted_qty_ea === null ? null : Math.max(0, Number(body.counted_qty_ea) || 0);
    } else {
      nextCountedQty = current.counted_qty_ea;
    }

    const { discrepancy_ea, discrepancy_pct } = calcDiscrepancy(
      current.system_qty_ea,
      nextCountedQty
    );

    const updatedItem: StockTakeItemRow = {
      ...current,
      counted_qty_ea: nextCountedQty,
      counted_batches:
        nextCountedQty !== null && cleanBatches.length === 0 && nextCountedQty > 0
          ? [{ expiry_month: "", qty_ea: nextCountedQty }]
          : cleanBatches,
      discrepancy_ea,
      discrepancy_pct,
      reason: body.reason !== undefined ? String(body.reason).trim() : current.reason || "",
      next_plan:
        body.next_plan !== undefined ? String(body.next_plan).trim() : current.next_plan || "",
      counted_by: nextCountedQty !== null ? actor.name : current.counted_by,
      counted_at: nextCountedQty !== null ? now : current.counted_at,
    };
    items[idx] = updatedItem;

    const participants = Array.isArray(existing.participants) ? [...existing.participants] : [];
    if (!participants.some((p) => p.user_id === actorKey || p.name === actor.name)) {
      participants.push({ user_id: actorKey, name: actor.name, joined_at: now });
    }
    const locks = pruneStaleLocks(existing.active_locks, now);
    if (body.release_lock !== false) {
      if (locks[sku]?.user_id === actorKey || locks[sku]?.user_name === actor.name) {
        delete locks[sku];
      }
    }

    return {
      patch: { items, participants, active_locks: locks },
      extra: { item: updatedItem },
    };
  });

  if (!res.ok) return c.json({ error: res.error }, res.status);
  return c.json({ ok: true, item: res.extra.item, record: res.record });
});

// PATCH /api/warehouse/stock-takes/:id (OP Bulk Edit Remark / Reason / Next Plan / Items)
warehouseStockTakeRoutes.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<WarehouseStockTakeRow>(c.env, "warehouse_stock_takes", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!existing) return c.json({ error: "Stock Take session not found." }, 404);
  if (existing.status === "Approved") {
    return c.json({ error: "Approved Stock Take cannot be edited." }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    remark?: string;
    items?: Array<{
      sku: string;
      counted_qty_ea?: number | null;
      counted_batches?: StockTakeBatchEntry[];
      reason?: string;
      next_plan?: string;
    }>;
  };

  const actor = await resolveActor(c);
  const now = Date.now();
  const nextItems = Array.isArray(existing.items) ? [...existing.items] : [];

  if (Array.isArray(body.items)) {
    const patchMap = new Map(body.items.map((it) => [it.sku, it]));
    for (let i = 0; i < nextItems.length; i++) {
      const cur = nextItems[i];
      const patch = patchMap.get(cur.sku);
      if (!patch) continue;

      const hasBatches = Array.isArray(patch.counted_batches);
      const cleanBatches = hasBatches
        ? sanitizeBatches(patch.counted_batches)
        : cur.counted_batches || [];
      let nextQty = cur.counted_qty_ea;
      if (hasBatches) {
        nextQty = cleanBatches.reduce((sum, b) => sum + (Number(b.qty_ea) || 0), 0);
      } else if (patch.counted_qty_ea !== undefined) {
        nextQty =
          patch.counted_qty_ea === null ? null : Math.max(0, Number(patch.counted_qty_ea) || 0);
      }
      const { discrepancy_ea, discrepancy_pct } = calcDiscrepancy(cur.system_qty_ea, nextQty);
      nextItems[i] = {
        ...cur,
        counted_qty_ea: nextQty,
        counted_batches:
          nextQty !== null && cleanBatches.length === 0 && nextQty > 0
            ? [{ expiry_month: "", qty_ea: nextQty }]
            : cleanBatches,
        discrepancy_ea,
        discrepancy_pct,
        reason: patch.reason !== undefined ? String(patch.reason).trim() : cur.reason || "",
        next_plan:
          patch.next_plan !== undefined ? String(patch.next_plan).trim() : cur.next_plan || "",
        counted_by:
          nextQty !== null && nextQty !== cur.counted_qty_ea ? actor.name : cur.counted_by,
        counted_at:
          nextQty !== null && nextQty !== cur.counted_qty_ea ? now : cur.counted_at,
      };
    }
  }

  const updated = await supabaseQuery<WarehouseStockTakeRow>(c.env, "warehouse_stock_takes", {
    method: "PATCH",
    filters: { id },
    body: {
      remark: body.remark !== undefined ? String(body.remark).trim() : existing.remark,
      items: nextItems,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ ok: true, record: updated });
});

// POST /api/warehouse/stock-takes/:id/submit (Host-Only Final Submission)
warehouseStockTakeRoutes.post("/:id/submit", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<WarehouseStockTakeRow>(c.env, "warehouse_stock_takes", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!existing) return c.json({ error: "Stock Take session not found." }, 404);
  if (existing.status === "Approved") {
    return c.json({ error: "Stock Take is already approved." }, 400);
  }
  if (existing.status === "Submitted") {
    return c.json({ error: "Stock Take is already submitted." }, 400);
  }

  const actor = await resolveActor(c);
  const actorKey = actor.id || actor.name;

  // Host-only enforcement: Only the host who started the counting session can perform Final Submission
  if (
    existing.host_user_id &&
    actorKey !== existing.host_user_id &&
    actor.name !== existing.host_user_name
  ) {
    return c.json(
      {
        error: `Only the session host (${existing.host_user_name || existing.host_user_id}) can perform the Final Submission.`,
      },
      403
    );
  }

  const items = Array.isArray(existing.items) ? existing.items : [];
  const countedItems = items.filter((it) => it.counted_qty_ea !== null);
  if (countedItems.length === 0) {
    return c.json({ error: "Count at least one SKU before submitting the Stock Take." }, 400);
  }

  const now = Date.now();
  const updated = await supabaseQuery<WarehouseStockTakeRow>(c.env, "warehouse_stock_takes", {
    method: "PATCH",
    filters: { id },
    body: {
      status: "Submitted",
      active_locks: {},
      submitted_by: actor.name,
      submitted_at: now,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ ok: true, record: updated });
});

// POST /api/warehouse/stock-takes/:id/approve (Manager Approval, >3% Check, Batch Rebalancing)
warehouseStockTakeRoutes.post("/:id/approve", async (c) => {
  const id = c.req.param("id");
  const actor = await resolveActor(c);
  if (!isManagerRole(actor.role)) {
    return c.json(
      { error: "Only Manager, Director, or Administrator can approve Stock Takes." },
      403
    );
  }

  const existing = await supabaseQuery<WarehouseStockTakeRow>(c.env, "warehouse_stock_takes", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!existing) return c.json({ error: "Stock Take session not found." }, 404);
  if (existing.status === "Approved") {
    return c.json({ error: "Stock Take is already approved." }, 400);
  }

  const items = Array.isArray(existing.items) ? existing.items : [];
  const countedItems = items.filter((it) => it.counted_qty_ea !== null);
  if (countedItems.length === 0) {
    return c.json({ error: "No counted SKUs to approve." }, 400);
  }

  // Enforce > 3% discrepancy Reason & Next Plan requirement
  const missingExplanation: string[] = [];
  for (const it of countedItems) {
    const { discrepancy_pct } = calcDiscrepancy(it.system_qty_ea, it.counted_qty_ea);
    if (discrepancy_pct > 3) {
      if (!String(it.reason || "").trim() || !String(it.next_plan || "").trim()) {
        missingExplanation.push(`${it.sku} (${discrepancy_pct}%)`);
      }
    }
  }
  if (missingExplanation.length > 0) {
    return c.json(
      {
        error: `Items exceeding 3% discrepancy require both Reason and Next Plan before approval: ${missingExplanation.join(", ")}`,
        missing_skus: missingExplanation,
      },
      400
    );
  }

  const now = Date.now();
  let adjustedCount = 0;
  let rebalancedCount = 0;

  for (const it of countedItems) {
    const countedQty = Math.max(0, Number(it.counted_qty_ea) || 0);
    const diff = countedQty - (Number(it.system_qty_ea) || 0);
    const targetBatches =
      Array.isArray(it.counted_batches) && it.counted_batches.length > 0
        ? it.counted_batches
        : countedQty > 0
          ? [{ expiry_month: "", qty_ea: countedQty }]
          : [];

    // Always rebalance active warehouse_stock_batches to physical counted expiry batches
    // (even when total SKU variance is 0 EA)
    await rebalanceSkuBatchesFromStockTake(c.env, {
      warehouse_id: existing.warehouse_id,
      warehouse_name: existing.warehouse_name,
      sku: it.sku,
      product_id: it.product_id,
      product_name: it.product_name,
      counted_batches: targetBatches,
      doc_no: existing.doc_no,
      actor: actor.name,
      now,
    });
    rebalancedCount++;

    // Post ADJUST_UP / ADJUST_DOWN ledger movement ONLY when total SKU quantity changed
    if (diff !== 0) {
      const docType = diff > 0 ? "ADJUST_UP" : "ADJUST_DOWN";
      await recordStockMovement(c.env, {
        warehouse_id: existing.warehouse_id,
        warehouse_name: existing.warehouse_name,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: diff > 0 ? "IN" : "OUT",
        doc_type: docType,
        doc_id: existing.id,
        doc_no: existing.doc_no,
        qty_ea: Math.abs(diff),
        transacted_at: now,
        created_by: actor.name,
        remark: `Stock Take ${existing.doc_no}${it.reason ? ` — ${it.reason}` : ""}`,
        skip_batch_sync: true,
      });
      adjustedCount++;
    }
  }

  const updated = await supabaseQuery<WarehouseStockTakeRow>(c.env, "warehouse_stock_takes", {
    method: "PATCH",
    filters: { id },
    body: {
      status: "Approved",
      active_locks: {},
      approved_by: actor.name,
      approved_at: now,
      updated_at: now,
    },
    single: true,
  });

  if (c.env.CACHE_KV) {
    await invalidateTableCache(c.env, WAREHOUSE_SNAPSHOT_KV_KEY, WAREHOUSE_BATCHES_KV_KEY);
  }

  return c.json({
    ok: true,
    record: updated,
    rebalanced_skus: rebalancedCount,
    adjusted_skus: adjustedCount,
  });
});

// DELETE /api/warehouse/stock-takes/:id
warehouseStockTakeRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<WarehouseStockTakeRow>(c.env, "warehouse_stock_takes", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!existing) return c.json({ error: "Stock Take session not found." }, 404);
  if (existing.status === "Approved") {
    return c.json({ error: "Approved Stock Take cannot be deleted." }, 403);
  }
  const actor = await resolveActor(c);
  const actorKey = actor.id || actor.name;
  if (
    !isManagerRole(actor.role) &&
    actorKey !== existing.host_user_id &&
    actor.name !== existing.host_user_name
  ) {
    return c.json({ error: "Only the host or a Manager can delete this Stock Take." }, 403);
  }

  await supabaseQuery(c.env, "warehouse_stock_takes", {
    method: "DELETE",
    filters: { id },
  });
  return c.json({ ok: true, deleted_id: id });
});

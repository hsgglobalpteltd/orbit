import { Hono } from "hono";
import { supabaseQuery } from "../lib/supabase";
import {
  getLockCutoffMs,
  getWarehouseLocations,
  getWarehouseLockSettings,
  isTimestampLocked,
  moveBetweenBuckets,
  recalculateWarehouseSnapshot,
  recordStockMovement,
  sumQtyEaBySku,
  validateStockAvailability,
  type WarehouseLockSettings,
} from "../lib/warehouse-ledger";
import type { AppEnv } from "./users";
import { resolveSessionAccount } from "./auth";

export const warehouseTxRoutes = new Hono<AppEnv>();

export interface WarehouseTxItem {
  sku: string;
  product_id?: string;
  product_name?: string;
  qty_ea: number;
  unit_price_ea?: number;
}

export interface WarehouseTransactionRow {
  id: string;
  doc_no: string;
  tx_type: string;
  warehouse_id: string;
  warehouse_name: string;
  to_warehouse_id: string;
  to_warehouse_name: string;
  so_id: string;
  grtn_number: string;
  reason: string;
  remark: string;
  items: WarehouseTxItem[];
  photos: string[];
  million_ref: string;
  is_sealed: boolean;
  sealed_at: number | null;
  sealed_by: string;
  total_qty_ea: number;
  tx_date: number;
  created_by: string;
  created_at: number;
  updated_at: number;
}

async function getActorName(c: {
  env: AppEnv["Bindings"];
  req: { header: (k: string) => string | undefined };
}): Promise<string> {
  const authHeader = c.req.header("Authorization");
  if (authHeader) {
    try {
      const acc = await resolveSessionAccount(c.env, authHeader);
      if (acc?.name) return acc.name;
    } catch {
      // ignore
    }
  }
  return "Admin";
}

// ==================== PERIOD LOCK SETTINGS ====================
warehouseTxRoutes.get("/lock-settings", async (c) => {
  const settings = await getWarehouseLockSettings(c.env);
  const cutoffMs = getLockCutoffMs(settings);
  return c.json({ settings, lock_cutoff_ms: cutoffMs });
});

warehouseTxRoutes.patch("/lock-settings", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Partial<WarehouseLockSettings>;
  const current = await getWarehouseLockSettings(c.env);
  const actor = await getActorName(c);
  const now = Date.now();

  const patch = {
    lock_enabled:
      typeof body.lock_enabled === "boolean" ? body.lock_enabled : current.lock_enabled,
    lock_mode:
      body.lock_mode === "custom_date" || body.lock_mode === "3_months"
        ? body.lock_mode
        : current.lock_mode,
    lock_before_date:
      typeof body.lock_before_date === "string"
        ? body.lock_before_date.trim()
        : current.lock_before_date,
    updated_by: actor,
    updated_at: now,
  };

  const updated = await supabaseQuery<WarehouseLockSettings>(c.env, "warehouse_settings", {
    method: "PATCH",
    filters: { id: "default" },
    body: patch,
    single: true,
  });

  const finalSettings = updated || { ...current, ...patch };
  return c.json({
    ok: true,
    settings: finalSettings,
    lock_cutoff_ms: getLockCutoffMs(finalSettings),
  });
});

// ==================== MANAGE STOCK TRANSACTIONS ====================
warehouseTxRoutes.get("/transactions", async (c) => {
  const warehouseId = (c.req.query("warehouse_id") || "").trim();
  const filters: Record<string, string> = {};
  if (warehouseId && warehouseId !== "ALL") filters.warehouse_id = warehouseId;

  const [rows, settings] = await Promise.all([
    supabaseQuery<WarehouseTransactionRow[]>(c.env, "warehouse_transactions", {
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      order: "tx_date.desc,created_at.desc",
      limit: 500,
    }),
    getWarehouseLockSettings(c.env),
  ]);

  return c.json({
    records: rows || [],
    lock_settings: settings,
    lock_cutoff_ms: getLockCutoffMs(settings),
  });
});

async function clearTransactionLedgerAndRecalc(
  env: AppEnv["Bindings"],
  tx: WarehouseTransactionRow
): Promise<void> {
  const affectedPairs = new Set<string>();
  for (const it of tx.items || []) {
    if (!it.sku) continue;
    affectedPairs.add(`${tx.warehouse_id || "WH-MAIN"}::${it.sku}`);
    if (tx.to_warehouse_id) {
      affectedPairs.add(`${tx.to_warehouse_id}::${it.sku}`);
    }
  }

  // Delete ledger entries tied to this transaction
  await supabaseQuery(env, "warehouse_stock_ledger", {
    method: "DELETE",
    filters: { tx_id: tx.id },
  });

  // Delete linked dispose records if this was a Dispose transaction
  if (tx.tx_type === "OUT_WAREHOUSE" || tx.tx_type === "OUT_QUARANTINE") {
    await supabaseQuery(env, "warehouse_dispose_records", {
      method: "DELETE",
      filters: { dispose_no: tx.doc_no },
    });
  }

  for (const pair of affectedPairs) {
    const [whId, sku] = pair.split("::");
    await recalculateWarehouseSnapshot(env, whId, sku);
  }
}

warehouseTxRoutes.patch("/transactions/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<WarehouseTransactionRow>(c.env, "warehouse_transactions", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!existing) return c.json({ error: "Transaction not found." }, 404);
  if (existing.is_sealed) {
    return c.json(
      { error: `This SMV is already sealed under ${existing.million_ref} and cannot be edited.` },
      403
    );
  }

  const settings = await getWarehouseLockSettings(c.env);
  if (isTimestampLocked(settings, Number(existing.tx_date) || 0)) {
    return c.json(
      { error: "This transaction is in a locked period and cannot be edited." },
      403
    );
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    items?: WarehouseTxItem[];
    remark?: string;
    reason?: string;
  };
  const nextItems = Array.isArray(body.items)
    ? body.items.filter((it) => it.sku && (Number(it.qty_ea) || 0) >= 0)
    : existing.items || [];
  if (nextItems.length === 0) {
    return c.json({ error: "At least one item is required." }, 400);
  }

  const actor = await getActorName(c);
  const now = Date.now();
  const ts = Number(existing.tx_date) || now;
  const remark = body.remark !== undefined ? String(body.remark) : existing.remark;
  const reason = body.reason !== undefined ? String(body.reason) : existing.reason;

  // Validate stock availability before reversing/re-posting outbound/transfer/GRTN-in edits
  if (
    existing.tx_type === "TRANSFER" ||
    existing.tx_type === "OUT_WAREHOUSE" ||
    existing.tx_type === "ADJUST_DOWN" ||
    existing.tx_type === "IN_GRTN" ||
    existing.tx_type === "OUT_QUARANTINE"
  ) {
    const bucket =
      existing.tx_type === "IN_GRTN" || existing.tx_type === "OUT_QUARANTINE"
        ? "QUARANTINE"
        : "AVAILABLE";
    const check = await validateStockAvailability(c.env, {
      warehouse_id: existing.warehouse_id,
      bucket,
      requiredBySku: sumQtyEaBySku(nextItems),
      creditBackBySku: sumQtyEaBySku(existing.items || []),
      actionLabel: `Edit ${existing.doc_no}`,
    });
    if (!check.ok) return c.json({ error: check.error, insufficient_items: check.insufficient }, 400);
  }

  // 1. Reverse old ledger entries & recalculate snapshots
  await clearTransactionLedgerAndRecalc(c.env, existing);

  // 2. Re-post updated items with same tx.id & doc_no
  const locs = await getWarehouseLocations(c.env);
  const whName = locs.find((l) => l.id === existing.warehouse_id)?.name || existing.warehouse_name;
  const toWhName = existing.to_warehouse_id
    ? locs.find((l) => l.id === existing.to_warehouse_id)?.name || existing.to_warehouse_name
    : "";

  for (const it of nextItems) {
    const qty = Number(it.qty_ea) || 0;
    if (existing.tx_type === "START_QTY") {
      await recordStockMovement(c.env, {
        warehouse_id: existing.warehouse_id,
        warehouse_name: whName,
        tx_id: existing.id,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: "IN",
        doc_type: "START_QTY",
        doc_no: existing.doc_no,
        qty_ea: qty,
        transacted_at: ts,
        created_by: actor,
        remark: remark || "Start Quantity updated",
      });
    } else if (existing.tx_type === "TRANSFER") {
      await recordStockMovement(c.env, {
        warehouse_id: existing.warehouse_id,
        warehouse_name: whName,
        tx_id: existing.id,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: "OUT",
        doc_type: "TRANSFER_OUT",
        doc_no: existing.doc_no,
        qty_ea: qty,
        transacted_at: ts,
        created_by: actor,
        remark: remark || `Transfer to ${toWhName}`,
      });
      await recordStockMovement(c.env, {
        warehouse_id: existing.to_warehouse_id,
        warehouse_name: toWhName,
        tx_id: existing.id,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: "IN",
        doc_type: "TRANSFER_IN",
        doc_no: existing.doc_no,
        qty_ea: qty,
        transacted_at: ts + 1,
        created_by: actor,
        remark: remark || `Transfer from ${whName}`,
      });
    } else if (existing.tx_type === "IN_GRTN") {
      await moveBetweenBuckets(c.env, {
        warehouse_id: existing.warehouse_id,
        warehouse_name: whName,
        tx_id: existing.id,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        fromBucket: "QUARANTINE",
        toBucket: "AVAILABLE",
        doc_type: "GRTN_IN",
        doc_no: existing.doc_no,
        qty_ea: qty,
        transacted_at: ts,
        created_by: actor,
        remark: remark || `Stock In from GRTN ${existing.doc_no}`,
      });
    } else if (existing.tx_type === "OUT_WAREHOUSE" || existing.tx_type === "OUT_QUARANTINE") {
      const bucket = existing.tx_type === "OUT_QUARANTINE" ? "QUARANTINE" : "AVAILABLE";
      const dspId = `DSP-${now}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      await supabaseQuery(c.env, "warehouse_dispose_records", {
        method: "POST",
        body: {
          id: dspId,
          dispose_no: existing.doc_no,
          warehouse_id: existing.warehouse_id,
          warehouse_name: whName,
          sku: it.sku,
          product_name: it.product_name || it.sku,
          source_bucket: bucket,
          source_doc_no: bucket === "QUARANTINE" ? existing.grtn_number : "",
          qty_ea: qty,
          reason: reason || "Damaged",
          remark,
          disposed_at: ts,
          created_by: actor,
        },
      });
      await recordStockMovement(c.env, {
        warehouse_id: existing.warehouse_id,
        warehouse_name: whName,
        tx_id: existing.id,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket,
        direction: "OUT",
        doc_type: "DISPOSE",
        doc_id: dspId,
        doc_no: existing.doc_no,
        qty_ea: qty,
        transacted_at: ts,
        created_by: actor,
        remark: remark || `Dispose (${bucket}): ${reason}`,
      });
    } else if (existing.tx_type === "ADJUST_UP" || existing.tx_type === "ADJUST_DOWN") {
      await recordStockMovement(c.env, {
        warehouse_id: existing.warehouse_id,
        warehouse_name: whName,
        tx_id: existing.id,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: existing.tx_type === "ADJUST_UP" ? "IN" : "OUT",
        doc_type: existing.tx_type,
        doc_no: existing.doc_no,
        qty_ea: qty,
        transacted_at: ts,
        created_by: actor,
        remark,
      });
    } else if (existing.tx_type === "IN_SO") {
      await recordStockMovement(c.env, {
        warehouse_id: existing.warehouse_id,
        warehouse_name: whName,
        tx_id: existing.id,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: "IN",
        doc_type: "SO_GRN",
        doc_id: existing.so_id,
        doc_no: existing.doc_no,
        qty_ea: qty,
        unit_price_ea: it.unit_price_ea,
        transacted_at: ts,
        created_by: actor,
        remark,
      });
    }
  }

  const totalQtyEa = nextItems.reduce((sum, it) => sum + (Number(it.qty_ea) || 0), 0);
  const updated = await supabaseQuery<WarehouseTransactionRow>(c.env, "warehouse_transactions", {
    method: "PATCH",
    filters: { id },
    body: {
      items: nextItems,
      total_qty_ea: totalQtyEa,
      remark,
      reason,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ ok: true, transaction: updated });
});

warehouseTxRoutes.delete("/transactions/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<WarehouseTransactionRow>(c.env, "warehouse_transactions", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!existing) return c.json({ error: "Transaction not found." }, 404);
  if (existing.is_sealed) {
    return c.json(
      { error: `This SMV is already sealed under ${existing.million_ref} and cannot be edited.` },
      403
    );
  }

  const settings = await getWarehouseLockSettings(c.env);
  if (isTimestampLocked(settings, Number(existing.tx_date) || 0)) {
    return c.json(
      { error: "This transaction is in a locked period and cannot be deleted." },
      403
    );
  }

  await clearTransactionLedgerAndRecalc(c.env, existing);
  await supabaseQuery(c.env, "warehouse_transactions", {
    method: "DELETE",
    filters: { id },
  });

  return c.json({ ok: true, deleted_id: id });
});

// ==================== SEAL 1 OR MANY SMVs UNDER 1 MILLION REF (SI) ====================
warehouseTxRoutes.post("/transactions/seal", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    ids?: string[];
    million_ref?: string;
  };
  const ids = Array.isArray(body.ids)
    ? Array.from(new Set(body.ids.map((s) => String(s || "").trim()).filter(Boolean)))
    : [];
  const millionRef = String(body.million_ref || "").trim();

  if (ids.length === 0) return c.json({ error: "Select at least 1 SMV to seal." }, 400);
  if (!millionRef) return c.json({ error: "Million Ref (SI) number is required." }, 400);

  const selected: WarehouseTransactionRow[] = [];
  for (const id of ids) {
    const row = await supabaseQuery<WarehouseTransactionRow>(c.env, "warehouse_transactions", {
      filters: { id },
      single: true,
      limit: 1,
    });
    if (!row) return c.json({ error: `SMV ${id} not found.` }, 404);
    if (row.is_sealed) {
      return c.json({ error: `${row.doc_no} is already sealed under ${row.million_ref}.` }, 400);
    }
    selected.push(row);
  }

  const first = selected[0];
  for (const row of selected) {
    if (row.tx_type !== first.tx_type) {
      return c.json({ error: "All selected SMVs must have the same movement type." }, 400);
    }
    if (row.warehouse_id !== first.warehouse_id || row.to_warehouse_id !== first.to_warehouse_id) {
      return c.json({ error: "All selected SMVs must be for the same warehouse." }, 400);
    }
  }

  const actor = await getActorName(c);
  const now = Date.now();
  for (const row of selected) {
    await supabaseQuery(c.env, "warehouse_transactions", {
      method: "PATCH",
      filters: { id: row.id },
      body: {
        million_ref: millionRef,
        is_sealed: true,
        sealed_at: now,
        sealed_by: actor,
        updated_at: now,
      },
    });
  }

  return c.json({ ok: true, million_ref: millionRef, sealed_count: selected.length });
});

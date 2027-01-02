import { Hono } from "hono";
import { invalidateTableCache, supabaseQuery } from "../lib/supabase";
import {
  getLockCutoffMs,
  getWarehouseLocations,
  getWarehouseLockSettings,
  isTimestampLocked,
  moveBetweenBuckets,
  recalculateWarehouseBatches,
  recalculateWarehouseSnapshot,
  recordStockMovement,
  sumQtyEaBySku,
  validateStockAvailability,
  WAREHOUSE_BATCHES_KV_KEY,
  type ExpiryBatchInput,
  type WarehouseLockSettings,
} from "../lib/warehouse-ledger";
import type { AppEnv } from "./users";
import { resolveSessionAccount, verifyPassword } from "./auth";

export const warehouseTxRoutes = new Hono<AppEnv>();

export interface WarehouseTxItem {
  sku: string;
  product_id?: string;
  product_name?: string;
  qty_ea: number;
  unit_price_ea?: number;
  expiry_month?: string;
  expiry_batches?: ExpiryBatchInput[];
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
  is_flagged?: boolean;
  flag_remark?: string;
  flagged_by?: string;
  flagged_at?: number | null;
  flag_resolved?: boolean;
  flag_resolved_by?: string;
  flag_resolved_at?: number | null;
  nso_doc_no?: string;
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

warehouseTxRoutes.post("/lock-settings/request", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!isAdminOrManagerRole(account.role)) {
    return c.json({ error: "Only Admin or Manager can modify Period Lock." }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    lock_enabled?: boolean;
    lock_mode?: string;
    lock_before_date?: string;
    current_password?: string;
  };
  const currentPassword = typeof body.current_password === "string" ? body.current_password : "";
  if (account.password_hash) {
    if (!currentPassword) return c.json({ error: "Your password is required." }, 400);
    const ok = await verifyPassword(currentPassword, account.password_hash);
    if (!ok) return c.json({ error: "Incorrect password." }, 403);
  }

  const current = await getWarehouseLockSettings(c.env);
  const now = Date.now();
  const pending = {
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
    requested_by: account.name,
    requested_by_id: account.id,
    requested_at: now,
  };

  const updated = await supabaseQuery<WarehouseLockSettings>(c.env, "warehouse_settings", {
    method: "PATCH",
    filters: { id: "default" },
    body: {
      lock_pending: pending,
      updated_at: now,
    },
    single: true,
  });

  const finalSettings = updated || { ...current, lock_pending: pending };
  return c.json({
    ok: true,
    settings: finalSettings,
    lock_cutoff_ms: getLockCutoffMs(finalSettings),
  });
});

warehouseTxRoutes.post("/lock-settings/approve", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!isAdminOrManagerRole(account.role)) {
    return c.json({ error: "Only Admin or Manager can approve Period Lock." }, 403);
  }

  const current = await getWarehouseLockSettings(c.env);
  const pending = current.lock_pending;
  if (!pending) {
    return c.json({ error: "No pending Period Lock change request." }, 400);
  }
  if (
    String(account.id || "") === String(pending.requested_by_id || "") ||
    String(account.name || "").trim().toLowerCase() ===
      String(pending.requested_by || "").trim().toLowerCase()
  ) {
    return c.json(
      { error: "A different Admin or Manager must approve or reject this request." },
      403
    );
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    decision?: "approve" | "reject";
    current_password?: string;
  };
  const decision = body.decision === "reject" ? "reject" : "approve";
  const currentPassword = typeof body.current_password === "string" ? body.current_password : "";
  if (account.password_hash) {
    if (!currentPassword) return c.json({ error: "Your password is required." }, 400);
    const ok = await verifyPassword(currentPassword, account.password_hash);
    if (!ok) return c.json({ error: "Incorrect password." }, 403);
  }

  const now = Date.now();
  const patchBody: Record<string, unknown> = {
    lock_pending: null,
    updated_at: now,
  };
  if (decision === "approve") {
    patchBody.lock_enabled = pending.lock_enabled;
    patchBody.lock_mode = pending.lock_mode;
    patchBody.lock_before_date = pending.lock_before_date;
    patchBody.updated_by = account.name;
  }

  const updated = await supabaseQuery<WarehouseLockSettings>(c.env, "warehouse_settings", {
    method: "PATCH",
    filters: { id: "default" },
    body: patchBody,
    single: true,
  });

  const finalSettings = updated || { ...current, ...patchBody };
  return c.json({
    ok: true,
    decision,
    settings: finalSettings,
    lock_cutoff_ms: getLockCutoffMs(finalSettings),
  });
});

// ==================== STOCK CUT-OFF DATE (DUAL ADMIN/MANAGER APPROVAL) ====================
function isAdminOrManagerRole(role?: string): boolean {
  const r = String(role || "").trim().toLowerCase();
  return r === "administrator" || r === "director" || r === "manager";
}

warehouseTxRoutes.get("/stock-cutoff", async (c) => {
  const settings = await getWarehouseLockSettings(c.env);
  return c.json({
    stock_cutoff_date: String(settings.stock_cutoff_date || ""),
    stock_cutoff_pending: settings.stock_cutoff_pending || null,
    stock_cutoff_logs: Array.isArray(settings.stock_cutoff_logs) ? settings.stock_cutoff_logs : [],
  });
});

warehouseTxRoutes.post("/stock-cutoff/request", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!isAdminOrManagerRole(account.role)) {
    return c.json({ error: "Only Admin or Manager can modify Stock Cut-Off Date." }, 403);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    new_date?: string;
    current_password?: string;
  };
  const newDate = String(body.new_date || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
    return c.json({ error: "Date must be in YYYY-MM-DD format." }, 400);
  }
  const currentPassword = typeof body.current_password === "string" ? body.current_password : "";
  if (account.password_hash) {
    if (!currentPassword) return c.json({ error: "Your password is required." }, 400);
    const ok = await verifyPassword(currentPassword, account.password_hash);
    if (!ok) return c.json({ error: "Incorrect password." }, 403);
  }

  const current = await getWarehouseLockSettings(c.env);
  const now = Date.now();
  const logs = Array.isArray(current.stock_cutoff_logs) ? [...current.stock_cutoff_logs] : [];
  const existingDate = String(current.stock_cutoff_date || "").trim();

  if (!existingDate) {
    logs.unshift({
      action: "Initial Setup",
      date: newDate,
      by: account.name,
      at: now,
    });
    const updated = await supabaseQuery<WarehouseLockSettings>(c.env, "warehouse_settings", {
      method: "PATCH",
      filters: { id: "default" },
      body: {
        stock_cutoff_date: newDate,
        stock_cutoff_pending: null,
        stock_cutoff_logs: logs.slice(0, 50),
        updated_by: account.name,
        updated_at: now,
      },
      single: true,
    });
    return c.json({
      ok: true,
      mode: "applied",
      stock_cutoff_date: updated?.stock_cutoff_date || newDate,
      stock_cutoff_pending: null,
      stock_cutoff_logs: updated?.stock_cutoff_logs || logs,
    });
  }

  if (existingDate === newDate) {
    return c.json({ error: "New date is the same as the current Stock Cut-Off Date." }, 400);
  }

  const pending = {
    requested_date: newDate,
    requested_by: account.name,
    requested_by_id: account.id,
    requested_at: now,
  };
  logs.unshift({
    action: "Change Requested",
    date: newDate,
    by: account.name,
    at: now,
  });

  const updated = await supabaseQuery<WarehouseLockSettings>(c.env, "warehouse_settings", {
    method: "PATCH",
    filters: { id: "default" },
    body: {
      stock_cutoff_pending: pending,
      stock_cutoff_logs: logs.slice(0, 50),
      updated_at: now,
    },
    single: true,
  });

  return c.json({
    ok: true,
    mode: "pending",
    stock_cutoff_date: updated?.stock_cutoff_date || existingDate,
    stock_cutoff_pending: updated?.stock_cutoff_pending || pending,
    stock_cutoff_logs: updated?.stock_cutoff_logs || logs,
  });
});

warehouseTxRoutes.post("/stock-cutoff/approve", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!isAdminOrManagerRole(account.role)) {
    return c.json({ error: "Only Admin or Manager can approve Stock Cut-Off Date." }, 403);
  }

  const current = await getWarehouseLockSettings(c.env);
  const pending = current.stock_cutoff_pending;
  if (!pending || !pending.requested_date) {
    return c.json({ error: "No pending Stock Cut-Off Date change request." }, 400);
  }
  if (
    String(account.id || "") === String(pending.requested_by_id || "") ||
    String(account.name || "").trim().toLowerCase() ===
      String(pending.requested_by || "").trim().toLowerCase()
  ) {
    return c.json(
      { error: "A different Admin or Manager must approve or reject this request." },
      403
    );
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    decision?: "approve" | "reject";
    current_password?: string;
  };
  const decision = body.decision === "reject" ? "reject" : "approve";
  const currentPassword = typeof body.current_password === "string" ? body.current_password : "";
  if (account.password_hash) {
    if (!currentPassword) return c.json({ error: "Your password is required." }, 400);
    const ok = await verifyPassword(currentPassword, account.password_hash);
    if (!ok) return c.json({ error: "Incorrect password." }, 403);
  }

  const now = Date.now();
  const logs = Array.isArray(current.stock_cutoff_logs) ? [...current.stock_cutoff_logs] : [];
  logs.unshift({
    action: decision === "approve" ? "Change Approved" : "Change Rejected",
    date: pending.requested_date,
    by: pending.requested_by,
    approved_by: account.name,
    at: now,
  });

  const patchBody: Record<string, unknown> = {
    stock_cutoff_pending: null,
    stock_cutoff_logs: logs.slice(0, 50),
    updated_at: now,
  };
  if (decision === "approve") {
    patchBody.stock_cutoff_date = pending.requested_date;
    patchBody.updated_by = account.name;
  }

  const updated = await supabaseQuery<WarehouseLockSettings>(c.env, "warehouse_settings", {
    method: "PATCH",
    filters: { id: "default" },
    body: patchBody,
    single: true,
  });

  return c.json({
    ok: true,
    decision,
    stock_cutoff_date: updated?.stock_cutoff_date || current.stock_cutoff_date || "",
    stock_cutoff_pending: null,
    stock_cutoff_logs: updated?.stock_cutoff_logs || logs,
  });
});

// ==================== MANAGE STOCK TRANSACTIONS ====================
warehouseTxRoutes.get("/transactions", async (c) => {
  const warehouseId = (c.req.query("warehouse_id") || "").trim();
  const mineOnly = c.req.query("mine") === "1" || c.req.query("mine") === "true";
  const flaggedOnly = c.req.query("flagged") === "1" || c.req.query("flagged") === "true";
  const filters: Record<string, string> = {};
  if (warehouseId && warehouseId !== "ALL") filters.warehouse_id = warehouseId;
  if (flaggedOnly) filters.is_flagged = "eq.true";

  const [rows, settings, actorName] = await Promise.all([
    supabaseQuery<WarehouseTransactionRow[]>(c.env, "warehouse_transactions", {
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      order: "tx_date.desc,created_at.desc",
      limit: 500,
    }),
    getWarehouseLockSettings(c.env),
    mineOnly ? getActorName(c) : Promise.resolve(""),
  ]);

  let records = rows || [];
  if (mineOnly && actorName) {
    const actorLower = actorName.trim().toLowerCase();
    records = records.filter(
      (r) => String(r.created_by || "").trim().toLowerCase() === actorLower
    );
  }

  return c.json({
    records,
    lock_settings: settings,
    lock_cutoff_ms: getLockCutoffMs(settings),
  });
});

// POST /api/warehouse/transactions/:id/flag (OA / OP user flags a movement for Admin review)
warehouseTxRoutes.post("/transactions/:id/flag", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { flag_remark?: string };
  const flagRemark = String(body.flag_remark || "").trim();
  if (!flagRemark) {
    return c.json({ error: "Please enter a Flag Remark." }, 400);
  }

  const existing = await supabaseQuery<WarehouseTransactionRow>(c.env, "warehouse_transactions", {
    filters: { id },
    single: true,
    limit: 1,
  });
  if (!existing) return c.json({ error: "Transaction not found." }, 404);

  const actor = await getActorName(c);
  const now = Date.now();
  const updated = await supabaseQuery<WarehouseTransactionRow>(c.env, "warehouse_transactions", {
    method: "PATCH",
    filters: { id },
    body: {
      is_flagged: true,
      flag_remark: flagRemark,
      flagged_by: actor,
      flagged_at: now,
      flag_resolved: false,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ ok: true, transaction: updated });
});

// POST /api/warehouse/transactions/:id/resolve-flag (Admin/Manager resolves a flagged movement)
warehouseTxRoutes.post("/transactions/:id/resolve-flag", async (c) => {
  const id = c.req.param("id");
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization")).catch(
    () => null
  );
  if (!account) {
    return c.json({ error: "Unauthorized." }, 401);
  }
  if (!isAdminOrManagerRole(account.role)) {
    return c.json({ error: "Only Admin or Manager can resolve flagged movements." }, 403);
  }
  const actor = account.name || "Admin";
  const now = Date.now();

  const updated = await supabaseQuery<WarehouseTransactionRow>(c.env, "warehouse_transactions", {
    method: "PATCH",
    filters: { id },
    body: {
      flag_resolved: true,
      flag_resolved_by: actor,
      flag_resolved_at: now,
      updated_at: now,
    },
    single: true,
  });
  if (!updated) return c.json({ error: "Transaction not found." }, 404);

  return c.json({ ok: true, transaction: updated });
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

  // Delete ledger entries & batches tied to this transaction
  await Promise.all([
    supabaseQuery(env, "warehouse_stock_ledger", {
      method: "DELETE",
      filters: { tx_id: tx.id },
    }),
    supabaseQuery(env, "warehouse_stock_batches", {
      method: "DELETE",
      filters: { source_tx_id: tx.id },
    }),
  ]);
  if (env.CACHE_KV) {
    await invalidateTableCache(env, WAREHOUSE_BATCHES_KV_KEY);
  }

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
    await recalculateWarehouseBatches(env, whId, sku);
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
    existing.tx_type === "OUT_NON_SALES" ||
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
        expiry_month: it.expiry_month,
        expiry_batches: it.expiry_batches,
      });
    } else if (existing.tx_type === "TRANSFER") {
      const outRes = await recordStockMovement(c.env, {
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
        expiry_batches: outRes.deducted_batches,
      });
    } else if (existing.tx_type === "OUT_NON_SALES") {
      const nsoNo = existing.nso_doc_no || existing.doc_no;
      await recordStockMovement(c.env, {
        warehouse_id: existing.warehouse_id,
        warehouse_name: whName,
        tx_id: existing.id,
        sku: it.sku,
        product_id: it.product_id,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: "OUT",
        doc_type: "NON_SALES",
        doc_id: nsoNo,
        doc_no: nsoNo.startsWith("GDN-") ? nsoNo : `GDN-${nsoNo}`,
        qty_ea: qty,
        transacted_at: ts,
        created_by: actor,
        remark: remark || `Non-Sales (${reason || "Marketing"})`,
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
        expiry_month: it.expiry_month,
        expiry_batches: it.expiry_batches,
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
        expiry_month: it.expiry_month,
        expiry_batches: it.expiry_batches,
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

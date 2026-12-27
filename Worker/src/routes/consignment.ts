import { Hono } from "hono";
import { checkAndReserveStockForDo } from "../lib/stock-gate";
import { sendToFulfillment } from "../lib/fulfillment-gate";
import {
  cachedTableMirror,
  invalidateKvKeys,
  invalidateTableCache,
  supabaseQuery,
} from "../lib/supabase";
import type { AppEnv } from "./users";
import { resolveSessionAccount } from "./auth";
import { uploadPickerProofToR2 } from "./picker";
import { resolveBuyerAddressLatLng } from "./orders-trade";
import { createUnifiedInvoice, generateOrbitInvNumber } from "../lib/invoice-helpers";

export interface ConsignmentSheetRecord {
  id: string;
  name: string;
  buyer_id: string;
  buyer_name: string;
  accepted_outlets: string[];
  status: string;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface ConsignmentGoodsLogEntry {
  at: number;
  by: string;
  source: "OP" | "OT";
  action: string;
  changes?: string[];
}

export interface ConsignmentGoodsRecord {
  id: string;
  sheet_id: string;
  supplier_id: string;
  supplier_name: string;
  buyer_id: string;
  buyer_name: string;
  sku: string;
  barcode: string;
  product_name: string;
  description: string;
  uom: string;
  packing: number;
  unit_price: number;
  assigned_sku: string;
  image_url: string;
  accepted_outlet_ids: string[];
  details: Record<string, unknown>;
  status: string;
  logs?: ConsignmentGoodsLogEntry[];
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface ConsignmentLineItem {
  sku: string;
  buyer_sku?: string;
  barcode?: string;
  product_name: string;
  uom: string;
  qty: number;
  packing?: number;
  remark?: string;
  unit_price?: number;
}

export interface ConsignmentOrderRecord {
  id: string;
  doc_number: string;
  order_type: "CO" | "COR";
  source: "OP" | "OT";
  supplier_id: string;
  supplier_name: string;
  buyer_id: string;
  buyer_name: string;
  outlet_id: string | null;
  outlet_name: string;
  delivery_address: string;
  delivery_date: string;
  status: "Pending" | "In Progress" | "Delivered" | "Collected" | "Cancelled";
  fulfillment_status?: string;
  driver_name?: string;
  picked_by?: string;
  gdn_number?: string;
  grtn_number?: string;
  delivered_at?: number | null;
  items: ConsignmentLineItem[];
  ref_document: Record<string, unknown>;
  remark: string;
  logs: Array<{ action: string; actionBy: string; remark?: string; timestamp: number }>;
  created_by: string;
  confirmed_by: string;
  confirmed_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface ConsignmentInventoryRecord {
  id: string;
  supplier_id: string;
  supplier_name: string;
  buyer_id: string;
  buyer_name: string;
  outlet_id: string;
  outlet_name: string;
  delivery_address: string;
  sku: string;
  barcode: string;
  product_name: string;
  delivered_qty: number;
  returned_qty: number;
  sold_qty: number;
  balance_qty: number;
  updated_at: number;
}

export interface ConsignmentScanSaleItem {
  sku: string;
  barcode?: string;
  product_name: string;
  qty: number;
  unit_price?: number;
  amount: number;
}

export interface ConsignmentScanSaleRecord {
  id: string;
  ss_number: string;
  inv_number: string;
  supplier_id: string;
  supplier_name: string;
  buyer_id: string;
  buyer_name: string;
  outlet_id: string | null;
  outlet_name: string;
  period_start: string;
  period_end: string;
  items: ConsignmentScanSaleItem[];
  ss_total: number;
  commission_type: "percent" | "fixed";
  commission_value: number;
  commission_amount: number;
  net_balance: number;
  gst_sr9: number;
  total_invoice: number;
  image_r2_key: string;
  status: string;
  created_by: string;
  invoiced_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface ConsignmentLedgerRecord {
  id: string;
  ref_type: "CO" | "COR" | "SCAN_SALES" | "ADJUST";
  ref_doc: string;
  supplier_id: string;
  supplier_name: string;
  buyer_id: string;
  buyer_name: string;
  outlet_id: string;
  outlet_name: string;
  sku: string;
  product_name: string;
  qty_change: number;
  balance_after: number;
  remark: string;
  action_by: string;
  created_at: number;
}

const OCR_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"];

async function resolveGeminiApiKey(env: AppEnv["Bindings"]): Promise<string | null> {
  const rows = await supabaseQuery<Array<Record<string, unknown>>>(env, "setting_api", {
    filters: { id: "Gemini_API" },
    limit: 1,
  });
  const val = rows?.[0]?.api_key ?? rows?.[0]?.value ?? rows?.[0]?.key;
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

async function callGeminiOcr(
  apiKey: string,
  prompt: string,
  base64Data: string,
  mimeType: string
): Promise<string> {
  let lastError = "";
  for (const model of OCR_MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: mimeType, data: base64Data } },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      }),
    });
    if (!res.ok) {
      lastError = await res.text().catch(() => `HTTP ${res.status}`);
      continue;
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    if (text.trim()) return text;
  }
  throw new Error(lastError || "All Gemini OCR models failed.");
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function nextRunningNumber(prefix: string, existingNumbers: string[]): string {
  const now = new Date();
  const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}`;
  const fullPrefix = `${prefix}${ym}`;
  let maxSeq = 0;
  for (const doc of existingNumbers) {
    if (doc.startsWith(fullPrefix)) {
      const seq = Number(doc.slice(fullPrefix.length)) || 0;
      if (seq > maxSeq) maxSeq = seq;
    }
  }
  return `${fullPrefix}${String(maxSeq + 1).padStart(4, "0")}`;
}

async function adjustInventoryAndLedger(
  env: AppEnv["Bindings"],
  params: {
    supplier_id: string;
    supplier_name: string;
    buyer_id: string;
    buyer_name: string;
    outlet_id: string;
    outlet_name: string;
    delivery_address?: string;
    sku: string;
    barcode?: string;
    product_name: string;
    ref_type: "CO" | "COR" | "SCAN_SALES" | "ADJUST";
    ref_doc: string;
    qty_delta_delivered?: number;
    qty_delta_returned?: number;
    qty_delta_sold?: number;
    remark?: string;
    action_by: string;
  }
) {
  const now = Date.now();
  const invId = `${params.supplier_id || "HSG"}__${params.buyer_id}__${params.outlet_id || "DEFAULT"}__${params.sku}`
    .toUpperCase()
    .replace(/[^A-Z0-9_-]+/g, "_");

  const existing = await supabaseQuery<ConsignmentInventoryRecord>(env, "consignment_inventory", {
    filters: { id: invId },
    single: true,
  });

  const dDel = Number(params.qty_delta_delivered || 0);
  const dRet = Number(params.qty_delta_returned || 0);
  const dSold = Number(params.qty_delta_sold || 0);

  const deliveredQty = round2((Number(existing?.delivered_qty) || 0) + dDel);
  const returnedQty = round2((Number(existing?.returned_qty) || 0) + dRet);
  const soldQty = round2((Number(existing?.sold_qty) || 0) + dSold);
  const balanceQty = round2(deliveredQty - returnedQty - soldQty);

  if (existing) {
    await supabaseQuery(env, "consignment_inventory", {
      method: "PATCH",
      filters: { id: invId },
      body: {
        supplier_name: params.supplier_name || existing.supplier_name,
        buyer_name: params.buyer_name || existing.buyer_name,
        outlet_name: params.outlet_name || existing.outlet_name,
        delivery_address: params.delivery_address || existing.delivery_address,
        barcode: params.barcode || existing.barcode,
        product_name: (params.product_name || existing.product_name).toUpperCase(),
        delivered_qty: deliveredQty,
        returned_qty: returnedQty,
        sold_qty: soldQty,
        balance_qty: balanceQty,
        updated_at: now,
      },
    });
  } else {
    await supabaseQuery(env, "consignment_inventory", {
      method: "POST",
      body: {
        id: invId,
        supplier_id: params.supplier_id || "HSG",
        supplier_name: params.supplier_name || "HSG GLOBAL",
        buyer_id: params.buyer_id,
        buyer_name: params.buyer_name || "",
        outlet_id: params.outlet_id || "DEFAULT",
        outlet_name: params.outlet_name || "-",
        delivery_address: params.delivery_address || "",
        sku: params.sku.toUpperCase(),
        barcode: params.barcode || "",
        product_name: (params.product_name || params.sku).toUpperCase(),
        delivered_qty: deliveredQty,
        returned_qty: returnedQty,
        sold_qty: soldQty,
        balance_qty: balanceQty,
        updated_at: now,
      },
    });
  }

  const qtyChange = round2(dDel - dRet - dSold);
  await supabaseQuery(env, "consignment_ledger", {
    method: "POST",
    body: {
      id: crypto.randomUUID(),
      ref_type: params.ref_type,
      ref_doc: params.ref_doc,
      supplier_id: params.supplier_id || "HSG",
      supplier_name: params.supplier_name || "HSG GLOBAL",
      buyer_id: params.buyer_id,
      buyer_name: params.buyer_name || "",
      outlet_id: params.outlet_id || "DEFAULT",
      outlet_name: params.outlet_name || "-",
      sku: params.sku.toUpperCase(),
      product_name: (params.product_name || params.sku).toUpperCase(),
      qty_change: qtyChange,
      balance_after: balanceQty,
      remark: params.remark || "",
      action_by: params.action_by,
      created_at: now,
    },
  });
}

export async function applyConsignmentInventoryMovement(
  env: AppEnv["Bindings"],
  order: ConsignmentOrderRecord,
  actionBy = "Admin"
) {
  for (const item of order.items || []) {
    if (Number(item.qty) <= 0) continue;
    await adjustInventoryAndLedger(env, {
      supplier_id: order.supplier_id || "HSG",
      supplier_name: order.supplier_name || "HSG GLOBAL",
      buyer_id: order.buyer_id,
      buyer_name: order.buyer_name,
      outlet_id: order.outlet_id || "DEFAULT",
      outlet_name: order.outlet_name || "-",
      delivery_address: order.delivery_address,
      sku: item.sku,
      barcode: item.barcode,
      product_name: item.product_name,
      ref_type: order.order_type,
      ref_doc: order.doc_number,
      qty_delta_delivered: order.order_type === "CO" ? Number(item.qty) : 0,
      qty_delta_returned: order.order_type === "COR" ? Number(item.qty) : 0,
      remark: order.remark,
      action_by: actionBy,
    });
  }
}

export const consignmentRoutes = new Hono<AppEnv>();

// ==========================================
// 1. SUPPLIER CONTEXT (OT PORTAL)
// ==========================================
consignmentRoutes.get("/supplier-context/:supplierId", async (c) => {
  const supplierId = c.req.param("supplierId");
  const [supplier, allBuyers, allChains, allAddresses, goods, orders, inventory, scanSales] =
    await Promise.all([
      supabaseQuery<Record<string, unknown>>(c.env, "supplier_registries", {
        filters: { id: supplierId },
        single: true,
      }),
      supabaseQuery<Array<Record<string, unknown>>>(c.env, "buyer_registries", {
        limit: 500,
      }).then((r) => r || []),
      supabaseQuery<Array<{ id: string; buyer_id: string; chain_name: string }>>(
        c.env,
        "buyer_chains",
        { select: "id,buyer_id,chain_name", limit: 1000 }
      ).then((r) => r || []),
      supabaseQuery<Array<Record<string, unknown>>>(c.env, "buyer_addresses", {
        limit: 5000,
      }).then((r) => r || []),
      supabaseQuery<ConsignmentGoodsRecord[]>(c.env, "consignment_goods", {
        filters: { supplier_id: supplierId },
        order: "created_at.desc",
        limit: 1000,
      }).then((r) => r || []),
      supabaseQuery<ConsignmentOrderRecord[]>(c.env, "orders_consignment", {
        filters: { supplier_id: supplierId },
        order: "created_at.desc",
        limit: 1000,
      }).then((r) => r || []),
      supabaseQuery<ConsignmentInventoryRecord[]>(c.env, "consignment_inventory", {
        filters: { supplier_id: supplierId },
        order: "updated_at.desc",
        limit: 2000,
      }).then((r) => r || []),
      supabaseQuery<ConsignmentScanSaleRecord[]>(c.env, "consignment_scan_sales", {
        filters: { supplier_id: supplierId },
        order: "created_at.desc",
        limit: 1000,
      }).then((r) => r || []),
    ]);

  if (!supplier) {
    return c.json({ error: "Supplier not found." }, 404);
  }

  const allSheets =
    (await supabaseQuery<ConsignmentSheetRecord[]>(c.env, "consignment_sheets", {
      order: "created_at.desc",
      limit: 500,
    })) || [];

  const sheetIds = Array.from(new Set(goods.map((g) => String(g.sheet_id || "")).filter(Boolean)));
  const goodsBuyerIds = new Set(goods.map((g) => String(g.buyer_id || "")).filter(Boolean));
  const sheets = allSheets.filter(
    (sh) => sheetIds.includes(sh.id) || (sheetIds.length === 0 && goodsBuyerIds.has(sh.buyer_id))
  );

  // Derive allowed buyers & accepted outlets strictly from Buyer Consignment Sheets
  const buyerAcceptedOutlets = new Map<string, Set<string>>();
  for (const sh of sheets) {
    if (!sh.buyer_id) continue;
    if (!buyerAcceptedOutlets.has(sh.buyer_id)) {
      buyerAcceptedOutlets.set(sh.buyer_id, new Set());
    }
    const set = buyerAcceptedOutlets.get(sh.buyer_id)!;
    for (const oid of Array.isArray(sh.accepted_outlets) ? sh.accepted_outlets : []) {
      if (oid) set.add(String(oid));
    }
  }
  for (const bId of goodsBuyerIds) {
    if (!buyerAcceptedOutlets.has(bId)) {
      buyerAcceptedOutlets.set(bId, new Set());
    }
  }

  const assignedBuyers = allBuyers
    .filter((b) => buyerAcceptedOutlets.has(String(b.id)))
    .map((b) => {
      const bAddrs = allAddresses.filter((a) => String(a.buyer_id) === String(b.id));
      const sheetOutlets = buyerAcceptedOutlets.get(String(b.id));
      const filteredAddrs =
        sheetOutlets && sheetOutlets.size > 0
          ? bAddrs.filter((a) => sheetOutlets.has(String(a.id)))
          : bAddrs;
      return {
        id: String(b.id),
        buyer_name: String(b.buyer_name || ""),
        company_code: String(b.company_code || ""),
        outlets: filteredAddrs.map((a) => ({
          id: String(a.id),
          location_name: String(a.location_name || ""),
          address: String(a.address || ""),
          postal_code: String(a.postal_code || ""),
        })),
      };
    });

  const chainById = new Map<string, string>();
  const chainByBuyerId = new Map<string, string>();
  for (const ch of allChains) {
    if (ch.id && ch.chain_name) chainById.set(ch.id, ch.chain_name);
    if (ch.buyer_id && ch.chain_name && !chainByBuyerId.has(ch.buyer_id)) {
      chainByBuyerId.set(ch.buyer_id, ch.chain_name);
    }
  }
  const addrChainMap = new Map<string, string>();
  for (const a of allAddresses) {
    const aid = String(a.id || "");
    const cid = String(a.chain_id || "");
    if (aid && cid && chainById.has(cid)) {
      addrChainMap.set(aid, chainById.get(cid)!);
    }
  }
  const enrichedOrders = orders.map((o) => ({
    ...o,
    chain_name:
      (o.outlet_id ? addrChainMap.get(o.outlet_id) : undefined) ||
      chainByBuyerId.get(o.buyer_id) ||
      o.buyer_name,
  }));

  return c.json({
    on_consignment: Boolean(supplier.on_consignment),
    supplier: {
      id: String(supplier.id),
      supplier_name: String(supplier.supplier_name || ""),
      company_code: String(supplier.company_code || ""),
    },
    assigned_buyers: assignedBuyers,
    sheets,
    goods,
    orders: enrichedOrders,
    inventory,
    scan_sales: scanSales,
  });
});

// ==========================================
// 2. CONSIGNMENT SHEETS & GOODS REGISTRY
// ==========================================
consignmentRoutes.get("/sheets", async (c) => {
  const all = await cachedTableMirror<ConsignmentSheetRecord[]>(
    c.env,
    "consignment_sheets",
    async () =>
      (await supabaseQuery<ConsignmentSheetRecord[]>(c.env, "consignment_sheets", {
        order: "created_at.desc",
        limit: 1000,
      })) || []
  );
  return c.json({ sheets: all });
});

consignmentRoutes.post("/sheets", async (c) => {
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const actorName = session?.name || "System";
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = String(body.name || "").trim();
  const buyerId = String(body.buyer_id || "").trim();
  if (!name || !buyerId) {
    return c.json({ error: "Listing name and buyer_id are required." }, 400);
  }

  const buyerRow = await supabaseQuery<Record<string, unknown>>(c.env, "buyer_registries", {
    filters: { id: buyerId },
    single: true,
  });
  const now = Date.now();
  const created = await supabaseQuery<ConsignmentSheetRecord>(c.env, "consignment_sheets", {
    method: "POST",
    body: {
      id: crypto.randomUUID(),
      name,
      buyer_id: buyerId,
      buyer_name: String(buyerRow?.buyer_name || body.buyer_name || "").trim(),
      accepted_outlets: Array.isArray(body.accepted_outlets)
        ? body.accepted_outlets.map(String)
        : [],
      status: String(body.status || "Active"),
      created_by: actorName,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });
  await invalidateTableCache(c.env, "consignment_sheets");
  return c.json({ sheet: created }, 201);
});

consignmentRoutes.patch("/sheets/:id", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
  if (typeof body.buyer_id === "string" && body.buyer_id.trim()) {
    patch.buyer_id = body.buyer_id.trim();
    const buyerRow = await supabaseQuery<Record<string, unknown>>(c.env, "buyer_registries", {
      filters: { id: patch.buyer_id },
      single: true,
    });
    if (buyerRow?.buyer_name) patch.buyer_name = String(buyerRow.buyer_name);
  }
  if (Array.isArray(body.accepted_outlets)) {
    patch.accepted_outlets = body.accepted_outlets.map(String);
  }
  if (typeof body.status === "string") patch.status = body.status;

  const updated = await supabaseQuery<ConsignmentSheetRecord>(c.env, "consignment_sheets", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });
  await invalidateTableCache(c.env, "consignment_sheets");
  return c.json({ sheet: updated });
});

consignmentRoutes.delete("/sheets/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "consignment_goods", {
    method: "DELETE",
    filters: { sheet_id: id },
  });
  await supabaseQuery(c.env, "consignment_sheets", {
    method: "DELETE",
    filters: { id },
  });
  await Promise.all([
    invalidateTableCache(c.env, "consignment_sheets"),
    invalidateTableCache(c.env, "consignment_goods"),
  ]);
  return c.json({ ok: true });
});

consignmentRoutes.get("/goods", async (c) => {
  const sheetId = c.req.query("sheet_id")?.trim();
  const supplierId = c.req.query("supplier_id")?.trim();
  const buyerId = c.req.query("buyer_id")?.trim();
  const all = await cachedTableMirror<ConsignmentGoodsRecord[]>(
    c.env,
    "consignment_goods",
    async () =>
      (await supabaseQuery<ConsignmentGoodsRecord[]>(c.env, "consignment_goods", {
        order: "created_at.desc",
        limit: 5000,
      })) || []
  );
  const filtered = all.filter((g) => {
    if (sheetId && g.sheet_id !== sheetId) return false;
    if (supplierId && g.supplier_id !== supplierId) return false;
    if (buyerId && g.buyer_id !== buyerId) return false;
    return true;
  });
  return c.json({ goods: filtered });
});

consignmentRoutes.post("/goods", async (c) => {
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const actorName = session?.name || "System";
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

  const sheetId = String(body.sheet_id || "").trim();
  const supplierId = String(body.supplier_id || "HSG").trim() || "HSG";
  const buyerId = String(body.buyer_id || "").trim();
  if (!buyerId) {
    return c.json({ error: "buyer_id is required." }, 400);
  }

  const rawItems = Array.isArray(body.items) ? body.items : [body];
  if (rawItems.length === 0) {
    return c.json({ error: "At least one product item is required." }, 400);
  }

  const [buyerRow, allSuppliers, existingGoods] = await Promise.all([
    supabaseQuery<Record<string, unknown>>(c.env, "buyer_registries", {
      filters: { id: buyerId },
      single: true,
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "supplier_registries", {
      limit: 500,
    }).then((r) => r || []),
    supabaseQuery<ConsignmentGoodsRecord[]>(c.env, "consignment_goods", {
      filters: sheetId ? { sheet_id: sheetId } : { buyer_id: buyerId },
      limit: 5000,
    }).then((r) => r || []),
  ]);

  const buyerName = String(buyerRow?.buyer_name || body.buyer_name || "").trim();
  const resolveSupplierName = (sId: string, fallback?: unknown) => {
    if (!sId || sId === "HSG") return "HSG Global Pte Ltd";
    const found = allSuppliers.find((s) => String(s.id) === sId);
    return String(found?.supplier_name || fallback || "").trim() || "HSG Global Pte Ltd";
  };
  const sharedOutlets = Array.isArray(body.accepted_outlet_ids)
    ? body.accepted_outlet_ids.map(String)
    : [];

  const now = Date.now();
  const created: ConsignmentGoodsRecord[] = [];
  for (const raw of rawItems) {
    const item = raw as Record<string, unknown>;
    const sku = String(item.sku || "").trim().toUpperCase();
    const productName = String(item.product_name || "").trim().toUpperCase();
    if (!sku || !productName) continue;
    const itemSupplierId = String(item.supplier_id || supplierId || "HSG").trim() || "HSG";
    const itemSupplierName = resolveSupplierName(itemSupplierId, item.supplier_name);
    const assignedSku =
      itemSupplierId === "HSG"
        ? String(item.assigned_sku || "").trim().toUpperCase()
        : "";
    const outletIds = Array.isArray(item.accepted_outlet_ids)
      ? item.accepted_outlet_ids.map(String)
      : sharedOutlets;
    const targetSheetId = String(item.sheet_id || sheetId || "");
    const existingMatch = existingGoods.find(
      (g) =>
        g.sku.trim().toUpperCase() === sku &&
        (targetSheetId ? g.sheet_id === targetSheetId : g.buyer_id === buyerId)
    );

    if (existingMatch) {
      const updated = await supabaseQuery<ConsignmentGoodsRecord>(c.env, "consignment_goods", {
        method: "PATCH",
        filters: { id: existingMatch.id },
        body: {
          supplier_id: itemSupplierId,
          supplier_name: itemSupplierName,
          barcode: String(item.barcode || "").trim(),
          product_name: productName,
          description: String(item.description || "").trim(),
          uom: String(item.uom || "EA").trim() || "EA",
          packing: Math.max(1, Number(item.packing) || 1),
          unit_price: round2(Number(item.unit_price) || 0),
          assigned_sku: assignedSku,
          image_url: String(item.image_url || "").trim(),
          accepted_outlet_ids: outletIds,
          logs: [
            ...(Array.isArray(existingMatch.logs) ? existingMatch.logs : []),
            { at: now, by: actorName, source: "OP", action: "Updated (Import)" },
          ],
          updated_at: now,
        },
        single: true,
      });
      if (updated) created.push(updated);
    } else {
      const row = await supabaseQuery<ConsignmentGoodsRecord>(c.env, "consignment_goods", {
        method: "POST",
        body: {
          id: crypto.randomUUID(),
          sheet_id: targetSheetId,
          supplier_id: itemSupplierId,
          supplier_name: itemSupplierName,
          buyer_id: buyerId,
          buyer_name: buyerName,
          sku,
          barcode: String(item.barcode || "").trim(),
          product_name: productName,
          description: String(item.description || "").trim(),
          uom: String(item.uom || "EA").trim() || "EA",
          packing: Math.max(1, Number(item.packing) || 1),
          unit_price: round2(Number(item.unit_price) || 0),
          assigned_sku: assignedSku,
          image_url: String(item.image_url || "").trim(),
          accepted_outlet_ids: outletIds,
          details: (item.details as Record<string, unknown>) || {},
          status: String(item.status || "Active"),
          logs: [{ at: now, by: actorName, source: "OP", action: "Registered" }],
          created_by: actorName,
          created_at: now,
          updated_at: now,
        },
        single: true,
      });
      if (row) created.push(row);
    }
  }

  await invalidateTableCache(c.env, "consignment_goods");
  return c.json({ goods: created }, 201);
});

consignmentRoutes.patch("/goods/:id", async (c) => {
  const id = c.req.param("id");
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const source: "OP" | "OT" = String(body.source || "OP").toUpperCase() === "OT" ? "OT" : "OP";
  const actorName =
    String(body.updated_by || "").trim() ||
    session?.name ||
    (source === "OT" ? "Supplier (OT)" : "Admin (OP)");

  const existing = await supabaseQuery<ConsignmentGoodsRecord>(c.env, "consignment_goods", {
    filters: { id },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Consignment product not found." }, 404);
  }

  const patch: Record<string, unknown> = { updated_at: Date.now() };
  const changes: string[] = [];

  if (typeof body.product_name === "string" && body.product_name.trim()) {
    const nextName = body.product_name.trim().toUpperCase();
    if (nextName !== (existing.product_name || "")) {
      changes.push(`Name: ${existing.product_name || "-"} â†’ ${nextName}`);
    }
    patch.product_name = nextName;
  }
  if (typeof body.description === "string") {
    const nextDesc = body.description.trim();
    if (nextDesc !== (existing.description || "")) {
      changes.push(`Notes updated`);
    }
    patch.description = nextDesc;
  }
  if (typeof body.barcode === "string") {
    const nextBarcode = body.barcode.trim();
    if (nextBarcode !== (existing.barcode || "")) {
      changes.push(`Barcode: ${existing.barcode || "-"} â†’ ${nextBarcode || "-"}`);
    }
    patch.barcode = nextBarcode;
  }
  if (body.unit_price !== undefined) {
    const nextPrice = round2(Number(body.unit_price) || 0);
    if (nextPrice !== round2(Number(existing.unit_price) || 0)) {
      changes.push(
        `RSP: $${Number(existing.unit_price || 0).toFixed(2)} â†’ $${nextPrice.toFixed(2)}`
      );
    }
    patch.unit_price = nextPrice;
  }
  if (typeof body.image_url === "string") {
    const nextImg = body.image_url.trim();
    if (nextImg !== (existing.image_url || "")) {
      changes.push(`Image URL updated`);
    }
    patch.image_url = nextImg;
  }
  if (body.details && typeof body.details === "object") {
    patch.details = body.details;
  }

  // Only OP Admin may edit SKU, Packing, UOM, Outlets, Owner, Assigned SKU, Status
  if (source !== "OT") {
    if (typeof body.sku === "string" && body.sku.trim()) {
      const nextSku = body.sku.trim().toUpperCase();
      if (nextSku !== (existing.sku || "")) {
        changes.push(`SKU: ${existing.sku || "-"} â†’ ${nextSku}`);
      }
      patch.sku = nextSku;
    }
    if (typeof body.uom === "string") patch.uom = body.uom.trim() || "EA";
    if (body.packing !== undefined) patch.packing = Math.max(1, Number(body.packing) || 1);
    if (typeof body.supplier_id === "string" && body.supplier_id.trim()) {
      const nextSupId = body.supplier_id.trim();
      patch.supplier_id = nextSupId;
      if (nextSupId === "HSG") {
        patch.supplier_name = "HSG Global Pte Ltd";
      } else {
        const supRow = await supabaseQuery<Record<string, unknown>>(
          c.env,
          "supplier_registries",
          { filters: { id: nextSupId }, single: true }
        );
        patch.supplier_name = String(supRow?.supplier_name || body.supplier_name || nextSupId);
        patch.assigned_sku = "";
      }
      if (nextSupId !== (existing.supplier_id || "")) {
        changes.push(`Owner: ${existing.supplier_name || "-"} â†’ ${String(patch.supplier_name)}`);
      }
    }
    if (typeof body.assigned_sku === "string") {
      const targetSup = String(patch.supplier_id || existing.supplier_id || "HSG");
      const nextAssigned = targetSup === "HSG" ? body.assigned_sku.trim().toUpperCase() : "";
      if (nextAssigned !== (existing.assigned_sku || "")) {
        changes.push(`Assigned SKU: ${existing.assigned_sku || "-"} â†’ ${nextAssigned || "-"}`);
      }
      patch.assigned_sku = nextAssigned;
    }
    if (Array.isArray(body.accepted_outlet_ids)) {
      patch.accepted_outlet_ids = body.accepted_outlet_ids.map(String);
    }
    if (typeof body.status === "string") patch.status = body.status;
  }

  const prevLogs = Array.isArray(existing.logs) ? existing.logs : [];
  patch.logs = [
    ...prevLogs,
    {
      at: Date.now(),
      by: actorName,
      source,
      action: "Updated",
      changes: changes.length > 0 ? changes : ["Saved without field changes"],
    },
  ];

  const updated = await supabaseQuery<ConsignmentGoodsRecord>(c.env, "consignment_goods", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });
  await invalidateTableCache(c.env, "consignment_goods");
  return c.json({ goods: updated });
});

consignmentRoutes.delete("/goods/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "consignment_goods", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateTableCache(c.env, "consignment_goods");
  return c.json({ ok: true });
});

// ==========================================
// 3. CONSIGNMENT ORDERS (CO DELIVERY & COR RETURN)
// ==========================================
consignmentRoutes.get("/orders", async (c) => {
  const supplierId = c.req.query("supplier_id")?.trim();
  const buyerId = c.req.query("buyer_id")?.trim();
  const orderType = c.req.query("order_type")?.trim();
  const status = c.req.query("status")?.trim();

  const [all, chainRows, addrRows, mfRows] = await Promise.all([
    cachedTableMirror<ConsignmentOrderRecord[]>(
      c.env,
      "orders_consignment",
      async () =>
        (await supabaseQuery<ConsignmentOrderRecord[]>(c.env, "orders_consignment", {
          order: "created_at.desc",
          limit: 5000,
        })) || []
    ),
    cachedTableMirror<Array<{ id: string; buyer_id: string; chain_name: string }>>(
      c.env,
      "buyer_chains",
      async () =>
        (await supabaseQuery<Array<{ id: string; buyer_id: string; chain_name: string }>>(
          c.env,
          "buyer_chains",
          { select: "id,buyer_id,chain_name", limit: 1000 }
        )) || []
    ),
    cachedTableMirror<Array<{ id: string; chain_id?: string }>>(
      c.env,
      "buyer_addresses",
      async () =>
        (await supabaseQuery<Array<{ id: string; chain_id?: string }>>(
          c.env,
          "buyer_addresses",
          { select: "id,chain_id", limit: 5000 }
        )) || []
    ),
    supabaseQuery<
      Array<{
        consignment_order_id?: string | null;
        fulfillment_status?: string;
        logs?: Array<Record<string, unknown>>;
        pod_details?: Record<string, unknown>;
      }>
    >(c.env, "orders_fulfillment", {
      select: "consignment_order_id,fulfillment_status,logs,pod_details",
      rawParams: ["consignment_order_id=not.is.null"],
      limit: 2000,
    }).catch(() => []),
  ]);

  const chainById = new Map<string, string>();
  const chainByBuyerId = new Map<string, string>();
  for (const ch of chainRows) {
    if (ch.id && ch.chain_name) chainById.set(ch.id, ch.chain_name);
    if (ch.buyer_id && ch.chain_name && !chainByBuyerId.has(ch.buyer_id)) {
      chainByBuyerId.set(ch.buyer_id, ch.chain_name);
    }
  }
  const addrChainMap = new Map<string, string>();
  for (const a of addrRows) {
    if (a.id && a.chain_id && chainById.has(a.chain_id)) {
      addrChainMap.set(a.id, chainById.get(a.chain_id)!);
    }
  }

  const mfByConsId = new Map<
    string,
    {
      fulfillment_status?: string;
      logs?: Array<Record<string, unknown>>;
      pod_details?: Record<string, unknown>;
    }
  >();
  for (const mf of mfRows || []) {
    if (mf.consignment_order_id) mfByConsId.set(mf.consignment_order_id, mf);
  }

  const filtered = all
    .filter((o) => {
      if (supplierId && o.supplier_id !== supplierId) return false;
      if (buyerId && o.buyer_id !== buyerId) return false;
      if (orderType && orderType !== "ALL" && o.order_type !== orderType) return false;
      if (status && status !== "ALL" && o.status !== status) return false;
      return true;
    })
    .map((o) => {
      const mf = mfByConsId.get(o.doc_number);
      const mfPod = (mf?.pod_details || {}) as Record<string, unknown>;
      const existingRef = (o.ref_document || {}) as Record<string, unknown>;
      const isDone =
        o.status === "Delivered" ||
        o.status === "Collected" ||
        mf?.fulfillment_status === "Delivered" ||
        mf?.fulfillment_status === "Collected";
      const isReturn = o.order_type === "COR";
      const doRef = String(existingRef.do_number || `DO-${o.doc_number}`);
      const gdnNum = String(
        existingRef.gdn_number || (isDone && !isReturn ? `GDN-${doRef}` : "")
      );
      const grtnNum = String(
        existingRef.grtn_number || (isDone && isReturn ? `GRTN-${o.doc_number}` : "")
      );
      const mfProofs = [
        ...(typeof mfPod.signed_paper_img === "string" && mfPod.signed_paper_img
          ? [mfPod.signed_paper_img]
          : []),
        ...(Array.isArray(mfPod.supporting_images)
          ? (mfPod.supporting_images as string[]).filter(Boolean)
          : []),
      ];
      const existingProofs = Array.isArray(existingRef.proof_images)
        ? (existingRef.proof_images as string[])
        : [];
      const mergedProofs = existingProofs.length > 0 ? existingProofs : mfProofs;
      const combinedLogs = [
        ...(Array.isArray(o.logs) ? o.logs : []),
        ...(Array.isArray(mf?.logs) ? (mf.logs as ConsignmentOrderRecord["logs"]) : []),
      ].sort((a, b) => Number(a?.timestamp || 0) - Number(b?.timestamp || 0));
      return {
        ...o,
        ref_document: {
          ...existingRef,
          ...(gdnNum ? { gdn_number: gdnNum } : {}),
          ...(grtnNum ? { grtn_number: grtnNum } : {}),
          ...(mergedProofs.length > 0 ? { proof_images: mergedProofs } : {}),
        },
        logs: combinedLogs,
        chain_name:
          (o.outlet_id ? addrChainMap.get(o.outlet_id) : undefined) ||
          chainByBuyerId.get(o.buyer_id) ||
          o.buyer_name,
      };
    });
  return c.json({ orders: filtered });
});

consignmentRoutes.post("/orders", async (c) => {
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

  const orderType = String(body.order_type || "CO").toUpperCase() === "COR" ? "COR" : "CO";
  const source = String(body.source || "OP").toUpperCase() === "OT" ? "OT" : "OP";
  const sheetId = String(body.sheet_id || "").trim();
  const supplierId = String(body.supplier_id || "HSG").trim() || "HSG";
  const buyerId = String(body.buyer_id || "").trim();
  const outletId = body.outlet_id ? String(body.outlet_id).trim() : null;
  const items = Array.isArray(body.items) ? (body.items as ConsignmentLineItem[]) : [];

  if (!buyerId || items.length === 0) {
    return c.json({ error: "buyer_id and at least one item are required." }, 400);
  }

  const [buyerRow, supplierRow, existingOrders] = await Promise.all([
    supabaseQuery<Record<string, unknown>>(c.env, "buyer_registries", {
      filters: { id: buyerId },
      single: true,
    }),
    supplierId !== "HSG"
      ? supabaseQuery<Record<string, unknown>>(c.env, "supplier_registries", {
          filters: { id: supplierId },
          single: true,
        })
      : Promise.resolve(null),
    supabaseQuery<ConsignmentOrderRecord[]>(c.env, "orders_consignment", {
      select: "doc_number",
      limit: 5000,
    }).then((r) => r || []),
  ]);

  const docNumber = nextRunningNumber(
    orderType,
    existingOrders.map((o) => o.doc_number)
  );
  const buyerName = String(buyerRow?.buyer_name || body.buyer_name || "").trim();
  const supplierName =
    supplierId === "HSG"
      ? "HSG GLOBAL"
      : String(supplierRow?.supplier_name || body.supplier_name || "").trim();
  const outletName = String(body.outlet_name || "").trim();
  const deliveryAddress = String(body.delivery_address || "").trim();
  const actorName = String(body.created_by || session?.name || "System");
  const now = Date.now();
  const status: ConsignmentOrderRecord["status"] = "Pending";

  const cleanItems = items.map((it) => ({
    sku: String(it.sku || "").trim().toUpperCase(),
    stock_number: String((it as unknown as Record<string, unknown>).stock_number || "").trim().toUpperCase(),
    barcode: String(it.barcode || "").trim(),
    product_name: String(it.product_name || it.sku || "").trim().toUpperCase(),
    uom: String(it.uom || "EA").trim() || "EA",
    qty: Math.max(0, Number(it.qty) || 0),
    packing: Math.max(1, Number(it.packing) || 1),
    remark: String(it.remark || "").trim(),
    unit_price: round2(Number(it.unit_price) || 0),
  }));

  const created = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    method: "POST",
    body: {
      id: crypto.randomUUID(),
      doc_number: docNumber,
      order_type: orderType,
      source,
      supplier_id: supplierId,
      supplier_name: supplierName,
      buyer_id: buyerId,
      buyer_name: buyerName,
      outlet_id: outletId,
      outlet_name: outletName,
      delivery_address: deliveryAddress,
      delivery_date: String(body.delivery_date || "").trim(),
      status,
      items: cleanItems,
      ref_document: {},
      remark: String(body.remark || "").trim(),
      logs: [
        {
          action: `${orderType} Created (${source})`,
          actionBy: actorName,
          remark: "Status: Pending",
          timestamp: now,
        },
      ],
      created_by: actorName,
      confirmed_by: "",
      confirmed_at: null,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await Promise.all([
    invalidateTableCache(c.env, "orders_consignment"),
    invalidateKvKeys(c.env, ["orders_pending_counts_v1"]),
  ]);
  return c.json({ order: created }, 201);
});

consignmentRoutes.patch("/orders/:id", async (c) => {
  const id = c.req.param("id");
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const existing = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Order not found." }, 404);
  if (existing.status !== "Pending") {
    return c.json({ error: "Only Pending orders can be edited." }, 400);
  }

  const editSource = String(body.edit_source || body.source || "OP").toUpperCase() === "OT" ? "OT" : "OP";
  const actorName = String(body.updated_by || session?.name || "System");
  const now = Date.now();

  const patch: Record<string, unknown> = { updated_at: now };
  if (typeof body.buyer_id === "string" && body.buyer_id.trim()) {
    const buyerRow = await supabaseQuery<Record<string, unknown>>(c.env, "buyer_registries", {
      filters: { id: body.buyer_id.trim() },
      single: true,
    });
    patch.buyer_id = body.buyer_id.trim();
    patch.buyer_name = String(buyerRow?.buyer_name || body.buyer_name || existing.buyer_name).trim();
  }
  if (body.outlet_id !== undefined) {
    patch.outlet_id = body.outlet_id ? String(body.outlet_id).trim() : null;
  }
  if (typeof body.outlet_name === "string") patch.outlet_name = body.outlet_name.trim();
  if (typeof body.delivery_address === "string") patch.delivery_address = body.delivery_address.trim();
  if (typeof body.delivery_date === "string") patch.delivery_date = body.delivery_date.trim();
  if (typeof body.remark === "string") patch.remark = body.remark.trim();
  if (Array.isArray(body.items)) {
    const cleanItems = (body.items as ConsignmentLineItem[])
      .map((it) => ({
        sku: String(it.sku || "").trim().toUpperCase(),
        stock_number: String((it as unknown as Record<string, unknown>).stock_number || "").trim().toUpperCase(),
        barcode: String(it.barcode || "").trim(),
        product_name: String(it.product_name || it.sku || "").trim().toUpperCase(),
        uom: String(it.uom || "EA").trim() || "EA",
        qty: Math.max(0, Number(it.qty) || 0),
        packing: Math.max(1, Number(it.packing) || 1),
        remark: String(it.remark || "").trim(),
        unit_price: round2(Number(it.unit_price) || 0),
      }))
      .filter((it) => it.sku && it.qty > 0);
    if (cleanItems.length === 0) {
      return c.json({ error: "At least one valid item is required." }, 400);
    }
    patch.items = cleanItems;
  }

  patch.logs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: `${existing.order_type} Edited (${editSource})`,
      actionBy: actorName,
      remark: typeof body.remark === "string" ? body.remark.trim() : "",
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });
  await Promise.all([
    invalidateTableCache(c.env, "orders_consignment"),
    invalidateKvKeys(c.env, ["orders_pending_counts_v1"]),
  ]);
  return c.json({ order: updated });
});

consignmentRoutes.post("/orders/:id/send-to-mf", async (c) => {
  const id = c.req.param("id");
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const actorName = session?.name || "Admin";
  const existing = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Order not found." }, 404);
  if (existing.supplier_id !== "HSG") {
    return c.json({ error: "Only HSG Global consignment orders can be sent to Manage Fulfillment." }, 400);
  }
  if (existing.status !== "Pending") {
    return c.json({ error: `Order is already ${existing.status}.` }, 400);
  }

  const now = Date.now();
  const isReturn = String(existing.order_type || "CO") === "COR";
  const doNumber = String(existing.ref_document?.do_number || `DO-${existing.doc_number}`);
  const parsedDeliveryMs = existing.delivery_date ? new Date(existing.delivery_date).getTime() : 0;
  const orderDateMs = Number(
    existing.order_date || (Number.isFinite(parsedDeliveryMs) && parsedDeliveryMs > 0 ? parsedDeliveryMs : 0) || existing.created_at || now
  );
  let beforeCutoff = false;

  if (!isReturn) {
    const stockGate = await checkAndReserveStockForDo(c.env, {
      channel: "trade-consignment",
      doc_number: existing.doc_number,
      do_number: doNumber,
      create_date: orderDateMs,
      items: (Array.isArray(existing.items) ? existing.items : []) as Array<Record<string, unknown>>,
      action_by: actorName,
      reserve_on_hold: true,
      action_label: `Consignment DO ${doNumber}`,
    });
    if (!stockGate.ok) {
      return c.json({ error: stockGate.error, insufficient_items: stockGate.insufficient }, 400);
    }
    beforeCutoff = Boolean(stockGate.before_cutoff);
  }

  const nextRef = {
    ...(existing.ref_document || {}),
    do_number: doNumber,
    fulfillment_status: isReturn ? "Pending Collect" : "Ready to Pick",
    sent_to_mf_at: now,
    sent_to_mf_by: actorName,
  };
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Issue DO (Sent to Fulfillment)",
      actionBy: actorName,
      remark: beforeCutoff
        ? `${doNumber} issued (before stock cutoff â€” no stock reservation)`
        : `Issued ${doNumber}`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    method: "PATCH",
    filters: { id },
    body: {
      status: "In Progress",
      ref_document: nextRef,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  const resolvedLatLng =
    String((existing as unknown as Record<string, unknown>).lat_lng || "").trim() ||
    (await resolveBuyerAddressLatLng(c.env, {
      buyer_id: existing.buyer_id,
      buyer_name: existing.buyer_name,
      address_id: existing.outlet_id || undefined,
      postal_code: existing.postal_code || undefined,
      location_name: existing.outlet_name || undefined,
      delivery_address: existing.delivery_address || undefined,
    }));

  await sendToFulfillment(c.env, {
    type: isReturn ? "Return" : "Deliver",
    source_channel: "trade-consignment",
    source_table: "orders_consignment",
    source_id: id,
    source_doc_number: existing.doc_number,
    do_number: doNumber,
    po_number: existing.doc_number,
    create_date: Number(existing.order_date || now),
    delivery_date: Number(existing.order_date || now),
    buyer_name: String(existing.buyer_name || ""),
    chain_name: String(existing.chain_name || ""),
    location_name: String(existing.outlet_name || ""),
    delivery_address: String(existing.delivery_address || ""),
    postal_code: String(existing.postal_code || ""),
    lat_lng: resolvedLatLng,
    buyer_details: {
      buyer_name: existing.buyer_name || "",
      chain_name: existing.chain_name || "",
      location_name: existing.outlet_name || "",
      delivery_address: existing.delivery_address || "",
      postal_code: existing.postal_code || "",
    },
    items: (Array.isArray(existing.items) ? existing.items : []) as Array<Record<string, unknown>>,
    action_by: actorName,
  }).catch((err) => console.error("sendToFulfillment (trade-consignment) failed:", err));

  await Promise.all([
    invalidateTableCache(c.env, "orders_consignment"),
    invalidateKvKeys(c.env, ["orders_pending_counts_v1"]),
  ]);
  return c.json({ order: updated });
});

consignmentRoutes.post("/orders/:id/revoke-do", async (c) => {
  const id = c.req.param("id");
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const actorName = session?.name || "Admin";
  const existing = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Order not found." }, 404);
  if ((existing.supplier_id || "HSG") !== "HSG") {
    return c.json({ error: "Only HSG Global consignment orders have DO in Fulfillment." }, 400);
  }
  if (existing.status === "Delivered" || existing.status === "Collected") {
    return c.json({ error: "Cannot revoke DO after order is Delivered." }, 400);
  }

  const now = Date.now();
  const prevDo = String(existing.ref_document?.do_number || "");
  await Promise.all([
    supabaseQuery(c.env, "orders_fulfillment", {
      method: "DELETE",
      filters: { consignment_order_id: existing.doc_number },
    }),
    supabaseQuery(c.env, "orders_fulfillment", {
      method: "DELETE",
      filters: { id: `MF-CO-${existing.doc_number}` },
    }),
  ]);

  const nextRef: Record<string, unknown> = { ...(existing.ref_document || {}) };
  delete nextRef.do_number;
  delete nextRef.fulfillment_status;
  delete nextRef.sent_to_mf_at;
  delete nextRef.sent_to_mf_by;

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "DO Revoked",
      actionBy: actorName,
      remark: `${prevDo || existing.doc_number} revoked and returned to Pending`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    method: "PATCH",
    filters: { id },
    body: {
      status: "Pending",
      ref_document: nextRef,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  await Promise.all([
    invalidateTableCache(c.env, "orders_consignment"),
    invalidateTableCache(c.env, "orders_fulfillment_hydrated"),
    invalidateKvKeys(c.env, ["orders_pending_counts_v1"]),
  ]);
  return c.json({ order: updated });
});

consignmentRoutes.post("/orders/:id/note", async (c) => {
  const id = c.req.param("id");
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const body = (await c.req.json().catch(() => ({}))) as { note?: string };
  const noteText = typeof body.note === "string" ? body.note.trim() : "";
  if (!noteText) return c.json({ error: "Note is required." }, 400);

  const actorName = session?.name || "Admin";
  const existing = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Order not found." }, 404);

  const now = Date.now();
  const prevNotes = Array.isArray(existing.ref_document?.notes)
    ? (existing.ref_document!.notes as Array<Record<string, unknown>>)
    : [];
  const nextRef: Record<string, unknown> = {
    ...(existing.ref_document || {}),
    notes: [...prevNotes, { text: noteText, by: actorName, at: now }],
  };
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Note Added",
      actionBy: actorName,
      remark: noteText,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    method: "PATCH",
    filters: { id },
    body: {
      ref_document: nextRef,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "orders_consignment");
  return c.json({ order: updated });
});

consignmentRoutes.post("/orders/:id/generate-gdn", async (c) => {
  const id = c.req.param("id");
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const source = String(body.source || "OP").toUpperCase() === "OT" ? "OT" : "OP";
  const actorName = String(body.actor_name || session?.name || (source === "OT" ? "Supplier" : "Admin"));

  const existing = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Order not found." }, 404);
  if (existing.supplier_id === "HSG") {
    return c.json({ error: "HSG Global orders must go through Manage Fulfillment (MF)." }, 400);
  }
  if (existing.status !== "Pending") {
    return c.json({ error: `Order is already ${existing.status}.` }, 400);
  }

  const rawProofs = Array.isArray(body.proof_images)
    ? body.proof_images.map((x) => String(x || "").trim()).filter(Boolean)
    : [];
  if (rawProofs.length < 2 || rawProofs.length > 8) {
    return c.json({ error: "Please attach between 2 and 8 proof images." }, 400);
  }

  const uploadedUrls: string[] = [];
  for (let i = 0; i < rawProofs.length; i++) {
    const raw = rawProofs[i];
    if (raw.startsWith("data:")) {
      if (!c.env.R2_BUCKET) {
        return c.json({ error: "Storage bucket is not configured." }, 500);
      }
      const url = await uploadPickerProofToR2(
        c.env.R2_BUCKET,
        existing.doc_number,
        raw,
        `cons-proof-${i + 1}`
      );
      if (url) uploadedUrls.push(url);
    } else {
      uploadedUrls.push(raw);
    }
  }
  if (uploadedUrls.length < 2) {
    return c.json({ error: "Failed to process proof images (minimum 2 required)." }, 400);
  }

  const now = Date.now();
  const isReturn = existing.order_type === "COR";
  const noteNumber = isReturn
    ? `GRTN-${existing.doc_number}`
    : `GDN-${existing.doc_number}`;
  const nextStatus: ConsignmentOrderRecord["status"] = isReturn ? "Collected" : "Delivered";

  const nextRef = {
    ...(existing.ref_document || {}),
    ...(isReturn ? { grtn_number: noteNumber } : { gdn_number: noteNumber }),
    proof_images: uploadedUrls,
    delivered_at: now,
    confirmed_source: source,
  };
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: `${isReturn ? "GRTN" : "GDN"} Generated (${source})`,
      actionBy: actorName,
      remark: `${noteNumber} (${uploadedUrls.length} proof images)`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    method: "PATCH",
    filters: { id },
    body: {
      status: nextStatus,
      ref_document: nextRef,
      confirmed_by: actorName,
      confirmed_at: now,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  await applyConsignmentInventoryMovement(c.env, existing, actorName);

  await Promise.all([
    invalidateTableCache(c.env, "orders_consignment"),
    invalidateTableCache(c.env, "consignment_inventory"),
    invalidateTableCache(c.env, "consignment_ledger"),
    invalidateKvKeys(c.env, ["orders_pending_counts_v1"]),
  ]);
  return c.json({ order: updated });
});

consignmentRoutes.post("/orders/:id/revoke-gdn", async (c) => {
  const id = c.req.param("id");
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const source = String(body.source || "OP").toUpperCase();
  if (source === "OT") {
    return c.json({ error: "Suppliers cannot revoke GDN/GRTN. Contact HSG Admin." }, 403);
  }
  const actorName = session?.name || "Admin";

  const existing = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Order not found." }, 404);
  if (existing.supplier_id === "HSG") {
    return c.json({ error: "HSG Global fulfillment orders cannot be revoked here." }, 400);
  }
  if (existing.status !== "Delivered" && existing.status !== "Collected") {
    return c.json({ error: "Only Delivered or Collected orders can be revoked." }, 400);
  }

  const now = Date.now();
  const isReturn = existing.order_type === "COR";
  const prevNote = String(
    (isReturn ? existing.ref_document?.grtn_number : existing.ref_document?.gdn_number) || ""
  );

  // Reverse outlet buyer stock
  for (const item of existing.items || []) {
    if (Number(item.qty) <= 0) continue;
    await adjustInventoryAndLedger(c.env, {
      supplier_id: existing.supplier_id || "HSG",
      supplier_name: existing.supplier_name || "",
      buyer_id: existing.buyer_id,
      buyer_name: existing.buyer_name,
      outlet_id: existing.outlet_id || "DEFAULT",
      outlet_name: existing.outlet_name || "-",
      delivery_address: existing.delivery_address,
      sku: item.sku,
      barcode: item.barcode,
      product_name: item.product_name,
      ref_type: "ADJUST",
      ref_doc: `${prevNote || existing.doc_number} (REVOKED)`,
      qty_delta_delivered: isReturn ? 0 : -Number(item.qty),
      qty_delta_returned: isReturn ? -Number(item.qty) : 0,
      remark: `Revoked ${isReturn ? "GRTN" : "GDN"} ${prevNote || existing.doc_number}`,
      action_by: actorName,
    });
  }

  const nextRef: Record<string, unknown> = { ...(existing.ref_document || {}) };
  delete nextRef.gdn_number;
  delete nextRef.grtn_number;
  delete nextRef.proof_images;
  delete nextRef.delivered_at;

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: `${isReturn ? "GRTN" : "GDN"} Revoked (OP)`,
      actionBy: actorName,
      remark: `${prevNote || existing.doc_number} reverted to Pending; outlet stock reversed`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    method: "PATCH",
    filters: { id },
    body: {
      status: "Pending",
      ref_document: nextRef,
      confirmed_by: "",
      confirmed_at: null,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  await Promise.all([
    invalidateTableCache(c.env, "orders_consignment"),
    invalidateTableCache(c.env, "consignment_inventory"),
    invalidateTableCache(c.env, "consignment_ledger"),
    invalidateKvKeys(c.env, ["orders_pending_counts_v1"]),
  ]);
  return c.json({ order: updated });
});

consignmentRoutes.post("/orders/:id/confirm", async (c) => {
  const id = c.req.param("id");
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const actorName = session?.name || "Admin";
  const existing = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Order not found." }, 404);
  if (existing.status !== "Pending") {
    return c.json({ error: `Order is already ${existing.status}.` }, 400);
  }

  const now = Date.now();
  const nextStatus = existing.order_type === "CO" ? "Delivered" : "Collected";
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    { action: `Confirmed (${nextStatus})`, actionBy: actorName, timestamp: now },
  ];

  const updated = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    method: "PATCH",
    filters: { id },
    body: {
      status: nextStatus,
      confirmed_by: actorName,
      confirmed_at: now,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  for (const item of existing.items || []) {
    if (Number(item.qty) <= 0) continue;
    await adjustInventoryAndLedger(c.env, {
      supplier_id: existing.supplier_id,
      supplier_name: existing.supplier_name,
      buyer_id: existing.buyer_id,
      buyer_name: existing.buyer_name,
      outlet_id: existing.outlet_id || "DEFAULT",
      outlet_name: existing.outlet_name || "-",
      delivery_address: existing.delivery_address,
      sku: item.sku,
      barcode: item.barcode,
      product_name: item.product_name,
      ref_type: existing.order_type,
      ref_doc: existing.doc_number,
      qty_delta_delivered: existing.order_type === "CO" ? Number(item.qty) : 0,
      qty_delta_returned: existing.order_type === "COR" ? Number(item.qty) : 0,
      remark: existing.remark,
      action_by: actorName,
    });
  }

  await Promise.all([
    invalidateTableCache(c.env, "orders_consignment"),
    invalidateTableCache(c.env, "consignment_inventory"),
    invalidateTableCache(c.env, "consignment_ledger"),
  ]);
  return c.json({ order: updated });
});

consignmentRoutes.delete("/orders/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Order not found." }, 404);
  if (existing.status !== "Pending") {
    return c.json({ error: "Only Pending orders can be deleted." }, 400);
  }
  await supabaseQuery(c.env, "orders_consignment", {
    method: "DELETE",
    filters: { id },
  });
  await Promise.all([
    invalidateTableCache(c.env, "orders_consignment"),
    invalidateKvKeys(c.env, ["orders_pending_counts_v1"]),
  ]);
  return c.json({ ok: true });
});

// ==========================================
// 4. CONSIGNMENT INVENTORY & LEDGER
// ==========================================
consignmentRoutes.get("/inventory", async (c) => {
  const supplierId = c.req.query("supplier_id")?.trim();
  const buyerId = c.req.query("buyer_id")?.trim();
  const outletId = c.req.query("outlet_id")?.trim();

  const [all, addresses, chains, buyers] = await Promise.all([
    cachedTableMirror<ConsignmentInventoryRecord[]>(
      c.env,
      "consignment_inventory",
      async () =>
        (await supabaseQuery<ConsignmentInventoryRecord[]>(c.env, "consignment_inventory", {
          order: "updated_at.desc",
          limit: 5000,
        })) || []
    ),
    cachedTableMirror<Array<{ id: string; location_name?: string; full_address?: string; chain_id?: string | null }>>(
      c.env,
      "buyer_addresses",
      async () =>
        (await supabaseQuery<Array<{ id: string; location_name?: string; full_address?: string; chain_id?: string | null }>>(
          c.env,
          "buyer_addresses",
          { select: "id,location_name,full_address,chain_id", limit: 5000 }
        )) || []
    ),
    cachedTableMirror<Array<{ id: string; chain_name?: string }>>(
      c.env,
      "buyer_chains",
      async () =>
        (await supabaseQuery<Array<{ id: string; chain_name?: string }>>(c.env, "buyer_chains", {
          select: "id,chain_name",
          limit: 1000,
        })) || []
    ),
    cachedTableMirror<Array<{ id: string; buyer_name?: string }>>(
      c.env,
      "buyer_registries",
      async () =>
        (await supabaseQuery<Array<{ id: string; buyer_name?: string }>>(
          c.env,
          "buyer_registries",
          { select: "id,buyer_name", limit: 1000 }
        )) || []
    ),
  ]);

  const addrMap = new Map(addresses.map((a) => [a.id, a]));
  const chainMap = new Map(chains.map((ch) => [ch.id, ch]));
  const buyerMap = new Map(buyers.map((b) => [b.id, b]));

  const filtered = all
    .filter((r) => {
      if (supplierId && r.supplier_id !== supplierId) return false;
      if (buyerId && r.buyer_id !== buyerId) return false;
      if (outletId && r.outlet_id !== outletId) return false;
      return true;
    })
    .map((r) => {
      const addr = r.outlet_id ? addrMap.get(r.outlet_id) : undefined;
      const chain = addr?.chain_id ? chainMap.get(addr.chain_id) : undefined;
      const buyer = r.buyer_id ? buyerMap.get(r.buyer_id) : undefined;
      return {
        ...r,
        outlet_name: addr?.location_name || r.outlet_name,
        delivery_address: addr?.full_address || r.delivery_address,
        buyer_name: chain?.chain_name || buyer?.buyer_name || r.buyer_name,
      };
    });
  return c.json({ inventory: filtered });
});

consignmentRoutes.get("/ledger", async (c) => {
  const supplierId = c.req.query("supplier_id")?.trim();
  const buyerId = c.req.query("buyer_id")?.trim();
  const outletId = c.req.query("outlet_id")?.trim();
  const sku = c.req.query("sku")?.trim().toUpperCase();

  const all = await cachedTableMirror<ConsignmentLedgerRecord[]>(
    c.env,
    "consignment_ledger",
    async () =>
      (await supabaseQuery<ConsignmentLedgerRecord[]>(c.env, "consignment_ledger", {
        order: "created_at.desc",
        limit: 5000,
      })) || []
  );

  const filtered = all.filter((r) => {
    if (supplierId && r.supplier_id !== supplierId) return false;
    if (buyerId && r.buyer_id !== buyerId) return false;
    if (outletId && r.outlet_id !== outletId) return false;
    if (sku && r.sku !== sku) return false;
    return true;
  });
  return c.json({ ledger: filtered });
});

// ==========================================
// 5. CONSIGNMENT SCAN SALES & OCR
// ==========================================
consignmentRoutes.get("/scan-sales", async (c) => {
  const supplierId = c.req.query("supplier_id")?.trim();
  const buyerId = c.req.query("buyer_id")?.trim();

  const all = await cachedTableMirror<ConsignmentScanSaleRecord[]>(
    c.env,
    "consignment_scan_sales",
    async () =>
      (await supabaseQuery<ConsignmentScanSaleRecord[]>(c.env, "consignment_scan_sales", {
        order: "created_at.desc",
        limit: 5000,
      })) || []
  );
  const filtered = all.filter((s) => {
    if (supplierId && s.supplier_id !== supplierId) return false;
    if (buyerId && s.buyer_id !== buyerId) return false;
    return true;
  });
  return c.json({ scan_sales: filtered });
});

consignmentRoutes.post("/scan-sales/ocr", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const imageBase64 = String(body.image_base64 || "").trim();
  const mimeType = String(body.mime_type || "image/jpeg").trim();
  const buyerId = String(body.buyer_id || "").trim();

  if (!imageBase64 || !buyerId) {
    return c.json({ error: "image_base64 and buyer_id are required." }, 400);
  }

  const apiKey = await resolveGeminiApiKey(c.env);
  if (!apiKey) {
    return c.json({ error: "Gemini_API key is not configured." }, 500);
  }

  const goods =
    (await supabaseQuery<ConsignmentGoodsRecord[]>(c.env, "consignment_goods", {
      filters: { buyer_id: buyerId },
      limit: 1000,
    })) || [];

  const catalogHint = goods
    .map((g) => `${g.sku} | ${g.barcode || "-"} | ${g.product_name} | $${g.unit_price}`)
    .join("\n");

  const prompt = `Extract Scan Sales / Consignment Sales Statement from this document.
Match items against this Buyer's Consignment Goods list when possible:
${catalogHint}

Return strict JSON:
{
  "period_start": "YYYY-MM-DD or empty",
  "period_end": "YYYY-MM-DD or empty",
  "outlet_name": "store/outlet name if shown or empty",
  "items": [
    { "sku": "...", "barcode": "...", "product_name": "...", "qty": 0, "amount": 0 }
  ]
}`;

  const rawText = await callGeminiOcr(apiKey, prompt, imageBase64, mimeType);
  const parsed = JSON.parse(rawText) as {
    period_start?: string;
    period_end?: string;
    outlet_name?: string;
    items?: Array<Record<string, unknown>>;
  };

  return c.json({
    period_start: parsed.period_start || "",
    period_end: parsed.period_end || "",
    outlet_name: parsed.outlet_name || "",
    items: (parsed.items || []).map((it) => ({
      sku: String(it.sku || "").trim().toUpperCase(),
      barcode: String(it.barcode || "").trim(),
      product_name: String(it.product_name || "").trim().toUpperCase(),
      qty: Number(it.qty) || 0,
      amount: round2(Number(it.amount) || 0),
    })),
  });
});

consignmentRoutes.post("/scan-sales", async (c) => {
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const actorName = session?.name || "Admin";
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

  const buyerId = String(body.buyer_id || "").trim();
  const outletId = body.outlet_id ? String(body.outlet_id).trim() : null;
  const outletName = String(body.outlet_name || "").trim();
  const items = Array.isArray(body.items) ? (body.items as ConsignmentScanSaleItem[]) : [];

  if (!buyerId || items.length === 0) {
    return c.json({ error: "buyer_id and items are required." }, 400);
  }

  const [buyerRow, goods, existingSs] = await Promise.all([
    supabaseQuery<Record<string, unknown>>(c.env, "buyer_registries", {
      filters: { id: buyerId },
      single: true,
    }),
    supabaseQuery<ConsignmentGoodsRecord[]>(c.env, "consignment_goods", {
      filters: { buyer_id: buyerId },
      limit: 1000,
    }).then((r) => r || []),
    supabaseQuery<ConsignmentScanSaleRecord[]>(c.env, "consignment_scan_sales", {
      select: "ss_number",
      limit: 5000,
    }).then((r) => r || []),
  ]);

  const ssNumber = nextRunningNumber(
    "SS",
    existingSs.map((s) => s.ss_number)
  );
  const buyerName = String(buyerRow?.buyer_name || body.buyer_name || "").trim();
  const supplierId = String(body.supplier_id || goods[0]?.supplier_id || "HSG");
  const supplierName = String(body.supplier_name || goods[0]?.supplier_name || "HSG GLOBAL");

  const cleanItems = items.map((it) => ({
    sku: String(it.sku || "").trim().toUpperCase(),
    stock_number: String((it as unknown as Record<string, unknown>).stock_number || "").trim().toUpperCase(),
    barcode: String(it.barcode || "").trim(),
    product_name: String(it.product_name || it.sku || "").trim().toUpperCase(),
    qty: Math.max(0, Number(it.qty) || 0),
    unit_price: round2(Number(it.unit_price) || 0),
    amount: round2(Number(it.amount) || 0),
  }));

  const ssTotal = round2(cleanItems.reduce((s, it) => s + Number(it.amount || 0), 0));
  const commType = body.commission_type === "fixed" ? "fixed" : "percent";
  const commValue = Number(body.commission_value) || 0;
  const commAmount =
    commType === "fixed" ? round2(commValue) : round2((ssTotal * commValue) / 100);
  const netBalance = round2(Math.max(0, ssTotal - commAmount));
  const gstSr9 = round2(netBalance * 0.09);
  const totalInvoice = round2(netBalance + gstSr9);
  const now = Date.now();

  const created = await supabaseQuery<ConsignmentScanSaleRecord>(
    c.env,
    "consignment_scan_sales",
    {
      method: "POST",
      body: {
        id: crypto.randomUUID(),
        ss_number: ssNumber,
        inv_number: "",
        supplier_id: supplierId,
        supplier_name: supplierName,
        buyer_id: buyerId,
        buyer_name: buyerName,
        outlet_id: outletId,
        outlet_name: outletName,
        period_start: String(body.period_start || "").trim(),
        period_end: String(body.period_end || "").trim(),
        items: cleanItems,
        ss_total: ssTotal,
        commission_type: commType,
        commission_value: commValue,
        commission_amount: commAmount,
        net_balance: netBalance,
        gst_sr9: gstSr9,
        total_invoice: totalInvoice,
        image_r2_key: String(body.image_r2_key || ""),
        status: "Saved",
        created_by: actorName,
        invoiced_at: null,
        created_at: now,
        updated_at: now,
      },
      single: true,
    }
  );

  // Deduct sold qty from Consignment Inventory & record Ledger
  for (const it of cleanItems) {
    if (it.qty <= 0) continue;
    const matchedGood = goods.find((g) => g.sku.toUpperCase() === it.sku);
    await adjustInventoryAndLedger(c.env, {
      supplier_id: matchedGood?.supplier_id || supplierId,
      supplier_name: matchedGood?.supplier_name || supplierName,
      buyer_id: buyerId,
      buyer_name: buyerName,
      outlet_id: outletId || "DEFAULT",
      outlet_name: outletName || "-",
      sku: it.sku,
      barcode: it.barcode,
      product_name: it.product_name,
      ref_type: "SCAN_SALES",
      ref_doc: ssNumber,
      qty_delta_sold: it.qty,
      remark: `Scan Sales ${body.period_start || ""} to ${body.period_end || ""}`.trim(),
      action_by: actorName,
    });
  }

  await Promise.all([
    invalidateTableCache(c.env, "consignment_scan_sales"),
    invalidateTableCache(c.env, "consignment_inventory"),
    invalidateTableCache(c.env, "consignment_ledger"),
  ]);
  return c.json({ scan_sale: created }, 201);
});

consignmentRoutes.post("/scan-sales/:id/invoice", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const existing = await supabaseQuery<ConsignmentScanSaleRecord>(
    c.env,
    "consignment_scan_sales",
    { filters: { id }, single: true }
  );
  if (!existing) return c.json({ error: "Scan Sale not found." }, 404);

  const orbitInvNumber = generateOrbitInvNumber();
  const millionInv = String(body.million_inv_number || body.inv_number || "").trim();
  const invNumber = millionInv || orbitInvNumber;
  const now = Date.now();
  const updated = await supabaseQuery<ConsignmentScanSaleRecord>(
    c.env,
    "consignment_scan_sales",
    {
      method: "PATCH",
      filters: { id },
      body: {
        inv_number: invNumber,
        status: "Invoiced",
        invoiced_at: now,
        updated_at: now,
      },
      single: true,
    }
  );

  const session = await resolveSessionAccount(c.env, c.req.header("Authorization")).catch(() => null);
  const actor = String(session?.name || session?.email || "Admin");
  const ssItems = Array.isArray(existing.items) ? existing.items : [];
  await createUnifiedInvoice(c.env, {
    inv_number: orbitInvNumber,
    million_inv_number: millionInv,
    buyer_details: {
      buyer_id: existing.buyer_id,
      buyer_name: existing.buyer_name,
    },
    source: "Consignment",
    bill_to: existing.buyer_name,
    items: ssItems.map((it) => ({
      sku: String(it.sku || ""),
      product_name: String(it.product_name || ""),
      qty: Number(it.qty || 0),
      unit_price: Number(it.unit_price || 0),
      tax_type: "SR9",
    })),
    created_by: actor,
    links: [
      {
        ref_id: existing.id,
        allocated_amount: Number(existing.ss_total || 0),
      },
    ],
  }).catch((err) => console.error("createUnifiedInvoice (Consignment) failed:", err));

  await invalidateTableCache(c.env, "consignment_scan_sales");
  await invalidateTableCache(c.env, "invoices");
  return c.json({ scan_sale: updated });
});

consignmentRoutes.post("/scan-sales/:id/revoke-invoice", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<ConsignmentScanSaleRecord>(
    c.env,
    "consignment_scan_sales",
    { filters: { id }, single: true }
  );
  if (!existing) return c.json({ error: "Scan Sale not found." }, 404);

  const updated = await supabaseQuery<ConsignmentScanSaleRecord>(
    c.env,
    "consignment_scan_sales",
    {
      method: "PATCH",
      filters: { id },
      body: {
        inv_number: "",
        status: "Saved",
        invoiced_at: null,
        updated_at: Date.now(),
      },
      single: true,
    }
  );

  const invLinks =
    (await supabaseQuery<Array<{ invoice_id: string }>>(c.env, "invoice_order_links", {
      select: "invoice_id",
      filters: { ref_id: id },
    }).catch(() => [])) || [];
  for (const lnk of invLinks) {
    if (lnk.invoice_id) {
      await supabaseQuery(c.env, "invoices", {
        method: "DELETE",
        filters: { id: lnk.invoice_id },
      }).catch(() => {});
    }
  }

  await invalidateTableCache(c.env, "consignment_scan_sales");
  await invalidateTableCache(c.env, "invoices");
  return c.json({ scan_sale: updated });
});

consignmentRoutes.delete("/scan-sales/:id", async (c) => {
  const id = c.req.param("id");
  const session = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  const actorName = session?.name || "Admin";
  const existing = await supabaseQuery<ConsignmentScanSaleRecord>(
    c.env,
    "consignment_scan_sales",
    { filters: { id }, single: true }
  );
  if (!existing) return c.json({ error: "Scan Sale not found." }, 404);
  if (existing.inv_number) {
    return c.json({ error: "Revoke Invoice before deleting Scan Sale." }, 400);
  }

  // Reverse inventory deduction
  for (const it of existing.items || []) {
    if (Number(it.qty) <= 0) continue;
    await adjustInventoryAndLedger(c.env, {
      supplier_id: existing.supplier_id,
      supplier_name: existing.supplier_name,
      buyer_id: existing.buyer_id,
      buyer_name: existing.buyer_name,
      outlet_id: existing.outlet_id || "DEFAULT",
      outlet_name: existing.outlet_name || "-",
      sku: it.sku,
      barcode: it.barcode,
      product_name: it.product_name,
      ref_type: "ADJUST",
      ref_doc: existing.ss_number,
      qty_delta_sold: -Number(it.qty),
      remark: `Reversed deleted Scan Sale ${existing.ss_number}`,
      action_by: actorName,
    });
  }

  await supabaseQuery(c.env, "consignment_scan_sales", {
    method: "DELETE",
    filters: { id },
  });
  await Promise.all([
    invalidateTableCache(c.env, "consignment_scan_sales"),
    invalidateTableCache(c.env, "consignment_inventory"),
    invalidateTableCache(c.env, "consignment_ledger"),
  ]);
  return c.json({ ok: true });
});

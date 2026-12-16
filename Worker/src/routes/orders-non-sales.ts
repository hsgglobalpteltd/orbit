import { Hono } from "hono";
import { invalidateKvKeys, supabaseQuery } from "../lib/supabase";
import {
  aggregateOrderItemsQtyEa,
  recordStockMovement,
  resolveLineItemQtyEa,
  resolveWarehouseForChannel,
  validateStockAvailability,
} from "../lib/warehouse-ledger";
import type { AppEnv } from "./users";

export const ordersNonSalesRoutes = new Hono<AppEnv>();

ordersNonSalesRoutes.use("*", async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.ok) {
    await invalidateKvKeys(c.env, ["orders_pending_counts_v1"]);
  }
});

export interface NonSalesDoItem {
  sku: string;
  product_name: string;
  qty: number;
  delivered_qty?: number;
  returned_qty?: number;
  uom: string;
  unit_price?: number;
  total_price?: number;
  pack_size?: string;
  image_url?: string;
}

export interface NonSalesBillParticular {
  party_type: "HSG Global" | "Recipient" | "3rd Party" | "Company";
  party_source: "supplier" | "buyer" | "custom";
  company_code: string;
  party_name: string;
  particulars: string;
  share_pct: number | null;
  amount: number | null;
  ref_number: string;
}

export interface OrderNonSalesRecord {
  id: string;
  do_number: string;
  purpose: string;
  sov_number: string;
  status: string;
  fulfillment_type: string;
  appointment_at: number | null;
  recipient_name: string;
  recipient_phone: string;
  delivery_address: string;
  postal_code: string;
  delivery_instruction: string;
  remark: string;
  items: NonSalesDoItem[];
  is_chargeable: boolean;
  charge_split_mode: "single" | "split";
  bill_to: string;
  bill_particulars: NonSalesBillParticular[];
  do_snapshot_url: string;
  picker_name: string;
  picked_at: number | null;
  picking_proof_url: string;
  driver_name: string;
  delivered_at: number | null;
  delivery_proof_url: string;
  logs: Array<{
    action: string;
    actionBy: string;
    remark?: string;
    timestamp: number;
    photoUrl?: string;
  }>;
  created_by: string;
  created_at: number;
  updated_at: number;
}

function makeDoDatePrefix(ts = Date.now()): string {
  const d = new Date(ts + 8 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `NSO${y}${m}${day}`;
}

function sanitizeItems(raw: unknown): NonSalesDoItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((it) => {
      const r = (it || {}) as Record<string, unknown>;
      const qty = Math.max(0, Number(r.qty) || 0);
      const deliveredQty =
        r.delivered_qty !== undefined && r.delivered_qty !== null
          ? Math.max(0, Number(r.delivered_qty) || 0)
          : qty;
      const returnedQty = Math.min(
        deliveredQty,
        Math.max(0, Number(r.returned_qty) || 0)
      );
      const netQty = Math.max(0, deliveredQty - returnedQty);
      const unitPrice = Math.max(0, Number(r.unit_price) || 0);
      const totalPrice =
        r.total_price !== undefined && r.total_price !== null
          ? Math.max(0, Number(r.total_price) || 0)
          : Math.round(netQty * unitPrice * 100) / 100;
      return {
        sku: String(r.sku || "").trim().toUpperCase(),
        product_name: String(r.product_name || "").trim(),
        qty,
        delivered_qty: deliveredQty,
        returned_qty: returnedQty,
        uom: String(r.uom || "EA").trim() || "EA",
        unit_price: unitPrice,
        total_price: totalPrice,
        pack_size: String(r.pack_size || "").trim(),
        image_url: String(r.image_url || "").trim(),
      };
    })
    .filter((it) => (it.sku || it.product_name) && it.qty > 0);
}

function sanitizeParticulars(raw: unknown): NonSalesBillParticular[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((p) => {
    const r = (p || {}) as Record<string, unknown>;
    const partyType =
      r.party_type === "HSG Global" ||
      r.party_type === "Recipient" ||
      r.party_type === "Company"
        ? r.party_type
        : "3rd Party";
    const partySource =
      r.party_source === "supplier" || r.party_source === "buyer" ? r.party_source : "custom";
    const sharePct =
      r.share_pct === null || r.share_pct === undefined || r.share_pct === ""
        ? null
        : Number(r.share_pct);
    const amount =
      r.amount === null || r.amount === undefined || r.amount === "" ? null : Number(r.amount);
    return {
      party_type: partyType,
      party_source: partySource,
      company_code: String(r.company_code || "").trim(),
      party_name: String(r.party_name || "").trim(),
      particulars: String(r.particulars || "").trim(),
      share_pct: sharePct !== null && Number.isFinite(sharePct) ? sharePct : null,
      amount: amount !== null && Number.isFinite(amount) ? amount : null,
      ref_number: String(r.ref_number || "").trim(),
    };
  });
}

// GET /api/orders-non-sales
ordersNonSalesRoutes.get("/", async (c) => {
  const status = String(c.req.query("status") || "").trim();
  const search = String(c.req.query("search") || "").trim().toLowerCase();

  const rows =
    (await supabaseQuery<OrderNonSalesRecord[]>(c.env, "orders_non_sales", {
      order: "created_at.desc",
      limit: 300,
    })) || [];

  const filtered = rows.filter((row) => {
    if (status && status !== "All" && row.status !== status) return false;
    if (search) {
      const hay = [
        row.do_number,
        row.purpose,
        row.sov_number,
        row.recipient_name,
        row.recipient_phone,
        row.delivery_address,
        row.bill_to,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  return c.json({ items: filtered });
});

// GET /api/orders-non-sales/snapshot/:filename (Serve R2 DO Snapshot PNG)
ordersNonSalesRoutes.get("/snapshot/:filename", async (c) => {
  if (!c.env.R2_BUCKET) return c.notFound();
  const filename = c.req.param("filename").replace(/[^a-zA-Z0-9._-]/g, "");
  const safeDo = filename.replace(/\.png$/i, "");
  const obj = await c.env.R2_BUCKET.get(`orders-non-sales/${safeDo}/do-snapshot.png`);
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType || "image/png",
      "Cache-Control": "public, max-age=31536000",
      "Access-Control-Allow-Origin": "*",
    },
  });
});

// GET /api/orders-non-sales/:id
ordersNonSalesRoutes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const row =
    (await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      filters: { id },
      single: true,
    })) ||
    (await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      filters: { do_number: id },
      single: true,
    }));

  if (!row) return c.json({ error: "Non-sales DO not found." }, 404);
  return c.json({ item: row });
});

// POST /api/orders-non-sales
ordersNonSalesRoutes.post("/", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const recipientName = String(body.recipient_name || "").trim();
  const deliveryAddress = String(body.delivery_address || "").trim();
  const items = sanitizeItems(body.items);

  if (!recipientName) {
    return c.json({ error: "Recipient name is required." }, 400);
  }
  if (!deliveryAddress) {
    return c.json({ error: "Delivery address is required." }, 400);
  }
  if (items.length === 0) {
    return c.json({ error: "At least one item with quantity > 0 is required." }, 400);
  }

  const nsoWh = await resolveWarehouseForChannel(c.env, "B2B");
  const nsoRequired = new Map<string, number>();
  for (const [sku, entry] of aggregateOrderItemsQtyEa(items).entries()) {
    nsoRequired.set(sku, entry.qty_ea);
  }
  const stockCheck = await validateStockAvailability(c.env, {
    warehouse_id: nsoWh.warehouse_id,
    bucket: "AVAILABLE",
    requiredBySku: nsoRequired,
    actionLabel: "Non-Sales Order",
  });
  if (!stockCheck.ok) {
    return c.json({ error: stockCheck.error, insufficient_items: stockCheck.insufficient }, 400);
  }

  const now = Date.now();
  const prefix = makeDoDatePrefix(now);
  const existingToday =
    (await supabaseQuery<Array<{ do_number: string }>>(c.env, "orders_non_sales", {
      select: "do_number",
      rawParams: [`do_number=like.${prefix}*`],
      limit: 500,
    })) || [];

  let maxSeq = 0;
  for (const r of existingToday) {
    const tail = String(r.do_number || "").slice(prefix.length);
    const m = tail.match(/^(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  const doNumber = `${prefix}${String(maxSeq + 1).padStart(3, "0")}`;
  const isChargeable = body.is_chargeable === true;
  const createdBy = String(body.created_by || "Admin").trim() || "Admin";

  const record: OrderNonSalesRecord = {
    id: doNumber,
    do_number: doNumber,
    purpose: String(body.purpose || "Sample").trim() || "Sample",
    sov_number: String(body.sov_number || "").trim(),
    status: "Ready to Pick",
    fulfillment_type:
      body.fulfillment_type === "Urgent" || body.fulfillment_type === "Appointment"
        ? body.fulfillment_type
        : "Normal",
    appointment_at:
      typeof body.appointment_at === "number" && Number.isFinite(body.appointment_at)
        ? body.appointment_at
        : null,
    recipient_name: recipientName,
    recipient_phone: String(body.recipient_phone || "").trim(),
    delivery_address: deliveryAddress,
    postal_code: String(body.postal_code || "").trim(),
    delivery_instruction: String(body.delivery_instruction || "").trim(),
    remark: String(body.remark || "").trim(),
    items,
    is_chargeable: isChargeable,
    charge_split_mode: body.charge_split_mode === "split" ? "split" : "single",
    bill_to: isChargeable ? String(body.bill_to || "").trim() : "",
    bill_particulars: isChargeable ? sanitizeParticulars(body.bill_particulars) : [],
    do_snapshot_url: "",
    picker_name: "",
    picked_at: null,
    picking_proof_url: "",
    driver_name: "",
    delivered_at: null,
    delivery_proof_url: "",
    logs: [
      {
        action: "Non-Sales DO Created",
        actionBy: createdBy,
        remark: `Purpose: ${String(body.purpose || "Sample").trim() || "Sample"}`,
        timestamp: now,
      },
    ],
    created_by: createdBy,
    created_at: now,
    updated_at: now,
  };

  const inserted = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
    method: "POST",
    body: record,
    single: true,
  });

  for (const it of items) {
    if (!it.sku) continue;
    const qtyEa = resolveLineItemQtyEa(it);
    if (qtyEa > 0) {
      await recordStockMovement(c.env, {
        warehouse_id: nsoWh.warehouse_id,
        warehouse_name: nsoWh.warehouse_name,
        sku: it.sku,
        product_name: it.product_name,
        bucket: "AVAILABLE",
        direction: "OUT",
        doc_type: "NON_SALES",
        doc_id: doNumber,
        doc_no: doNumber,
        qty_ea: qtyEa,
        transacted_at: now,
        created_by: createdBy,
        remark: `Non-Sales (${record.purpose})`,
      }).catch((err) => console.error("Warehouse Non-Sales out hook failed:", err));
    }
  }

  return c.json({ item: inserted || record }, 201);
});

// PATCH /api/orders-non-sales/:id
ordersNonSalesRoutes.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

  const existing = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Non-sales DO not found." }, 404);

  const now = Date.now();
  const updatedBy = String(body.updated_by || "Admin").trim() || "Admin";
  const isChargeable =
    body.is_chargeable !== undefined ? body.is_chargeable === true : existing.is_chargeable;

  const patch: Record<string, unknown> = {
    updated_at: now,
    is_chargeable: isChargeable,
  };
  if (body.purpose !== undefined) patch.purpose = String(body.purpose || "Sample").trim() || "Sample";
  if (body.sov_number !== undefined) patch.sov_number = String(body.sov_number || "").trim();
  if (body.recipient_name !== undefined) patch.recipient_name = String(body.recipient_name || "").trim();
  if (body.recipient_phone !== undefined) patch.recipient_phone = String(body.recipient_phone || "").trim();
  if (body.delivery_address !== undefined) patch.delivery_address = String(body.delivery_address || "").trim();
  if (body.postal_code !== undefined) patch.postal_code = String(body.postal_code || "").trim();
  if (body.delivery_instruction !== undefined)
    patch.delivery_instruction = String(body.delivery_instruction || "").trim();
  if (body.remark !== undefined) patch.remark = String(body.remark || "").trim();
  if (body.items !== undefined) {
    const items = sanitizeItems(body.items);
    if (items.length === 0) {
      return c.json({ error: "At least one item with quantity > 0 is required." }, 400);
    }
    patch.items = items;
  }
  if (body.charge_split_mode !== undefined) {
    patch.charge_split_mode = body.charge_split_mode === "split" ? "split" : "single";
  }
  if (!isChargeable) {
    patch.bill_to = "";
    patch.bill_particulars = [];
  } else {
    if (body.bill_to !== undefined) patch.bill_to = String(body.bill_to || "").trim();
    if (body.bill_particulars !== undefined) {
      patch.bill_particulars = sanitizeParticulars(body.bill_particulars);
    }
  }

  patch.logs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Non-Sales DO Updated",
      actionBy: updatedBy,
      remark: "Updated details",
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });

  return c.json({ item: updated || { ...existing, ...patch } });
});

// POST /api/orders-non-sales/:id/snapshot (Replace R2 DO snapshot PNG in-place)
ordersNonSalesRoutes.post("/:id/snapshot", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const imageBase64 = String(body.image_base64 || "").trim();
  if (!imageBase64) return c.json({ error: "image_base64 is required." }, 400);
  if (!c.env.R2_BUCKET) return c.json({ error: "R2_BUCKET not configured." }, 500);

  const existing = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Non-sales DO not found." }, 404);

  const match = imageBase64.match(/^data:([^;]+);base64,(.+)$/);
  const contentType = match ? match[1] : "image/png";
  const b64 = match ? match[2] : imageBase64;
  const binStr = atob(b64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }

  const safeDo = existing.do_number.replace(/[^a-zA-Z0-9._-]/g, "_");
  await c.env.R2_BUCKET.put(`orders-non-sales/${safeDo}/do-snapshot.png`, bytes, {
    httpMetadata: { contentType },
  });

  const url = `https://orbit.hsgglobalpteltd.workers.dev/api/orders-non-sales/snapshot/${safeDo}.png?v=${Date.now()}`;
  const updated = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
    method: "PATCH",
    filters: { id },
    body: { do_snapshot_url: url, updated_at: Date.now() },
    single: true,
  });

  return c.json({ do_snapshot_url: url, item: updated });
});

// POST /api/orders-non-sales/:id/cancel
ordersNonSalesRoutes.post("/:id/cancel", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy = String(body.action_by || "Admin").trim() || "Admin";

  const existing = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Non-sales DO not found." }, 404);

  const now = Date.now();
  const updated = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
    method: "PATCH",
    filters: { id },
    body: {
      status: "Cancelled",
      updated_at: now,
      logs: [
        ...(Array.isArray(existing.logs) ? existing.logs : []),
        { action: "Cancelled", actionBy, remark: "Cancelled from Dash", timestamp: now },
      ],
    },
    single: true,
  });

  return c.json({ item: updated });
});

// DELETE /api/orders-non-sales/:id
ordersNonSalesRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Non-sales DO not found." }, 404);

  if (c.env.R2_BUCKET) {
    const safeDo = existing.do_number.replace(/[^a-zA-Z0-9._-]/g, "_");
    await c.env.R2_BUCKET.delete(`orders-non-sales/${safeDo}/do-snapshot.png`).catch(() => {});
  }

  await supabaseQuery(c.env, "orders_non_sales", {
    method: "DELETE",
    filters: { id },
  });

  return c.json({ ok: true });
});

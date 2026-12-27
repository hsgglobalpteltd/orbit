import { Hono } from "hono";
import { checkAndReserveStockForDo } from "../lib/stock-gate";
import { sendToFulfillment, type SlimFulfillmentRow } from "../lib/fulfillment-gate";
import {
  createUnifiedInvoice,
  generateOrbitInvNumber,
  mergeTimelineLogs,
} from "../lib/invoice-helpers";
import { invalidateKvKeys, supabaseQuery } from "../lib/supabase";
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
  packing?: number | null;
  unit_price?: number;
  total_price?: number;
  tax_type?: "SR9" | "SR9i" | "ZR";
  pack_size?: string;
  image_url?: string;
  remark?: string;
  remarks?: string[];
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
    source?: "Order" | "Fulfillment";
  }>;
  created_by: string;
  created_at: number;
  updated_at: number;
}

interface OrdersDeliveryRow {
  doc_number: string;
  channel: string;
  source?: string;
  status: string;
  po_number?: string;
  create_date: number;
  delivery_date: number;
  buyer_details?: Record<string, unknown>;
  order_items?: Record<string, unknown>;
  ref_document?: Record<string, unknown>;
  final_invoice?: Record<string, unknown>;
  channel_meta?: Record<string, unknown>;
  created_by?: string;
  logs?: Array<Record<string, unknown>>;
  created_at?: number;
  updated_at?: number;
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
      const returnedQty = Math.min(deliveredQty, Math.max(0, Number(r.returned_qty) || 0));
      const netQty = Math.max(0, deliveredQty - returnedQty);
      const unitPrice = Math.max(0, Number(r.unit_price) || 0);
      const totalPrice =
        r.total_price !== undefined && r.total_price !== null
          ? Math.max(0, Number(r.total_price) || 0)
          : Math.round(netQty * unitPrice * 100) / 100;
      const cleanSku = String(r.sku || "").trim().toUpperCase();
      const rawRemarks = Array.isArray(r.remarks)
        ? (r.remarks as unknown[]).map((x) => String(x || "").trim()).filter(Boolean).slice(0, 5)
        : [];
      const remarkStr = rawRemarks.length > 0 ? rawRemarks.join("\n") : String(r.remark || "").trim();
      return {
        sku: cleanSku,
        product_name: String(r.product_name || "").trim(),
        qty,
        delivered_qty: deliveredQty,
        returned_qty: returnedQty,
        uom: String(r.uom || "EA").trim() || "EA",
        packing:
          r.packing !== undefined && r.packing !== null && Number(r.packing) > 0
            ? Math.floor(Number(r.packing))
            : null,
        unit_price: unitPrice,
        total_price: totalPrice,
        tax_type:
          r.tax_type === "ZR" ? "ZR" : r.tax_type === "SR9i" ? "SR9i" : ("SR9" as const),
        pack_size: String(r.pack_size || "").trim(),
        image_url: String(r.image_url || "").trim(),
        ...(remarkStr ? { remark: remarkStr } : {}),
        ...(rawRemarks.length > 0 ? { remarks: rawRemarks } : {}),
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

function toNsoRecord(row: OrdersDeliveryRow, mf?: SlimFulfillmentRow | null): OrderNonSalesRecord {
  const bd = (row.buyer_details || {}) as Record<string, unknown>;
  const oi = (row.order_items || {}) as Record<string, unknown>;
  const ref = (row.ref_document || {}) as Record<string, unknown>;
  const meta = (row.channel_meta || {}) as Record<string, unknown>;
  const pod = (mf?.pod_details || {}) as Record<string, unknown>;

  const rawItems =
    Array.isArray(oi.gdn_items) && oi.gdn_items.length > 0
      ? oi.gdn_items
      : Array.isArray(oi.do_items) && oi.do_items.length > 0
        ? oi.do_items
        : Array.isArray(oi.po_items)
          ? oi.po_items
          : [];

  const displayStatus =
    row.status === "Cancelled"
      ? "Cancelled"
      : mf?.fulfillment_status || (row.status === "Complete" ? "Delivered" : "Ready to Pick");

  return {
    id: row.doc_number,
    do_number: String(ref.do_number || row.doc_number),
    purpose: String(meta.purpose || row.po_number || "Sample"),
    sov_number: String(meta.sov_number || ref.sov_number || ""),
    status: displayStatus,
    fulfillment_type: String(mf?.fulfillment_type || meta.fulfillment_type || "Normal"),
    appointment_at: mf?.appointment_at ?? (meta.appointment_at ? Number(meta.appointment_at) : null),
    recipient_name: String(bd.recipient_name || bd.buyer_name || ""),
    recipient_phone: String(bd.contact_phone || ""),
    delivery_address: String(mf?.delivery_address || bd.delivery_address || ""),
    postal_code: String(mf?.postal_code || bd.postal_code || ""),
    delivery_instruction: String(meta.delivery_instruction || ""),
    remark: String(meta.remark || ""),
    items: sanitizeItems(rawItems),
    is_chargeable: Boolean(meta.is_chargeable || bd.chargeable === "C"),
    charge_split_mode: meta.charge_split_mode === "split" ? "split" : "single",
    bill_to: String(bd.bill_to || ""),
    bill_particulars: sanitizeParticulars(meta.bill_particulars),
    do_snapshot_url: String(meta.do_snapshot_url || ""),
    picker_name: String(pod.picker_name || ""),
    picked_at: pod.picked_at ? Number(pod.picked_at) : null,
    picking_proof_url: String(pod.picking_proof_url || ""),
    driver_name: String(pod.driver_name || mf?.last_hand || ""),
    delivered_at: pod.completed_at ? Number(pod.completed_at) : null,
    delivery_proof_url: String(pod.delivery_proof_url || ""),
    logs: mergeTimelineLogs(row.logs, mf?.logs),
    created_by: String(row.created_by || "Admin"),
    created_at: Number(row.created_at || row.create_date || 0),
    updated_at: Number(row.updated_at || row.create_date || 0),
  };
}

// GET /api/orders/non-sales
ordersNonSalesRoutes.get("/", async (c) => {
  const status = String(c.req.query("status") || "").trim();
  const search = String(c.req.query("search") || "").trim().toLowerCase();

  const rows =
    (await supabaseQuery<OrdersDeliveryRow[]>(c.env, "orders_delivery", {
      filters: { channel: "Non-Sales" },
      order: "created_at.desc",
      limit: 300,
    })) || [];

  const docIds = rows.map((r) => r.doc_number).filter(Boolean);
  const mfRows =
    docIds.length > 0
      ? (await supabaseQuery<SlimFulfillmentRow[]>(c.env, "orders_fulfillment", {
          filters: {
            delivery_order_id: `in.(${docIds.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`,
          },
          limit: 500,
        })) || []
      : [];
  const mfMap = new Map<string, SlimFulfillmentRow>();
  for (const m of mfRows) {
    if (m.delivery_order_id) mfMap.set(m.delivery_order_id, m);
  }

  const mapped = rows.map((r) => toNsoRecord(r, mfMap.get(r.doc_number)));

  const filtered = mapped.filter((row) => {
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

// GET /api/orders/non-sales/snapshot/:filename (Serve R2 DO Snapshot PNG)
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

// GET /api/orders/non-sales/:id
ordersNonSalesRoutes.get("/:id", async (c) => {
  const id = c.req.param("id");
  const row = await supabaseQuery<OrdersDeliveryRow>(c.env, "orders_delivery", {
    filters: { doc_number: id },
    single: true,
  });
  if (!row) return c.json({ error: "Non-sales DO not found." }, 404);
  const mf = await supabaseQuery<SlimFulfillmentRow>(c.env, "orders_fulfillment", {
    filters: { delivery_order_id: row.doc_number },
    single: true,
  }).catch(() => null);
  return c.json({ item: toNsoRecord(row, mf) });
});

// POST /api/orders/non-sales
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

  const now = Date.now();
  const prefix = makeDoDatePrefix(now);
  const existingToday =
    (await supabaseQuery<Array<{ doc_number: string }>>(c.env, "orders_delivery", {
      select: "doc_number",
      rawParams: [`doc_number=like.${prefix}*`],
      limit: 500,
    })) || [];

  let maxSeq = 0;
  for (const r of existingToday) {
    const tail = String(r.doc_number || "").slice(prefix.length);
    const m = tail.match(/^(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  const doNumber = `${prefix}${String(maxSeq + 1).padStart(3, "0")}`;
  const isChargeable = body.is_chargeable === true;
  const createdBy = String(body.created_by || "Admin").trim() || "Admin";
  const purpose = String(body.purpose || "Sample").trim() || "Sample";
  const fulfillmentType =
    body.fulfillment_type === "Urgent" || body.fulfillment_type === "Appointment"
      ? body.fulfillment_type
      : "Normal";
  const appointmentAt =
    typeof body.appointment_at === "number" && Number.isFinite(body.appointment_at)
      ? body.appointment_at
      : null;

  const stockGate = await checkAndReserveStockForDo(c.env, {
    channel: "non-sales",
    doc_number: doNumber,
    do_number: doNumber,
    create_date: now,
    items,
    action_by: createdBy,
    reserve_on_hold: true,
    action_label: `Non-Sales DO ${doNumber}`,
  });
  if (!stockGate.ok) {
    return c.json({ error: stockGate.error, insufficient_items: stockGate.insufficient }, 400);
  }

  const deliveryRow: OrdersDeliveryRow = {
    doc_number: doNumber,
    channel: "Non-Sales",
    source: "direct",
    status: "In Progress",
    po_number: purpose,
    create_date: now,
    delivery_date: now,
    buyer_details: {
      buyer_name: recipientName,
      recipient_name: recipientName,
      contact_phone: String(body.recipient_phone || "").trim(),
      delivery_address: deliveryAddress,
      postal_code: String(body.postal_code || "").trim(),
      chargeable: isChargeable ? "C" : "NC",
      bill_to: isChargeable ? String(body.bill_to || "").trim() : "",
    },
    order_items: {
      po_items: items,
      do_items: items,
      gdn_items: [],
    },
    ref_document: {
      do_number: doNumber,
      do_date: now,
      sov_number: String(body.sov_number || "").trim(),
    },
    final_invoice: {},
    channel_meta: {
      purpose,
      sov_number: String(body.sov_number || "").trim(),
      fulfillment_type: fulfillmentType,
      appointment_at: appointmentAt,
      delivery_instruction: String(body.delivery_instruction || "").trim(),
      remark: String(body.remark || "").trim(),
      is_chargeable: isChargeable,
      charge_split_mode: body.charge_split_mode === "split" ? "split" : "single",
      bill_particulars: isChargeable ? sanitizeParticulars(body.bill_particulars) : [],
      do_snapshot_url: "",
    },
    created_by: createdBy,
    logs: [
      {
        action: "Non-Sales Order Created",
        actionBy: createdBy,
        remark: `Purpose: ${purpose}`,
        timestamp: now,
      },
    ],
    created_at: now,
    updated_at: now,
  };

  const inserted =
    (await supabaseQuery<OrdersDeliveryRow>(c.env, "orders_delivery", {
      method: "POST",
      body: deliveryRow,
      single: true,
    })) || deliveryRow;

  const mf = await sendToFulfillment(c.env, {
    type: "Deliver",
    source_channel: "non-sales",
    source_table: "orders_delivery",
    source_id: doNumber,
    source_doc_number: doNumber,
    do_number: doNumber,
    po_number: purpose,
    fulfillment_type: fulfillmentType,
    appointment_at: appointmentAt,
    create_date: now,
    delivery_date: now,
    buyer_name: recipientName,
    location_name: recipientName,
    delivery_address: deliveryAddress,
    postal_code: String(body.postal_code || "").trim(),
    action_by: createdBy,
  }).catch((err) => {
    console.error("sendToFulfillment (non-sales) failed:", err);
    return null;
  });

  return c.json({ item: toNsoRecord(inserted, mf) }, 201);
});

// PATCH /api/orders/non-sales/:id
ordersNonSalesRoutes.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

  const existing = await supabaseQuery<OrdersDeliveryRow>(c.env, "orders_delivery", {
    filters: { doc_number: id },
    single: true,
  });
  if (!existing) return c.json({ error: "Non-sales DO not found." }, 404);

  const now = Date.now();
  const updatedBy = String(body.updated_by || "Admin").trim() || "Admin";
  const prevBd = (existing.buyer_details || {}) as Record<string, unknown>;
  const prevMeta = (existing.channel_meta || {}) as Record<string, unknown>;
  const prevOi = (existing.order_items || {}) as Record<string, unknown>;
  const prevRef = (existing.ref_document || {}) as Record<string, unknown>;

  const isChargeable =
    body.is_chargeable !== undefined
      ? body.is_chargeable === true
      : Boolean(prevMeta.is_chargeable);

  const nextBd = {
    ...prevBd,
    ...(body.recipient_name !== undefined
      ? {
          buyer_name: String(body.recipient_name || "").trim(),
          recipient_name: String(body.recipient_name || "").trim(),
        }
      : {}),
    ...(body.recipient_phone !== undefined
      ? { contact_phone: String(body.recipient_phone || "").trim() }
      : {}),
    ...(body.delivery_address !== undefined
      ? { delivery_address: String(body.delivery_address || "").trim() }
      : {}),
    ...(body.postal_code !== undefined
      ? { postal_code: String(body.postal_code || "").trim() }
      : {}),
    chargeable: isChargeable ? "C" : "NC",
    bill_to: !isChargeable
      ? ""
      : body.bill_to !== undefined
        ? String(body.bill_to || "").trim()
        : String(prevBd.bill_to || ""),
  };

  const nextMeta = {
    ...prevMeta,
    is_chargeable: isChargeable,
    ...(body.purpose !== undefined
      ? { purpose: String(body.purpose || "Sample").trim() || "Sample" }
      : {}),
    ...(body.sov_number !== undefined ? { sov_number: String(body.sov_number || "").trim() } : {}),
    ...(body.delivery_instruction !== undefined
      ? { delivery_instruction: String(body.delivery_instruction || "").trim() }
      : {}),
    ...(body.remark !== undefined ? { remark: String(body.remark || "").trim() } : {}),
    ...(body.charge_split_mode !== undefined
      ? { charge_split_mode: body.charge_split_mode === "split" ? "split" : "single" }
      : {}),
    bill_particulars: !isChargeable
      ? []
      : body.bill_particulars !== undefined
        ? sanitizeParticulars(body.bill_particulars)
        : prevMeta.bill_particulars || [],
  };

  let nextOi = prevOi;
  if (body.items !== undefined) {
    const items = sanitizeItems(body.items);
    if (items.length === 0) {
      return c.json({ error: "At least one item with quantity > 0 is required." }, 400);
    }
    nextOi = { ...prevOi, po_items: items, do_items: items };
  }

  const nextRef = {
    ...prevRef,
    ...(body.sov_number !== undefined ? { sov_number: String(body.sov_number || "").trim() } : {}),
  };

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Non-Sales Order Updated",
      actionBy: updatedBy,
      remark: "Updated details",
      timestamp: now,
    },
  ];

  const updated =
    (await supabaseQuery<OrdersDeliveryRow>(c.env, "orders_delivery", {
      method: "PATCH",
      filters: { doc_number: id },
      body: {
        po_number: String(nextMeta.purpose || existing.po_number || "Sample"),
        buyer_details: nextBd,
        order_items: nextOi,
        ref_document: nextRef,
        channel_meta: nextMeta,
        logs: nextLogs,
        updated_at: now,
      },
      single: true,
    })) || existing;

  const mf = await supabaseQuery<SlimFulfillmentRow>(c.env, "orders_fulfillment", {
    filters: { delivery_order_id: id },
    single: true,
  }).catch(() => null);

  return c.json({ item: toNsoRecord(updated, mf) });
});

// POST /api/orders/non-sales/:id/snapshot (Replace R2 DO snapshot PNG in-place)
ordersNonSalesRoutes.post("/:id/snapshot", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const imageBase64 = String(body.image_base64 || "").trim();
  if (!imageBase64) return c.json({ error: "image_base64 is required." }, 400);
  if (!c.env.R2_BUCKET) return c.json({ error: "R2_BUCKET not configured." }, 500);

  const existing = await supabaseQuery<OrdersDeliveryRow>(c.env, "orders_delivery", {
    filters: { doc_number: id },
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

  const safeDo = existing.doc_number.replace(/[^a-zA-Z0-9._-]/g, "_");
  await c.env.R2_BUCKET.put(`orders-non-sales/${safeDo}/do-snapshot.png`, bytes, {
    httpMetadata: { contentType },
  });

  const url = `https://orbit.hsgglobalpteltd.workers.dev/api/orders/non-sales/snapshot/${safeDo}.png?v=${Date.now()}`;
  const updated =
    (await supabaseQuery<OrdersDeliveryRow>(c.env, "orders_delivery", {
      method: "PATCH",
      filters: { doc_number: id },
      body: {
        channel_meta: { ...(existing.channel_meta || {}), do_snapshot_url: url },
        updated_at: Date.now(),
      },
      single: true,
    })) || existing;

  return c.json({ do_snapshot_url: url, item: toNsoRecord(updated) });
});

// POST /api/orders/non-sales/:id/cancel
ordersNonSalesRoutes.post("/:id/cancel", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy = String(body.action_by || "Admin").trim() || "Admin";

  const existing = await supabaseQuery<OrdersDeliveryRow>(c.env, "orders_delivery", {
    filters: { doc_number: id },
    single: true,
  });
  if (!existing) return c.json({ error: "Non-sales DO not found." }, 404);

  const now = Date.now();
  const updated =
    (await supabaseQuery<OrdersDeliveryRow>(c.env, "orders_delivery", {
      method: "PATCH",
      filters: { doc_number: id },
      body: {
        status: "Cancelled",
        updated_at: now,
        logs: [
          ...(Array.isArray(existing.logs) ? existing.logs : []),
          { action: "Cancelled", actionBy, remark: "Cancelled from Orbit Panel", timestamp: now },
        ],
      },
      single: true,
    })) || existing;

  await supabaseQuery(c.env, "orders_fulfillment", {
    method: "PATCH",
    filters: { delivery_order_id: id },
    body: { fulfillment_status: "Cancelled", updated_at: now },
  }).catch(() => {});

  return c.json({ item: toNsoRecord(updated) });
});

// POST /api/orders/non-sales/:id/invoice
ordersNonSalesRoutes.post("/:id/invoice", async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const existing = await supabaseQuery<OrdersDeliveryRow>(c.env, "orders_delivery", {
    filters: { doc_number: id },
    single: true,
  });
  if (!existing) return c.json({ error: "Non-sales DO not found." }, 404);

  const nso = toNsoRecord(existing);
  const orbitInvNumber = generateOrbitInvNumber();
  const millionInv = String(body.million_inv_number || body.inv_number || "").trim();
  const actor = String(body.action_by || "Operator").trim() || "Operator";
  const firstBill = nso.bill_particulars[0];
  const companyCode = String(body.company_code || firstBill?.company_code || "CASH").trim() || "CASH";
  const billTo = String(body.bill_to || firstBill?.party_name || nso.bill_to || nso.recipient_name || "").trim();
  const invItems = (nso.items || []).map((it) => ({
    sku: String(it.sku || ""),
    product_name: String(it.product_name || ""),
    qty: Number(it.delivered_qty ?? it.qty ?? 0),
    unit_price: Number(it.unit_price || 0),
    tax_type: String(it.tax_type || "SR9"),
  }));

  const created = await createUnifiedInvoice(c.env, {
    inv_number: orbitInvNumber,
    million_inv_number: millionInv,
    buyer_details: {
      company_code: companyCode,
      buyer_name: billTo,
      billing_address: nso.delivery_address || "",
    },
    source: "NSO",
    bill_to: billTo,
    billing_address: nso.delivery_address || "",
    items: invItems,
    created_by: actor,
    links: [
      {
        ref_id: existing.doc_number,
        do_number: existing.doc_number,
        allocated_amount: Number(body.allocated_amount ?? 0) || undefined,
      },
    ],
  });

  const now = Date.now();
  await supabaseQuery(c.env, "orders_delivery", {
    method: "PATCH",
    filters: { doc_number: id },
    body: {
      ref_document: {
        ...(existing.ref_document || {}),
        inv_number: `INV${created.id}`,
        orbit_inv_number: `INV${created.id}`,
        million_inv_number: millionInv,
      },
      updated_at: now,
    },
  }).catch(() => {});

  return c.json({ invoice: created });
});

// DELETE /api/orders/non-sales/:id
ordersNonSalesRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  const existing = await supabaseQuery<OrdersDeliveryRow>(c.env, "orders_delivery", {
    filters: { doc_number: id },
    single: true,
  });
  if (!existing) return c.json({ error: "Non-sales DO not found." }, 404);

  if (c.env.R2_BUCKET) {
    const safeDo = existing.doc_number.replace(/[^a-zA-Z0-9._-]/g, "_");
    await c.env.R2_BUCKET.delete(`orders-non-sales/${safeDo}/do-snapshot.png`).catch(() => {});
  }

  await supabaseQuery(c.env, "orders_delivery", {
    method: "DELETE",
    filters: { doc_number: id },
  });

  return c.json({ ok: true });
});

import { Hono } from "hono";
import { cachedTableMirror, invalidateKvKeys, invalidateTableCache, supabaseQuery, type SupabaseEnv } from "../lib/supabase";
import { getOneMapDriveRoute } from "../lib/onemap";
import type { AppEnv } from "./users";
import { getZoneFromPostcode, uploadPickerProofToR2 } from "./picker";
import {
  hydrateFulfillmentRows,
  syncFulfillmentToSource,
  type HydratedFulfillmentRecord,
  type SlimFulfillmentRow,
} from "../lib/fulfillment-gate";
import { postFulfillmentStockLedger, type UnifiedOrderChannel } from "../lib/stock-gate";
import {
  applyConsignmentInventoryMovement,
  type ConsignmentOrderRecord,
} from "./consignment";

export const driverRoutes = new Hono<AppEnv>();

driverRoutes.use("*", async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.ok) {
    await Promise.all([
      invalidateKvKeys(c.env, ["orders_pending_counts_v1"]),
      invalidateTableCache(c.env, "orders_fulfillment_hydrated"),
      invalidateTableCache(c.env, "orders_delivery_300"),
    ]);
  }
});

interface DriverLogRecord {
  id: string;
  driver_name: string;
  status: string;
  started_at: number;
  closed_at: number | null;
  total_out: number;
  total_balance: number;
  order_docs: string[];
  return_docs: string[];
  events: Array<{ action: string; timestamp: number }>;
  updated_at: number;
}

async function getOpenDriverLog(
  env: SupabaseEnv,
  driverName: string
): Promise<DriverLogRecord | null> {
  return supabaseQuery<DriverLogRecord>(env, "driver_logs", {
    filters: { driver_name: driverName, status: "Open" },
    order: "started_at.desc",
    limit: 1,
    single: true,
  }).catch(() => null);
}

function parseLatLng(raw: unknown): { lat: number | null; lng: number | null } {
  const s = String(raw || "").trim();
  if (!s) return { lat: null, lng: null };
  const parts = s.split(",").map((p) => Number(p.trim()));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return { lat: parts[0], lng: parts[1] };
  }
  return { lat: null, lng: null };
}

const DISPATCH_ALPHA = "ABCDEFGHIJKLMNOPQSTUVWXYZ";

function indexToAlphaMark(index: number): string {
  let n = index;
  let result = "";
  while (n >= 0) {
    result = DISPATCH_ALPHA[n % 25] + result;
    n = Math.floor(n / 25) - 1;
  }
  return result;
}

function indexToReturnMark(index: number): string {
  let n = index;
  let result = "";
  while (n >= 0) {
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26) - 1;
  }
  return `R${result}`;
}

async function loadImageBySku(env: AppEnv["Bindings"]): Promise<Map<string, string>> {
  const products =
    (await cachedTableMirror<Array<Record<string, unknown>>>(env, "catalog_products", async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(env, "catalog_products", {
        select: "sku,image_url",
        limit: 2000,
      })) || []
    )) || [];
  const imageBySku = new Map<string, string>();
  for (const p of products) {
    const sku = String(p.sku || "").trim().toUpperCase();
    const img = String(p.image_url || "").trim();
    if (sku && img && !imageBySku.has(sku)) imageBySku.set(sku, img);
  }
  return imageBySku;
}

async function findMfByDoc(
  env: SupabaseEnv,
  docNumber: string,
  type: "Deliver" | "Return"
): Promise<SlimFulfillmentRow | null> {
  if (type === "Return") {
    return (
      (await supabaseQuery<SlimFulfillmentRow>(env, "orders_fulfillment", {
        filters: { return_order_id: docNumber },
        single: true,
      })) ||
      (await supabaseQuery<SlimFulfillmentRow>(env, "orders_fulfillment", {
        filters: { id: docNumber },
        single: true,
      }))
    );
  }
  return (
    (await supabaseQuery<SlimFulfillmentRow>(env, "orders_fulfillment", {
      filters: { delivery_order_id: docNumber },
      single: true,
    })) ||
    (await supabaseQuery<SlimFulfillmentRow>(env, "orders_fulfillment", {
      filters: { consignment_order_id: docNumber },
      single: true,
    })) ||
    (await supabaseQuery<SlimFulfillmentRow>(env, "orders_fulfillment", {
      filters: { id: docNumber },
      single: true,
    }))
  );
}

function toDriverOrder(
  mf: HydratedFulfillmentRecord,
  mark: string,
  imageBySku: Map<string, string>
) {
  const bd = (mf.buyer_details || {}) as Record<string, unknown>;
  const pod = (mf.pod_details || {}) as Record<string, unknown>;
  const coords = parseLatLng(mf.lat_lng);
  return {
    doc_number: mf.source_doc_number || mf.id,
    po_number: mf.po_number || mf.source_doc_number,
    do_number: mf.do_number || mf.source_doc_number,
    do_img_url: String(pod.do_img_url || ""),
    is_non_sales: mf.source_channel === "non-sales",
    purpose: mf.source_channel === "non-sales" ? mf.po_number : undefined,
    recipient_phone: String(bd.contact_phone || ""),
    inv_number: "",
    gdn_number: mf.gdn_number || "",
    grtn_number: mf.grtn_number || "",
    mark: mf.mark_group || mark,
    create_date: mf.create_date,
    delivery_date: mf.delivery_date,
    pickup_date: mf.delivery_date,
    appointment_at: mf.appointment_at ?? null,
    delivered_at: pod.completed_at ? Number(pod.completed_at) : null,
    updated_at: mf.updated_at,
    fulfillment_status: mf.fulfillment_status,
    fulfillment_type: mf.fulfillment_type || "Delivery",
    deliver_method: mf.deliver_method || "Company Delivery",
    last_handled_by: mf.last_hand || "",
    supporting_images: Array.isArray(pod.supporting_images)
      ? (pod.supporting_images as string[])
      : mf.proof_photos || [],
    picking_photos: Array.isArray(pod.picking_photos)
      ? (pod.picking_photos as string[])
      : mf.proof_photos || [],
    signed_paper_img: String(pod.signed_paper_img || pod.delivery_proof_url || ""),
    driver_phase:
      pod.driver_phase === "heading" || pod.driver_phase === "arrived"
        ? (pod.driver_phase as "heading" | "arrived")
        : null,
    driver_phase_at: pod.driver_phase_at ? Number(pod.driver_phase_at) : null,
    logs: mf.combined_logs || mf.logs || [],
    buyer_name: mf.buyer_name || mf.receiver_name || "",
    chain_name: mf.chain_name || "",
    location_name: mf.location_name || mf.receiver_name || "",
    delivery_address: mf.delivery_address || String(bd.delivery_address || ""),
    postal_code: mf.postal_code || String(bd.postal_code || ""),
    lat: coords.lat,
    lng: coords.lng,
    zone: getZoneFromPostcode(mf.postal_code || String(bd.postal_code || "")),
    items: (mf.items || []).map((it) => {
      const sku = String(it.sku || "").trim();
      const remarkStr =
        Array.isArray(it.remarks) && it.remarks.length > 0
          ? (it.remarks as unknown[]).map((r) => String(r || "").trim()).filter(Boolean).join("\n")
          : String(it.remark || "");
      return {
        sku,
        product_name: String(it.product_name || ""),
        uom: String(it.uom || "EA"),
        qty: Number(it.qty || 0),
        packing: it.packing ? Number(it.packing) : 0,
        remark: remarkStr,
        image_url: imageBySku.get(sku.toUpperCase()) || String(it.image_url || ""),
      };
    }),
  };
}

// GET /api/driver/orders
driverRoutes.get("/orders", async (c) => {
  const [slimRows, imageBySku] = await Promise.all([
    supabaseQuery<SlimFulfillmentRow[]>(c.env, "orders_fulfillment", {
      filters: { type: "Deliver" },
      order: "created_at.desc",
      limit: 500,
    }),
    loadImageBySku(c.env),
  ]);

  const activeRows = (slimRows || []).filter((r) => r.fulfillment_status !== "Cancelled");
  const hydrated = await hydrateFulfillmentRows(c.env, activeRows);
  hydrated.sort((a, b) => (a.delivery_date || 0) - (b.delivery_date || 0));

  const companyDeliveryRows = hydrated.filter(
    (mf) => (mf.deliver_method || "Company Delivery").trim() === "Company Delivery"
  );

  const pending: ReturnType<typeof toDriverOrder>[] = [];
  const in_progress: ReturnType<typeof toDriverOrder>[] = [];
  const complete: ReturnType<typeof toDriverOrder>[] = [];
  const not_ready: ReturnType<typeof toDriverOrder>[] = [];

  companyDeliveryRows.forEach((mf, idx) => {
    const item = toDriverOrder(mf, indexToAlphaMark(idx), imageBySku);
    const st = mf.fulfillment_status;
    if (st === "Ready to Delivery") {
      pending.push(item);
    } else if (st === "Loaded" || st === "Out for Delivery") {
      in_progress.push(item);
    } else if (st === "Delivered") {
      complete.push(item);
    } else if (st === "Ready to Pick" || st === "Picking") {
      not_ready.push(item);
    }
  });

  return c.json({ pending, in_progress, complete, not_ready });
});

// POST /api/driver/orders/:docNumber/start (Load onto vehicle)
driverRoutes.post("/orders/:docNumber/start", async (c) => {
  const docNumber = decodeURIComponent(c.req.param("docNumber"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Driver";
  const mf = await findMfByDoc(c.env, docNumber, "Deliver");
  if (!mf) return c.json({ error: "Order not found." }, 404);

  const now = Date.now();
  const nextLogs = [
    ...(Array.isArray(mf.logs) ? mf.logs : []),
    { action: "Loaded", actionBy, remark: "Loaded onto vehicle", timestamp: now },
  ];

  await supabaseQuery(c.env, "orders_fulfillment", {
    method: "PATCH",
    filters: { id: mf.id },
    body: {
      fulfillment_status: "Loaded",
      last_hand: actionBy,
      logs: nextLogs,
      updated_at: now,
    },
  });

  return c.json({ ok: true, fulfillment_status: "Loaded" });
});

// POST /api/driver/orders/:docNumber/unload
driverRoutes.post("/orders/:docNumber/unload", async (c) => {
  const docNumber = decodeURIComponent(c.req.param("docNumber"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Driver";
  const mf = await findMfByDoc(c.env, docNumber, "Deliver");
  if (!mf) return c.json({ error: "Order not found." }, 404);

  const now = Date.now();
  const nextLogs = [
    ...(Array.isArray(mf.logs) ? mf.logs : []),
    { action: "Unloaded", actionBy, remark: "Returned to Ready to Delivery", timestamp: now },
  ];

  await supabaseQuery(c.env, "orders_fulfillment", {
    method: "PATCH",
    filters: { id: mf.id },
    body: {
      fulfillment_status: "Ready to Delivery",
      last_hand: actionBy,
      logs: nextLogs,
      updated_at: now,
    },
  });

  return c.json({ ok: true, fulfillment_status: "Ready to Delivery" });
});

// POST /api/driver/orders/:docNumber/phase (heading | arrived | null)
driverRoutes.post("/orders/:docNumber/phase", async (c) => {
  const docNumber = decodeURIComponent(c.req.param("docNumber"));
  const body = (await c.req.json().catch(() => ({}))) as {
    phase?: "heading" | "arrived" | null;
    action_by?: string;
    cancel_reason?: string;
  };
  const phase = body.phase ?? null;
  if (phase !== "heading" && phase !== "arrived" && phase !== null) {
    return c.json({ error: "Invalid phase. Expected 'heading', 'arrived', or null." }, 400);
  }
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Driver";
  const cancelReason =
    typeof body.cancel_reason === "string" ? body.cancel_reason.trim() : "";
  const mf = await findMfByDoc(c.env, docNumber, "Deliver");
  if (!mf) return c.json({ error: "Order not found." }, 404);

  const now = Date.now();
  const currentPod = (mf.pod_details || {}) as Record<string, unknown>;
  const prevPhase = currentPod.driver_phase;

  if (phase === "heading" || phase === "arrived") {
    const activeOrders =
      (await supabaseQuery<SlimFulfillmentRow[]>(c.env, "orders_fulfillment", {
        filters: {
          type: "Deliver",
          fulfillment_status: "Out for Delivery",
          last_hand: actionBy,
        },
        limit: 200,
      })) || [];

    const othersToClear = activeOrders.filter((r) => {
      if (r.id === mf.id) return false;
      const p = (r.pod_details || {}) as Record<string, unknown>;
      return p.driver_phase === "heading" || p.driver_phase === "arrived";
    });

    if (othersToClear.length > 0) {
      await Promise.all(
        othersToClear.map((other) =>
          supabaseQuery(c.env, "orders_fulfillment", {
            method: "PATCH",
            filters: { id: other.id },
            body: {
              pod_details: {
                ...(other.pod_details || {}),
                driver_phase: null,
                driver_phase_at: null,
              },
              updated_at: now,
            },
          })
        )
      );
    }
  }

  if (phase === "heading") {
    const logEntry =
      prevPhase === "arrived"
        ? {
            action: "Driver Heading Here",
            actionBy,
            remark: "Stepped back from Arrived (not arrived yet)",
            timestamp: now,
          }
        : {
            action: "Driver Heading Here",
            actionBy,
            remark: `${actionBy} is heading to stop`,
            timestamp: now,
          };

    await supabaseQuery(c.env, "orders_fulfillment", {
      method: "PATCH",
      filters: { id: mf.id },
      body: {
        pod_details: {
          ...currentPod,
          driver_phase: "heading",
          driver_phase_at: now,
        },
        logs: [...(Array.isArray(mf.logs) ? mf.logs : []), logEntry],
        updated_at: now,
      },
    });
  } else if (phase === "arrived") {
    await supabaseQuery(c.env, "orders_fulfillment", {
      method: "PATCH",
      filters: { id: mf.id },
      body: {
        pod_details: {
          ...currentPod,
          driver_phase: "arrived",
          driver_phase_at: now,
        },
        logs: [
          ...(Array.isArray(mf.logs) ? mf.logs : []),
          {
            action: "Driver Arrived",
            actionBy,
            remark: `${actionBy} arrived at stop`,
            timestamp: now,
          },
        ],
        updated_at: now,
      },
    });
  } else {
    await supabaseQuery(c.env, "orders_fulfillment", {
      method: "PATCH",
      filters: { id: mf.id },
      body: {
        pod_details: {
          ...currentPod,
          driver_phase: null,
          driver_phase_at: null,
        },
        logs: [
          ...(Array.isArray(mf.logs) ? mf.logs : []),
          cancelReason
            ? {
                action: "Delivery Cancelled (Driver)",
                actionBy,
                remark: cancelReason,
                timestamp: now,
              }
            : {
                action: "Driver Phase Cleared",
                actionBy,
                remark: `${actionBy} cleared active stop`,
                timestamp: now,
              },
        ],
        updated_at: now,
      },
    });
  }

  return c.json({ ok: true, driver_phase: phase, driver_phase_at: phase ? now : null });
});

// POST /api/driver/orders/:docNumber/deliver (Complete delivery -> GDN + gdn_items + Stock Out)
driverRoutes.post("/orders/:docNumber/deliver", async (c) => {
  const docNumber = decodeURIComponent(c.req.param("docNumber"));
  const body = (await c.req.json().catch(() => ({}))) as {
    action_by?: string;
    proof_photo_base64?: string;
    supporting_photos_base64?: string[];
    item_deliveries?: Array<{
      sku: string;
      ordered_qty: number;
      delivered_qty: number;
      remark?: string;
    }>;
  };
  const actionBy = String(body.action_by || "Driver").trim() || "Driver";
  const mf = await findMfByDoc(c.env, docNumber, "Deliver");
  if (!mf) return c.json({ error: "Order not found." }, 404);

  const [hydrated] = await hydrateFulfillmentRows(c.env, [mf]);
  const wasAlreadyDelivered = mf.fulfillment_status === "Delivered";
  const now = Date.now();

  const signedUrl = body.proof_photo_base64
    ? await uploadPickerProofToR2(c.env.R2_BUCKET, docNumber, body.proof_photo_base64, `pod-${now}`)
    : "";
  const supportingUrls: string[] = [];
  const rawSupport = Array.isArray(body.supporting_photos_base64)
    ? body.supporting_photos_base64
    : [];
  for (let i = 0; i < rawSupport.length; i++) {
    const u = await uploadPickerProofToR2(
      c.env.R2_BUCKET,
      docNumber,
      rawSupport[i],
      `pod-extra-${now}-${i + 1}`
    );
    if (u) supportingUrls.push(u);
  }

  const deliveries = Array.isArray(body.item_deliveries) ? body.item_deliveries : [];
  const delivBySku = new Map<string, { delivered_qty: number; remark?: string }>();
  for (const d of deliveries) {
    delivBySku.set(String(d.sku || "").trim().toUpperCase(), {
      delivered_qty: Number(d.delivered_qty ?? d.ordered_qty ?? 0),
      remark: d.remark,
    });
  }

  // Final GDN items (used for stock out AND final INV!)
  const gdnItems = (hydrated.items || []).map((it) => {
    const key = String(it.sku || "").trim().toUpperCase();
    const match = delivBySku.get(key);
    const finalQty = match ? match.delivered_qty : Number(it.qty || 0);
    return {
      ...it,
      qty: finalQty,
      ...(match?.remark ? { discrepancy_remark: match.remark } : {}),
    };
  });

  const discrepancies = deliveries
    .filter((d) => Number(d.delivered_qty) !== Number(d.ordered_qty))
    .map((d) => ({
      sku: d.sku,
      qty_ordered: d.ordered_qty,
      qty_delivered: d.delivered_qty,
      remark: d.remark || "",
    }));

  const gdnNumber = hydrated.gdn_number || `GDN-${hydrated.do_number || hydrated.source_doc_number}`;

  await postFulfillmentStockLedger(c.env, {
    type: "Deliver",
    channel: hydrated.source_channel as UnifiedOrderChannel,
    doc_number: hydrated.source_doc_number,
    gdn_or_grtn_number: gdnNumber,
    create_date: hydrated.create_date,
    items: gdnItems,
    ordered_items: hydrated.items,
    action_by: actionBy,
    transacted_at: now,
  });

  const nextPod = {
    ...(mf.pod_details || {}),
    driver_name: actionBy,
    driver_phase: null,
    driver_phase_at: null,
    signed_paper_img: signedUrl || (mf.pod_details as Record<string, unknown>)?.signed_paper_img || "",
    delivery_proof_url: signedUrl || "",
    supporting_images: supportingUrls,
    discrepancies,
    completed_at: now,
    completed_by: actionBy,
  };

  const nextLogs = [
    ...(Array.isArray(mf.logs) ? mf.logs : []),
    {
      action: `Delivered (${gdnNumber})`,
      actionBy,
      remark:
        discrepancies.length > 0
          ? `Delivered with ${discrepancies.length} discrepancy item(s)`
          : "Delivered in full",
      photoUrl: signedUrl || undefined,
      timestamp: now,
    },
  ];

  const updated =
    (await supabaseQuery<SlimFulfillmentRow>(c.env, "orders_fulfillment", {
      method: "PATCH",
      filters: { id: mf.id },
      body: {
        fulfillment_status: "Delivered",
        last_hand: actionBy,
        pod_details: nextPod,
        logs: nextLogs,
        updated_at: now,
      },
      single: true,
    })) || { ...mf, fulfillment_status: "Delivered" };

  await syncFulfillmentToSource(c.env, updated, {
    gdn_number: gdnNumber,
    gdn_date: now,
    delivered_items: gdnItems,
    action_by: actionBy,
  });

  if (updated.consignment_order_id && !wasAlreadyDelivered) {
    const consOrder = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
      filters: { doc_number: updated.consignment_order_id },
      single: true,
    });
    if (consOrder) {
      const deliveredBySku = new Map<string, number>();
      for (const it of gdnItems) {
        const skuKey = String(it.sku || "").trim().toUpperCase();
        if (skuKey) deliveredBySku.set(skuKey, Number(it.qty || 0));
      }
      const adjustedItems = (consOrder.items || []).map((it) => {
        const skuKey = String(it.sku || "").trim().toUpperCase();
        const deliveredQty = deliveredBySku.has(skuKey) ? deliveredBySku.get(skuKey)! : Number(it.qty || 0);
        return { ...it, qty: deliveredQty };
      });
      await applyConsignmentInventoryMovement(
        c.env,
        { ...consOrder, items: adjustedItems },
        actionBy
      );
      await Promise.all([
        invalidateTableCache(c.env, "orders_consignment"),
        invalidateTableCache(c.env, "consignment_inventory"),
        invalidateTableCache(c.env, "consignment_ledger"),
      ]);
    }
  }

  return c.json({
    ok: true,
    gdn_number: gdnNumber,
    photo_urls: [signedUrl, ...supportingUrls].filter(Boolean),
  });
});

// GET /api/driver/returns
driverRoutes.get("/returns", async (c) => {
  const [slimRows, imageBySku] = await Promise.all([
    supabaseQuery<SlimFulfillmentRow[]>(c.env, "orders_fulfillment", {
      filters: { type: "Return" },
      order: "created_at.desc",
      limit: 500,
    }),
    loadImageBySku(c.env),
  ]);

  const activeRows = (slimRows || []).filter((r) => r.fulfillment_status !== "Cancelled");
  const hydrated = await hydrateFulfillmentRows(c.env, activeRows);

  const pending: ReturnType<typeof toDriverOrder>[] = [];
  const in_progress: ReturnType<typeof toDriverOrder>[] = [];
  const complete: ReturnType<typeof toDriverOrder>[] = [];

  hydrated.forEach((mf, idx) => {
    const item = toDriverOrder(mf, indexToReturnMark(idx), imageBySku);
    const st = mf.fulfillment_status;
    if (st === "Pending Collect" || st === "Ready to Pick") {
      pending.push(item);
    } else if (st === "Paper Taken" || st === "Out for Collection") {
      in_progress.push(item);
    } else if (st === "Collected" || st === "Delivered") {
      complete.push(item);
    }
  });

  return c.json({ pending, in_progress, complete });
});

// POST /api/driver/returns/:docNumber/take
driverRoutes.post("/returns/:docNumber/take", async (c) => {
  const docNumber = decodeURIComponent(c.req.param("docNumber"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Driver";
  const mf = await findMfByDoc(c.env, docNumber, "Return");
  if (!mf) return c.json({ error: "Return order not found." }, 404);

  const now = Date.now();
  await supabaseQuery(c.env, "orders_fulfillment", {
    method: "PATCH",
    filters: { id: mf.id },
    body: {
      fulfillment_status: "Paper Taken",
      last_hand: actionBy,
      logs: [
        ...(Array.isArray(mf.logs) ? mf.logs : []),
        { action: "Paper Taken", actionBy, remark: "Driver took RTV paper", timestamp: now },
      ],
      updated_at: now,
    },
  });
  return c.json({ ok: true });
});

// POST /api/driver/returns/:docNumber/release
driverRoutes.post("/returns/:docNumber/release", async (c) => {
  const docNumber = decodeURIComponent(c.req.param("docNumber"));
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Driver";
  const mf = await findMfByDoc(c.env, docNumber, "Return");
  if (!mf) return c.json({ error: "Return order not found." }, 404);

  const now = Date.now();
  await supabaseQuery(c.env, "orders_fulfillment", {
    method: "PATCH",
    filters: { id: mf.id },
    body: {
      fulfillment_status: "Pending Collect",
      last_hand: actionBy,
      logs: [
        ...(Array.isArray(mf.logs) ? mf.logs : []),
        { action: "Released", actionBy, remark: "Returned to Pending Collect", timestamp: now },
      ],
      updated_at: now,
    },
  });
  return c.json({ ok: true });
});

// POST /api/driver/returns/:docNumber/complete (Collect Return -> GRTN + grtn_items + Stock In)
driverRoutes.post("/returns/:docNumber/complete", async (c) => {
  const docNumber = decodeURIComponent(c.req.param("docNumber"));
  const body = (await c.req.json().catch(() => ({}))) as {
    action_by?: string;
    proof_photo_base64?: string;
    item_deliveries?: Array<{ sku: string; ordered_qty: number; delivered_qty: number; remark?: string }>;
  };
  const actionBy = String(body.action_by || "Driver").trim() || "Driver";
  const mf = await findMfByDoc(c.env, docNumber, "Return");
  if (!mf) return c.json({ error: "Return order not found." }, 404);

  const [hydrated] = await hydrateFulfillmentRows(c.env, [mf]);
  const wasAlreadyDelivered = mf.fulfillment_status === "Delivered";
  const now = Date.now();
  const proofUrl = body.proof_photo_base64
    ? await uploadPickerProofToR2(c.env.R2_BUCKET, docNumber, body.proof_photo_base64, `grtn-${now}`)
    : "";

  const grtnNumber = hydrated.grtn_number || `GRTN-${hydrated.do_number || hydrated.source_doc_number}`;
  const grtnItems = hydrated.items;
  const wasAlreadyCollected = mf.fulfillment_status === "Collected";

  await postFulfillmentStockLedger(c.env, {
    type: "Return",
    channel: hydrated.source_channel as UnifiedOrderChannel,
    doc_number: hydrated.source_doc_number,
    gdn_or_grtn_number: grtnNumber,
    create_date: hydrated.create_date,
    items: grtnItems,
    ordered_items: hydrated.items,
    action_by: actionBy,
    transacted_at: now,
  });

  const updated =
    (await supabaseQuery<SlimFulfillmentRow>(c.env, "orders_fulfillment", {
      method: "PATCH",
      filters: { id: mf.id },
      body: {
        fulfillment_status: "Collected",
        last_hand: actionBy,
        pod_details: {
          ...(mf.pod_details || {}),
          signed_paper_img: proofUrl,
          completed_at: now,
          completed_by: actionBy,
        },
        logs: [
          ...(Array.isArray(mf.logs) ? mf.logs : []),
          {
            action: `Collected (${grtnNumber})`,
            actionBy,
            remark: "Return collected",
            photoUrl: proofUrl || undefined,
            timestamp: now,
          },
        ],
        updated_at: now,
      },
      single: true,
    })) || { ...mf, fulfillment_status: "Collected" };

  await syncFulfillmentToSource(c.env, updated, {
    grtn_number: grtnNumber,
    grtn_date: now,
    delivered_items: grtnItems,
    action_by: actionBy,
  });

  if (updated.consignment_order_id && !wasAlreadyCollected) {
    const consOrder = await supabaseQuery<ConsignmentOrderRecord>(c.env, "orders_consignment", {
      filters: { doc_number: updated.consignment_order_id },
      single: true,
    });
    if (consOrder) {
      await applyConsignmentInventoryMovement(c.env, consOrder, actionBy);
      await Promise.all([
        invalidateTableCache(c.env, "orders_consignment"),
        invalidateTableCache(c.env, "consignment_inventory"),
        invalidateTableCache(c.env, "consignment_ledger"),
      ]);
    }
  }

  return c.json({ ok: true, grtn_number: grtnNumber });
});

// GET /api/driver/job?driver=...
driverRoutes.get("/job", async (c) => {
  const driverName = (c.req.query("driver") || "").trim();
  if (!driverName) return c.json({ active: false, trip: null });

  const [openTrip, activeMf] = await Promise.all([
    getOpenDriverLog(c.env, driverName),
    supabaseQuery<SlimFulfillmentRow[]>(c.env, "orders_fulfillment", {
      filters: { last_hand: driverName },
      limit: 200,
    }),
  ]);
  const hasActiveOut = (activeMf || []).some(
    (r) =>
      r.fulfillment_status === "Out for Delivery" || r.fulfillment_status === "Out for Collection"
  );
  return c.json({ active: Boolean(openTrip) || hasActiveOut, trip: openTrip });
});

// POST /api/driver/job
driverRoutes.post("/job", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Driver";
  const active = body.active === true;
  const now = Date.now();

  const allDriverRows =
    (await supabaseQuery<SlimFulfillmentRow[]>(c.env, "orders_fulfillment", {
      filters: { last_hand: actionBy },
      limit: 200,
    })) || [];

  const fromOrderStatus = active ? "Loaded" : "Out for Delivery";
  const toOrderStatus = active ? "Out for Delivery" : "Loaded";
  const fromReturnStatus = active ? "Paper Taken" : "Out for Collection";
  const toReturnStatus = active ? "Out for Collection" : "Paper Taken";

  const ordersToUpdate = allDriverRows.filter(
    (r) => r.type === "Deliver" && r.fulfillment_status === fromOrderStatus
  );
  const returnsToUpdate = allDriverRows.filter(
    (r) => r.type === "Return" && r.fulfillment_status === fromReturnStatus
  );

  await Promise.all([
    ...ordersToUpdate.map((mf) =>
      supabaseQuery(c.env, "orders_fulfillment", {
        method: "PATCH",
        filters: { id: mf.id },
        body: {
          fulfillment_status: toOrderStatus,
          ...(active
            ? {}
            : {
                pod_details: {
                  ...(mf.pod_details || {}),
                  driver_phase: null,
                  driver_phase_at: null,
                },
              }),
          logs: [
            ...(Array.isArray(mf.logs) ? mf.logs : []),
            {
              action: active ? "Out for Delivery" : "Job Paused",
              actionBy,
              remark: active ? `${actionBy} started delivery job` : `${actionBy} paused job`,
              timestamp: now,
            },
          ],
          updated_at: now,
        },
      })
    ),
    ...returnsToUpdate.map((mf) =>
      supabaseQuery(c.env, "orders_fulfillment", {
        method: "PATCH",
        filters: { id: mf.id },
        body: {
          fulfillment_status: toReturnStatus,
          logs: [
            ...(Array.isArray(mf.logs) ? mf.logs : []),
            {
              action: active ? "Out for Collection" : "Job Paused",
              actionBy,
              remark: active ? `${actionBy} started collection job` : `${actionBy} paused job`,
              timestamp: now,
            },
          ],
          updated_at: now,
        },
      })
    ),
  ]);

  const openTrip = await getOpenDriverLog(c.env, actionBy);
  let tripRecord: DriverLogRecord | null = openTrip;
  const orderDocs = ordersToUpdate.map((r) => r.delivery_order_id || r.consignment_order_id || r.id);
  const returnDocs = returnsToUpdate.map((r) => r.return_order_id || r.id);
  const countOut = orderDocs.length + returnDocs.length;

  if (active) {
    if (openTrip) {
      tripRecord = await supabaseQuery<DriverLogRecord>(c.env, "driver_logs", {
        method: "PATCH",
        filters: { id: openTrip.id },
        body: {
          total_out: Math.max(openTrip.total_out, countOut),
          total_balance: countOut,
          order_docs: Array.from(new Set([...(openTrip.order_docs || []), ...orderDocs])),
          return_docs: Array.from(new Set([...(openTrip.return_docs || []), ...returnDocs])),
          events: [
            ...(Array.isArray(openTrip.events) ? openTrip.events : []),
            { action: "Trip Resumed / Added Stops", timestamp: now },
          ],
          updated_at: now,
        },
        single: true,
      });
    } else {
      tripRecord = await supabaseQuery<DriverLogRecord>(c.env, "driver_logs", {
        method: "POST",
        body: {
          id: `DRVLOG-${now}`,
          driver_name: actionBy,
          status: "Open",
          started_at: now,
          closed_at: null,
          total_out: countOut,
          total_balance: countOut,
          order_docs: orderDocs,
          return_docs: returnDocs,
          events: [{ action: "Trip Opened", timestamp: now }],
          updated_at: now,
        },
        single: true,
      });
    }
  } else if (openTrip) {
    tripRecord = await supabaseQuery<DriverLogRecord>(c.env, "driver_logs", {
      method: "PATCH",
      filters: { id: openTrip.id },
      body: {
        status: "Closed",
        closed_at: now,
        total_balance: countOut,
        events: [
          ...(Array.isArray(openTrip.events) ? openTrip.events : []),
          { action: "Trip Closed (Stopped by Driver)", timestamp: now },
        ],
        updated_at: now,
      },
      single: true,
    });
  }

  return c.json({
    success: true,
    active,
    trip: tripRecord,
    orders_updated: ordersToUpdate.length,
    returns_updated: returnsToUpdate.length,
  });
});

// POST /api/driver/route — Batch fastest normal driving route legs via OneMap (with 7d CACHE_KV)
driverRoutes.post("/route", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    legs?: Array<{
      start?: { lat?: number; lng?: number };
      end?: { lat?: number; lng?: number };
    }>;
  };
  const rawLegs = Array.isArray(body.legs) ? body.legs.slice(0, 25) : [];
  if (rawLegs.length === 0) {
    return c.json({ legs: [] });
  }

  const settled = await Promise.allSettled(
    rawLegs.map((leg) => {
      const sLat = Number(leg?.start?.lat);
      const sLng = Number(leg?.start?.lng);
      const eLat = Number(leg?.end?.lat);
      const eLng = Number(leg?.end?.lng);
      if (
        !Number.isFinite(sLat) ||
        !Number.isFinite(sLng) ||
        !Number.isFinite(eLat) ||
        !Number.isFinite(eLng)
      ) {
        return Promise.resolve(null);
      }
      return getOneMapDriveRoute(
        c.env,
        { lat: sLat, lng: sLng },
        { lat: eLat, lng: eLng }
      );
    })
  );

  const legs = settled.map((r) => (r.status === "fulfilled" ? r.value : null));
  return c.json({ legs });
});

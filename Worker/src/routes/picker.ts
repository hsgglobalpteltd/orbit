import { Hono } from "hono";
import type { SupabaseEnv } from "../lib/supabase";
import { cachedTableMirror, invalidateKvKeys, invalidateTableCache, supabaseQuery } from "../lib/supabase";
import type { AppEnv } from "./users";
import {
  hydrateFulfillmentRows,
  syncFulfillmentToSource,
  type HydratedFulfillmentRecord,
  type SlimFulfillmentRow,
} from "../lib/fulfillment-gate";
import { postFulfillmentStockLedger, type UnifiedOrderChannel } from "../lib/stock-gate";

export const pickerRoutes = new Hono<AppEnv>();

pickerRoutes.use("*", async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.ok) {
    await Promise.all([
      invalidateKvKeys(c.env, ["orders_pending_counts_v1"]),
      invalidateTableCache(c.env, "orders_fulfillment_hydrated"),
      invalidateTableCache(c.env, "orders_delivery_300"),
    ]);
  }
});

function indexToAlphaMark(index: number): string {
  let n = index;
  let result = "";
  while (n >= 0) {
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

export function getZoneFromPostcode(postcode: string | undefined): string {
  if (!postcode) return "Unknown";
  const str = postcode.trim().padStart(6, "0");
  const sector = parseInt(str.slice(0, 2), 10);
  if (!Number.isFinite(sector)) return "Unknown";
  if (sector >= 1 && sector <= 10) return "South";
  if (sector >= 11 && sector <= 33) return "Central";
  if ((sector >= 34 && sector <= 52) || sector === 81) return "East";
  if ((sector >= 53 && sector <= 57) || sector === 79 || sector === 80 || sector === 82) {
    return "North-East";
  }
  if (sector >= 58 && sector <= 71) return "West";
  if (sector >= 72 && sector <= 78) return "North";
  return "Unknown";
}

async function readJsonBody(c: {
  req: { json: () => Promise<unknown> };
}): Promise<Record<string, unknown>> {
  try {
    const raw = await c.req.json();
    return raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export async function uploadPickerProofToR2(
  bucket: R2Bucket | undefined,
  docNumber: string,
  dataUrl: string,
  kind: string
): Promise<string> {
  if (!bucket || !dataUrl) return "";
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  const contentType = match ? match[1] : "image/jpeg";
  const b64 = match ? match[2] : dataUrl;
  const binStr = atob(b64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const safeDoc = docNumber.replace(/[^a-zA-Z0-9._-]/g, "_");
  const filename = `${safeDoc}-${kind}.jpg`;
  await bucket.put(`picker/proof/${filename}`, bytes, {
    httpMetadata: { contentType },
  });
  return `https://orbit.hsgglobalpteltd.workers.dev/api/picker/proof/${filename}?v=${Date.now()}`;
}

async function findMfByDocNumber(
  env: SupabaseEnv,
  docNumber: string
): Promise<SlimFulfillmentRow | null> {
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

function toPickerOrder(
  mf: HydratedFulfillmentRecord,
  mark: string,
  imageBySku: Map<string, string>
) {
  const bd = (mf.buyer_details || {}) as Record<string, unknown>;
  const pod = (mf.pod_details || {}) as Record<string, unknown>;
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
    mark: mf.mark_group || mark,
    create_date: mf.create_date,
    delivery_date: mf.delivery_date,
    appointment_at: mf.appointment_at ?? null,
    delivered_at: pod.completed_at ? Number(pod.completed_at) : null,
    updated_at: mf.updated_at,
    fulfillment_status: mf.fulfillment_status,
    fulfillment_type: mf.fulfillment_type || "Delivery",
    deliver_method: mf.deliver_method || "Company Delivery",
    last_handled_by: mf.last_hand || "",
    buyer_name: mf.buyer_name || mf.receiver_name || "",
    chain_name: mf.chain_name || "",
    location_name: mf.location_name || mf.receiver_name || "",
    delivery_address: mf.delivery_address || String(bd.delivery_address || ""),
    postal_code: mf.postal_code || String(bd.postal_code || ""),
    zone: getZoneFromPostcode(mf.postal_code || String(bd.postal_code || "")),
    items: (mf.items || []).map((it) => {
      const sku = String(it.sku || "").trim();
      const remarkStr = Array.isArray(it.remarks) && it.remarks.length > 0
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
    supporting_images: Array.isArray(pod.picking_photos)
      ? (pod.picking_photos as string[])
      : mf.proof_photos || [],
    logs: mf.combined_logs || mf.logs || [],
  };
}

// GET /api/picker/locks
pickerRoutes.get("/locks", async (c) => {
  const rows =
    (await supabaseQuery<SlimFulfillmentRow[]>(c.env, "orders_fulfillment", {
      filters: { type: "Deliver" },
      limit: 500,
    })) || [];
  const locks = rows
    .filter((r) => r.fulfillment_status === "Picking" || r.fulfillment_status === "Ready to Pick")
    .map((r) => ({
      doc_number: r.delivery_order_id || r.consignment_order_id || r.id,
      fulfillment_status: r.fulfillment_status,
      last_handled_by: r.last_hand || "",
    }));
  return c.json({ locks });
});

// GET /api/picker/orders
pickerRoutes.get("/orders", async (c) => {
  const [slimRows, products] = await Promise.all([
    supabaseQuery<SlimFulfillmentRow[]>(c.env, "orders_fulfillment", {
      filters: { type: "Deliver" },
      order: "created_at.desc",
      limit: 500,
    }),
    cachedTableMirror<Array<Record<string, unknown>>>(c.env, "catalog_products", async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "catalog_products", {
        select: "sku,image_url",
        limit: 2000,
      })) || []
    ),
  ]);

  const imageBySku = new Map<string, string>();
  for (const p of products || []) {
    const sku = String(p.sku || "").trim().toUpperCase();
    const img = String(p.image_url || "").trim();
    if (sku && img && !imageBySku.has(sku)) imageBySku.set(sku, img);
  }

  const activeRows = (slimRows || []).filter((r) => r.fulfillment_status !== "Cancelled");
  const hydrated = await hydrateFulfillmentRows(c.env, activeRows);
  hydrated.sort((a, b) => (a.delivery_date || 0) - (b.delivery_date || 0));

  const pending: ReturnType<typeof toPickerOrder>[] = [];
  const goods_ready: ReturnType<typeof toPickerOrder>[] = [];
  const complete: ReturnType<typeof toPickerOrder>[] = [];

  hydrated.forEach((mf, idx) => {
    const item = toPickerOrder(mf, indexToAlphaMark(idx), imageBySku);
    const st = mf.fulfillment_status;
    if (st === "Ready to Pick" || st === "Picking") {
      pending.push(item);
    } else if (st === "Ready to Delivery" || st === "Loaded" || st === "Out for Delivery") {
      goods_ready.push(item);
    } else if (st === "Delivered") {
      complete.push(item);
    }
  });

  return c.json({ pending, goods_ready, complete });
});

// GET /api/picker/proof/:filename
pickerRoutes.get("/proof/:filename", async (c) => {
  if (!c.env.R2_BUCKET) return c.notFound();
  const filename = c.req.param("filename").replace(/[^a-zA-Z0-9._-]/g, "");
  const obj = await c.env.R2_BUCKET.get(`picker/proof/${filename}`);
  if (!obj) return c.notFound();
  return new Response(obj.body, {
    headers: {
      "Content-Type": obj.httpMetadata?.contentType || "image/jpeg",
      "Cache-Control": "public, max-age=31536000",
      "Access-Control-Allow-Origin": "*",
    },
  });
});

// POST /api/picker/orders/:docNumber/status
pickerRoutes.post("/orders/:docNumber/status", async (c) => {
  const docNumber = decodeURIComponent(c.req.param("docNumber"));
  const body = await readJsonBody(c);
  const nextStatus =
    body.fulfillment_status === "Ready to Pick" ||
    body.fulfillment_status === "Picking" ||
    body.fulfillment_status === "Ready to Delivery"
      ? body.fulfillment_status
      : null;
  if (!nextStatus) return c.json({ error: "Invalid fulfillment_status." }, 400);

  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Picker";
  const mf = await findMfByDocNumber(c.env, docNumber);
  if (!mf) return c.json({ error: "Order not found in fulfillment queue." }, 404);

  if (
    nextStatus === "Picking" &&
    mf.fulfillment_status === "Picking" &&
    mf.last_hand &&
    mf.last_hand !== actionBy &&
    body.take_over !== true
  ) {
    return c.json({ error: `Already being picked by ${mf.last_hand}.` }, 409);
  }

  const now = Date.now();
  const rawPhotos = Array.isArray(body.proof_photos_base64)
    ? (body.proof_photos_base64 as string[])
    : [];
  const uploadedPhotos: string[] = [];
  for (let i = 0; i < rawPhotos.length; i++) {
    const url = await uploadPickerProofToR2(
      c.env.R2_BUCKET,
      docNumber,
      rawPhotos[i],
      `pick-${now}-${i + 1}`
    );
    if (url) uploadedPhotos.push(url);
  }

  const prevPod = (mf.pod_details || {}) as Record<string, unknown>;
  const nextPod = {
    ...prevPod,
    ...(uploadedPhotos.length > 0
      ? {
          picking_photos: [
            ...(Array.isArray(prevPod.picking_photos) ? (prevPod.picking_photos as string[]) : []),
            ...uploadedPhotos,
          ],
          picking_proof_url: uploadedPhotos[0],
        }
      : {}),
    ...(nextStatus === "Ready to Delivery" ? { picker_name: actionBy, picked_at: now } : {}),
  };

  const nextLogs = [
    ...(Array.isArray(mf.logs) ? mf.logs : []),
    {
      action:
        nextStatus === "Picking"
          ? "Picking Started"
          : nextStatus === "Ready to Delivery"
            ? "Goods Ready"
            : "Returned to Ready to Pick",
      actionBy,
      remark: uploadedPhotos.length > 0 ? `${uploadedPhotos.length} proof photo(s)` : "",
      photoUrl: uploadedPhotos[0],
      timestamp: now,
    },
  ];

  await supabaseQuery(c.env, "orders_fulfillment", {
    method: "PATCH",
    filters: { id: mf.id },
    body: {
      fulfillment_status: nextStatus,
      last_hand: actionBy,
      pod_details: nextPod,
      logs: nextLogs,
      updated_at: now,
    },
  });

  return c.json({ ok: true, fulfillment_status: nextStatus, proof_photos: uploadedPhotos });
});

// POST /api/picker/orders/:docNumber/revert
pickerRoutes.post("/orders/:docNumber/revert", async (c) => {
  const docNumber = decodeURIComponent(c.req.param("docNumber"));
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Picker";
  const mf = await findMfByDocNumber(c.env, docNumber);
  if (!mf) return c.json({ error: "Order not found." }, 404);

  const now = Date.now();
  const nextLogs = [
    ...(Array.isArray(mf.logs) ? mf.logs : []),
    {
      action: "Reverted to Ready to Pick",
      actionBy,
      remark: "Reverted by picker",
      timestamp: now,
    },
  ];

  await supabaseQuery(c.env, "orders_fulfillment", {
    method: "PATCH",
    filters: { id: mf.id },
    body: {
      fulfillment_status: "Ready to Pick",
      last_hand: actionBy,
      logs: nextLogs,
      updated_at: now,
    },
  });

  return c.json({ ok: true });
});

// POST /api/picker/orders/:docNumber/handover (Self-Pickup / Direct Handover -> GDN + gdn_items + Stock Out)
pickerRoutes.post("/orders/:docNumber/handover", async (c) => {
  const docNumber = decodeURIComponent(c.req.param("docNumber"));
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Picker";
  const mf = await findMfByDocNumber(c.env, docNumber);
  if (!mf) return c.json({ error: "Order not found." }, 404);

  const [hydrated] = await hydrateFulfillmentRows(c.env, [mf]);
  const now = Date.now();
  const proofUrl =
    typeof body.proof_photo_base64 === "string" && body.proof_photo_base64
      ? await uploadPickerProofToR2(c.env.R2_BUCKET, docNumber, body.proof_photo_base64, `handover-${now}`)
      : "";

  const gdnNumber = hydrated.gdn_number || `GDN-${hydrated.do_number || hydrated.source_doc_number}`;
  const finalItems = hydrated.items;

  await postFulfillmentStockLedger(c.env, {
    type: "Deliver",
    channel: hydrated.source_channel as UnifiedOrderChannel,
    doc_number: hydrated.source_doc_number,
    gdn_or_grtn_number: gdnNumber,
    create_date: hydrated.create_date,
    items: finalItems,
    ordered_items: hydrated.items,
    action_by: actionBy,
    transacted_at: now,
  });

  const nextPod = {
    ...(mf.pod_details || {}),
    ...(proofUrl ? { delivery_proof_url: proofUrl, signed_paper_img: proofUrl } : {}),
    completed_at: now,
    completed_by: actionBy,
    handover_mode: "Self-Pickup",
  };
  const nextLogs = [
    ...(Array.isArray(mf.logs) ? mf.logs : []),
    {
      action: `Handed Over (${gdnNumber})`,
      actionBy,
      remark: "Completed via Self-Pickup Handover",
      photoUrl: proofUrl || undefined,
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
    delivered_items: finalItems,
    action_by: actionBy,
  });

  return c.json({ ok: true, gdn_number: gdnNumber, proof_url: proofUrl });
});

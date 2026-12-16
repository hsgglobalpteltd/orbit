import { Hono } from "hono";
import { cachedTableMirror, invalidateKvKeys, supabaseQuery, type SupabaseEnv } from "../lib/supabase";
import type { AppEnv } from "./users";
import type { OrderLineItem, OrderRecord } from "./orders";
import type { ReturnOrderRecord } from "./return-orders";
import type { OrderNonSalesRecord } from "./orders-non-sales";
import { getZoneFromPostcode, uploadPickerProofToR2 } from "./picker";
import { applyGdnStockOut } from "../lib/warehouse-ledger";

export const driverRoutes = new Hono<AppEnv>();

driverRoutes.use("*", async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.ok) {
    await invalidateKvKeys(c.env, ["orders_pending_counts_v1"]);
  }
});

type BuyerAddressRow = {
  id: string;
  buyer_id: string;
  chain_id: string | null;
  location_name: string;
  postal_code: string;
  lat_lng?: string;
};

type BuyerChainRow = {
  id: string;
  buyer_id: string;
  chain_name: string;
};

function parseLatLng(raw: unknown): { lat: number | null; lng: number | null } {
  const s = String(raw || "").trim();
  if (!s) return { lat: null, lng: null };
  const parts = s.split(",").map((p) => Number(p.trim()));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return { lat: parts[0], lng: parts[1] };
  }
  return { lat: null, lng: null };
}

const DISPATCH_ALPHA = "ABCDEFGHIJKLMNOPQSTUVWXYZ"; // Skips 'R' (reserved for Return Orders)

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

async function loadDriverLookups(env: AppEnv["Bindings"]) {
  const [addresses, chains, products] = await Promise.all([
    cachedTableMirror<BuyerAddressRow[]>(env, "buyer_addresses", async () =>
      (await supabaseQuery<BuyerAddressRow[]>(env, "buyer_addresses", {
        select: "id,buyer_id,chain_id,location_name,postal_code,lat_lng",
        limit: 1000,
      })) || []
    ),
    cachedTableMirror<BuyerChainRow[]>(env, "buyer_chains", async () =>
      (await supabaseQuery<BuyerChainRow[]>(env, "buyer_chains", {
        select: "id,buyer_id,chain_name",
        limit: 1000,
      })) || []
    ),
    cachedTableMirror<Array<Record<string, unknown>>>(env, "catalog_products", async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(env, "catalog_products", {
        order: "product_name.asc",
        limit: 2000,
      })) || []
    ),
  ]);
  return { addresses, chains, products };
}

// GET /api/driver/orders (Company Delivery orders: pending, in_progress, complete)
driverRoutes.get("/orders", async (c) => {
  const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const [rawOrders, rawNonSales, lookup] = await Promise.all([
    supabaseQuery<OrderRecord[]>(c.env, "orders", {
      select:
        "doc_number,po_number,status,create_date,delivery_date,updated_at,fulfillment_status,fulfillment_type,last_handled_by,lat_lng,buyer_details,order_items,ref_document,pod_details,logs",
      rawParams: [
        `or=(fulfillment_status.is.null,fulfillment_status.neq.Delivered,create_date.gte.${fourteenDaysAgo},updated_at.gte.${fourteenDaysAgo})`,
      ],
      order: "create_date.desc",
      limit: 300,
    }),
    supabaseQuery<OrderNonSalesRecord[]>(c.env, "orders_non_sales", {
      rawParams: [
        `status=neq.Cancelled`,
        `or=(status.neq.Delivered,created_at.gte.${fourteenDaysAgo},updated_at.gte.${fourteenDaysAgo})`,
      ],
      order: "created_at.desc",
      limit: 300,
    }),
    loadDriverLookups(c.env),
  ]);
  const { addresses, chains, products } = lookup;

  const imageBySku = new Map<string, string>();
  for (const p of products || []) {
    const sku = String(p.sku || p.SKU || "").trim().toUpperCase();
    const img = String(p.Image || p.image || p.image_url || p.photo_url || "").trim();
    if (sku && img && !imageBySku.has(sku)) imageBySku.set(sku, img);
  }

  const addrsByBuyer = new Map<string, BuyerAddressRow[]>();
  for (const a of addresses || []) {
    if (!a.buyer_id) continue;
    const list = addrsByBuyer.get(a.buyer_id) || [];
    list.push(a);
    addrsByBuyer.set(a.buyer_id, list);
  }

  const chainsByBuyer = new Map<string, BuyerChainRow[]>();
  for (const ch of chains || []) {
    if (!ch.buyer_id) continue;
    const list = chainsByBuyer.get(ch.buyer_id) || [];
    list.push(ch);
    chainsByBuyer.set(ch.buyer_id, list);
  }

  const eligible = (rawOrders || []).filter((o) => {
    const hasDo = Boolean(o.ref_document?.do_number);
    const deliverMethod = String(
      (o.ref_document as Record<string, unknown> | undefined)?.deliver_method || "Company Delivery"
    );
    return hasDo && o.status !== "Cancelled" && deliverMethod === "Company Delivery";
  });

  const normPostal = (v: unknown) => String(v || "").replace(/\D/g, "");
  const normText = (v: unknown) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");

  const enrichOrder = (o: OrderRecord, mark?: string) => {
    const buyerId = o.buyer_details?.buyer_id?.trim() || "";
    let chainName = o.buyer_details?.chain_name?.trim() || "";
    const coords = parseLatLng(o.lat_lng);

    if (buyerId && !chainName) {
      const addrs = addrsByBuyer.get(buyerId) || [];
      const bChains = chainsByBuyer.get(buyerId) || [];
      const addressId = String((o.buyer_details as { address_id?: string } | undefined)?.address_id || "").trim();
      const targetPostal = normPostal(o.buyer_details?.postal_code);
      const targetLoc = normText(o.buyer_details?.location_name);
      const matchedAddr =
        (addressId ? addrs.find((a) => a.id === addressId) : undefined) ||
        (targetPostal.length >= 5
          ? addrs.find((a) => normPostal(a.postal_code) === targetPostal)
          : undefined) ||
        (targetLoc.length >= 3
          ? addrs.find((a) => {
              const n = normText(a.location_name);
              return n && (n.includes(targetLoc) || targetLoc.includes(n));
            })
          : undefined);
      if (matchedAddr?.chain_id) {
        const ch = bChains.find((c) => c.id === matchedAddr.chain_id);
        if (ch?.chain_name) chainName = ch.chain_name;
      }
    }

    const rawItems: OrderLineItem[] =
      Array.isArray(o.order_items?.do_items) && o.order_items.do_items.length > 0
        ? o.order_items.do_items
        : (o.order_items?.po_items || []).filter((it) => !it.exclude_from_do);

    const items = rawItems.map((it) => {
      const skuKey = String(it.sku || "").trim().toUpperCase();
      return {
        sku: it.sku || "",
        product_name: it.product_name || "",
        uom: it.uom || "EA",
        qty: Number(it.qty) || 0,
        packing: Number(it.packing || 0),
        remark: it.remark || "",
        image_url: skuKey ? imageBySku.get(skuKey) || "" : "",
      };
    });

    return {
      doc_number: o.doc_number,
      po_number: o.po_number,
      do_number: o.ref_document?.do_number || "",
      do_img_url: (o.ref_document as Record<string, unknown> | undefined)?.do_img_url || "",
      inv_number: o.ref_document?.inv_number || "",
      gdn_number: o.ref_document?.gdn_number || "",
      mark: mark || "",
      create_date: o.create_date,
      delivery_date: o.delivery_date,
      appointment_at: (o.ref_document as Record<string, unknown> | undefined)?.appointment_at || null,
      delivered_at: o.pod_details?.delivered_at || null,
      updated_at: o.updated_at || o.create_date,
      fulfillment_status: o.fulfillment_status || "Ready to Pick",
      fulfillment_type: o.fulfillment_type || "Normal",
      deliver_method: "Company Delivery",
      last_handled_by: o.last_handled_by || "",
      supporting_images: Array.isArray(o.pod_details?.supporting_images)
        ? o.pod_details!.supporting_images!
        : [],
      signed_paper_img: o.pod_details?.signed_paper_img || "",
      logs: Array.isArray(o.logs) ? o.logs : [],
      buyer_name: o.buyer_details?.buyer_name || "",
      chain_name: chainName || o.buyer_details?.buyer_name || "",
      location_name: o.buyer_details?.location_name || "",
      delivery_address: o.buyer_details?.delivery_address || "",
      postal_code: o.buyer_details?.postal_code || "",
      lat: coords.lat,
      lng: coords.lng,
      zone: getZoneFromPostcode(o.buyer_details?.postal_code),
      items,
    };
  };

  const nonSalesList = (rawNonSales || []).filter((r) => r.delivery_address !== "Self-Pickup");
  const activeAll = [
    ...eligible
      .filter((o) => (o.fulfillment_status || "Ready to Pick") !== "Delivered")
      .map((o) => ({ key: o.doc_number, dt: o.create_date || 0 })),
    ...nonSalesList
      .filter((r) => (r.status || "Ready to Pick") !== "Delivered")
      .map((r) => ({ key: r.do_number, dt: r.created_at || 0 })),
  ].sort((a, b) => a.dt - b.dt);
  const markByDoc = new Map<string, string>();
  activeAll.forEach((item, i) => markByDoc.set(item.key, indexToAlphaMark(i)));

  const pendingRaw = eligible.filter((o) => {
    const st = o.fulfillment_status || "Ready to Pick";
    return st === "Ready to Delivery" || st === "Ready to Pick" || st === "Picking";
  });
  const inProgressRaw = eligible.filter((o) => {
    const st = o.fulfillment_status || "Ready to Pick";
    return st === "Loaded" || st === "Out for Delivery";
  });
  const completeRaw = eligible.filter((o) => {
    const st = o.fulfillment_status || "Ready to Pick";
    if (st !== "Delivered") return false;
    const doneAt = Number(o.pod_details?.delivered_at || o.updated_at || 0);
    const createAt = Number(o.create_date || 0);
    return createAt >= fourteenDaysAgo || doneAt >= fourteenDaysAgo;
  });

  const enrichNonSales = (r: OrderNonSalesRecord, mark?: string) => ({
    is_non_sales: true,
    purpose: r.purpose || "Sample",
    delivery_instruction: r.delivery_instruction || "",
    recipient_phone: r.recipient_phone || "",
    remark: r.remark || "",
    doc_number: r.do_number,
    po_number: r.purpose || "Non-Sales",
    do_number: r.do_number,
    do_img_url: r.do_snapshot_url || "",
    inv_number: "",
    gdn_number: "",
    mark: mark || "",
    create_date: r.created_at,
    delivery_date: null,
    appointment_at: r.appointment_at || null,
    delivered_at: r.delivered_at || null,
    updated_at: r.updated_at || r.created_at,
    fulfillment_status: r.status || "Ready to Pick",
    fulfillment_type: r.fulfillment_type || "Normal",
    last_handled_by: r.driver_name || r.picker_name || "",
    signed_paper_img: r.delivery_proof_url || "",
    supporting_images: r.picking_proof_url ? [r.picking_proof_url] : [],
    logs: Array.isArray(r.logs) ? r.logs : [],
    buyer_name: r.recipient_name || "",
    chain_name: r.recipient_name || "Recipient",
    location_name: r.recipient_phone || "",
    delivery_address: r.delivery_address || "",
    postal_code: r.postal_code || "",
    lat: null,
    lng: null,
    zone: getZoneFromPostcode(r.postal_code),
    items: (Array.isArray(r.items) ? r.items : []).map((it) => {
      const skuKey = String(it.sku || "").trim().toUpperCase();
      return {
        sku: it.sku || "",
        product_name: it.product_name || "",
        uom: it.uom || "CTN",
        qty: Number(it.qty) || 0,
        delivered_qty: Number(it.qty) || 0,
        image_url: it.image_url || (skuKey ? imageBySku.get(skuKey) || "" : ""),
      };
    }),
  });

  const nsPending = nonSalesList
    .filter((r) => {
      const st = r.status || "Ready to Pick";
      return st === "Ready to Delivery" || st === "Ready to Pick" || st === "Picking";
    })
    .map((r) => enrichNonSales(r, markByDoc.get(r.do_number)));
  const nsInProgress = nonSalesList
    .filter((r) => r.status === "Loaded" || r.status === "Out for Delivery")
    .map((r) => enrichNonSales(r, markByDoc.get(r.do_number)));
  const nsComplete = nonSalesList
    .filter((r) => {
      if (r.status !== "Delivered") return false;
      const doneAt = Number(r.delivered_at || r.updated_at || 0);
      return Number(r.created_at || 0) >= fourteenDaysAgo || doneAt >= fourteenDaysAgo;
    })
    .map((r) => enrichNonSales(r));

  return c.json({
    pending: [...pendingRaw.map((o) => enrichOrder(o, markByDoc.get(o.doc_number))), ...nsPending],
    in_progress: [
      ...inProgressRaw.map((o) => enrichOrder(o, markByDoc.get(o.doc_number))),
      ...nsInProgress,
    ],
    complete: [...completeRaw.map((o) => enrichOrder(o)), ...nsComplete],
  });
});

// POST /api/driver/orders/:docNumber/start (Ready to Delivery -> Loaded)
driverRoutes.post("/orders/:docNumber/start", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim()
      ? body.action_by.trim()
      : "Driver";

  if (docNumber.startsWith("NSO") || docNumber.startsWith("SOV-DO-")) {
    const nsExisting = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      filters: { do_number: docNumber },
      single: true,
    });
    if (!nsExisting) return c.json({ error: "Order not found." }, 404);
    const curStatus = nsExisting.status || "Ready to Pick";
    const curDriver = (nsExisting.driver_name || "").trim();
    if (curStatus === "Loaded" || curStatus === "Out for Delivery") {
      if (curDriver && curDriver !== actionBy) {
        return c.json({ error: `Already loaded by ${curDriver}.` }, 409);
      }
      return c.json({ order: nsExisting });
    }
    if (curStatus !== "Ready to Delivery") {
      return c.json({ error: `Order is currently ${curStatus}.` }, 409);
    }
    const now = Date.now();
    const updatedNs = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      method: "PATCH",
      filters: { do_number: docNumber, status: "Ready to Delivery" },
      body: {
        status: "Loaded",
        driver_name: actionBy,
        logs: [
          ...(Array.isArray(nsExisting.logs) ? nsExisting.logs : []),
          {
            action: "Goods Loaded",
            actionBy,
            remark: `Driver ${actionBy} loaded goods into vehicle`,
            timestamp: now,
          },
        ],
        updated_at: now,
      },
      single: true,
    });
    if (!updatedNs) return c.json({ error: "Order was just loaded by another driver." }, 409);
    return c.json({ order: updatedNs });
  }

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  const currentStatus = existing.fulfillment_status || "Ready to Pick";
  const currentDriver = (existing.last_handled_by || "").trim();
  if (currentStatus === "Loaded" || currentStatus === "Out for Delivery") {
    if (currentDriver && currentDriver !== actionBy) {
      return c.json({ error: `Already loaded by ${currentDriver}.` }, 409);
    }
    return c.json({ order: existing });
  }
  if (currentStatus !== "Ready to Delivery") {
    return c.json({ error: `Order is currently ${currentStatus}.` }, 409);
  }

  const now = Date.now();
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Goods Loaded",
      actionBy,
      remark: `Driver ${actionBy} loaded goods into vehicle`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber, fulfillment_status: "Ready to Delivery" },
    body: {
      fulfillment_status: "Loaded",
      last_handled_by: actionBy,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  if (!updated) {
    return c.json({ error: "Order was just loaded by another driver." }, 409);
  }

  return c.json({ order: updated });
});

// POST /api/driver/orders/:docNumber/unload (Out for Delivery -> Ready to Delivery)
driverRoutes.post("/orders/:docNumber/unload", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim()
      ? body.action_by.trim()
      : "Driver";

  if (docNumber.startsWith("NSO") || docNumber.startsWith("SOV-DO-")) {
    const nsExisting = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      filters: { do_number: docNumber },
      single: true,
    });
    if (!nsExisting) return c.json({ error: "Order not found." }, 404);
    const curStatus = nsExisting.status || "Ready to Pick";
    const curDriver = (nsExisting.driver_name || "").trim();
    if (
      (curStatus === "Loaded" || curStatus === "Out for Delivery") &&
      curDriver &&
      curDriver !== actionBy
    ) {
      return c.json({ error: `Only ${curDriver} can unload this order.` }, 409);
    }
    const now = Date.now();
    const updatedNs = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      method: "PATCH",
      filters: { do_number: docNumber },
      body: {
        status: "Ready to Delivery",
        driver_name: "",
        logs: [
          ...(Array.isArray(nsExisting.logs) ? nsExisting.logs : []),
          {
            action: "Delivery Unloaded",
            actionBy,
            remark: "Unloaded back to Ready to Delivery",
            timestamp: now,
          },
        ],
        updated_at: now,
      },
      single: true,
    });
    return c.json({ order: updatedNs });
  }

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  const currentStatus = existing.fulfillment_status || "Ready to Pick";
  const currentDriver = (existing.last_handled_by || "").trim();
  if (
    (currentStatus === "Loaded" || currentStatus === "Out for Delivery") &&
    currentDriver &&
    currentDriver !== actionBy
  ) {
    return c.json({ error: `Only ${currentDriver} can unload this order.` }, 409);
  }

  const now = Date.now();
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Delivery Unloaded",
      actionBy,
      remark: `Unloaded back to Ready to Delivery`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      fulfillment_status: "Ready to Delivery",
      last_handled_by: "",
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ order: updated });
});

// POST /api/driver/orders/:docNumber/deliver (Out for Delivery -> Delivered + GDN + POD)
driverRoutes.post("/orders/:docNumber/deliver", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim()
      ? body.action_by.trim()
      : "Driver";
  const proofBase64 =
    typeof body.proof_photo_base64 === "string" ? body.proof_photo_base64.trim() : "";
  const supportPhotosBase64 = Array.isArray(body.supporting_photos_base64)
    ? body.supporting_photos_base64
        .map((v) => String(v || "").trim())
        .filter(Boolean)
        .slice(0, 2)
    : [];
  const itemDeliveries = Array.isArray(body.item_deliveries)
    ? (body.item_deliveries as Array<{
        sku?: string;
        ordered_qty?: number;
        delivered_qty?: number;
        remark?: string;
      }>)
    : [];

  if (docNumber.startsWith("NSO") || docNumber.startsWith("SOV-DO-")) {
    const nsExisting = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      filters: { do_number: docNumber },
      single: true,
    });
    if (!nsExisting) return c.json({ error: "Order not found." }, 404);
    const now = Date.now();
    const signedUrl = proofBase64
      ? await uploadPickerProofToR2(c.env.R2_BUCKET, docNumber, proofBase64, "driver-do")
      : "";
    const updatedNs = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      method: "PATCH",
      filters: { do_number: docNumber },
      body: {
        status: "Delivered",
        driver_name: actionBy,
        delivered_at: now,
        ...(signedUrl ? { delivery_proof_url: signedUrl } : {}),
        logs: [
          ...(Array.isArray(nsExisting.logs) ? nsExisting.logs : []),
          {
            action: "Delivered",
            actionBy,
            remark: `Delivered by ${actionBy}`,
            timestamp: now,
            ...(signedUrl ? { photoUrl: signedUrl } : {}),
          },
        ],
        updated_at: now,
      },
      single: true,
    });
    return c.json({ order: updatedNs });
  }

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  const now = Date.now();
  const signedUrl = proofBase64
    ? await uploadPickerProofToR2(c.env.R2_BUCKET, docNumber, proofBase64, "driver-do")
    : "";

  const uploadedSupportUrls: string[] = [];
  for (let i = 0; i < supportPhotosBase64.length; i++) {
    const url = await uploadPickerProofToR2(
      c.env.R2_BUCKET,
      docNumber,
      supportPhotosBase64[i],
      `driver-sup-${i + 1}`
    );
    if (url) uploadedSupportUrls.push(url);
  }

  const prevSupport = Array.isArray(existing.pod_details?.supporting_images)
    ? existing.pod_details!.supporting_images!
    : [];
  const nextSupport =
    uploadedSupportUrls.length > 0 ? [...prevSupport, ...uploadedSupportUrls] : prevSupport;

  const discrepancies = itemDeliveries
    .filter(
      (d) =>
        typeof d.ordered_qty === "number" &&
        typeof d.delivered_qty === "number" &&
        d.delivered_qty < d.ordered_qty
    )
    .map((d) => ({
      sku: String(d.sku || ""),
      ordered_qty: Number(d.ordered_qty),
      delivered_qty: Number(d.delivered_qty),
      remark: String(d.remark || "").trim(),
    }));

  const nextPod = {
    ...(existing.pod_details || {}),
    delivered_at: now,
    ...(signedUrl ? { signed_paper_img: signedUrl } : {}),
    ...(nextSupport.length > 0 ? { supporting_images: nextSupport } : {}),
    ...(discrepancies.length > 0 ? { discrepancies } : {}),
  };

  const nextRefDocument = existing.ref_document?.gdn_number
    ? existing.ref_document
    : {
        ...(existing.ref_document || {}),
        gdn_number: existing.ref_document?.do_number
          ? `GDN-${existing.ref_document.do_number}`
          : `GDN-${docNumber}`,
      };

  const baseItems =
    Array.isArray(existing.order_items?.do_items) && existing.order_items!.do_items!.length > 0
      ? existing.order_items!.do_items!
      : Array.isArray(existing.order_items?.po_items)
        ? existing.order_items!.po_items!
        : [];
  const nextGdnItems =
    itemDeliveries.length > 0
      ? baseItems.map((it, idx) => {
          const match = itemDeliveries[idx];
          const deliveredQty =
            match && typeof match.delivered_qty === "number" ? match.delivered_qty : it.qty;
          const remark = match?.remark ? String(match.remark).trim() : it.remark;
          return {
            ...it,
            qty: deliveredQty,
            ...(remark ? { remark } : {}),
          };
        })
      : baseItems;
  const nextOrderItems = {
    ...(existing.order_items || {}),
    gdn_items: nextGdnItems,
  };

  const discrepancyNote =
    discrepancies.length > 0
      ? ` · ${discrepancies.length} shortage(s): ${discrepancies
          .map((d) => `${d.sku} (${d.delivered_qty}/${d.ordered_qty})`)
          .join(", ")}`
      : "";

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Goods Delivered",
      actionBy,
      remark: `Delivered by ${actionBy}${discrepancyNote}`,
      timestamp: now,
      ...(signedUrl ? { photoUrl: signedUrl } : {}),
    },
  ];

  const issueRemarkText =
    discrepancies.length > 0
      ? discrepancies
          .map((d) => `${d.sku}: ${d.delivered_qty}/${d.ordered_qty}${d.remark ? ` (${d.remark})` : ""}`)
          .join("; ")
      : "";

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      fulfillment_status: "Delivered",
      last_handled_by: actionBy,
      ...(issueRemarkText ? { issue_remark: issueRemarkText } : {}),
      ref_document: nextRefDocument,
      order_items: nextOrderItems,
      pod_details: nextPod,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  if (!existing.ref_document?.gdn_number && nextRefDocument.gdn_number) {
    await applyGdnStockOut(c.env, {
      channel: existing.channel || "B2B",
      docNumber,
      gdnNo: nextRefDocument.gdn_number,
      hadDo: Boolean(existing.ref_document?.do_number),
      doItems: existing.order_items?.do_items || [],
      gdnItems: nextGdnItems,
      actionBy,
      transactedAt: now,
    }).catch((err) => console.error("Warehouse Driver GDN out hook failed:", err));
  }

  await syncDriverLogOnCompletion(
    c.env,
    actionBy,
    "order",
    docNumber,
    existing.ref_document?.do_number || docNumber
  );

  return c.json({
    order: updated,
    photo_urls: [signedUrl, ...uploadedSupportUrls].filter(Boolean),
  });
});

// ============================================================================
// Driver Return Collection (RTV -> Take RTV -> Collect & Auto-GRTN)
// ============================================================================

// GET /api/driver/returns
driverRoutes.get("/returns", async (c) => {
  const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
  const [rawReturns, lookup] = await Promise.all([
    supabaseQuery<ReturnOrderRecord[]>(c.env, "orders_return", {
      rawParams: [
        `or=(fulfillment_status.is.null,fulfillment_status.neq.Collected,create_date.gte.${fourteenDaysAgo},updated_at.gte.${fourteenDaysAgo})`,
      ],
      order: "create_date.asc",
      limit: 300,
    }),
    loadDriverLookups(c.env),
  ]);

  const { addresses, chains, products } = lookup;
  const imageBySku = new Map<string, string>();
  const catalog: Array<{
    sku: string;
    product_name: string;
    uom: string;
    unit_price: number;
    image_url: string;
  }> = [];

  for (const p of products || []) {
    const sku = String(p.sku || p.SKU || "").trim();
    const skuKey = sku.toUpperCase();
    const name = String(p.product_name || p.Product_Name || p.name || sku).trim();
    const img = String(p.Image || p.image || p.image_url || p.photo_url || "").trim();
    const unitPrice = Number(p.unit_price || p.price || 0) || 0;
    const uom = String(p.uom || "EA").trim() || "EA";
    if (skuKey && img && !imageBySku.has(skuKey)) imageBySku.set(skuKey, img);
    if (sku) {
      catalog.push({ sku, product_name: name, uom, unit_price: unitPrice, image_url: img });
    }
  }

  const addrsByBuyer = new Map<string, BuyerAddressRow[]>();
  for (const a of addresses || []) {
    if (!a.buyer_id) continue;
    const list = addrsByBuyer.get(a.buyer_id) || [];
    list.push(a);
    addrsByBuyer.set(a.buyer_id, list);
  }

  const chainsByBuyer = new Map<string, BuyerChainRow[]>();
  for (const ch of chains || []) {
    if (!ch.buyer_id) continue;
    const list = chainsByBuyer.get(ch.buyer_id) || [];
    list.push(ch);
    chainsByBuyer.set(ch.buyer_id, list);
  }

  const normPostal = (v: unknown) => String(v || "").replace(/\D/g, "");
  const normText = (v: unknown) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");

  const enrichReturn = (ro: ReturnOrderRecord, mark?: string) => {
    const buyerId = ro.buyer_details?.buyer_id?.trim() || "";
    let chainName = ro.buyer_details?.chain_name?.trim() || "";
    const coords = parseLatLng(ro.lat_lng);

    if (buyerId && !chainName) {
      const addrs = addrsByBuyer.get(buyerId) || [];
      const bChains = chainsByBuyer.get(buyerId) || [];
      const addressId = String((ro.buyer_details as { address_id?: string } | undefined)?.address_id || "").trim();
      const targetPostal = normPostal(ro.buyer_details?.postal_code);
      const targetLoc = normText(ro.buyer_details?.location_name);
      const matchedAddr =
        (addressId ? addrs.find((a) => a.id === addressId) : undefined) ||
        (targetPostal.length >= 5
          ? addrs.find((a) => normPostal(a.postal_code) === targetPostal)
          : undefined) ||
        (targetLoc.length >= 3
          ? addrs.find((a) => {
              const n = normText(a.location_name);
              return n && (n.includes(targetLoc) || targetLoc.includes(n));
            })
          : undefined);
      if (matchedAddr?.chain_id) {
        const ch = bChains.find((c) => c.id === matchedAddr.chain_id);
        if (ch?.chain_name) chainName = ch.chain_name;
      }
    }

    const baseItems: OrderLineItem[] =
      Array.isArray(ro.return_items?.grtn_items) && ro.return_items.grtn_items.length > 0
        ? ro.return_items.grtn_items
        : ro.return_items?.rtv_items || [];

    const items = baseItems.map((it) => {
      const skuKey = String(it.sku || "").trim().toUpperCase();
      return {
        sku: it.sku || "",
        product_name: it.product_name || "",
        uom: it.uom || "EA",
        qty: Number(it.qty) || 0,
        unit_price: Number(it.unit_price) || 0,
        packing: Number(it.packing || 0),
        remark: it.remark || "",
        image_url: skuKey ? imageBySku.get(skuKey) || "" : "",
      };
    });

    return {
      doc_number: ro.doc_number,
      rtv_number: ro.rtv_number,
      grtn_number: ro.ref_document?.grtn_number || "",
      cn_number: ro.ref_document?.cn_number || "",
      mark: mark || "",
      create_date: ro.create_date,
      pickup_date: ro.pickup_date,
      appointment_at: ro.ref_document?.appointment_at || null,
      picked_up_at: ro.pod_details?.picked_up_at || null,
      updated_at: ro.updated_at,
      status: ro.status,
      fulfillment_status: ro.fulfillment_status || "Ready to Collect",
      fulfillment_type: ro.fulfillment_type || "Normal",
      deliver_method: ro.ref_document?.deliver_method || "Company Delivery",
      last_handled_by: ro.last_handled_by || "",
      supporting_images: ro.pod_details?.supporting_images || [],
      signed_paper_img: ro.pod_details?.signed_paper_img || "",
      logs: Array.isArray(ro.logs) ? ro.logs : [],
      buyer_id: buyerId,
      buyer_name: ro.buyer_details?.buyer_name || "",
      chain_name: chainName,
      location_name: ro.buyer_details?.location_name || "",
      delivery_address: ro.buyer_details?.delivery_address || "",
      postal_code: ro.buyer_details?.postal_code || "",
      lat: coords.lat,
      lng: coords.lng,
      zone: getZoneFromPostcode(ro.buyer_details?.postal_code),
      items,
    };
  };

  const activeRows = (rawReturns || []).filter(
    (ro) => (ro.fulfillment_status || "Ready to Collect") !== "Collected"
  );
  const markByDoc = new Map<string, string>();
  activeRows.forEach((ro, idx) => {
    markByDoc.set(ro.doc_number, indexToReturnMark(idx));
  });

  const pending = activeRows
    .filter((ro) => (ro.fulfillment_status || "Ready to Collect") === "Ready to Collect")
    .map((ro) => enrichReturn(ro, markByDoc.get(ro.doc_number)));

  const inProgress = activeRows
    .filter(
      (ro) =>
        ro.fulfillment_status === "Paper Taken" ||
        ro.fulfillment_status === "Out for Collection"
    )
    .map((ro) => enrichReturn(ro, markByDoc.get(ro.doc_number)));

  const complete = (rawReturns || [])
    .filter((ro) => {
      if (ro.fulfillment_status !== "Collected") return false;
      const doneAt = Number(ro.updated_at || 0);
      const createAt = Number(ro.create_date || 0);
      return createAt >= fourteenDaysAgo || doneAt >= fourteenDaysAgo;
    })
    .sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0))
    .map((ro) => enrichReturn(ro));

  return c.json({
    pending,
    in_progress: inProgress,
    complete,
    catalog,
  });
});

// POST /api/driver/returns/:docNumber/take (Take RTV Paper -> Paper Taken)
driverRoutes.post("/returns/:docNumber/take", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Driver";

  const existing = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Return Order not found." }, 404);
  }
  if (existing.fulfillment_status === "Collected") {
    return c.json({ error: "Return Order is already collected." }, 400);
  }

  const now = Date.now();
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "RTV Paper Taken",
      actionBy,
      remark: `${actionBy} took RTV paper from office`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      fulfillment_status: "Paper Taken",
      last_handled_by: actionBy,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ return_order: updated });
});

// POST /api/driver/returns/:docNumber/release (Return RTV Paper to Office -> Ready to Collect)
driverRoutes.post("/returns/:docNumber/release", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Driver";

  const existing = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Return Order not found." }, 404);
  }
  if (existing.fulfillment_status === "Collected") {
    return c.json({ error: "Return Order is already collected." }, 400);
  }

  const now = Date.now();
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "RTV Paper Returned to Office",
      actionBy,
      remark: `${actionBy} cancelled collection and returned RTV paper`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      fulfillment_status: "Ready to Collect",
      last_handled_by: "",
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ return_order: updated });
});

// POST /api/driver/returns/:docNumber/complete (Collect Goods & Auto-Generate GRTN)
driverRoutes.post("/returns/:docNumber/complete", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Driver";
  const signedPaperBase64 =
    typeof body.signed_paper_base64 === "string" ? body.signed_paper_base64 : "";
  const supportPhotosBase64 = Array.isArray(body.supporting_photos_base64)
    ? body.supporting_photos_base64.filter((p): p is string => typeof p === "string" && p.length > 0)
    : [];
  const rawItems = Array.isArray(body.grtn_items) ? (body.grtn_items as OrderLineItem[]) : [];
  const remark = typeof body.remark === "string" ? body.remark.trim() : "";

  const existing = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Return Order not found." }, 404);
  }

  const now = Date.now();
  let signedUrl = existing.pod_details?.signed_paper_img || "";
  if (signedPaperBase64) {
    const uploaded = await uploadPickerProofToR2(
      c.env.R2_BUCKET,
      docNumber,
      signedPaperBase64,
      "driver-rtv"
    );
    if (uploaded) signedUrl = uploaded;
  }

  const uploadedSupportUrls: string[] = [];
  for (let i = 0; i < supportPhotosBase64.length; i++) {
    const url = await uploadPickerProofToR2(
      c.env.R2_BUCKET,
      docNumber,
      supportPhotosBase64[i],
      `driver-rtv-sup-${i + 1}`
    );
    if (url) uploadedSupportUrls.push(url);
  }

  const grtnNumber =
    existing.ref_document?.grtn_number?.trim() || `GRTN-${existing.rtv_number}`;

  const cleanGrtnItems: OrderLineItem[] = rawItems
    .filter((it) => Number(it.qty) > 0)
    .map((it) => ({
      sku: String(it.sku || "").trim(),
      product_name: String(it.product_name || "").trim(),
      uom: String(it.uom || "EA").trim() || "EA",
      unit_price: Number(it.unit_price) || 0,
      qty: Number(it.qty) || 0,
      packing: Number(it.packing) || 0,
      remark: String(it.remark || "").trim(),
    }));

  const nextRefDocument = {
    ...(existing.ref_document || {}),
    grtn_number: grtnNumber,
    grtn_date: now,
  };

  const nextReturnItems = {
    rtv_items: existing.return_items?.rtv_items || [],
    grtn_items: cleanGrtnItems,
  };

  const nextPod = {
    ...(existing.pod_details || {}),
    signed_paper_img: signedUrl,
    supporting_images: [
      ...(existing.pod_details?.supporting_images || []),
      ...uploadedSupportUrls,
    ],
    picked_up_at: now,
    ...(remark ? { remark } : {}),
  };

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Goods Collected & GRTN Generated",
      actionBy,
      remark: `Collected by ${actionBy} · ${grtnNumber} (${cleanGrtnItems.length} item(s))`,
      timestamp: now,
      ...(signedUrl ? { photoUrl: signedUrl } : {}),
    },
  ];

  const updated = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      status: existing.status === "Completed" ? "Completed" : "Processing",
      fulfillment_status: "Collected",
      last_handled_by: actionBy,
      ref_document: nextRefDocument,
      return_items: nextReturnItems,
      pod_details: nextPod,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  await syncDriverLogOnCompletion(
    c.env,
    actionBy,
    "return",
    docNumber,
    existing.rtv_number || docNumber
  );

  return c.json({
    return_order: updated,
    grtn_number: grtnNumber,
    photo_urls: [signedUrl, ...uploadedSupportUrls].filter(Boolean),
  });
});

interface DriverLogRecord {
  id: string;
  driver_name: string;
  status: "Open" | "Closed";
  started_at: number;
  closed_at: number | null;
  total_out: number;
  total_balance: number;
  order_docs: string[];
  return_docs: string[];
  events: Array<{
    action: string;
    doc_number?: string;
    ref_number?: string;
    timestamp: number;
  }>;
  updated_at: number;
}

async function getOpenDriverLog(
  env: SupabaseEnv,
  driverName: string
): Promise<DriverLogRecord | null> {
  if (!driverName) return null;
  const rows = await supabaseQuery<DriverLogRecord[]>(env, "driver_logs", {
    filters: { driver_name: driverName, status: "Open" },
    order: "started_at.desc",
    limit: 1,
  });
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

async function syncDriverLogOnCompletion(
  env: SupabaseEnv,
  driverName: string,
  kind: "order" | "return",
  docNumber: string,
  refNumber: string
): Promise<void> {
  const openLog = await getOpenDriverLog(env, driverName);
  if (!openLog) return;

  const [remOrders, remReturns] = await Promise.all([
    supabaseQuery<Array<{ doc_number: string }>>(env, "orders", {
      select: "doc_number",
      filters: { fulfillment_status: "Out for Delivery", last_handled_by: driverName },
      limit: 200,
    }),
    supabaseQuery<Array<{ doc_number: string }>>(env, "orders_return", {
      select: "doc_number",
      filters: { fulfillment_status: "Out for Collection", last_handled_by: driverName },
      limit: 200,
    }),
  ]);

  const balance = (remOrders || []).length + (remReturns || []).length;
  const now = Date.now();
  const nextEvents = [
    ...(Array.isArray(openLog.events) ? openLog.events : []),
    {
      action: kind === "order" ? "Delivered" : "Collected",
      doc_number: docNumber,
      ref_number: refNumber,
      timestamp: now,
    },
    ...(balance === 0
      ? [{ action: "Trip Auto-Closed (All Completed)", timestamp: now }]
      : []),
  ];

  await supabaseQuery(env, "driver_logs", {
    method: "PATCH",
    filters: { id: openLog.id },
    body: {
      total_balance: balance,
      status: balance === 0 ? "Closed" : "Open",
      closed_at: balance === 0 ? now : null,
      events: nextEvents,
      updated_at: now,
    },
  });
}

// GET /api/driver/job?driver=... — Read current Open driver_logs trip status
driverRoutes.get("/job", async (c) => {
  const driverName = (c.req.query("driver") || "").trim();
  if (!driverName) {
    return c.json({ active: false, trip: null });
  }
  const [openTrip, activeOrders, activeReturns] = await Promise.all([
    getOpenDriverLog(c.env, driverName),
    supabaseQuery<Array<{ doc_number: string }>>(c.env, "orders", {
      select: "doc_number",
      filters: { fulfillment_status: "Out for Delivery", last_handled_by: driverName },
      limit: 200,
    }),
    supabaseQuery<Array<{ doc_number: string }>>(c.env, "orders_return", {
      select: "doc_number",
      filters: { fulfillment_status: "Out for Collection", last_handled_by: driverName },
      limit: 200,
    }),
  ]);

  const hasActiveOut = (activeOrders || []).length + (activeReturns || []).length > 0;
  return c.json({
    active: Boolean(openTrip) || hasActiveOut,
    trip: openTrip,
  });
});

// POST /api/driver/job — Start Job ON (Loaded -> Out for Delivery, Paper Taken -> Out for Collection) or OFF
driverRoutes.post("/job", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "Driver";
  const active = body.active === true;

  const fromOrderStatus = active ? "Loaded" : "Out for Delivery";
  const toOrderStatus = active ? "Out for Delivery" : "Loaded";
  const fromReturnStatus = active ? "Paper Taken" : "Out for Collection";
  const toReturnStatus = active ? "Out for Collection" : "Paper Taken";
  const now = Date.now();

  const [ordersToUpdate, returnsToUpdate] = await Promise.all([
    supabaseQuery<Array<{ doc_number: string; logs?: Array<Record<string, unknown>> }>>(
      c.env,
      "orders",
      {
        select: "doc_number,logs",
        filters: { fulfillment_status: fromOrderStatus, last_handled_by: actionBy },
        limit: 200,
      }
    ),
    supabaseQuery<Array<{ doc_number: string; logs?: Array<Record<string, unknown>> }>>(
      c.env,
      "orders_return",
      {
        select: "doc_number,logs",
        filters: { fulfillment_status: fromReturnStatus, last_handled_by: actionBy },
        limit: 200,
      }
    ),
  ]);

  const ops: Promise<unknown>[] = [];

  for (const ord of ordersToUpdate || []) {
    const nextLogs = [
      ...(Array.isArray(ord.logs) ? ord.logs : []),
      {
        action: active ? "Out for Delivery" : "Job Paused",
        actionBy,
        remark: active
          ? `${actionBy} started delivery job`
          : `${actionBy} switched job OFF (still loaded in vehicle)`,
        timestamp: now,
      },
    ];
    ops.push(
      supabaseQuery(c.env, "orders", {
        method: "PATCH",
        filters: { doc_number: ord.doc_number },
        body: { fulfillment_status: toOrderStatus, logs: nextLogs, updated_at: now },
      })
    );
  }

  for (const ro of returnsToUpdate || []) {
    const nextLogs = [
      ...(Array.isArray(ro.logs) ? ro.logs : []),
      {
        action: active ? "Out for Collection" : "Job Paused",
        actionBy,
        remark: active
          ? `${actionBy} started collection job`
          : `${actionBy} switched job OFF (paper still with driver)`,
        timestamp: now,
      },
    ];
    ops.push(
      supabaseQuery(c.env, "orders_return", {
        method: "PATCH",
        filters: { doc_number: ro.doc_number },
        body: { fulfillment_status: toReturnStatus, logs: nextLogs, updated_at: now },
      })
    );
  }

  if (ops.length > 0) {
    await Promise.all(ops);
  }

  // Sync driver_logs session row
  const openTrip = await getOpenDriverLog(c.env, actionBy);
  let tripRecord: DriverLogRecord | null = openTrip;

  if (active) {
    const [allOutOrders, allOutReturns] = await Promise.all([
      supabaseQuery<Array<{ doc_number: string }>>(c.env, "orders", {
        select: "doc_number",
        filters: { fulfillment_status: "Out for Delivery", last_handled_by: actionBy },
        limit: 200,
      }),
      supabaseQuery<Array<{ doc_number: string }>>(c.env, "orders_return", {
        select: "doc_number",
        filters: { fulfillment_status: "Out for Collection", last_handled_by: actionBy },
        limit: 200,
      }),
    ]);
    const orderDocs = (allOutOrders || []).map((o) => o.doc_number);
    const returnDocs = (allOutReturns || []).map((r) => r.doc_number);
    const countOut = orderDocs.length + returnDocs.length;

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
    const remainingBalance = (ordersToUpdate || []).length + (returnsToUpdate || []).length;
    tripRecord = await supabaseQuery<DriverLogRecord>(c.env, "driver_logs", {
      method: "PATCH",
      filters: { id: openTrip.id },
      body: {
        status: "Closed",
        closed_at: now,
        total_balance: remainingBalance,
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
    orders_updated: (ordersToUpdate || []).length,
    returns_updated: (returnsToUpdate || []).length,
  });
});

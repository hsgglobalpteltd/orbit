import { Hono } from "hono";
import type { SupabaseEnv } from "../lib/supabase";
import { cachedTableMirror, cachedWorkerValue, invalidateKvKeys, supabaseQuery } from "../lib/supabase";
import type { AppEnv } from "./users";
import type { OrderLineItem, OrderRecord } from "./orders";
import type { OrderNonSalesRecord } from "./orders-non-sales";
import { applyGdnStockOut } from "../lib/warehouse-ledger";

export const pickerRoutes = new Hono<AppEnv>();

pickerRoutes.use("*", async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.ok) {
    await invalidateKvKeys(c.env, ["orders_pending_counts_v1"]);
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

function parsePackQty(val: unknown): number {
  if (typeof val === "number") return Number.isFinite(val) && val > 0 ? val : 0;
  const s = String(val ?? "").trim();
  if (!s) return 0;
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

async function readJsonBody(c: { req: { json: () => Promise<unknown> } }): Promise<Record<string, unknown>> {
  try {
    const raw = await c.req.json();
    return raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

async function loadBuyerEnrichment(
  env: SupabaseEnv,
  buyerIds: string[]
): Promise<{
  chainsByBuyer: Map<string, Array<{ id: string; chain_name: string }>>;
  addrsByBuyer: Map<string, Array<{ postal_code?: string; location_name?: string; chain_id?: string }>>;
  packByBuyer: Map<string, Map<string, number>>;
}> {
  const chainsByBuyer = new Map<string, Array<{ id: string; chain_name: string }>>();
  const addrsByBuyer = new Map<string, Array<{ postal_code?: string; location_name?: string; chain_id?: string }>>();
  const packByBuyer = new Map<string, Map<string, number>>();

  if (buyerIds.length === 0) {
    return { chainsByBuyer, addrsByBuyer, packByBuyer };
  }

  const sortedKey = [...buyerIds].sort().join(",");
  return cachedWorkerValue(`picker_buyer_enrichment:${sortedKey}`, 5 * 60_000, async () => {
    const allSheets =
      (await supabaseQuery<Array<{ id?: string; buyer_id?: string | null; buyer_ids?: string[] }>>(
        env,
        "buyer_price_sheets",
        { select: "id,buyer_id,buyer_ids" }
      )) || [];

    await Promise.all(
      buyerIds.map(async (buyerId) => {
        const [chains, addrs] = await Promise.all([
          supabaseQuery<Array<{ id: string; chain_name: string }>>(env, "buyer_chains", {
            select: "id,chain_name",
            filters: { buyer_id: buyerId },
          }),
          supabaseQuery<Array<{ postal_code?: string; location_name?: string; chain_id?: string }>>(
            env,
            "buyer_addresses",
            { select: "postal_code,location_name,chain_id", filters: { buyer_id: buyerId } }
          ),
        ]);
        chainsByBuyer.set(buyerId, chains || []);
        addrsByBuyer.set(buyerId, addrs || []);

        const packMap = new Map<string, number>();
        const buyerSheets = allSheets.filter(
          (s) =>
            s.id &&
            (s.buyer_id === buyerId ||
              (Array.isArray(s.buyer_ids) && s.buyer_ids.includes(buyerId)))
        );
        for (const sh of buyerSheets) {
          const items =
            (await supabaseQuery<Array<{ product_sku?: string; buyer_sku?: string; pack_size?: unknown }>>(
              env,
              "buyer_price_sheet_items",
              {
                select: "product_sku,buyer_sku,pack_size",
                filters: { sheet_id: sh.id! },
                limit: 1000,
              }
            )) || [];
          for (const it of items) {
            const pack = parsePackQty(it.pack_size);
            if (pack <= 0) continue;
            const pSku = String(it.product_sku || "").trim().toUpperCase();
            if (pSku && !packMap.has(pSku)) packMap.set(pSku, pack);
            const bSku = String(it.buyer_sku || "").trim().toUpperCase();
            if (bSku && !packMap.has(bSku)) packMap.set(bSku, pack);
          }
        }
        packByBuyer.set(buyerId, packMap);
      })
    );

    return { chainsByBuyer, addrsByBuyer, packByBuyer };
  });
}

// GET /api/picker/locks (Lightweight lock status check for 15s background polling)
pickerRoutes.get("/locks", async (c) => {
  const [rows, nonSalesRows] = await Promise.all([
    supabaseQuery<
      Array<{ doc_number: string; fulfillment_status: string; last_handled_by?: string }>
    >(c.env, "orders", {
      select: "doc_number,fulfillment_status,last_handled_by",
      filters: {
        channel: "B2B",
        fulfillment_status: "in.(Ready to Pick,Picking)",
      },
      limit: 200,
    }),
    supabaseQuery<
      Array<{ do_number: string; status: string; picker_name?: string }>
    >(c.env, "orders_non_sales", {
      select: "do_number,status,picker_name",
      rawParams: [`status=in.(Ready to Pick,Picking)`],
      limit: 200,
    }),
  ]);
  const merged = [
    ...(rows || []),
    ...(nonSalesRows || []).map((r) => ({
      doc_number: r.do_number,
      fulfillment_status: r.status,
      last_handled_by: r.picker_name || "",
    })),
  ];
  return c.json({ locks: merged });
});

// GET /api/picker/orders (Dedicated Picker App feed with Mark A..Z, zone, chain_name, and Buyer Listing packing)
pickerRoutes.get("/orders", async (c) => {
  try {
    const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const [allB2bRaw, allNonSalesRaw] = await Promise.all([
      supabaseQuery<OrderRecord[]>(c.env, "orders", {
        select:
          "doc_number,po_number,create_date,delivery_date,updated_at,fulfillment_status,fulfillment_type,last_handled_by,buyer_details,order_items,ref_document,pod_details,logs",
        filters: { channel: "B2B" },
        rawParams: [
          `or=(fulfillment_status.is.null,fulfillment_status.neq.Delivered,create_date.gte.${fourteenDaysAgo},updated_at.gte.${fourteenDaysAgo})`,
        ],
        order: "create_date.asc",
        limit: 300,
      }),
      supabaseQuery<OrderNonSalesRecord[]>(c.env, "orders_non_sales", {
        rawParams: [
          `status=neq.Cancelled`,
          `or=(status.neq.Delivered,created_at.gte.${fourteenDaysAgo},updated_at.gte.${fourteenDaysAgo})`,
        ],
        order: "created_at.asc",
        limit: 300,
      }),
    ]);
    const allB2b = allB2bRaw || [];
    const allNonSales = allNonSalesRaw || [];

  const eligible = allB2b.filter(
    (o) => Boolean(o.ref_document?.do_number?.trim()) && Boolean(o.ref_document?.inv_number?.trim())
  );

  const allProducts = await cachedTableMirror<Array<Record<string, unknown>>>(
    c.env,
    "catalog_products",
    async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "catalog_products", {
        order: "product_name.asc",
        limit: 2000,
      })) || []
  );
  const imageBySku = new Map<string, string>();
  for (const p of allProducts) {
    const sku = String(p.sku || p.SKU || "").trim().toUpperCase();
    const img = String(p.Image || p.image || p.image_url || p.photo_url || "").trim();
    if (sku && img && !imageBySku.has(sku)) imageBySku.set(sku, img);
  }

  const buyerIds = Array.from(
    new Set(
      eligible
        .map((o) => o.buyer_details?.buyer_id?.trim() || "")
        .filter(Boolean)
    )
  );
  const { chainsByBuyer, addrsByBuyer, packByBuyer } = await loadBuyerEnrichment(c.env, buyerIds);

  const normPostal = (v: unknown) => String(v || "").replace(/\D/g, "");
  const normText = (v: unknown) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");

  const enrichOrder = (o: OrderRecord, mark?: string) => {
    const buyerId = o.buyer_details?.buyer_id?.trim() || "";
    let chainName = o.buyer_details?.chain_name?.trim() || "";
    if (!chainName && buyerId) {
      const addrs = addrsByBuyer.get(buyerId) || [];
      const chains = chainsByBuyer.get(buyerId) || [];
      const targetPostal = normPostal(o.buyer_details?.postal_code);
      const targetLoc = normText(o.buyer_details?.location_name);
      const matchedAddr =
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
        const ch = chains.find((c) => c.id === matchedAddr.chain_id);
        if (ch?.chain_name) chainName = ch.chain_name;
      }
    }

    const packMap = buyerId ? packByBuyer.get(buyerId) : undefined;
    const rawItems: OrderLineItem[] =
      Array.isArray(o.order_items?.do_items) && o.order_items.do_items.length > 0
        ? o.order_items.do_items
        : (o.order_items?.po_items || []).filter((it) => !it.exclude_from_do);

    const items = rawItems.map((it) => {
      const skuKey = String(it.sku || "").trim().toUpperCase();
      const packing = skuKey
        ? packMap?.get(skuKey) || Number(it.packing || 1)
        : Number(it.packing || 0);
      return {
        sku: it.sku || "",
        product_name: it.product_name || "",
        uom: it.uom || "EA",
        qty: Number(it.qty) || 0,
        packing,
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
      deliver_method:
        String(
          (o.ref_document as Record<string, unknown> | undefined)?.deliver_method ||
            "Company Delivery"
        ),
      last_handled_by: o.last_handled_by || "",
      supporting_images: Array.isArray(o.pod_details?.supporting_images)
        ? o.pod_details!.supporting_images!
        : [],
      logs: Array.isArray(o.logs) ? o.logs : [],
      buyer_name: o.buyer_details?.buyer_name || "",
      chain_name: chainName || o.buyer_details?.buyer_name || "",
      location_name: o.buyer_details?.location_name || "",
      delivery_address: o.buyer_details?.delivery_address || "",
      postal_code: o.buyer_details?.postal_code || "",
      zone: getZoneFromPostcode(o.buyer_details?.postal_code),
      items,
    };
  };

  // Assign Mark A, B, C... across all active (non-Delivered) Company Delivery orders + Non-Sales orders sorted by create_date
  const activeCompanyDelivery = eligible
    .filter((o) => {
      const st = o.fulfillment_status || "Ready to Pick";
      if (st === "Delivered") return false;
      const method = String(
        (o.ref_document as Record<string, unknown> | undefined)?.deliver_method ||
          "Company Delivery"
      );
      return method === "Company Delivery";
    })
    .map((o) => ({ key: o.doc_number, dt: o.create_date || 0 }));

  const activeNonSalesForMark = allNonSales
    .filter(
      (r) =>
        (r.status || "Ready to Pick") !== "Delivered" &&
        r.delivery_address !== "Self-Pickup"
    )
    .map((r) => ({ key: r.do_number, dt: r.created_at || 0 }));

  const combinedMarkList = [...activeCompanyDelivery, ...activeNonSalesForMark].sort(
    (a, b) => a.dt - b.dt
  );
  const markByDoc = new Map<string, string>();
  combinedMarkList.forEach((item, i) => markByDoc.set(item.key, indexToAlphaMark(i)));

  const pendingRaw = eligible.filter((o) => {
    const st = o.fulfillment_status || "Ready to Pick";
    return st === "Ready to Pick" || st === "Picking";
  });
  const goodsReadyRaw = eligible
    .filter((o) => {
      const st = o.fulfillment_status || "";
      return st === "Ready to Delivery" || st === "Loaded" || st === "Out for Delivery";
    })
    .sort((a, b) => Number(b.updated_at || 0) - Number(a.updated_at || 0));
  const completeRaw = eligible
    .filter((o) => {
      if (o.fulfillment_status !== "Delivered") return false;
      const doneAt = Number(o.pod_details?.delivered_at || o.updated_at || 0);
      const createAt = Number(o.create_date || 0);
      return createAt >= fourteenDaysAgo || doneAt >= fourteenDaysAgo;
    })
    .sort(
      (a, b) =>
        Number(b.pod_details?.delivered_at || b.updated_at || 0) -
        Number(a.pod_details?.delivered_at || a.updated_at || 0)
    );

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
    deliver_method: r.delivery_address === "Self-Pickup" ? "Self Pickup" : "Company Delivery",
    last_handled_by: r.driver_name || r.picker_name || "",
    supporting_images: r.picking_proof_url ? [r.picking_proof_url] : [],
    logs: Array.isArray(r.logs) ? r.logs : [],
    buyer_name: r.recipient_name || "",
    chain_name: r.recipient_name || "Recipient",
    location_name: r.recipient_phone || "",
    delivery_address: r.delivery_address || "",
    postal_code: r.postal_code || "",
    zone: getZoneFromPostcode(r.postal_code),
    items: (Array.isArray(r.items) ? r.items : []).map((it) => {
      const skuKey = String(it.sku || "").trim().toUpperCase();
      return {
        sku: it.sku || "",
        product_name: it.product_name || "",
        uom: it.uom || "CTN",
        qty: Number(it.qty) || 0,
        packing: 1,
        remark: "",
        image_url: it.image_url || (skuKey ? imageBySku.get(skuKey) || "" : ""),
      };
    }),
  });

  const nonSalesPending = allNonSales
    .filter((r) => (r.status || "Ready to Pick") === "Ready to Pick" || r.status === "Picking")
    .map((r) => enrichNonSales(r, markByDoc.get(r.do_number)));
  const nonSalesReady = allNonSales
    .filter(
      (r) =>
        r.status === "Ready to Delivery" || r.status === "Loaded" || r.status === "Out for Delivery"
    )
    .map((r) => enrichNonSales(r, markByDoc.get(r.do_number)));
  const nonSalesComplete = allNonSales
    .filter((r) => {
      if (r.status !== "Delivered") return false;
      const doneAt = Number(r.delivered_at || r.updated_at || 0);
      return Number(r.created_at || 0) >= fourteenDaysAgo || doneAt >= fourteenDaysAgo;
    })
    .map((r) => enrichNonSales(r));

  return c.json({
    pending: [...pendingRaw.map((o) => enrichOrder(o, markByDoc.get(o.doc_number))), ...nonSalesPending],
    goods_ready: [
      ...goodsReadyRaw.map((o) => enrichOrder(o, markByDoc.get(o.doc_number))),
      ...nonSalesReady,
    ],
    complete: [...completeRaw.map((o) => enrichOrder(o)), ...nonSalesComplete],
  });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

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

// GET /api/picker/proof/:filename (Serve Picker Proof Photo from R2)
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

// POST /api/picker/orders/:docNumber/status (Update Picker status: Ready to Pick, Picking, or Ready to Delivery)
pickerRoutes.post("/orders/:docNumber/status", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const nextStatus =
    body.fulfillment_status === "Ready to Pick" ||
    body.fulfillment_status === "Picking" ||
    body.fulfillment_status === "Ready to Delivery"
      ? body.fulfillment_status
      : null;
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim()
      ? body.action_by.trim()
      : "Picker";
  const proofBase64 =
    typeof body.proof_photo_base64 === "string" ? body.proof_photo_base64.trim() : "";
  const proofPhotosBase64 = Array.isArray(body.proof_photos_base64)
    ? body.proof_photos_base64
        .map((v) => String(v || "").trim())
        .filter(Boolean)
        .slice(0, 4)
    : proofBase64
      ? [proofBase64]
      : [];

  if (!nextStatus) {
    return c.json(
      { error: "fulfillment_status must be 'Ready to Pick', 'Picking', or 'Ready to Delivery'." },
      400
    );
  }

  const takeOver = body.take_over === true;

  if (docNumber.startsWith("NSO") || docNumber.startsWith("SOV-DO-")) {
    const nsExisting = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      filters: { do_number: docNumber },
      single: true,
    });
    if (!nsExisting) return c.json({ error: "Order not found." }, 404);

    const curStatus = nsExisting.status || "Ready to Pick";
    const curPicker = (nsExisting.picker_name || "").trim();
    if (nextStatus === "Picking") {
      if (curStatus === "Picking") {
        if (curPicker && curPicker !== actionBy && !takeOver) {
          return c.json({ error: `Already being picked by ${curPicker}.` }, 409);
        }
      } else if (curStatus !== "Ready to Pick") {
        return c.json({ error: `Order is already ${curStatus}${curPicker ? ` (${curPicker})` : ""}.` }, 409);
      }
    } else if (nextStatus === "Ready to Delivery") {
      if (curStatus !== "Picking") {
        return c.json({ error: `Order is currently ${curStatus}${curPicker ? ` (${curPicker})` : ""}.` }, 409);
      }
      if (curPicker && curPicker !== actionBy) {
        return c.json({ error: `Order is locked by ${curPicker}.` }, 409);
      }
    } else if (nextStatus === "Ready to Pick") {
      if (curStatus === "Picking" && curPicker && curPicker !== actionBy) {
        return c.json({ error: `Only ${curPicker} can cancel picking.` }, 409);
      }
    }

    const now = Date.now();
    const uploadedUrls: string[] = [];
    for (let i = 0; i < proofPhotosBase64.length; i++) {
      const url = await uploadPickerProofToR2(c.env.R2_BUCKET, docNumber, proofPhotosBase64[i], `pick-${i + 1}`);
      if (url) uploadedUrls.push(url);
    }

    const logAction =
      nextStatus === "Picking"
        ? takeOver && curPicker && curPicker !== actionBy
          ? "Picking Taken Over"
          : "Picking Started"
        : nextStatus === "Ready to Pick"
          ? "Picking Cancelled"
          : "Goods Ready";

    const nextLogs = [
      ...(Array.isArray(nsExisting.logs) ? nsExisting.logs : []),
      {
        action: logAction,
        actionBy,
        remark: `Picker updated status to ${nextStatus}`,
        timestamp: now,
        ...(uploadedUrls[0] ? { photoUrl: uploadedUrls[0] } : {}),
      },
    ];

    const updatedNs = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      method: "PATCH",
      filters: { do_number: docNumber },
      body: {
        status: nextStatus,
        picker_name: nextStatus === "Ready to Pick" ? "" : actionBy,
        ...(nextStatus === "Ready to Delivery" ? { picked_at: now } : {}),
        ...(uploadedUrls[0] ? { picking_proof_url: uploadedUrls[0] } : {}),
        logs: nextLogs,
        updated_at: now,
      },
      single: true,
    });

    return c.json({ order: updatedNs, photo_urls: uploadedUrls });
  }

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  const currentStatus = existing.fulfillment_status || "Ready to Pick";
  const currentPicker = (existing.last_handled_by || "").trim();

  if (nextStatus === "Picking") {
    if (currentStatus === "Picking") {
      if (currentPicker && currentPicker !== actionBy && !takeOver) {
        return c.json({ error: `Already being picked by ${currentPicker}.` }, 409);
      }
    } else if (currentStatus !== "Ready to Pick") {
      return c.json(
        { error: `Order is already ${currentStatus}${currentPicker ? ` (${currentPicker})` : ""}.` },
        409
      );
    }
  } else if (nextStatus === "Ready to Delivery") {
    if (currentStatus !== "Picking") {
      return c.json(
        { error: `Order is currently ${currentStatus}${currentPicker ? ` (${currentPicker})` : ""}.` },
        409
      );
    }
    if (currentPicker && currentPicker !== actionBy) {
      return c.json({ error: `Order is locked by ${currentPicker}.` }, 409);
    }
  } else if (nextStatus === "Ready to Pick") {
    if (currentStatus === "Picking" && currentPicker && currentPicker !== actionBy) {
      return c.json({ error: `Only ${currentPicker} can cancel picking.` }, 409);
    }
  }

  const now = Date.now();
  const uploadedUrls: string[] = [];
  for (let i = 0; i < proofPhotosBase64.length; i++) {
    const url = await uploadPickerProofToR2(c.env.R2_BUCKET, docNumber, proofPhotosBase64[i], `pick-${i + 1}`);
    if (url) uploadedUrls.push(url);
  }

  const nextPod = uploadedUrls.length > 0
    ? {
        ...(existing.pod_details || {}),
        supporting_images: uploadedUrls,
      }
    : existing.pod_details;

  const logAction =
    nextStatus === "Picking"
      ? takeOver && currentPicker && currentPicker !== actionBy
        ? "Picking Taken Over"
        : "Picking Started"
      : nextStatus === "Ready to Pick"
        ? "Picking Cancelled"
        : "Goods Ready";

  const logRemark =
    nextStatus === "Picking" && takeOver && currentPicker && currentPicker !== actionBy
      ? `Taken over from ${currentPicker}`
      : `Picker updated status to ${nextStatus}${uploadedUrls.length > 0 ? ` (${uploadedUrls.length} photo${uploadedUrls.length === 1 ? "" : "s"})` : ""}`;

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: logAction,
      actionBy,
      remark: logRemark,
      timestamp: now,
      ...(uploadedUrls[0] ? { photoUrl: uploadedUrls[0] } : {}),
    },
  ];

  // Use atomic status filter when claiming from Ready to Pick so two simultaneous taps cannot both win
  const patchFilters: Record<string, string> =
    nextStatus === "Picking" && currentStatus === "Ready to Pick"
      ? { doc_number: docNumber, fulfillment_status: "Ready to Pick" }
      : { doc_number: docNumber };

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: patchFilters,
    body: {
      fulfillment_status: nextStatus,
      last_handled_by: nextStatus === "Ready to Pick" ? "" : actionBy,
      ...(nextPod ? { pod_details: nextPod } : {}),
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  if (!updated) {
    return c.json({ error: "Order was just claimed by another picker. Please refresh." }, 409);
  }

  return c.json({ order: updated, photo_urls: uploadedUrls });
});

// POST /api/picker/orders/:docNumber/revert (Revert Goods Ready back to Ready to Pick)
pickerRoutes.post("/orders/:docNumber/revert", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim()
      ? body.action_by.trim()
      : "Picker";

  if (docNumber.startsWith("NSO") || docNumber.startsWith("SOV-DO-")) {
    const nsExisting = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      filters: { do_number: docNumber },
      single: true,
    });
    if (!nsExisting) return c.json({ error: "Order not found." }, 404);
    const now = Date.now();
    const updatedNs = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      method: "PATCH",
      filters: { do_number: docNumber },
      body: {
        status: "Ready to Pick",
        picker_name: "",
        picked_at: null,
        picking_proof_url: "",
        logs: [
          ...(Array.isArray(nsExisting.logs) ? nsExisting.logs : []),
          {
            action: "Picking Reverted",
            actionBy,
            remark: `Reverted from ${nsExisting.status || "Ready to Delivery"} to Ready to Pick`,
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

  const now = Date.now();
  const existingLogs = Array.isArray(existing.logs) ? existing.logs : [];
  const existingProofUrls = [
    ...(Array.isArray(existing.pod_details?.supporting_images)
      ? existing.pod_details!.supporting_images!
      : []),
    ...existingLogs
      .filter(
        (l) =>
          (l.action === "Goods Ready" || l.action === "Picked & Proof Submitted") &&
          typeof l.photoUrl === "string" &&
          l.photoUrl
      )
      .map((l) => l.photoUrl!),
  ];

  // Delete unused picker proof images from R2
  if (c.env.R2_BUCKET && existingProofUrls.length > 0) {
    const uniqueKeys = new Set<string>();
    for (const url of existingProofUrls) {
      const marker = "/api/picker/proof/";
      const idx = url.indexOf(marker);
      if (idx !== -1) {
        const filename = url.slice(idx + marker.length).split("?")[0];
        if (filename) uniqueKeys.add(`picker/proof/${filename}`);
      }
    }
    for (const key of uniqueKeys) {
      try {
        await c.env.R2_BUCKET.delete(key);
      } catch {
        // Ignore individual R2 delete errors
      }
    }
  }

  // Strip old proof photoUrls from prior picking logs so reverted photos are not reused
  const cleanedLogs = existingLogs.map((l) => {
    if (
      (l.action === "Goods Ready" || l.action === "Picked & Proof Submitted") &&
      l.photoUrl
    ) {
      const { photoUrl: _removed, ...rest } = l;
      return rest;
    }
    return l;
  });

  const nextLogs = [
    ...cleanedLogs,
    {
      action: "Picking Reverted",
      actionBy,
      remark: `Reverted from ${existing.fulfillment_status || "Ready to Delivery"} to Ready to Pick`,
      timestamp: now,
    },
  ];

  const nextPod = existing.pod_details
    ? {
        ...existing.pod_details,
        supporting_images: [],
      }
    : undefined;

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      fulfillment_status: "Ready to Pick",
      last_handled_by: actionBy,
      ...(nextPod ? { pod_details: nextPod } : {}),
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ order: updated });
});

// POST /api/picker/orders/:docNumber/handover (Self Pickup / Outsource Delivery -> Delivered)
pickerRoutes.post("/orders/:docNumber/handover", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim()
      ? body.action_by.trim()
      : "Picker";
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

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  const now = Date.now();
  const photoUrl = proofBase64
    ? await uploadPickerProofToR2(c.env.R2_BUCKET, docNumber, proofBase64, "handover-do")
    : "";

  const uploadedSupportUrls: string[] = [];
  for (let i = 0; i < supportPhotosBase64.length; i++) {
    const url = await uploadPickerProofToR2(
      c.env.R2_BUCKET,
      docNumber,
      supportPhotosBase64[i],
      `handover-sup-${i + 1}`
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
    ...(photoUrl ? { signed_paper_img: photoUrl } : {}),
    ...(nextSupport.length > 0 ? { supporting_images: nextSupport } : {}),
    ...(discrepancies.length > 0 ? { discrepancies } : {}),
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
      action: "Handover Completed",
      actionBy,
      remark: `Delivered via ${existing.ref_document?.deliver_method || "Handover"}${discrepancyNote}`,
      timestamp: now,
      ...(photoUrl ? { photoUrl } : {}),
    },
  ];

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

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      fulfillment_status: "Delivered",
      last_handled_by: actionBy,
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
    }).catch((err) => console.error("Warehouse Picker GDN out hook failed:", err));
  }

  return c.json({ order: updated, photo_url: photoUrl });
});

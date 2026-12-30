import { Hono } from "hono";
import type { SupabaseEnv } from "../lib/supabase";
import { invalidateTableCache, supabasePagedQuery, supabaseQuery } from "../lib/supabase";
import type { AppEnv } from "./users";
import type { OrderLineItem } from "./orders-trade";
import {
  propagateLatLngToPendingOrders,
  resolveBuyerAddressLatLng,
  syncLatLngToBuyerRegistry,
} from "./orders-trade";
import { recordStockMovement, resolveLineItemQtyEa, resolveWarehouseForChannel } from "../lib/warehouse-ledger";
import {
  createUnifiedCreditNote,
  formatCnDisplay,
  generateOrbitCnNumber,
} from "../lib/invoice-helpers";

export interface ReturnOrderRecord {
  doc_number: string;
  rtv_number: string;
  channel: string;
  source: string;
  status: "Pending" | "Processing" | "Completed" | string;
  create_date: number;
  pickup_date: number;
  buyer_details: {
    buyer_id?: string;
    buyer_code?: string;
    buyer_name?: string;
    chain_name?: string;
    location_name?: string;
    billing_address?: string;
    delivery_address?: string;
    postal_code?: string;
  };
  return_items: {
    rtv_items: OrderLineItem[];
    grtn_items: OrderLineItem[];
  };
  ref_document: {
    grtn_number?: string;
    grtn_date?: number;
    appointment_at?: number;
    deliver_method?: "Company Delivery" | "Self Pickup" | "Outsource Delivery" | string;
    cn_number?: string;
    cn_date?: number;
    rtv_file_url?: string;
    rtv_snapshot_urls?: string[];
    grtn_file_url?: string;
    cn_file_url?: string;
  };
  final_cn: {
    cn_date?: number;
    tax_type?: "SR9" | "SR9i" | "ZR";
    items?: OrderLineItem[];
    total_taxable?: number;
    total_zero_tax?: number;
    subtotal?: number;
    tax_amount?: number;
    total?: number;
  };
  issue_remark?: string;
  lat_lng?: string;
  fulfillment_status?: "Ready to Collect" | "Out for Collection" | "Collected" | string;
  fulfillment_type?: "Normal" | "Urgent" | "Appointment" | string;
  last_handled_by?: string;
  pod_details?: {
    signed_paper_img?: string;
    supporting_images?: string[];
    picked_up_at?: number;
    remark?: string;
  };
  logs: Array<{
    action: string;
    actionBy: string;
    remark?: string;
    timestamp: number;
    photoUrl?: string;
  }>;
  created_by: string;
  updated_at: number;
}

function getSgReturnPrefix(nowMs = Date.now()): string {
  const sgDate = new Date(nowMs + 8 * 60 * 60 * 1000);
  const year = sgDate.getUTCFullYear();
  const month = String(sgDate.getUTCMonth() + 1).padStart(2, "0");
  const day = String(sgDate.getUTCDate()).padStart(2, "0");
  return `R${year}${month}${day}`;
}

async function generateRunningReturnDocNumber(env: SupabaseEnv): Promise<string> {
  const prefix = getSgReturnPrefix();
  const existing =
    (await supabaseQuery<Array<{ doc_number: string }>>(env, "orders_return", {
      filters: { doc_number: `like.${prefix}*` },
      order: "doc_number.desc",
    })) || [];

  let maxSeq = 0;
  for (const row of existing) {
    if (row.doc_number && row.doc_number.startsWith(prefix)) {
      const suffix = parseInt(row.doc_number.slice(prefix.length), 10);
      if (!Number.isNaN(suffix) && suffix > maxSeq) {
        maxSeq = suffix;
      }
    }
  }

  return `${prefix}${String(maxSeq + 1).padStart(3, "0")}`;
}

async function readJsonBody(c: {
  req: { json: <T>() => Promise<T> };
}): Promise<Record<string, unknown>> {
  try {
    const data = await c.req.json<Record<string, unknown>>();
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

const OCR_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"];
const CARTON_UOM_REGEX =
  /^(CT|CTS|CRT|CTN|CTNS|CARTON|CARTONS|CS|CASE|CASES|BOX|BOXES|CRATE|OUTER|MASTER)$/i;

function normalizeSkuKey(val: unknown): string {
  return String(val || "").trim().toUpperCase();
}

function stripLeadingZerosIfNumeric(val: string): string {
  const s = normalizeSkuKey(val);
  if (/^\d+$/.test(s)) return s.replace(/^0+/, "") || "0";
  return s;
}

function parsePositiveNumber(val: unknown): number {
  if (typeof val === "number") return Number.isFinite(val) && val > 0 ? val : 0;
  if (val === null || val === undefined) return 0;
  const num = parseFloat(String(val).replace(/[^0-9.]/g, ""));
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function cleanAndParseJsonArray(rawText: string): unknown[] {
  const clean = rawText.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const tryParse = (str: string): unknown => {
    try {
      return JSON.parse(str);
    } catch {
      return null;
    }
  };
  let parsed = tryParse(clean);
  if (!parsed) {
    const firstBracket = clean.indexOf("[");
    const lastBracket = clean.lastIndexOf("]");
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      parsed = tryParse(clean.slice(firstBracket, lastBracket + 1));
    }
  }
  if (!parsed) {
    const firstBrace = clean.indexOf("{");
    const lastBrace = clean.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      parsed = tryParse(clean.slice(firstBrace, lastBrace + 1));
    }
  }
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object") {
    const rec = parsed as Record<string, unknown>;
    if (Array.isArray(rec.return_orders)) return rec.return_orders;
    return [rec];
  }
  throw new Error(`Unable to parse valid JSON from OCR response: ${rawText.slice(0, 140)}`);
}

async function resolveGeminiApiKey(env: SupabaseEnv): Promise<string | null> {
  const rows = await supabaseQuery<Array<Record<string, unknown>>>(env, "setting_api", {
    filters: { id: "Gemini_API" },
  });
  const row = Array.isArray(rows) ? rows[0] : undefined;
  const key = row ? String(row.key || row.Key || "").trim() : "";
  return key || null;
}

async function callGeminiRtvOcr(
  apiKey: string,
  prompt: string,
  base64Data: string,
  mimeType: string
): Promise<string> {
  let lastError = "";
  for (const model of OCR_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inlineData: { mimeType: mimeType || "application/pdf", data: base64Data } },
              ],
            },
          ],
          generationConfig: { responseMimeType: "application/json" },
        }),
      });
      if (!res.ok) {
        const errBody = await res.text();
        lastError = `${model} (${res.status}): ${errBody.slice(0, 200)}`;
        continue;
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (text) return text;
      lastError = `${model}: empty response`;
    } catch (err) {
      lastError = `${model}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  throw new Error(lastError || "All Gemini OCR models failed.");
}

export const returnOrdersRoutes = new Hono<AppEnv>();

// GET /api/return-orders
returnOrdersRoutes.get("/", async (c) => {
  const status = c.req.query("status");
  const fulfillmentTab = c.req.query("fulfillment_tab");
  const search = (c.req.query("search") || "").trim();
  const markSearchMatch = search.match(/^([a-zA-Z]+)\.$/);
  const targetMark = markSearchMatch ? markSearchMatch[1].toUpperCase() : "";
  const page = Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(c.req.query("limit") || "10", 10) || 10));
  const offset = (page - 1) * limit;

  const filters: Record<string, string> = {};
  if (status && status !== "All") filters.status = status;

  const rawParams: string[] = [];
  if (fulfillmentTab === "Pending" || fulfillmentTab === "Collected") {
    if (fulfillmentTab === "Collected") {
      filters.fulfillment_status = "Collected";
    } else {
      rawParams.push("fulfillment_status=neq.Collected");
    }
  }
  if (search && !(targetMark && fulfillmentTab === "Pending")) {
    const safe = search.replace(/[,()*]/g, " ").trim();
    if (safe) {
      const pattern = `*${safe}*`;
      const orExpr = [
        `rtv_number.ilike.${pattern}`,
        `doc_number.ilike.${pattern}`,
        `buyer_details->>buyer_name.ilike.${pattern}`,
        `buyer_details->>location_name.ilike.${pattern}`,
        `ref_document->>grtn_number.ilike.${pattern}`,
        `ref_document->>cn_number.ilike.${pattern}`,
      ].join(",");
      rawParams.push(`or=(${encodeURIComponent(orExpr)})`);
    }
  }

  const orderBy =
    fulfillmentTab === "Pending"
      ? "create_date.asc"
      : fulfillmentTab === "Collected"
      ? "updated_at.desc"
      : "create_date.desc";

  if (targetMark && fulfillmentTab === "Pending") {
    const RETURN_ALPHA = "ABCDEFGHIJKLMNOPQSTUVWXYZ";
    const indexToReturnMark = (idx: number) => {
      const safe = Math.max(0, idx);
      const repeat = Math.floor(safe / RETURN_ALPHA.length) + 1;
      return RETURN_ALPHA[safe % RETURN_ALPHA.length].repeat(repeat);
    };
    const { data: allPending } = await supabasePagedQuery<ReturnOrderRecord>(
      c.env,
      "orders_return",
      {
        filters: Object.keys(filters).length > 0 ? filters : undefined,
        rawParams: rawParams.length > 0 ? rawParams : undefined,
        order: orderBy,
        limit: 500,
        offset: 0,
      }
    );
    const matched = (allPending || [])
      .map((ro, idx) => {
        const existingMark = String((ro as { mark_group?: string }).mark_group || "")
          .trim()
          .toUpperCase();
        const resolvedMark = existingMark || indexToReturnMark(idx);
        return { ...ro, mark_group: resolvedMark };
      })
      .filter((ro) => String((ro as { mark_group?: string }).mark_group || "").toUpperCase() === targetMark);
    const sliced = matched.slice(offset, offset + limit);
    return c.json({
      return_orders: sliced,
      total: matched.length,
      page,
      limit,
      total_pages: Math.max(1, Math.ceil(matched.length / limit)),
    });
  }

  const { data, total } = await supabasePagedQuery<ReturnOrderRecord>(
    c.env,
    "orders_return",
    {
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      rawParams: rawParams.length > 0 ? rawParams : undefined,
      order: orderBy,
      limit,
      offset,
    }
  );

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return c.json({
    return_orders: data,
    total,
    page,
    limit,
    total_pages: totalPages,
  });
});

// POST /api/return-orders/parse-rtv
returnOrdersRoutes.post("/parse-rtv", async (c) => {
  const body = await readJsonBody(c);
  const pdf = typeof body.pdf === "string" ? body.pdf : "";
  const mimeType =
    typeof body.mime_type === "string" && body.mime_type ? body.mime_type : "application/pdf";
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const buyerName = typeof body.buyer_name === "string" ? body.buyer_name.trim() : "";

  if (!pdf) {
    return c.json({ error: "Missing PDF file data." }, 400);
  }
  if (!buyerId) {
    return c.json({ error: "Buyer is required before reading RTV." }, 400);
  }

  const apiKey = await resolveGeminiApiKey(c.env);
  if (!apiKey) {
    return c.json({ error: "Gemini API key not configured in System Settings." }, 500);
  }

  const cleanBase64 = pdf.includes(",") ? pdf.split(",").pop() || "" : pdf;
  const buyerContext = buyerName ? `The Return Order (RTV) belongs to buyer: "${buyerName}".` : "";

  const prompt = `You are a high-precision Return To Vendor (RTV) / Return Order OCR extraction assistant.
${buyerContext}
Analyze the attached document, which may contain ONE or MULTIPLE separate Return Orders / RTV slips.

Rules:
1. Identify EVERY distinct RTV / Return Order by its Return Number (e.g., RTV No., Return No., Return Order #, Credit Request #).
2. If a single RTV spans multiple pages, merge all line items under that single object.
3. For each RTV, extract:
   - "rtv_number": string (exact RTV / Return number)
   - "page_numbers": number[] (1-indexed page numbers)
   - "rtv_buyer_name": string (the Buyer / Customer / Company name printed on the document; return "" if not shown)
   - "pickup_from": string (the Store / Outlet / Branch / Warehouse name; return "" if not shown)
   - "pickup_address": string (the full street address & unit; return "" if not shown)
   - "postal_code": string (postal code if printed; return "" if not shown)
   - "pickup_date": string (return/pickup date in YYYY-MM-DD format if printed; return "" if not shown)
   - "items": array of product line items. For each line item extract:
     - "buyer_sku": string (buyer's Stock Code / Article Code / Item Code; "" if none)
     - "ean13": string (Barcode / EAN-13 / GTIN; "" if none)
     - "description": string (short item description)
     - "qty": number (return quantity as a pure number)
     - "uom": string (unit of measure, e.g. "CTN", "PCS", "EA"; "" if not shown)
     - "packing": number (units per carton if shown; 1 if single unit or not shown)
     - "total_amount": number (line total amount if printed; 0 if not shown)
     - "remark": string (return reason if printed, e.g. Expired, Damaged; "" if not shown)
4. DO NOT extract grand total, subtotal, or GST summary lines as items.
5. Return ONLY a valid JSON array.`;

  const rawText = await callGeminiRtvOcr(apiKey, prompt, cleanBase64, mimeType);
  const rawRtvs = cleanAndParseJsonArray(rawText);

  const [allSheets, allProducts, buyerAddresses, buyerChains, existingReturns] = await Promise.all([
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "buyer_price_sheets"),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "catalog_products", { limit: 2000 }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "buyer_addresses", {
      filters: { buyer_id: buyerId },
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "buyer_chains", {
      filters: { buyer_id: buyerId },
    }),
    supabaseQuery<Array<{ rtv_number?: string }>>(c.env, "orders_return", {
      select: "rtv_number",
    }),
  ]);
  const existingRtvSet = new Set(
    (existingReturns || [])
      .map((r) => String(r.rtv_number || "").trim().toUpperCase())
      .filter(Boolean)
  );

  const chainNameById = new Map<string, string>();
  for (const ch of buyerChains || []) {
    const cid = String(ch.id || "").trim();
    const cname = String(ch.chain_name || "").trim();
    if (cid) chainNameById.set(cid, cname);
  }

  const normalizePostal = (v: unknown) => String(v || "").replace(/\D/g, "");
  const normalizeText = (v: unknown) =>
    String(v || "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");

  const findMatchedAddress = (
    postalCode: string,
    pickupFrom: string,
    pickupAddress: string
  ): Record<string, unknown> | null => {
    const addrs = buyerAddresses || [];
    const targetPostal = normalizePostal(postalCode);
    if (targetPostal.length >= 5) {
      const byPostal = addrs.find((a) => normalizePostal(a.postal_code) === targetPostal);
      if (byPostal) return byPostal;
    }
    const targetFrom = normalizeText(pickupFrom);
    if (targetFrom) {
      const byName = addrs.find((a) => {
        const loc = normalizeText(a.location_name);
        return loc && (loc.includes(targetFrom) || targetFrom.includes(loc));
      });
      if (byName) return byName;
    }
    const targetAddr = normalizeText(pickupAddress);
    if (targetAddr.length >= 8) {
      const byAddr = addrs.find((a) => {
        const addr = normalizeText(a.address);
        return addr && (addr.includes(targetAddr.slice(0, 12)) || targetAddr.includes(addr.slice(0, 12)));
      });
      if (byAddr) return byAddr;
    }
    return null;
  };

  const buyerSheets = (allSheets || []).filter((s) => {
    const single = String(s.buyer_id || "").trim();
    const multi = Array.isArray(s.buyer_ids) ? s.buyer_ids.map((x) => String(x || "").trim()) : [];
    return single === buyerId || multi.includes(buyerId);
  });
  const buyerSheetIds = buyerSheets
    .map((s) => String(s.id || "").trim())
    .filter(Boolean);

  const sheetChainIdsBySheetId = new Map<string, string[]>();
  for (const s of buyerSheets) {
    const sid = String(s.id || "").trim();
    if (!sid) continue;
    const multi = Array.isArray(s.chain_ids)
      ? s.chain_ids.map((x) => String(x || "").trim()).filter(Boolean)
      : [];
    const single = String(s.chain_id || "").trim();
    sheetChainIdsBySheetId.set(sid, multi.length > 0 ? multi : single ? [single] : []);
  }

  const sheetItemsArrays = await Promise.all(
    buyerSheetIds.map((sid) =>
      supabaseQuery<Array<Record<string, unknown>>>(c.env, "buyer_price_sheet_items", {
        filters: { sheet_id: sid },
      })
    )
  );
  const buyerListingItems = sheetItemsArrays
    .flat()
    .filter((x): x is Record<string, unknown> => Boolean(x));

  const chainMapsCache = new Map<
    string,
    {
      byBuyerSku: Map<string, Record<string, unknown>>;
      byBuyerSkuStripped: Map<string, Record<string, unknown>>;
      byListingEan: Map<string, Record<string, unknown>>;
    }
  >();
  const getListingMapsForChain = (chainId: string) => {
    const cacheKey = chainId || "__ALL__";
    const cached = chainMapsCache.get(cacheKey);
    if (cached) return cached;

    const allowedSheetIds = new Set<string>();
    for (const sid of buyerSheetIds) {
      if (!chainId) {
        allowedSheetIds.add(sid);
      } else {
        const cids = sheetChainIdsBySheetId.get(sid) || [];
        if (cids.length === 0 || cids.includes(chainId)) {
          allowedSheetIds.add(sid);
        }
      }
    }

    const byBuyerSku = new Map<string, Record<string, unknown>>();
    const byBuyerSkuStripped = new Map<string, Record<string, unknown>>();
    const byListingEan = new Map<string, Record<string, unknown>>();
    for (const li of buyerListingItems) {
      const sid = String(li.sheet_id || "").trim();
      if (!allowedSheetIds.has(sid)) continue;
      const bSku = normalizeSkuKey(li.buyer_sku);
      if (bSku) {
        if (!byBuyerSku.has(bSku)) byBuyerSku.set(bSku, li);
        const stripped = stripLeadingZerosIfNumeric(bSku);
        if (stripped && !byBuyerSkuStripped.has(stripped)) byBuyerSkuStripped.set(stripped, li);
      }
      const ean = normalizeSkuKey(li.ean13 || li.barcode);
      if (ean && !byListingEan.has(ean)) byListingEan.set(ean, li);
    }
    const built = { byBuyerSku, byBuyerSkuStripped, byListingEan };
    chainMapsCache.set(cacheKey, built);
    return built;
  };

  const productBySku = new Map<string, Record<string, unknown>>();
  const productByEan = new Map<string, Record<string, unknown>>();
  for (const p of allProducts || []) {
    const sku = normalizeSkuKey(p.sku);
    if (sku) productBySku.set(sku, p);
    const ean = normalizeSkuKey(p.ean13 || p.barcode);
    if (ean && !productByEan.has(ean)) productByEan.set(ean, p);
  }

  const parsedRtvs = rawRtvs.map((entry, idx) => {
    const rec = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const rtvNumber = String(
      rec.rtv_number || rec.return_number || `RTV-${idx + 1}`
    ).trim();
    const rawItems = Array.isArray(rec.items) ? rec.items : [];

    const pickupFrom = String(rec.pickup_from || "").trim();
    const pickupAddress = String(rec.pickup_address || "").trim();
    const postalCode = String(rec.postal_code || "").trim();
    const matchedAddr = findMatchedAddress(postalCode, pickupFrom, pickupAddress);
    const matchedChainId = matchedAddr?.chain_id ? String(matchedAddr.chain_id).trim() : "";
    const matchedChainName = matchedChainId
      ? chainNameById.get(matchedChainId) || ""
      : "";
    const { byBuyerSku, byBuyerSkuStripped, byListingEan } = getListingMapsForChain(matchedChainId);

    const items = rawItems.map((it) => {
      const row = (it && typeof it === "object" ? it : {}) as Record<string, unknown>;
      const rawBuyerSku = String(row.buyer_sku || "").trim();
      const rawEan = String(row.ean13 || "").trim();
      const rawDesc = String(row.description || "").trim();
      const rawUom = String(row.uom || "").trim().toUpperCase();
      const qty = parsePositiveNumber(row.qty) || 1;
      const totalAmount = parsePositiveNumber(row.total_amount);

      const keySku = normalizeSkuKey(rawBuyerSku);
      const keySkuStripped = stripLeadingZerosIfNumeric(rawBuyerSku);
      const keyEan = normalizeSkuKey(rawEan);

      const matchedListing =
        (keySku && byBuyerSku.get(keySku)) ||
        (keySkuStripped && byBuyerSkuStripped.get(keySkuStripped)) ||
        (keyEan && byListingEan.get(keyEan)) ||
        null;

      const matchedProduct =
        (matchedListing && productBySku.get(normalizeSkuKey(matchedListing.product_sku || matchedListing.sku))) ||
        (keyEan && productByEan.get(keyEan)) ||
        (keySku && productBySku.get(keySku)) ||
        null;

      const internalSku = String(
        matchedProduct?.sku || matchedListing?.product_sku || matchedListing?.sku || rawBuyerSku
      ).trim();
      const productName = String(
        matchedProduct?.product_name || matchedListing?.product_name || rawDesc || internalSku
      ).trim();
      const listingPrice = parsePositiveNumber(matchedListing?.unit_price || matchedProduct?.unit_price);
      const unitPrice =
        totalAmount > 0 && qty > 0 ? Number((totalAmount / qty).toFixed(4)) : listingPrice;

      const uom = rawUom || (CARTON_UOM_REGEX.test(String(matchedListing?.uom || "")) ? "CTN" : "PCS");

      return {
        sku: internalSku,
        buyer_sku: rawBuyerSku,
        product_name: productName,
        uom,
        unit_price: unitPrice,
        qty,
        remark: String(row.remark || "").trim(),
        matched: Boolean(matchedListing || matchedProduct),
      };
    });

    return {
      rtv_number: rtvNumber,
      already_exists: existingRtvSet.has(rtvNumber.toUpperCase()),
      page_numbers: Array.isArray(rec.page_numbers) ? rec.page_numbers : [],
      rtv_buyer_name: String(rec.rtv_buyer_name || "").trim(),
      pickup_date: String(rec.pickup_date || "").trim(),
      matched_address_id: matchedAddr ? String(matchedAddr.id || "") : "",
      matched_chain_id: matchedChainId || null,
      chain_name: matchedChainName,
      location_name: matchedAddr ? String(matchedAddr.location_name || pickupFrom) : pickupFrom,
      delivery_address: matchedAddr ? String(matchedAddr.address || pickupAddress) : pickupAddress,
      postal_code: matchedAddr ? String(matchedAddr.postal_code || postalCode) : postalCode,
      items,
    };
  });

  return c.json({ return_orders: parsedRtvs });
});

// POST /api/return-orders/stage-rtv-snapshots (Pre-stage RTV page images before Register RTV)
returnOrdersRoutes.post("/stage-rtv-snapshots", async (c) => {
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "Storage bucket is not configured." }, 500);
  }
  const body = await readJsonBody(c);
  const pages = Array.isArray(body.pages)
    ? body.pages.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    : [];
  if (pages.length === 0) {
    return c.json({ error: "At least one page image is required." }, 400);
  }

  const token = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const versionTs = Date.now();
  const urls: string[] = [];
  const keys: string[] = [];

  for (let i = 0; i < pages.length; i++) {
    const dataUrl = pages[i].trim();
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) continue;
    const mime = match[1];
    const ext = mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : "png";
    const binStr = atob(match[2]);
    const bytes = new Uint8Array(binStr.length);
    for (let j = 0; j < binStr.length; j++) bytes[j] = binStr.charCodeAt(j);

    const filename = `staging_${token}_p${i + 1}.${ext}`;
    const key = `orders/rtv-img/${filename}`;
    await c.env.R2_BUCKET.put(key, bytes, {
      httpMetadata: { contentType: mime },
    });
    keys.push(key);
    urls.push(
      `https://orbit.hsgglobalpteltd.workers.dev/api/return-orders/rtv-image/${filename}?v=${versionTs}`
    );
  }

  if (urls.length === 0) {
    return c.json({ error: "No valid image pages provided." }, 400);
  }

  return c.json({ urls, keys });
});

// DELETE /api/return-orders/stage-rtv-snapshots (Clean up unused staged RTV snapshots)
returnOrdersRoutes.delete("/stage-rtv-snapshots", async (c) => {
  if (!c.env.R2_BUCKET) return c.json({ ok: true, deleted: 0 });
  const body = await readJsonBody(c);
  const keys = Array.isArray(body.keys)
    ? body.keys.filter(
        (k): k is string =>
          typeof k === "string" && k.startsWith("orders/rtv-img/staging_")
      )
    : [];
  if (keys.length > 0) {
    await Promise.all(keys.map((k) => c.env.R2_BUCKET!.delete(k)));
  }
  return c.json({ ok: true, deleted: keys.length });
});

// POST /api/return-orders/:docNumber/rtv-snapshots (Attach Original RTV page snapshots)
returnOrdersRoutes.post("/:docNumber/rtv-snapshots", async (c) => {
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "Storage bucket is not configured." }, 500);
  }
  const docNumber = c.req.param("docNumber");
  const existing = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Return order not found." }, 404);
  }
  const body = await readJsonBody(c);
  const pages = Array.isArray(body.pages)
    ? body.pages.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    : [];
  if (pages.length === 0) {
    return c.json({ error: "At least one page image is required." }, 400);
  }

  const safeDoc = docNumber.replace(/[^a-zA-Z0-9_-]/g, "_");
  const versionTs = Date.now();
  const urls: string[] = [];

  for (let i = 0; i < pages.length; i++) {
    const dataUrl = pages[i].trim();
    const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) continue;
    const mime = match[1];
    const ext = mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : "png";
    const binStr = atob(match[2]);
    const bytes = new Uint8Array(binStr.length);
    for (let j = 0; j < binStr.length; j++) bytes[j] = binStr.charCodeAt(j);

    const filename = `${safeDoc}_p${i + 1}.${ext}`;
    await c.env.R2_BUCKET.put(`orders/rtv-img/${filename}`, bytes, {
      httpMetadata: { contentType: mime },
    });
    urls.push(
      `https://orbit.hsgglobalpteltd.workers.dev/api/return-orders/rtv-image/${filename}?v=${versionTs}`
    );
  }

  if (urls.length === 0) {
    return c.json({ error: "No valid image pages provided." }, 400);
  }

  const nextRef = { ...(existing.ref_document || {}), rtv_snapshot_urls: urls };
  const updated = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: { ref_document: nextRef, updated_at: versionTs },
    single: true,
  });

  await invalidateTableCache(c.env, "orders_return");
  return c.json({ rtv_snapshot_urls: urls, return_order: updated });
});

// GET /api/return-orders/rtv-image/:filename (Serve Original RTV snapshot from R2)
returnOrdersRoutes.get("/rtv-image/:filename", async (c) => {
  if (!c.env.R2_BUCKET) return c.notFound();
  const filename = c.req.param("filename").replace(/[^a-zA-Z0-9._-]/g, "");
  const obj = await c.env.R2_BUCKET.get(`orders/rtv-img/${filename}`);
  if (!obj) return c.notFound();
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=31536000");
  headers.set("Access-Control-Allow-Origin", "*");
  return new Response(obj.body, { headers });
});

// POST /api/return-orders/bulk (Bulk Register Uploaded RTVs -> status Pending, Direct to Fulfillment)
returnOrdersRoutes.post("/bulk", async (c) => {
  const body = await readJsonBody(c);
  const rawOrders = Array.isArray(body.orders)
    ? (body.orders as Array<Record<string, unknown>>)
    : [];
  const createdBy =
    typeof body.created_by === "string" && body.created_by ? body.created_by : "Operator";

  if (rawOrders.length === 0) {
    return c.json({ error: "At least one Return Order is required." }, 400);
  }

  const now = Date.now();
  const prefix = getSgReturnPrefix(now);
  const [existingByDoc, existingByRtv] = await Promise.all([
    supabaseQuery<Array<{ doc_number: string }>>(c.env, "orders_return", {
      filters: { doc_number: `like.${prefix}*` },
      order: "doc_number.desc",
    }),
    supabaseQuery<Array<{ rtv_number?: string }>>(c.env, "orders_return", {
      select: "rtv_number",
    }),
  ]);

  let maxSeq = 0;
  for (const row of existingByDoc || []) {
    if (row.doc_number && row.doc_number.startsWith(prefix)) {
      const suffix = parseInt(row.doc_number.slice(prefix.length), 10);
      if (!Number.isNaN(suffix) && suffix > maxSeq) maxSeq = suffix;
    }
  }
  const existingRtvSet = new Set(
    (existingByRtv || [])
      .map((r) => String(r.rtv_number || "").trim().toUpperCase())
      .filter(Boolean)
  );

  const created: ReturnOrderRecord[] = [];
  const skipped: string[] = [];

  for (const item of rawOrders) {
    const rawRtv = typeof item.rtv_number === "string" ? item.rtv_number.trim() : "";
    if (rawRtv && existingRtvSet.has(rawRtv.toUpperCase())) {
      skipped.push(rawRtv);
      continue;
    }

    maxSeq += 1;
    const docNumber = `${prefix}${String(maxSeq).padStart(3, "0")}`;
    const rtvNumber = rawRtv || docNumber;
    existingRtvSet.add(rtvNumber.toUpperCase());

    const buyerDetails =
      item.buyer_details && typeof item.buyer_details === "object"
        ? (item.buyer_details as ReturnOrderRecord["buyer_details"])
        : {};
    const rtvItems = Array.isArray(item.rtv_items) ? (item.rtv_items as OrderLineItem[]) : [];
    const rtvSnapshotUrls = Array.isArray(item.rtv_snapshot_urls)
      ? item.rtv_snapshot_urls.filter(
          (u): u is string => typeof u === "string" && u.trim().length > 0
        )
      : [];
    const refDoc =
      item.ref_document && typeof item.ref_document === "object"
        ? { ...(item.ref_document as ReturnOrderRecord["ref_document"]) }
        : {};
    if (rtvSnapshotUrls.length > 0) {
      refDoc.rtv_snapshot_urls = rtvSnapshotUrls;
    }

    const resolvedLatLng =
      typeof item.lat_lng === "string" && item.lat_lng.trim()
        ? item.lat_lng.trim()
        : await resolveBuyerAddressLatLng(c.env, buyerDetails);

    const record: ReturnOrderRecord = {
      doc_number: docNumber,
      rtv_number: rtvNumber,
      channel: typeof item.channel === "string" && item.channel ? item.channel : "B2B",
      source: typeof item.source === "string" && item.source ? item.source : "upload_rtv",
      status: "Pending",
      create_date: typeof item.create_date === "number" ? item.create_date : now,
      pickup_date: typeof item.pickup_date === "number" ? item.pickup_date : now,
      buyer_details: buyerDetails,
      return_items: {
        rtv_items: rtvItems,
        grtn_items: [],
      },
      ref_document: refDoc,
      final_cn: {},
      issue_remark: "",
      lat_lng: resolvedLatLng,
      fulfillment_status: "Ready to Collect",
      fulfillment_type: "Normal",
      logs: [
        {
          action: "RTV Uploaded",
          actionBy: createdBy,
          remark: `Bulk registered RTV ${rtvNumber} (${docNumber})`,
          timestamp: now,
        },
      ],
      created_by: createdBy,
      updated_at: now,
    };

    const inserted = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
      method: "POST",
      body: record,
      single: true,
    });
    created.push(inserted || record);
  }

  await invalidateTableCache(c.env, "orders_return");
  return c.json({ return_orders: created, skipped }, 201);
});

// POST /api/return-orders (Register Uploaded RTV -> status Pending)
returnOrdersRoutes.post("/", async (c) => {
  const body = await readJsonBody(c);
  const now = Date.now();
  const channel = typeof body.channel === "string" && body.channel ? body.channel : "B2B";
  const source = typeof body.source === "string" && body.source ? body.source : "upload_rtv";
  const createdBy =
    typeof body.created_by === "string" && body.created_by ? body.created_by : "Operator";

  const docNumber = await generateRunningReturnDocNumber(c.env);
  const rawRtv = typeof body.rtv_number === "string" ? body.rtv_number.trim() : "";
  const rtvNumber = rawRtv || docNumber;

  const existingRtv = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    filters: { rtv_number: rtvNumber },
    single: true,
  });
  if (existingRtv) {
    return c.json({ error: `Return Order "${rtvNumber}" already exists.` }, 409);
  }

  const createDate = typeof body.create_date === "number" ? body.create_date : now;
  const pickupDate = typeof body.pickup_date === "number" ? body.pickup_date : now;
  const buyerDetails =
    body.buyer_details && typeof body.buyer_details === "object"
      ? (body.buyer_details as ReturnOrderRecord["buyer_details"])
      : {};
  const rtvItems = Array.isArray(body.rtv_items) ? (body.rtv_items as OrderLineItem[]) : [];
  const refDocument =
    body.ref_document && typeof body.ref_document === "object"
      ? (body.ref_document as ReturnOrderRecord["ref_document"])
      : {};

  const resolvedLatLng =
    typeof body.lat_lng === "string" && body.lat_lng.trim()
      ? body.lat_lng.trim()
      : await resolveBuyerAddressLatLng(c.env, buyerDetails);

  const record: ReturnOrderRecord = {
    doc_number: docNumber,
    rtv_number: rtvNumber,
    channel,
    source,
    status: "Pending",
    create_date: createDate,
    pickup_date: pickupDate,
    buyer_details: buyerDetails,
    return_items: {
      rtv_items: rtvItems,
      grtn_items: [],
    },
    ref_document: refDocument,
    final_cn: {},
    issue_remark: "",
    lat_lng: resolvedLatLng,
    fulfillment_status: "Ready to Collect",
    fulfillment_type: "Normal",
    logs: [
      {
        action: "RTV Uploaded",
        actionBy: createdBy,
        remark: `Registered RTV ${rtvNumber} (${docNumber})`,
        timestamp: now,
      },
    ],
    created_by: createdBy,
    updated_at: now,
  };

  const inserted = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    method: "POST",
    body: record,
    single: true,
  });

  return c.json({ return_order: inserted || record }, 201);
});

// PATCH /api/return-orders/:docNumber/grtn (Record GRTN -> status Processing)
returnOrdersRoutes.patch("/:docNumber/grtn", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const grtnNumber = typeof body.grtn_number === "string" ? body.grtn_number.trim() : "";
  const grtnDate = typeof body.grtn_date === "number" ? body.grtn_date : Date.now();
  const grtnItems = Array.isArray(body.grtn_items) ? (body.grtn_items as OrderLineItem[]) : [];
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  if (!grtnNumber) {
    return c.json({ error: "GRTN Number is required." }, 400);
  }

  const existing = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Return Order not found." }, 404);
  }

  const now = Date.now();
  const nextStatus = existing.status === "Completed" ? "Completed" : "Processing";
  const updatedRef = {
    ...(existing.ref_document || {}),
    grtn_number: grtnNumber,
    grtn_date: grtnDate,
  };
  const updatedItems = {
    rtv_items: existing.return_items?.rtv_items || [],
    grtn_items: grtnItems,
  };
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "GRTN Recorded",
      actionBy,
      remark: `GRTN Number: ${grtnNumber} (${grtnItems.length} item(s))`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      status: nextStatus,
      return_items: updatedItems,
      ref_document: updatedRef,
      last_handled_by: actionBy,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  if (!existing.ref_document?.grtn_number && grtnItems.length > 0) {
    const grtnWh = await resolveWarehouseForChannel(c.env, "B2B");
    for (const it of grtnItems) {
      if (!it.sku) continue;
      const qtyEa = resolveLineItemQtyEa(it);
      if (qtyEa > 0) {
        await recordStockMovement(c.env, {
          warehouse_id: grtnWh.warehouse_id,
          warehouse_name: grtnWh.warehouse_name,
          sku: it.sku,
          product_name: it.product_name,
          bucket: "QUARANTINE",
          direction: "IN",
          doc_type: "GRTN",
          doc_id: docNumber,
          doc_no: grtnNumber,
          qty_ea: qtyEa,
          transacted_at: now,
          created_by: actionBy,
          remark: `GRTN ${grtnNumber} into Quarantine`,
        }).catch((err) => console.error("Warehouse GRTN quarantine hook failed:", err));
      }
    }
  }

  return c.json({ return_order: updated });
});

// PATCH /api/return-orders/:docNumber/cn (Generate CN using Million CN Number + GRTN items -> status Completed)
returnOrdersRoutes.patch("/:docNumber/cn", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const cnNumber = typeof body.cn_number === "string" ? body.cn_number.trim() : "";
  const taxTypeRaw = typeof body.tax_type === "string" ? body.tax_type.trim() : "SR9";
  const defaultTaxType: "SR9" | "SR9i" | "ZR" =
    taxTypeRaw === "SR9i" || taxTypeRaw === "ZR" ? taxTypeRaw : "SR9";
  const cnDate = typeof body.cn_date === "number" ? body.cn_date : Date.now();
  const billingAddress =
    typeof body.billing_address === "string" ? body.billing_address.trim() : "";
  const rawItems = Array.isArray(body.items) ? (body.items as OrderLineItem[]) : [];
  const cnItems: OrderLineItem[] = rawItems.map((it) => ({
    ...it,
    tax_type:
      it.tax_type === "SR9i" || it.tax_type === "ZR" || it.tax_type === "SR9"
        ? it.tax_type
        : defaultTaxType,
  }));
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const existing = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Return Order not found." }, 404);
  }
  if (!existing.ref_document?.grtn_number) {
    return c.json({ error: "GRTN must be recorded before generating a Credit Note." }, 400);
  }

  let rawTaxable = 0;
  let rawZeroTax = 0;
  let rawTaxAmount = 0;
  for (const it of cnItems) {
    const lineAmount = (Number(it.qty) || 0) * (Number(it.unit_price) || 0);
    const itemTax = it.tax_type || defaultTaxType;
    if (itemTax === "ZR") {
      rawZeroTax += lineAmount;
    } else if (itemTax === "SR9i") {
      const taxable = lineAmount / 1.09;
      rawTaxable += taxable;
      rawTaxAmount += lineAmount - taxable;
    } else {
      rawTaxable += lineAmount;
      rawTaxAmount += lineAmount * 0.09;
    }
  }
  const totalTaxable = Number(rawTaxable.toFixed(2));
  const totalZeroTax = Number(rawZeroTax.toFixed(2));
  const subtotal = Number((totalTaxable + totalZeroTax).toFixed(2));
  const taxAmount = Number(rawTaxAmount.toFixed(2));
  const total = Number((subtotal + taxAmount).toFixed(2));

  const now = Date.now();
  const orbitCnNumber = generateOrbitCnNumber();
  const cnDisplay = formatCnDisplay(orbitCnNumber, cnNumber);
  const updatedRef = {
    ...(existing.ref_document || {}),
    cn_number: orbitCnNumber,
    million_cn_number: cnNumber,
    cn_display: cnDisplay,
    cn_date: cnDate,
  };

  await createUnifiedCreditNote(c.env, {
    cn_number: orbitCnNumber,
    million_cn_number: cnNumber,
    buyer_details: (existing.buyer_details || {}) as Record<string, unknown>,
    order_channel: existing.channel || "B2B",
    cn_date: cnDate,
    billing_address: billingAddress || existing.buyer_details?.billing_address || "",
    items: cnItems as unknown as Array<Record<string, unknown>>,
    created_by: actionBy,
    links: [
      {
        return_order_id: existing.doc_number,
        ref_number: existing.rtv_number || existing.doc_number,
        allocated_amount: total,
      },
    ],
  }).catch((err) => console.error("createUnifiedCreditNote (Return) failed:", err));
  const finalCn = {
    cn_date: cnDate,
    tax_type: defaultTaxType,
    items: cnItems,
    total_taxable: totalTaxable,
    total_zero_tax: totalZeroTax,
    subtotal,
    tax_amount: taxAmount,
    total,
  };
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Credit Note Generated",
      actionBy,
      remark: `CN Number: ${cnNumber} (Total -$${total.toFixed(2)})`,
      timestamp: now,
    },
  ];
  const updatedBuyerDetails = billingAddress
    ? { ...(existing.buyer_details || {}), billing_address: billingAddress }
    : existing.buyer_details;

  const updated = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      status: "Completed",
      buyer_details: updatedBuyerDetails,
      ref_document: updatedRef,
      final_cn: finalCn,
      last_handled_by: actionBy,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ return_order: updated });
});

// PATCH /api/return-orders/:docNumber/fulfillment (Update Collect status, type, appointment, deliver_method, handler)
returnOrdersRoutes.patch("/:docNumber/fulfillment", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const existing = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Return Order not found." }, 404);
  }

  const now = Date.now();
  const nextFulfillmentStatus =
    typeof body.fulfillment_status === "string" && body.fulfillment_status.trim()
      ? body.fulfillment_status.trim()
      : existing.fulfillment_status || "Ready to Collect";
  const nextFulfillmentType =
    typeof body.fulfillment_type === "string" && body.fulfillment_type.trim()
      ? body.fulfillment_type.trim()
      : existing.fulfillment_type || "Normal";
  const nextHandler =
    typeof body.last_handled_by === "string" && body.last_handled_by.trim()
      ? body.last_handled_by.trim()
      : existing.last_handled_by || actionBy;

  const updatedRef = { ...(existing.ref_document || {}) };
  if (typeof body.appointment_at === "number") {
    updatedRef.appointment_at = body.appointment_at;
  }
  if (typeof body.deliver_method === "string" && body.deliver_method.trim()) {
    updatedRef.deliver_method = body.deliver_method.trim();
  }

  let updatedBuyerDetails = existing.buyer_details || {};
  let hasBuyerDetailsUpdate = false;
  if (body.buyer_details && typeof body.buyer_details === "object") {
    const bd = body.buyer_details as Record<string, unknown>;
    updatedBuyerDetails = {
      ...updatedBuyerDetails,
      ...(typeof bd.chain_name === "string" ? { chain_name: bd.chain_name.trim() } : {}),
      ...(typeof bd.location_name === "string" ? { location_name: bd.location_name.trim() } : {}),
      ...(typeof bd.delivery_address === "string"
        ? { delivery_address: bd.delivery_address.trim() }
        : {}),
      ...(typeof bd.postal_code === "string" ? { postal_code: bd.postal_code.trim() } : {}),
    };
    hasBuyerDetailsUpdate = true;
  }

  const hasLatLngUpdate = Object.prototype.hasOwnProperty.call(body, "lat_lng");
  const nextLatLng = hasLatLngUpdate
    ? typeof body.lat_lng === "string"
      ? body.lat_lng.trim()
      : ""
    : existing.lat_lng || "";
  const syncToBuyerRegistry = body.sync_to_buyer_registry === true;

  if (hasLatLngUpdate && nextLatLng) {
    if (syncToBuyerRegistry) {
      await syncLatLngToBuyerRegistry(c.env, updatedBuyerDetails, nextLatLng);
    }
    await propagateLatLngToPendingOrders(c.env, updatedBuyerDetails, nextLatLng, docNumber);
  }

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: hasBuyerDetailsUpdate
        ? "Collection Address Updated"
        : hasLatLngUpdate
          ? "Map Pin Updated"
          : "Collect Fulfillment Updated",
      actionBy,
      remark: hasBuyerDetailsUpdate
        ? `${updatedBuyerDetails.chain_name || ""} - ${updatedBuyerDetails.location_name || ""}`.trim()
        : hasLatLngUpdate
          ? nextLatLng || "Cleared coordinate"
          : `Stage: ${nextFulfillmentStatus} (${nextFulfillmentType})`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      fulfillment_status: nextFulfillmentStatus,
      fulfillment_type: nextFulfillmentType,
      last_handled_by: nextHandler,
      buyer_details: updatedBuyerDetails,
      lat_lng: nextLatLng,
      ref_document: updatedRef,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  const mfPatch: Record<string, unknown> = {
    fulfillment_status: nextFulfillmentStatus,
    fulfillment_type: nextFulfillmentType,
    last_hand: nextHandler,
    updated_at: now,
  };
  if (hasLatLngUpdate) mfPatch.lat_lng = nextLatLng;
  if (hasBuyerDetailsUpdate) {
    if (updatedBuyerDetails.location_name !== undefined) {
      mfPatch.receiver_name = updatedBuyerDetails.location_name;
    }
    if (updatedBuyerDetails.delivery_address !== undefined) {
      mfPatch.delivery_address = updatedBuyerDetails.delivery_address;
    }
    if (updatedBuyerDetails.postal_code !== undefined) {
      mfPatch.postal_code = updatedBuyerDetails.postal_code;
    }
  }
  await Promise.all([
    supabaseQuery(c.env, "orders_fulfillment", {
      method: "PATCH",
      filters: { return_order_id: docNumber },
      body: mfPatch,
    }).catch((err) => console.error("Return MF sync failed:", err)),
    invalidateTableCache(c.env, "orders_fulfillment_hydrated"),
  ]);

  return c.json({ return_order: updated });
});

// DELETE /api/return-orders/:docNumber
returnOrdersRoutes.delete("/:docNumber", async (c) => {
  const docNumber = c.req.param("docNumber");
  const existing = await supabaseQuery<ReturnOrderRecord>(c.env, "orders_return", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Return Order not found." }, 404);
  }
  if (existing.status === "Completed" || existing.ref_document?.cn_number) {
    return c.json(
      { error: "Cannot delete Return Order after a Credit Note has been generated." },
      400
    );
  }
  await supabaseQuery(c.env, "orders_return", {
    method: "DELETE",
    filters: { doc_number: docNumber },
  });
  return c.json({ success: true });
});

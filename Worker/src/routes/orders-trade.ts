import { Hono } from "hono";
import { checkAndReserveStockForDo } from "../lib/stock-gate";
import { sendToFulfillment } from "../lib/fulfillment-gate";
import { searchOneMapPin } from "../lib/onemap";
import {
  createUnifiedInvoice,
  formatInvoiceDisplay,
  generateOrbitInvNumber,
  mergeTimelineLogs,
} from "../lib/invoice-helpers";
import type { SupabaseEnv } from "../lib/supabase";
import {
  cachedKvValue,
  cachedTableMirror,
  invalidateKvKeys,
  invalidateTableCache,
  supabasePagedQuery,
  supabaseQuery,
} from "../lib/supabase";
import type { AppEnv } from "./users";
import type { OrderNonSalesRecord } from "./orders-non-sales";
import { resolveSessionAccount, verifyPassword } from "./auth";
import { uploadPickerProofToR2 } from "./picker";
import {
  aggregateOrderItemsQtyEa,
  applyConsignmentWarehouseStock,
  applyGdnStockOut,
  getStockSnapshot,
  moveBetweenBuckets,
  recordStockMovement,
  resolveLineItemQtyEa,
  resolveWarehouseForChannel,
} from "../lib/warehouse-ledger";
import {
  applyConsignmentInventoryMovement,
  type ConsignmentOrderRecord,
} from "./consignment";
import { getTiktokPendingCount } from "./tiktok";

export interface OrderLineItem {
  sku: string;
  buyer_sku?: string;
  product_name: string;
  uom: string;
  unit_price: number;
  qty: number;
  exclude_from_do?: boolean;
  tax_type?: "SR9" | "SR9i" | "ZR";
  packing?: number;
  remark?: string;
}

export interface OrderRecord {
  doc_number: string;
  po_number: string;
  channel: "B2B" | "B2C" | string;
  source: "direct" | "upload_po" | string;
  status: "Pending" | "In Progress" | "Complete" | "Issue" | string;
  create_date: number;
  delivery_date: number;
  buyer_details: {
    buyer_id?: string;
    address_id?: string;
    buyer_code?: string;
    buyer_name?: string;
    chain_name?: string;
    location_name?: string;
    billing_address?: string;
    delivery_address?: string;
    postal_code?: string;
  };
  order_items: {
    po_items: OrderLineItem[];
    do_items: OrderLineItem[];
    gdn_items: OrderLineItem[];
  };
  ref_document: {
    do_number?: string;
    do_date?: number;
    appointment_at?: number;
    deliver_method?: "Company Delivery" | "Self Pickup" | "Outsource Delivery" | string;
    gdn_number?: string;
    inv_number?: string;
    million_inv_number?: string;
    million_recorded_by?: string;
    million_recorded_at?: number;
    inv_tally_ok?: boolean;
    inv_tally_mismatches?: string[];
    gdn_resolution?: "revoke" | "counter_cn" | string;
    million_batch_id?: string;
    po_file_url?: string;
    po_snapshot_urls?: string[];
    do_file_url?: string;
    do_img_url?: string;
    gdn_file_url?: string;
    inv_file_url?: string;
  };
  final_invoice: {
    inv_date?: number;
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
  fulfillment_status?:
    | "Ready to Pick"
    | "Picking"
    | "Ready to Delivery"
    | "Out for Delivery"
    | "Delivered"
    | string;
  fulfillment_type?: "Normal" | "Urgent" | "Appointment" | string;
  last_handled_by?: string;
  pod_details?: {
    signed_paper_img?: string;
    supporting_images?: string[];
    delivered_at?: number;
    delete_reason?: string;
    deleted_by?: string;
    deleted_at?: number;
    discrepancies?: Array<{
      sku: string;
      qty_ordered: number;
      qty_delivered: number;
      remark?: string;
    }>;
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

export function getSgMonthPrefix(nowMs = Date.now()): string {
  const sgDate = new Date(nowMs + 8 * 60 * 60 * 1000);
  const year = sgDate.getUTCFullYear();
  const month = String(sgDate.getUTCMonth() + 1).padStart(2, "0");
  return `O${year}${month}`;
}

export async function generateRunningDocNumber(env: SupabaseEnv): Promise<string> {
  const prefix = getSgMonthPrefix();
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/next_order_sequence`, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_prefix: prefix }),
  });
  if (res.ok) {
    const seq = Number(await res.json());
    if (Number.isFinite(seq) && seq > 0) {
      return `${prefix}${String(Math.floor(seq)).padStart(5, "0")}`;
    }
  }

  // Fallback scan if RPC unavailable
  const existing =
    (await supabaseQuery<Array<{ doc_number: string }>>(env, "orders", {
      filters: { doc_number: `like.${prefix}*` },
      order: "doc_number.desc",
      limit: 50,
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

  return `${prefix}${String(maxSeq + 1).padStart(5, "0")}`;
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

const HSG_OFFICE_LAT_LNG = "1.3237245661879422, 103.89729355350018";

function isSelfPickupBuyerDetails(buyerDetails?: {
  location_name?: string;
  delivery_address?: string;
  postal_code?: string;
}): boolean {
  const loc = String(buyerDetails?.location_name || "").toLowerCase();
  const addr = String(buyerDetails?.delivery_address || "").toLowerCase();
  const postal = String(buyerDetails?.postal_code || "").replace(/\D/g, "");
  if (loc.includes("self-pickup") || loc.includes("self pickup")) return true;
  if (postal === "409461" && (addr.includes("eunos") || loc.includes("hsg"))) return true;
  return false;
}

async function resolveBuyerIdForLookup(
  env: SupabaseEnv,
  buyerDetails?: { buyer_id?: string; buyer_code?: string; buyer_name?: string }
): Promise<string> {
  const direct = String(buyerDetails?.buyer_id || "").trim();
  if (direct) return direct;
  const code = String(buyerDetails?.buyer_code || "").trim();
  const name = String(buyerDetails?.buyer_name || "").trim().toLowerCase();
  if (!code && !name) return "";
  const buyers =
    (await supabaseQuery<
      Array<{ id: string; company_code?: string; buyer_name?: string; company_details?: { company_name?: string } }>
    >(env, "buyer_registries", {
      select: "id,company_code,buyer_name,company_details",
      limit: 500,
    })) || [];
  if (code) {
    const byCode = buyers.find((b) => String(b.company_code || "").trim().toUpperCase() === code.toUpperCase());
    if (byCode?.id) return byCode.id;
  }
  if (name) {
    const byName = buyers.find(
      (b) =>
        String(b.buyer_name || "").trim().toLowerCase() === name ||
        String(b.company_details?.company_name || "").trim().toLowerCase() === name
    );
    if (byName?.id) return byName.id;
  }
  return "";
}

export async function resolveBuyerAddressLatLng(
  env: SupabaseEnv & {
    CACHE_KV?: KVNamespace;
    ONEMAP_EMAIL?: string;
    ONEMAP_PASSWORD?: string;
  },
  buyerDetails?: {
    buyer_id?: string;
    buyer_code?: string;
    buyer_name?: string;
    address_id?: string;
    postal_code?: string;
    location_name?: string;
    delivery_address?: string;
  }
): Promise<string> {
  if (isSelfPickupBuyerDetails(buyerDetails)) {
    return HSG_OFFICE_LAT_LNG;
  }
  const buyerId = await resolveBuyerIdForLookup(env, buyerDetails);
  const normPostal = (v: unknown) => String(v || "").replace(/\D/g, "");
  const normText = (v: unknown) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const p = normPostal(buyerDetails?.postal_code);

  const addrs = buyerId
    ? (await supabaseQuery<
        Array<{ id: string; location_name?: string; postal_code?: string; lat_lng?: string }>
      >(env, "buyer_addresses", {
        filters: { buyer_id: buyerId },
        select: "id,location_name,postal_code,lat_lng",
        limit: 500,
      })) || []
    : p.length >= 5
      ? (await supabaseQuery<
          Array<{ id: string; location_name?: string; postal_code?: string; lat_lng?: string }>
        >(env, "buyer_addresses", {
          filters: { postal_code: p },
          select: "id,location_name,postal_code,lat_lng",
          limit: 50,
        })) || []
      : [];

  const addressId = String(buyerDetails?.address_id || "").trim();
  const loc = normText(buyerDetails?.location_name);
  const matched =
    (addressId ? addrs.find((a) => a.id === addressId) : undefined) ||
    (p.length >= 5 ? addrs.find((a) => normPostal(a.postal_code) === p) : undefined) ||
    (loc.length >= 3
      ? addrs.find((a) => {
          const n = normText(a.location_name);
          return n && (n.includes(loc) || loc.includes(n));
        })
      : undefined);

  if (matched?.id && buyerDetails && !String(buyerDetails.address_id || "").trim()) {
    buyerDetails.address_id = matched.id;
  }
  if (matched?.lat_lng && String(matched.lat_lng).trim()) {
    return String(matched.lat_lng).trim();
  }

  const withCoords = addrs.filter((a) => String(a.lat_lng || "").trim().length > 0);
  if (withCoords.length > 0) {
    if (addressId) {
      const byId = withCoords.find((a) => a.id === addressId);
      if (byId?.lat_lng) return String(byId.lat_lng).trim();
    }

    if (p.length >= 5) {
      const byPostal = withCoords.find((a) => normPostal(a.postal_code) === p);
      if (byPostal?.lat_lng) return String(byPostal.lat_lng).trim();
    }
    if (loc.length >= 3) {
      const byLoc = withCoords.find((a) => {
        const n = normText(a.location_name);
        return n && (n.includes(loc) || loc.includes(n));
      });
      if (byLoc?.lat_lng) return String(byLoc.lat_lng).trim();
    }
  }

  // Fallback: auto-geocode via OneMap when postal_code or delivery_address is available
  const rawPostal = String(buyerDetails?.postal_code || "").trim();
  const rawAddr = String(buyerDetails?.delivery_address || "").trim();
  const rawLoc = String(buyerDetails?.location_name || "").trim();
  if (rawPostal || rawAddr) {
    try {
      const pin = await searchOneMapPin(env, {
        postalCode: rawPostal,
        address: rawAddr,
        locationName: rawLoc,
      });
      if (pin?.lat_lng) {
        await syncLatLngToBuyerRegistry(env, buyerDetails, pin.lat_lng).catch(() => {});
        return pin.lat_lng;
      }
    } catch {
      // Do not block DO issuance if OneMap lookup fails
    }
  }
  return "";
}

export async function syncLatLngToBuyerRegistry(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  buyerDetails:
    | {
        buyer_id?: string;
        buyer_code?: string;
        buyer_name?: string;
        address_id?: string;
        postal_code?: string;
        location_name?: string;
      }
    | undefined,
  latLng: string
): Promise<boolean> {
  const buyerId = await resolveBuyerIdForLookup(env, buyerDetails);
  const cleanCoords = latLng.trim();
  if (!buyerId || !cleanCoords) return false;
  const addrs =
    (await supabaseQuery<
      Array<{ id: string; location_name?: string; postal_code?: string; lat_lng?: string }>
    >(env, "buyer_addresses", {
      filters: { buyer_id: buyerId },
      select: "id,location_name,postal_code,lat_lng",
      limit: 500,
    })) || [];
  const addressId = String(buyerDetails?.address_id || "").trim();
  const normPostal = (v: unknown) => String(v || "").replace(/\D/g, "");
  const normText = (v: unknown) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const p = normPostal(buyerDetails?.postal_code);
  const loc = normText(buyerDetails?.location_name);
  const matched =
    (addressId ? addrs.find((a) => a.id === addressId) : undefined) ||
    (p.length >= 5 ? addrs.find((a) => normPostal(a.postal_code) === p) : undefined) ||
    (loc.length >= 3
      ? addrs.find((a) => {
          const n = normText(a.location_name);
          return n && (n.includes(loc) || loc.includes(n));
        })
      : undefined);
  if (!matched?.id) return false;
  await supabaseQuery(env, "buyer_addresses", {
    method: "PATCH",
    filters: { id: matched.id },
    body: { lat_lng: cleanCoords },
  });
  await invalidateTableCache(env, "buyer_addresses");
  return true;
}

export async function propagateLatLngToPendingOrders(
  env: SupabaseEnv,
  target: {
    buyer_id?: string;
    postal_code?: string;
    location_name?: string;
    delivery_address?: string;
  } | undefined,
  latLng: string,
  excludeDocNumber?: string
): Promise<number> {
  const cleanCoords = latLng.trim();
  if (!cleanCoords || !target) return 0;

  const normPostal = (v: unknown) => String(v || "").replace(/\D/g, "");
  const normText = (v: unknown) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");

  const targetBuyer = String(target.buyer_id || "").trim();
  const targetPostal = normPostal(target.postal_code);
  const targetLoc = normText(target.location_name);
  const targetAddr = normText(target.delivery_address);

  if (targetPostal.length < 5 && targetLoc.length < 3 && targetAddr.length < 6) return 0;

  const isSameAddress = (bd?: {
    buyer_id?: string;
    postal_code?: string;
    location_name?: string;
    delivery_address?: string;
  }) => {
    if (!bd) return false;
    const rowBuyer = String(bd.buyer_id || "").trim();
    if (targetBuyer && rowBuyer && targetBuyer !== rowBuyer) return false;
    const p = normPostal(bd.postal_code);
    if (targetPostal.length >= 5 && p && p === targetPostal) return true;
    const loc = normText(bd.location_name);
    if (targetLoc.length >= 3 && loc && loc === targetLoc) return true;
    const addr = normText(bd.delivery_address);
    if (targetAddr.length >= 6 && addr && addr === targetAddr) return true;
    return false;
  };

  type PendingMfRow = {
    id: string;
    delivery_order_id?: string | null;
    return_order_id?: string | null;
    consignment_order_id?: string | null;
    lat_lng?: string;
    fulfillment_status?: string;
    receiver_name?: string;
    delivery_address?: string;
    postal_code?: string;
  };

  const pendingMf =
    (await supabaseQuery<PendingMfRow[]>(env, "orders_fulfillment", {
      select:
        "id,delivery_order_id,return_order_id,consignment_order_id,lat_lng,fulfillment_status,receiver_name,delivery_address,postal_code",
      rawParams: ["fulfillment_status=neq.Delivered", "fulfillment_status=neq.Collected"],
      limit: 500,
    })) || [];

  const updates: Promise<unknown>[] = [];

  for (const row of pendingMf) {
    const linkedDoc =
      row.delivery_order_id || row.return_order_id || row.consignment_order_id || "";
    if (excludeDocNumber && linkedDoc === excludeDocNumber) continue;
    if (String(row.lat_lng || "").trim() === cleanCoords) continue;
    if (
      isSameAddress({
        postal_code: row.postal_code,
        location_name: row.receiver_name,
        delivery_address: row.delivery_address,
      })
    ) {
      updates.push(
        supabaseQuery(env, "orders_fulfillment", {
          method: "PATCH",
          filters: { id: row.id },
          body: { lat_lng: cleanCoords, updated_at: Date.now() },
        })
      );
    }
  }

  if (updates.length > 0) {
    await Promise.all(updates);
  }
  return updates.length;
}

export const ordersRoutes = new Hono<AppEnv>();

ordersRoutes.use("*", async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.ok) {
    await invalidateKvKeys(c.env, ["orders_pending_counts_v1", "table:orders_delivery_300"]);
  }
});

const PO_OCR_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"];
const CARTON_UOM_REGEX =
  /^(CT|CTS|CRT|CTN|CTNS|CARTON|CARTONS|CS|CASE|CASES|BOX|BOXES|CRATE|OUTER|MASTER)$/i;

function extractPackFromUom(uom: string): number {
  const m = String(uom || "")
    .trim()
    .match(
      /^(\d{1,4})\s*[x×*]\s*(?:\d+(?:\.\d+)?\s*(?:G|GM|GR|KG|ML|L|LTR|OZ|PC|PCS|EA|S|PK|PACK)?)$/i
    );
  if (m) {
    const n = parseInt(m[1], 10);
    if (n > 1) return n;
  }
  return 0;
}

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

function extractPackCountFromDescription(desc: string): number {
  const text = String(desc || "");
  if (!text) return 0;
  const packMatch = text.match(
    /(?:^|\b)(?:packing|pack|pcs\/ctn|pcs\/case|units\/case)\s*[:=]?\s*(\d{1,4})\b/i
  );
  if (packMatch) {
    const n = parseInt(packMatch[1], 10);
    if (n > 1) return n;
  }
  const slashCtn = text.match(/(\d{1,4})\s*\/\s*(?:CT|CTN|CARTON|CS|CASE|BOX)\b/i);
  if (slashCtn) {
    const n = parseInt(slashCtn[1], 10);
    if (n > 1) return n;
  }
  const multiMatch = text.match(/(\d{1,3})\s*[xX*]\s*\d+(?:\.\d+)?\s*(?:G|KG|ML|L|LTR|OZ|PACK|PC|PCS)\b/i);
  if (multiMatch) {
    const n = parseInt(multiMatch[1], 10);
    if (n > 1) return n;
  }
  return 0;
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
    if (Array.isArray(rec.purchase_orders)) return rec.purchase_orders;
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

async function callGeminiPoOcr(
  apiKey: string,
  prompt: string,
  base64Data: string,
  mimeType: string
): Promise<string> {
  let lastError = "";
  for (const model of PO_OCR_MODELS) {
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
        const errText = await res.text();
        lastError = `${model} (${res.status}): ${errText.slice(0, 180)}`;
        continue;
      }
      const resJson = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
      };
      const parts = resJson?.candidates?.[0]?.content?.parts || [];
      let text = "";
      for (const p of parts) {
        if (p && typeof p.text === "string" && !p.thought) text += p.text;
      }
      if (!text && parts.length > 0) {
        text = parts.map((p) => p.text || "").join("");
      }
      if (text.trim()) return text.trim();
      lastError = `${model} returned empty text`;
    } catch (err) {
      lastError = `${model}: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  throw new Error(`All OCR models failed. Last error: ${lastError}`);
}

function resolveTaxCode(it: Pick<OrderLineItem, "sku" | "product_name" | "tax_type">): "SR9" | "SR9i" | "ZR" {
  if (it.tax_type === "SR9" || it.tax_type === "SR9i" || it.tax_type === "ZR") {
    return it.tax_type;
  }
  const text = `${it.sku || ""} ${it.product_name || ""}`.toUpperCase();
  return text.includes("BCRS") ? "ZR" : "SR9";
}

function sanitizeR2PoKey(poNumber: string): string {
  return poNumber.trim().replace(/[^a-zA-Z0-9._-]/g, "_");
}

function parseDateToEpoch(val: unknown): number | undefined {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) return val;
  if (typeof val !== "string") return undefined;
  const s = val.trim();
  if (!s) return undefined;
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]) - 1;
    let year = Number(dmy[3]);
    if (year < 100) year += 2000;
    const ms = Date.UTC(year, month, day);
    return Number.isFinite(ms) ? ms : undefined;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function computeInvTally(
  invItems: Array<{ sku?: string; sku_code?: string; product_name?: string; description?: string; qty?: number; unit_price?: number }>,
  targetItems: OrderLineItem[],
  sourceLabel: "GDN" | "DO" | "PO"
): { tally_ok: boolean; source: "GDN" | "DO" | "PO"; mismatches: string[] } {
  const targetMap = new Map<string, { qty: number; unit_price: number; name: string }>();
  for (const it of targetItems) {
    if (it.exclude_from_do && sourceLabel !== "GDN") continue;
    const sku = (it.sku || "").trim().toUpperCase();
    if (!sku) continue;
    const prev = targetMap.get(sku);
    const qty = (prev?.qty || 0) + (Number(it.qty) || 0);
    targetMap.set(sku, {
      qty,
      unit_price: Number(it.unit_price) || prev?.unit_price || 0,
      name: it.product_name || prev?.name || sku,
    });
  }

  const invMap = new Map<string, { qty: number; unit_price: number; name: string }>();
  for (const it of invItems) {
    const sku = ((it.sku_code ?? it.sku) || "").trim().toUpperCase();
    if (!sku) continue;
    const prev = invMap.get(sku);
    const qty = (prev?.qty || 0) + (Number(it.qty) || 0);
    invMap.set(sku, {
      qty,
      unit_price: Number(it.unit_price) || prev?.unit_price || 0,
      name: (it.description ?? it.product_name) || prev?.name || sku,
    });
  }

  const mismatches: string[] = [];
  for (const [sku, t] of targetMap.entries()) {
    const inv = invMap.get(sku);
    if (!inv) {
      mismatches.push(`${sku}: Missing in Invoice (${sourceLabel} qty ${t.qty})`);
      continue;
    }
    if (Math.abs(inv.qty - t.qty) > 0.001) {
      mismatches.push(`${sku}: Qty mismatch (INV ${inv.qty} vs ${sourceLabel} ${t.qty})`);
    }
    if (t.unit_price > 0 && Math.abs(inv.unit_price - t.unit_price) > 0.01) {
      mismatches.push(`${sku}: Price mismatch (INV ${inv.unit_price.toFixed(2)} vs ${sourceLabel} ${t.unit_price.toFixed(2)})`);
    }
  }
  for (const [sku, inv] of invMap.entries()) {
    if (!targetMap.has(sku)) {
      mismatches.push(`${sku}: Extra item in Invoice (qty ${inv.qty}, not in ${sourceLabel})`);
    }
  }

  return {
    tally_ok: mismatches.length === 0,
    source: sourceLabel,
    mismatches,
  };
}

function formatMillionOrderJson(order: OrderRecord) {
  const poItems = Array.isArray(order.order_items?.po_items) ? order.order_items.po_items : [];
  const doItems = Array.isArray(order.order_items?.do_items) ? order.order_items.do_items : [];
  const activeSourceItems = doItems.length > 0 ? doItems : poItems;
  const includedItems = activeSourceItems
    .filter((it) => !it.exclude_from_do)
    .map((it) => {
      const qty = Number(it.qty) || 0;
      const amountPcs = Number(it.unit_price) || 0;
      return {
        sku_code: it.sku,
        description: it.product_name || "",
        remark: it.remark || "",
        qty,
        amount_pcs: amountPcs,
        total_amount: Number((qty * amountPcs).toFixed(2)),
        tax_code: resolveTaxCode(it),
      };
    });

  return {
    doc_number: order.ref_document?.do_number || order.doc_number,
    po_number: order.po_number,
    customer_name: order.buyer_details?.buyer_name?.trim() || "",
    items: includedItems,
  };
}

// GET /api/orders/million-json (Public JSON endpoint for Million Autofill — excludes exclude_from_do items)
ordersRoutes.get("/million-json", async (c) => {
  const docNumber = (c.req.query("doc_number") || "").trim();
  const poNumber = (c.req.query("po_number") || "").trim();

  const filters: Record<string, string> = { channel: "B2B" };
  if (docNumber) filters.doc_number = docNumber;
  if (poNumber) filters.po_number = poNumber;

  const rows =
    (await supabaseQuery<OrderRecord[]>(c.env, "orders", {
      filters,
      order: "updated_at.desc",
      limit: docNumber || poNumber ? 1 : 80,
    })) || [];

  if (docNumber || poNumber) {
    return c.json(rows.map(formatMillionOrderJson).filter((o) => o.items.length > 0));
  }

  // Latest pushed Million batch (either DO orders or INV* invoices pending Million save)
  const pendingMillionRows = rows.filter(
    (r) => !r.ref_document?.do_number || !r.ref_document?.million_inv_number
  );
  const pushedRows = pendingMillionRows.filter(
    (r) =>
      Array.isArray(r.logs) &&
      r.logs.some(
        (l) => l.action === "Sent Order to Million" || l.action === "Sent Invoice to Million"
      )
  );
  let targetRows = pendingMillionRows.filter((r) => !r.ref_document?.do_number);
  if (pushedRows.length > 0) {
    const latestBatchId = (pushedRows[0].ref_document as Record<string, unknown> | undefined)
      ?.million_batch_id;
    targetRows = latestBatchId
      ? pushedRows.filter(
          (r) =>
            (r.ref_document as Record<string, unknown> | undefined)?.million_batch_id ===
            latestBatchId
        )
      : [pushedRows[0]];
  }

  const orders = targetRows.map(formatMillionOrderJson).filter((o) => o.items.length > 0);
  return c.json(orders);
});

// POST /api/orders/send-million-batch (Send multiple POs without DO, or INV* invoices, to Million at once)
ordersRoutes.post("/send-million-batch", async (c) => {
  const body = await readJsonBody(c);
  const mode = body.mode === "invoice" ? "invoice" : "order";
  const docNumbers = Array.isArray(body.doc_numbers)
    ? Array.from(
        new Set(body.doc_numbers.map((v) => String(v || "").trim()).filter(Boolean))
      )
    : [];
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  if (docNumbers.length === 0) {
    return c.json(
      { error: mode === "invoice" ? "Select at least one INV* order to send." : "Select at least one Purchase Order to send." },
      400
    );
  }

  const now = Date.now();
  const batchId = `MB_${now}`;
  const updatedOrders: OrderRecord[] = [];
  const skipped: Array<{ doc_number: string; reason: string }> = [];

  for (const docNumber of docNumbers) {
    const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
      filters: { doc_number: docNumber },
      single: true,
    });
    if (!existing) {
      skipped.push({ doc_number: docNumber, reason: "Order not found." });
      continue;
    }
    if (mode === "invoice") {
      if (existing.ref_document?.million_inv_number) {
        skipped.push({ doc_number: docNumber, reason: "Million Invoice Number already assigned." });
        continue;
      }
    } else if (existing.ref_document?.do_number) {
      skipped.push({ doc_number: docNumber, reason: "Delivery Order already exists." });
      continue;
    }

    const nextLogs = [
      ...(Array.isArray(existing.logs) ? existing.logs : []),
      {
        action: mode === "invoice" ? "Sent Invoice to Million" : "Sent Order to Million",
        actionBy,
        remark:
          mode === "invoice"
            ? `Doc ${existing.ref_document?.do_number || existing.doc_number} / PO ${existing.po_number} queued for Million Invoice (Batch ${batchId})`
            : `PO ${existing.po_number} queued for Million (Batch ${batchId})`,
        timestamp: now,
      },
    ];
    const updatedRef = {
      ...(existing.ref_document || {}),
      million_batch_id: batchId,
    };

    const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
      method: "PATCH",
      filters: { doc_number: docNumber },
      body: {
        ref_document: updatedRef,
        logs: nextLogs,
        updated_at: now,
      },
      single: true,
    });
    updatedOrders.push(updated || { ...existing, ref_document: updatedRef, logs: nextLogs, updated_at: now });
  }

  if (updatedOrders.length === 0) {
    return c.json(
      { error: skipped[0]?.reason || "No eligible orders to send." },
      400
    );
  }

  await invalidateTableCache(c.env, "orders");

  return c.json({
    batch_id: batchId,
    orders: updatedOrders,
    skipped,
    million_json: updatedOrders.map(formatMillionOrderJson).filter((o) => o.items.length > 0),
  });
});

interface MillionDoQueueEntry {
  po_number: string;
  do_number: string;
  do_date?: string;
  deliver_to?: string;
  items: Array<{
    sku: string;
    product_name: string;
    qty: number;
    uom?: string;
  }>;
}

interface MillionDoQueueRow {
  id: string;
  file_hash: string;
  source_file: string;
  payload: MillionDoQueueEntry[];
  uploaded_at: number;
}

// POST /api/orders/million-do-queue (Uploaded by PowerShell script from local rptsdo1.xml)
ordersRoutes.post("/million-do-queue", async (c) => {
  const body = await readJsonBody(c);
  const rawOrders = Array.isArray(body.orders) ? body.orders : [];
  const fileHash = typeof body.file_hash === "string" ? body.file_hash.trim() : "";
  const sourceFile =
    typeof body.source_file === "string" && body.source_file.trim()
      ? body.source_file.trim()
      : "rptsdo1.xml";

  const sanitized: MillionDoQueueEntry[] = rawOrders
    .filter((o): o is Record<string, unknown> => Boolean(o && typeof o === "object"))
    .map((o) => ({
      po_number: String(o.po_number || "").trim(),
      do_number: String(o.do_number || "").trim(),
      do_date: typeof o.do_date === "string" ? o.do_date.trim() : undefined,
      deliver_to: typeof o.deliver_to === "string" ? o.deliver_to.trim() : undefined,
      items: Array.isArray(o.items)
        ? o.items
            .filter((it): it is Record<string, unknown> => Boolean(it && typeof it === "object"))
            .map((it) => ({
              sku: String(it.sku || "").trim(),
              product_name: String(it.product_name || "").trim(),
              qty: Number(it.qty) || 0,
              uom: String(it.uom || "EA").trim() || "EA",
            }))
        : [],
    }))
    .filter((o) => o.po_number && o.do_number);

  const now = Date.now();
  const existing = await supabaseQuery<MillionDoQueueRow>(c.env, "million_do_queue", {
    filters: { id: "latest" },
    single: true,
  });

  if (existing) {
    await supabaseQuery<MillionDoQueueRow>(c.env, "million_do_queue", {
      method: "PATCH",
      filters: { id: "latest" },
      body: {
        file_hash: fileHash,
        source_file: sourceFile,
        payload: sanitized,
        uploaded_at: now,
      },
      single: true,
    });
  } else {
    await supabaseQuery<MillionDoQueueRow>(c.env, "million_do_queue", {
      method: "POST",
      body: {
        id: "latest",
        file_hash: fileHash,
        source_file: sourceFile,
        payload: sanitized,
        uploaded_at: now,
      },
      single: true,
    });
  }

  return c.json({
    success: true,
    count: sanitized.length,
    uploaded_at: now,
    file_hash: fileHash,
  });
});

// GET /api/orders/million-do-queue (Read latest uploaded Million DOs matched against pending B2B orders without DO)
ordersRoutes.get("/million-do-queue", async (c) => {
  const row = await supabaseQuery<MillionDoQueueRow>(c.env, "million_do_queue", {
    filters: { id: "latest" },
    single: true,
  });

  if (!row || !Array.isArray(row.payload) || row.payload.length === 0) {
    return c.json({
      uploaded_at: row?.uploaded_at || null,
      file_hash: row?.file_hash || "",
      source_file: row?.source_file || "",
      matches: [],
    });
  }

  const pendingOrders =
    (await supabaseQuery<OrderRecord[]>(c.env, "orders", {
      filters: { channel: "B2B" },
      order: "create_date.desc",
      limit: 200,
    })) || [];

  const pendingByPo = new Map<string, OrderRecord>();
  for (const ord of pendingOrders) {
    if (!ord.ref_document?.do_number && ord.po_number) {
      pendingByPo.set(ord.po_number.trim().toUpperCase(), ord);
    }
  }

  const matches: Array<{
    order: OrderRecord;
    do_number: string;
    do_date?: string;
    million_items: Array<{ sku: string; product_name: string; qty: number; uom: string }>;
  }> = [];

  for (const entry of row.payload) {
    const poKey = String(entry.po_number || "").trim().toUpperCase();
    const matchedOrder = pendingByPo.get(poKey);
    if (matchedOrder) {
      matches.push({
        order: matchedOrder,
        do_number: entry.do_number,
        do_date: entry.do_date,
        million_items: (entry.items || []).map((it) => ({
          sku: it.sku,
          product_name: it.product_name,
          qty: Number(it.qty) || 0,
          uom: it.uom || "EA",
        })),
      });
    }
  }

  return c.json({
    uploaded_at: row.uploaded_at,
    file_hash: row.file_hash,
    source_file: row.source_file,
    matches,
  });
});

interface MillionR2DoEntry {
  po_number: string;
  do_number: string;
  do_date?: string | number;
}

interface MillionR2InvEntry {
  po_number: string;
  inv_number: string;
  inv_date?: string | number;
  billing_address?: string;
  items?: Array<{
    sku_code?: string;
    sku?: string;
    description?: string;
    product_name?: string;
    qty?: number;
    unit_price?: number;
    total_amount?: number;
    tax_code?: "SR9" | "SR9i" | "ZR";
  }>;
  totals?: {
    subtotal?: number;
    taxable_base?: number;
    gst_amount?: number;
    grand_total?: number;
  };
}

interface MillionSyncSettingsRow {
  id: string;
  auto_sync_enabled: boolean;
  last_synced_at: number;
  last_synced_pos: string[];
  updated_at: number;
}

const DEFAULT_MILLION_SYNC_SETTINGS: MillionSyncSettingsRow = {
  id: "default",
  auto_sync_enabled: false,
  last_synced_at: 0,
  last_synced_pos: [],
  updated_at: 0,
};

async function getMillionSyncSettings(env: SupabaseEnv): Promise<MillionSyncSettingsRow> {
  try {
    const row = await supabaseQuery<MillionSyncSettingsRow>(env, "million_sync_settings", {
      filters: { id: "default" },
      single: true,
    });
    if (!row) return { ...DEFAULT_MILLION_SYNC_SETTINGS };
    return {
      id: "default",
      auto_sync_enabled: Boolean(row.auto_sync_enabled),
      last_synced_at: Number(row.last_synced_at || 0),
      last_synced_pos: Array.isArray(row.last_synced_pos) ? row.last_synced_pos : [],
      updated_at: Number(row.updated_at || 0),
    };
  } catch {
    return { ...DEFAULT_MILLION_SYNC_SETTINGS };
  }
}

async function saveMillionSyncSettings(
  env: SupabaseEnv,
  patch: Partial<MillionSyncSettingsRow>
): Promise<MillionSyncSettingsRow> {
  const current = await getMillionSyncSettings(env);
  const next: MillionSyncSettingsRow = {
    ...current,
    ...patch,
    id: "default",
    updated_at: Date.now(),
  };
  try {
    const existing = await supabaseQuery<MillionSyncSettingsRow>(env, "million_sync_settings", {
      filters: { id: "default" },
      single: true,
    });
    if (existing) {
      await supabaseQuery<MillionSyncSettingsRow>(env, "million_sync_settings", {
        method: "PATCH",
        filters: { id: "default" },
        body: next,
        single: true,
      });
    } else {
      await supabaseQuery<MillionSyncSettingsRow>(env, "million_sync_settings", {
        method: "POST",
        body: next,
        single: true,
      });
    }
  } catch {
    // Non-fatal if table query fails
  }
  return next;
}

// GET /api/orders/million-sync-settings (Read auto-sync toggle & last_synced_at signal)
ordersRoutes.get("/million-sync-settings", async (c) => {
  const settings = await getMillionSyncSettings(c.env);
  return c.json(settings);
});

// PUT /api/orders/million-sync-settings (Toggle auto-sync on Million Assistant upload)
ordersRoutes.put("/million-sync-settings", async (c) => {
  const body = await readJsonBody(c);
  const enabled = Boolean(body.auto_sync_enabled);
  const updated = await saveMillionSyncSettings(c.env, {
    auto_sync_enabled: enabled,
  });
  return c.json(updated);
});

export type PrintDocSlot = "DO" | "INV" | "PO";

export interface B2BPrintRule {
  id: string;
  buyer_ids: string[];
  sequence: PrintDocSlot[];
}

export interface B2BPrintConfig {
  enabled: boolean;
  print_mark_first_do: boolean;
  default_sequence: PrintDocSlot[];
  buyer_rules: B2BPrintRule[];
}

const DEFAULT_B2B_PRINT_CONFIG: B2BPrintConfig = {
  enabled: false,
  print_mark_first_do: false,
  default_sequence: ["DO", "INV", "PO"],
  buyer_rules: [],
};

export interface OrdersSettingRow {
  id: string;
  b2b_flow_mode: "finance_first" | "final_to_finance";
  b2b_print_config?: B2BPrintConfig | null;
  logs?: Array<{
    from: string;
    to: string;
    changedBy: string;
    role?: string;
    timestamp: number;
  }>;
  updated_by: string;
  updated_at: number;
}

// GET /api/orders/settings
ordersRoutes.get("/settings", async (c) => {
  const row = await cachedTableMirror<OrdersSettingRow | null>(
    c.env,
    "orders_setting",
    async () =>
      (await supabaseQuery<OrdersSettingRow>(c.env, "orders_setting", {
        filters: { id: "default" },
        single: true,
      })) || null
  );
  return c.json({
    setting: row
      ? {
          ...row,
          b2b_print_config: row.b2b_print_config || DEFAULT_B2B_PRINT_CONFIG,
        }
      : {
          id: "default",
          b2b_flow_mode: "finance_first",
          b2b_print_config: DEFAULT_B2B_PRINT_CONFIG,
          logs: [],
          updated_by: "System",
          updated_at: Date.now(),
        },
  });
});

// PATCH /api/orders/print-settings (Manager or above — save B2B Documentation Print Sequence)
ordersRoutes.patch("/print-settings", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) {
    return c.json({ error: "Unauthorized. Please sign in again." }, 401);
  }
  const roleLower = String(account.role || "").trim().toLowerCase();
  const isManagerOrAbove =
    roleLower === "director" || roleLower === "manager" || roleLower === "administrator";
  if (!isManagerOrAbove) {
    return c.json({ error: "Only Manager or above can change this setting." }, 403);
  }

  const body = await readJsonBody(c);
  const rawCfg = (body.b2b_print_config && typeof body.b2b_print_config === "object"
    ? body.b2b_print_config
    : {}) as Record<string, unknown>;

  const sanitizeSeq = (arr: unknown): PrintDocSlot[] => {
    if (!Array.isArray(arr)) return ["DO", "INV", "PO"];
    const valid = arr.filter(
      (s): s is PrintDocSlot => s === "DO" || s === "INV" || s === "PO"
    );
    return valid.length > 0 ? valid : ["DO", "INV", "PO"];
  };

  const rawRules = Array.isArray(rawCfg.buyer_rules) ? rawCfg.buyer_rules : [];
  const buyerRules: B2BPrintRule[] = rawRules
    .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === "object"))
    .map((r, idx) => ({
      id: typeof r.id === "string" && r.id.trim() ? r.id.trim() : `rule-${idx + 1}`,
      buyer_ids: Array.isArray(r.buyer_ids)
        ? r.buyer_ids.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        : [],
      sequence: sanitizeSeq(r.sequence),
    }))
    .filter((r) => r.buyer_ids.length > 0);

  const nextConfig: B2BPrintConfig = {
    enabled: Boolean(rawCfg.enabled),
    print_mark_first_do: Boolean(rawCfg.print_mark_first_do),
    default_sequence: sanitizeSeq(rawCfg.default_sequence),
    buyer_rules: buyerRules,
  };

  const updatedBy = account.name || account.email || "Manager";
  const now = Date.now();
  const existing = await supabaseQuery<OrdersSettingRow>(c.env, "orders_setting", {
    filters: { id: "default" },
    single: true,
  });

  const saved = existing
    ? await supabaseQuery<OrdersSettingRow>(c.env, "orders_setting", {
        method: "PATCH",
        filters: { id: "default" },
        body: { b2b_print_config: nextConfig, updated_by: updatedBy, updated_at: now },
        single: true,
      })
    : await supabaseQuery<OrdersSettingRow>(c.env, "orders_setting", {
        method: "POST",
        body: {
          id: "default",
          b2b_flow_mode: "finance_first",
          b2b_print_config: nextConfig,
          logs: [],
          updated_by: updatedBy,
          updated_at: now,
        },
        single: true,
      });

  await invalidateTableCache(c.env, "orders_setting");
  return c.json({
    setting: saved || {
      id: "default",
      b2b_flow_mode: existing?.b2b_flow_mode || "finance_first",
      b2b_print_config: nextConfig,
      logs: existing?.logs || [],
      updated_by: updatedBy,
      updated_at: now,
    },
  });
});

// PATCH /api/orders/settings (Manager or above only, requires current password verification)
ordersRoutes.patch("/settings", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) {
    return c.json({ error: "Unauthorized. Please sign in again." }, 401);
  }
  const roleLower = String(account.role || "").trim().toLowerCase();
  const isManagerOrAbove =
    roleLower === "director" || roleLower === "manager" || roleLower === "administrator";
  if (!isManagerOrAbove) {
    return c.json({ error: "Only Manager or above can change this setting." }, 403);
  }

  const body = await readJsonBody(c);
  const currentPassword =
    typeof body.current_password === "string" ? body.current_password : "";
  if (account.password_hash) {
    if (!currentPassword) {
      return c.json({ error: "Current password is required." }, 400);
    }
    const ok = await verifyPassword(currentPassword, account.password_hash);
    if (!ok) {
      return c.json({ error: "Current password is incorrect." }, 400);
    }
  }

  const mode =
    body.b2b_flow_mode === "final_to_finance" ? "final_to_finance" : "finance_first";
  const updatedBy = account.name || account.email || "Manager";
  const now = Date.now();
  const existing = await supabaseQuery<OrdersSettingRow>(c.env, "orders_setting", {
    filters: { id: "default" },
    single: true,
  });
  const prevMode = existing?.b2b_flow_mode || "finance_first";
  const nextLogs = [
    ...(Array.isArray(existing?.logs) ? existing!.logs! : []),
    {
      from: prevMode,
      to: mode,
      changedBy: updatedBy,
      role: account.role,
      timestamp: now,
    },
  ];
  const saved = existing
    ? await supabaseQuery<OrdersSettingRow>(c.env, "orders_setting", {
        method: "PATCH",
        filters: { id: "default" },
        body: { b2b_flow_mode: mode, logs: nextLogs, updated_by: updatedBy, updated_at: now },
        single: true,
      })
    : await supabaseQuery<OrdersSettingRow>(c.env, "orders_setting", {
        method: "POST",
        body: {
          id: "default",
          b2b_flow_mode: mode,
          logs: nextLogs,
          updated_by: updatedBy,
          updated_at: now,
        },
        single: true,
      });
  await invalidateTableCache(c.env, "orders_setting");
  return c.json({
    setting: saved || {
      id: "default",
      b2b_flow_mode: mode,
      logs: nextLogs,
      updated_by: updatedBy,
      updated_at: now,
    },
  });
});

// POST /api/orders/million-r2/do (Million Assistant uploads DO JSON .txt files to R2)
ordersRoutes.post("/million-r2/do", async (c) => {
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "R2_BUCKET binding is not configured." }, 500);
  }
  const body = await readJsonBody(c);
  const rawEntries = Array.isArray(body.entries) ? (body.entries as MillionR2DoEntry[]) : [];
  const cleanEntries: MillionR2DoEntry[] = [];
  for (const e of rawEntries) {
    const po = String(e.po_number || "").trim();
    const doNum = String(e.do_number || "").trim();
    if (!po || !doNum) continue;
    cleanEntries.push({
      po_number: po,
      do_number: doNum,
      do_date: e.do_date || "",
    });
  }

  const now = Date.now();
  for (const entry of cleanEntries) {
    const key = `million/do/${sanitizeR2PoKey(entry.po_number)}.txt`;
    await c.env.R2_BUCKET.put(
      key,
      JSON.stringify({ ...entry, uploaded_at: now }, null, 2),
      { httpMetadata: { contentType: "text/plain; charset=utf-8" } }
    );
  }
  await c.env.R2_BUCKET.put(
    "million/do/latest.txt",
    JSON.stringify({ uploaded_at: now, entries: cleanEntries }, null, 2),
    { httpMetadata: { contentType: "text/plain; charset=utf-8" } }
  );

  const settings = await getMillionSyncSettings(c.env);
  let autoSyncedCount = 0;
  if (settings.auto_sync_enabled && cleanEntries.length > 0) {
    const syncRes = await runMillionR2Sync(c.env, {
      poNumbers: cleanEntries.map((e) => e.po_number),
      actionBy: "Million Assistant (Auto)",
    });
    autoSyncedCount = syncRes.results.filter((r) => r.do_synced_now || r.inv_synced_now).length;
  }

  return c.json({
    success: true,
    count: cleanEntries.length,
    uploaded_at: now,
    auto_sync_enabled: settings.auto_sync_enabled,
    auto_synced_count: autoSyncedCount,
  });
});

// GET /api/orders/million-r2/do (Read latest or PO-specific DO .txt from R2)
ordersRoutes.get("/million-r2/do", async (c) => {
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "R2_BUCKET binding is not configured." }, 500);
  }
  const po = (c.req.query("po_number") || "").trim();
  const key = po ? `million/do/${sanitizeR2PoKey(po)}.txt` : "million/do/latest.txt";
  const obj = await c.env.R2_BUCKET.get(key);
  if (!obj) return c.json({ found: false, data: null });
  const text = await obj.text();
  try {
    return c.json({ found: true, data: JSON.parse(text) });
  } catch {
    return c.json({ found: true, data: text });
  }
});

// POST /api/orders/:docNumber/do-image (Upload DO Paper snapshot PNG to R2)
ordersRoutes.post("/:docNumber/do-image", async (c) => {
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "R2_BUCKET binding is not configured." }, 500);
  }
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const dataUrl = typeof body.image_base64 === "string" ? body.image_base64.trim() : "";
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    return c.json({ error: "Invalid image data." }, 400);
  }
  const mime = match[1];
  const ext = mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : "png";
  const binStr = atob(match[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

  const safeDoc = docNumber.replace(/[^a-zA-Z0-9._-]/g, "_");
  const filename = `${safeDoc}.${ext}`;
  await c.env.R2_BUCKET.put(`orders/do-img/${filename}`, bytes, {
    httpMetadata: { contentType: mime },
  });

  const doImgUrl = `https://orbit.hsgglobalpteltd.workers.dev/api/orders/trade/do-image/${filename}?v=${Date.now()}`;
  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  const nextRef = { ...(existing.ref_document || {}), do_img_url: doImgUrl };
  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: { ref_document: nextRef, updated_at: Date.now() },
    single: true,
  });

  return c.json({ do_img_url: doImgUrl, order: updated });
});

// GET /api/orders/do-image/:filename (Serve DO Paper snapshot from R2)
ordersRoutes.get("/do-image/:filename", async (c) => {
  if (!c.env.R2_BUCKET) return c.notFound();
  const filename = c.req.param("filename").replace(/[^a-zA-Z0-9._-]/g, "");
  const obj = await c.env.R2_BUCKET.get(`orders/do-img/${filename}`);
  if (!obj) return c.notFound();
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=31536000");
  headers.set("Access-Control-Allow-Origin", "*");
  return new Response(obj.body, { headers });
});

// POST /api/orders/:docNumber/po-snapshots (Upload multi-page Retailer PO snapshots to R2)
ordersRoutes.post("/:docNumber/po-snapshots", async (c) => {
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "R2_BUCKET binding is not configured." }, 500);
  }
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const pages = Array.isArray(body.pages)
    ? body.pages.filter((p): p is string => typeof p === "string" && p.trim().length > 0)
    : [];
  if (pages.length === 0) {
    return c.json({ error: "At least one page image is required." }, 400);
  }

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  const safeDoc = docNumber.replace(/[^a-zA-Z0-9._-]/g, "_");
  const urls: string[] = [];
  const versionTs = Date.now();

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
    await c.env.R2_BUCKET.put(`orders/po-img/${filename}`, bytes, {
      httpMetadata: { contentType: mime },
    });
    urls.push(`https://orbit.hsgglobalpteltd.workers.dev/api/orders/trade/po-image/${filename}?v=${versionTs}`);
  }

  if (urls.length === 0) {
    return c.json({ error: "No valid image pages provided." }, 400);
  }

  const nextRef = { ...(existing.ref_document || {}), po_snapshot_urls: urls };
  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: { ref_document: nextRef, updated_at: versionTs },
    single: true,
  });

  await Promise.all([
    invalidateTableCache(c.env, "orders_delivery_300"),
    invalidateTableCache(c.env, "orders_fulfillment_hydrated"),
  ]);

  return c.json({ po_snapshot_urls: urls, order: updated });
});

// POST /api/orders/trade/stage-po-snapshots (Pre-stage PO page images before Register PO)
ordersRoutes.post("/stage-po-snapshots", async (c) => {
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
    const key = `orders/po-img/${filename}`;
    await c.env.R2_BUCKET.put(key, bytes, {
      httpMetadata: { contentType: mime },
    });
    keys.push(key);
    urls.push(`https://orbit.hsgglobalpteltd.workers.dev/api/orders/trade/po-image/${filename}?v=${versionTs}`);
  }

  if (urls.length === 0) {
    return c.json({ error: "No valid image pages provided." }, 400);
  }

  return c.json({ urls, keys });
});

// DELETE /api/orders/trade/stage-po-snapshots (Clean up unused staged PO snapshots on cancel)
ordersRoutes.delete("/stage-po-snapshots", async (c) => {
  if (!c.env.R2_BUCKET) return c.json({ ok: true, deleted: 0 });
  const body = await readJsonBody(c);
  const keys = Array.isArray(body.keys)
    ? body.keys.filter(
        (k): k is string =>
          typeof k === "string" && k.startsWith("orders/po-img/staging_")
      )
    : [];
  if (keys.length > 0) {
    await Promise.all(keys.map((k) => c.env.R2_BUCKET!.delete(k)));
  }
  return c.json({ ok: true, deleted: keys.length });
});

// GET /api/orders/po-image/:filename (Serve Retailer PO page snapshot from R2)
ordersRoutes.get("/po-image/:filename", async (c) => {
  if (!c.env.R2_BUCKET) return c.notFound();
  const filename = c.req.param("filename").replace(/[^a-zA-Z0-9._-]/g, "");
  const obj = await c.env.R2_BUCKET.get(`orders/po-img/${filename}`);
  if (!obj) return c.notFound();
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=31536000");
  headers.set("Access-Control-Allow-Origin", "*");
  return new Response(obj.body, { headers });
});

// POST /api/orders/million-r2/inv (Million Assistant uploads INV JSON .txt files to R2)
ordersRoutes.post("/million-r2/inv", async (c) => {
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "R2_BUCKET binding is not configured." }, 500);
  }
  const body = await readJsonBody(c);
  const rawEntries = Array.isArray(body.entries) ? (body.entries as MillionR2InvEntry[]) : [];
  const cleanEntries: MillionR2InvEntry[] = [];
  for (const e of rawEntries) {
    const po = String(e.po_number || "").trim();
    const invNum = String(e.inv_number || "").trim();
    if (!po || !invNum) continue;
    cleanEntries.push({
      po_number: po,
      inv_number: invNum,
      inv_date: e.inv_date || "",
      billing_address: String(e.billing_address || "").trim(),
      items: Array.isArray(e.items) ? e.items : [],
      totals: e.totals || {},
    });
  }

  const now = Date.now();
  for (const entry of cleanEntries) {
    const key = `million/inv/${sanitizeR2PoKey(entry.po_number)}.txt`;
    await c.env.R2_BUCKET.put(
      key,
      JSON.stringify({ ...entry, uploaded_at: now }, null, 2),
      { httpMetadata: { contentType: "text/plain; charset=utf-8" } }
    );
  }
  await c.env.R2_BUCKET.put(
    "million/inv/latest.txt",
    JSON.stringify({ uploaded_at: now, entries: cleanEntries }, null, 2),
    { httpMetadata: { contentType: "text/plain; charset=utf-8" } }
  );

  const settings = await getMillionSyncSettings(c.env);
  let autoSyncedCount = 0;
  if (settings.auto_sync_enabled && cleanEntries.length > 0) {
    const syncRes = await runMillionR2Sync(c.env, {
      poNumbers: cleanEntries.map((e) => e.po_number),
      actionBy: "Million Assistant (Auto)",
    });
    autoSyncedCount = syncRes.results.filter((r) => r.do_synced_now || r.inv_synced_now).length;
  }

  return c.json({
    success: true,
    count: cleanEntries.length,
    uploaded_at: now,
    auto_sync_enabled: settings.auto_sync_enabled,
    auto_synced_count: autoSyncedCount,
  });
});

// GET /api/orders/million-r2/inv (Read latest or PO-specific INV .txt from R2)
ordersRoutes.get("/million-r2/inv", async (c) => {
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "R2_BUCKET binding is not configured." }, 500);
  }
  const po = (c.req.query("po_number") || "").trim();
  const key = po ? `million/inv/${sanitizeR2PoKey(po)}.txt` : "million/inv/latest.txt";
  const obj = await c.env.R2_BUCKET.get(key);
  if (!obj) return c.json({ found: false, data: null });
  const text = await obj.text();
  try {
    return c.json({ found: true, data: JSON.parse(text) });
  } catch {
    return c.json({ found: true, data: text });
  }
});

function parsePackQty(val: unknown): number {
  if (typeof val === "number") return Number.isFinite(val) && val > 0 ? val : 0;
  const s = String(val ?? "").trim();
  if (!s) return 0;
  const m = s.match(/(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

async function loadBuyerListingPackMap(
  env: SupabaseEnv,
  buyerId: string | undefined
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!buyerId) return map;
  const sheets =
    (await supabaseQuery<Array<{ id?: string; buyer_id?: string | null; buyer_ids?: string[] }>>(
      env,
      "buyer_price_sheets"
    )) || [];
  for (const sh of sheets) {
    if (!sh.id) continue;
    const isMatch =
      sh.buyer_id === buyerId ||
      (Array.isArray(sh.buyer_ids) && sh.buyer_ids.includes(buyerId));
    if (!isMatch) continue;
    const items =
      (await supabaseQuery<Array<{ product_sku?: string; buyer_sku?: string; pack_size?: unknown }>>(
        env,
        "buyer_price_sheet_items",
        { filters: { sheet_id: sh.id }, limit: 1000 }
      )) || [];
    for (const item of items) {
      const pack = parsePackQty(item.pack_size);
      if (pack <= 0) continue;
      const pSku = String(item.product_sku || "").trim().toUpperCase();
      if (pSku && !map.has(pSku)) map.set(pSku, pack);
      const bSku = String(item.buyer_sku || "").trim().toUpperCase();
      if (bSku && !map.has(bSku)) map.set(bSku, pack);
    }
  }
  return map;
}

async function runMillionR2Sync(
  env: AppEnv["Bindings"],
  options: {
    actionBy?: string;
    docNumbers?: string[];
    poNumbers?: string[];
    invOnly?: boolean;
  } = {}
) {
  if (!env.R2_BUCKET) {
    throw new Error("R2_BUCKET binding is not configured.");
  }
  const actionBy = options.actionBy || "Operator";
  const filterDocs =
    Array.isArray(options.docNumbers) && options.docNumbers.length > 0
      ? new Set(options.docNumbers.map((v) => String(v || "").trim()).filter(Boolean))
      : null;
  const filterPoKeys =
    Array.isArray(options.poNumbers) && options.poNumbers.length > 0
      ? new Set(options.poNumbers.map((v) => sanitizeR2PoKey(String(v || ""))).filter(Boolean))
      : null;

  const rawParams: string[] = [];
  if (options.docNumbers && options.docNumbers.length > 0) {
    const cleanDocs = options.docNumbers
      .map((v) => String(v || "").trim().replace(/"/g, '\\"'))
      .filter(Boolean);
    if (cleanDocs.length > 0) {
      rawParams.push(`doc_number=in.(${cleanDocs.map((d) => `"${d}"`).join(",")})`);
    }
  } else if (options.poNumbers && options.poNumbers.length > 0) {
    const cleanPos = options.poNumbers
      .map((v) => String(v || "").trim().replace(/"/g, '\\"'))
      .filter(Boolean);
    if (cleanPos.length > 0) {
      rawParams.push(`po_number=in.(${cleanPos.map((p) => `"${p}"`).join(",")})`);
    }
  } else {
    rawParams.push(
      "or=(ref_document->>do_number.is.null,ref_document->>do_number.eq.,ref_document->>inv_number.is.null,ref_document->>inv_number.eq.,ref_document->>million_inv_number.is.null,ref_document->>million_inv_number.eq.)"
    );
  }

  const allB2b =
    (await supabaseQuery<OrderRecord[]>(env, "orders", {
      filters: { channel: "B2B" },
      rawParams,
      order: "create_date.desc",
      limit: rawParams.length > 0 && (options.docNumbers?.length || options.poNumbers?.length) ? 100 : 150,
    })) || [];

  const targetOrders = allB2b.filter((ord) => {
    if (filterDocs && filterDocs.size > 0 && !filterDocs.has(ord.doc_number)) {
      return false;
    }
    if (filterPoKeys && filterPoKeys.size > 0) {
      const poKey = sanitizeR2PoKey(ord.po_number || "");
      if (!poKey || !filterPoKeys.has(poKey)) return false;
    }
    if (options.invOnly) {
      return Boolean(ord.ref_document?.do_number) && !ord.ref_document?.million_inv_number;
    }
    return (
      !ord.ref_document?.do_number ||
      !ord.ref_document?.inv_number ||
      !ord.ref_document?.million_inv_number
    );
  });

  const buyerPackCache = new Map<string, Map<string, number>>();
  const getBuyerPackMap = async (buyerId: string | undefined) => {
    if (!buyerId) return new Map<string, number>();
    const existing = buyerPackCache.get(buyerId);
    if (existing) return existing;
    const loaded = await loadBuyerListingPackMap(env, buyerId);
    buyerPackCache.set(buyerId, loaded);
    return loaded;
  };

  const now = Date.now();
  const results: Array<{
    doc_number: string;
    po_number: string;
    has_do: boolean;
    has_inv: boolean;
    do_synced_now: boolean;
    inv_synced_now: boolean;
    do_number?: string;
    inv_number?: string;
    tally_ok?: boolean;
    tally_source?: "GDN" | "DO" | "PO";
    tally_mismatches?: string[];
    completed: boolean;
  }> = [];

  for (const ord of targetOrders) {
    const poKey = sanitizeR2PoKey(ord.po_number || "");
    if (!poKey) continue;

    let currentRef = { ...(ord.ref_document || {}) };
    let currentItems = {
      po_items: Array.isArray(ord.order_items?.po_items) ? ord.order_items.po_items : [],
      do_items: Array.isArray(ord.order_items?.do_items) ? ord.order_items.do_items : [],
      gdn_items: Array.isArray(ord.order_items?.gdn_items) ? ord.order_items.gdn_items : [],
    };
    let currentBuyer = { ...(ord.buyer_details || {}) };
    let currentInvoice = { ...(ord.final_invoice || {}) };
    let currentStatus = ord.status;
    const nextLogs = [...(Array.isArray(ord.logs) ? ord.logs : [])];

    let doSyncedNow = false;
    let invSyncedNow = false;
    let dirty = false;
    let tallyResult: { tally_ok: boolean; source: "GDN" | "DO" | "PO"; mismatches: string[] } | null = null;

    // 1. Check DO JSON in R2 if missing DO (skipped in invOnly mode)
    if (!options.invOnly && !currentRef.do_number) {
      const doObj = await env.R2_BUCKET.get(`million/do/${poKey}.txt`);
      if (doObj) {
        try {
          const parsedDo = JSON.parse(await doObj.text()) as MillionR2DoEntry;
          const doNum = String(parsedDo.do_number || "").trim();
          if (doNum) {
            currentRef.do_number = doNum;
            const parsedDoDate = parseDateToEpoch(parsedDo.do_date);
            if (parsedDoDate) {
              currentRef.do_date = parsedDoDate;
            }
            const buyerPackMap = await getBuyerPackMap(currentBuyer.buyer_id);
            const baseDoItems =
              currentItems.do_items.length > 0
                ? currentItems.do_items
                : currentItems.po_items.filter((it) => !it.exclude_from_do);
            currentItems.do_items = baseDoItems.map((it) => {
              const skuKey = (it.sku || "").trim().toUpperCase();
              if (skuKey) {
                const listingPack = buyerPackMap.get(skuKey);
                return listingPack ? { ...it, packing: listingPack } : it;
              }
              return { ...it, packing: Number(it.packing || 0) };
            });
            nextLogs.push({
              action: "Synced DO from Million",
              actionBy,
              remark: `DO Number: ${doNum}${parsedDo.do_date ? ` (${parsedDo.do_date})` : ""}`,
              timestamp: now,
            });
            doSyncedNow = true;
            dirty = true;
          }
        } catch {
          // Ignore malformed R2 text
        }
      }
    }

    // 2. Check INV JSON in R2 if DO exists and Million INV is missing
    if (currentRef.do_number && (!currentRef.inv_number || !currentRef.million_inv_number)) {
      const invObj = await env.R2_BUCKET.get(`million/inv/${poKey}.txt`);
      if (invObj) {
        try {
          const parsedInv = JSON.parse(await invObj.text()) as MillionR2InvEntry;
          const invNum = String(parsedInv.inv_number || "").trim();
          if (invNum) {
            const rawItems = Array.isArray(parsedInv.items) ? parsedInv.items : [];
            const mappedInvItems: OrderLineItem[] = rawItems.map((it) => ({
              sku: String(it.sku_code ?? it.sku ?? "").trim(),
              product_name: String(it.description ?? it.product_name ?? "").trim(),
              uom: "EA",
              unit_price: Number(it.unit_price) || 0,
              qty: Number(it.qty) || 0,
              tax_type:
                it.tax_code === "SR9i" || it.tax_code === "ZR" || it.tax_code === "SR9"
                  ? it.tax_code
                  : "SR9",
            }));

            const hasGdn = Boolean(currentRef.gdn_number) || currentItems.gdn_items.length > 0;
            const tallySource: "GDN" | "DO" | "PO" = hasGdn
              ? "GDN"
              : currentItems.do_items.length > 0
                ? "DO"
                : "PO";
            const targetList =
              tallySource === "GDN"
                ? currentItems.gdn_items
                : tallySource === "DO"
                  ? currentItems.do_items
                  : currentItems.po_items;

            tallyResult = computeInvTally(mappedInvItems, targetList, tallySource);

            currentRef.inv_number = invNum;
            currentRef.million_inv_number = invNum;
            currentRef.inv_tally_ok = tallyResult.tally_ok;
            currentRef.inv_tally_mismatches = tallyResult.mismatches;

            const parsedInvDate = parseDateToEpoch(parsedInv.inv_date) || now;
            const subtotal = Number(parsedInv.totals?.subtotal ?? 0);
            const taxAmount = Number(parsedInv.totals?.gst_amount ?? 0);
            const grandTotal = Number(parsedInv.totals?.grand_total ?? subtotal + taxAmount);

            currentInvoice = {
              inv_date: parsedInvDate,
              tax_type: mappedInvItems[0]?.tax_type || "SR9",
              items: mappedInvItems,
              total_taxable: Number(parsedInv.totals?.taxable_base ?? subtotal),
              total_zero_tax: 0,
              subtotal,
              tax_amount: taxAmount,
              total: grandTotal,
            };

            if (currentStatus === "Pending") {
              currentStatus = "In Progress";
            }

            nextLogs.push({
              action: "Synced INV from Million",
              actionBy,
              remark: tallyResult.tally_ok
                ? `Invoice ${invNum} synced & tallied with ${tallySource}`
                : `Invoice ${invNum} synced with ${tallySource} tally alert (${tallyResult.mismatches.length} mismatch)`,
              timestamp: now,
            });
            invSyncedNow = true;
            dirty = true;
          }
        } catch {
          // Ignore malformed R2 text
        }
      }
    }

    if (dirty) {
      await supabaseQuery<OrderRecord>(env, "orders", {
        method: "PATCH",
        filters: { doc_number: ord.doc_number },
        body: {
          status: currentStatus,
          ref_document: currentRef,
          order_items: currentItems,
          buyer_details: currentBuyer,
          final_invoice: currentInvoice,
          logs: nextLogs,
          updated_at: now,
        },
        single: true,
      });
    }

    const hasDo = Boolean(currentRef.do_number);
    const hasInv = Boolean(currentRef.inv_number && currentRef.million_inv_number);
    results.push({
      doc_number: ord.doc_number,
      po_number: ord.po_number,
      has_do: hasDo,
      has_inv: hasInv,
      do_synced_now: doSyncedNow,
      inv_synced_now: invSyncedNow,
      do_number: currentRef.do_number,
      inv_number: currentRef.million_inv_number || currentRef.inv_number,
      tally_ok: tallyResult?.tally_ok ?? currentRef.inv_tally_ok,
      tally_source: tallyResult?.source,
      tally_mismatches: tallyResult?.mismatches ?? currentRef.inv_tally_mismatches,
      completed: options.invOnly ? hasInv : hasDo && hasInv,
    });
  }

  const syncedPos = results
    .filter((r) => r.do_synced_now || r.inv_synced_now)
    .map((r) => r.po_number);
  if (syncedPos.length > 0) {
    await saveMillionSyncSettings(env, {
      last_synced_at: now,
      last_synced_pos: syncedPos,
    });
  }

  const remainingCount = results.filter((r) => !r.completed).length;
  return {
    results,
    remaining_count: remainingCount,
  };
}

// POST /api/orders/million-sync-poll (Sync pending B2B orders missing DO and/or INV from R2 .txt JSONs)
ordersRoutes.post("/million-sync-poll", async (c) => {
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "R2_BUCKET binding is not configured." }, 500);
  }
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";
  const docNumbers = Array.isArray(body.doc_numbers)
    ? body.doc_numbers.map((v) => String(v || "").trim()).filter(Boolean)
    : undefined;

  const invOnly = body.inv_only === true;

  const res = await runMillionR2Sync(c.env, { actionBy, docNumbers, invOnly });
  return c.json(res);
});

// POST /api/orders/trade/detect-po-pages (Lightweight OCR to map PO numbers -> 1-indexed page numbers for bulk Re-Attach PO's)
ordersRoutes.post("/detect-po-pages", async (c) => {
  const body = await readJsonBody(c);
  const pdf = typeof body.pdf === "string" ? body.pdf : "";
  const mimeType = typeof body.mime_type === "string" && body.mime_type ? body.mime_type : "application/pdf";

  if (!pdf) {
    return c.json({ error: "Missing PDF/image file data." }, 400);
  }

  const apiKey = await resolveGeminiApiKey(c.env);
  if (!apiKey) {
    return c.json({ error: "Gemini API key not configured in System Settings." }, 500);
  }

  const cleanBase64 = pdf.includes(",") ? pdf.split(",").pop() || "" : pdf;
  const prompt = `You are a Purchase Order (PO) page indexing assistant.
Analyze the attached document (PDF or image), which may contain ONE or MULTIPLE separate Purchase Orders across one or multiple pages.

Rules:
1. Identify EVERY distinct Purchase Order by its Purchase Order Number (e.g., PO No., P/O Number, Order No., Purchase Order #).
2. List all 1-indexed page numbers where each PO appears in "page_numbers". If a single PO spans multiple pages, merge all its page numbers under that single object.
3. If an image (single page) is attached, "page_numbers" is [1].
4. Return ONLY a valid JSON array matching this schema:
[
  {
    "purchase_order_number": "PO-123456",
    "page_numbers": [1]
  }
]`;

  const rawText = await callGeminiPoOcr(apiKey, prompt, cleanBase64, mimeType);
  const rawOrders = cleanAndParseJsonArray(rawText);

  const pos = rawOrders
    .map((item) => {
      const rec = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
      const poNumber = String(rec.purchase_order_number || "").trim();
      const pageNumbers = Array.isArray(rec.page_numbers)
        ? rec.page_numbers
            .map((n) => Number(n))
            .filter((n) => Number.isFinite(n) && n >= 1)
        : [];
      return {
        purchase_order_number: poNumber,
        page_numbers: pageNumbers,
      };
    })
    .filter((po) => po.purchase_order_number.length > 0);

  return c.json({ pos });
});

// POST /api/orders/parse-po (OCR single or multi-PO PDF & match buyer SKUs against Buyer Listing)
ordersRoutes.post("/parse-po", async (c) => {
  const body = await readJsonBody(c);
  const pdf = typeof body.pdf === "string" ? body.pdf : "";
  const mimeType = typeof body.mime_type === "string" && body.mime_type ? body.mime_type : "application/pdf";
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const buyerName = typeof body.buyer_name === "string" ? body.buyer_name.trim() : "";

  if (!pdf) {
    return c.json({ error: "Missing PDF file data." }, 400);
  }
  if (!buyerId) {
    return c.json({ error: "Buyer is required before reading PO." }, 400);
  }

  const apiKey = await resolveGeminiApiKey(c.env);
  if (!apiKey) {
    return c.json({ error: "Gemini API key not configured in System Settings." }, 500);
  }

  const cleanBase64 = pdf.includes(",") ? pdf.split(",").pop() || "" : pdf;
  const buyerContext = buyerName ? `The Purchase Order(s) belong to buyer: "${buyerName}".` : "";

  const prompt = `You are a high-precision Purchase Order (PO) OCR extraction assistant.
${buyerContext}
Analyze the attached PDF document, which may contain ONE or MULTIPLE separate Purchase Orders (across single or multiple pages).

Rules:
1. Identify EVERY distinct Purchase Order in the PDF by its Purchase Order Number (e.g., PO No., P/O Number, Order No., Purchase Order #).
2. If a single Purchase Order spans multiple pages (same Purchase Order Number), merge all of its line items under that single Purchase Order object.
3. If the PDF contains multiple different Purchase Orders, return one object per Purchase Order in the JSON array.
4. For each Purchase Order, extract ONLY:
   - "purchase_order_number": string (exact PO number)
   - "page_numbers": number[] (1-indexed page numbers where this PO appears)
   - "po_buyer_name": string (the Buyer / Customer / Company name printed on the PO header or Bill To / Buyer section, e.g. "NTUC FairPrice Co-operative Ltd", "Cold Storage Singapore", "Sheng Siong Supermarket"; return "" if not shown)
   - "delivery_to": string (the Deliver To / Ship To / Store / Outlet / Branch / DC name printed on the PO; return "" if not shown)
   - "delivery_address": string (the full street address & unit printed under Deliver To / Ship To; return "" if not shown)
   - "postal_code": string (the postal code printed in the delivery address, e.g. 6-digit Singapore postal code like "629883"; return "" if not shown)
   - "delivery_date": string (expected delivery date in YYYY-MM-DD format if printed on the PO; return "" if not shown)
   - "items": array of product line items. For each line item extract:
     - "buyer_sku": string (the buyer's Stock Code / Article Code / Item Code / Vendor Code / Internal Product Code printed on the PO line. Preserve leading zeros if present. Return "" if only a barcode exists.)
     - "ean13": string (product Barcode / EAN-13 / GTIN / UPC printed on the PO line. Return "" if none.)
     - "description": string (short item description from the PO line)
     - "qty": number (ordered quantity printed on the PO line as a pure number)
     - "uom": string (unit of measure printed on the PO line, e.g. "CT", "CTN", "CARTON", "CS", "CASE", "BOX", "EA", "EACH", "PCS", "UNIT". Return "" if not shown)
     - "packing": number (units per carton / pack count printed on the PO line or inside the item description/spec. Examples: "Packing: 12" -> 12; "12X400G" -> 12 (400G is net weight, NOT packing count); "24x330ml" -> 24; "6 X 1.5L" -> 6; "12/CTN" -> 12. Return 1 if single unit or not shown)
     - "total_amount": number (the line item total amount / extended amount for that item row as a pure number)
5. DO NOT extract PO grand total, subtotal, GST/tax, discount summary, or delivery fee lines as items.
6. Return ONLY a valid JSON array matching this schema:
[
  {
    "purchase_order_number": "PO-123456",
    "page_numbers": [1],
    "items": [
      {
        "buyer_sku": "1002345",
        "ean13": "8881234567890",
        "description": "Sample Product 250g",
        "qty": 1,
        "uom": "CTN",
        "packing": 12,
        "total_amount": 125.50
      }
    ]
  }
]`;

  const rawText = await callGeminiPoOcr(apiKey, prompt, cleanBase64, mimeType);
  const rawOrders = cleanAndParseJsonArray(rawText);

  // Fetch buyer sheets, sheet items, and catalog_products for matching
  const [allSheets, allProducts, buyerAddresses, buyerChains, allBuyers] = await Promise.all([
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "buyer_price_sheets"),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "catalog_products", { limit: 2000 }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "buyer_addresses", {
      filters: { buyer_id: buyerId, address_type: "delivery" },
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "buyer_chains", {
      filters: { buyer_id: buyerId },
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "buyer_registries"),
  ]);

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
    deliveryTo: string,
    deliveryAddress: string
  ): Record<string, unknown> | null => {
    const addrs = buyerAddresses || [];
    const targetPostal = normalizePostal(postalCode);
    if (targetPostal.length >= 5) {
      const byPostal = addrs.find((a) => normalizePostal(a.postal_code) === targetPostal);
      if (byPostal) return byPostal;
    }
    const targetTo = normalizeText(deliveryTo);
    if (targetTo.length >= 3) {
      const byName = addrs.find((a) => {
        const loc = normalizeText(a.location_name);
        const oid = normalizeText(a.outlet_id);
        return (
          (loc && (loc.includes(targetTo) || targetTo.includes(loc))) ||
          (oid && targetTo.includes(oid))
        );
      });
      if (byName) return byName;
    }
    const targetAddr = normalizeText(deliveryAddress);
    if (targetAddr.length >= 8) {
      const byAddr = addrs.find((a) => {
        const saved = normalizeText(a.address);
        return saved && (saved.includes(targetAddr) || targetAddr.includes(saved));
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

  let buyerListingItems: Array<Record<string, unknown>> = [];
  if (buyerSheetIds.length > 0) {
    buyerListingItems =
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "buyer_price_sheet_items", {
        filters: { sheet_id: `in.(${buyerSheetIds.join(",")})` },
      })) || [];
  }

  // Build product lookup maps
  const productBySku = new Map<string, Record<string, unknown>>();
  const productByBarcode = new Map<string, Record<string, unknown>>();
  const catalogProducts: Array<{
    sku: string;
    product_name: string;
    uom: string;
    pack_size: string;
    cost_price: number | null;
    market_price: number | null;
  }> = [];

  for (const p of allProducts || []) {
    const sku = String(p.sku || p.SKU || p.product_sku || "").trim();
    if (!sku) continue;
    const productName = String(
      p.display_name || p["Display Name"] || p.product_name || p["Product Name"] || p.name || ""
    ).trim();
    const uom = String(p.uom || p.UOM || "CTN").trim();
    const packSize = String(p.pack_size || p["Pack Size"] || p.pcs_per_ctn || "").trim();
    const rawLand = p.land_price ?? p.cost_price;
    const costPrice = rawLand != null && Number.isFinite(Number(rawLand)) ? Number(rawLand) : null;
    const marketPrice = p.market_price != null && Number.isFinite(Number(p.market_price)) ? Number(p.market_price) : null;

    productBySku.set(normalizeSkuKey(sku), p);
    catalogProducts.push({
      sku,
      product_name: productName,
      uom,
      pack_size: packSize,
      cost_price: costPrice,
      market_price: marketPrice,
    });

    for (const bcField of [p.single_barcode, p.carton_barcode, p.barcode, p.ean13]) {
      const bc = normalizeSkuKey(bcField);
      if (bc) {
        productByBarcode.set(bc, p);
        productByBarcode.set(stripLeadingZerosIfNumeric(bc), p);
      }
    }
  }
  catalogProducts.sort((a, b) => a.product_name.localeCompare(b.product_name));

  // Build buyer listing lookup maps scoped by chain (specific chain + All-Chains sheets, or all sheets if no chain)
  type ChainListingMaps = {
    listingByBuyerSku: Map<string, Record<string, unknown>>;
    listingByOurSku: Map<string, Record<string, unknown>>;
    activeBuyerSkusByOurSku: Map<string, string[]>;
  };
  const chainMapsCache = new Map<string, ChainListingMaps>();
  const getListingMapsForChain = (chainId: string): ChainListingMaps => {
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

    const listingByBuyerSku = new Map<string, Record<string, unknown>>();
    const listingByOurSku = new Map<string, Record<string, unknown>>();
    const activeBuyerSkusByOurSku = new Map<string, string[]>();

    for (const item of buyerListingItems) {
      const sid = String(item.sheet_id || "").trim();
      if (!allowedSheetIds.has(sid)) continue;
      const bSku = String(item.buyer_sku || "").trim();
      const ourSku = String(item.product_sku || "").trim();
      const isItemActive = String(item.status || "active").trim().toLowerCase() !== "delisted";
      if (bSku) {
        listingByBuyerSku.set(normalizeSkuKey(bSku), item);
        listingByBuyerSku.set(stripLeadingZerosIfNumeric(bSku), item);
      }
      if (ourSku) {
        const k = normalizeSkuKey(ourSku);
        if (isItemActive || !listingByOurSku.has(k)) {
          listingByOurSku.set(k, item);
        }
        if (isItemActive && bSku) {
          const list = activeBuyerSkusByOurSku.get(k) || [];
          if (!list.includes(bSku)) {
            list.push(bSku);
            activeBuyerSkusByOurSku.set(k, list);
          }
        }
      }
    }

    const built = { listingByBuyerSku, listingByOurSku, activeBuyerSkusByOurSku };
    chainMapsCache.set(cacheKey, built);
    return built;
  };

  // Merge split POs with identical purchase_order_number
  const mergedMap = new Map<
    string,
    {
      purchase_order_number: string;
      page_numbers: number[];
      po_buyer_name: string;
      buyer_mismatch: boolean;
      detected_buyer_id: string | null;
      detected_buyer_name: string | null;
      delivery_to: string;
      delivery_address: string;
      postal_code: string;
      delivery_date: string;
      matched_address_id: string | null;
      matched_chain_id: string | null;
      matched_chain_name: string | null;
      location_name: string;
      items: Array<Record<string, unknown>>;
    }
  >();

  const selectedBuyerRec = (allBuyers || []).find((b) => String(b.id || "") === buyerId);
  const selectedBuyerNameNorm = normalizeText(buyerName || selectedBuyerRec?.buyer_name || "");
  const selectedBuyerCodeNorm = normalizeText(selectedBuyerRec?.company_code || "");

  const detectBuyerMismatch = (poBuyerNameRaw: string) => {
    const poNorm = normalizeText(poBuyerNameRaw);
    if (!poNorm) {
      return { mismatch: false, detectedId: null, detectedName: null };
    }
    const matchesSelected =
      (selectedBuyerNameNorm.length >= 3 &&
        (poNorm.includes(selectedBuyerNameNorm) || selectedBuyerNameNorm.includes(poNorm))) ||
      (selectedBuyerCodeNorm.length >= 3 && poNorm.includes(selectedBuyerCodeNorm));
    if (matchesSelected) {
      return { mismatch: false, detectedId: buyerId, detectedName: poBuyerNameRaw };
    }
    // Check if po_buyer_name matches another buyer in buyers_db
    const otherBuyer = (allBuyers || []).find((b) => {
      if (String(b.id || "") === buyerId) return false;
      const bNorm = normalizeText(b.buyer_name);
      return bNorm.length >= 3 && (poNorm.includes(bNorm) || bNorm.includes(poNorm));
    });
    if (otherBuyer) {
      return {
        mismatch: true,
        detectedId: String(otherBuyer.id || ""),
        detectedName: String(otherBuyer.buyer_name || poBuyerNameRaw),
      };
    }
    // Even if not in buyers_db, if selected buyer name has no word overlap with PO buyer name, flag mismatch
    const selectedTokens = String(buyerName || selectedBuyerRec?.buyer_name || "")
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !["pte", "ltd", "sdn", "bhd", "singapore", "store"].includes(t));
    const poLower = poBuyerNameRaw.toLowerCase();
    const hasTokenOverlap = selectedTokens.some((tok) => poLower.includes(tok));
    return {
      mismatch: selectedTokens.length > 0 && !hasTokenOverlap,
      detectedId: null,
      detectedName: poBuyerNameRaw,
    };
  };

  rawOrders.forEach((rawPo, idx) => {
    const poObj = (rawPo && typeof rawPo === "object" ? rawPo : {}) as Record<string, unknown>;
    const poNum = String(
      poObj.purchase_order_number || poObj.po_number || poObj.poNumber || `UNKNOWN-PO-${idx + 1}`
    ).trim();
    const poKey = poNum.toUpperCase();
    const pages = Array.isArray(poObj.page_numbers)
      ? poObj.page_numbers.map((n) => Number(n)).filter((n) => Number.isFinite(n))
      : [idx + 1];
    const poBuyerName = String(poObj.po_buyer_name || "").trim();
    const deliveryTo = String(poObj.delivery_to || "").trim();
    const deliveryAddr = String(poObj.delivery_address || "").trim();
    const postalCode = String(poObj.postal_code || "").trim();
    const deliveryDate = String(poObj.delivery_date || "").trim();
    const rawItems = Array.isArray(poObj.items) ? poObj.items : [];

    if (!mergedMap.has(poKey)) {
      const matchedAddr = findMatchedAddress(postalCode, deliveryTo, deliveryAddr);
      const matchedChainId = matchedAddr ? String(matchedAddr.chain_id || "").trim() : "";
      const buyerCheck = detectBuyerMismatch(poBuyerName);
      mergedMap.set(poKey, {
        purchase_order_number: poNum,
        page_numbers: [],
        po_buyer_name: poBuyerName,
        buyer_mismatch: buyerCheck.mismatch,
        detected_buyer_id: buyerCheck.detectedId,
        detected_buyer_name: buyerCheck.detectedName,
        delivery_to: deliveryTo,
        delivery_address: matchedAddr
          ? String(matchedAddr.address || deliveryAddr).trim()
          : deliveryAddr,
        postal_code: matchedAddr
          ? String(matchedAddr.postal_code || postalCode).trim()
          : postalCode,
        delivery_date: deliveryDate,
        matched_address_id: matchedAddr ? String(matchedAddr.id || "") : null,
        matched_chain_id: matchedChainId || null,
        matched_chain_name: matchedChainId ? chainNameById.get(matchedChainId) || null : null,
        location_name: matchedAddr
          ? String(matchedAddr.location_name || deliveryTo).trim()
          : deliveryTo,
        items: [],
      });
    }
    const targetPo = mergedMap.get(poKey)!;
    const { listingByBuyerSku, listingByOurSku, activeBuyerSkusByOurSku } = getListingMapsForChain(
      targetPo.matched_chain_id || ""
    );
    for (const pg of pages) {
      if (!targetPo.page_numbers.includes(pg)) targetPo.page_numbers.push(pg);
    }

    for (const rawIt of rawItems) {
      const it = (rawIt && typeof rawIt === "object" ? rawIt : {}) as Record<string, unknown>;
      const buyerSku = String(it.buyer_sku || "").trim();
      const ean13 = String(it.ean13 || "").trim();
      const description = String(it.description || "").trim();
      const rawQty = parsePositiveNumber(it.qty) || 1;
      const rawUom = String(it.uom || "").trim().toUpperCase();
      const ocrPacking = parsePositiveNumber(it.packing);
      const totalAmount = Number(it.total_amount) || 0;

      // Match buyer_sku -> buyer_price_sheet_items, fallback ean13 -> products_db -> listing
      let matchedListing =
        (buyerSku
          ? listingByBuyerSku.get(normalizeSkuKey(buyerSku)) ||
            listingByBuyerSku.get(stripLeadingZerosIfNumeric(buyerSku))
          : undefined) || undefined;
      let matchedVia: "buyer_sku" | "ean13_listing" | "ean13_product" | undefined = matchedListing
        ? "buyer_sku"
        : undefined;
      let matchedProduct: Record<string, unknown> | undefined;

      if (!matchedListing && ean13) {
        const barcodeProd =
          productByBarcode.get(normalizeSkuKey(ean13)) ||
          productByBarcode.get(stripLeadingZerosIfNumeric(ean13));
        if (barcodeProd) {
          const pSku = String(barcodeProd.sku || barcodeProd.SKU || "").trim();
          const listingMatch = listingByOurSku.get(normalizeSkuKey(pSku));
          if (listingMatch) {
            matchedListing = listingMatch;
            matchedProduct = barcodeProd;
            matchedVia = "ean13_listing";
          }
        }
      }

      const sku = matchedListing
        ? String(matchedListing.product_sku || "").trim()
        : null;

      if (sku && !matchedProduct) {
        matchedProduct = productBySku.get(normalizeSkuKey(sku));
      }

      const productName = matchedListing
        ? String(matchedListing.product_name || description).trim()
        : matchedProduct
          ? String(
              matchedProduct.display_name ||
                matchedProduct["Display Name"] ||
                matchedProduct.product_name ||
                description
            ).trim()
          : description;

      // Resolve packing count across different PO UOM/packing formats (e.g. 10X200G -> 10)
      const uomPack = extractPackFromUom(rawUom);
      const descPack = extractPackCountFromDescription(description);
      const listingPack = matchedListing ? parsePositiveNumber(matchedListing.pack_size) : 0;
      const prodPack = matchedProduct
        ? parsePositiveNumber(matchedProduct.pack_size || matchedProduct["Pack Size"] || matchedProduct.pcs_per_ctn)
        : 0;
      const effectivePacking =
        uomPack > 1
          ? uomPack
          : ocrPacking > 1
            ? ocrPacking
            : descPack > 1
              ? descPack
              : listingPack > 1
                ? listingPack
                : prodPack > 1
                  ? prodPack
                  : 1;

      const isCartonUom = CARTON_UOM_REGEX.test(rawUom) || uomPack > 1;
      const isDelisted =
        Boolean(matchedListing) &&
        String(matchedListing?.status || "active").trim().toLowerCase() === "delisted";

      const effectiveRawQty = isDelisted ? 0 : rawQty;
      const convertedQty = isDelisted
        ? 0
        : isCartonUom && effectivePacking > 1
          ? rawQty * effectivePacking
          : rawQty;
      const computedUnitPrice =
        convertedQty > 0 && totalAmount > 0
          ? Number((totalAmount / convertedQty).toFixed(4))
          : matchedListing && matchedListing.buyer_price != null
            ? Number(matchedListing.buyer_price)
            : 0;

      const activeBuyerSkus = sku
        ? activeBuyerSkusByOurSku.get(normalizeSkuKey(sku)) || []
        : [];
      const delistedRemark =
        activeBuyerSkus.length > 0
          ? `Wrong Stock Code (Re-Order: ${activeBuyerSkus.join(" / ")})`
          : "Delisted / Discontinued";

      targetPo.items.push({
        buyer_sku: buyerSku,
        ean13,
        description,
        raw_qty: effectiveRawQty,
        raw_uom: rawUom || (isCartonUom ? "CTN" : "EA"),
        packing: effectivePacking,
        qty: convertedQty,
        is_carton_converted: !isDelisted && isCartonUom && effectivePacking > 1,
        total_amount: isDelisted ? 0 : totalAmount,
        matched: Boolean(sku),
        matched_via: matchedVia,
        sku,
        product_name: productName,
        unit_price: computedUnitPrice,
        exclude_from_do: false,
        ...(isDelisted
          ? { is_delisted: true, remark: delistedRemark }
          : {}),
      });
    }
  });

  const mergedPos = Array.from(mergedMap.values());
  const extractedPoNumbers = mergedPos.map((p) => p.purchase_order_number).filter(Boolean);
  const existingPoSet = new Set<string>();
  if (extractedPoNumbers.length > 0) {
    const existingRows =
      (await supabaseQuery<
        Array<{ po_number: string; status?: string; buyer_details?: Record<string, unknown> }>
      >(c.env, "orders", {
        select: "po_number,status,buyer_details",
        filters: { po_number: `in.(${extractedPoNumbers.map((n) => `"${n.replace(/"/g, "")}"`).join(",")})` },
      })) || [];
    const targetBuyerName = buyerName || selectedBuyerRec?.buyer_name || "";
    for (const row of existingRows) {
      if (
        row.po_number &&
        isSameBuyerForDuplicatePo(row, buyerId, targetBuyerName)
      ) {
        existingPoSet.add(row.po_number.trim().toUpperCase());
      }
    }
  }

  return c.json({
    pos: mergedPos.map((p) => ({
      ...p,
      already_exists: existingPoSet.has(p.purchase_order_number.trim().toUpperCase()),
    })),
    catalog_products: catalogProducts,
    has_listing_sheet: buyerSheetIds.length > 0,
    sheet_count: buyerSheetIds.length,
  });
});

function isSameBuyerForDuplicatePo(
  existing: { status?: string; buyer_details?: Record<string, unknown> | null },
  targetBuyerId?: string | null,
  targetBuyerName?: string | null
): boolean {
  if (String(existing.status || "").trim().toLowerCase() === "deleted") {
    return false;
  }
  const exBd = (existing.buyer_details || {}) as Record<string, unknown>;
  const exId = String(exBd.buyer_id || "").trim();
  const inId = String(targetBuyerId || "").trim();
  if (exId && inId) {
    return exId === inId;
  }
  const exName = String(exBd.buyer_name || "").trim().toLowerCase();
  const inName = String(targetBuyerName || "").trim().toLowerCase();
  if (exName && inName) {
    return exName === inName;
  }
  return !exId && !inId && !exName && !inName;
}

// POST /api/orders/batch-po (Register 1 or multiple drafted POs from Upload PO)
ordersRoutes.post("/batch-po", async (c) => {
  const body = await readJsonBody(c);
  const posInput = Array.isArray(body.orders) ? body.orders : [];
  const createdBy =
    typeof body.created_by === "string" && body.created_by ? body.created_by : "Operator";

  if (posInput.length === 0) {
    return c.json({ error: "No Purchase Orders provided." }, 400);
  }

  const createdOrders: OrderRecord[] = [];
  const errors: Array<{ po_number: string; error: string }> = [];

  for (const rawOrder of posInput) {
    const rec = (rawOrder && typeof rawOrder === "object" ? rawOrder : {}) as Record<string, unknown>;
    const poNumber = typeof rec.po_number === "string" ? rec.po_number.trim() : "";
    if (!poNumber) {
      errors.push({ po_number: "(blank)", error: "Purchase Order number is required." });
      continue;
    }

    const buyerDetails =
      rec.buyer_details && typeof rec.buyer_details === "object"
        ? (rec.buyer_details as OrderRecord["buyer_details"])
        : {};

    const existingRows =
      (await supabaseQuery<OrderRecord[]>(c.env, "orders", {
        select: "doc_number,po_number,status,buyer_details",
        filters: { po_number: poNumber },
      })) || [];
    const duplicateForBuyer = existingRows.find((r) =>
      isSameBuyerForDuplicatePo(
        r as unknown as { status?: string; buyer_details?: Record<string, unknown> },
        buyerDetails?.buyer_id,
        buyerDetails?.buyer_name
      )
    );
    if (duplicateForBuyer) {
      const buyerLabel = buyerDetails?.buyer_name ? ` for ${buyerDetails.buyer_name}` : "";
      errors.push({ po_number: poNumber, error: `PO "${poNumber}" already exists${buyerLabel}.` });
      continue;
    }

    const now = Date.now();
    const docNumber = await generateRunningDocNumber(c.env);
    const deliveryDate =
      typeof rec.delivery_date === "number"
        ? rec.delivery_date
        : now + 4 * 24 * 60 * 60 * 1000;
    const poItems = Array.isArray(rec.po_items) ? (rec.po_items as OrderLineItem[]) : [];
    const poSnapshotUrls = Array.isArray(rec.po_snapshot_urls)
      ? rec.po_snapshot_urls.filter((u): u is string => typeof u === "string" && u.trim().length > 0)
      : [];

    const record: OrderRecord = {
      doc_number: docNumber,
      po_number: poNumber,
      channel: "B2B",
      source: "upload_po",
      status: "Pending",
      create_date: now,
      delivery_date: deliveryDate,
      buyer_details: buyerDetails,
      order_items: {
        po_items: poItems,
        do_items: poItems.filter((it) => !it.exclude_from_do),
        gdn_items: [],
      },
      ref_document: poSnapshotUrls.length > 0 ? { po_snapshot_urls: poSnapshotUrls } : {},
      final_invoice: {},
      issue_remark: "",
      lat_lng: await resolveBuyerAddressLatLng(c.env, buyerDetails),
      logs: [
        {
          action: "PO Uploaded",
          actionBy: createdBy,
          remark: `Registered via PO Reader as ${poNumber} (${docNumber})`,
          timestamp: now,
        },
      ],
      created_by: createdBy,
      updated_at: now,
    };

    const inserted = await supabaseQuery<OrderRecord>(c.env, "orders", {
      method: "POST",
      body: record,
      single: true,
    });
    createdOrders.push(inserted || record);
  }

  if (createdOrders.length > 0) {
    await Promise.all([
      invalidateTableCache(c.env, "orders_delivery_300"),
      invalidateTableCache(c.env, "orders_fulfillment_hydrated"),
      invalidateKvKeys(c.env, ["orders_pending_counts_v1"]),
    ]);
  }

  const topError =
    createdOrders.length === 0 && errors.length > 0
      ? errors.map((e) => e.error).filter(Boolean).join(" ")
      : undefined;

  return c.json(
    {
      ...(topError ? { error: topError } : {}),
      orders: createdOrders,
      errors,
    },
    createdOrders.length > 0 ? 201 : 400
  );
});

// GET /api/orders/pending-counts (Lightweight counts for sidebar menu & Pending tabs)
ordersRoutes.get("/pending-counts", async (c) => {
  const counts = await cachedKvValue(c.env, "orders_pending_counts_v1", 60, async () => {
    const [
      b2bPendingRes,
      b2bIssueRes,
      mfPendingRes,
      consPendingRes,
      tiktokPendingCount,
    ] = await Promise.all([
      supabasePagedQuery<{ doc_number: string }>(c.env, "orders_delivery", {
        select: "doc_number",
        filters: { channel: "B2B", status: "Pending" },
        limit: 1,
      }),
      supabasePagedQuery<{ doc_number: string }>(c.env, "orders_delivery", {
        select: "doc_number",
        filters: { channel: "B2B", status: "Issue" },
        limit: 1,
      }),
      supabasePagedQuery<{ id: string }>(c.env, "orders_fulfillment", {
        select: "id",
        rawParams: [
          "fulfillment_status=neq.Delivered",
          "fulfillment_status=neq.Collected",
          "fulfillment_status=neq.Cancelled",
        ],
        limit: 1,
      }),
      supabasePagedQuery<{ id: string }>(c.env, "orders_consignment", {
        select: "id",
        filters: { status: "Pending" },
        limit: 1,
      }),
      getTiktokPendingCount(c.env).catch(() => 0),
    ]);

    return {
      b2b_pending: b2bPendingRes.total,
      b2b_issue: b2bIssueRes.total,
      manage_pending: mfPendingRes.total,
      tiktok_pending: tiktokPendingCount,
      consignment_pending: consPendingRes.total,
    };
  });

  return c.json(counts);
});

// GET /api/orders?channel=B2B&status=Pending&search=...&page=1&limit=10
ordersRoutes.get("/", async (c) => {
  const channel = c.req.query("channel");
  const status = c.req.query("status");
  const fulfillmentTab = c.req.query("fulfillment_tab");
  const deliveryFilter = (c.req.query("delivery_filter") || "all").trim().toLowerCase();
  const stageFilter = (c.req.query("stage_filter") || "all").trim().toLowerCase();
  const search = (c.req.query("search") || "").trim();
  const markSearchMatch = search.match(/^([a-zA-Z]+)\.$/);
  const targetMark = markSearchMatch ? markSearchMatch[1].toUpperCase() : "";
  const page = Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(c.req.query("limit") || "10", 10) || 10));
  const offset = (page - 1) * limit;

  const filters: Record<string, string> = {};
  if (channel && !channel.includes(",")) filters.channel = channel;
  if (status && status !== "All") filters.status = status;

  const rawParams: string[] = [];
  if (channel && channel.includes(",")) {
    const parts = channel.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) rawParams.push(`channel=in.(${parts.join(",")})`);
  }
  if (status !== "Deleted") {
    rawParams.push("status=neq.Deleted");
  }
  if (fulfillmentTab === "Pending" || fulfillmentTab === "Delivered") {
    rawParams.push("ref_document->>do_number=neq.");
    if (channel === "B2B") {
      rawParams.push("ref_document->>inv_number=neq.");
    } else {
      rawParams.push("or=(channel.eq.B2C,ref_document->>inv_number.neq.)");
    }
    if (fulfillmentTab === "Delivered") {
      rawParams.push("status=eq.Complete");
      const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
      rawParams.push(`updated_at=gte.${fourteenDaysAgo}`);
    } else {
      rawParams.push("status=neq.Complete");
      rawParams.push("status=neq.Cancelled");
    }
  }
  if (search && !(targetMark && (fulfillmentTab === "Pending" || fulfillmentTab === "Delivered"))) {
    const safe = search.replace(/[,()*]/g, " ").trim();
    if (safe) {
      const pattern = `*${safe}*`;
      const orExpr = [
        `po_number.ilike.${pattern}`,
        `doc_number.ilike.${pattern}`,
        `buyer_details->>buyer_name.ilike.${pattern}`,
        `buyer_details->>location_name.ilike.${pattern}`,
        `ref_document->>do_number.ilike.${pattern}`,
        `ref_document->>gdn_number.ilike.${pattern}`,
        `ref_document->>inv_number.ilike.${pattern}`,
      ].join(",");
      rawParams.push(`or=(${encodeURIComponent(orExpr)})`);
    }
  }

  const orderBy =
    fulfillmentTab === "Pending"
      ? "create_date.asc"
      : fulfillmentTab === "Delivered"
      ? "updated_at.desc"
      : "create_date.desc";

  const orderListSelect =
    "doc_number,po_number,channel,source,status,create_date,delivery_date,updated_at,fulfillment_status,fulfillment_type,last_handled_by,lat_lng,buyer_details,order_items,ref_document,pod_details,final_invoice,issue_remark,created_by";

  if (fulfillmentTab === "Pending" || fulfillmentTab === "Delivered") {
    const fourteenDaysAgo = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const mfFetchLimit = search ? 200 : Math.min(250, Math.max(50, (offset + limit) * 2));
    const [b2bRowsRaw, nonSalesRowsRaw, consRowsRaw, mfRowsRaw] = await Promise.all([
      supabaseQuery<OrderRecord[]>(c.env, "orders_delivery", {
        select: orderListSelect,
        filters: Object.keys(filters).length > 0 ? filters : undefined,
        rawParams: rawParams.length > 0 ? rawParams : undefined,
        order: orderBy,
        limit: mfFetchLimit,
      }),
      Promise.resolve([] as OrderNonSalesRecord[]),
      supabaseQuery<ConsignmentOrderRecord[]>(c.env, "orders_consignment", {
        rawParams: [
          "supplier_id=eq.HSG",
          fulfillmentTab === "Delivered"
            ? `status=in.(Delivered,Collected)&updated_at=gte.${fourteenDaysAgo}`
            : "status=eq.In Progress",
        ],
        order: fulfillmentTab === "Pending" ? "created_at.asc" : "updated_at.desc",
        limit: mfFetchLimit,
      }),
      supabaseQuery<
        Array<{
          id: string;
          delivery_order_id?: string | null;
          consignment_order_id?: string | null;
          fulfillment_status?: string;
          fulfillment_type?: string;
          deliver_method?: string;
          mark_group?: string;
          appointment_at?: number | null;
          last_hand?: string;
          receiver_name?: string;
          delivery_address?: string;
          postal_code?: string;
          lat_lng?: string;
          pod_details?: Record<string, unknown>;
          logs?: Array<Record<string, unknown>>;
        }>
      >(c.env, "orders_fulfillment", {
        select:
          "id,delivery_order_id,consignment_order_id,fulfillment_status,fulfillment_type,deliver_method,mark_group,appointment_at,last_hand,receiver_name,delivery_address,postal_code,lat_lng,pod_details,logs",
        filters: { type: "Deliver" },
        limit: 500,
      }),
    ]);

    const mapNonSalesToOrder = (r: OrderNonSalesRecord): OrderRecord => ({
      doc_number: r.do_number,
      channel: "Non-Sales",
      source: "non_sales",
      po_number: r.purpose || "Non-Sales",
      status: r.status === "Delivered" ? "Completed" : "In Progress",
      create_date: r.created_at,
      delivery_date: r.created_at,
      updated_at: r.updated_at || r.created_at,
      fulfillment_status: r.status || "Ready to Pick",
      fulfillment_type: r.fulfillment_type || "Normal",
      last_handled_by: r.driver_name || r.picker_name || "",
      lat_lng: "",
      buyer_details: {
        buyer_name: r.recipient_name,
        chain_name: r.recipient_name,
        location_name:
          r.delivery_address === "Self-Pickup"
            ? r.recipient_phone
              ? `${r.recipient_phone} (Self-Pickup)`
              : "Self-Pickup"
            : r.delivery_address || r.recipient_phone || "",
        delivery_address: r.delivery_address,
        postal_code: r.postal_code,
      },
      order_items: {
        po_items: [],
        do_items: (Array.isArray(r.items) ? r.items : []).map((it) => ({
          sku: it.sku,
          product_name: it.product_name,
          uom: it.uom,
          unit_price: 0,
          qty: Number(it.qty) || 0,
          packing: 1,
        })),
        gdn_items: [],
      },
      ref_document: {
        do_number: r.do_number,
        do_date: r.created_at,
        do_img_url: r.do_snapshot_url || "",
        appointment_at: r.appointment_at || undefined,
        deliver_method: r.delivery_address === "Self-Pickup" ? "Self Pickup" : "Company Delivery",
      },
      pod_details: {
        delivered_at: r.delivered_at || undefined,
        signed_paper_img: r.delivery_proof_url || undefined,
        supporting_images: r.picking_proof_url ? [r.picking_proof_url] : [],
      },
      final_invoice: { subtotal: 0, tax_amount: 0, total: 0 },
      logs: Array.isArray(r.logs) ? r.logs : [],
      created_by: r.created_by || "Admin",
    });

    const qLower = search.toLowerCase();
    const mappedNs = (nonSalesRowsRaw || [])
      .map(mapNonSalesToOrder)
      .filter((o) => {
        if (!qLower) return true;
        const hay = [
          o.doc_number,
          o.po_number,
          o.buyer_details?.buyer_name,
          o.buyer_details?.chain_name,
          o.buyer_details?.location_name,
          o.buyer_details?.delivery_address,
          o.ref_document?.do_number,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(qLower);
      });

    const consList = consRowsRaw || [];
    const chainNameByOutletId = new Map<string, string>();
    if (consList.length > 0) {
      const [addrRows, chainRows] = await Promise.all([
        supabaseQuery<Array<{ id: string; chain_id?: string | null }>>(c.env, "buyer_addresses", {
          select: "id,chain_id",
          limit: 5000,
        }),
        supabaseQuery<Array<{ id: string; chain_name?: string | null }>>(c.env, "buyer_chains", {
          select: "id,chain_name",
          limit: 2000,
        }),
      ]);
      const chainById = new Map<string, string>();
      for (const ch of chainRows || []) {
        if (ch.id && ch.chain_name) chainById.set(ch.id, String(ch.chain_name).trim());
      }
      for (const a of addrRows || []) {
        if (a.id && a.chain_id) {
          const cname = chainById.get(a.chain_id);
          if (cname) chainNameByOutletId.set(a.id, cname);
        }
      }
    }

    const mapConsignmentToOrder = (r: ConsignmentOrderRecord): OrderRecord => {
      const ref = (r.ref_document || {}) as Record<string, unknown>;
      const refFulfillmentStatus = String(ref.fulfillment_status || r.fulfillment_status || "Pending Fulfillment");
      const refDoNumber = String(ref.do_number || `DO-${r.doc_number}`);
      const isDone = r.status === "Delivered" || r.status === "Collected" || refFulfillmentStatus === "Delivered";
      const isReturn = r.order_type === "COR";
      const refGdnNumber = String(
        ref.gdn_number || r.gdn_number || (isDone && !isReturn ? `GDN-${refDoNumber}` : "")
      );
      const refGrtnNumber = String(
        ref.grtn_number || r.grtn_number || (isDone && isReturn ? `GRTN-${r.doc_number}` : "")
      );
      const refDeliveredAt = Number(ref.delivered_at || r.delivered_at || 0) || undefined;
      const refDriver = String(ref.driver_name || r.driver_name || ref.picked_by || r.picked_by || "");
      const resolvedChainName =
        String((r as unknown as Record<string, unknown>).chain_name || "").trim() ||
        (r.outlet_id ? chainNameByOutletId.get(r.outlet_id) || "" : "");
      const mappedDoItems = (Array.isArray(r.items) ? r.items : []).map((it) => ({
        sku: it.sku,
        stock_number: (it as unknown as Record<string, unknown>).stock_number as string | undefined,
        barcode: (it as unknown as Record<string, unknown>).barcode as string | undefined,
        buyer_sku: it.buyer_sku || "",
        product_name: it.product_name,
        uom: it.uom || "EA",
        unit_price: 0,
        qty: Number(it.qty) || 0,
        packing: Number(it.packing) || 1,
      }));
      return {
        doc_number: r.doc_number,
        channel: isReturn ? "Consignment Return" : "Consignment",
        source: "consignment",
        po_number: r.doc_number,
        status: isDone ? "Completed" : "Approved",
        create_date: r.created_at,
        delivery_date: r.created_at,
        updated_at: r.updated_at || r.created_at,
        fulfillment_status: isDone ? "Delivered" : refFulfillmentStatus,
        fulfillment_type: "Normal",
        last_handled_by: refDriver,
        lat_lng: "",
        buyer_details: {
          buyer_id: r.buyer_id,
          address_id: r.outlet_id || undefined,
          buyer_name: r.buyer_name,
          chain_name: resolvedChainName,
          location_name: r.outlet_name || r.delivery_address || "",
          delivery_address: r.delivery_address || "",
          postal_code: r.postal_code || "",
        },
        order_items: {
          po_items: mappedDoItems,
          do_items: mappedDoItems,
          gdn_items: [],
        },
        ref_document: {
          do_number: refDoNumber,
          ...(refGdnNumber ? { gdn_number: refGdnNumber } : {}),
          ...(refGrtnNumber ? { grtn_number: refGrtnNumber } : {}),
          do_date: r.created_at,
          deliver_method: "Company Delivery",
        },
        pod_details: {
          delivered_at: refDeliveredAt,
        },
        final_invoice: { subtotal: 0, tax_amount: 0, total: 0 },
        logs: [],
        created_by: r.created_by || "Admin",
      };
    };

    const mappedCons = (consRowsRaw || [])
      .map(mapConsignmentToOrder)
      .filter((o) => {
        if (!qLower) return true;
        const hay = [
          o.doc_number,
          o.po_number,
          o.buyer_details?.buyer_name,
          o.buyer_details?.location_name,
          o.buyer_details?.delivery_address,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return hay.includes(qLower);
      });

    const mfByDeliveryId = new Map<string, NonNullable<typeof mfRowsRaw>[number]>();
    const mfByConsId = new Map<string, NonNullable<typeof mfRowsRaw>[number]>();
    for (const mf of mfRowsRaw || []) {
      if (mf.delivery_order_id) mfByDeliveryId.set(mf.delivery_order_id, mf);
      if (mf.consignment_order_id) mfByConsId.set(mf.consignment_order_id, mf);
    }

    const enrichedB2b = (b2bRowsRaw || []).map((o) => {
      const mf = mfByDeliveryId.get(o.doc_number);
      if (!mf) return o;
      const combinedLogs = [
        ...(Array.isArray(o.logs) ? o.logs : []),
        ...(Array.isArray(mf.logs) ? (mf.logs as OrderRecord["logs"]) : []),
      ].sort((a, b) => Number(a?.timestamp || 0) - Number(b?.timestamp || 0));
      return {
        ...o,
        mark_group: mf.mark_group || "",
        lat_lng: mf.lat_lng || o.lat_lng || "",
        fulfillment_status: (mf.fulfillment_status as OrderRecord["fulfillment_status"]) || o.fulfillment_status,
        fulfillment_type: (mf.fulfillment_type as OrderRecord["fulfillment_type"]) || o.fulfillment_type,
        last_handled_by: mf.last_hand || o.last_handled_by,
        pod_details: {
          ...(o.pod_details || {}),
          ...(mf.pod_details || {}),
        },
        logs: combinedLogs,
        buyer_details: {
          ...(o.buyer_details || {}),
          ...(mf.receiver_name ? { location_name: mf.receiver_name } : {}),
          ...(mf.delivery_address ? { delivery_address: mf.delivery_address } : {}),
          ...(mf.postal_code ? { postal_code: mf.postal_code } : {}),
        },
        ref_document: {
          ...(o.ref_document || {}),
          ...(mf.deliver_method ? { deliver_method: mf.deliver_method as NonNullable<OrderRecord["ref_document"]>["deliver_method"] } : {}),
          ...(mf.appointment_at != null ? { appointment_at: mf.appointment_at } : {}),
        },
      };
    });

    const enrichedCons = mappedCons.map((o) => {
      const mf = mfByConsId.get(o.doc_number);
      if (!mf) return o;
      const combinedLogs = [
        ...(Array.isArray(o.logs) ? o.logs : []),
        ...(Array.isArray(mf.logs) ? (mf.logs as OrderRecord["logs"]) : []),
      ].sort((a, b) => Number(a?.timestamp || 0) - Number(b?.timestamp || 0));
      return {
        ...o,
        mark_group: mf.mark_group || "",
        lat_lng: mf.lat_lng || o.lat_lng || "",
        fulfillment_status: (mf.fulfillment_status as OrderRecord["fulfillment_status"]) || o.fulfillment_status,
        fulfillment_type: (mf.fulfillment_type as OrderRecord["fulfillment_type"]) || o.fulfillment_type,
        last_handled_by: mf.last_hand || o.last_handled_by,
        pod_details: {
          ...(o.pod_details || {}),
          ...(mf.pod_details || {}),
        },
        logs: combinedLogs,
        buyer_details: {
          ...(o.buyer_details || {}),
          ...(mf.receiver_name ? { location_name: mf.receiver_name } : {}),
          ...(mf.delivery_address ? { delivery_address: mf.delivery_address } : {}),
          ...(mf.postal_code ? { postal_code: mf.postal_code } : {}),
        },
        ref_document: {
          ...(o.ref_document || {}),
          ...(mf.deliver_method ? { deliver_method: mf.deliver_method as NonNullable<OrderRecord["ref_document"]>["deliver_method"] } : {}),
          ...(mf.appointment_at != null ? { appointment_at: mf.appointment_at } : {}),
        },
      };
    });

    const combinedAll = [...enrichedB2b, ...mappedNs, ...enrichedCons]
      .filter((o) => {
        if (fulfillmentTab !== "Pending") return true;
        const fs = String(o.fulfillment_status || "").trim();
        return fs !== "Delivered" && fs !== "Collected" && fs !== "Cancelled";
      })
      .sort((a, b) => {
        if (fulfillmentTab === "Pending") {
          const da = a.delivery_date || a.create_date || 0;
          const db = b.delivery_date || b.create_date || 0;
          if (da !== db) return da - db;
          return (a.create_date || 0) - (b.create_date || 0);
        }
        return (b.updated_at || b.create_date || 0) - (a.updated_at || a.create_date || 0);
      });

    const DISPATCH_ALPHA = "ABCDEFGHIJKLMNOPQSTUVWXYZ";
    const indexToAlphaMark = (idx: number) => {
      const safe = Math.max(0, idx);
      const repeat = Math.floor(safe / DISPATCH_ALPHA.length) + 1;
      return DISPATCH_ALPHA[safe % DISPATCH_ALPHA.length].repeat(repeat);
    };

    const sgNow = new Date(Date.now() + 8 * 3600 * 1000);
    const sgTodayStartMs =
      Date.UTC(sgNow.getUTCFullYear(), sgNow.getUTCMonth(), sgNow.getUTCDate()) - 8 * 3600 * 1000;
    const sgTodayEndMs = sgTodayStartMs + 24 * 3600 * 1000 - 1;

    let combined = targetMark
      ? combinedAll
          .map((o, idx) => {
            const resolvedMark =
              String(o.mark_group || "").trim().toUpperCase() || indexToAlphaMark(idx);
            return { ...o, mark_group: resolvedMark };
          })
          .filter((o) => String(o.mark_group || "").toUpperCase() === targetMark)
      : combinedAll;

    if (fulfillmentTab === "Pending" && (deliveryFilter === "due_today" || deliveryFilter === "upcoming")) {
      combined = combined.filter((o) => {
        const d = o.delivery_date || o.create_date || 0;
        return deliveryFilter === "due_today" ? d <= sgTodayEndMs : d > sgTodayEndMs;
      });
    }

    if (fulfillmentTab === "Pending" && stageFilter !== "all") {
      combined = combined.filter((o) => {
        const st = String(o.fulfillment_status || "Ready to Pick").trim();
        if (stageFilter === "picking") {
          return st === "Ready to Pick" || st === "Picking";
        }
        if (stageFilter === "ready_to_delivery") {
          return st === "Ready to Delivery";
        }
        if (stageFilter === "out_for_delivery") {
          return st === "Loaded" || st === "Out for Delivery";
        }
        return true;
      });
    }

    const totalCombined = combined.length;
    const totalPagesCombined = Math.max(1, Math.ceil(totalCombined / limit));
    const sliced = combined.slice(offset, offset + limit);

    return c.json({
      orders: sliced,
      total: totalCombined,
      page,
      limit,
      total_pages: totalPagesCombined,
    });
  }

  if (!search && offset + limit <= 300) {
    const cached300 = await cachedTableMirror<OrderRecord[]>(
      c.env,
      "orders_delivery_300",
      async () =>
        (await supabaseQuery<OrderRecord[]>(c.env, "orders_delivery", {
          select: orderListSelect,
          filters: { is_archived: "eq.false" },
          order: "create_date.desc",
          limit: 300,
        })) || []
    );

    const channelSet = channel
      ? new Set(
          channel
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        )
      : null;

    const filtered = cached300.filter((o) => {
      if (channelSet && !channelSet.has(String(o.channel || ""))) return false;
      if (status && status !== "All") {
        if (String(o.status || "") !== status) return false;
      } else if (String(o.status || "") === "Deleted") {
        return false;
      }
      return true;
    });

    if (orderBy === "updated_at.desc") {
      filtered.sort(
        (a, b) => Number(b.updated_at || b.create_date || 0) - Number(a.updated_at || a.create_date || 0)
      );
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    return c.json({
      orders: filtered.slice(offset, offset + limit),
      total,
      page,
      limit,
      total_pages: totalPages,
    });
  }

  const { data, total } = await supabasePagedQuery<OrderRecord>(c.env, "orders", {
    select: orderListSelect,
    filters: Object.keys(filters).length > 0 ? filters : undefined,
    rawParams: rawParams.length > 0 ? rawParams : undefined,
    order: orderBy,
    limit,
    offset,
  });

  const totalPages = Math.max(1, Math.ceil(total / limit));

  return c.json({
    orders: data,
    total,
    page,
    limit,
    total_pages: totalPages,
  });
});

// POST /api/orders (Create Direct Order or Register Uploaded PO)
ordersRoutes.post("/", async (c) => {
  const body = await readJsonBody(c);
  const now = Date.now();
  const channel = typeof body.channel === "string" && body.channel ? body.channel : "B2B";
  const source = typeof body.source === "string" && body.source ? body.source : "direct";
  const createdBy =
    typeof body.created_by === "string" && body.created_by ? body.created_by : "Operator";

  const docNumber = await generateRunningDocNumber(c.env);
  const rawPo = typeof body.po_number === "string" ? body.po_number.trim() : "";
  const poNumber = source === "upload_po" ? rawPo : rawPo || docNumber;

  if (!poNumber) {
    return c.json({ error: "Purchase Order number is required for uploaded PO." }, 400);
  }

  const buyerDetails =
    body.buyer_details && typeof body.buyer_details === "object"
      ? (body.buyer_details as OrderRecord["buyer_details"])
      : {};

  const existingRows =
    (await supabaseQuery<OrderRecord[]>(c.env, "orders", {
      select: "doc_number,po_number,status,buyer_details",
      filters: { po_number: poNumber },
    })) || [];
  const duplicateForBuyer = existingRows.find((r) =>
    isSameBuyerForDuplicatePo(
      r as unknown as { status?: string; buyer_details?: Record<string, unknown> },
      buyerDetails?.buyer_id,
      buyerDetails?.buyer_name
    )
  );
  if (duplicateForBuyer) {
    const buyerLabel = buyerDetails?.buyer_name ? ` for ${buyerDetails.buyer_name}` : "";
    return c.json({ error: `Purchase Order "${poNumber}" already exists${buyerLabel}.` }, 409);
  }

  const createDate = typeof body.create_date === "number" ? body.create_date : now;
  const deliveryDate =
    typeof body.delivery_date === "number"
      ? body.delivery_date
      : now + 4 * 24 * 60 * 60 * 1000;

  const poItems = Array.isArray(body.po_items)
    ? (body.po_items as OrderLineItem[])
    : [];

  const refDocument =
    body.ref_document && typeof body.ref_document === "object"
      ? (body.ref_document as OrderRecord["ref_document"])
      : {};

  const resolvedLatLng =
    typeof body.lat_lng === "string" && body.lat_lng.trim()
      ? body.lat_lng.trim()
      : await resolveBuyerAddressLatLng(c.env, buyerDetails);

  const record: OrderRecord = {
    doc_number: docNumber,
    po_number: poNumber,
    channel,
    source,
    status: "Pending",
    create_date: createDate,
    delivery_date: deliveryDate,
    buyer_details: buyerDetails,
    order_items: {
      po_items: poItems,
      do_items: poItems.filter((it) => !it.exclude_from_do),
      gdn_items: [],
    },
    ref_document: refDocument,
    final_invoice: {},
    issue_remark: "",
    lat_lng: resolvedLatLng,
    logs: [
      {
        action: source === "upload_po" ? "PO Uploaded" : "Order Created",
        actionBy: createdBy,
        remark: `Registered as ${poNumber} (${docNumber})`,
        timestamp: now,
      },
    ],
    created_by: createdBy,
    updated_at: now,
  };

  const inserted = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "POST",
    body: record,
    single: true,
  });

  return c.json({ order: inserted || record }, 201);
});

// PATCH /api/orders/:docNumber (Edit PO details & items before DO/INV)
ordersRoutes.patch("/:docNumber", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const now = Date.now();
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });

  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  if (existing.ref_document?.do_number) {
    return c.json(
      { error: "Cannot edit PO while a Delivery Order is active. Revoke the DO first." },
      400
    );
  }

  const nextDeliveryDate =
    typeof body.delivery_date === "number" ? body.delivery_date : existing.delivery_date;
  const nextBuyerDetails =
    body.buyer_details && typeof body.buyer_details === "object"
      ? { ...(existing.buyer_details || {}), ...(body.buyer_details as OrderRecord["buyer_details"]) }
      : existing.buyer_details;
  const nextPoItems = Array.isArray(body.po_items)
    ? (body.po_items as OrderLineItem[])
    : existing.order_items?.po_items || [];
  const nextLatLng = await resolveBuyerAddressLatLng(c.env, nextBuyerDetails);

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "PO Updated",
      actionBy,
      remark: `Updated PO ${existing.po_number} (${docNumber})`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      delivery_date: nextDeliveryDate,
      buyer_details: nextBuyerDetails,
      order_items: {
        ...(existing.order_items || {}),
        po_items: nextPoItems,
        do_items: nextPoItems.filter((it) => !it.exclude_from_do),
      },
      lat_lng: nextLatLng,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ order: updated || existing });
});

// PATCH /api/orders/:docNumber/do-draft (Save Draft DO items without requiring DO Number)
ordersRoutes.patch("/:docNumber/do-draft", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const doItems = Array.isArray(body.do_items) ? (body.do_items as OrderLineItem[]) : [];
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });

  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  if (existing.ref_document?.inv_number) {
    return c.json(
      { error: "Cannot edit Draft DO while an Invoice is active. Revoke the Invoice first." },
      400
    );
  }

  const now = Date.now();
  const updatedItems = {
    po_items: existing.order_items?.po_items || [],
    do_items: doItems,
    gdn_items: existing.order_items?.gdn_items || [],
  };

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Saved Draft DO",
      actionBy,
      remark: `Draft DO updated (${doItems.length} item${doItems.length === 1 ? "" : "s"})`,
      timestamp: now,
    },
  ];

  const updatedBuyerDetails =
    body.buyer_details && typeof body.buyer_details === "object"
      ? { ...(existing.buyer_details || {}), ...(body.buyer_details as Record<string, unknown>) }
      : existing.buyer_details;

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      buyer_details: updatedBuyerDetails,
      order_items: updatedItems,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ order: updated });
});

// POST /api/orders/:docNumber/gdn-counter-cn (Mark GDN as countered with Credit Note instead of revoking Invoice)
ordersRoutes.post("/:docNumber/gdn-counter-cn", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  const now = Date.now();
  const updatedRef = {
    ...(existing.ref_document || {}),
    gdn_resolution: "counter_cn",
  };
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Countered GDN with CN",
      actionBy,
      remark: `Kept Invoice ${existing.ref_document?.inv_number || ""} and countered GDN with Credit Note`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      ref_document: updatedRef,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ order: updated });
});

// PATCH /api/orders/:docNumber/delivery-order (Generate or Edit Delivery Order)
ordersRoutes.patch("/:docNumber/delivery-order", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const doNumber = typeof body.do_number === "string" ? body.do_number.trim() : "";
  const parsedDoDate = parseDateToEpoch(body.do_date);
  const doItems = Array.isArray(body.do_items) ? (body.do_items as OrderLineItem[]) : [];
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  if (!doNumber) {
    return c.json({ error: "DO Number is required." }, 400);
  }

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });

  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  if (existing.ref_document?.inv_number) {
    return c.json(
      { error: "Cannot edit Delivery Order while an Invoice is active. Revoke the Invoice first." },
      400
    );
  }

  const isEdit = Boolean(existing.ref_document?.do_number);
  const now = Date.now();
  const nextStatus = existing.status;

  // Validate stock availability before creating or increasing a DO (cannot sell non-stock / negative items)
  const wh = await resolveWarehouseForChannel(c.env, existing.channel || "B2B");
  const stockGate = await checkAndReserveStockForDo(c.env, {
    channel: "trade",
    doc_number: docNumber,
    do_number: doNumber,
    create_date: Number(existing.create_date || now),
    items: doItems,
    previous_items: isEdit ? existing.order_items?.do_items || [] : [],
    action_by: actionBy,
    reserve_on_hold: true,
    action_label: `create DO ${doNumber}`,
  });

  if (!stockGate.ok) {
    return c.json(
      {
        error: stockGate.error,
        insufficient_items: stockGate.insufficient,
      },
      400
    );
  }

  const updatedRef = {
    ...(existing.ref_document || {}),
    do_number: doNumber,
    ...(parsedDoDate ? { do_date: parsedDoDate } : {}),
  };

  const updatedItems = {
    po_items: existing.order_items?.po_items || [],
    do_items: doItems,
    gdn_items: existing.order_items?.gdn_items || [],
  };

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: isEdit ? "Delivery Order Updated" : "Delivery Order Generated",
      actionBy,
      remark: `DO Number: ${doNumber} (${doItems.length} item${doItems.length === 1 ? "" : "s"})`,
      timestamp: now,
    },
  ];

  const updatedBuyerDetails =
    body.buyer_details && typeof body.buyer_details === "object"
      ? { ...(existing.buyer_details || {}), ...(body.buyer_details as Record<string, unknown>) }
      : existing.buyer_details;

  const isSelfPickup = isSelfPickupBuyerDetails(updatedBuyerDetails);
  const resolvedDeliverMethod = isSelfPickup
    ? "Self Pickup"
    : (updatedRef.deliver_method as NonNullable<OrderRecord["ref_document"]>["deliver_method"]) ||
      "Company Delivery";
  const finalUpdatedRef = {
    ...updatedRef,
    deliver_method: resolvedDeliverMethod,
  };

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      status: nextStatus,
      buyer_details: updatedBuyerDetails,
      ref_document: finalUpdatedRef,
      order_items: updatedItems,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  const bdSnap = (updatedBuyerDetails || {}) as Record<string, unknown>;
  const resolvedMfLatLng = await resolveBuyerAddressLatLng(c.env, updatedBuyerDetails);
  await sendToFulfillment(c.env, {
    type: "Deliver",
    source_channel: "trade",
    source_table: "orders",
    source_id: docNumber,
    source_doc_number: docNumber,
    do_number: doNumber,
    po_number: existing.po_number || docNumber,
    create_date: Number(existing.create_date || now),
    delivery_date: Number(existing.delivery_date || existing.create_date || now),
    buyer_name: String(bdSnap.buyer_name || ""),
    chain_name: String(bdSnap.chain_name || ""),
    location_name: String(bdSnap.location_name || ""),
    delivery_address: String(bdSnap.delivery_address || ""),
    postal_code: String(bdSnap.postal_code || ""),
    lat_lng: resolvedMfLatLng,
    deliver_method: resolvedDeliverMethod,
    buyer_details: bdSnap,
    items: doItems as unknown as Array<Record<string, unknown>>,
    action_by: actionBy,
  }).catch((err) => console.error("sendToFulfillment (trade) failed:", err));

  return c.json({ order: updated });
});

// PATCH /api/orders/:docNumber/invoice (Generate Invoice — keeps status In Progress)
ordersRoutes.patch("/:docNumber/invoice", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const invNumber = typeof body.inv_number === "string" ? body.inv_number.trim() : "";
  const taxTypeRaw = typeof body.tax_type === "string" ? body.tax_type.trim() : "SR9";
  const defaultTaxType: "SR9" | "SR9i" | "ZR" =
    taxTypeRaw === "SR9i" || taxTypeRaw === "ZR" ? taxTypeRaw : "SR9";
  const invDate = typeof body.inv_date === "number" ? body.inv_date : Date.now();
  const billingAddress =
    typeof body.billing_address === "string" ? body.billing_address.trim() : "";
  const rawItems = Array.isArray(body.items) ? (body.items as OrderLineItem[]) : [];
  const invItems: OrderLineItem[] = rawItems.map((it) => ({
    ...it,
    tax_type:
      it.tax_type === "SR9i" || it.tax_type === "ZR" || it.tax_type === "SR9"
        ? it.tax_type
        : defaultTaxType,
  }));
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders_delivery", {
    filters: { doc_number: docNumber },
    single: true,
  });

  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  if (!existing.ref_document?.do_number) {
    return c.json({ error: "Generate a Delivery Order before generating an Invoice." }, 400);
  }

  let rawTaxable = 0;
  let rawZeroTax = 0;
  let rawTaxAmount = 0;
  for (const it of invItems) {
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

  const settingRow = await supabaseQuery<OrdersSettingRow>(c.env, "orders_setting", {
    filters: { id: "default" },
    single: true,
  });
  const flowMode = settingRow?.b2b_flow_mode || "finance_first";
  const explicitMillionInv =
    typeof body.million_inv_number === "string" ? body.million_inv_number.trim() : "";
  const explicitOrbitInv =
    typeof body.orbit_inv_number === "string" ? body.orbit_inv_number.trim() : "";
  const prevRef = (existing.ref_document || {}) as Record<string, unknown>;
  const doStr = String(prevRef.do_number || "").trim();
  const doCodeMatch = doStr.match(/^DO([A-Z0-9]{6})$/i);
  const orbitInvNumber =
    explicitOrbitInv ||
    (typeof prevRef.orbit_inv_number === "string" && prevRef.orbit_inv_number.trim()
      ? prevRef.orbit_inv_number.trim()
      : doCodeMatch
        ? `INV${doCodeMatch[1].toUpperCase()}`
        : generateOrbitInvNumber());
  const millionInvNumber =
    explicitMillionInv ||
    (flowMode === "final_to_finance" ||
    invNumber === existing.doc_number ||
    (doStr && invNumber === doStr)
      ? ""
      : invNumber);
  const invDisplay = formatInvoiceDisplay(orbitInvNumber, millionInvNumber);

  const now = Date.now();
  const nextStatus =
    existing.status === "Pending"
      ? "In Progress"
      : existing.status === "Issue" && existing.fulfillment_status === "Delivered"
      ? "Complete"
      : existing.status;
  const updatedRef = {
    ...(existing.ref_document || {}),
    inv_number: orbitInvNumber,
    orbit_inv_number: orbitInvNumber,
    million_inv_number: millionInvNumber,
    inv_display: invDisplay,
    ...(millionInvNumber
      ? {
          million_recorded_by: actionBy,
          million_recorded_at: now,
        }
      : {}),
  };

  await createUnifiedInvoice(c.env, {
    inv_number: orbitInvNumber,
    million_inv_number: millionInvNumber,
    buyer_details: (existing.buyer_details || {}) as Record<string, unknown>,
    source: existing.channel === "B2B" ? "Trade" : existing.channel || "Trade",
    inv_date: invDate,
    billing_address: billingAddress || existing.buyer_details?.billing_address || "",
    items: invItems as unknown as Array<Record<string, unknown>>,
    created_by: actionBy,
    links: [
      {
        ref_id: existing.doc_number,
        do_number: existing.ref_document?.do_number || "",
        allocated_amount: total,
      },
    ],
  }).catch((err) => console.error("createUnifiedInvoice (B2B) failed:", err));
  const finalInvoice = {
    inv_date: invDate,
    items: invItems,
    total_taxable: totalTaxable,
    total_zero_tax: totalZeroTax,
    subtotal,
    tax_amount: taxAmount,
    total,
  };
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Invoice Generated",
      actionBy,
      remark: `Invoice Number: ${invNumber} (Total $${total.toFixed(2)})`,
      timestamp: now,
    },
  ];

  const updatedBuyerDetails = existing.buyer_details;

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      status: nextStatus,
      buyer_details: updatedBuyerDetails,
      ref_document: updatedRef,
      final_invoice: finalInvoice,
      fulfillment_status: existing.fulfillment_status || "Ready to Pick",
      fulfillment_type: existing.fulfillment_type || "Normal",
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ order: updated });
});

// PATCH /api/orders/:docNumber/fulfillment (Overwrite Fulfillment Status / Order Type / Handler)
ordersRoutes.patch("/:docNumber/fulfillment", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const validStatuses = [
    "Ready to Pick",
    "Picking",
    "Ready to Delivery",
    "Out for Delivery",
    "Delivered",
  ] as const;
  const validTypes = ["Normal", "Urgent", "Appointment"] as const;

  const nextFulfillmentStatus =
    typeof body.fulfillment_status === "string" &&
    validStatuses.includes(body.fulfillment_status as (typeof validStatuses)[number])
      ? body.fulfillment_status
      : undefined;

  const nextFulfillmentType =
    typeof body.fulfillment_type === "string" &&
    validTypes.includes(body.fulfillment_type as (typeof validTypes)[number])
      ? body.fulfillment_type
      : undefined;

  const validDeliverMethods = ["Company Delivery", "Self Pickup", "Outsource Delivery"] as const;
  const nextDeliverMethod =
    typeof body.deliver_method === "string" &&
    validDeliverMethods.includes(body.deliver_method as (typeof validDeliverMethods)[number])
      ? body.deliver_method
      : undefined;

  const hasAppointmentUpdate = Object.prototype.hasOwnProperty.call(body, "appointment_at");
  const nextAppointmentAt =
    typeof body.appointment_at === "number" && Number.isFinite(body.appointment_at) && body.appointment_at > 0
      ? body.appointment_at
      : null;

  const rawBuyerDetails =
    body.buyer_details && typeof body.buyer_details === "object"
      ? (body.buyer_details as Record<string, unknown>)
      : undefined;
  const hasBuyerDetailsUpdate = Boolean(
    rawBuyerDetails &&
      (typeof rawBuyerDetails.location_name === "string" ||
        typeof rawBuyerDetails.delivery_address === "string" ||
        typeof rawBuyerDetails.postal_code === "string" ||
        typeof rawBuyerDetails.chain_name === "string")
  );

  const hasLatLngUpdate = Object.prototype.hasOwnProperty.call(body, "lat_lng");
  const nextLatLng = typeof body.lat_lng === "string" ? body.lat_lng.trim() : "";
  const syncToBuyerRegistry = body.sync_to_buyer_registry === true;

  const proofPhotoBase64 =
    typeof body.proof_photo_base64 === "string" ? body.proof_photo_base64.trim() : "";
  const proofPhotosBase64: string[] = Array.isArray(body.proof_photos_base64)
    ? body.proof_photos_base64
        .map((s) => (typeof s === "string" ? s.trim() : ""))
        .filter(Boolean)
    : proofPhotoBase64
      ? [proofPhotoBase64]
      : [];
  const currentPassword =
    typeof body.current_password === "string" ? body.current_password : "";
  const rawItemDeliveries = Array.isArray(body.item_deliveries)
    ? (body.item_deliveries as Array<{
        sku?: string;
        ordered_qty?: number;
        delivered_qty?: number;
        remark?: string;
      }>)
    : [];

  if (
    !nextFulfillmentStatus &&
    !nextFulfillmentType &&
    !hasAppointmentUpdate &&
    !nextDeliverMethod &&
    !hasBuyerDetailsUpdate &&
    !hasLatLngUpdate
  ) {
    return c.json(
      {
        error:
          "Provide fulfillment_status, fulfillment_type, deliver_method, appointment_at, buyer_details, or lat_lng to update.",
      },
      400
    );
  }

  if (/^COR?\d/i.test(docNumber) || docNumber.startsWith("CO-") || docNumber.startsWith("COR-")) {
    const consExisting = await supabaseQuery<ConsignmentOrderRecord>(
      c.env,
      "consignment_orders",
      { filters: { doc_number: docNumber }, single: true }
    );
    if (!consExisting) return c.json({ error: "Consignment order not found." }, 404);
    const now = Date.now();
    const isReturn = consExisting.order_type === "COR";
    const existingRef = (consExisting.ref_document || {}) as Record<string, unknown>;
    const alreadyDelivered =
      consExisting.status === "Delivered" ||
      consExisting.status === "Collected" ||
      existingRef.fulfillment_status === "Delivered";
    const isDeliveringNow = nextFulfillmentStatus === "Delivered" && !alreadyDelivered;
    const doRef = String(existingRef.do_number || `DO-${consExisting.doc_number}`);
    const generatedNote = isDeliveringNow
      ? isReturn
        ? String(existingRef.grtn_number || `GRTN-${consExisting.doc_number}`)
        : String(existingRef.gdn_number || `GDN-${doRef}`)
      : "";

    const nextRef: Record<string, unknown> = {
      ...existingRef,
      ...(nextFulfillmentStatus ? { fulfillment_status: nextFulfillmentStatus } : {}),
      ...(isDeliveringNow
        ? {
            delivered_at: now,
            driver_name: actionBy,
            ...(isReturn ? { grtn_number: generatedNote } : { gdn_number: generatedNote }),
          }
        : {}),
    };

    const consPatch: Record<string, unknown> = {
      updated_at: now,
      ref_document: nextRef,
      logs: [
        ...(Array.isArray(consExisting.logs) ? consExisting.logs : []),
        {
          action: isDeliveringNow
            ? isReturn
              ? "Collected (GRTN Issued via MF)"
              : "Delivered (GDN Issued via MF)"
            : `Fulfillment -> ${nextFulfillmentStatus || "Updated"}`,
          actionBy,
          remark: generatedNote || "Updated from Manage Fulfillment",
          timestamp: now,
        },
      ],
    };
    if (isDeliveringNow) {
      consPatch.status = isReturn ? "Collected" : "Delivered";
      consPatch.confirmed_by = actionBy;
      consPatch.confirmed_at = now;
    }

    const updatedCons = await supabaseQuery<ConsignmentOrderRecord>(
      c.env,
      "consignment_orders",
      {
        method: "PATCH",
        filters: { id: consExisting.id },
        body: consPatch,
        single: true,
      }
    );
    if (isDeliveringNow) {
      await applyConsignmentInventoryMovement(c.env, consExisting, actionBy);
      await applyConsignmentWarehouseStock(c.env, {
        supplier_id: consExisting.supplier_id,
        buyer_id: consExisting.buyer_id,
        order_type: consExisting.order_type,
        doc_number: consExisting.doc_number,
        note_number: generatedNote,
        items: Array.isArray(consExisting.items) ? consExisting.items : [],
        actionBy,
        transactedAt: now,
      }).catch((err) => console.error("Consignment warehouse stock hook failed:", err));
    }
    const consMfPatch: Record<string, unknown> = { updated_at: now };
    if (nextFulfillmentStatus) consMfPatch.fulfillment_status = nextFulfillmentStatus;
    if (nextFulfillmentType) consMfPatch.fulfillment_type = nextFulfillmentType;
    if (nextDeliverMethod) consMfPatch.deliver_method = nextDeliverMethod;
    if (hasAppointmentUpdate) consMfPatch.appointment_at = nextAppointmentAt;
    if (hasLatLngUpdate) consMfPatch.lat_lng = nextLatLng;
    if (hasBuyerDetailsUpdate && rawBuyerDetails) {
      if (typeof rawBuyerDetails.location_name === "string") {
        consMfPatch.receiver_name = rawBuyerDetails.location_name.trim();
      }
      if (typeof rawBuyerDetails.delivery_address === "string") {
        consMfPatch.delivery_address = rawBuyerDetails.delivery_address.trim();
      }
      if (typeof rawBuyerDetails.postal_code === "string") {
        consMfPatch.postal_code = rawBuyerDetails.postal_code.trim();
      }
    }
    await Promise.all([
      supabaseQuery(c.env, "orders_fulfillment", {
        method: "PATCH",
        filters: { consignment_order_id: consExisting.doc_number },
        body: consMfPatch,
      }).catch((err) => console.error("Consignment MF sync failed:", err)),
      invalidateTableCache(c.env, "consignment_orders"),
      invalidateTableCache(c.env, "consignment_inventory"),
      invalidateTableCache(c.env, "consignment_ledger"),
      invalidateTableCache(c.env, "orders_fulfillment_hydrated"),
      invalidateKvKeys(c.env, ["orders_pending_counts_v1"]),
    ]);
    return c.json({ order: updatedCons });
  }

  if (docNumber.startsWith("NSO") || docNumber.startsWith("SOV-DO-")) {
    const nsExisting = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      filters: { do_number: docNumber },
      single: true,
    });
    if (!nsExisting) return c.json({ error: "Order not found." }, 404);
    const now = Date.now();
    let uploadedPhotoUrls: string[] = [];
    if (nextFulfillmentStatus === "Delivered" && nsExisting.status !== "Delivered") {
      if (proofPhotosBase64.length > 0) {
        if (!c.env.R2_BUCKET) {
          return c.json({ error: "Storage bucket is not configured." }, 500);
        }
        for (let i = 0; i < proofPhotosBase64.length; i++) {
          const url = await uploadPickerProofToR2(
            c.env.R2_BUCKET,
            docNumber,
            proofPhotosBase64[i],
            `mf-pod-${i + 1}`
          );
          if (url) uploadedPhotoUrls.push(url);
        }
        if (uploadedPhotoUrls.length === 0) {
          return c.json({ error: "Invalid delivery photo data." }, 400);
        }
      } else {
        const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
        if (!account) {
          return c.json({ error: "Session expired. Please sign in again." }, 401);
        }
        if (!currentPassword) {
          return c.json(
            { error: "Current password is required to confirm delivery without a photo." },
            400
          );
        }
        const ok = await verifyPassword(currentPassword, account.password_hash);
        if (!ok) {
          return c.json({ error: "Incorrect password." }, 403);
        }
      }
    }
    const uploadedPhotoUrl = uploadedPhotoUrls[0] || "";

    const nsPatch: Record<string, unknown> = { updated_at: now };
    if (nextFulfillmentStatus) {
      nsPatch.status = nextFulfillmentStatus;
      if (nextFulfillmentStatus === "Delivered") {
        nsPatch.delivered_at = now;
        if (uploadedPhotoUrl) nsPatch.delivery_proof_url = uploadedPhotoUrl;
      }
    }
    if (nextFulfillmentType) {
      nsPatch.fulfillment_type = nextFulfillmentType;
      if (nextFulfillmentType !== "Appointment") nsPatch.appointment_at = null;
    }
    if (hasAppointmentUpdate) {
      nsPatch.appointment_at = nextAppointmentAt;
    }
    if (hasBuyerDetailsUpdate && rawBuyerDetails) {
      if (typeof rawBuyerDetails.delivery_address === "string") {
        nsPatch.delivery_address = rawBuyerDetails.delivery_address.trim();
      }
      if (typeof rawBuyerDetails.postal_code === "string") {
        nsPatch.postal_code = rawBuyerDetails.postal_code.trim();
      }
    }
    const nsDiscrepancies = rawItemDeliveries.filter(
      (d) =>
        typeof d.ordered_qty === "number" &&
        typeof d.delivered_qty === "number" &&
        d.delivered_qty < d.ordered_qty
    );
    const nsDiscNote =
      nsDiscrepancies.length > 0
        ? ` · ${nsDiscrepancies.length} shortage(s): ${nsDiscrepancies
            .map((d) => `${d.sku} (${d.delivered_qty}/${d.ordered_qty})`)
            .join(", ")}`
        : "";
    nsPatch.logs = [
      ...(Array.isArray(nsExisting.logs) ? nsExisting.logs : []),
      {
        action:
          nextFulfillmentStatus === "Delivered"
            ? "Delivery Confirmed (MF)"
            : "Fulfillment Updated (MF)",
        actionBy,
        remark: nextFulfillmentStatus
          ? nextFulfillmentStatus === "Delivered"
            ? `Status -> Delivered (${uploadedPhotoUrl ? "Photo attached" : "Confirmed via password"})${nsDiscNote}`
            : `Status -> ${nextFulfillmentStatus}`
          : "Updated from MF",
        timestamp: now,
        ...(uploadedPhotoUrl ? { photoUrl: uploadedPhotoUrl } : {}),
      },
    ];
    const updatedNs = await supabaseQuery<OrderNonSalesRecord>(c.env, "orders_non_sales", {
      method: "PATCH",
      filters: { do_number: docNumber },
      body: nsPatch,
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
  const nextLogs = [...(Array.isArray(existing.logs) ? existing.logs : [])];
  const patchBody: Record<string, unknown> = { updated_at: now };

  if (nextFulfillmentStatus && nextFulfillmentStatus !== existing.fulfillment_status) {
    const prevStatus = existing.fulfillment_status || "Ready to Pick";
    const uploadedPhotoUrls: string[] = [];
    if (nextFulfillmentStatus === "Delivered") {
      if (proofPhotosBase64.length > 0) {
        if (!c.env.R2_BUCKET) {
          return c.json({ error: "Storage bucket is not configured." }, 500);
        }
        for (let i = 0; i < proofPhotosBase64.length; i++) {
          const url = await uploadPickerProofToR2(
            c.env.R2_BUCKET,
            docNumber,
            proofPhotosBase64[i],
            `mf-pod-${i + 1}`
          );
          if (url) uploadedPhotoUrls.push(url);
        }
        if (uploadedPhotoUrls.length === 0) {
          return c.json({ error: "Invalid delivery photo data." }, 400);
        }
      } else {
        const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
        if (!account) {
          return c.json({ error: "Session expired. Please sign in again." }, 401);
        }
        if (!currentPassword) {
          return c.json(
            { error: "Current password is required to confirm delivery without a photo." },
            400
          );
        }
        const ok = await verifyPassword(currentPassword, account.password_hash);
        if (!ok) {
          return c.json({ error: "Incorrect password." }, 403);
        }
      }
    }
    const uploadedPhotoUrl = uploadedPhotoUrls[0] || "";
    const extraPhotoUrls = uploadedPhotoUrls.slice(1);
    const prevSupporting = Array.isArray(existing.pod_details?.supporting_images)
      ? existing.pod_details!.supporting_images!
      : [];
    const nextSupporting =
      extraPhotoUrls.length > 0 ? [...prevSupporting, ...extraPhotoUrls] : prevSupporting;

    patchBody.fulfillment_status = nextFulfillmentStatus;
    const handler =
      typeof body.last_handled_by === "string" && body.last_handled_by.trim()
        ? body.last_handled_by.trim()
        : actionBy;
    patchBody.last_handled_by = handler;

    if (nextFulfillmentStatus === "Delivered") {
      const discrepancies = rawItemDeliveries
        .filter(
          (d) =>
            typeof d.ordered_qty === "number" &&
            typeof d.delivered_qty === "number" &&
            d.delivered_qty < d.ordered_qty
        )
        .map((d) => ({
          sku: String(d.sku || ""),
          qty_ordered: Number(d.ordered_qty),
          qty_delivered: Number(d.delivered_qty),
          remark: String(d.remark || "").trim(),
        }));

      const baseItems =
        Array.isArray(existing.order_items?.do_items) && existing.order_items!.do_items!.length > 0
          ? existing.order_items!.do_items!
          : Array.isArray(existing.order_items?.po_items)
            ? existing.order_items!.po_items!
            : [];

      if (rawItemDeliveries.length > 0 && baseItems.length > 0) {
        const nextGdnItems = baseItems.map((it, idx) => {
          const match = rawItemDeliveries[idx];
          const deliveredQty =
            match && typeof match.delivered_qty === "number" ? match.delivered_qty : it.qty;
          const remark = match?.remark ? String(match.remark).trim() : it.remark;
          return {
            ...it,
            qty: deliveredQty,
            ...(remark ? { remark } : {}),
          };
        });
        patchBody.order_items = {
          ...(existing.order_items || {}),
          gdn_items: nextGdnItems,
        };
      }

      if (discrepancies.length > 0) {
        patchBody.issue_remark = discrepancies
          .map(
            (d) =>
              `${d.sku}: ${d.qty_delivered}/${d.qty_ordered}${d.remark ? ` (${d.remark})` : ""}`
          )
          .join("; ");
      }

      patchBody.pod_details = {
        ...(existing.pod_details || {}),
        delivered_at: existing.pod_details?.delivered_at || now,
        ...(uploadedPhotoUrl ? { signed_paper_img: uploadedPhotoUrl } : {}),
        ...(nextSupporting.length > 0 ? { supporting_images: nextSupporting } : {}),
        ...(discrepancies.length > 0 ? { discrepancies } : {}),
      };
      if (!existing.ref_document?.gdn_number) {
        const gdnNo = existing.ref_document?.do_number
          ? `GDN-${existing.ref_document.do_number}`
          : `GDN-${docNumber}`;
        patchBody.ref_document = {
          ...(existing.ref_document || {}),
          gdn_number: gdnNo,
        };
        const gdnSourceItems =
          (Array.isArray(existing.order_items?.gdn_items) && existing.order_items.gdn_items.length > 0
            ? existing.order_items.gdn_items
            : existing.order_items?.do_items) || [];
        await applyGdnStockOut(c.env, {
          channel: existing.channel || "B2B",
          docNumber,
          gdnNo,
          hadDo: Boolean(existing.ref_document?.do_number),
          doItems: existing.order_items?.do_items || [],
          gdnItems: gdnSourceItems,
          actionBy,
          transactedAt: now,
        }).catch((err) => console.error("Warehouse GDN out hook failed:", err));
      }

      const discNote =
        discrepancies.length > 0
          ? ` · ${discrepancies.length} shortage(s): ${discrepancies
              .map((d) => `${d.sku} (${d.qty_delivered}/${d.qty_ordered})`)
              .join(", ")}`
          : "";
      nextLogs.push({
        action: "Delivery Confirmed (MF)",
        actionBy,
        remark: `${prevStatus} -> Delivered (${
          uploadedPhotoUrl ? "Photo attached" : "Confirmed via password"
        })${discNote}`,
        timestamp: now,
        ...(uploadedPhotoUrl ? { photoUrl: uploadedPhotoUrl } : {}),
      });
    } else {
      nextLogs.push({
        action: "Fulfillment Status Overwritten",
        actionBy,
        remark: `${prevStatus} -> ${nextFulfillmentStatus}`,
        timestamp: now,
      });
    }
  }

  if (nextFulfillmentType && nextFulfillmentType !== existing.fulfillment_type) {
    const prevType = existing.fulfillment_type || "Normal";
    patchBody.fulfillment_type = nextFulfillmentType;
    nextLogs.push({
      action: "Fulfillment Type Updated",
      actionBy,
      remark: `${prevType} -> ${nextFulfillmentType}`,
      timestamp: now,
    });
  }

  if (hasAppointmentUpdate || (nextFulfillmentType && nextFulfillmentType !== "Appointment")) {
    const baseRef = (patchBody.ref_document as Record<string, unknown> | undefined) || {
      ...(existing.ref_document || {}),
    };
    if (nextFulfillmentType && nextFulfillmentType !== "Appointment") {
      const { appointment_at: _removed, ...restRef } = baseRef;
      patchBody.ref_document = restRef;
    } else if (nextAppointmentAt) {
      patchBody.ref_document = {
        ...baseRef,
        appointment_at: nextAppointmentAt,
      };
      nextLogs.push({
        action: "Appointment Scheduled",
        actionBy,
        remark: new Date(nextAppointmentAt).toLocaleString("en-SG", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }),
        timestamp: now,
      });
    } else {
      const { appointment_at: _removed, ...restRef } = baseRef;
      patchBody.ref_document = restRef;
    }
  }

  if (nextDeliverMethod && nextDeliverMethod !== existing.ref_document?.deliver_method) {
    const prevMethod = existing.ref_document?.deliver_method || "Company Delivery";
    const baseRef = (patchBody.ref_document as Record<string, unknown> | undefined) || {
      ...(existing.ref_document || {}),
    };
    patchBody.ref_document = {
      ...baseRef,
      deliver_method: nextDeliverMethod,
    };
    if (nextDeliverMethod === "Self Pickup") {
      patchBody.buyer_details = {
        ...(existing.buyer_details || {}),
        location_name: "HSG Global (Self Pickup)",
        delivery_address: "9 Eunos Ave 8A, #02-00, Stie Building, Singapore 409461",
        postal_code: "409461",
      };
    }
    nextLogs.push({
      action: "Delivery Method Updated",
      actionBy,
      remark: `${prevMethod} -> ${nextDeliverMethod}`,
      timestamp: now,
    });
  }

  if (hasBuyerDetailsUpdate && rawBuyerDetails) {
    const baseBuyer = (patchBody.buyer_details as Record<string, unknown> | undefined) || {
      ...(existing.buyer_details || {}),
    };
    const nextAddressId =
      typeof rawBuyerDetails.address_id === "string"
        ? rawBuyerDetails.address_id.trim()
        : undefined;
    const nextChainName =
      typeof rawBuyerDetails.chain_name === "string"
        ? rawBuyerDetails.chain_name.trim()
        : undefined;
    const nextLocationName =
      typeof rawBuyerDetails.location_name === "string"
        ? rawBuyerDetails.location_name.trim()
        : undefined;
    const nextDeliveryAddress =
      typeof rawBuyerDetails.delivery_address === "string"
        ? rawBuyerDetails.delivery_address.trim()
        : undefined;
    const nextPostalCode =
      typeof rawBuyerDetails.postal_code === "string"
        ? rawBuyerDetails.postal_code.trim()
        : undefined;

    patchBody.buyer_details = {
      ...baseBuyer,
      ...(nextAddressId !== undefined ? { address_id: nextAddressId } : {}),
      ...(nextChainName !== undefined ? { chain_name: nextChainName } : {}),
      ...(nextLocationName !== undefined ? { location_name: nextLocationName } : {}),
      ...(nextDeliveryAddress !== undefined ? { delivery_address: nextDeliveryAddress } : {}),
      ...(nextPostalCode !== undefined ? { postal_code: nextPostalCode } : {}),
    };
    nextLogs.push({
      action: "Delivery Address Updated",
      actionBy,
      remark: nextLocationName || nextDeliveryAddress || "Re-addressed",
      timestamp: now,
    });
  }

  if (hasLatLngUpdate) {
    patchBody.lat_lng = nextLatLng;
    if (!hasBuyerDetailsUpdate) {
      nextLogs.push({
        action: "Map Pin Updated",
        actionBy,
        remark: nextLatLng || "Cleared coordinate",
        timestamp: now,
      });
    }
    if (nextLatLng) {
      const mergedBuyer = (patchBody.buyer_details as OrderRecord["buyer_details"] | undefined) || existing.buyer_details;
      if (syncToBuyerRegistry) {
        await syncLatLngToBuyerRegistry(c.env, mergedBuyer, nextLatLng);
      }
      await propagateLatLngToPendingOrders(c.env, mergedBuyer, nextLatLng, docNumber);
    }
  }

  patchBody.logs = nextLogs;

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: patchBody,
    single: true,
  });

  const mfPatchBody: Record<string, unknown> = {
    updated_at: now,
  };
  if (nextFulfillmentStatus) mfPatchBody.fulfillment_status = nextFulfillmentStatus;
  if (nextFulfillmentType) mfPatchBody.fulfillment_type = nextFulfillmentType;
  if (nextDeliverMethod) mfPatchBody.deliver_method = nextDeliverMethod;
  if (hasAppointmentUpdate) mfPatchBody.appointment_at = nextAppointmentAt;
  if (typeof body.last_handled_by === "string") mfPatchBody.last_hand = body.last_handled_by.trim();
  if (hasLatLngUpdate) mfPatchBody.lat_lng = nextLatLng;
  const mergedBuyerForMf = (patchBody.buyer_details as OrderRecord["buyer_details"] | undefined) || existing.buyer_details;
  if (hasBuyerDetailsUpdate || nextDeliverMethod === "Self Pickup") {
    if (mergedBuyerForMf?.location_name !== undefined) {
      mfPatchBody.receiver_name = mergedBuyerForMf.location_name;
    }
    if (mergedBuyerForMf?.delivery_address !== undefined) {
      mfPatchBody.delivery_address = mergedBuyerForMf.delivery_address;
    }
    if (mergedBuyerForMf?.postal_code !== undefined) {
      mfPatchBody.postal_code = mergedBuyerForMf.postal_code;
    }
  }

  const mfUpdatedRows = await supabaseQuery<Array<{ lat_lng?: string }>>(
    c.env,
    "orders_fulfillment",
    {
      method: "PATCH",
      filters: { delivery_order_id: docNumber },
      body: mfPatchBody,
    }
  ).catch((err) => {
    console.error("Failed to sync fulfillment PATCH to orders_fulfillment:", err);
    return null;
  });

  await Promise.all([
    invalidateTableCache(c.env, "orders_fulfillment_hydrated"),
    invalidateTableCache(c.env, "orders_delivery_300"),
  ]);

  const savedLatLng = hasLatLngUpdate
    ? nextLatLng
    : mfUpdatedRows?.[0]?.lat_lng || existing.lat_lng || "";

  return c.json({
    order: updated ? { ...updated, lat_lng: savedLatLng } : updated,
  });
});

// DELETE /api/orders/:docNumber/do (Revoke Delivery Order — clears do_number, resets status to Pending)
ordersRoutes.delete("/:docNumber/do", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });

  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  if (existing.ref_document?.inv_number) {
    return c.json({ error: "Revoke the Invoice before revoking the Delivery Order." }, 400);
  }

  const prevDo = existing.ref_document?.do_number || "";
  if (!prevDo) {
    return c.json({ error: "No active Delivery Order to revoke." }, 400);
  }

  const now = Date.now();
  const { do_number: _removedDo, ...restRef } = existing.ref_document || {};
  const nextStatus = existing.status === "In Progress" ? "Pending" : existing.status;
  const nextOrderItems = {
    ...(existing.order_items || { po_items: [], do_items: [], gdn_items: [] }),
    do_items: [],
  };
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Delivery Order Revoked",
      actionBy,
      remark: `Revoked DO Number: ${prevDo}`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      status: nextStatus,
      ref_document: restRef,
      order_items: nextOrderItems,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  const prevDoQtyBySku = aggregateOrderItemsQtyEa(existing.order_items?.do_items || []);
  if (prevDoQtyBySku.size > 0) {
    const wh = await resolveWarehouseForChannel(c.env, existing.channel || "B2B");
    for (const [sku, entry] of prevDoQtyBySku.entries()) {
      await moveBetweenBuckets(c.env, {
        warehouse_id: wh.warehouse_id,
        warehouse_name: wh.warehouse_name,
        sku,
        product_name: entry.product_name,
        fromBucket: "ON_HOLD",
        toBucket: "AVAILABLE",
        doc_type: "DO",
        doc_id: docNumber,
        doc_no: prevDo,
        qty_ea: entry.qty_ea,
        transacted_at: now,
        created_by: actionBy,
        remark: `DO ${prevDo} Revoked - Released Hold`,
      }).catch((err) => console.error("Warehouse DO revoke release hook failed:", err));
    }
  }

  await supabaseQuery(c.env, "orders_fulfillment", {
    method: "DELETE",
    filters: { delivery_order_id: docNumber },
  }).catch((err) => console.error("Delete orders_fulfillment on DO revoke failed:", err));
  await invalidateTableCache(c.env, "orders_fulfillment_hydrated");

  return c.json({ order: updated });
});

// DELETE /api/orders/:docNumber/invoice (Revoke Invoice — clears inv_number, keeps status In Progress)
ordersRoutes.delete("/:docNumber/invoice", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });

  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  const prevInv = existing.ref_document?.inv_number || "";
  if (!prevInv) {
    return c.json({ error: "No active Invoice to revoke." }, 400);
  }

  const now = Date.now();
  const {
    inv_number: _removed,
    orbit_inv_number: _removedOrbit,
    million_inv_number: _removedMil,
    inv_display: _removedDisp,
    million_recorded_by: _removedBy,
    million_recorded_at: _removedAt,
    ...restRef
  } = (existing.ref_document || {}) as Record<string, unknown>;
  const nextStatus =
    existing.status === "In Progress" && !existing.ref_document?.do_number
      ? "Pending"
      : existing.status;

  // Also delete linked rows in unified invoices table
  const invLinks =
    (await supabaseQuery<Array<{ invoice_id: string }>>(c.env, "invoice_order_links", {
      select: "invoice_id",
      filters: { ref_id: docNumber },
    })) || [];
  for (const lnk of invLinks) {
    if (lnk.invoice_id) {
      await supabaseQuery(c.env, "invoices", {
        method: "DELETE",
        filters: { id: lnk.invoice_id },
      }).catch(() => {});
    }
  }
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Invoice Revoked",
      actionBy,
      remark: `Revoked Invoice Number: ${prevInv}`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      status: nextStatus,
      ref_document: restRef,
      final_invoice: {},
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ order: updated });
});

// GET /api/orders/:docNumber/logs (On-demand activity logs for a single order)
ordersRoutes.get("/:docNumber/logs", async (c) => {
  const docNumber = c.req.param("docNumber");
  if (/^COR?\d/i.test(docNumber) || docNumber.startsWith("CO-") || docNumber.startsWith("COR-")) {
    const cons = await supabaseQuery<ConsignmentOrderRecord>(
      c.env,
      "orders_consignment",
      { filters: { doc_number: docNumber }, single: true }
    );
    return c.json({ logs: Array.isArray(cons?.logs) ? cons.logs : [] });
  }

  const ord = await supabaseQuery<{ doc_number: string; logs?: Array<Record<string, unknown>> }>(
    c.env,
    "orders_delivery",
    {
      select: "doc_number,logs",
      filters: { doc_number: docNumber },
      single: true,
    }
  );
  if (!ord) return c.json({ error: "Order not found." }, 404);
  const mf = await supabaseQuery<{ id: string; logs?: Array<Record<string, unknown>> }>(
    c.env,
    "orders_fulfillment",
    {
      select: "id,logs",
      filters: { delivery_order_id: docNumber },
      single: true,
    }
  ).catch(() => null);
  return c.json({ logs: mergeTimelineLogs(ord.logs, mf?.logs) });
});

// GET /api/orders/:docNumber/json (Public JSON endpoint for a single order — excludes exclude_from_do items)
ordersRoutes.get("/:docNumber/json", async (c) => {
  const docNumber = c.req.param("docNumber");
  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }
  return c.json(formatMillionOrderJson(existing));
});

// DELETE /api/orders/:docNumber (Soft-Delete Purchase Order — preserves row & running number)
ordersRoutes.delete("/:docNumber", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim()
      ? body.action_by.trim()
      : "Operator";

  if (!reason) {
    return c.json({ error: "Delete reason is required." }, 400);
  }

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }
  if (existing.ref_document?.do_number) {
    return c.json(
      { error: "Cannot delete Purchase Order after a Delivery Order has been generated." },
      400
    );
  }

  const now = Date.now();
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Deleted",
      actionBy,
      remark: reason,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      status: "Deleted",
      pod_details: {
        ...(existing.pod_details || {}),
        delete_reason: reason,
        deleted_by: actionBy,
        deleted_at: now,
      },
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });
  return c.json({ success: true, order: updated });
});

// POST /api/orders/million-invoice (Record Million Invoice Number for single or bulk INV* orders)
ordersRoutes.post("/million-invoice", async (c) => {
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim()
      ? body.action_by.trim()
      : "Finance";

  const entries: Array<{ doc_number: string; million_inv_number: string }> = [];
  if (Array.isArray(body.items)) {
    for (const raw of body.items) {
      if (raw && typeof raw === "object") {
        const rec = raw as Record<string, unknown>;
        const dn = typeof rec.doc_number === "string" ? rec.doc_number.trim() : "";
        const minv =
          typeof rec.million_inv_number === "string"
            ? rec.million_inv_number.trim()
            : "";
        if (dn && minv) {
          entries.push({ doc_number: dn, million_inv_number: minv });
        }
      }
    }
  } else if (Array.isArray(body.doc_numbers)) {
    const sharedInv =
      typeof body.million_inv_number === "string"
        ? body.million_inv_number.trim()
        : "";
    for (const raw of body.doc_numbers) {
      const dn = typeof raw === "string" ? raw.trim() : "";
      if (dn) {
        entries.push({
          doc_number: dn,
          million_inv_number: sharedInv || dn,
        });
      }
    }
  }

  if (entries.length === 0) {
    return c.json({ error: "No valid orders/Million invoice numbers provided." }, 400);
  }

  const now = Date.now();
  const updatedOrders: OrderRecord[] = [];
  for (const entry of entries) {
    const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
      filters: { doc_number: entry.doc_number },
      single: true,
    });
    if (!existing) continue;
    const nextRef = {
      ...(existing.ref_document || {}),
      inv_number: existing.ref_document?.inv_number || existing.doc_number,
      million_inv_number: entry.million_inv_number,
      million_recorded_by: actionBy,
      million_recorded_at: now,
    };
    const nextLogs = [
      ...(Array.isArray(existing.logs) ? existing.logs : []),
      {
        action: "Million Invoice Recorded",
        actionBy,
        remark: `Million INV: ${entry.million_inv_number}`,
        timestamp: now,
      },
    ];
    const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
      method: "PATCH",
      filters: { doc_number: entry.doc_number },
      body: {
        ref_document: nextRef,
        logs: nextLogs,
        updated_at: now,
      },
      single: true,
    });
    if (updated) updatedOrders.push(updated);

    const invLinks =
      (await supabaseQuery<Array<{ invoice_id: string }>>(c.env, "invoice_order_links", {
        select: "invoice_id",
        filters: { ref_id: entry.doc_number },
      }).catch(() => [])) || [];
    for (const lnk of invLinks) {
      if (lnk.invoice_id) {
        await supabaseQuery(c.env, "invoices", {
          method: "PATCH",
          filters: { id: lnk.invoice_id },
          body: {
            million_inv_number: entry.million_inv_number,
            updated_at: now,
          },
        }).catch(() => {});
      }
    }
  }

  await invalidateTableCache(c.env, "invoices");
  return c.json({ orders: updatedOrders });
});

// POST /api/orders/:docNumber/send-million (Log & trigger Send Order to Million)
ordersRoutes.post("/:docNumber/send-million", async (c) => {
  const docNumber = c.req.param("docNumber");
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const existing = await supabaseQuery<OrderRecord>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });

  if (!existing) {
    return c.json({ error: "Order not found." }, 404);
  }

  if (existing.ref_document?.do_number) {
    return c.json({ error: "Delivery Order already exists for this order." }, 400);
  }

  const now = Date.now();
  const batchId = `MB_${now}`;
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Sent Order to Million",
      actionBy,
      remark: `PO ${existing.po_number} queued for Million`,
      timestamp: now,
    },
  ];
  const updatedRef = {
    ...(existing.ref_document || {}),
    million_batch_id: batchId,
  };

  const updated = await supabaseQuery<OrderRecord>(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      ref_document: updatedRef,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ order: updated });
});

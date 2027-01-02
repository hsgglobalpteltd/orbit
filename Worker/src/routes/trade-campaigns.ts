import { Hono } from "hono";
import {
  cachedTableMirror,
  invalidateTableCache,
  supabaseQuery,
} from "../lib/supabase";
import { resolveSessionAccount } from "./auth";
import type { AppEnv } from "./users";
import { createUnifiedInvoice, formatInvoiceDisplay } from "../lib/invoice-helpers";
import type { BuyerPriceSheetItemRecord, BuyerPriceSheetRecord } from "./buyer-listing";

export interface TradeCampaignItem {
  buyer_sheet_item_id: string;
  sheet_id: string;
  sheet_name?: string;
  buyer_id: string;
  buyer_sku: string;
  product_sku: string;
  product_name: string;
  normal_rsp: number | null;
  promo_rsp: number | null;
  placement: string;
  notes?: string;
}

export interface TradeCampaignDocument {
  document_id: string;
  file_name: string;
  doc_label: string;
  buyer_id: string | null;
  file_size: number;
  uploaded_by: string;
  uploaded_at: number;
}

export interface TradeCampaignInvoice {
  invoice_id: string;
  inv_number: string;
  million_inv_number?: string;
  invoice_status?: string;
  recipient_type: "Buyer" | "Supplier" | "Custom";
  recipient_id: string;
  company_code: string;
  bill_to: string;
  amount: number;
  tax_type: string;
  grand_total: number;
  description: string;
  created_by: string;
  created_at: number;
}

export interface TradeCampaignLogEntry {
  action: string;
  actor: string;
  detail?: string;
  timestamp: number;
}

export interface TradeCampaignRecord {
  id: string;
  name: string;
  description: string;
  campaign_type: string;
  buyer_ids: string[];
  supplier_ids: string[];
  start_date: string;
  end_date: string;
  fee_type: string;
  fee_amount: number;
  items: TradeCampaignItem[];
  documents: TradeCampaignDocument[];
  invoices: TradeCampaignInvoice[];
  logs?: TradeCampaignLogEntry[];
  created_by: string;
  updated_by: string;
  created_at: number;
  updated_at: number;
}

const ALLOWED_EXTENSIONS = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "csv",
  "ppt",
  "pptx",
  "txt",
  "png",
  "jpg",
  "jpeg",
  "webp",
]);

const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

function inferContentType(ext: string, fallbackType?: string): string {
  switch (ext) {
    case "pdf":
      return "application/pdf";
    case "doc":
      return "application/msword";
    case "docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "xls":
      return "application/vnd.ms-excel";
    case "xlsx":
      return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "csv":
      return "text/csv";
    case "ppt":
      return "application/vnd.ms-powerpoint";
    case "pptx":
      return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    case "txt":
      return "text/plain; charset=utf-8";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    default:
      return fallbackType || "application/octet-stream";
  }
}

function getTodaySgYmd(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function isValidYmd(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

async function enrichCampaignsWithLiveInvoices(
  env: AppEnv["Bindings"],
  campaigns: TradeCampaignRecord[]
): Promise<TradeCampaignRecord[]> {
  const invIds = new Set<string>();
  for (const camp of campaigns) {
    for (const inv of Array.isArray(camp.invoices) ? camp.invoices : []) {
      if (inv?.invoice_id) invIds.add(String(inv.invoice_id).trim());
    }
  }
  if (invIds.size === 0) return campaigns;

  const liveRows =
    (await supabaseQuery<
      Array<{ id: string; million_inv_number?: string; status?: string; grand_total?: number }>
    >(env, "invoices", {
      select: "id,million_inv_number,status,grand_total",
      rawParams: [`id=in.(${Array.from(invIds).map((id) => `"${id}"`).join(",")})`],
      limit: Math.max(invIds.size, 50),
    }).catch(() => [])) || [];

  const liveById = new Map<
    string,
    { million_inv_number?: string; status?: string; grand_total?: number }
  >();
  for (const r of liveRows) {
    if (r?.id) liveById.set(String(r.id).trim(), r);
  }

  return campaigns.map((camp) => {
    if (!Array.isArray(camp.invoices) || camp.invoices.length === 0) return camp;
    return {
      ...camp,
      invoices: camp.invoices.map((inv) => {
        const live = liveById.get(String(inv.invoice_id || "").trim());
        if (!live) return inv;
        const mil = String(live.million_inv_number || "").trim();
        return {
          ...inv,
          million_inv_number: mil,
          invoice_status: String(live.status || "Issued").trim(),
          inv_number: formatInvoiceDisplay(inv.invoice_id, mil),
          grand_total:
            live.grand_total != null && Number.isFinite(Number(live.grand_total))
              ? Number(live.grand_total)
              : inv.grand_total,
        };
      }),
    };
  });
}

function parseStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return Array.from(new Set(val.map((v) => String(v || "").trim()).filter(Boolean)));
  }
  return [];
}

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function sanitizeItems(raw: unknown): TradeCampaignItem[] {
  if (!Array.isArray(raw)) return [];
  const out: TradeCampaignItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const r = entry as Record<string, unknown>;
    const itemId = String(r.buyer_sheet_item_id || "").trim();
    const productSku = String(r.product_sku || "").trim();
    const buyerSku = String(r.buyer_sku || "").trim();
    if (!itemId && !productSku && !buyerSku) continue;
    out.push({
      buyer_sheet_item_id: itemId,
      sheet_id: String(r.sheet_id || "").trim(),
      sheet_name: String(r.sheet_name || "").trim(),
      buyer_id: String(r.buyer_id || "").trim(),
      buyer_sku: buyerSku,
      product_sku: productSku,
      product_name: String(r.product_name || "").trim(),
      normal_rsp: toNullableNumber(r.normal_rsp),
      promo_rsp: toNullableNumber(r.promo_rsp),
      placement: String(r.placement || "").trim(),
      notes: String(r.notes || "").trim(),
    });
  }
  return out;
}

function getSheetBuyerIds(sheet: BuyerPriceSheetRecord): string[] {
  const set = new Set<string>();
  if (sheet.buyer_id && String(sheet.buyer_id).trim()) {
    set.add(String(sheet.buyer_id).trim());
  }
  if (Array.isArray(sheet.buyer_ids)) {
    for (const id of sheet.buyer_ids) {
      const s = String(id || "").trim();
      if (s) set.add(s);
    }
  }
  return Array.from(set);
}

function generateCampaignId(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return `TC-${code}`;
}

export const tradeCampaignsRoutes = new Hono<AppEnv>();

// GET /api/trade-campaigns
tradeCampaignsRoutes.get("/", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const activeOnly = String(c.req.query("active_only") || "").toLowerCase() === "true";
  const buyerIdFilter = String(c.req.query("buyer_id") || "").trim();

  const all = await cachedTableMirror<TradeCampaignRecord[]>(
    c.env,
    "trade_campaigns",
    async () =>
      (await supabaseQuery<TradeCampaignRecord[]>(c.env, "trade_campaigns", {
        order: "start_date.desc,created_at.desc",
        limit: 1000,
      })) || []
  );

  const today = getTodaySgYmd();
  let list = all || [];
  if (activeOnly) {
    list = list.filter((row) => String(row.end_date || "") >= today);
  }
  if (buyerIdFilter) {
    list = list.filter(
      (row) => Array.isArray(row.buyer_ids) && row.buyer_ids.includes(buyerIdFilter)
    );
  }

  const enrichedList = await enrichCampaignsWithLiveInvoices(c.env, list);
  return c.json({ campaigns: enrichedList, today_sg: today });
});

// GET /api/trade-campaigns/eligible-items?buyer_ids=a,b&supplier_ids=x,y
tradeCampaignsRoutes.get("/eligible-items", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const buyerIds = String(c.req.query("buyer_ids") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const supplierIds = String(c.req.query("supplier_ids") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (buyerIds.length === 0) {
    return c.json({ items: [] });
  }

  const buyerIdSet = new Set(buyerIds);
  const [sheets, buyers] = await Promise.all([
    cachedTableMirror<BuyerPriceSheetRecord[]>(c.env, "buyer_price_sheets", async () =>
      (await supabaseQuery<BuyerPriceSheetRecord[]>(c.env, "buyer_price_sheets", {
        order: "name.asc",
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

  const buyerNameById = new Map<string, string>();
  for (const b of buyers || []) {
    buyerNameById.set(String(b.id), String(b.buyer_name || b.id));
  }

  const matchingSheets = (sheets || []).filter((s) =>
    getSheetBuyerIds(s).some((bid) => buyerIdSet.has(bid))
  );
  if (matchingSheets.length === 0) {
    return c.json({ items: [] });
  }
  const sheetById = new Map<string, BuyerPriceSheetRecord>();
  for (const s of matchingSheets) {
    sheetById.set(s.id, s);
  }

  let eligibleItems =
    (await supabaseQuery<BuyerPriceSheetItemRecord[]>(c.env, "buyer_price_sheet_items", {
      rawParams: [
        `sheet_id=in.(${matchingSheets.map((s) => `"${s.id}"`).join(",")})`,
      ],
      order: "product_name.asc",
      limit: 5000,
    })) || [];

  // If supplier_ids are selected, filter further to goods belonging to those suppliers
  if (supplierIds.length > 0) {
    const supplierIdSet = new Set(supplierIds);
    const [supplierSheets, supplierSheetItems, supplierRegistries, supplierBrands, catalogProducts] =
      await Promise.all([
        supabaseQuery<Array<{ id: string; supplier_id: string }>>(
          c.env,
          "supplier_price_sheets",
          { select: "id,supplier_id", limit: 1000 }
        ).then((r) => r || []),
        supabaseQuery<
          Array<{
            sheet_id: string;
            product_id?: string | null;
            product_sku?: string | null;
          }>
        >(c.env, "supplier_price_sheet_items", {
          select: "sheet_id,product_id,product_sku",
          limit: 5000,
        }).then((r) => r || []),
        cachedTableMirror<Array<{ id: string; brands?: string[] }>>(
          c.env,
          "supplier_registries",
          async () =>
            (await supabaseQuery<Array<{ id: string; brands?: string[] }>>(
              c.env,
              "supplier_registries",
              { select: "id,brands", limit: 1000 }
            )) || []
        ),
        cachedTableMirror<Array<{ supplier_id: string; brand_name: string }>>(
          c.env,
          "supplier_brands",
          async () =>
            (await supabaseQuery<Array<{ supplier_id: string; brand_name: string }>>(
              c.env,
              "supplier_brands",
              { select: "supplier_id,brand_name", limit: 2000 }
            )) || []
        ),
        cachedTableMirror<Array<{ id: string; sku: string; brand?: string }>>(
          c.env,
          "catalog_products",
          async () =>
            (await supabaseQuery<Array<{ id: string; sku: string; brand?: string }>>(
              c.env,
              "catalog_products",
              { select: "id,sku,brand", limit: 2000 }
            )) || []
        ),
      ]);

    const allowedSkus = new Set<string>();
    const allowedProductIds = new Set<string>();

    // 1. Direct supplier price sheet items
    const matchingSupplierSheetIds = new Set(
      supplierSheets
        .filter((ss) => supplierIdSet.has(String(ss.supplier_id || "").trim()))
        .map((ss) => ss.id)
    );
    for (const ssi of supplierSheetItems || []) {
      if (!matchingSupplierSheetIds.has(ssi.sheet_id)) continue;
      if (ssi.product_sku) allowedSkus.add(String(ssi.product_sku).trim().toUpperCase());
      if (ssi.product_id) allowedProductIds.add(String(ssi.product_id).trim());
    }

    // 2. Supplier brands -> catalog_products
    const allowedBrands = new Set<string>();
    for (const sr of supplierRegistries || []) {
      if (!supplierIdSet.has(String(sr.id || "").trim())) continue;
      if (Array.isArray(sr.brands)) {
        for (const b of sr.brands) {
          const norm = String(b || "").trim().toUpperCase();
          if (norm) allowedBrands.add(norm);
        }
      }
    }
    for (const sb of supplierBrands || []) {
      if (!supplierIdSet.has(String(sb.supplier_id || "").trim())) continue;
      const norm = String(sb.brand_name || "").trim().toUpperCase();
      if (norm) allowedBrands.add(norm);
    }

    if (allowedBrands.size > 0) {
      for (const cp of catalogProducts || []) {
        const b = String(cp.brand || "").trim().toUpperCase();
        if (b && allowedBrands.has(b)) {
          if (cp.sku) allowedSkus.add(String(cp.sku).trim().toUpperCase());
          if (cp.id) allowedProductIds.add(String(cp.id).trim());
        }
      }
    }

    eligibleItems = eligibleItems.filter((it) => {
      const skuUpper = String(it.product_sku || "").trim().toUpperCase();
      const pid = String(it.product_id || "").trim();
      return (skuUpper && allowedSkus.has(skuUpper)) || (pid && allowedProductIds.has(pid));
    });
  }

  const enriched = eligibleItems.map((it) => {
    const sheet = sheetById.get(it.sheet_id);
    const sheetBuyers = sheet ? getSheetBuyerIds(sheet) : [];
    const primaryBuyerId = sheetBuyers.find((bid) => buyerIdSet.has(bid)) || sheetBuyers[0] || "";
    return {
      buyer_sheet_item_id: it.id,
      sheet_id: it.sheet_id,
      sheet_name: sheet?.name || "",
      buyer_id: primaryBuyerId,
      buyer_name: buyerNameById.get(primaryBuyerId) || "",
      buyer_sku: it.buyer_sku || "",
      product_sku: it.product_sku || "",
      product_name: it.product_name || "",
      normal_rsp: it.market_price ?? null,
      buyer_price: it.buyer_price ?? null,
      uom: it.uom || "CTN",
      pack_size: it.pack_size || "",
    };
  });

  enriched.sort((a, b) => {
    const aKey = (a.buyer_sku || a.product_sku || a.product_name).toUpperCase();
    const bKey = (b.buyer_sku || b.product_sku || b.product_name).toUpperCase();
    return aKey.localeCompare(bKey);
  });

  return c.json({ items: enriched });
});

// GET /api/trade-campaigns/:id
tradeCampaignsRoutes.get("/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = decodeURIComponent(c.req.param("id") || "").trim();
  const row = await supabaseQuery<TradeCampaignRecord>(c.env, "trade_campaigns", {
    filters: { id },
    single: true,
  });
  if (!row) return c.json({ error: "Campaign not found." }, 404);
  const [enriched] = await enrichCampaignsWithLiveInvoices(c.env, [row]);
  return c.json({ campaign: enriched || row });
});

// POST /api/trade-campaigns
tradeCampaignsRoutes.post("/", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = String(body.name || "").trim();
  const description = String(body.description || "").trim();
  const campaignType = String(body.campaign_type || "RSP Promo").trim() || "RSP Promo";
  const buyerIds = parseStringArray(body.buyer_ids);
  const supplierIds = parseStringArray(body.supplier_ids);
  const startDate = String(body.start_date || "").trim();
  const endDate = String(body.end_date || "").trim();
  const feeType = String(body.fee_type || "One-Time").trim() || "One-Time";
  const feeAmount = Math.max(0, Number(body.fee_amount || 0) || 0);
  const items = sanitizeItems(body.items);

  if (!name) return c.json({ error: "Campaign name is required." }, 400);
  if (buyerIds.length === 0) return c.json({ error: "Select at least one buyer." }, 400);
  if (!isValidYmd(startDate) || !isValidYmd(endDate)) {
    return c.json({ error: "Valid start date and end date (YYYY-MM-DD) are required." }, 400);
  }
  if (endDate < startDate) return c.json({ error: "End date must be on or after start date." }, 400);

  const now = Date.now();
  const actor = String(account.name || account.email || account.id || "Admin");
  const record: TradeCampaignRecord = {
    id: generateCampaignId(),
    name,
    description,
    campaign_type: campaignType,
    buyer_ids: buyerIds,
    supplier_ids: supplierIds,
    start_date: startDate,
    end_date: endDate,
    fee_type: feeType,
    fee_amount: Math.round(feeAmount * 100) / 100,
    items,
    documents: [],
    invoices: [],
    logs: [
      {
        action: "Created Campaign",
        actor,
        detail: `${name} (${campaignType}, ${startDate} to ${endDate})`,
        timestamp: now,
      },
    ],
    created_by: actor,
    updated_by: actor,
    created_at: now,
    updated_at: now,
  };

  const created = await supabaseQuery<TradeCampaignRecord>(c.env, "trade_campaigns", {
    method: "POST",
    body: record,
    single: true,
  });

  await invalidateTableCache(c.env, "trade_campaigns");
  return c.json({ campaign: created || record }, 201);
});

// PATCH /api/trade-campaigns/:id
tradeCampaignsRoutes.patch("/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = decodeURIComponent(c.req.param("id") || "").trim();
  const existing = await supabaseQuery<TradeCampaignRecord>(c.env, "trade_campaigns", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Campaign not found." }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const patch: Record<string, unknown> = {
    updated_by: String(account.name || account.email || account.id || "Admin"),
    updated_at: Date.now(),
  };

  if (body.name !== undefined) {
    const name = String(body.name || "").trim();
    if (!name) return c.json({ error: "Campaign name cannot be empty." }, 400);
    patch.name = name;
  }
  if (body.description !== undefined) patch.description = String(body.description || "").trim();
  if (body.campaign_type !== undefined)
    patch.campaign_type = String(body.campaign_type || "RSP Promo").trim() || "RSP Promo";
  if (body.buyer_ids !== undefined) {
    const buyerIds = parseStringArray(body.buyer_ids);
    if (buyerIds.length === 0) return c.json({ error: "Select at least one buyer." }, 400);
    patch.buyer_ids = buyerIds;
  }
  if (body.supplier_ids !== undefined) patch.supplier_ids = parseStringArray(body.supplier_ids);
  if (body.start_date !== undefined) {
    const s = String(body.start_date || "").trim();
    if (!isValidYmd(s)) return c.json({ error: "Valid start date (YYYY-MM-DD) is required." }, 400);
    patch.start_date = s;
  }
  if (body.end_date !== undefined) {
    const e = String(body.end_date || "").trim();
    if (!isValidYmd(e)) return c.json({ error: "Valid end date (YYYY-MM-DD) is required." }, 400);
    patch.end_date = e;
  }
  const nextStart = String(patch.start_date ?? existing.start_date);
  const nextEnd = String(patch.end_date ?? existing.end_date);
  if (!isValidYmd(nextStart) || !isValidYmd(nextEnd)) {
    return c.json({ error: "Valid start date and end date (YYYY-MM-DD) are required." }, 400);
  }
  if (nextEnd < nextStart) {
    return c.json({ error: "End date must be on or after start date." }, 400);
  }
  if (body.fee_type !== undefined) patch.fee_type = String(body.fee_type || "One-Time").trim();
  if (body.fee_amount !== undefined) {
    const amt = Math.max(0, Number(body.fee_amount || 0) || 0);
    patch.fee_amount = Math.round(amt * 100) / 100;
  }
  if (body.items !== undefined) patch.items = sanitizeItems(body.items);

  const actorName = String(patch.updated_by);
  const existingLogs = Array.isArray(existing.logs) ? existing.logs : [];
  patch.logs = [
    ...existingLogs,
    {
      action: "Updated Campaign",
      actor: actorName,
      detail: `${String(patch.name ?? existing.name)} (${nextStart} to ${nextEnd})`,
      timestamp: Number(patch.updated_at),
    },
  ];

  const updated = await supabaseQuery<TradeCampaignRecord>(c.env, "trade_campaigns", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });

  await invalidateTableCache(c.env, "trade_campaigns");
  return c.json({ campaign: updated || { ...existing, ...patch } });
});

// DELETE /api/trade-campaigns/:id
tradeCampaignsRoutes.delete("/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = decodeURIComponent(c.req.param("id") || "").trim();
  await supabaseQuery(c.env, "trade_campaigns", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateTableCache(c.env, "trade_campaigns");
  return c.json({ ok: true });
});

// POST /api/trade-campaigns/:id/documents (Upload supporting document -> Buyer Documents)
tradeCampaignsRoutes.post("/:id/documents", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  if (!c.env.R2_BUCKET) {
    return c.json({ error: "R2 storage bucket is not configured." }, 500);
  }

  const id = decodeURIComponent(c.req.param("id") || "").trim();
  const campaign = await supabaseQuery<TradeCampaignRecord>(c.env, "trade_campaigns", {
    filters: { id },
    single: true,
  });
  if (!campaign) return c.json({ error: "Campaign not found." }, 404);

  const form = await c.req.formData();
  const rawFile = form.get("file") as unknown;
  if (
    !rawFile ||
    typeof rawFile === "string" ||
    typeof (rawFile as { arrayBuffer?: unknown }).arrayBuffer !== "function"
  ) {
    return c.json({ error: "File is required." }, 400);
  }

  const fileEntry = rawFile as {
    name: string;
    type: string;
    size: number;
    arrayBuffer: () => Promise<ArrayBuffer>;
  };

  const extMatch = fileEntry.name.toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : fileEntry.type === "application/pdf" ? "pdf" : "";
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    return c.json(
      { error: "Unsupported file type. Allowed: PDF, Word, Excel, CSV, PowerPoint, TXT, and images." },
      400
    );
  }
  if (fileEntry.size <= 0 || fileEntry.size > MAX_FILE_BYTES) {
    return c.json({ error: "File must be between 1 byte and 50 MB." }, 400);
  }

  const docLabel = String(form.get("doc_label") || "Supporting Document").trim() || "Supporting Document";
  const rawDesc = String(form.get("description") || "").trim();
  const buyerIdInput = String(form.get("buyer_id") || "").trim();
  const buyerId = buyerIdInput || campaign.buyer_ids?.[0] || null;
  const fileName = String(form.get("file_name") || "").trim() || fileEntry.name || `Document.${ext}`;
  const description = `[Trade Campaign: ${campaign.name}] ${docLabel}${rawDesc ? ` — ${rawDesc}` : ""}`;

  const now = Date.now();
  const docId = `doc-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const r2Key = `documents/buyer/${docId}.${ext}`;
  const contentType = inferContentType(ext, fileEntry.type);

  const buf = await fileEntry.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  const fileHash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  await c.env.R2_BUCKET.put(r2Key, buf, {
    httpMetadata: { contentType },
  });

  const actor = String(account.name || account.email || account.id || "Admin");
  await supabaseQuery(c.env, "documents", {
    method: "POST",
    body: {
      id: docId,
      category: "buyer",
      file_name: fileName,
      description,
      physical_location: "",
      buyer_id: buyerId,
      supplier_id: null,
      staff_name: null,
      allowed_roles: ["Administrator", "Director", "Manager", "Operator", "Staff"],
      allowed_user_ids: [account.id],
      r2_key: r2Key,
      file_size: fileEntry.size,
      uploaded_by: actor,
      is_locked: false,
      file_hash: fileHash,
      doc_number: campaign.id,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  const docEntry: TradeCampaignDocument = {
    document_id: docId,
    file_name: fileName,
    doc_label: docLabel,
    buyer_id: buyerId,
    file_size: fileEntry.size,
    uploaded_by: actor,
    uploaded_at: now,
  };

  const nextDocs = [...(Array.isArray(campaign.documents) ? campaign.documents : []), docEntry];
  const nextLogs = [
    ...(Array.isArray(campaign.logs) ? campaign.logs : []),
    {
      action: "Document Uploaded",
      actor,
      detail: `${fileName} (${docLabel})`,
      timestamp: now,
    },
  ];
  const updated = await supabaseQuery<TradeCampaignRecord>(c.env, "trade_campaigns", {
    method: "PATCH",
    filters: { id },
    body: {
      documents: nextDocs,
      logs: nextLogs,
      updated_by: actor,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "documents", "trade_campaigns");
  return c.json({ document: docEntry, campaign: updated || { ...campaign, documents: nextDocs } }, 201);
});

// DELETE /api/trade-campaigns/:id/documents/:docId
tradeCampaignsRoutes.delete("/:id/documents/:docId", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = decodeURIComponent(c.req.param("id") || "").trim();
  const docId = decodeURIComponent(c.req.param("docId") || "").trim();
  const campaign = await supabaseQuery<TradeCampaignRecord>(c.env, "trade_campaigns", {
    filters: { id },
    single: true,
  });
  if (!campaign) return c.json({ error: "Campaign not found." }, 404);

  const removedDoc = (Array.isArray(campaign.documents) ? campaign.documents : []).find(
    (d) => d.document_id === docId
  );
  const nextDocs = (Array.isArray(campaign.documents) ? campaign.documents : []).filter(
    (d) => d.document_id !== docId
  );

  // Also remove underlying document row & R2 file if unlocked
  const docRow = await supabaseQuery<{ id: string; r2_key?: string; is_locked?: boolean }>(
    c.env,
    "documents",
    { filters: { id: docId }, single: true }
  ).catch(() => null);
  if (docRow && !docRow.is_locked) {
    if (docRow.r2_key && c.env.R2_BUCKET) {
      await c.env.R2_BUCKET.delete(docRow.r2_key).catch(() => undefined);
    }
    await supabaseQuery(c.env, "documents", {
      method: "DELETE",
      filters: { id: docId },
    }).catch(() => undefined);
  }

  const now = Date.now();
  const actor = String(account.name || account.email || account.id || "Admin");
  const nextLogs = [
    ...(Array.isArray(campaign.logs) ? campaign.logs : []),
    {
      action: "Document Removed",
      actor,
      detail: removedDoc?.file_name || docId,
      timestamp: now,
    },
  ];
  const updated = await supabaseQuery<TradeCampaignRecord>(c.env, "trade_campaigns", {
    method: "PATCH",
    filters: { id },
    body: {
      documents: nextDocs,
      logs: nextLogs,
      updated_by: actor,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "documents", "trade_campaigns");
  return c.json({ ok: true, campaign: updated || { ...campaign, documents: nextDocs } });
});

// POST /api/trade-campaigns/:id/invoices (Generate cost-sharing invoice -> Tax Invoice Pending Million)
tradeCampaignsRoutes.post("/:id/invoices", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = decodeURIComponent(c.req.param("id") || "").trim();
  const campaign = await supabaseQuery<TradeCampaignRecord>(c.env, "trade_campaigns", {
    filters: { id },
    single: true,
  });
  if (!campaign) return c.json({ error: "Campaign not found." }, 404);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const recipientTypeRaw = String(body.recipient_type || "Buyer").trim();
  const recipientType: "Buyer" | "Supplier" | "Custom" =
    recipientTypeRaw === "Supplier"
      ? "Supplier"
      : recipientTypeRaw === "Custom"
        ? "Custom"
        : "Buyer";
  const recipientId = String(body.recipient_id || "").trim();
  const amount = Math.round((Number(body.amount || 0) || 0) * 100) / 100;
  const taxType = String(body.tax_type || "SR9").trim() || "SR9";
  const description =
    String(body.description || "").trim() ||
    `Trade Campaign: ${campaign.name} (${campaign.start_date} to ${campaign.end_date})`;
  const invDate = Number(body.inv_date || Date.now()) || Date.now();

  if (amount <= 0) {
    return c.json({ error: "Invoice amount must be greater than 0." }, 400);
  }

  let companyCode = String(body.company_code || "").trim();
  let billTo = String(body.bill_to || "").trim();
  let billingAddress = String(body.billing_address || "").trim();
  let paymentTermsDays = 0;

  if (recipientType === "Buyer") {
    if (!recipientId) return c.json({ error: "Please select a buyer." }, 400);
    const buyer = await supabaseQuery<Record<string, unknown>>(c.env, "buyer_registries", {
      filters: { id: recipientId },
      single: true,
    });
    if (!buyer) return c.json({ error: "Selected buyer not found." }, 404);
    const details = (buyer.company_details || {}) as Record<string, unknown>;
    companyCode = String(buyer.company_code || recipientId).trim();
    billTo = billTo || String(details.company_name || buyer.buyer_name || recipientId).trim();
    paymentTermsDays = Math.max(0, Math.floor(Number(buyer.payment_terms_days || 0)));
    if (!billingAddress) {
      const defAddrId = String(buyer.default_billing_address_id || "").trim();
      if (defAddrId) {
        const addrRow = await supabaseQuery<{ address?: string }>(c.env, "buyer_addresses", {
          select: "address",
          filters: { id: defAddrId },
          single: true,
        }).catch(() => null);
        if (addrRow?.address) billingAddress = String(addrRow.address).trim();
      }
      if (!billingAddress && typeof details.address === "string") {
        billingAddress = details.address.trim();
      }
    }
  } else if (recipientType === "Supplier") {
    if (!recipientId) return c.json({ error: "Please select a supplier." }, 400);
    const supplier = await supabaseQuery<Record<string, unknown>>(c.env, "supplier_registries", {
      filters: { id: recipientId },
      single: true,
    });
    if (!supplier) return c.json({ error: "Selected supplier not found." }, 404);
    companyCode = String(supplier.company_code || recipientId).trim();
    const details = (supplier.company_details || {}) as Record<string, unknown>;
    billTo = billTo || String(details.company_name || supplier.supplier_name || recipientId).trim();
    if (!billingAddress && typeof details.address === "string") {
      billingAddress = details.address.trim();
    }
  } else {
    if (!billTo) return c.json({ error: "Custom recipient name is required." }, 400);
    if (!companyCode) companyCode = "CUSTOM";
  }

  const actor = String(account.name || account.email || account.id || "Admin");
  const createdInvoice = await createUnifiedInvoice(c.env, {
    source: "Trade Campaign",
    million_inv_number: "",
    inv_date: invDate,
    bill_to: billTo,
    billing_address: billingAddress,
    buyer_details: {
      buyer_id: recipientType === "Buyer" ? recipientId : "",
      company_code: companyCode,
      buyer_name: billTo,
      bill_to: billTo,
      billing_address: billingAddress,
      party_type: recipientType === "Supplier" ? "Supplier" : "Buyer",
      payment_terms_days: paymentTermsDays,
      source: "Trade Campaign",
    },
    items: [
      {
        sku: campaign.id,
        product_name: description,
        qty: 1,
        uom: "LOT",
        packing: 1,
        unit_price: amount,
        tax_type: taxType,
      },
    ],
    created_by: actor,
    links: [
      {
        ref_id: campaign.id,
        do_number: "",
      },
    ],
  });

  const now = Date.now();
  const invEntry: TradeCampaignInvoice = {
    invoice_id: createdInvoice.id,
    inv_number: formatInvoiceDisplay(createdInvoice.id, ""),
    million_inv_number: "",
    invoice_status: createdInvoice.status || "Issued",
    recipient_type: recipientType,
    recipient_id: recipientId,
    company_code: createdInvoice.company_code,
    bill_to: createdInvoice.bill_to,
    amount,
    tax_type: taxType,
    grand_total: createdInvoice.grand_total,
    description,
    created_by: actor,
    created_at: now,
  };

  const nextInvoices = [
    ...(Array.isArray(campaign.invoices) ? campaign.invoices : []),
    invEntry,
  ];
  const nextLogs = [
    ...(Array.isArray(campaign.logs) ? campaign.logs : []),
    {
      action: "Invoice Registered",
      actor,
      detail: `${invEntry.inv_number} — ${invEntry.bill_to} ($${Number(invEntry.grand_total || 0).toFixed(2)})`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<TradeCampaignRecord>(c.env, "trade_campaigns", {
    method: "PATCH",
    filters: { id },
    body: {
      invoices: nextInvoices,
      logs: nextLogs,
      updated_by: actor,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "invoices", "trade_campaigns");
  return c.json(
    {
      invoice: invEntry,
      tax_invoice: createdInvoice,
      campaign: updated || { ...campaign, invoices: nextInvoices },
    },
    201
  );
});

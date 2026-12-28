import { Hono } from "hono";
import {
  cachedTableMirror,
  invalidateTableCache,
  supabasePagedQuery,
  supabaseQuery,
} from "../lib/supabase";
import type { AppEnv } from "./users";

export interface BuyerPriceSheetRecord {
  id: string;
  name: string;
  buyer_ids: string[];
  description: string;
  created_at: number;
  updated_at: number;
  buyer_id: string | null;
  chain_id?: string;
  chain_name?: string;
  chain_ids?: string[];
  chain_names?: string[];
}

export interface PriceLogEntry {
  action: string;
  cost_price?: number | null;
  buyer_price?: number | null;
  market_price?: number | null;
  action_by?: string;
  timestamp: number;
}

export interface BuyerPriceSheetItemRecord {
  id: string;
  sheet_id: string;
  product_id?: string | null;
  product_sku: string;
  product_name: string;
  buyer_sku: string;
  cost_price: number | null;
  market_price: number | null;
  promo_price: number | null;
  promo_name: string | null;
  promo_start: string | null;
  promo_end: string | null;
  uom: string;
  pack_size: string;
  status: string;
  price_logs: PriceLogEntry[];
  created_at: number;
  updated_at: number;
  buyer_price: number | null;
  listing_type: string;
  bundle_components?: Array<{ sku: string; product_name: string; qty: number }>;
  is_custom: boolean;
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

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function parsePriceLogs(raw: unknown): PriceLogEntry[] {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }
  return arr.map((entry) => {
    if (!entry || typeof entry !== "object") {
      return { action: "Log", timestamp: Date.now() };
    }
    const rec = entry as Record<string, unknown>;
    if ("retailer_price" in rec && !("buyer_price" in rec)) {
      const { retailer_price, ...rest } = rec;
      return { ...rest, buyer_price: toNullableNumber(retailer_price) } as PriceLogEntry;
    }
    return rec as unknown as PriceLogEntry;
  });
}

export const buyerListingRoutes = new Hono<AppEnv>();

buyerListingRoutes.use("*", async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.ok) {
    await invalidateTableCache(c.env, "buyer_price_sheets", "buyer_price_sheet_items");
  }
});

// GET /api/buyer-listing/catalog (Products from catalog_products + Brands from supplier_brands)
buyerListingRoutes.get("/catalog", async (c) => {
  const [rows, supplierBrandRows] = await Promise.all([
    cachedTableMirror<Array<Record<string, unknown>>>(c.env, "catalog_products", async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "catalog_products", {
        order: "product_name.asc",
        limit: 2000,
      })) || []
    ),
    cachedTableMirror<Array<Record<string, unknown>>>(c.env, "supplier_brands", async () =>
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "supplier_brands", {
        order: "brand_name.asc",
      })) || []
    ),
  ]);

  const brandSet = new Set<string>();
  for (const b of supplierBrandRows || []) {
    const name = String(b.brand_name || "").trim();
    if (name) brandSet.add(name);
  }

  const products = (rows || [])
    .map((r) => {
      const brand = String(r.brand || "").trim();
      if (brand) brandSet.add(brand);
      const rawLand = r.land_price ?? r.cost_price;
      const rawMarket = r.market_price;
      return {
        id: String(r.id || "").trim(),
        sku: String(r.sku || "").trim(),
        product_name: String(r.product_name || "").trim(),
        brand,
        uom: String(r.uom || "CTN").trim(),
        pack_size: String(r.pack_size || "").trim(),
        cost_price: rawLand != null && Number.isFinite(Number(rawLand)) ? Number(rawLand) : null,
        market_price:
          rawMarket != null && Number.isFinite(Number(rawMarket)) ? Number(rawMarket) : null,
      };
    })
    .filter((p) => p.sku)
    .sort((a, b) => a.product_name.localeCompare(b.product_name));

  return c.json({
    products,
    brands: Array.from(brandSet).sort((a, b) => a.localeCompare(b)),
  });
});

// GET /api/buyer-listing/sheets
buyerListingRoutes.get("/sheets", async (c) => {
  const sheets = await cachedTableMirror<BuyerPriceSheetRecord[]>(
    c.env,
    "buyer_price_sheets",
    async () =>
      (await supabaseQuery<BuyerPriceSheetRecord[]>(c.env, "buyer_price_sheets", {
        order: "name.asc",
      })) || []
  );
  return c.json({ sheets });
});

function parseStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return Array.from(
      new Set(val.map((v) => String(v || "").trim()).filter(Boolean))
    );
  }
  return [];
}

function parseBuyerIds(body: Record<string, unknown>): string[] {
  const arr = parseStringArray(body.buyer_ids);
  if (arr.length > 0) return arr;
  if (typeof body.buyer_id === "string" && body.buyer_id.trim()) {
    return [body.buyer_id.trim()];
  }
  return [];
}

function parseChainSelection(body: Record<string, unknown>): {
  chainIds: string[];
  chainNames: string[];
} {
  let chainIds = parseStringArray(body.chain_ids);
  let chainNames = parseStringArray(body.chain_names);
  if (chainIds.length === 0 && typeof body.chain_id === "string" && body.chain_id.trim()) {
    chainIds = [body.chain_id.trim()];
  }
  if (chainNames.length === 0 && typeof body.chain_name === "string" && body.chain_name.trim()) {
    chainNames = [body.chain_name.trim()];
  }
  return { chainIds, chainNames };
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

async function getBuyerSiblingSheets(
  env: AppEnv["Bindings"],
  sheetId: string
): Promise<{ targetSheet: BuyerPriceSheetRecord | null; siblingSheets: BuyerPriceSheetRecord[] }> {
  const sheets =
    (await supabaseQuery<BuyerPriceSheetRecord[]>(env, "buyer_price_sheets")) || [];
  const targetSheet = sheets.find((s) => s.id === sheetId) || null;
  if (!targetSheet) return { targetSheet: null, siblingSheets: [] };
  const buyerIds = new Set(getSheetBuyerIds(targetSheet));
  if (buyerIds.size === 0) {
    return { targetSheet, siblingSheets: [targetSheet] };
  }
  const siblingSheets = sheets.filter((s) =>
    getSheetBuyerIds(s).some((bid) => buyerIds.has(bid))
  );
  return { targetSheet, siblingSheets };
}

async function findDuplicateBuyerSkuInBuyer(
  env: AppEnv["Bindings"],
  sheetId: string,
  candidateSkus: string[],
  excludeItemId?: string
): Promise<{ buyer_sku: string; sheet_name: string } | null> {
  const normalizedTargets = new Set(
    candidateSkus.map((s) => s.trim().toUpperCase()).filter(Boolean)
  );
  if (normalizedTargets.size === 0) return null;

  const { siblingSheets } = await getBuyerSiblingSheets(env, sheetId);
  if (siblingSheets.length === 0) return null;

  const sheetNameById = new Map(siblingSheets.map((s) => [s.id, s.name]));
  const items =
    (await supabaseQuery<BuyerPriceSheetItemRecord[]>(env, "buyer_price_sheet_items", {
      filters: { sheet_id: `in.(${siblingSheets.map((s) => s.id).join(",")})` },
      select: "id,sheet_id,buyer_sku",
    })) || [];

  for (const it of items) {
    if (excludeItemId && it.id === excludeItemId) continue;
    const sku = String(it.buyer_sku || "").trim().toUpperCase();
    if (sku && normalizedTargets.has(sku)) {
      return {
        buyer_sku: sku,
        sheet_name: sheetNameById.get(it.sheet_id) || it.sheet_id,
      };
    }
  }
  return null;
}

// POST /api/buyer-listing/sheets
buyerListingRoutes.post("/sheets", async (c) => {
  const body = await readJsonBody(c);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const buyerIds = parseBuyerIds(body);
  const buyerId = buyerIds[0] || null;
  const { chainIds, chainNames } = parseChainSelection(body);
  const description = typeof body.description === "string" ? body.description.trim() : "";

  if (!name) {
    return c.json({ error: "Sheet Name is required." }, 400);
  }

  const now = Date.now();
  const id = `BPS_${now}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const created = await supabaseQuery<BuyerPriceSheetRecord>(c.env, "buyer_price_sheets", {
    method: "POST",
    body: {
      id,
      name,
      buyer_id: buyerId,
      buyer_ids: buyerIds,
      chain_id: chainIds[0] || "",
      chain_name: chainNames[0] || "",
      chain_ids: chainIds,
      chain_names: chainNames,
      description,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "buyer_price_sheets");
  return c.json({ sheet: created }, 201);
});

// PATCH /api/buyer-listing/sheets/:id
buyerListingRoutes.patch("/sheets/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const buyerIds = parseBuyerIds(body);
  const buyerId = buyerIds[0] || null;
  const { chainIds, chainNames } = parseChainSelection(body);
  const description = typeof body.description === "string" ? body.description.trim() : "";

  if (!name) {
    return c.json({ error: "Sheet Name is required." }, 400);
  }

  const updated = await supabaseQuery<BuyerPriceSheetRecord>(c.env, "buyer_price_sheets", {
    method: "PATCH",
    filters: { id },
    body: {
      name,
      buyer_id: buyerId,
      buyer_ids: buyerIds,
      chain_id: chainIds[0] || "",
      chain_name: chainNames[0] || "",
      chain_ids: chainIds,
      chain_names: chainNames,
      description,
      updated_at: Date.now(),
    },
    single: true,
  });

  if (!updated) {
    return c.json({ error: "Price sheet not found." }, 404);
  }

  await invalidateTableCache(c.env, "buyer_price_sheets");
  return c.json({ sheet: updated });
});

// DELETE /api/buyer-listing/sheets/:id
buyerListingRoutes.delete("/sheets/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "buyer_price_sheet_items", {
    method: "DELETE",
    filters: { sheet_id: id },
  });
  await supabaseQuery(c.env, "buyer_price_sheets", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateTableCache(c.env, "buyer_price_sheets");
  return c.json({ success: true });
});

// GET /api/buyer-listing/items?sheet_id=...&sheet_ids=...&status=...&search=...&page=1&limit=10
buyerListingRoutes.get("/items", async (c) => {
  const sheetId = c.req.query("sheet_id");
  const sheetIdsRaw = c.req.query("sheet_ids");
  const status = c.req.query("status");
  const search = (c.req.query("search") || "").trim();
  const page = Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1);
  const limit = Math.min(1000, Math.max(1, parseInt(c.req.query("limit") || "100", 10) || 100));
  const offset = (page - 1) * limit;

  const filters: Record<string, string> = {};
  if (sheetIdsRaw) {
    const ids = sheetIdsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (ids.length === 0) {
      return c.json({ items: [], total: 0, page, limit, total_pages: 1 });
    }
    filters.sheet_id = `in.(${ids.join(",")})`;
  } else if (sheetId) {
    filters.sheet_id = sheetId;
  }
  if (status && status !== "All") filters.status = status.toLowerCase();

  const rawParams: string[] = [];
  if (search) {
    const safe = search.replace(/[,()*]/g, " ").trim();
    if (safe) {
      const pattern = `*${safe}*`;
      const orExpr = [
        `product_sku.ilike.${pattern}`,
        `product_name.ilike.${pattern}`,
        `buyer_sku.ilike.${pattern}`,
        `listing_type.ilike.${pattern}`,
      ].join(",");
      rawParams.push(`or=(${encodeURIComponent(orExpr)})`);
    }
  }

  const { data, total } = await supabasePagedQuery<BuyerPriceSheetItemRecord>(
    c.env,
    "buyer_price_sheet_items",
    {
      filters: Object.keys(filters).length > 0 ? filters : undefined,
      rawParams: rawParams.length > 0 ? rawParams : undefined,
      order: "product_name.asc",
      limit,
      offset,
    }
  );

  return c.json({
    items: data,
    total,
    page,
    limit,
    total_pages: Math.max(1, Math.ceil(total / limit)),
  });
});

// POST /api/buyer-listing/items/batch (Add multiple catalog items or bundle)
buyerListingRoutes.post("/items/batch", async (c) => {
  const body = await readJsonBody(c);
  const sheetId = typeof body.sheet_id === "string" ? body.sheet_id.trim() : "";
  const itemsInput = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  if (!sheetId || itemsInput.length === 0) {
    return c.json({ error: "Price Sheet and at least one item are required." }, 400);
  }

  const candidateBuyerSkus = itemsInput.map((item) =>
    String(item.buyer_sku || item.product_sku || "").trim().toUpperCase()
  );
  const dupBatch = await findDuplicateBuyerSkuInBuyer(c.env, sheetId, candidateBuyerSkus);
  if (dupBatch) {
    return c.json(
      {
        error: `Buyer SKU "${dupBatch.buyer_sku}" already exists in sheet "${dupBatch.sheet_name}" for this buyer.`,
      },
      409
    );
  }

  const now = Date.now();
  const records = itemsInput.map((item, idx) => {
    const productSku = String(item.product_sku || "").trim().toUpperCase();
    const productName = String(item.product_name || "").trim().toUpperCase();
    const listingType = String(item.listing_type || "Permanent").trim();
    const costPrice = toNullableNumber(item.cost_price);
    const buyerPrice = toNullableNumber(item.buyer_price);
    const marketPrice = toNullableNumber(item.market_price);
    const isCustom = Boolean(item.is_custom);
    const bundleComponents = Array.isArray(item.bundle_components) ? item.bundle_components : [];
    const id = `BPSI_${sheetId}_${productSku}_${listingType.toLowerCase()}_${(now + idx).toString(36)}`;

    return {
      id,
      sheet_id: sheetId,
      product_sku: productSku,
      product_name: productName,
      buyer_sku: String(item.buyer_sku || productSku).trim(),
      cost_price: costPrice,
      buyer_price: buyerPrice,
      market_price: marketPrice,
      uom: String(item.uom || "CTN").trim(),
      pack_size: String(item.pack_size || "").trim(),
      listing_type: listingType,
      status: String(item.status || "active").toLowerCase(),
      is_custom: isCustom,
      bundle_components: bundleComponents,
      price_logs: [
        {
          action: bundleComponents.length > 0 ? "Bundle Registered" : "Item Registered",
          cost_price: costPrice,
          buyer_price: buyerPrice,
          market_price: marketPrice,
          action_by: actionBy,
          timestamp: now,
        },
      ],
      created_at: now,
      updated_at: now,
    };
  });

  const inserted = await supabaseQuery<BuyerPriceSheetItemRecord[]>(
    c.env,
    "buyer_price_sheet_items",
    {
      method: "POST",
      body: records,
    }
  );

  return c.json({ items: inserted || records }, 201);
});

// PATCH /api/buyer-listing/items/bulk (Bulk or Direct Inline Edit save)
buyerListingRoutes.patch("/items/bulk", async (c) => {
  const body = await readJsonBody(c);
  const updates = Array.isArray(body.updates) ? (body.updates as Array<Record<string, unknown>>) : [];
  const remark = typeof body.remark === "string" && body.remark.trim() ? body.remark.trim() : "Bulk Price Updated";
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  if (updates.length === 0) {
    return c.json({ error: "No updates provided." }, 400);
  }

  const now = Date.now();
  for (const upd of updates) {
    const id = String(upd.id || "").trim();
    if (!id) continue;

    const existing = await supabaseQuery<BuyerPriceSheetItemRecord>(
      c.env,
      "buyer_price_sheet_items",
      { filters: { id }, single: true }
    );
    if (!existing) continue;

    const costPrice = "cost_price" in upd ? toNullableNumber(upd.cost_price) : existing.cost_price;
    const buyerPrice = "buyer_price" in upd ? toNullableNumber(upd.buyer_price) : existing.buyer_price;
    const marketPrice = "market_price" in upd ? toNullableNumber(upd.market_price) : existing.market_price;
    const buyerSku = typeof upd.buyer_sku === "string" ? upd.buyer_sku.trim() : existing.buyer_sku;
    const listingType =
      typeof upd.listing_type === "string" && upd.listing_type.trim()
        ? upd.listing_type.trim()
        : existing.listing_type;

    const nextLogs: PriceLogEntry[] = [
      ...parsePriceLogs(existing.price_logs),
      {
        action: remark,
        cost_price: costPrice,
        buyer_price: buyerPrice,
        market_price: marketPrice,
        action_by: actionBy,
        timestamp: now,
      },
    ];

    await supabaseQuery(c.env, "buyer_price_sheet_items", {
      method: "PATCH",
      filters: { id },
      body: {
        buyer_sku: buyerSku,
        cost_price: costPrice,
        buyer_price: buyerPrice,
        market_price: marketPrice,
        listing_type: listingType,
        price_logs: nextLogs,
        updated_at: now,
      },
    });
  }

  return c.json({ success: true, count: updates.length });
});

async function resolveCatalogProductId(
  env: AppEnv["Bindings"],
  rawProductId: unknown,
  productSku: string
): Promise<string | null> {
  const explicit = typeof rawProductId === "string" ? rawProductId.trim() : "";
  if (explicit) return explicit;
  const cleanSku = productSku.trim().toUpperCase();
  if (!cleanSku) return null;
  const rows = await supabaseQuery<Array<{ id: string }>>(env, "catalog_products", {
    filters: { sku: cleanSku },
    select: "id",
    limit: 1,
  });
  return rows?.[0]?.id || null;
}

// POST /api/buyer-listing/items
buyerListingRoutes.post("/items", async (c) => {
  const body = await readJsonBody(c);
  const sheetId = typeof body.sheet_id === "string" ? body.sheet_id.trim() : "";
  const productSku = typeof body.product_sku === "string" ? body.product_sku.trim().toUpperCase() : "";
  const productName = typeof body.product_name === "string" ? body.product_name.trim().toUpperCase() : "";
  const buyerSku = typeof body.buyer_sku === "string" ? body.buyer_sku.trim().toUpperCase() : "";
  const uom = typeof body.uom === "string" && body.uom.trim() ? body.uom.trim() : "CTN";
  const packSize = typeof body.pack_size === "string" ? body.pack_size.trim() : "";
  const listingType =
    typeof body.listing_type === "string" && body.listing_type.trim()
      ? body.listing_type.trim()
      : "Permanent";
  const status =
    typeof body.status === "string" && body.status.trim()
      ? body.status.trim().toLowerCase()
      : "active";
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const costPrice = toNullableNumber(body.cost_price);
  const buyerPrice = toNullableNumber(body.buyer_price);
  const marketPrice = toNullableNumber(body.market_price);

  if (!sheetId || !productSku || !productName) {
    return c.json({ error: "Price Sheet, Product SKU, and Product Name are required." }, 400);
  }

  if (buyerSku) {
    const dup = await findDuplicateBuyerSkuInBuyer(c.env, sheetId, [buyerSku]);
    if (dup) {
      return c.json(
        {
          error: `Buyer SKU "${dup.buyer_sku}" already exists in sheet "${dup.sheet_name}" for this buyer.`,
        },
        409
      );
    }
  }

  const now = Date.now();
  const productId = await resolveCatalogProductId(c.env, body.product_id, productSku);
  const id = `BPSI_${sheetId}_${productSku}_${listingType.toLowerCase()}_${now.toString(36)}`;
  const initialLogs: PriceLogEntry[] = [
    {
      action: "Item Registered",
      cost_price: costPrice,
      buyer_price: buyerPrice,
      market_price: marketPrice,
      action_by: actionBy,
      timestamp: now,
    },
  ];

  const created = await supabaseQuery<BuyerPriceSheetItemRecord>(
    c.env,
    "buyer_price_sheet_items",
    {
      method: "POST",
      body: {
        id,
        sheet_id: sheetId,
        product_id: productId,
        product_sku: productSku,
        product_name: productName,
        buyer_sku: buyerSku,
        cost_price: costPrice,
        buyer_price: buyerPrice,
        market_price: marketPrice,
        uom,
        pack_size: packSize,
        listing_type: listingType,
        status,
        price_logs: initialLogs,
        created_at: now,
        updated_at: now,
      },
      single: true,
    }
  );

  return c.json({ item: created }, 201);
});

// POST /api/buyer-listing/quick-register (Register item to buyer listing; auto-creates sheet if buyer has none)
buyerListingRoutes.post("/quick-register", async (c) => {
  const body = await readJsonBody(c);
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const buyerName = typeof body.buyer_name === "string" ? body.buyer_name.trim() : "";
  const chainId = typeof body.chain_id === "string" ? body.chain_id.trim() : "";
  const productSku = typeof body.product_sku === "string" ? body.product_sku.trim().toUpperCase() : "";
  const productName = typeof body.product_name === "string" ? body.product_name.trim().toUpperCase() : "";
  const buyerSku = typeof body.buyer_sku === "string" ? body.buyer_sku.trim().toUpperCase() : "";
  const uom = typeof body.uom === "string" && body.uom.trim() ? body.uom.trim() : "CTN";
  const packSize = typeof body.pack_size === "string" ? body.pack_size.trim() : "";
  const listingType =
    typeof body.listing_type === "string" && body.listing_type.trim()
      ? body.listing_type.trim()
      : "Permanent";
  const buyerPrice = toNullableNumber(body.buyer_price);
  const costPriceInput = toNullableNumber(body.cost_price);
  const marketPriceInput = toNullableNumber(body.market_price);
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  if (!buyerId || !productSku || !buyerSku) {
    return c.json({ error: "Buyer, Product SKU, and Buyer SKU are required." }, 400);
  }

  const now = Date.now();
  const sheets =
    (await supabaseQuery<BuyerPriceSheetRecord[]>(c.env, "buyer_price_sheets")) || [];

  const buyerSheets = sheets.filter(
    (s) => s.buyer_id === buyerId || (Array.isArray(s.buyer_ids) && s.buyer_ids.includes(buyerId))
  );

  // Enforce Buyer SKU uniqueness across ALL sheets of this buyer
  if (buyerSheets.length > 0) {
    const allBuyerItems =
      (await supabaseQuery<BuyerPriceSheetItemRecord[]>(c.env, "buyer_price_sheet_items", {
        filters: { sheet_id: `in.(${buyerSheets.map((s) => s.id).join(",")})` },
      })) || [];
    const existingMatch = allBuyerItems.find((it) => {
      const itBuyerSku = String(it.buyer_sku || "").trim().toUpperCase();
      const itProdSku = String(it.product_sku || "").trim().toUpperCase();
      if (buyerSku) {
        return itBuyerSku === buyerSku.toUpperCase();
      }
      return !itBuyerSku && itProdSku === productSku.toUpperCase();
    });
    if (existingMatch) {
      const matchedSheet = buyerSheets.find((s) => s.id === existingMatch.sheet_id);
      return c.json({
        sheet_id: existingMatch.sheet_id,
        sheet_name: matchedSheet?.name || "",
        created_sheet: false,
        already_registered: true,
        item: existingMatch,
      });
    }
  }

  const sheetHasChain = (s: BuyerPriceSheetRecord, cid: string) => {
    const ids = Array.isArray(s.chain_ids) && s.chain_ids.length > 0
      ? s.chain_ids
      : s.chain_id
        ? [s.chain_id]
        : [];
    return ids.includes(cid);
  };
  const sheetIsAllChains = (s: BuyerPriceSheetRecord) => {
    const ids = Array.isArray(s.chain_ids) ? s.chain_ids : [];
    return ids.length === 0 && !String(s.chain_id || "").trim();
  };

  let targetSheet =
    (chainId ? buyerSheets.find((s) => sheetHasChain(s, chainId)) : undefined) ||
    buyerSheets.find((s) => sheetIsAllChains(s)) ||
    buyerSheets[0];
  let createdSheet = false;

  if (!targetSheet) {
    const sheetId = `BPS_${now}_${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const sheetName = buyerName ? `${buyerName} Listing` : `Buyer ${buyerId} Listing`;
    const created = await supabaseQuery<BuyerPriceSheetRecord>(c.env, "buyer_price_sheets", {
      method: "POST",
      body: {
        id: sheetId,
        name: sheetName,
        buyer_id: buyerId,
        buyer_ids: [buyerId],
        description: "Auto-created from PO/RTV Upload",
        created_at: now,
        updated_at: now,
      },
      single: true,
    });
    targetSheet = created || {
      id: sheetId,
      name: sheetName,
      buyer_id: buyerId,
      buyer_ids: [buyerId],
      description: "Auto-created from PO/RTV Upload",
      created_at: now,
      updated_at: now,
    };
    createdSheet = true;
    await invalidateTableCache(c.env, "buyer_price_sheets");
  }

  const resolvedName = productName || productSku;
  const quickProductId = await resolveCatalogProductId(c.env, body.product_id, productSku);
  let resolvedCostPrice = costPriceInput;
  if (resolvedCostPrice == null) {
    const catRows = await supabaseQuery<Array<{ land_price?: number | null; cost_price?: number | null }>>(
      c.env,
      "catalog_products",
      { filters: { sku: productSku }, limit: 1 }
    );
    const catLand = catRows?.[0]?.land_price ?? catRows?.[0]?.cost_price;
    if (catLand != null) {
      resolvedCostPrice = toNullableNumber(catLand);
    }
  }
  const id = `BPSI_${targetSheet.id}_${productSku}_permanent_${now.toString(36)}`;
  const initialLogs: PriceLogEntry[] = [
    {
      action: "Quick Registered from PO/RTV",
      buyer_price: buyerPrice,
      action_by: actionBy,
      timestamp: now,
    },
  ];

  const createdItem = await supabaseQuery<BuyerPriceSheetItemRecord>(
    c.env,
    "buyer_price_sheet_items",
    {
      method: "POST",
      body: {
        id,
        sheet_id: targetSheet.id,
        product_id: quickProductId,
        product_sku: productSku,
        product_name: resolvedName,
        buyer_sku: buyerSku,
        cost_price: resolvedCostPrice,
        buyer_price: buyerPrice,
        market_price: marketPriceInput,
        uom,
        pack_size: packSize,
        listing_type: listingType,
        status: "active",
        price_logs: initialLogs,
        created_at: now,
        updated_at: now,
      },
      single: true,
    }
  );

  return c.json(
    {
      sheet_id: targetSheet.id,
      sheet_name: targetSheet.name,
      created_sheet: createdSheet,
      already_registered: false,
      item: createdItem,
    },
    201
  );
});

// PATCH /api/buyer-listing/items/:id
buyerListingRoutes.patch("/items/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  const existing = await supabaseQuery<BuyerPriceSheetItemRecord>(
    c.env,
    "buyer_price_sheet_items",
    { filters: { id }, single: true }
  );
  if (!existing) {
    return c.json({ error: "Listing item not found." }, 404);
  }

  const productSku =
    typeof body.product_sku === "string" && body.product_sku.trim()
      ? body.product_sku.trim()
      : existing.product_sku;
  const productName =
    typeof body.product_name === "string" && body.product_name.trim()
      ? body.product_name.trim().toUpperCase()
      : String(existing.product_name || "").toUpperCase();
  const buyerSku =
    typeof body.buyer_sku === "string" ? body.buyer_sku.trim().toUpperCase() : String(existing.buyer_sku || "").toUpperCase();
  if (buyerSku && buyerSku !== String(existing.buyer_sku || "").trim().toUpperCase()) {
    const dup = await findDuplicateBuyerSkuInBuyer(c.env, existing.sheet_id, [buyerSku], id);
    if (dup) {
      return c.json(
        {
          error: `Buyer SKU "${dup.buyer_sku}" already exists in sheet "${dup.sheet_name}" for this buyer.`,
        },
        409
      );
    }
  }
  const uom =
    typeof body.uom === "string" && body.uom.trim() ? body.uom.trim() : existing.uom;
  const packSize =
    typeof body.pack_size === "string" ? body.pack_size.trim() : existing.pack_size;
  const listingType =
    typeof body.listing_type === "string" && body.listing_type.trim()
      ? body.listing_type.trim()
      : existing.listing_type;
  const status =
    typeof body.status === "string" && body.status.trim()
      ? body.status.trim().toLowerCase()
      : existing.status;

  const costPrice =
    "cost_price" in body ? toNullableNumber(body.cost_price) : existing.cost_price;
  const buyerPrice =
    "buyer_price" in body ? toNullableNumber(body.buyer_price) : existing.buyer_price;
  const marketPrice =
    "market_price" in body ? toNullableNumber(body.market_price) : existing.market_price;

  const now = Date.now();
  const statusChanged = status !== String(existing.status || "active").trim().toLowerCase();
  const logAction = statusChanged
    ? status === "delisted"
      ? "SKU Delisted"
      : "SKU Re-Listed"
    : "Price / Item Updated";
  const nextLogs: PriceLogEntry[] = [
    ...parsePriceLogs(existing.price_logs),
    {
      action: logAction,
      cost_price: costPrice,
      buyer_price: buyerPrice,
      market_price: marketPrice,
      action_by: actionBy,
      timestamp: now,
    },
  ];

  const updatedProductId = await resolveCatalogProductId(
    c.env,
    body.product_id ?? existing.product_id,
    productSku
  );

  const updated = await supabaseQuery<BuyerPriceSheetItemRecord>(
    c.env,
    "buyer_price_sheet_items",
    {
      method: "PATCH",
      filters: { id },
      body: {
        product_id: updatedProductId,
        product_sku: productSku,
        product_name: productName,
        buyer_sku: buyerSku,
        cost_price: costPrice,
        buyer_price: buyerPrice,
        market_price: marketPrice,
        uom,
        pack_size: packSize,
        listing_type: listingType,
        status,
        price_logs: nextLogs,
        updated_at: now,
      },
      single: true,
    }
  );

  return c.json({ item: updated });
});

// POST /api/buyer-listing/items/move (Move items to another sheet of the same buyer)
buyerListingRoutes.post("/items/move", async (c) => {
  const body = await readJsonBody(c);
  const itemIds = parseStringArray(body.item_ids);
  const targetSheetId = typeof body.target_sheet_id === "string" ? body.target_sheet_id.trim() : "";
  const actionBy =
    typeof body.action_by === "string" && body.action_by ? body.action_by : "Operator";

  if (itemIds.length === 0 || !targetSheetId) {
    return c.json({ error: "item_ids and target_sheet_id are required." }, 400);
  }

  const sheets =
    (await supabaseQuery<BuyerPriceSheetRecord[]>(c.env, "buyer_price_sheets")) || [];
  const sheetById = new Map(sheets.map((s) => [s.id, s]));
  const targetSheet = sheetById.get(targetSheetId);
  if (!targetSheet) {
    return c.json({ error: "Target sheet not found." }, 404);
  }
  const targetBuyers = new Set(getSheetBuyerIds(targetSheet));

  const items =
    (await supabaseQuery<BuyerPriceSheetItemRecord[]>(c.env, "buyer_price_sheet_items", {
      filters: { id: `in.(${itemIds.join(",")})` },
    })) || [];
  if (items.length === 0) {
    return c.json({ error: "No matching listing items found." }, 404);
  }

  for (const it of items) {
    const srcSheet = sheetById.get(it.sheet_id);
    if (!srcSheet) {
      return c.json({ error: "Source sheet not found." }, 404);
    }
    const srcBuyers = getSheetBuyerIds(srcSheet);
    if (
      targetBuyers.size > 0 &&
      srcBuyers.length > 0 &&
      !srcBuyers.some((b) => targetBuyers.has(b))
    ) {
      return c.json(
        { error: "Items can only be moved between sheets belonging to the same buyer." },
        400
      );
    }
  }

  const now = Date.now();
  let movedCount = 0;
  for (const it of items) {
    if (it.sheet_id === targetSheetId) continue;
    const srcName = sheetById.get(it.sheet_id)?.name || it.sheet_id;
    const nextLogs: PriceLogEntry[] = [
      ...parsePriceLogs(it.price_logs),
      {
        action: `Moved from "${srcName}" to "${targetSheet.name}"`,
        cost_price: it.cost_price,
        buyer_price: it.buyer_price,
        market_price: it.market_price,
        action_by: actionBy,
        timestamp: now,
      },
    ];
    await supabaseQuery(c.env, "buyer_price_sheet_items", {
      method: "PATCH",
      filters: { id: it.id },
      body: {
        sheet_id: targetSheetId,
        price_logs: nextLogs,
        updated_at: now,
      },
    });
    movedCount++;
  }

  return c.json({ success: true, moved_count: movedCount, target_sheet_id: targetSheetId });
});

// DELETE /api/buyer-listing/items/:id
buyerListingRoutes.delete("/items/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "buyer_price_sheet_items", {
    method: "DELETE",
    filters: { id },
  });
  return c.json({ success: true });
});

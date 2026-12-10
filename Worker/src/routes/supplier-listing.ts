import { Hono } from "hono";
import { supabaseQuery } from "../lib/supabase";
import type { AppEnv } from "./users";
import type { CatalogProductRecord } from "./catalog-products";

export interface SupplierPriceSheetRecord {
  id: string;
  name: string;
  supplier_id: string;
  brand_id: string | null;
  address_id: string | null;
  origin: string;
  currency: string;
  description: string;
  created_at: number;
  updated_at: number;
}

export interface SupplierPriceLogEntry {
  action: string;
  cost_price?: number | null;
  action_by?: string;
  timestamp: number;
}

export interface SupplierPriceSheetItemRecord {
  id: string;
  sheet_id: string;
  product_id: string | null;
  product_sku: string | null;
  supplier_sku: string;
  supplier_product_name: string;
  cost_price: number | null;
  uom: string;
  pack_size: string;
  moq: number | null;
  lead_time_days: number | null;
  status: string;
  price_logs: SupplierPriceLogEntry[];
  created_at: number;
  updated_at: number;
}

async function readJsonBody(c: { req: { json: <T>() => Promise<T> } }): Promise<Record<string, unknown>> {
  try {
    const data = await c.req.json<Record<string, unknown>>();
    return data && typeof data === "object" && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

function toNullableInt(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  const num = Math.round(Number(val));
  return Number.isFinite(num) ? num : null;
}

export const supplierListingRoutes = new Hono<AppEnv>();

// GET /api/supplier-listing/sheets
supplierListingRoutes.get("/sheets", async (c) => {
  const supplierId = (c.req.query("supplier_id") || "").trim();
  const filters: Record<string, string> = {};
  if (supplierId) filters.supplier_id = supplierId;

  const sheets =
    (await supabaseQuery<SupplierPriceSheetRecord[]>(c.env, "supplier_price_sheets", {
      filters,
      order: "updated_at.desc",
      limit: 500,
    })) || [];

  return c.json({ sheets });
});

// POST /api/supplier-listing/sheets
supplierListingRoutes.post("/sheets", async (c) => {
  const body = await readJsonBody(c);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const supplierId = typeof body.supplier_id === "string" ? body.supplier_id.trim() : "";
  const brandId = typeof body.brand_id === "string" && body.brand_id.trim() ? body.brand_id.trim() : null;
  const addressId =
    typeof body.address_id === "string" && body.address_id.trim() ? body.address_id.trim() : null;
  const origin = typeof body.origin === "string" ? body.origin.trim() : "";
  const currency = typeof body.currency === "string" && body.currency.trim() ? body.currency.trim().toUpperCase() : "SGD";
  const description = typeof body.description === "string" ? body.description.trim() : "";

  if (!name || !supplierId) {
    return c.json({ error: "Sheet Name and Supplier are required." }, 400);
  }

  const now = Date.now();
  const id = `sps-${now}-${Math.random().toString(36).slice(2, 7)}`;

  const created = await supabaseQuery<SupplierPriceSheetRecord>(c.env, "supplier_price_sheets", {
    method: "POST",
    body: {
      id,
      name,
      supplier_id: supplierId,
      brand_id: brandId,
      address_id: addressId,
      origin,
      currency,
      description,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ sheet: created }, 201);
});

// PATCH /api/supplier-listing/sheets/:id
supplierListingRoutes.patch("/sheets/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);

  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
  if (typeof body.supplier_id === "string" && body.supplier_id.trim()) {
    patch.supplier_id = body.supplier_id.trim();
  }
  if (body.brand_id !== undefined) {
    patch.brand_id = typeof body.brand_id === "string" && body.brand_id.trim() ? body.brand_id.trim() : null;
  }
  if (body.address_id !== undefined) {
    patch.address_id =
      typeof body.address_id === "string" && body.address_id.trim() ? body.address_id.trim() : null;
  }
  if (typeof body.origin === "string") patch.origin = body.origin.trim();
  if (typeof body.currency === "string" && body.currency.trim()) {
    patch.currency = body.currency.trim().toUpperCase();
  }
  if (typeof body.description === "string") patch.description = body.description.trim();

  const updated = await supabaseQuery<SupplierPriceSheetRecord>(c.env, "supplier_price_sheets", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });

  if (!updated) {
    return c.json({ error: "Supplier sheet not found." }, 404);
  }
  return c.json({ sheet: updated });
});

// DELETE /api/supplier-listing/sheets/:id
supplierListingRoutes.delete("/sheets/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "supplier_price_sheet_items", {
    method: "DELETE",
    filters: { sheet_id: id },
  });
  await supabaseQuery(c.env, "supplier_price_sheets", {
    method: "DELETE",
    filters: { id },
  });
  return c.json({ deleted: true, id });
});

// GET /api/supplier-listing/items
supplierListingRoutes.get("/items", async (c) => {
  const sheetId = (c.req.query("sheet_id") || "").trim();
  const linked = (c.req.query("linked") || "").trim();
  const search = (c.req.query("search") || "").trim().toLowerCase();

  const filters: Record<string, string> = {};
  if (sheetId) filters.sheet_id = sheetId;

  let items =
    (await supabaseQuery<SupplierPriceSheetItemRecord[]>(c.env, "supplier_price_sheet_items", {
      filters,
      order: "updated_at.desc",
      limit: 2000,
    })) || [];

  if (linked === "linked") {
    items = items.filter((it) => Boolean(it.product_sku && it.product_sku.trim()));
  } else if (linked === "unlinked") {
    items = items.filter((it) => !it.product_sku || !it.product_sku.trim());
  }

  if (search) {
    items = items.filter(
      (it) =>
        (it.supplier_sku || "").toLowerCase().includes(search) ||
        (it.supplier_product_name || "").toLowerCase().includes(search) ||
        (it.product_sku || "").toLowerCase().includes(search)
    );
  }

  return c.json({ items });
});

async function resolveCatalogProductId(
  env: AppEnv["Bindings"],
  rawProductId: unknown,
  productSku: string | null
): Promise<string | null> {
  const explicit = typeof rawProductId === "string" ? rawProductId.trim() : "";
  if (explicit) return explicit;
  const cleanSku = (productSku || "").trim().toUpperCase();
  if (!cleanSku) return null;
  const rows = await supabaseQuery<Array<{ id: string }>>(env, "catalog_products", {
    filters: { sku: cleanSku },
    select: "id",
    limit: 1,
  });
  return rows?.[0]?.id || null;
}

// POST /api/supplier-listing/items
supplierListingRoutes.post("/items", async (c) => {
  const body = await readJsonBody(c);
  const sheetId = typeof body.sheet_id === "string" ? body.sheet_id.trim() : "";
  const supplierSku = typeof body.supplier_sku === "string" ? body.supplier_sku.trim() : "";
  const supplierProductName =
    typeof body.supplier_product_name === "string" ? body.supplier_product_name.trim() : "";
  const productSku =
    typeof body.product_sku === "string" && body.product_sku.trim()
      ? body.product_sku.trim().toUpperCase()
      : null;

  if (!sheetId || (!supplierSku && !supplierProductName)) {
    return c.json({ error: "Sheet ID and Supplier SKU or Product Name are required." }, 400);
  }

  const now = Date.now();
  const costPrice = toNullableNumber(body.cost_price);
  const actionBy = typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "System";

  const logs: SupplierPriceLogEntry[] = [
    {
      action: "Created",
      cost_price: costPrice,
      action_by: actionBy,
      timestamp: now,
    },
  ];

  const id = `spi-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const productId = await resolveCatalogProductId(c.env, body.product_id, productSku);
  const created = await supabaseQuery<SupplierPriceSheetItemRecord>(c.env, "supplier_price_sheet_items", {
    method: "POST",
    body: {
      id,
      sheet_id: sheetId,
      product_id: productId,
      product_sku: productSku,
      supplier_sku: supplierSku,
      supplier_product_name: supplierProductName,
      cost_price: costPrice,
      uom: typeof body.uom === "string" && body.uom.trim() ? body.uom.trim() : "CTN",
      pack_size: typeof body.pack_size === "string" ? body.pack_size.trim() : "",
      moq: toNullableInt(body.moq),
      lead_time_days: toNullableInt(body.lead_time_days),
      status: typeof body.status === "string" && body.status.trim() ? body.status.trim() : "Active",
      price_logs: logs,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await supabaseQuery(c.env, "supplier_price_sheets", {
    method: "PATCH",
    filters: { id: sheetId },
    body: { updated_at: now },
  });

  return c.json({ item: created }, 201);
});

// PATCH /api/supplier-listing/items/:id
supplierListingRoutes.patch("/items/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);

  const existing = await supabaseQuery<SupplierPriceSheetItemRecord>(c.env, "supplier_price_sheet_items", {
    filters: { id },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "Supplier sheet item not found." }, 404);
  }

  const now = Date.now();
  const patch: Record<string, unknown> = { updated_at: now };

  if (body.product_sku !== undefined || body.product_id !== undefined) {
    const nextSku =
      typeof body.product_sku === "string" && body.product_sku.trim()
        ? body.product_sku.trim().toUpperCase()
        : null;
    patch.product_sku = nextSku;
    patch.product_id = await resolveCatalogProductId(c.env, body.product_id, nextSku);
  }
  if (typeof body.supplier_sku === "string") patch.supplier_sku = body.supplier_sku.trim();
  if (typeof body.supplier_product_name === "string") {
    patch.supplier_product_name = body.supplier_product_name.trim();
  }
  if (typeof body.uom === "string" && body.uom.trim()) patch.uom = body.uom.trim();
  if (typeof body.pack_size === "string") patch.pack_size = body.pack_size.trim();
  if (body.moq !== undefined) patch.moq = toNullableInt(body.moq);
  if (body.lead_time_days !== undefined) patch.lead_time_days = toNullableInt(body.lead_time_days);
  if (typeof body.status === "string" && body.status.trim()) patch.status = body.status.trim();

  if (body.cost_price !== undefined) {
    const nextCost = toNullableNumber(body.cost_price);
    patch.cost_price = nextCost;
    if (nextCost !== existing.cost_price) {
      const actionBy =
        typeof body.action_by === "string" && body.action_by.trim() ? body.action_by.trim() : "System";
      const prevLogs = Array.isArray(existing.price_logs) ? existing.price_logs : [];
      patch.price_logs = [
        {
          action: "Cost Updated",
          cost_price: nextCost,
          action_by: actionBy,
          timestamp: now,
        },
        ...prevLogs,
      ].slice(0, 50);
    }
  }

  const updated = await supabaseQuery<SupplierPriceSheetItemRecord>(c.env, "supplier_price_sheet_items", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });

  return c.json({ item: updated });
});

// POST /api/supplier-listing/items/:id/promote (Add supplier item into catalog_products and link)
supplierListingRoutes.post("/items/:id/promote", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);

  const item = await supabaseQuery<SupplierPriceSheetItemRecord>(c.env, "supplier_price_sheet_items", {
    filters: { id },
    single: true,
  });
  if (!item) {
    return c.json({ error: "Supplier sheet item not found." }, 404);
  }

  const sku = (
    typeof body.sku === "string" && body.sku.trim() ? body.sku.trim() : item.supplier_sku
  ).toUpperCase();
  const productName =
    typeof body.product_name === "string" && body.product_name.trim()
      ? body.product_name.trim()
      : item.supplier_product_name;
  const brand = typeof body.brand === "string" ? body.brand.trim() : "";

  if (!sku || !productName) {
    return c.json({ error: "Internal SKU and Product Name are required to add to Catalog Products." }, 400);
  }

  const now = Date.now();
  const existingProduct = await supabaseQuery<CatalogProductRecord[]>(c.env, "catalog_products", {
    filters: { sku },
    limit: 1,
  });

  let catalogProduct = existingProduct?.[0] || null;
  if (!catalogProduct) {
    const catId = `cat-${sku.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${now.toString(36).slice(-4)}`;
    catalogProduct = await supabaseQuery<CatalogProductRecord>(c.env, "catalog_products", {
      method: "POST",
      body: {
        id: catId,
        sku,
        product_name: productName,
        brand,
        category: "",
        uom: item.uom || "CTN",
        pack_size: item.pack_size || "",
        single_barcode: "",
        carton_barcode: "",
        image_url: "",
        description: "",
        status: "Active",
        is_salable: body.is_salable !== false,
        carton_weight: "",
        shelf_life: "",
        storage_condition: "",
        created_at: now,
        updated_at: now,
      },
      single: true,
    });
  }

  const updatedItem = await supabaseQuery<SupplierPriceSheetItemRecord>(c.env, "supplier_price_sheet_items", {
    method: "PATCH",
    filters: { id },
    body: {
      product_id: catalogProduct?.id || null,
      product_sku: sku,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ item: updatedItem, product: catalogProduct });
});

// DELETE /api/supplier-listing/items/:id
supplierListingRoutes.delete("/items/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "supplier_price_sheet_items", {
    method: "DELETE",
    filters: { id },
  });
  return c.json({ deleted: true, id });
});

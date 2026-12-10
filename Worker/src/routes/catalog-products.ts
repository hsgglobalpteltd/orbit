import { Hono } from "hono";
import {
  cachedTableMirror,
  invalidateTableCache,
  supabaseQuery,
} from "../lib/supabase";
import type { AppEnv } from "./users";

export type CatalogProductStatus = "Active" | "Dormant" | "Delist";

export interface CatalogProductRecord {
  id: string;
  sku: string;
  product_name: string;
  brand: string;
  category: string;
  uom: string;
  pack_size: string;
  single_barcode: string;
  carton_barcode: string;
  image_url: string;
  image_front_url: string;
  image_side_url: string;
  image_back_url: string;
  image_nutrition_url: string;
  description: string;
  status: CatalogProductStatus | string;
  is_salable: boolean;
  sell_b2b: boolean;
  sell_b2c: boolean;
  sell_tiktok: boolean;
  sell_shopee: boolean;
  carton_weight: string;
  single_weight_g: number | null;
  volume_ml: string;
  pallet_size: number | null;
  carton_l_mm: number | null;
  carton_w_mm: number | null;
  carton_h_mm: number | null;
  ea_facing_mm: number | null;
  ea_depth_mm: number | null;
  ea_height_mm: number | null;
  has_display_box: boolean;
  display_box_same_as_carton: boolean;
  display_box_l_mm: number | null;
  display_box_w_mm: number | null;
  display_box_h_mm: number | null;
  ea_unit_type: string;
  packaging_material: string;
  handling_flags: string[];
  shelf_life: string;
  storage_condition: string;
  created_at: number;
  updated_at: number;
}

const VALID_STATUSES: CatalogProductStatus[] = ["Active", "Dormant", "Delist"];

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

export const catalogProductsRoutes = new Hono<AppEnv>();

// POST /api/catalog-products/upload-image (Upload product thumbnail to R2)
catalogProductsRoutes.post("/upload-image", async (c) => {
  if (!c.env.R2_BUCKET) return c.json({ error: "Storage bucket not configured." }, 500);
  const body = await readJsonBody(c);
  const dataUrl = typeof body.image_base64 === "string" ? body.image_base64.trim() : "";
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    return c.json({ error: "Invalid image data." }, 400);
  }
  const mime = match[1];
  const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
  const binStr = atob(match[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

  const hint =
    typeof body.sku === "string" && body.sku.trim()
      ? body.sku.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-")
      : `product-${Date.now()}`;
  const slot =
    typeof body.slot === "string" && body.slot.trim() && body.slot.trim() !== "display"
      ? `-${body.slot.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "")}`
      : "";
  const filename = `${hint}${slot}.${ext}`;
  await c.env.R2_BUCKET.put(`catalog/products/${filename}`, bytes, {
    httpMetadata: { contentType: mime },
  });

  const imageUrl = `https://orbit.hsgglobalpteltd.workers.dev/api/catalog-products/image/${filename}?v=${Date.now()}`;
  return c.json({ image_url: imageUrl });
});

// GET /api/catalog-products/image/:filename
catalogProductsRoutes.get("/image/:filename", async (c) => {
  if (!c.env.R2_BUCKET) return c.notFound();
  const filename = c.req.param("filename").replace(/[^a-zA-Z0-9._-]/g, "");
  const obj = await c.env.R2_BUCKET.get(`catalog/products/${filename}`);
  if (!obj) return c.notFound();
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=31536000");
  return new Response(obj.body, { headers });
});

// GET /api/catalog-products
catalogProductsRoutes.get("/", async (c) => {
  const status = (c.req.query("status") || "").trim();
  const salable = (c.req.query("salable") || "").trim();
  const channel = (c.req.query("channel") || "").trim();
  const brand = (c.req.query("brand") || "").trim();
  const search = (c.req.query("search") || "").trim();
  const page = Math.max(1, Number(c.req.query("page") || 1) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(c.req.query("page_size") || 50) || 50));

  const allProducts = await cachedTableMirror<CatalogProductRecord[]>(
    c.env,
    "catalog_products",
    async () =>
      (await supabaseQuery<CatalogProductRecord[]>(c.env, "catalog_products", {
        order: "product_name.asc",
        limit: 2000,
      })) || []
  );

  const brands = Array.from(
    new Set(allProducts.map((r) => String(r.brand || "").trim()).filter(Boolean))
  ).sort((a, b) => a.localeCompare(b));

  const qLower = search.toLowerCase();
  const filtered = allProducts.filter((p) => {
    if (status && status !== "All" && p.status !== status) return false;
    if (salable === "salable" && p.is_salable !== true) return false;
    if (salable === "non_salable" && p.is_salable !== false) return false;
    if (channel === "b2b" && p.sell_b2b !== true) return false;
    if (channel === "b2c" && p.sell_b2c !== true) return false;
    if (channel === "tiktok" && p.sell_tiktok !== true) return false;
    if (channel === "shopee" && p.sell_shopee !== true) return false;
    if (channel === "both" && (p.sell_b2b !== true || p.sell_b2c !== true)) return false;
    if (brand && brand !== "All" && String(p.brand || "").trim() !== brand) return false;
    if (qLower) {
      const hay = [p.sku, p.product_name, p.brand, p.single_barcode, p.carton_barcode]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const start = (page - 1) * pageSize;
  const data = filtered.slice(start, start + pageSize);

  return c.json({
    products: data,
    brands,
    total,
    page,
    page_size: pageSize,
    total_pages: Math.max(1, Math.ceil(total / pageSize)),
  });
});

// POST /api/catalog-products
catalogProductsRoutes.post("/", async (c) => {
  const body = await readJsonBody(c);
  const sku = typeof body.sku === "string" ? body.sku.trim().toUpperCase() : "";
  const productName = typeof body.product_name === "string" ? body.product_name.trim().toUpperCase() : "";

  if (!sku || !productName) {
    return c.json({ error: "SKU and Product Name are required." }, 400);
  }

  const existing = await supabaseQuery<CatalogProductRecord[]>(c.env, "catalog_products", {
    filters: { sku },
    limit: 1,
  });
  if (existing && existing.length > 0) {
    return c.json({ error: `SKU "${sku}" already exists in Catalog Products.` }, 409);
  }

  const rawStatus = typeof body.status === "string" ? body.status.trim() : "Active";
  const status: CatalogProductStatus = VALID_STATUSES.includes(rawStatus as CatalogProductStatus)
    ? (rawStatus as CatalogProductStatus)
    : "Active";

  const now = Date.now();
  const id = `cat-${sku.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${now.toString(36).slice(-4)}`;

  const created = await supabaseQuery<CatalogProductRecord>(c.env, "catalog_products", {
    method: "POST",
    body: {
      id,
      sku,
      product_name: productName,
      brand: typeof body.brand === "string" ? body.brand.trim() : "",
      category: typeof body.category === "string" ? body.category.trim() : "",
      uom: typeof body.uom === "string" && body.uom.trim() ? body.uom.trim() : "CTN",
      pack_size: typeof body.pack_size === "string" ? body.pack_size.trim() : "",
      single_barcode: typeof body.single_barcode === "string" ? body.single_barcode.trim() : "",
      carton_barcode: typeof body.carton_barcode === "string" ? body.carton_barcode.trim() : "",
      image_url: typeof body.image_url === "string" ? body.image_url.trim() : "",
      image_front_url: typeof body.image_front_url === "string" ? body.image_front_url.trim() : "",
      image_side_url: typeof body.image_side_url === "string" ? body.image_side_url.trim() : "",
      image_back_url: typeof body.image_back_url === "string" ? body.image_back_url.trim() : "",
      image_nutrition_url:
        typeof body.image_nutrition_url === "string" ? body.image_nutrition_url.trim() : "",
      description: typeof body.description === "string" ? body.description.trim() : "",
      status,
      is_salable: body.is_salable !== false,
      sell_b2b: body.sell_b2b !== false,
      sell_b2c: body.sell_b2c === true,
      sell_tiktok: body.sell_tiktok === true,
      sell_shopee: body.sell_shopee === true,
      carton_weight: typeof body.carton_weight === "string" ? body.carton_weight.trim() : "",
      single_weight_g: toNullableNumber(body.single_weight_g),
      volume_ml: typeof body.volume_ml === "string" ? body.volume_ml.trim() : "",
      pallet_size: toNullableNumber(body.pallet_size),
      carton_l_mm: toNullableNumber(body.carton_l_mm),
      carton_w_mm: toNullableNumber(body.carton_w_mm),
      carton_h_mm: toNullableNumber(body.carton_h_mm),
      ea_facing_mm: toNullableNumber(body.ea_facing_mm),
      ea_depth_mm: toNullableNumber(body.ea_depth_mm),
      ea_height_mm: toNullableNumber(body.ea_height_mm),
      has_display_box: body.has_display_box === true,
      display_box_same_as_carton: body.display_box_same_as_carton === true,
      display_box_l_mm: toNullableNumber(body.display_box_l_mm),
      display_box_w_mm: toNullableNumber(body.display_box_w_mm),
      display_box_h_mm: toNullableNumber(body.display_box_h_mm),
      ea_unit_type: typeof body.ea_unit_type === "string" ? body.ea_unit_type.trim() : "",
      packaging_material:
        typeof body.packaging_material === "string" ? body.packaging_material.trim() : "",
      handling_flags: Array.isArray(body.handling_flags)
        ? body.handling_flags.map((v) => String(v || "").trim()).filter(Boolean)
        : [],
      shelf_life: typeof body.shelf_life === "string" ? body.shelf_life.trim() : "",
      storage_condition: typeof body.storage_condition === "string" ? body.storage_condition.trim() : "",
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "catalog_products");
  return c.json({ product: created }, 201);
});

// PATCH /api/catalog-products/:id
catalogProductsRoutes.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);

  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (typeof body.sku === "string" && body.sku.trim()) {
    patch.sku = body.sku.trim().toUpperCase();
  }
  if (typeof body.product_name === "string" && body.product_name.trim()) {
    patch.product_name = body.product_name.trim().toUpperCase();
  }
  if (typeof body.brand === "string") patch.brand = body.brand.trim();
  if (typeof body.category === "string") patch.category = body.category.trim();
  if (typeof body.uom === "string" && body.uom.trim()) patch.uom = body.uom.trim();
  if (typeof body.pack_size === "string") patch.pack_size = body.pack_size.trim();
  if (typeof body.single_barcode === "string") patch.single_barcode = body.single_barcode.trim();
  if (typeof body.carton_barcode === "string") patch.carton_barcode = body.carton_barcode.trim();
  if (typeof body.image_url === "string") patch.image_url = body.image_url.trim();
  if (typeof body.image_front_url === "string") patch.image_front_url = body.image_front_url.trim();
  if (typeof body.image_side_url === "string") patch.image_side_url = body.image_side_url.trim();
  if (typeof body.image_back_url === "string") patch.image_back_url = body.image_back_url.trim();
  if (typeof body.image_nutrition_url === "string") {
    patch.image_nutrition_url = body.image_nutrition_url.trim();
  }
  if (typeof body.description === "string") patch.description = body.description.trim();
  if (typeof body.carton_weight === "string") patch.carton_weight = body.carton_weight.trim();
  if (body.single_weight_g !== undefined) patch.single_weight_g = toNullableNumber(body.single_weight_g);
  if (typeof body.volume_ml === "string") patch.volume_ml = body.volume_ml.trim();
  if (body.pallet_size !== undefined) patch.pallet_size = toNullableNumber(body.pallet_size);
  if (body.carton_l_mm !== undefined) patch.carton_l_mm = toNullableNumber(body.carton_l_mm);
  if (body.carton_w_mm !== undefined) patch.carton_w_mm = toNullableNumber(body.carton_w_mm);
  if (body.carton_h_mm !== undefined) patch.carton_h_mm = toNullableNumber(body.carton_h_mm);
  if (body.ea_facing_mm !== undefined) patch.ea_facing_mm = toNullableNumber(body.ea_facing_mm);
  if (body.ea_depth_mm !== undefined) patch.ea_depth_mm = toNullableNumber(body.ea_depth_mm);
  if (body.ea_height_mm !== undefined) patch.ea_height_mm = toNullableNumber(body.ea_height_mm);
  if (typeof body.has_display_box === "boolean") patch.has_display_box = body.has_display_box;
  if (typeof body.display_box_same_as_carton === "boolean") {
    patch.display_box_same_as_carton = body.display_box_same_as_carton;
  }
  if (body.display_box_l_mm !== undefined) {
    patch.display_box_l_mm = toNullableNumber(body.display_box_l_mm);
  }
  if (body.display_box_w_mm !== undefined) {
    patch.display_box_w_mm = toNullableNumber(body.display_box_w_mm);
  }
  if (body.display_box_h_mm !== undefined) {
    patch.display_box_h_mm = toNullableNumber(body.display_box_h_mm);
  }
  if (typeof body.ea_unit_type === "string") patch.ea_unit_type = body.ea_unit_type.trim();
  if (typeof body.packaging_material === "string") {
    patch.packaging_material = body.packaging_material.trim();
  }
  if (Array.isArray(body.handling_flags)) {
    patch.handling_flags = body.handling_flags.map((v) => String(v || "").trim()).filter(Boolean);
  }
  if (typeof body.shelf_life === "string") patch.shelf_life = body.shelf_life.trim();
  if (typeof body.storage_condition === "string") patch.storage_condition = body.storage_condition.trim();
  if (typeof body.status === "string" && VALID_STATUSES.includes(body.status.trim() as CatalogProductStatus)) {
    patch.status = body.status.trim();
  }
  if (typeof body.is_salable === "boolean") {
    patch.is_salable = body.is_salable;
  }
  if (typeof body.sell_b2b === "boolean") {
    patch.sell_b2b = body.sell_b2b;
  }
  if (typeof body.sell_b2c === "boolean") {
    patch.sell_b2c = body.sell_b2c;
  }
  if (typeof body.sell_tiktok === "boolean") {
    patch.sell_tiktok = body.sell_tiktok;
  }
  if (typeof body.sell_shopee === "boolean") {
    patch.sell_shopee = body.sell_shopee;
  }

  const updated = await supabaseQuery<CatalogProductRecord>(c.env, "catalog_products", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });

  if (!updated) {
    return c.json({ error: "Catalog product not found." }, 404);
  }

  // Cascade SKU / product_name updates to linked buyer & supplier sheet items by product_id
  const cascadeBuyer: Record<string, unknown> = {};
  const cascadeSupplier: Record<string, unknown> = {};
  if (typeof patch.sku === "string") {
    cascadeBuyer.product_sku = patch.sku;
    cascadeSupplier.product_sku = patch.sku;
  }
  if (typeof patch.product_name === "string") {
    cascadeBuyer.product_name = patch.product_name;
  }
  await Promise.all([
    Object.keys(cascadeBuyer).length > 0
      ? supabaseQuery(c.env, "buyer_price_sheet_items", {
          method: "PATCH",
          filters: { product_id: id },
          body: { ...cascadeBuyer, updated_at: Date.now() },
        })
      : Promise.resolve(),
    Object.keys(cascadeSupplier).length > 0
      ? supabaseQuery(c.env, "supplier_price_sheet_items", {
          method: "PATCH",
          filters: { product_id: id },
          body: { ...cascadeSupplier, updated_at: Date.now() },
        })
      : Promise.resolve(),
  ]);

  await invalidateTableCache(c.env, "catalog_products");
  return c.json({ product: updated });
});

// DELETE /api/catalog-products/:id
catalogProductsRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "catalog_products", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateTableCache(c.env, "catalog_products");
  return c.json({ deleted: true, id });
});

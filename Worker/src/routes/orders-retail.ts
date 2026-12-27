import { Hono } from "hono";
import { supabaseQuery, type SupabaseEnv } from "../lib/supabase";
import { isBeforeStockCutoff } from "../lib/warehouse-ledger";
import { checkAndReserveStockForDo } from "../lib/stock-gate";
import { sendToFulfillment } from "../lib/fulfillment-gate";
import {
  createUnifiedInvoice,
  formatInvoiceDisplay,
  generateOrbitInvNumber,
} from "../lib/invoice-helpers";
import { resolveSessionAccount } from "./auth";
import type { AppEnv } from "./users";

export const retailRoutes = new Hono<AppEnv>();

function getSgMonth(ts = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date(ts))
    .slice(0, 7);
}

async function geocodeSgLatLng(postalCode?: string, address?: string): Promise<string> {
  const query = String(postalCode || "").replace(/\D/g, "").trim() || String(address || "").trim();
  if (!query) return "";
  try {
    const url = `https://www.onemap.gov.sg/api/common/elastic/search?searchVal=${encodeURIComponent(
      query
    )}&returnGeom=Y&getAddrDetails=Y&pageNum=1`;
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return "";
    const data = (await res.json()) as {
      results?: Array<{ LATITUDE?: string; LONGITUDE?: string }>;
    };
    const first = data?.results?.[0];
    if (first?.LATITUDE && first?.LONGITUDE) {
      return `${Number(first.LATITUDE).toFixed(6)},${Number(first.LONGITUDE).toFixed(6)}`;
    }
    return "";
  } catch {
    return "";
  }
}

async function storeProofImage(
  env: SupabaseEnv & { R2_BUCKET?: R2Bucket },
  docNumber: string,
  idx: number,
  rawBase64: string
): Promise<string> {
  const s = String(rawBase64 || "").trim();
  if (!s) return "";
  if (s.startsWith("http://") || s.startsWith("https://")) return s;
  if (!env.R2_BUCKET) return s;

  const match = s.match(/^data:([^;]+);base64,(.+)$/);
  const mime = match ? match[1] : "image/png";
  const b64 = match ? match[2] : s;
  const ext = mime.includes("jpeg") || mime.includes("jpg") ? "jpg" : mime.includes("pdf") ? "pdf" : "png";
  const binStr = atob(b64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

  const key = `b2c-proofs/${docNumber}-tx${idx + 1}-${Date.now()}.${ext}`;
  await env.R2_BUCKET.put(key, bytes, { httpMetadata: { contentType: mime } });
  return `https://orbit.hsgglobalpteltd.workers.dev/api/orders/retail/proof/${encodeURIComponent(key)}`;
}

// GET /api/orders/retail/proof/:key (Serve uploaded B2C payment proof from R2)
retailRoutes.get("/proof/*", async (c) => {
  const key = decodeURIComponent(c.req.path.replace(/^\/api\/orders\/retail\/proof\//, ""));
  if (!c.env.R2_BUCKET || !key) return c.json({ error: "Not found" }, 404);
  const obj = await c.env.R2_BUCKET.get(key);
  if (!obj) return c.json({ error: "Not found" }, 404);
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=31536000");
  return new Response(obj.body, { headers });
});

interface RetailPriceRuleRow {
  id: string;
  name: string;
  rule_type: string;
  coupon_code: string;
  discount_type: string;
  discount_value: number;
  min_spend: number;
  min_qty: number;
  get_qty: number;
  target_skus: string[];
  gift_sku: string;
  usage_limit: number;
  used_count: number;
  start_at: number;
  end_at: number;
  is_active: boolean;
  created_at?: number;
  updated_at?: number;
}

function isRuleCurrentlyValid(rule: RetailPriceRuleRow, now = Date.now()): boolean {
  if (!rule.is_active) return false;
  if (Number(rule.start_at || 0) > 0 && now < Number(rule.start_at)) return false;
  if (Number(rule.end_at || 0) > 0 && now > Number(rule.end_at)) return false;
  if (Number(rule.usage_limit || 0) > 0 && Number(rule.used_count || 0) >= Number(rule.usage_limit)) {
    return false;
  }
  return true;
}

async function evaluateRetailCart(
  env: SupabaseEnv,
  rawItems: Array<{ sku: string; qty: number; unit_price?: number }>,
  couponCodeInput?: string
) {
  const skus = Array.from(new Set(rawItems.map((i) => String(i.sku || "").trim()).filter(Boolean)));
  const productRows =
    (await supabaseQuery<Array<Record<string, unknown>>>(env, "catalog_products", {
      select: "sku,product_name,uom,b2c_price,b2c_cut_price,b2c_moq,sell_b2c,status",
      filters: { sell_b2c: true },
      limit: 1000,
    })) || [];
  const productBySku = new Map<string, Record<string, unknown>>();
  for (const p of productRows) {
    productBySku.set(String(p.sku || "").trim(), p);
  }

  const normalizedItems = rawItems
    .filter((it) => Number(it.qty) > 0 && skus.includes(String(it.sku || "").trim()))
    .map((it) => {
      const sku = String(it.sku || "").trim();
      const p = productBySku.get(sku);
      const unitPrice = p
        ? Number(p.b2c_price ?? it.unit_price ?? 0) || 0
        : Number(it.unit_price || 0);
      const moq = p ? Math.max(1, Number(p.b2c_moq ?? 1) || 1) : 1;
      return {
        sku,
        product_name: String(p?.product_name || sku),
        uom: String(p?.uom || "EA"),
        qty: Math.floor(Number(it.qty)),
        unit_price: Math.round(unitPrice * 100) / 100,
        moq,
      };
    });

  const subtotal = Math.round(
    normalizedItems.reduce((s, it) => s + it.qty * it.unit_price, 0) * 100
  ) / 100;

  const allRules =
    (await supabaseQuery<RetailPriceRuleRow[]>(env, "retail_price_rules", {
      order: "created_at.asc",
      limit: 500,
    })) || [];
  const now = Date.now();
  const activeRules = allRules.filter((r) => isRuleCurrentlyValid(r, now));

  const autoDiscounts: Array<{ id: string; name: string; rule_type: string; amount: number }> = [];
  const freeGifts: Array<{ sku: string; product_name: string; qty: number; rule_name: string }> = [];

  for (const rule of activeRules) {
    if (rule.rule_type === "coupon") continue;
    const targets = Array.isArray(rule.target_skus) ? rule.target_skus.filter(Boolean) : [];
    const matchedItems =
      targets.length > 0
        ? normalizedItems.filter((it) => targets.includes(it.sku))
        : normalizedItems;
    const matchedQty = matchedItems.reduce((s, it) => s + it.qty, 0);
    const matchedSubtotal = matchedItems.reduce((s, it) => s + it.qty * it.unit_price, 0);

    if (rule.rule_type === "qty_tier") {
      const minQty = Math.max(1, Number(rule.min_qty || 1));
      let disc = 0;
      for (const it of matchedItems) {
        if (it.qty >= minQty) {
          if (rule.discount_type === "percent") {
            disc += it.qty * it.unit_price * (Number(rule.discount_value || 0) / 100);
          } else {
            disc += it.qty * Number(rule.discount_value || 0);
          }
        }
      }
      disc = Math.round(disc * 100) / 100;
      if (disc > 0) autoDiscounts.push({ id: rule.id, name: rule.name, rule_type: rule.rule_type, amount: disc });
    } else if (rule.rule_type === "combine") {
      const minQty = Math.max(1, Number(rule.min_qty || 1));
      if (matchedQty >= minQty && matchedQty > 0) {
        const bundles = Math.floor(matchedQty / minQty);
        let disc = 0;
        if (rule.discount_type === "bundle_price") {
          const avgUnit = matchedSubtotal / matchedQty;
          const bundleNormal = avgUnit * minQty * bundles;
          disc = Math.max(0, bundleNormal - bundles * Number(rule.discount_value || 0));
        } else if (rule.discount_type === "percent") {
          disc = matchedSubtotal * (Number(rule.discount_value || 0) / 100);
        } else {
          disc = bundles * Number(rule.discount_value || 0);
        }
        disc = Math.round(disc * 100) / 100;
        if (disc > 0) autoDiscounts.push({ id: rule.id, name: rule.name, rule_type: rule.rule_type, amount: disc });
      }
    } else if (rule.rule_type === "buy_x_get_y") {
      const minQty = Math.max(0, Number(rule.min_qty || 0));
      const minSpend = Math.max(0, Number(rule.min_spend || 0));
      const qualifiesQty = minQty > 0 && matchedQty >= minQty;
      const qualifiesSpend = minSpend > 0 && subtotal >= minSpend;
      if (qualifiesQty || qualifiesSpend) {
        const giftSku = String(rule.gift_sku || matchedItems[0]?.sku || "").trim();
        const giftProd = productBySku.get(giftSku);
        const giftQty = Math.max(1, Number(rule.get_qty || 1));
        if (giftSku) {
          freeGifts.push({
            sku: giftSku,
            product_name: String(giftProd?.product_name || giftSku),
            qty: giftQty,
            rule_name: rule.name,
          });
        }
      }
    } else if (rule.rule_type === "spend") {
      const minSpend = Math.max(0, Number(rule.min_spend || 0));
      if (subtotal >= minSpend && subtotal > 0) {
        const disc =
          rule.discount_type === "percent"
            ? Math.round(subtotal * (Number(rule.discount_value || 0) / 100) * 100) / 100
            : Math.round(Number(rule.discount_value || 0) * 100) / 100;
        if (disc > 0) autoDiscounts.push({ id: rule.id, name: rule.name, rule_type: rule.rule_type, amount: disc });
      }
    }
  }

  const rawAutoTotal = autoDiscounts.reduce((s, d) => s + d.amount, 0);
  const autoDiscountTotal = Math.min(subtotal, Math.round(rawAutoTotal * 100) / 100);
  const afterAutoSubtotal = Math.max(0, Math.round((subtotal - autoDiscountTotal) * 100) / 100);

  let couponApplied: { id: string; name: string; code: string; amount: number } | null = null;
  let couponError: string | null = null;
  const code = String(couponCodeInput || "").trim().toUpperCase();
  if (code) {
    const matchedCoupon = allRules.find(
      (r) => r.rule_type === "coupon" && String(r.coupon_code || "").trim().toUpperCase() === code
    );
    if (!matchedCoupon) {
      couponError = "Invalid coupon code.";
    } else if (!isRuleCurrentlyValid(matchedCoupon, now)) {
      couponError = "This coupon is expired, inactive, or has reached its usage limit.";
    } else if (Number(matchedCoupon.min_spend || 0) > 0 && subtotal < Number(matchedCoupon.min_spend)) {
      couponError = `Coupon requires minimum spend of $${Number(matchedCoupon.min_spend).toFixed(2)}.`;
    } else {
      const rawDisc =
        matchedCoupon.discount_type === "percent"
          ? afterAutoSubtotal * (Number(matchedCoupon.discount_value || 0) / 100)
          : Number(matchedCoupon.discount_value || 0);
      const disc = Math.min(afterAutoSubtotal, Math.round(rawDisc * 100) / 100);
      couponApplied = {
        id: matchedCoupon.id,
        name: matchedCoupon.name,
        code,
        amount: disc,
      };
    }
  }

  const couponAmount = couponApplied ? couponApplied.amount : 0;
  const discountTotal = Math.min(subtotal, Math.round((autoDiscountTotal + couponAmount) * 100) / 100);
  const discountedSubtotal = Math.max(0, Math.round((subtotal - discountTotal) * 100) / 100);
  const gstAmount = Math.round(discountedSubtotal * 0.09 * 100) / 100;
  const grandTotal = Math.round((discountedSubtotal + gstAmount) * 100) / 100;

  return {
    items: normalizedItems,
    subtotal,
    auto_discounts: autoDiscounts,
    auto_discount_total: autoDiscountTotal,
    coupon_applied: couponApplied,
    coupon_error: couponError,
    free_gifts: freeGifts,
    discount_total: discountTotal,
    discounted_subtotal: discountedSubtotal,
    gst_amount: gstAmount,
    grand_total: grandTotal,
  };
}

// GET /api/retail/products (Public catalog products with sell_b2c = true)
retailRoutes.get("/products", async (c) => {
  const [rows, rulesRows] = await Promise.all([
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "catalog_products", {
      filters: { sell_b2c: true },
      order: "product_name.asc",
      limit: 1000,
    }),
    supabaseQuery<RetailPriceRuleRow[]>(c.env, "retail_price_rules", {
      filters: { is_active: true },
      order: "created_at.asc",
      limit: 500,
    }),
  ]);

  const products = (rows || [])
    .filter((p) => String(p.status || "Active") === "Active" && p.is_salable !== false)
    .map((p) => {
      const price = Number(p.b2c_price ?? p.market_price ?? p.cost_price ?? 0) || 0;
      const cutRaw = p.b2c_cut_price != null ? Number(p.b2c_cut_price) : 0;
      return {
        id: String(p.id || p.sku || ""),
        sku: String(p.sku || ""),
        product_name: String(p.product_name || ""),
        brand: String(p.brand || ""),
        category: String(p.category || ""),
        uom: String(p.uom || "EA"),
        pack_size: String(p.pack_size || ""),
        image_url: String(p.image_url || p.image_front_url || ""),
        description: String(p.description || ""),
        retail_price: price,
        b2c_price: price,
        b2c_cut_price: cutRaw > 0 ? cutRaw : null,
        b2c_moq: Math.max(1, Number(p.b2c_moq ?? 1) || 1),
      };
    });

  const now = Date.now();
  const auto_rules = (rulesRows || [])
    .filter((r) => r.rule_type !== "coupon" && isRuleCurrentlyValid(r, now))
    .map((r) => ({
      id: r.id,
      name: r.name,
      rule_type: r.rule_type,
      discount_type: r.discount_type,
      discount_value: Number(r.discount_value || 0),
      min_spend: Number(r.min_spend || 0),
      min_qty: Number(r.min_qty || 1),
      get_qty: Number(r.get_qty || 0),
      target_skus: Array.isArray(r.target_skus) ? r.target_skus : [],
      gift_sku: String(r.gift_sku || ""),
    }));

  return c.json({ products, auto_rules });
});

// PATCH /api/retail/products/:sku (Admin update B2C price, cut price, MOQ)
retailRoutes.patch("/products/:sku", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const sku = decodeURIComponent(c.req.param("sku") || "").trim();
  if (!sku) return c.json({ error: "SKU is required." }, 400);

  const body = (await c.req.json().catch(() => ({}))) as {
    b2c_price?: number;
    b2c_cut_price?: number | null;
    b2c_moq?: number;
  };

  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (body.b2c_price !== undefined) {
    patch.b2c_price = Math.max(0, Math.round((Number(body.b2c_price) || 0) * 100) / 100);
  }
  if (body.b2c_cut_price !== undefined) {
    const cutVal = body.b2c_cut_price === null ? 0 : Number(body.b2c_cut_price) || 0;
    patch.b2c_cut_price = cutVal > 0 ? Math.round(cutVal * 100) / 100 : null;
  }
  if (body.b2c_moq !== undefined) {
    patch.b2c_moq = Math.max(1, Math.floor(Number(body.b2c_moq) || 1));
  }

  await supabaseQuery(c.env, "catalog_products", {
    method: "PATCH",
    filters: { sku },
    body: patch,
  });

  return c.json({ ok: true });
});

// GET /api/retail/price-rules (Admin list)
retailRoutes.get("/price-rules", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const rules =
    (await supabaseQuery<RetailPriceRuleRow[]>(c.env, "retail_price_rules", {
      order: "created_at.desc",
      limit: 500,
    })) || [];

  return c.json({ rules });
});

// POST /api/retail/price-rules (Admin create)
retailRoutes.post("/price-rules", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const body = (await c.req.json().catch(() => ({}))) as Partial<RetailPriceRuleRow>;
  const name = String(body.name || "").trim();
  const ruleType = String(body.rule_type || "spend").trim();
  if (!name) return c.json({ error: "Rule name is required." }, 400);

  const couponCode =
    ruleType === "coupon" ? String(body.coupon_code || "").trim().toUpperCase() : "";
  if (ruleType === "coupon" && !couponCode) {
    return c.json({ error: "Coupon code is required." }, 400);
  }

  const now = Date.now();
  const id = `PR-${now}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const row: RetailPriceRuleRow = {
    id,
    name,
    rule_type: ruleType,
    coupon_code: couponCode,
    discount_type: String(body.discount_type || "fixed"),
    discount_value: Math.max(0, Number(body.discount_value || 0)),
    min_spend: Math.max(0, Number(body.min_spend || 0)),
    min_qty: Math.max(1, Math.floor(Number(body.min_qty || 1))),
    get_qty: Math.max(0, Math.floor(Number(body.get_qty || 0))),
    target_skus: Array.isArray(body.target_skus) ? body.target_skus.map(String) : [],
    gift_sku: String(body.gift_sku || "").trim(),
    usage_limit: Math.max(0, Math.floor(Number(body.usage_limit || 0))),
    used_count: 0,
    start_at: Number(body.start_at || 0),
    end_at: Number(body.end_at || 0),
    is_active: body.is_active !== false,
    created_at: now,
    updated_at: now,
  };

  await supabaseQuery(c.env, "retail_price_rules", {
    method: "POST",
    body: row,
    single: true,
  });

  return c.json({ ok: true, rule: row }, 201);
});

// PATCH /api/retail/price-rules/:id (Admin update)
retailRoutes.patch("/price-rules/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Partial<RetailPriceRuleRow>;
  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (typeof body.name === "string") patch.name = body.name.trim();
  if (typeof body.rule_type === "string") patch.rule_type = body.rule_type.trim();
  if (typeof body.coupon_code === "string") patch.coupon_code = body.coupon_code.trim().toUpperCase();
  if (typeof body.discount_type === "string") patch.discount_type = body.discount_type.trim();
  if (body.discount_value !== undefined) patch.discount_value = Math.max(0, Number(body.discount_value || 0));
  if (body.min_spend !== undefined) patch.min_spend = Math.max(0, Number(body.min_spend || 0));
  if (body.min_qty !== undefined) patch.min_qty = Math.max(1, Math.floor(Number(body.min_qty || 1)));
  if (body.get_qty !== undefined) patch.get_qty = Math.max(0, Math.floor(Number(body.get_qty || 0)));
  if (Array.isArray(body.target_skus)) patch.target_skus = body.target_skus.map(String);
  if (typeof body.gift_sku === "string") patch.gift_sku = body.gift_sku.trim();
  if (body.usage_limit !== undefined) patch.usage_limit = Math.max(0, Math.floor(Number(body.usage_limit || 0)));
  if (body.start_at !== undefined) patch.start_at = Number(body.start_at || 0);
  if (body.end_at !== undefined) patch.end_at = Number(body.end_at || 0);
  if (typeof body.is_active === "boolean") patch.is_active = body.is_active;

  await supabaseQuery(c.env, "retail_price_rules", {
    method: "PATCH",
    filters: { id },
    body: patch,
  });

  return c.json({ ok: true });
});

// DELETE /api/retail/price-rules/:id (Admin delete)
retailRoutes.delete("/price-rules/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = c.req.param("id");
  await supabaseQuery(c.env, "retail_price_rules", {
    method: "DELETE",
    filters: { id },
  });
  return c.json({ ok: true });
});

// POST /api/retail/checkout/quote (Public cart quote evaluating stacked auto rules + 1 coupon)
retailRoutes.post("/checkout/quote", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    items?: Array<{ sku: string; qty: number; unit_price?: number }>;
    coupon_code?: string;
  };
  const items = Array.isArray(body.items) ? body.items : [];
  const quote = await evaluateRetailCart(c.env, items, body.coupon_code);
  return c.json(quote);
});

// GET /api/retail/settings (Public storefront settings)
retailRoutes.get("/settings", async (c) => {
  const rows =
    (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "orders_setting", {
      select: "id,b2c_min_order_amount,b2c_buyer_id,b2c_buyer_name,company_address,company_email,company_phone",
      filters: { id: "default" },
      limit: 1,
    })) || [];
  const row = rows[0] || {};
  return c.json({
    min_order_amount: Number(row.b2c_min_order_amount ?? 100) || 100,
    b2c_buyer_id: String(row.b2c_buyer_id || ""),
    b2c_buyer_name: String(row.b2c_buyer_name || ""),
    company_name: "HSG GLOBAL PTE LTD",
    company_address: String(row.company_address || "NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461"),
    company_email: String(row.company_email || "sales@hsg-global.com"),
    company_phone: String(row.company_phone || "+65 8089 2248"),
    whatsapp_number: "+65 8089 2248",
    meta_whatsapp_phone: "6584755948",
    paynow_uen: "202301234K",
    paynow_merchant_name: "HSG GLOBAL PTE LTD",
  });
});

// PATCH /api/retail/settings (Admin update)
retailRoutes.patch("/settings", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (body.min_order_amount !== undefined) {
    patch.b2c_min_order_amount = Math.max(0, Number(body.min_order_amount) || 0);
  }
  if (typeof body.b2c_buyer_id === "string") patch.b2c_buyer_id = body.b2c_buyer_id.trim();
  if (typeof body.b2c_buyer_name === "string") patch.b2c_buyer_name = body.b2c_buyer_name.trim();

  await supabaseQuery(c.env, "orders_setting", {
    method: "PATCH",
    filters: { id: "default" },
    body: patch,
  });
  return c.json({ ok: true });
});

// POST /api/retail/orders (Public Retail Storefront checkout)
retailRoutes.post("/orders", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    customer_name?: string;
    contact_phone?: string;
    email?: string;
    delivery_address?: string;
    postal_code?: string;
    remark?: string;
    coupon_code?: string;
    items?: Array<{
      sku: string;
      product_name: string;
      uom?: string;
      qty: number;
      unit_price: number;
    }>;
    payment_transactions?: Array<{
      reference?: string;
      amount: number;
      paid_at?: number;
      proof_base64?: string;
    }>;
  };

  const customerName = String(body.customer_name || "").trim();
  const phone = String(body.contact_phone || "").trim();
  const address = String(body.delivery_address || "").trim();
  const postal = String(body.postal_code || "").trim();
  const items = Array.isArray(body.items) ? body.items.filter((i) => Number(i.qty) > 0) : [];
  const txs = Array.isArray(body.payment_transactions)
    ? body.payment_transactions.filter((t) => Number(t.amount) > 0)
    : [];

  if (!customerName || !phone || !address) {
    return c.json({ error: "Customer Name, Phone, and Delivery Address are required." }, 400);
  }
  if (items.length === 0) {
    return c.json({ error: "Add at least one item to your order." }, 400);
  }
  if (txs.length === 0) {
    return c.json({ error: "At least one payment transaction with proof is required." }, 400);
  }

  const quote = await evaluateRetailCart(c.env, items, body.coupon_code);
  if (quote.coupon_error) {
    return c.json({ error: quote.coupon_error }, 400);
  }
  for (const it of quote.items) {
    if (it.qty < it.moq) {
      return c.json(
        { error: `${it.product_name} requires a minimum order quantity (MOQ) of ${it.moq}.` },
        400
      );
    }
  }

  const settingsRows =
    (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "orders_setting", {
      select: "b2c_min_order_amount",
      filters: { id: "default" },
      limit: 1,
    })) || [];
  const minAmount = Number(settingsRows[0]?.b2c_min_order_amount ?? 100) || 100;

  const grandTotal = quote.grand_total;
  if (grandTotal + 0.01 < minAmount) {
    return c.json(
      { error: `Minimum purchase amount is $${minAmount.toFixed(2)} (current: $${grandTotal.toFixed(2)}).` },
      400
    );
  }

  const now = Date.now();
  const ym = getSgMonth(now).replace("-", "");
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const docNumber = `B2C-${ym}-${suffix}`;
  const orNumber = `OR-${ym}-${suffix}`;

  const storedTxs = await Promise.all(
    txs.map(async (tx, idx) => ({
      id: `TX-${idx + 1}-${now}`,
      reference: String(tx.reference || `TX-${idx + 1}`).trim(),
      amount: Math.round(Number(tx.amount) * 100) / 100,
      paid_at: Number(tx.paid_at || now),
      proof_url: await storeProofImage(c.env, docNumber, idx, String(tx.proof_base64 || "")),
    }))
  );

  const poItems = quote.items.map((it) => ({
    sku: it.sku,
    product_name: it.product_name,
    uom: it.uom,
    packing: 1,
    qty: it.qty,
    unit_price: it.unit_price,
    tax_type: "SR9",
  }));

  for (const gift of quote.free_gifts) {
    poItems.push({
      sku: gift.sku,
      product_name: `${gift.product_name} (FREE GIFT - ${gift.rule_name})`,
      uom: "EA",
      packing: 1,
      qty: gift.qty,
      unit_price: 0,
      tax_type: "ZR",
    });
  }

  const latLng = await geocodeSgLatLng(postal, address);

  const record = {
    doc_number: docNumber,
    po_number: docNumber,
    channel: "B2C",
    source: "retail_shop",
    status: "Pending Payment",
    fulfillment_status: "Pending Payment",
    create_date: now,
    delivery_date: now + 3 * 24 * 60 * 60 * 1000,
    buyer_details: {
      buyer_name: customerName,
      channel: "Direct Consumer",
      chain_name: "hsgglobal.sg",
      location_name: customerName,
      delivery_address: address,
      postal_code: postal,
      contact_phone: phone,
      email: String(body.email || "").trim(),
      payment_terms_days: 0,
      remark: String(body.remark || "").trim(),
    },
    order_items: {
      po_items: poItems,
      do_items: poItems,
      gdn_items: [],
    },
    ref_document: {
      or_number: orNumber,
      payment_verified: false,
      payment_transactions: storedTxs,
      coupon_applied: quote.coupon_applied,
      auto_discounts: quote.auto_discounts,
      free_gifts: quote.free_gifts,
    },
    final_invoice: {
      subtotal: quote.subtotal,
      discount_total: quote.discount_total,
      gst_amount: quote.gst_amount,
      grand_total: grandTotal,
    },
    issue_remark: "",
    lat_lng: latLng,
    logs: [
      {
        action: "B2C Retail Order Placed",
        actionBy: customerName,
        remark: `OR ${orNumber} · $${grandTotal.toFixed(2)} (${storedTxs.length} payment tx${
          quote.discount_total > 0 ? `, -$${quote.discount_total.toFixed(2)} promo` : ""
        })`,
        timestamp: now,
      },
    ],
    created_by: customerName,
    updated_at: now,
  };

  await supabaseQuery(c.env, "orders", { method: "POST", body: record, single: true });

  if (quote.coupon_applied?.id) {
    const existing =
      (await supabaseQuery<RetailPriceRuleRow[]>(c.env, "retail_price_rules", {
        select: "id,used_count",
        filters: { id: quote.coupon_applied.id },
        limit: 1,
      })) || [];
    if (existing[0]) {
      await supabaseQuery(c.env, "retail_price_rules", {
        method: "PATCH",
        filters: { id: quote.coupon_applied.id },
        body: { used_count: Number(existing[0].used_count || 0) + 1, updated_at: now },
      });
    }
  }

  return c.json({ ok: true, doc_number: docNumber, or_number: orNumber, total: grandTotal }, 201);
});

// POST /api/retail/orders/:docNumber/verify-payment (Admin verifies payment)
retailRoutes.post("/orders/:docNumber/verify-payment", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const docNumber = c.req.param("docNumber");
  const existing = await supabaseQuery<Record<string, unknown>>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) return c.json({ error: "Order not found." }, 404);

  const now = Date.now();
  const actor = String(account.name || account.email || "Admin");
  const nextRef = {
    ...((existing.ref_document as Record<string, unknown>) || {}),
    payment_verified: true,
    payment_verified_by: actor,
    payment_verified_at: now,
  };
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Payment Verified",
      actionBy: actor,
      remark: "Verified customer payment proof(s)",
      timestamp: now,
    },
  ];

  await supabaseQuery(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      status: "Pending",
      fulfillment_status: "Ready for DO",
      ref_document: nextRef,
      logs: nextLogs,
      updated_at: now,
    },
  });
  return c.json({ ok: true });
});

// GET /api/retail/orders/:docNumber/stock-check (Check warehouse stock + cutoff for Issue DO Form)
retailRoutes.get("/orders/:docNumber/stock-check", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const docNumber = c.req.param("docNumber");
  const existing = await supabaseQuery<Record<string, unknown>>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) return c.json({ error: "Order not found." }, 404);

  const orderItems = (existing.order_items as Record<string, unknown>) || {};
  const doItems = (Array.isArray(orderItems.do_items) ? orderItems.do_items : orderItems.po_items || []) as Array<{
    sku: string;
    product_name?: string;
    qty: number;
  }>;

  const beforeCutoff = await isBeforeStockCutoff(c.env, Number(existing.create_date || Date.now()));
  const stockRows =
    (await supabaseQuery<Array<{ sku: string; qty_ea: number }>>(c.env, "warehouse_stock", {
      select: "sku,qty_ea",
      limit: 5000,
    })) || [];
  const stockBySku = new Map<string, number>();
  for (const s of stockRows) {
    const k = String(s.sku || "").trim().toUpperCase();
    stockBySku.set(k, (stockBySku.get(k) || 0) + (Number(s.qty_ea) || 0));
  }

  const items = doItems.map((it) => {
    const k = String(it.sku || "").trim().toUpperCase();
    const avail = stockBySku.get(k) || 0;
    const qty = Number(it.qty || 0);
    return {
      sku: String(it.sku || ""),
      product_name: String(it.product_name || it.sku || ""),
      qty,
      avail,
      ok: beforeCutoff || avail >= qty,
    };
  });

  return c.json({
    before_cutoff: beforeCutoff,
    can_issue: items.every((i) => i.ok),
    items,
  });
});

// POST /api/retail/orders/:docNumber/issue-do (Stock Check + Issue DO -> sends to MF)
retailRoutes.post("/orders/:docNumber/issue-do", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const docNumber = c.req.param("docNumber");
  const body = (await c.req.json().catch(() => ({}))) as {
    delivery_date?: number;
    remark?: string;
    buyer_details_patch?: Record<string, unknown>;
    items?: Array<{
      sku: string;
      product_name?: string;
      uom?: string;
      packing?: number | null;
      qty: number;
      unit_price?: number;
      tax_type?: string;
      remark?: string;
      remarks?: string[];
    }>;
  };
  const existing = await supabaseQuery<Record<string, unknown>>(c.env, "orders", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!existing) return c.json({ error: "Order not found." }, 404);

  const ref = (existing.ref_document as Record<string, unknown>) || {};
  const orderItems = (existing.order_items as Record<string, unknown>) || {};
  const baseDoItems = (Array.isArray(orderItems.do_items)
    ? orderItems.do_items
    : orderItems.po_items || []) as Array<Record<string, unknown>>;
  const doItems =
    Array.isArray(body.items) && body.items.length > 0
      ? body.items.map((it) => {
          const cleanSku = String(it.sku || "").trim();
          const rawPack = it.packing === null || it.packing === undefined ? null : Number(it.packing);
          const cleanRemarks = Array.isArray(it.remarks)
            ? it.remarks.map((r) => String(r || "").trim()).filter(Boolean).slice(0, 5)
            : [];
          const cleanRemark =
            cleanRemarks.length > 0 ? cleanRemarks.join("\n") : String(it.remark || "").trim();
          return {
            sku: cleanSku,
            product_name: String(it.product_name || ""),
            uom: String(it.uom || "EA"),
            packing: cleanSku
              ? Math.max(1, Math.floor(Number(rawPack || 1)))
              : rawPack && rawPack > 0
                ? Math.floor(rawPack)
                : null,
            qty: Number(it.qty || 0),
            unit_price: Number(it.unit_price || 0),
            tax_type: String(it.tax_type || "SR9"),
            ...(cleanRemark ? { remark: cleanRemark } : {}),
            ...(cleanRemarks.length > 0 ? { remarks: cleanRemarks } : {}),
          };
        })
      : (baseDoItems as Array<{ sku: string; qty: number }>);

  const now = Date.now();
  const actor = String(account.name || account.email || "Admin");
  const doNumber = `DO-${docNumber}`;

  const stockGate = await checkAndReserveStockForDo(c.env, {
    channel: "retail",
    doc_number: docNumber,
    do_number: doNumber,
    create_date: Number(existing.create_date || now),
    items: doItems,
    action_by: actor,
    reserve_on_hold: true,
    action_label: `B2C DO ${doNumber}`,
  });
  if (!stockGate.ok) {
    return c.json({ error: stockGate.error, insufficient_items: stockGate.insufficient }, 400);
  }
  const beforeCutoff = stockGate.before_cutoff;

  const nextRef = {
    ...ref,
    do_number: doNumber,
    do_date: now,
  };
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "B2C DO Issued",
      actionBy: actor,
      remark: `Issued ${doNumber}${beforeCutoff ? " (pre-cutoff)" : " (stock checked)"}${
        body.remark ? ` · ${String(body.remark).trim()}` : ""
      }`,
      timestamp: now,
    },
  ];

  const existingBd = {
    ...((existing.buyer_details as Record<string, unknown>) || {}),
    ...(body.buyer_details_patch && typeof body.buyer_details_patch === "object"
      ? body.buyer_details_patch
      : {}),
  };
  const resolvedLatLng =
    String(existing.lat_lng || "").trim() ||
    (await geocodeSgLatLng(
      String(existingBd.postal_code || ""),
      String(existingBd.delivery_address || "")
    ));

  await supabaseQuery(c.env, "orders", {
    method: "PATCH",
    filters: { doc_number: docNumber },
    body: {
      status: "In Progress",
      fulfillment_status: "Ready to Pick",
      ...(resolvedLatLng ? { lat_lng: resolvedLatLng } : {}),
      buyer_details: existingBd,
      order_items: {
        ...orderItems,
        do_items: doItems,
      },
      ...(body.delivery_date ? { delivery_date: Number(body.delivery_date) } : {}),
      ref_document: nextRef,
      logs: nextLogs,
      updated_at: now,
    },
  });

  await sendToFulfillment(c.env, {
    type: "Deliver",
    source_channel: "retail",
    source_table: "orders",
    source_id: docNumber,
    source_doc_number: docNumber,
    do_number: doNumber,
    po_number: String(ref.or_number || docNumber),
    create_date: Number(existing.create_date || now),
    delivery_date: Number(body.delivery_date || existing.delivery_date || now),
    buyer_name: String(existingBd.buyer_name || ""),
    chain_name: String(existingBd.chain_name || "hsgglobal.sg"),
    location_name: String(existingBd.location_name || existingBd.buyer_name || ""),
    delivery_address: String(existingBd.delivery_address || ""),
    postal_code: String(existingBd.postal_code || ""),
    lat_lng: resolvedLatLng,
    buyer_details: existingBd,
    items: doItems as unknown as Array<Record<string, unknown>>,
    action_by: actor,
  }).catch((err) => console.error("sendToFulfillment (retail) failed:", err));

  return c.json({ ok: true, do_number: doNumber });
});

// GET /api/retail/outputs
retailRoutes.get("/outputs", async (c) => {
  const records =
    (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "b2c_outputs", {
      order: "output_month.desc",
      limit: 200,
    })) || [];
  return c.json({ records });
});

// POST /api/retail/outputs/fetch (Consolidate delivered B2C orders for a past month; NO stock deduction)
retailRoutes.post("/outputs/fetch", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const body = (await c.req.json().catch(() => ({}))) as { month?: string };
  const month = String(body.month || "").trim();
  const curMonth = getSgMonth();
  if (!/^\d{4}-\d{2}$/.test(month) || month >= curMonth) {
    return c.json({ error: "Select a valid past month (current/future month cannot be fetched)." }, 400);
  }

  const [yr, mo] = month.split("-").map(Number);
  const startMs = new Date(Date.UTC(yr, mo - 1, 1, -8, 0, 0)).getTime();
  const endMs = new Date(Date.UTC(yr, mo, 1, -8, 0, 0)).getTime() - 1;

  const [orders, catalogProducts] = await Promise.all([
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "orders", {
      filters: { channel: "B2C", fulfillment_status: "Delivered" },
      rawParams: [`create_date=gte.${startMs}`, `create_date=lte.${endMs}`],
      limit: 2000,
    }).then((r) => r || []),
    supabaseQuery<Array<{ sku?: string; cost_price?: number }>>(c.env, "catalog_products", {
      select: "sku,cost_price",
      limit: 3000,
    }).then((r) => r || []),
  ]);

  const costBySku = new Map<string, number>();
  for (const p of catalogProducts) {
    const k = String(p.sku || "").trim().toUpperCase();
    if (k) costBySku.set(k, Number(p.cost_price || 0) || 0);
  }

  const itemAgg = new Map<string, { sku: string; product_name: string; qty_ea: number }>();
  const uniqueCustomers = new Set<string>();
  const docNumbers: string[] = [];
  const allTxs: Array<Record<string, unknown>> = [];
  let totalQty = 0;
  let totalAmount = 0;
  let costGoods = 0;
  let amountReceived = 0;

  for (const o of orders) {
    docNumbers.push(String(o.doc_number || ""));
    const finalInv = (o.final_invoice as Record<string, unknown>) || {};
    totalAmount += Number(finalInv.grand_total || 0);

    const ref = (o.ref_document as Record<string, unknown>) || {};
    const buyer = (o.buyer_details as Record<string, unknown>) || {};
    const custKey = String(buyer.contact_phone || buyer.email || buyer.buyer_name || o.doc_number || "").trim().toUpperCase();
    if (custKey) uniqueCustomers.add(custKey);

    const txs = Array.isArray(ref.payment_transactions) ? ref.payment_transactions : [];
    for (const tx of txs) {
      const t = tx as Record<string, unknown>;
      const amt = Number(t.amount || 0);
      amountReceived += amt;
      allTxs.push({
        doc_number: o.doc_number,
        or_number: ref.or_number || "",
        customer_name: buyer.buyer_name || "",
        reference: t.reference || "",
        amount: amt,
        paid_at: Number(t.paid_at || o.create_date || 0),
        proof_url: t.proof_url || "",
      });
    }

    const oItems = (o.order_items as Record<string, unknown>) || {};
    const list = (Array.isArray(oItems.gdn_items) && oItems.gdn_items.length > 0
      ? oItems.gdn_items
      : Array.isArray(oItems.do_items)
      ? oItems.do_items
      : []) as Array<{ sku?: string; product_name?: string; qty?: number }>;

    for (const it of list) {
      const sku = String(it.sku || "").trim();
      const q = Number(it.qty || 0);
      totalQty += q;
      costGoods += q * (costBySku.get(sku.toUpperCase()) || 0);
      const cur = itemAgg.get(sku) || { sku, product_name: String(it.product_name || sku), qty_ea: 0 };
      cur.qty_ea += q;
      itemAgg.set(sku, cur);
    }
  }

  const now = Date.now();
  const actor = String(account.name || account.email || "Operator");
  const id = `B2CO-${month}`;
  const payload = {
    id,
    output_month: month,
    customer_count: uniqueCustomers.size,
    order_count: orders.length,
    total_qty_ea: totalQty,
    total_amount: Math.round(totalAmount * 100) / 100,
    cost_goods: Math.round(costGoods * 100) / 100,
    items: Array.from(itemAgg.values()),
    order_doc_numbers: docNumbers,
    payment_transactions: allTxs,
    invoice_amount: Math.round(amountReceived * 100) / 100,
    created_by: actor,
    created_at: now,
    updated_at: now,
  };

  await supabaseQuery(c.env, "b2c_outputs", {
    method: "POST",
    upsert: true,
    onConflict: "id",
    body: payload,
  });

  return c.json({ ok: true, record: payload });
});

// POST /api/retail/outputs/:id/ads
retailRoutes.post("/outputs/:id/ads", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { records?: Array<Record<string, unknown>> };
  const recs = Array.isArray(body.records) ? body.records : [];
  await supabaseQuery(c.env, "b2c_outputs", {
    method: "PATCH",
    filters: { id },
    body: { ads_records: recs, updated_at: Date.now() },
  });
  return c.json({ ok: true });
});

// POST /api/retail/outputs/:id/invoice
retailRoutes.post("/outputs/:id/invoice", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    invoice_number?: string;
    invoice_amount?: number;
  };
  const invNo = String(body.invoice_number || "").trim();
  if (!invNo) return c.json({ error: "Million Invoice Number is required." }, 400);

  const existingOut = await supabaseQuery<Record<string, unknown>>(c.env, "b2c_outputs", {
    filters: { id },
    single: true,
  });
  const orbitInvNumber = generateOrbitInvNumber();
  const displayInv = formatInvoiceDisplay(orbitInvNumber, invNo);
  const actor = String(account.name || account.email || "Admin");
  const outItems = Array.isArray(existingOut?.items)
    ? (existingOut.items as Array<Record<string, unknown>>)
    : [];

  await createUnifiedInvoice(c.env, {
    inv_number: orbitInvNumber,
    million_inv_number: invNo,
    buyer_details: { company_code: "CASH", buyer_name: "Direct Consumer (hsgglobal.sg)" },
    source: "Retail",
    bill_to: "Direct Consumer (hsgglobal.sg)",
    items: outItems.map((it) => ({
      sku: String(it.sku || ""),
      product_name: String(it.product_name || ""),
      qty: Number(it.qty_ea || it.qty || 0),
      unit_price: Number(it.unit_price || 0),
      tax_type: "SR9i",
    })),
    created_by: actor,
    links: [
      {
        ref_id: id,
        allocated_amount: Number(body.invoice_amount ?? existingOut?.total_amount ?? 0),
      },
    ],
  }).catch((err) => console.error("createUnifiedInvoice (B2C Output) failed:", err));

  await supabaseQuery(c.env, "b2c_outputs", {
    method: "PATCH",
    filters: { id },
    body: {
      invoice_number: displayInv,
      ...(body.invoice_amount !== undefined ? { invoice_amount: Number(body.invoice_amount) || 0 } : {}),
      status: "Confirmed",
      updated_at: Date.now(),
    },
  });
  return c.json({ ok: true, inv_number: orbitInvNumber, display_number: displayInv });
});

// POST /api/retail/auth/whatsapp/init (Start WhatsApp login session)
retailRoutes.post("/auth/whatsapp/init", async (c) => {
  const sessionId = `WA-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const code = `HSG-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const waNumber = "6584755948";
  const payload = {
    session_id: sessionId,
    code,
    status: "pending",
    customer_phone: "",
    customer_name: "",
    created_at: Date.now(),
  };

  if (c.env.CACHE_KV) {
    await c.env.CACHE_KV.put(`retail_wa_auth:${sessionId}`, JSON.stringify(payload), {
      expirationTtl: 600,
    });
    await c.env.CACHE_KV.put(`retail_wa_code:${code}`, sessionId, { expirationTtl: 600 });
  }

  const text = encodeURIComponent(`Verify login code: ${code}`);
  return c.json({
    ok: true,
    session_id: sessionId,
    code,
    whatsapp_number: waNumber,
    wa_url: `https://wa.me/${waNumber}?text=${text}`,
  });
});

// GET /api/retail/auth/whatsapp/poll (Poll WhatsApp login verification status)
retailRoutes.get("/auth/whatsapp/poll", async (c) => {
  const sessionId = String(c.req.query("session_id") || "").trim();
  if (!sessionId || !c.env.CACHE_KV) {
    return c.json({ status: "pending" });
  }
  const raw = await c.env.CACHE_KV.get(`retail_wa_auth:${sessionId}`);
  if (!raw) return c.json({ status: "expired" });
  const parsed = JSON.parse(raw) as {
    status: string;
    customer_phone?: string;
    customer_name?: string;
  };
  return c.json(parsed);
});

// GET /api/retail/auth/whatsapp/webhook (Meta WhatsApp webhook verification)
retailRoutes.get("/auth/whatsapp/webhook", (c) => {
  const mode = c.req.query("hub.mode");
  const challenge = c.req.query("hub.challenge") || "";
  if (mode === "subscribe" && challenge) {
    return c.text(challenge, 200);
  }
  return c.text("OK", 200);
});

// POST /api/retail/auth/whatsapp/webhook (Meta WhatsApp inbound message verification)
retailRoutes.post("/auth/whatsapp/webhook", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const entries = Array.isArray(body.entry) ? body.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray((entry as Record<string, unknown>).changes)
      ? ((entry as Record<string, unknown>).changes as Array<Record<string, unknown>>)
      : [];
    for (const ch of changes) {
      const value = (ch.value || {}) as Record<string, unknown>;
      const contacts = Array.isArray(value.contacts)
        ? (value.contacts as Array<Record<string, unknown>>)
        : [];
      const profileName = String(
        ((contacts[0]?.profile || {}) as Record<string, unknown>).name || ""
      ).trim();
      const messages = Array.isArray(value.messages)
        ? (value.messages as Array<Record<string, unknown>>)
        : [];
      for (const msg of messages) {
        const from = String(msg.from || "").trim();
        const textBody = String(((msg.text || {}) as Record<string, unknown>).body || "");
        const match = textBody.toUpperCase().match(/HSG-[A-Z0-9]{4,10}/);
        if (match && from && c.env.CACHE_KV) {
          const code = match[0];
          const sessionId = await c.env.CACHE_KV.get(`retail_wa_code:${code}`);
          if (sessionId) {
            await c.env.CACHE_KV.put(
              `retail_wa_auth:${sessionId}`,
              JSON.stringify({
                session_id: sessionId,
                code,
                status: "verified",
                customer_phone: from,
                customer_name: profileName,
                verified_at: Date.now(),
              }),
              { expirationTtl: 600 }
            );
          }
        }
      }
    }
  }
  return c.json({ ok: true });
});

// GET /api/retail/customer/orders (Customer order history by WhatsApp phone)
retailRoutes.get("/customer/orders", async (c) => {
  const rawPhone = String(c.req.query("phone") || "").replace(/\D/g, "");
  if (!rawPhone || rawPhone.length < 6) {
    return c.json({ orders: [] });
  }
  const tail = rawPhone.slice(-8);

  const rows =
    (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "orders", {
      filters: { channel: "B2C" },
      order: "create_date.desc",
      limit: 500,
    })) || [];

  const matched = rows
    .filter((o) => {
      const buyer = (o.buyer_details || {}) as Record<string, unknown>;
      const orderPhone = String(buyer.contact_phone || "").replace(/\D/g, "");
      return orderPhone && (orderPhone === rawPhone || orderPhone.endsWith(tail));
    })
    .map((o) => {
      const ref = (o.ref_document || {}) as Record<string, unknown>;
      const inv = (o.final_invoice || {}) as Record<string, unknown>;
      const itemsObj = (o.order_items || {}) as Record<string, unknown>;
      const poItems = Array.isArray(itemsObj.po_items) ? itemsObj.po_items : [];
      return {
        doc_number: String(o.doc_number || ""),
        or_number: String(ref.or_number || ""),
        status: String(o.fulfillment_status || o.status || "Pending"),
        create_date: Number(o.create_date || 0),
        grand_total: Number(inv.grand_total || 0),
        payment_verified: Boolean(ref.payment_verified),
        items: poItems,
      };
    });

  return c.json({ orders: matched });
});

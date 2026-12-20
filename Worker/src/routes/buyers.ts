import { Hono } from "hono";
import {
  cachedKvValue,
  cachedTableMirror,
  invalidateKvKeys,
  invalidateTableCache,
  supabasePagedQuery,
  supabaseQuery,
  type SupabaseEnv,
} from "../lib/supabase";
import { propagateLatLngToPendingOrders } from "./orders-trade";
import type { AppEnv } from "./users";

function parseCompanyDetails(raw: unknown) {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
  return {
    company_name: typeof obj.company_name === "string" ? obj.company_name.trim() : "",
    co_reg_num: typeof obj.co_reg_num === "string" ? obj.co_reg_num.trim() : "",
    tax_num: typeof obj.tax_num === "string" ? obj.tax_num.trim() : "",
    email: typeof obj.email === "string" ? obj.email.trim() : "",
    phone: typeof obj.phone === "string" ? obj.phone.trim() : "",
  };
}

const PIN_LOOKUP_MODELS = ["gemini-2.5-flash", "gemini-2.0-flash"];

async function resolveGeminiApiKey(env: SupabaseEnv): Promise<string | null> {
  const rows = await supabaseQuery<Array<Record<string, unknown>>>(env, "setting_api", {
    filters: { id: "Gemini_API" },
  });
  const row = Array.isArray(rows) ? rows[0] : undefined;
  const key = row ? String(row.key || row.Key || "").trim() : "";
  return key || null;
}

function parsePinJsonFromText(rawText: string): {
  lat: number;
  lng: number;
  place_name: string;
} | null {
  const clean = rawText.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
  const tryParse = (str: string): Record<string, unknown> | null => {
    try {
      const v = JSON.parse(str);
      return v && typeof v === "object" && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };
  let obj = tryParse(clean);
  if (!obj) {
    const first = clean.indexOf("{");
    const last = clean.lastIndexOf("}");
    if (first !== -1 && last > first) {
      obj = tryParse(clean.slice(first, last + 1));
    }
  }
  if (obj) {
    const lat = Number(obj.lat ?? obj.latitude);
    const lng = Number(obj.lng ?? obj.lon ?? obj.longitude);
    const placeName = String(obj.place_name || obj.name || "").trim();
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= 1.15 &&
      lat <= 1.48 &&
      lng >= 103.6 &&
      lng <= 104.1
    ) {
      return { lat, lng, place_name: placeName };
    }
  }
  // Fallback: extract Singapore coordinate pair from free text if model added prose
  const match = clean.match(/\b(1\.\d{3,8})\s*[,\s]+\s*(10[34]\.\d{3,8})\b/);
  if (match) {
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (lat >= 1.15 && lat <= 1.48 && lng >= 103.6 && lng <= 104.1) {
      return { lat, lng, place_name: "" };
    }
  }
  return null;
}

export interface BuyerRegistryRecord {
  id: string;
  company_code: string;
  buyer_name: string;
  channel: string;
  payment_terms_days?: number;
  vendor_code?: string;
  vendor_code_consignment?: string;
  tax_code?: string;
  status?: string;
  no_chain?: boolean;
  created_at: number;
  updated_at: number;
}

const VENDOR_ELIGIBLE_CHANNELS = new Set([
  "Retailer",
  "Small Retailer",
  "3P Logistics",
  "Export",
]);

export interface BuyerChainRecord {
  id: string;
  buyer_id: string;
  chain_name: string;
  created_at: number;
  updated_at: number;
  qty_outlet?: number;
}

export interface BuyerAddressRecord {
  id: string;
  buyer_id: string;
  chain_id: string | null;
  location_type: "Outlet" | "DC" | string;
  outlet_id: string;
  location_name: string;
  address_type: "delivery" | "billing" | "both" | string;
  address: string;
  postal_code: string;
  lat_lng: string;
  address_status: "Open" | "Temporary Close" | "Permanent Closed" | string;
  carry_status: "Carry" | "Not Carry" | string | null;
  contact_person: string;
  contact_phone: string;
  is_active: boolean;
  portal_status?: "none" | "pending" | "approved" | "revoked" | string;
  portal_password_hash?: string;
  portal_requested_at?: number | null;
  portal_approved_by?: string;
  portal_approved_at?: number | null;
  created_at: number;
  updated_at: number;
}

function normalizeBuyerId(companyCode: string): string {
  return companyCode.trim().replace(/[/_-]+/g, "").toUpperCase();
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

export const buyersRoutes = new Hono<AppEnv>();

buyersRoutes.use("*", async (c, next) => {
  await next();
  if (c.req.method !== "GET" && c.res.ok) {
    await invalidateKvKeys(c.env, ["table:buyers", "table:buyer_chains", "table:buyer_addresses"]);
  }
});

// POST /api/buyers/lookup-pin — Grounded Gemini lookup for exact Singapore building lat/lng
buyersRoutes.post("/lookup-pin", async (c) => {
  const body = await readJsonBody(c);
  const locationName =
    typeof body.location_name === "string" ? body.location_name.trim() : "";
  const deliveryAddress =
    typeof body.delivery_address === "string" ? body.delivery_address.trim() : "";
  const postalCode =
    typeof body.postal_code === "string" ? body.postal_code.trim() : "";

  if (!locationName && !deliveryAddress && !postalCode) {
    return c.json(
      { error: "Provide at least a Postal Code, Address, or Location Name." },
      400
    );
  }

  const apiKey = await resolveGeminiApiKey(c.env);
  if (!apiKey) {
    return c.json({ error: "Gemini API key is not configured in settings." }, 500);
  }

  const addressLines = [
    locationName ? `Location / Outlet Name: ${locationName}` : "",
    deliveryAddress ? `Address: ${deliveryAddress}` : "",
    postalCode ? `Singapore Postal Code: ${postalCode}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const prompt = `Find the EXACT GPS latitude and longitude (WGS84 decimal degrees) of this Singapore building / outlet address using live Google Maps / Google Search results. Do NOT guess from memory.

${addressLines}

Rules:
- Return ONLY a single valid JSON object with no markdown fences and no extra explanation:
  {"lat": 1.323648, "lng": 103.677806, "place_name": "Verified Building or Mall Name"}
- Prioritize the exact street address and 6-digit Singapore postal code building coordinates (e.g. loading bay / building center), NOT a rough district centroid.
- Coordinates MUST be inside Singapore (lat between 1.15 and 1.48, lng between 103.60 and 104.10).
- If the exact location cannot be verified, return {"lat": null, "lng": null, "place_name": ""}.`;

  const toolConfigs: Array<Array<Record<string, unknown>>> = [
    [{ googleMaps: {} }, { googleSearch: {} }],
    [{ googleSearch: {} }],
  ];

  let lastError = "";
  for (const model of PIN_LOOKUP_MODELS) {
    for (const tools of toolConfigs) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(
          apiKey
        )}`;
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            tools,
            generationConfig: { temperature: 0 },
          }),
        });
        if (!res.ok) {
          const errText = await res.text();
          lastError = `${model} (${res.status}): ${errText.slice(0, 180)}`;
          // If googleMaps tool is unsupported (400), try next toolConfig on same model
          continue;
        }
        const resJson = (await res.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string; thought?: boolean }> };
          }>;
        };
        const parts = resJson?.candidates?.[0]?.content?.parts || [];
        const text = parts
          .filter((p) => !p.thought && typeof p.text === "string")
          .map((p) => p.text)
          .join("\n")
          .trim();

        const parsed = parsePinJsonFromText(text);
        if (parsed) {
          const latLng = `${parsed.lat.toFixed(6)}, ${parsed.lng.toFixed(6)}`;
          return c.json({
            lat_lng: latLng,
            lat: parsed.lat,
            lng: parsed.lng,
            place_name: parsed.place_name || locationName || deliveryAddress,
          });
        }
        // Valid response but could not verify coordinates — stop retrying same model
        break;
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  return c.json(
    {
      error: lastError
        ? `Could not resolve coordinates (${lastError})`
        : "Could not find verified Singapore coordinates for this address.",
    },
    404
  );
});

// GET /api/buyers (supports optional ?search=&page=&limit= for server pagination)
buyersRoutes.get("/", async (c) => {
  const pageParam = c.req.query("page");
  const limitParam = c.req.query("limit");
  const search = (c.req.query("search") || "").trim();
  const statusParam = (c.req.query("status") || "").trim();

  if (pageParam || limitParam) {
    const page = Math.max(1, parseInt(pageParam || "1", 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(limitParam || "10", 10) || 10));
    const offset = (page - 1) * limit;

    const rawParams: string[] = [];
    if (statusParam && statusParam !== "All") {
      rawParams.push(`status=eq.${encodeURIComponent(statusParam)}`);
    }
    if (search) {
      const safe = search.replace(/[,()*]/g, " ").trim();
      if (safe) {
        const pattern = `*${safe}*`;
        const orExpr = [
          `id.ilike.${pattern}`,
          `company_code.ilike.${pattern}`,
          `buyer_name.ilike.${pattern}`,
          `channel.ilike.${pattern}`,
        ].join(",");
        rawParams.push(`or=(${encodeURIComponent(orExpr)})`);
      }
    }

    const { data, total } = await supabasePagedQuery<BuyerRegistryRecord>(
      c.env,
      "buyer_registries",
      {
        rawParams: rawParams.length > 0 ? rawParams : undefined,
        order: "buyer_name.asc",
        limit,
        offset,
      }
    );

    return c.json({
      buyers: data,
      total,
      page,
      limit,
      total_pages: Math.max(1, Math.ceil(total / limit)),
    });
  }

  const buyers = await cachedKvValue(c.env, "table:buyers", 0, async () => {
    return (
      (await supabaseQuery<BuyerRegistryRecord[]>(c.env, "buyer_registries", {
        order: "buyer_name.asc",
      })) || []
    );
  });

  return c.json({ buyers });
});

// POST /api/buyers
buyersRoutes.post("/", async (c) => {
  const body = await readJsonBody(c);
  const companyCode = typeof body.company_code === "string" ? body.company_code.trim() : "";
  const buyerName =
    typeof body.buyer_name === "string" ? body.buyer_name.trim().toUpperCase() : "";
  const channel = typeof body.channel === "string" ? body.channel.trim() : "";
  const companyDetails = parseCompanyDetails(body.company_details);
  const rawTerms = Number(body.payment_terms_days);
  const paymentTermsDays =
    Number.isFinite(rawTerms) && rawTerms >= 0 ? Math.round(rawTerms) : 30;

  if (!companyCode || !buyerName) {
    return c.json({ error: "Company Code and Buyer Name are required." }, 400);
  }

  const id = normalizeBuyerId(companyCode);
  const existing = await supabaseQuery<BuyerRegistryRecord>(c.env, "buyer_registries", {
    filters: { id },
    single: true,
  });
  if (existing) {
    return c.json({ error: `Buyer ID "${id}" already exists.` }, 409);
  }

  const now = Date.now();
  const isVendorEligible = VENDOR_ELIGIBLE_CHANNELS.has(channel);
  const taxCode = String(body.tax_code || "SR9").trim() === "SR9i" ? "SR9i" : "SR9";
  const buyerStatus = String(body.status || "Active").trim() || "Active";
  const noChain = Boolean(body.no_chain);
  const billingAddress =
    typeof body.billing_address === "string" ? body.billing_address.trim() : "";
  let defaultBillingAddressId = "";

  if (billingAddress) {
    const addrId = `ADR-${id}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    await supabaseQuery(c.env, "buyer_addresses", {
      method: "POST",
      body: {
        id: addrId,
        buyer_id: id,
        chain_id: "",
        location_type: "HQ",
        outlet_id: "",
        location_name: "Billing Address",
        address_type: "Billing",
        address: billingAddress,
        postal_code: "",
        contact_person: "",
        contact_phone: "",
        is_active: true,
        address_status: "Active",
        created_at: now,
        updated_at: now,
      },
    });
    defaultBillingAddressId = addrId;
  }

  const created = await supabaseQuery<BuyerRegistryRecord>(c.env, "buyer_registries", {
    method: "POST",
    body: {
      id,
      company_code: companyCode,
      buyer_name: buyerName,
      channel,
      payment_terms_days: paymentTermsDays,
      company_details: companyDetails,
      vendor_code: isVendorEligible && typeof body.vendor_code === "string" ? body.vendor_code.trim() : "",
      vendor_code_consignment:
        isVendorEligible && typeof body.vendor_code_consignment === "string"
          ? body.vendor_code_consignment.trim()
          : "",
      tax_code: taxCode,
      status: buyerStatus,
      no_chain: noChain,
      default_billing_address_id: defaultBillingAddressId,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  if (!noChain) {
    // Auto-create default chain matching buyer_name
    await supabaseQuery<BuyerChainRecord>(c.env, "buyer_chains", {
      method: "POST",
      body: {
        id: `CHN-${id}`,
        buyer_id: id,
        chain_name: buyerName,
        created_at: now,
        updated_at: now,
      },
    });
  }

  await invalidateKvKeys(c.env, [
    "table:buyers",
    "table:buyer_registries",
    "table:buyer_addresses",
    "buyer_chains_all_v1",
    "driver_lookup_v1",
  ]);
  return c.json({ buyer: created }, 201);
});

// PATCH /api/buyers/:id
buyersRoutes.patch("/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);
  const buyerName =
    typeof body.buyer_name === "string" ? body.buyer_name.trim().toUpperCase() : "";
  const channel = typeof body.channel === "string" ? body.channel.trim() : "";
  const companyCode = typeof body.company_code === "string" ? body.company_code.trim() : "";

  if (!buyerName) {
    return c.json({ error: "Buyer Name is required." }, 400);
  }

  const patchBody: Record<string, unknown> = {
    buyer_name: buyerName,
    channel,
    updated_at: Date.now(),
  };
  if (companyCode) patchBody.company_code = companyCode;
  if (!VENDOR_ELIGIBLE_CHANNELS.has(channel)) {
    patchBody.vendor_code = "";
    patchBody.vendor_code_consignment = "";
  } else {
    if (typeof body.vendor_code === "string") patchBody.vendor_code = body.vendor_code.trim();
    if (typeof body.vendor_code_consignment === "string") {
      patchBody.vendor_code_consignment = body.vendor_code_consignment.trim();
    }
  }
  if (typeof body.tax_code === "string") {
    patchBody.tax_code = body.tax_code.trim() === "SR9i" ? "SR9i" : "SR9";
  }
  if (typeof body.status === "string" && body.status.trim()) {
    patchBody.status = body.status.trim();
  }
  if (body.no_chain !== undefined) {
    patchBody.no_chain = Boolean(body.no_chain);
  }
  if (body.company_details !== undefined) {
    patchBody.company_details = parseCompanyDetails(body.company_details);
  }
  if (body.payment_terms_days !== undefined) {
    const rawTerms = Number(body.payment_terms_days);
    if (Number.isFinite(rawTerms) && rawTerms >= 0) {
      patchBody.payment_terms_days = Math.round(rawTerms);
    }
  }
  if (typeof body.default_billing_address_id === "string") {
    patchBody.default_billing_address_id = body.default_billing_address_id.trim();
  }
  const newBillingAddress =
    typeof body.billing_address === "string" ? body.billing_address.trim() : "";
  if (newBillingAddress) {
    const now = Date.now();
    const addrId = `ADR-${id}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    await supabaseQuery(c.env, "buyer_addresses", {
      method: "POST",
      body: {
        id: addrId,
        buyer_id: id,
        chain_id: "",
        location_type: "HQ",
        outlet_id: "",
        location_name: "Billing Address",
        address_type: "Billing",
        address: newBillingAddress,
        postal_code: "",
        contact_person: "",
        contact_phone: "",
        is_active: true,
        address_status: "Active",
        created_at: now,
        updated_at: now,
      },
    });
    patchBody.default_billing_address_id = addrId;
    await invalidateKvKeys(c.env, ["table:buyer_addresses"]);
  }

  const updated = await supabaseQuery<BuyerRegistryRecord>(c.env, "buyer_registries", {
    method: "PATCH",
    filters: { id },
    body: patchBody,
    single: true,
  });

  if (!updated) {
    return c.json({ error: "Buyer not found." }, 404);
  }

  await invalidateKvKeys(c.env, ["table:buyers", "driver_lookup_v1"]);
  return c.json({ buyer: updated });
});

// DELETE /api/buyers/:id
buyersRoutes.delete("/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "buyer_registries", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateKvKeys(c.env, [
    "table:buyers",
    "table:buyer_registries",
    "table:buyer_addresses",
    "buyer_chains_all_v1",
    "driver_lookup_v1",
  ]);
  return c.json({ success: true });
});

// GET /api/buyers/chains (Lightweight list with qty_outlet counts)
buyersRoutes.get("/chains", async (c) => {
  const buyerId = c.req.query("buyer_id");
  const chainFilters = buyerId ? { buyer_id: buyerId } : undefined;
  const addrFilters: Record<string, string> = { location_type: "Outlet" };
  if (buyerId) addrFilters.buyer_id = buyerId;

  const [chains, outletRows] = await Promise.all([
    supabaseQuery<BuyerChainRecord[]>(c.env, "buyer_chains", {
      filters: chainFilters,
      order: "chain_name.asc",
    }),
    supabaseQuery<Array<{ chain_id: string | null }>>(c.env, "buyer_addresses", {
      filters: addrFilters,
    }),
  ]);

  const outletCounts = new Map<string, number>();
  for (const row of outletRows || []) {
    if (row.chain_id) {
      outletCounts.set(row.chain_id, (outletCounts.get(row.chain_id) || 0) + 1);
    }
  }

  const chainsWithCounts = (chains || []).map((ch) => ({
    ...ch,
    qty_outlet: outletCounts.get(ch.id) || 0,
  }));

  return c.json({ chains: chainsWithCounts });
});

// GET /api/buyers/addresses?buyer_id=...&chain_id=...&search=...&page=1&limit=10
buyersRoutes.get("/addresses", async (c) => {
  const buyerId = c.req.query("buyer_id");
  const chainId = c.req.query("chain_id");
  const addressType = (c.req.query("address_type") || "").trim().toLowerCase();
  const search = (c.req.query("search") || "").trim();
  const page = Math.max(1, parseInt(c.req.query("page") || "1", 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(c.req.query("limit") || "10", 10) || 10));
  const offset = (page - 1) * limit;

  const filters: Record<string, string> = {};
  if (buyerId) filters.buyer_id = buyerId;
  if (chainId) filters.chain_id = chainId;

  const rawParams: string[] = [];
  if (addressType === "billing") {
    rawParams.push("address_type=in.(billing,both)");
  } else if (addressType) {
    filters.address_type = addressType;
  }
  if (search) {
    const safe = search.replace(/[,()*]/g, " ").trim();
    const lower = safe.toLowerCase();

    if (lower === "carry") {
      filters.carry_status = "Carry";
    } else if (lower === "not carry") {
      filters.carry_status = "Not Carry";
    } else if (lower === "open") {
      filters.address_status = "Open";
    } else if (lower === "temporary close" || lower === "temp close") {
      filters.address_status = "Temporary Close";
    } else if (lower === "permanent closed" || lower === "permanent close") {
      filters.address_status = "Permanent Closed";
    } else if (lower === "outlet") {
      filters.location_type = "Outlet";
    } else if (lower === "dc") {
      filters.location_type = "DC";
    } else if (safe) {
      const pattern = `*${safe}*`;
      const orExpr = [
        `location_name.ilike.${pattern}`,
        `outlet_id.ilike.${pattern}`,
        `address.ilike.${pattern}`,
        `postal_code.ilike.${pattern}`,
        `location_type.ilike.${pattern}`,
        `address_status.ilike.${pattern}`,
        `carry_status.ilike.${pattern}`,
      ].join(",");
      rawParams.push(`or=(${encodeURIComponent(orExpr)})`);
    }
  }

  const { data, total } = await supabasePagedQuery<BuyerAddressRecord>(c.env, "buyer_addresses", {
    filters: Object.keys(filters).length > 0 ? filters : undefined,
    rawParams: rawParams.length > 0 ? rawParams : undefined,
    order: "location_name.asc",
    limit,
    offset,
  });

  return c.json({
    addresses: data,
    total,
    page,
    limit,
    total_pages: Math.max(1, Math.ceil(total / limit)),
  });
});

// GET /api/buyers/locations/all (Optional buyerId filter)
buyersRoutes.get("/locations/all", async (c) => {
  const buyerId = c.req.query("buyer_id");
  const chainFilters = buyerId ? { buyer_id: buyerId } : undefined;
  const addrFilters = buyerId ? { buyer_id: buyerId } : undefined;

  const [chains, addresses] = await Promise.all([
    supabaseQuery<BuyerChainRecord[]>(c.env, "buyer_chains", {
      filters: chainFilters,
      order: "chain_name.asc",
    }),
    supabaseQuery<BuyerAddressRecord[]>(c.env, "buyer_addresses", {
      filters: addrFilters,
      order: "location_name.asc",
    }),
  ]);

  const addressList = addresses || [];
  const outletCounts = new Map<string, number>();
  for (const addr of addressList) {
    if (addr.chain_id && addr.location_type === "Outlet") {
      outletCounts.set(addr.chain_id, (outletCounts.get(addr.chain_id) || 0) + 1);
    }
  }

  const chainsWithCounts = (chains || []).map((ch) => ({
    ...ch,
    qty_outlet: outletCounts.get(ch.id) || 0,
  }));

  return c.json({
    chains: chainsWithCounts,
    addresses: addressList,
  });
});

// GET /api/buyers/:buyerId/locations
buyersRoutes.get("/:buyerId/locations", async (c) => {
  const buyerId = c.req.param("buyerId");

  const [chains, addresses] = await Promise.all([
    supabaseQuery<BuyerChainRecord[]>(c.env, "buyer_chains", {
      filters: { buyer_id: buyerId },
      order: "chain_name.asc",
    }),
    supabaseQuery<BuyerAddressRecord[]>(c.env, "buyer_addresses", {
      filters: { buyer_id: buyerId, is_active: true },
      order: "location_name.asc",
    }),
  ]);

  const addressList = addresses || [];
  const outletCounts = new Map<string, number>();
  for (const addr of addressList) {
    if (addr.chain_id && addr.location_type === "Outlet") {
      outletCounts.set(addr.chain_id, (outletCounts.get(addr.chain_id) || 0) + 1);
    }
  }

  const chainsWithCounts = (chains || []).map((ch) => ({
    ...ch,
    qty_outlet: outletCounts.get(ch.id) || 0,
  }));

  return c.json({
    chains: chainsWithCounts,
    addresses: addressList,
  });
});

// POST /api/buyers/chains
buyersRoutes.post("/chains", async (c) => {
  const body = await readJsonBody(c);
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const chainName = typeof body.chain_name === "string" ? body.chain_name.trim() : "";

  if (!buyerId || !chainName) {
    return c.json({ error: "Buyer and Chain Name are required." }, 400);
  }

  const now = Date.now();
  const id = `CHN-${now.toString(36).toUpperCase()}`;
  const created = await supabaseQuery<BuyerChainRecord>(c.env, "buyer_chains", {
    method: "POST",
    body: {
      id,
      buyer_id: buyerId,
      chain_name: chainName,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ chain: created }, 201);
});

// PATCH /api/buyers/chains/:id
buyersRoutes.patch("/chains/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);
  const chainName = typeof body.chain_name === "string" ? body.chain_name.trim() : "";
  if (!chainName) {
    return c.json({ error: "Chain Name is required." }, 400);
  }

  const updated = await supabaseQuery<BuyerChainRecord>(c.env, "buyer_chains", {
    method: "PATCH",
    filters: { id },
    body: {
      chain_name: chainName,
      updated_at: Date.now(),
    },
    single: true,
  });

  if (!updated) {
    return c.json({ error: "Chain not found." }, 404);
  }

  return c.json({ chain: updated });
});

// DELETE /api/buyers/chains/:id
buyersRoutes.delete("/chains/:id", async (c) => {
  const id = c.req.param("id");
  const target = await supabaseQuery<BuyerChainRecord>(c.env, "buyer_chains", {
    filters: { id },
    single: true,
  });
  if (target) {
    const siblingChains =
      (await supabaseQuery<BuyerChainRecord[]>(c.env, "buyer_chains", {
        filters: { buyer_id: target.buyer_id },
      })) || [];
    if (siblingChains.length <= 1) {
      return c.json({ error: "A buyer must have at least one chain." }, 400);
    }
  }
  await supabaseQuery(c.env, "buyer_chains", {
    method: "DELETE",
    filters: { id },
  });
  return c.json({ success: true });
});

// POST /api/buyers/addresses
buyersRoutes.post("/addresses", async (c) => {
  const body = await readJsonBody(c);
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const chainId = typeof body.chain_id === "string" && body.chain_id ? body.chain_id : null;
  const locationType = body.location_type === "DC" ? "DC" : "Outlet";
  const outletId = typeof body.outlet_id === "string" ? body.outlet_id.trim() : "";
  const locationName = typeof body.location_name === "string" ? body.location_name.trim() : "";
  const addressType = typeof body.address_type === "string" && body.address_type ? body.address_type : "delivery";
  const address = typeof body.address === "string" ? body.address.trim() : "";
  const postalCode = typeof body.postal_code === "string" ? body.postal_code.trim() : "";
  const latLng = typeof body.lat_lng === "string" ? body.lat_lng.trim() : "";
  const addressStatus =
    typeof body.address_status === "string" && body.address_status
      ? body.address_status.trim()
      : "Open";
  const carryStatus =
    locationType === "Outlet"
      ? typeof body.carry_status === "string" && body.carry_status
        ? body.carry_status.trim()
        : "Carry"
      : null;
  const contactPerson = typeof body.contact_person === "string" ? body.contact_person.trim() : "";
  const contactPhone = typeof body.contact_phone === "string" ? body.contact_phone.trim() : "";

  const isBilling = addressType === "billing";
  const buyerRow = buyerId
    ? await supabaseQuery<{ id: string; no_chain?: boolean }>(c.env, "buyer_registries", {
        filters: { id: buyerId },
        select: "id,no_chain",
        single: true,
      })
    : null;
  const skipChain = isBilling || Boolean(buyerRow?.no_chain);
  if (!buyerId || (!skipChain && !chainId) || !locationName || !address) {
    return c.json(
      {
        error: skipChain
          ? "Buyer, Location Name, and Address are required."
          : "Buyer, Chain, Location Name, and Address are required.",
      },
      400
    );
  }

  const now = Date.now();
  const id = `ADDR-${now.toString(36).toUpperCase()}`;
  const created = await supabaseQuery<BuyerAddressRecord>(c.env, "buyer_addresses", {
    method: "POST",
    body: {
      id,
      buyer_id: buyerId,
      chain_id: chainId,
      location_type: locationType,
      outlet_id: outletId,
      location_name: locationName,
      address_type: addressType,
      address,
      postal_code: postalCode,
      lat_lng: latLng,
      address_status: addressStatus,
      carry_status: carryStatus,
      contact_person: contactPerson,
      contact_phone: contactPhone,
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  return c.json({ address: created }, 201);
});

// PATCH /api/buyers/addresses/:id
buyersRoutes.patch("/addresses/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);
  const chainId = typeof body.chain_id === "string" && body.chain_id ? body.chain_id : null;
  const locationType = body.location_type === "DC" ? "DC" : "Outlet";
  const outletId = typeof body.outlet_id === "string" ? body.outlet_id.trim() : "";
  const locationName = typeof body.location_name === "string" ? body.location_name.trim() : "";
  const addressType = typeof body.address_type === "string" && body.address_type ? body.address_type : "delivery";
  const address = typeof body.address === "string" ? body.address.trim() : "";
  const postalCode = typeof body.postal_code === "string" ? body.postal_code.trim() : "";
  const latLng = typeof body.lat_lng === "string" ? body.lat_lng.trim() : "";
  const addressStatus =
    typeof body.address_status === "string" && body.address_status
      ? body.address_status.trim()
      : "Open";
  const carryStatus =
    locationType === "Outlet"
      ? typeof body.carry_status === "string" && body.carry_status
        ? body.carry_status.trim()
        : "Carry"
      : null;
  const contactPerson = typeof body.contact_person === "string" ? body.contact_person.trim() : "";
  const contactPhone = typeof body.contact_phone === "string" ? body.contact_phone.trim() : "";

  const isBilling = addressType === "billing";
  let skipChain = isBilling;
  if (!skipChain) {
    const existingAddr = await supabaseQuery<{ buyer_id?: string }>(c.env, "buyer_addresses", {
      filters: { id },
      select: "buyer_id",
      single: true,
    });
    if (existingAddr?.buyer_id) {
      const buyerRow = await supabaseQuery<{ no_chain?: boolean }>(c.env, "buyer_registries", {
        filters: { id: existingAddr.buyer_id },
        select: "no_chain",
        single: true,
      });
      skipChain = Boolean(buyerRow?.no_chain);
    }
  }
  if ((!skipChain && !chainId) || !locationName || !address) {
    return c.json(
      {
        error: skipChain
          ? "Location Name and Address are required."
          : "Chain, Location Name, and Address are required.",
      },
      400
    );
  }

  const updated = await supabaseQuery<BuyerAddressRecord>(c.env, "buyer_addresses", {
    method: "PATCH",
    filters: { id },
    body: {
      chain_id: chainId,
      location_type: locationType,
      outlet_id: outletId,
      location_name: locationName,
      address_type: addressType,
      address,
      postal_code: postalCode,
      lat_lng: latLng,
      address_status: addressStatus,
      carry_status: carryStatus,
      contact_person: contactPerson,
      contact_phone: contactPhone,
      updated_at: Date.now(),
    },
    single: true,
  });

  if (!updated) {
    return c.json({ error: "Address not found." }, 404);
  }

  if (latLng) {
    await propagateLatLngToPendingOrders(
      c.env,
      {
        buyer_id: updated.buyer_id,
        postal_code: updated.postal_code,
        location_name: updated.location_name,
        delivery_address: updated.address,
      },
      latLng
    );
  }

  return c.json({ address: updated });
});

// DELETE /api/buyers/addresses/:id
buyersRoutes.delete("/addresses/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "buyer_addresses", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateTableCache(c.env, "buyer_addresses");
  return c.json({ success: true });
});

export interface BuyerContactRecord {
  id: string;
  buyer_id: string;
  address_id: string | null;
  contact_name: string;
  role: string;
  description: string;
  phone: string;
  email: string;
  is_active: boolean;
  portal_status?: "none" | "pending" | "approved" | "revoked" | string;
  portal_password_hash?: string;
  portal_requested_at?: number | null;
  portal_approved_by?: string;
  portal_approved_at?: number | null;
  created_at: number;
  updated_at: number;
}

// GET /api/buyers/contacts?buyer_id=&address_id=
buyersRoutes.get("/contacts", async (c) => {
  const buyerId = (c.req.query("buyer_id") || "").trim();
  const addressId = (c.req.query("address_id") || "").trim();
  const allContacts = await cachedTableMirror<BuyerContactRecord[]>(
    c.env,
    "buyer_contacts",
    async () =>
      (await supabaseQuery<BuyerContactRecord[]>(c.env, "buyer_contacts", {
        order: "created_at.desc",
        limit: 2000,
      })) || []
  );
  const filtered = allContacts
    .filter((row) => {
      if (buyerId && row.buyer_id !== buyerId) return false;
      if (addressId && row.address_id !== addressId) return false;
      return true;
    })
    .map(({ portal_password_hash: _hash, ...rest }) => rest);
  return c.json({ contacts: filtered });
});

// POST /api/buyers/contacts
buyersRoutes.post("/contacts", async (c) => {
  const body = await readJsonBody(c);
  const buyerId = typeof body.buyer_id === "string" ? body.buyer_id.trim() : "";
  const addressId =
    typeof body.address_id === "string" && body.address_id.trim()
      ? body.address_id.trim()
      : null;
  const contactName =
    typeof body.contact_name === "string" ? body.contact_name.trim() : "";
  const role = typeof body.role === "string" ? body.role.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() : "";
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";

  if (!buyerId || (!contactName && !email)) {
    return c.json({ error: "Buyer and Contact Name or Email are required." }, 400);
  }

  const now = Date.now();
  const created = await supabaseQuery<BuyerContactRecord>(c.env, "buyer_contacts", {
    method: "POST",
    body: {
      id: `BCON-${now}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      buyer_id: buyerId,
      address_id: addressId,
      contact_name: contactName || email.split("@")[0] || "Contact",
      role,
      description,
      phone,
      email,
      is_active: true,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });
  await invalidateTableCache(c.env, "buyer_contacts");
  return c.json({ contact: created }, 201);
});

// PATCH /api/buyers/contacts/:id
buyersRoutes.patch("/contacts/:id", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);
  const patch: Record<string, unknown> = { updated_at: Date.now() };

  if (Object.prototype.hasOwnProperty.call(body, "address_id")) {
    patch.address_id =
      typeof body.address_id === "string" && body.address_id.trim()
        ? body.address_id.trim()
        : null;
  }
  if (typeof body.contact_name === "string") patch.contact_name = body.contact_name.trim();
  if (typeof body.role === "string") patch.role = body.role.trim();
  if (typeof body.description === "string") patch.description = body.description.trim();
  if (typeof body.phone === "string") patch.phone = body.phone.trim();
  if (typeof body.email === "string") patch.email = body.email.trim().toLowerCase();
  if (typeof body.is_active === "boolean") patch.is_active = body.is_active;

  const updated = await supabaseQuery<BuyerContactRecord>(c.env, "buyer_contacts", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });
  if (!updated) return c.json({ error: "Contact not found." }, 404);
  await invalidateTableCache(c.env, "buyer_contacts");
  return c.json({ contact: updated });
});

// DELETE /api/buyers/contacts/:id
buyersRoutes.delete("/contacts/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "buyer_contacts", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateTableCache(c.env, "buyer_contacts");
  return c.json({ success: true });
});

// POST /api/buyers/contacts/:id/portal-access (Admin approve or revoke B2B portal login)
buyersRoutes.post("/contacts/:id/portal-access", async (c) => {
  const id = c.req.param("id");
  const body = await readJsonBody(c);
  const action = body.action === "approve" ? "approve" : body.action === "revoke" ? "revoke" : "";
  const actionBy =
    typeof body.action_by === "string" && body.action_by.trim()
      ? body.action_by.trim()
      : "Admin";
  if (!action) {
    return c.json({ error: "action must be 'approve' or 'revoke'." }, 400);
  }
  const now = Date.now();
  const patch: Record<string, unknown> =
    action === "approve"
      ? {
          portal_status: "approved",
          portal_approved_by: actionBy,
          portal_approved_at: now,
          updated_at: now,
        }
      : {
          portal_status: "revoked",
          updated_at: now,
        };
  const updated = await supabaseQuery<BuyerContactRecord>(c.env, "buyer_contacts", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });
  if (!updated) return c.json({ error: "Contact not found." }, 404);
  await invalidateTableCache(c.env, "buyer_contacts");
  const { portal_password_hash: _hash, ...safeContact } = updated;
  return c.json({ contact: safeContact });
});

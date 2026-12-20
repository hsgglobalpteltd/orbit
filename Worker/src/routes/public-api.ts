import { Hono } from "hono";
import {
  cachedTableMirror,
  invalidateTableCache,
  supabaseQuery,
} from "../lib/supabase";
import type { AppEnv } from "./users";
import { resolveSessionAccount } from "./auth";

export interface PublicApiKeyRecord {
  id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  scopes: string[];
  is_active: boolean;
  request_count: number;
  last_used_at: number | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

const VALID_SCOPES = ["buyers:read", "suppliers:read", "catalog:read"] as const;
const RATE_LIMIT_PER_MIN = 60;

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function generateRawApiKey(): { rawKey: string; prefix: string } {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const rawKey = `orb_live_${hex}`;
  return { rawKey, prefix: rawKey.slice(0, 16) };
}

function sanitizeKeyRow(row: PublicApiKeyRecord) {
  return {
    id: row.id,
    name: row.name,
    key_prefix: row.key_prefix,
    scopes: Array.isArray(row.scopes) ? row.scopes : [],
    is_active: Boolean(row.is_active),
    request_count: Number(row.request_count || 0),
    last_used_at: row.last_used_at || null,
    created_by: row.created_by || "",
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function parsePagination(c: { req: { query: (k: string) => string | undefined } }) {
  const rawLimit = Number(c.req.query("limit"));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(200, Math.floor(rawLimit)) : 50;
  const rawOffset = Number(c.req.query("offset"));
  const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;
  const rawSince = Number(c.req.query("updated_since"));
  const updatedSince = Number.isFinite(rawSince) && rawSince > 0 ? rawSince : 0;
  return { limit, offset, updatedSince };
}

async function loadTableMirror<T extends Record<string, unknown>>(
  env: AppEnv["Bindings"],
  tableName: string
): Promise<T[]> {
  return cachedTableMirror<T[]>(env, tableName, async () => {
    return (
      (await supabaseQuery<T[]>(env, tableName, {
        limit: 10000,
      })) || []
    );
  });
}

// ============================================================================
// 1. ADMIN KEY MANAGEMENT (/api/public-keys) — OP Authenticated Only
// ============================================================================
export const publicKeyAdminRoutes = new Hono<AppEnv>();

publicKeyAdminRoutes.get("/", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const rows = await loadTableMirror<PublicApiKeyRecord>(c.env, "public_api_keys");
  const sorted = [...rows].sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
  return c.json({ keys: sorted.map(sanitizeKeyRow) });
});

publicKeyAdminRoutes.post("/", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    scopes?: string[];
  };
  const name = String(body.name || "").trim();
  if (!name) return c.json({ error: "Platform / key name is required." }, 400);

  const requestedScopes = Array.isArray(body.scopes) ? body.scopes : [...VALID_SCOPES];
  const scopes = requestedScopes.filter((s): s is (typeof VALID_SCOPES)[number] =>
    (VALID_SCOPES as readonly string[]).includes(s)
  );
  if (scopes.length === 0) {
    return c.json({ error: "Select at least one valid scope." }, 400);
  }

  const { rawKey, prefix } = generateRawApiKey();
  const keyHash = await sha256Hex(rawKey);
  const now = Date.now();

  const created = await supabaseQuery<PublicApiKeyRecord>(c.env, "public_api_keys", {
    method: "POST",
    body: {
      id: crypto.randomUUID(),
      name,
      key_prefix: prefix,
      key_hash: keyHash,
      scopes,
      is_active: true,
      request_count: 0,
      last_used_at: null,
      created_by: account.name || account.email || "Admin",
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "public_api_keys");
  return c.json({ key: sanitizeKeyRow(created), raw_key: rawKey }, 201);
});

publicKeyAdminRoutes.patch("/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    scopes?: string[];
    is_active?: boolean;
  };
  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
  if (typeof body.is_active === "boolean") patch.is_active = body.is_active;
  if (Array.isArray(body.scopes)) {
    const scopes = body.scopes.filter((s) => (VALID_SCOPES as readonly string[]).includes(s));
    if (scopes.length > 0) patch.scopes = scopes;
  }

  const updated = await supabaseQuery<PublicApiKeyRecord>(c.env, "public_api_keys", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });
  await invalidateTableCache(c.env, "public_api_keys");
  return c.json({ key: sanitizeKeyRow(updated) });
});

publicKeyAdminRoutes.delete("/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = c.req.param("id");
  await supabaseQuery(c.env, "public_api_keys", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateTableCache(c.env, "public_api_keys");
  return c.json({ ok: true });
});

// ============================================================================
// 2. PUBLIC READ API (/api/public/*) — X-API-Key + CACHE_KV First
// ============================================================================
type PublicEnv = AppEnv & { Variables: { apiKey: PublicApiKeyRecord } };
export const publicApiRoutes = new Hono<PublicEnv>();

publicApiRoutes.use("*", async (c, next) => {
  const headerKey =
    c.req.header("X-API-Key")?.trim() ||
    c.req.header("Authorization")?.replace(/^Bearer\s+/i, "").trim() ||
    "";
  if (!headerKey) {
    return c.json({ error: "Missing X-API-Key header." }, 401);
  }

  const hash = await sha256Hex(headerKey);
  const allKeys = await loadTableMirror<PublicApiKeyRecord>(c.env, "public_api_keys");
  const matched = allKeys.find((k) => k.key_hash === hash);
  if (!matched || !matched.is_active) {
    return c.json({ error: "Invalid or revoked API key." }, 401);
  }

  // Per-key rate limiting (60 req/min via CACHE_KV)
  if (c.env.CACHE_KV) {
    const minuteBucket = Math.floor(Date.now() / 60_000);
    const rlKey = `ratelimit:pubapi:${matched.id}:${minuteBucket}`;
    const currentCount = Number((await c.env.CACHE_KV.get(rlKey)) || 0);
    if (currentCount >= RATE_LIMIT_PER_MIN) {
      return c.json({ error: "Rate limit exceeded (60 requests/minute)." }, 429);
    }
    await c.env.CACHE_KV.put(rlKey, String(currentCount + 1), { expirationTtl: 120 });
  }

  c.set("apiKey", matched);
  await next();

  // Best-effort usage tracking without blocking response
  const now = Date.now();
  const updatePromise = supabaseQuery(c.env, "public_api_keys", {
    method: "PATCH",
    filters: { id: matched.id },
    body: {
      last_used_at: now,
      request_count: Number(matched.request_count || 0) + 1,
    },
  }).catch(() => {});
  try {
    c.executionCtx.waitUntil(updatePromise);
  } catch {
    void updatePromise;
  }
});

function hasScope(key: PublicApiKeyRecord, scope: string): boolean {
  return Array.isArray(key.scopes) && key.scopes.includes(scope);
}

async function buildBuyersData(env: AppEnv["Bindings"], updatedSince: number) {
  const [buyers, chains, addresses, contacts, sheets, sheetItems] = await Promise.all([
    loadTableMirror<Record<string, unknown>>(env, "buyer_registries"),
    loadTableMirror<Record<string, unknown>>(env, "buyer_chains"),
    loadTableMirror<Record<string, unknown>>(env, "buyer_addresses"),
    loadTableMirror<Record<string, unknown>>(env, "buyer_contacts"),
    loadTableMirror<Record<string, unknown>>(env, "buyer_price_sheets"),
    loadTableMirror<Record<string, unknown>>(env, "buyer_price_sheet_items"),
  ]);

  const filtered = buyers.filter((b) =>
    updatedSince ? Number(b.updated_at || b.created_at || 0) >= updatedSince : true
  );

  const itemsBySheet = new Map<string, Record<string, unknown>[]>();
  for (const it of sheetItems) {
    const sid = String(it.sheet_id || "");
    if (!sid) continue;
    if (!itemsBySheet.has(sid)) itemsBySheet.set(sid, []);
    itemsBySheet.get(sid)!.push(it);
  }

  return filtered.map((b) => {
    const bid = String(b.id || "");
    const bSheets = sheets
      .filter((sh) => String(sh.buyer_id || "") === bid)
      .map((sh) => ({
        ...sh,
        items: itemsBySheet.get(String(sh.id || "")) || [],
      }));
    return {
      ...b,
      chains: chains.filter((ch) => String(ch.buyer_id || "") === bid),
      addresses: addresses.filter((a) => String(a.buyer_id || "") === bid),
      contacts: contacts.filter((ct) => String(ct.buyer_id || "") === bid),
      listings: bSheets,
    };
  });
}

async function buildSuppliersData(env: AppEnv["Bindings"], updatedSince: number) {
  const [suppliers, brands, addresses, contacts, sheets, sheetItems] = await Promise.all([
    loadTableMirror<Record<string, unknown>>(env, "supplier_registries"),
    loadTableMirror<Record<string, unknown>>(env, "supplier_brands"),
    loadTableMirror<Record<string, unknown>>(env, "supplier_addresses"),
    loadTableMirror<Record<string, unknown>>(env, "supplier_contacts"),
    loadTableMirror<Record<string, unknown>>(env, "supplier_price_sheets"),
    loadTableMirror<Record<string, unknown>>(env, "supplier_price_sheet_items"),
  ]);

  const filtered = suppliers.filter((s) =>
    updatedSince ? Number(s.updated_at || s.created_at || 0) >= updatedSince : true
  );

  const itemsBySheet = new Map<string, Record<string, unknown>[]>();
  for (const it of sheetItems) {
    const sid = String(it.sheet_id || "");
    if (!sid) continue;
    if (!itemsBySheet.has(sid)) itemsBySheet.set(sid, []);
    itemsBySheet.get(sid)!.push(it);
  }

  return filtered.map((s) => {
    const sid = String(s.id || "");
    const sSheets = sheets
      .filter((sh) => String(sh.supplier_id || "") === sid)
      .map((sh) => ({
        ...sh,
        items: itemsBySheet.get(String(sh.id || "")) || [],
      }));
    return {
      ...s,
      brands: brands.filter((br) => String(br.supplier_id || "") === sid),
      addresses: addresses.filter((a) => String(a.supplier_id || "") === sid),
      contacts: contacts.filter((ct) => String(ct.supplier_id || "") === sid),
      listings: sSheets,
    };
  });
}

async function buildCatalogData(env: AppEnv["Bindings"], updatedSince: number) {
  const products = await loadTableMirror<Record<string, unknown>>(env, "catalog_products");
  return products.filter((p) =>
    updatedSince ? Number(p.updated_at || p.created_at || 0) >= updatedSince : true
  );
}

// Single unified endpoint: GET /api/public
publicApiRoutes.get("/", async (c) => {
  const key = c.get("apiKey");
  const rawSince = Number(c.req.query("updated_since"));
  const updatedSince = Number.isFinite(rawSince) && rawSince > 0 ? rawSince : 0;

  const [buyers, suppliers, catalog] = await Promise.all([
    hasScope(key, "buyers:read") ? buildBuyersData(c.env, updatedSince) : Promise.resolve(undefined),
    hasScope(key, "suppliers:read") ? buildSuppliersData(c.env, updatedSince) : Promise.resolve(undefined),
    hasScope(key, "catalog:read") ? buildCatalogData(c.env, updatedSince) : Promise.resolve(undefined),
  ]);

  return c.json({
    key_name: key.name,
    scopes: key.scopes,
    ...(buyers !== undefined ? { buyers } : {}),
    ...(suppliers !== undefined ? { suppliers } : {}),
    ...(catalog !== undefined ? { catalog } : {}),
  });
});

publicApiRoutes.get("/manifest", (c) => {
  const key = c.get("apiKey");
  return c.json({
    service: "Orbit Public Read API",
    cache: "CACHE_KV",
    key_name: key.name,
    scopes: key.scopes,
    endpoints: [
      {
        path: "/api/public/buyers",
        scope: "buyers:read",
        includes: ["chains", "addresses", "contacts", "listings (sheets + items)"],
        query_params: ["limit (default 50, max 200)", "offset", "updated_since (unix_ms)"],
      },
      {
        path: "/api/public/suppliers",
        scope: "suppliers:read",
        includes: ["brands", "addresses", "contacts", "listings (sheets + items)"],
        query_params: ["limit (default 50, max 200)", "offset", "updated_since (unix_ms)"],
      },
      {
        path: "/api/public/catalog",
        scope: "catalog:read",
        includes: ["catalog_products"],
        query_params: ["limit (default 50, max 200)", "offset", "updated_since (unix_ms)"],
      },
    ],
  });
});

publicApiRoutes.get("/buyers", async (c) => {
  const key = c.get("apiKey");
  if (!hasScope(key, "buyers:read")) {
    return c.json({ error: "API key missing required scope: buyers:read" }, 403);
  }
  const { limit, offset, updatedSince } = parsePagination(c);

  const [buyers, chains, addresses, contacts, sheets, sheetItems] = await Promise.all([
    loadTableMirror<Record<string, unknown>>(c.env, "buyer_registries"),
    loadTableMirror<Record<string, unknown>>(c.env, "buyer_chains"),
    loadTableMirror<Record<string, unknown>>(c.env, "buyer_addresses"),
    loadTableMirror<Record<string, unknown>>(c.env, "buyer_contacts"),
    loadTableMirror<Record<string, unknown>>(c.env, "buyer_price_sheets"),
    loadTableMirror<Record<string, unknown>>(c.env, "buyer_price_sheet_items"),
  ]);

  const filtered = buyers.filter((b) =>
    updatedSince ? Number(b.updated_at || b.created_at || 0) >= updatedSince : true
  );
  const sliced = filtered.slice(offset, offset + limit);
  const pageBuyerIds = new Set(sliced.map((b) => String(b.id || "")));

  const itemsBySheet = new Map<string, Record<string, unknown>[]>();
  for (const it of sheetItems) {
    const sid = String(it.sheet_id || "");
    if (!sid) continue;
    if (!itemsBySheet.has(sid)) itemsBySheet.set(sid, []);
    itemsBySheet.get(sid)!.push(it);
  }

  const data = sliced.map((b) => {
    const bid = String(b.id || "");
    const bSheets = sheets
      .filter((sh) => String(sh.buyer_id || "") === bid)
      .map((sh) => ({
        ...sh,
        items: itemsBySheet.get(String(sh.id || "")) || [],
      }));
    return {
      ...b,
      chains: chains.filter((ch) => String(ch.buyer_id || "") === bid),
      addresses: addresses.filter((a) => String(a.buyer_id || "") === bid),
      contacts: contacts.filter((ct) => String(ct.buyer_id || "") === bid),
      listings: bSheets,
    };
  });

  // Reference pageBuyerIds to keep lint happy if unused
  void pageBuyerIds;

  return c.json({
    total: filtered.length,
    limit,
    offset,
    data,
  });
});

publicApiRoutes.get("/suppliers", async (c) => {
  const key = c.get("apiKey");
  if (!hasScope(key, "suppliers:read")) {
    return c.json({ error: "API key missing required scope: suppliers:read" }, 403);
  }
  const { limit, offset, updatedSince } = parsePagination(c);

  const [suppliers, brands, addresses, contacts, sheets, sheetItems] = await Promise.all([
    loadTableMirror<Record<string, unknown>>(c.env, "supplier_registries"),
    loadTableMirror<Record<string, unknown>>(c.env, "supplier_brands"),
    loadTableMirror<Record<string, unknown>>(c.env, "supplier_addresses"),
    loadTableMirror<Record<string, unknown>>(c.env, "supplier_contacts"),
    loadTableMirror<Record<string, unknown>>(c.env, "supplier_price_sheets"),
    loadTableMirror<Record<string, unknown>>(c.env, "supplier_price_sheet_items"),
  ]);

  const filtered = suppliers.filter((s) =>
    updatedSince ? Number(s.updated_at || s.created_at || 0) >= updatedSince : true
  );
  const sliced = filtered.slice(offset, offset + limit);

  const itemsBySheet = new Map<string, Record<string, unknown>[]>();
  for (const it of sheetItems) {
    const sid = String(it.sheet_id || "");
    if (!sid) continue;
    if (!itemsBySheet.has(sid)) itemsBySheet.set(sid, []);
    itemsBySheet.get(sid)!.push(it);
  }

  const data = sliced.map((s) => {
    const sid = String(s.id || "");
    const sSheets = sheets
      .filter((sh) => String(sh.supplier_id || "") === sid)
      .map((sh) => ({
        ...sh,
        items: itemsBySheet.get(String(sh.id || "")) || [],
      }));
    return {
      ...s,
      brands: brands.filter((br) => String(br.supplier_id || "") === sid),
      addresses: addresses.filter((a) => String(a.supplier_id || "") === sid),
      contacts: contacts.filter((ct) => String(ct.supplier_id || "") === sid),
      listings: sSheets,
    };
  });

  return c.json({
    total: filtered.length,
    limit,
    offset,
    data,
  });
});

publicApiRoutes.get("/catalog", async (c) => {
  const key = c.get("apiKey");
  if (!hasScope(key, "catalog:read")) {
    return c.json({ error: "API key missing required scope: catalog:read" }, 403);
  }
  const { limit, offset, updatedSince } = parsePagination(c);

  const products = await loadTableMirror<Record<string, unknown>>(c.env, "catalog_products");
  const filtered = products.filter((p) =>
    updatedSince ? Number(p.updated_at || p.created_at || 0) >= updatedSince : true
  );
  const sliced = filtered.slice(offset, offset + limit);

  return c.json({
    total: filtered.length,
    limit,
    offset,
    data: sliced,
  });
});

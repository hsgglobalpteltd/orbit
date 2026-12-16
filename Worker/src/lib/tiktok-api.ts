import type { AppEnv } from "../types";
import { supabaseQuery } from "./supabase";

export interface TikTokShopInfo {
  shop_id: string;
  name: string;
  cipher: string;
  region: string;
}

export interface SettingApiRow {
  id: string;
  name?: string;
  key?: string;
}

export interface TiktokAuthTokenRow {
  id: string;
  access_token?: string;
  refresh_token?: string;
  access_token_expires_at?: number | string | null;
  refresh_token_expires_at?: number | string | null;
  seller_name?: string;
  seller_id?: string;
  shop_cipher?: string;
  sync_start_date?: number | string | null;
  updated_at?: number | string | null;
  app_key?: string;
}

export async function getOrbitTiktokAppCreds(env: AppEnv["Bindings"]): Promise<{
  appKey: string;
  appSecret: string;
}> {
  const rows =
    (await supabaseQuery<SettingApiRow[]>(env, "setting_api", {
      select: "id,key",
      rawParams: ['id=in.("Tiktok_App_Key","Tiktok_App_Secret")'],
    })) || [];

  const appKey = String(rows.find((r) => r.id === "Tiktok_App_Key")?.key || "").trim();
  const appSecret = String(rows.find((r) => r.id === "Tiktok_App_Secret")?.key || "").trim();
  return { appKey, appSecret };
}

export async function generateTikTokSignature(
  path: string,
  params: Record<string, string>,
  appSecret: string,
  body: unknown = null
): Promise<string> {
  const sortedKeys = Object.keys(params).sort();
  let signString = appSecret + path;
  for (const key of sortedKeys) {
    signString += key + params[key];
  }
  if (body) {
    signString += typeof body === "string" ? body : JSON.stringify(body);
  }
  signString += appSecret;

  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(signString));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function verifyTikTokWebhookSignature(
  rawBody: string,
  authHeader: string | null,
  appKey: string,
  appSecret: string
): Promise<boolean> {
  if (!authHeader) return false;
  try {
    const encoder = new TextEncoder();
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      encoder.encode(appSecret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sigBuf = await crypto.subtle.sign(
      "HMAC",
      cryptoKey,
      encoder.encode(appKey + rawBody)
    );
    const expected = Array.from(new Uint8Array(sigBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return expected.toLowerCase() === authHeader.trim().toLowerCase();
  } catch {
    return false;
  }
}

export async function resolveShopList(
  appKey: string,
  appSecret: string,
  accessToken: string
): Promise<TikTokShopInfo[]> {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const path = "/authorization/202309/shops";
  const params: Record<string, string> = { app_key: appKey, timestamp };
  const sign = await generateTikTokSignature(path, params, appSecret);
  const url = `https://open-api.tiktokglobalshop.com${path}?app_key=${encodeURIComponent(appKey)}&timestamp=${encodeURIComponent(timestamp)}&sign=${sign}`;

  const res = await fetch(url, {
    method: "GET",
    headers: { "x-tts-access-token": accessToken },
  });
  const text = await res.text();
  const data = JSON.parse(text) as {
    code?: number;
    message?: string;
    request_id?: string;
    data?: { shops?: Array<{ id?: string; name?: string; cipher?: string; region?: string }> };
  };

  if (data.code !== 0) {
    throw new Error(
      `TikTok API error: ${data.message || "unknown error"} (code ${data.code}, request_id ${data.request_id || ""})`
    );
  }
  const shops = data.data?.shops || [];
  return shops.map((s) => ({
    shop_id: s.id || "",
    name: s.name || "",
    cipher: s.cipher || "",
    region: s.region || "SG",
  }));
}

export async function ensureValidAccessToken(
  env: AppEnv["Bindings"],
  shop: TiktokAuthTokenRow,
  appKey: string,
  appSecret: string
): Promise<string> {
  const now = Date.now();
  const expiresAt = Number(shop.access_token_expires_at || 0);
  if (shop.access_token && expiresAt > now + 5 * 60 * 1000) {
    return shop.access_token;
  }
  if (!shop.refresh_token) return shop.access_token || "";

  const refreshUrl = `https://auth.tiktok-shops.com/api/v2/token/refresh?app_key=${encodeURIComponent(appKey)}&app_secret=${encodeURIComponent(appSecret)}&refresh_token=${encodeURIComponent(shop.refresh_token)}&grant_type=refresh_token`;
  const res = await fetch(refreshUrl);
  if (!res.ok) return shop.access_token || "";

  const json = (await res.json().catch(() => ({}))) as {
    code?: number;
    data?: {
      access_token?: string;
      refresh_token?: string;
      access_token_expire_in?: number;
      refresh_token_expire_in?: number;
    };
  };
  if (json.code === 0 && json.data?.access_token) {
    const newAccess = json.data.access_token;
    const newRefresh = json.data.refresh_token || shop.refresh_token;
    const accessExpRaw = Number(json.data.access_token_expire_in || 0);
    const refreshExpRaw = Number(json.data.refresh_token_expire_in || 0);
    const accessExpiresAt =
      accessExpRaw > 1e11 ? accessExpRaw : accessExpRaw > 1e8 ? accessExpRaw * 1000 : now + accessExpRaw * 1000;
    const refreshExpiresAt =
      refreshExpRaw > 1e11
        ? refreshExpRaw
        : refreshExpRaw > 1e8
          ? refreshExpRaw * 1000
          : now + refreshExpRaw * 1000;

    await supabaseQuery(env, "tiktok_auth", {
      method: "PATCH",
      filters: { id: shop.id },
      body: {
        access_token: newAccess,
        refresh_token: newRefresh,
        access_token_expires_at: accessExpiresAt,
        refresh_token_expires_at: refreshExpiresAt,
        updated_at: now,
      },
    });
    return newAccess;
  }
  return shop.access_token || "";
}

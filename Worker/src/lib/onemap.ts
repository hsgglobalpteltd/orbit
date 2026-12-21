import type { AppEnv } from "../routes/users";

const ONEMAP_TOKEN_KV_KEY = "onemap_access_token";
// Refresh 12h before the 3-day (259,200s) OneMap token expiry
const ONEMAP_TOKEN_TTL_SECONDS = 216000;

type OneMapEnv = AppEnv["Bindings"];

/**
 * Fetch and cache the 3-day OneMap access token in CACHE_KV.
 * Automatically refreshes when missing, expired, or forceRefresh=true.
 */
export async function getOneMapToken(
  env: OneMapEnv,
  forceRefresh = false
): Promise<string> {
  if (!forceRefresh && env.CACHE_KV) {
    const cached = await env.CACHE_KV.get(ONEMAP_TOKEN_KV_KEY);
    if (cached && cached.trim()) return cached.trim();
  }

  const email = (env.ONEMAP_EMAIL || "").trim();
  const password = (env.ONEMAP_PASSWORD || "").trim();
  if (!email || !password) {
    throw new Error("OneMap credentials (ONEMAP_EMAIL / ONEMAP_PASSWORD) are not configured.");
  }

  const res = await fetch("https://www.onemap.gov.sg/api/auth/post/getToken", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`OneMap auth failed (${res.status}): ${errText.slice(0, 160)}`);
  }

  const data = (await res.json()) as { access_token?: string };
  const token = String(data?.access_token || "").trim();
  if (!token) {
    throw new Error("OneMap auth returned an empty access_token.");
  }

  if (env.CACHE_KV) {
    await env.CACHE_KV.put(ONEMAP_TOKEN_KV_KEY, token, {
      expirationTtl: ONEMAP_TOKEN_TTL_SECONDS,
    });
  }

  return token;
}

export interface OneMapPinResult {
  lat: number;
  lng: number;
  lat_lng: string;
  place_name: string;
  official_address: string;
  postal_code: string;
}

function isValidSgCoord(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 1.15 &&
    lat <= 1.48 &&
    lng >= 103.6 &&
    lng <= 104.1
  );
}

/**
 * Look up exact Singapore coordinates via OneMap Search API using address-first fallback:
 * 1) Cleaned street address (removing #unit and "SINGAPORE ...")
 * 2) Raw delivery address
 * 3) 6-digit postal code (from postalCode or extracted from address)
 */
export async function searchOneMapPin(
  env: OneMapEnv,
  params: {
    postalCode?: string;
    address?: string;
    locationName?: string;
  }
): Promise<OneMapPinResult | null> {
  const rawPostal = (params.postalCode || "").trim();
  const rawAddress = (params.address || "").trim();

  const postalMatch =
    rawPostal.match(/\b(\d{6})\b/) || rawAddress.match(/\b(\d{6})\b/);
  const cleanedStreet = rawAddress
    .replace(/#[A-Za-z0-9-]+/g, "")
    .replace(/\bSINGAPORE\s*\d*/gi, "")
    .replace(/\s*,\s*,+/g, ",")
    .replace(/^[\s,]+|[\s,]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const queries = Array.from(
    new Set(
      [cleanedStreet, rawAddress, postalMatch?.[1]].filter(
        (q): q is string => Boolean(q && q.trim())
      )
    )
  );

  if (queries.length === 0) return null;

  let token = await getOneMapToken(env);

  for (const q of queries) {
    const url = `https://www.onemap.gov.sg/api/common/elastic/search?searchVal=${encodeURIComponent(
      q
    )}&returnGeom=Y&getAddrDetails=Y&pageNum=1`;

    let res = await fetch(url, {
      headers: { Authorization: token },
      signal: AbortSignal.timeout(5000),
    });

    if (res.status === 401) {
      if (env.CACHE_KV) await env.CACHE_KV.delete(ONEMAP_TOKEN_KV_KEY);
      token = await getOneMapToken(env, true);
      res = await fetch(url, {
        headers: { Authorization: token },
        signal: AbortSignal.timeout(5000),
      });
    }

    if (!res.ok) continue;

    const data = (await res.json()) as {
      results?: Array<{
        LATITUDE?: string;
        LONGITUDE?: string;
        ADDRESS?: string;
        BUILDING?: string;
        POSTAL?: string;
      }>;
    };

    const match = data?.results?.[0];
    if (!match) continue;

    const lat = Number(match.LATITUDE);
    const lng = Number(match.LONGITUDE);
    if (!isValidSgCoord(lat, lng)) continue;

    const building = String(match.BUILDING || "").trim();
    const officialAddress = String(match.ADDRESS || "").trim();
    const placeName =
      building && building !== "NIL"
        ? building
        : officialAddress || rawAddress || q;

    return {
      lat,
      lng,
      lat_lng: `${lat.toFixed(6)}, ${lng.toFixed(6)}`,
      place_name: placeName,
      official_address: officialAddress,
      postal_code: String(match.POSTAL || postalMatch?.[1] || "").trim(),
    };
  }

  return null;
}

export interface OneMapDriveRoute {
  positions: Array<[number, number]>;
  distance_km: number;
  duration_min: number;
}

export function decodePolyline(encoded: string): Array<[number, number]> {
  const coords: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let b: number;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    coords.push([Number((lat / 1e5).toFixed(6)), Number((lng / 1e5).toFixed(6))]);
  }
  return coords;
}

/**
 * Fetch fastest normal driving route between two Singapore coordinates via OneMap Routing API.
 * Results are cached in CACHE_KV by 4-decimal-rounded endpoints for 7 days.
 */
export async function getOneMapDriveRoute(
  env: OneMapEnv,
  start: { lat: number; lng: number },
  end: { lat: number; lng: number }
): Promise<OneMapDriveRoute | null> {
  if (!isValidSgCoord(start.lat, start.lng) || !isValidSgCoord(end.lat, end.lng)) {
    return null;
  }

  const sLat = start.lat.toFixed(4);
  const sLng = start.lng.toFixed(4);
  const eLat = end.lat.toFixed(4);
  const eLng = end.lng.toFixed(4);
  const cacheKey = `onemap_route_v1_${sLat}_${sLng}_${eLat}_${eLng}`;

  if (env.CACHE_KV) {
    const cached = await env.CACHE_KV.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached) as OneMapDriveRoute;
      } catch {
        // Ignore malformed cache entry
      }
    }
  }

  let token = await getOneMapToken(env);
  const url = `https://www.onemap.gov.sg/api/public/routingsvc/route?start=${start.lat},${start.lng}&end=${end.lat},${end.lng}&routeType=drive`;

  let res = await fetch(url, {
    headers: { Authorization: token },
    signal: AbortSignal.timeout(6000),
  });

  if (res.status === 401) {
    if (env.CACHE_KV) await env.CACHE_KV.delete(ONEMAP_TOKEN_KV_KEY);
    token = await getOneMapToken(env, true);
    res = await fetch(url, {
      headers: { Authorization: token },
      signal: AbortSignal.timeout(6000),
    });
  }

  if (!res.ok) return null;

  const data = (await res.json()) as {
    route_geometry?: string;
    route_summary?: { total_distance?: number; total_time?: number };
  };

  if (!data?.route_geometry) return null;

  const positions = decodePolyline(data.route_geometry);
  if (positions.length < 2) return null;

  const totalDistanceMeters = Number(data.route_summary?.total_distance || 0);
  const totalTimeSeconds = Number(data.route_summary?.total_time || 0);
  const route: OneMapDriveRoute = {
    positions,
    distance_km: Number((totalDistanceMeters / 1000).toFixed(1)),
    duration_min: Math.max(1, Math.round(totalTimeSeconds / 60)),
  };

  if (env.CACHE_KV) {
    await env.CACHE_KV.put(cacheKey, JSON.stringify(route), {
      expirationTtl: 604800,
    });
  }

  return route;
}

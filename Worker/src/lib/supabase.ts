export interface SupabaseEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}

export interface SupabaseQueryOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  select?: string;
  filters?: Record<string, string | number | boolean>;
  rawParams?: string[];
  body?: unknown;
  single?: boolean;
  order?: string;
  limit?: number;
  offset?: number;
}

export interface SupabasePagedResult<T> {
  data: T[];
  total: number;
}

function buildSupabaseUrl(
  env: SupabaseEnv,
  tableName: string,
  options: SupabaseQueryOptions
): string {
  const queryParams: string[] = [];

  if (options.select) {
    queryParams.push(`select=${options.select}`);
  }
  if (options.filters) {
    for (const [key, val] of Object.entries(options.filters)) {
      const strVal = String(val);
      if (/^(eq|neq|gt|gte|lt|lte|like|ilike|in)\./.test(strVal)) {
        const dotIdx = strVal.indexOf(".");
        const op = strVal.slice(0, dotIdx + 1);
        const raw = strVal.slice(dotIdx + 1);
        queryParams.push(`${key}=${op}${encodeURIComponent(raw)}`);
      } else {
        queryParams.push(`${key}=eq.${encodeURIComponent(strVal)}`);
      }
    }
  }
  if (options.rawParams) {
    queryParams.push(...options.rawParams);
  }
  if (options.order) {
    queryParams.push(`order=${options.order}`);
  }
  if (typeof options.limit === "number") {
    queryParams.push(`limit=${options.limit}`);
  }
  if (typeof options.offset === "number") {
    queryParams.push(`offset=${options.offset}`);
  }

  const queryString = queryParams.length > 0 ? `?${queryParams.join("&")}` : "";
  return `${env.SUPABASE_URL}/rest/v1/${tableName}${queryString}`;
}

/**
 * Queries Supabase PostgREST directly using service-role credentials.
 */
export async function supabaseQuery<T = unknown>(
  env: SupabaseEnv,
  tableName: string,
  options: SupabaseQueryOptions = {}
): Promise<T | null> {
  const method = options.method || "GET";
  const url = buildSupabaseUrl(env, tableName, options);

  const headers: Record<string, string> = {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
  };

  if (method === "POST" || method === "PATCH") {
    headers["Content-Type"] = "application/json";
    headers["Prefer"] = "return=representation";
  }

  const res = await fetch(url, {
    method,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase ${method} ${tableName} failed (${res.status}): ${errText}`);
  }

  const text = await res.text();
  if (!text) return null;

  const data = JSON.parse(text);
  if (options.single && Array.isArray(data)) {
    return (data[0] ?? null) as T | null;
  }
  return data as T;
}

const memoryCache = new Map<string, { expiresAt: number; value: unknown }>();

/**
 * Caches read-heavy static/lookup queries in worker isolate memory to reduce Supabase egress.
 */
export async function cachedWorkerValue<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<T> {
  const now = Date.now();
  const hit = memoryCache.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }
  const value = await loader();
  memoryCache.set(key, { expiresAt: now + ttlMs, value });
  return value;
}

export async function cachedKvValue<T>(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  key: string,
  ttlSeconds: number,
  loader: () => Promise<T>
): Promise<T> {
  const now = Date.now();
  const isPermanent = ttlSeconds <= 0;
  if (!isPermanent) {
    const memHit = memoryCache.get(key);
    if (memHit && memHit.expiresAt > now) {
      return memHit.value as T;
    }
  }

  if (env.CACHE_KV) {
    try {
      const kvHit = await env.CACHE_KV.get<T>(key, "json");
      if (kvHit !== null) {
        if (!isPermanent) {
          memoryCache.set(key, {
            expiresAt: now + Math.min(ttlSeconds * 1000, 60_000),
            value: kvHit,
          });
        }
        return kvHit;
      }
    } catch {
      // Fall back to loader on transient KV read error
    }
  }

  const value = await loader();
  if (!isPermanent) {
    memoryCache.set(key, { expiresAt: now + Math.min(ttlSeconds * 1000, 60_000), value });
  }
  if (env.CACHE_KV) {
    try {
      if (isPermanent) {
        await env.CACHE_KV.put(key, JSON.stringify(value));
      } else {
        await env.CACHE_KV.put(key, JSON.stringify(value), {
          expirationTtl: Math.max(60, ttlSeconds),
        });
      }
    } catch {
      // Non-fatal if KV write fails
    }
  }
  return value;
}

/**
 * Mirrors an entire Supabase table 1:1 permanently in CACHE_KV under `table:<tableName>`.
 * Never expires automatically; updated/invalidated only when data in that table changes.
 */
export async function cachedTableMirror<T>(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  tableName: string,
  loader: () => Promise<T>
): Promise<T> {
  return cachedKvValue<T>(env, `table:${tableName}`, 0, loader);
}

export async function invalidateTableCache(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  ...tableNames: string[]
): Promise<void> {
  await invalidateKvKeys(
    env,
    tableNames.map((t) => `table:${t}`)
  );
}

export async function invalidateKvKeys(
  env: SupabaseEnv & { CACHE_KV?: KVNamespace },
  keys: string[]
): Promise<void> {
  for (const k of keys) {
    memoryCache.delete(k);
    if (env.CACHE_KV) {
      try {
        await env.CACHE_KV.delete(k);
      } catch {
        // Non-fatal
      }
    }
  }
}

/**
 * Queries Supabase PostgREST with exact total row count via Content-Range header.
 */
export async function supabasePagedQuery<T = unknown>(
  env: SupabaseEnv,
  tableName: string,
  options: SupabaseQueryOptions = {}
): Promise<SupabasePagedResult<T>> {
  const url = buildSupabaseUrl(env, tableName, options);
  const res = await fetch(url, {
    method: "GET",
    headers: {
      apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
      Prefer: "count=exact",
    },
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase GET ${tableName} failed (${res.status}): ${errText}`);
  }

  const range = res.headers.get("Content-Range") || "";
  const totalMatch = range.match(/\/(\d+)$/);
  const data = (await res.json()) as T[];
  const total = totalMatch ? parseInt(totalMatch[1], 10) : data.length;

  return { data: Array.isArray(data) ? data : [], total };
}

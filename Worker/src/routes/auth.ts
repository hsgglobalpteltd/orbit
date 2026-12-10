import { Hono } from "hono";
import { cachedKvValue, invalidateKvKeys, supabaseQuery } from "../lib/supabase";
import type { AppEnv } from "./users";

export type AuthRole = "Director" | "Manager" | "Operator" | "Worker";
export type PermissionLevel = "none" | "view" | "edit";

export interface AuthAccountRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: AuthRole;
  quick_color: string;
  quick_shape: string;
  pin: string;
  permissions: Record<string, PermissionLevel>;
  photo_url?: string;
  phone?: string;
  paynow_name?: string;
  paynow_number?: string;
  notification_email?: string;
  emergency_email?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  department?: string;
  password_strength?: string;
  password_changed_at?: number;
  quick_tap_changed_at?: number;
  quick_access_enabled?: boolean;
  active: boolean;
  created_at: number;
  updated_at: number;
}

const VALID_ROLES: AuthRole[] = ["Director", "Manager", "Operator", "Worker"];
const VALID_COLORS = ["Red", "Blue", "Green", "Yellow", "Purple", "Orange"];
const VALID_SHAPES = ["Circle", "Square", "Triangle", "Star", "Diamond", "Hexagon"];

const SESSION_TTL_SEC = 7 * 24 * 60 * 60;
const AUTH_ACCOUNTS_KV_KEY = "table:auth_accounts";
const memSessions = new Map<string, { account_id: string; expiresAt: number }>();

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return toHex(digest);
}

export async function hashPassword(password: string): Promise<string> {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const salt = toHex(bytes.buffer);
  const digest = await sha256Hex(`${salt}:${password}`);
  return `${salt}:${digest}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!storedHash || !storedHash.includes(":")) return false;
  const [salt, expected] = storedHash.split(":");
  if (!salt || !expected) return false;
  const actual = await sha256Hex(`${salt}:${password}`);
  return actual === expected;
}

function evaluatePasswordStrength(password: string): "Strong" | "Medium" | "Weak" {
  let score = 0;
  if (password.length >= 8) score++;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++;
  if (/\d/.test(password)) score++;
  if (/[^A-Za-z0-9]/.test(password) || password.length >= 12) score++;
  if (score >= 3) return "Strong";
  if (score >= 2) return "Medium";
  return "Weak";
}

function sanitizeAccount(acc: AuthAccountRow) {
  return {
    id: acc.id,
    name: acc.name,
    email: acc.email,
    role: acc.role,
    quick_color: acc.quick_color,
    quick_shape: acc.quick_shape,
    pin: acc.pin,
    permissions: acc.permissions || {},
    photo_url: acc.photo_url || "",
    phone: acc.phone || "",
    paynow_name: acc.paynow_name || "",
    paynow_number: acc.paynow_number || "",
    notification_email: acc.notification_email || "",
    emergency_email: acc.emergency_email || "",
    emergency_contact_name: acc.emergency_contact_name || "",
    emergency_contact_phone: acc.emergency_contact_phone || "",
    department: acc.department || "",
    password_strength: acc.password_strength || (acc.password_hash ? "Set" : "Not Set"),
    password_changed_at: Number(acc.password_changed_at || acc.created_at || 0),
    quick_tap_changed_at: Number(acc.quick_tap_changed_at || acc.created_at || 0),
    quick_access_enabled: acc.quick_access_enabled === true,
    active: acc.active !== false,
    created_at: acc.created_at,
    updated_at: acc.updated_at,
  };
}

async function loadAllAccounts(env: AppEnv["Bindings"]): Promise<AuthAccountRow[]> {
  return cachedKvValue<AuthAccountRow[]>(env, AUTH_ACCOUNTS_KV_KEY, 0, async () => {
    const rows =
      (await supabaseQuery<AuthAccountRow[]>(env, "auth_accounts", {
        order: "created_at.asc",
      })) || [];
    return rows;
  });
}

async function issueSession(env: AppEnv["Bindings"], accountId: string): Promise<string> {
  const token = crypto.randomUUID();
  const payload = { account_id: accountId, issued_at: Date.now() };
  memSessions.set(token, { account_id: accountId, expiresAt: Date.now() + SESSION_TTL_SEC * 1000 });
  if (env.CACHE_KV) {
    try {
      await env.CACHE_KV.put(`auth_session:${token}`, JSON.stringify(payload), {
        expirationTtl: SESSION_TTL_SEC,
      });
    } catch {
      // Non-fatal
    }
  }
  return token;
}

export async function resolveSessionAccount(
  env: AppEnv["Bindings"],
  authHeader: string | undefined
): Promise<AuthAccountRow | null> {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;

  let accountId: string | null = null;
  const memHit = memSessions.get(token);
  if (memHit && memHit.expiresAt > Date.now()) {
    accountId = memHit.account_id;
  } else if (env.CACHE_KV) {
    try {
      const kvHit = await env.CACHE_KV.get<{ account_id: string }>(`auth_session:${token}`, "json");
      if (kvHit?.account_id) {
        accountId = kvHit.account_id;
        memSessions.set(token, { account_id: accountId, expiresAt: Date.now() + 60_000 });
      }
    } catch {
      // Ignore
    }
  }

  if (!accountId) return null;
  const all = await loadAllAccounts(env);
  const found = all.find((a) => a.id === accountId && a.active !== false);
  return found || null;
}

async function readJsonBody(c: { req: { json: () => Promise<unknown> } }) {
  try {
    const parsed = await c.req.json();
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function canManageRole(actorRole: AuthRole | string, targetRole: AuthRole | string): boolean {
  if (actorRole === "Director" || actorRole === "Administrator") {
    return targetRole === "Manager" || targetRole === "Operator" || targetRole === "Worker";
  }
  if (actorRole === "Manager") {
    return targetRole === "Operator" || targetRole === "Worker";
  }
  return false;
}

function normalizeQuickTap(color: unknown, shape: unknown, pin: unknown) {
  const c = typeof color === "string" ? color.trim() : "";
  const s = typeof shape === "string" ? shape.trim() : "";
  const p = typeof pin === "string" ? pin.trim() : "";
  return {
    quick_color: VALID_COLORS.includes(c) ? c : "Blue",
    quick_shape: VALID_SHAPES.includes(s) ? s : "Circle",
    pin: /^\d{4}$/.test(p) ? p : "",
  };
}

export const authRoutes = new Hono<AppEnv>();

// POST /api/auth/login (Email + Password)
authRoutes.post("/login", async (c) => {
  const body = await readJsonBody(c);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !password) {
    return c.json({ error: "Email and password are required." }, 400);
  }

  let all = await loadAllAccounts(c.env);
  if (all.length === 0) {
    await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
    all =
      (await supabaseQuery<AuthAccountRow[]>(c.env, "auth_accounts", {
        order: "created_at.asc",
      })) || [];
  }
  const account = all.find((a) => a.email.trim().toLowerCase() === email);
  if (!account || account.active === false) {
    return c.json({ error: "Invalid email or password." }, 401);
  }

  const ok = await verifyPassword(password, account.password_hash);
  if (!ok) {
    return c.json({ error: "Invalid email or password." }, 401);
  }

  const token = await issueSession(c.env, account.id);
  return c.json({ token, user: sanitizeAccount(account) });
});

// POST /api/auth/quick-tap (Color + Shape + 4-Digit PIN)
authRoutes.post("/quick-tap", async (c) => {
  const body = await readJsonBody(c);
  const color = typeof body.color === "string" ? body.color.trim() : "";
  const shape = typeof body.shape === "string" ? body.shape.trim() : "";
  const pin = typeof body.pin === "string" ? body.pin.trim() : "";

  if (!color || !shape || !/^\d{4}$/.test(pin)) {
    return c.json({ error: "Select Color, Shape, and 4-digit PIN." }, 400);
  }

  let all = await loadAllAccounts(c.env);
  if (all.length === 0) {
    await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
    all =
      (await supabaseQuery<AuthAccountRow[]>(c.env, "auth_accounts", {
        order: "created_at.asc",
      })) || [];
  }
  const account = all.find(
    (a) =>
      a.active !== false &&
      a.quick_access_enabled === true &&
      a.quick_color === color &&
      a.quick_shape === shape &&
      String(a.pin).trim() === pin
  );
  if (!account) {
    return c.json({ error: "Invalid Quick Access combination or Quick Access is not active." }, 401);
  }

  const token = await issueSession(c.env, account.id);
  return c.json({ token, user: sanitizeAccount(account) });
});

// GET /api/auth/me
authRoutes.get("/me", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  return c.json({ user: sanitizeAccount(account) });
});

// POST /api/auth/logout
authRoutes.post("/logout", async (c) => {
  const authHeader = c.req.header("Authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token) {
      memSessions.delete(token);
      if (c.env.CACHE_KV) {
        try {
          await c.env.CACHE_KV.delete(`auth_session:${token}`);
        } catch {
          // Ignore
        }
      }
    }
  }
  return c.json({ success: true });
});

// POST /api/auth/account/verify-password (Unlock sensitive settings like Quick Tap)
authRoutes.post("/account/verify-password", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized" }, 401);
  if (!account.password_hash) return c.json({ verified: true });

  const body = await readJsonBody(c);
  const currentPassword = typeof body.current_password === "string" ? body.current_password : "";
  const ok = await verifyPassword(currentPassword, account.password_hash);
  if (!ok) {
    return c.json({ error: "Current password is incorrect." }, 400);
  }
  return c.json({ verified: true });
});

// POST /api/auth/account/password (Self change password)
authRoutes.post("/account/password", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized" }, 401);

  const body = await readJsonBody(c);
  const currentPassword = typeof body.current_password === "string" ? body.current_password : "";
  const newPassword = typeof body.new_password === "string" ? body.new_password : "";

  if (newPassword.length < 6) {
    return c.json({ error: "New password must be at least 6 characters." }, 400);
  }
  if (account.password_hash) {
    const ok = await verifyPassword(currentPassword, account.password_hash);
    if (!ok) {
      return c.json({ error: "Current password is incorrect." }, 400);
    }
  }

  const now = Date.now();
  const nextHash = await hashPassword(newPassword);
  const strength = evaluatePasswordStrength(newPassword);
  const updated = await supabaseQuery<AuthAccountRow>(c.env, "auth_accounts", {
    method: "PATCH",
    filters: { id: account.id },
    body: {
      password_hash: nextHash,
      password_strength: strength,
      password_changed_at: now,
      updated_at: now,
    },
    single: true,
  });
  await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
  return c.json({
    success: true,
    user: updated ? sanitizeAccount(updated) : sanitizeAccount(account),
  });
});

// POST /api/auth/account/quick-tap (Self update Quick Access: Active toggle + Color + Shape + 4-Digit PIN)
authRoutes.post("/account/quick-tap", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized" }, 401);

  const body = await readJsonBody(c);
  if (account.password_hash) {
    const currentPassword = typeof body.current_password === "string" ? body.current_password : "";
    if (!currentPassword) {
      return c.json({ error: "Current password is required to change Quick Access." }, 400);
    }
    const ok = await verifyPassword(currentPassword, account.password_hash);
    if (!ok) {
      return c.json({ error: "Current password is incorrect." }, 400);
    }
  }

  const enabled = body.quick_access_enabled !== false;
  const now = Date.now();

  if (!enabled) {
    const updated = await supabaseQuery<AuthAccountRow>(c.env, "auth_accounts", {
      method: "PATCH",
      filters: { id: account.id },
      body: {
        quick_access_enabled: false,
        pin: "",
        quick_tap_changed_at: now,
        updated_at: now,
      },
      single: true,
    });
    await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
    return c.json({ user: updated ? sanitizeAccount(updated) : sanitizeAccount(account) });
  }

  const qt = normalizeQuickTap(body.quick_color, body.quick_shape, body.pin);
  if (!qt.pin) {
    return c.json({ error: "PIN must be exactly 4 digits." }, 400);
  }

  let all = await loadAllAccounts(c.env);
  if (all.length === 0) {
    await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
    all =
      (await supabaseQuery<AuthAccountRow[]>(c.env, "auth_accounts", {
        order: "created_at.asc",
      })) || [];
  }
  const clash = all.find(
    (a) =>
      a.id !== account.id &&
      a.active !== false &&
      a.quick_access_enabled === true &&
      a.quick_color === qt.quick_color &&
      a.quick_shape === qt.quick_shape &&
      a.pin === qt.pin
  );
  if (clash) {
    return c.json({ error: "That Color + Shape + PIN combination is already in use." }, 409);
  }

  const updated = await supabaseQuery<AuthAccountRow>(c.env, "auth_accounts", {
    method: "PATCH",
    filters: { id: account.id },
    body: {
      quick_access_enabled: true,
      quick_color: qt.quick_color,
      quick_shape: qt.quick_shape,
      pin: qt.pin,
      quick_tap_changed_at: now,
      updated_at: now,
    },
    single: true,
  });
  await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
  return c.json({ user: updated ? sanitizeAccount(updated) : sanitizeAccount(account) });
});

// POST /api/auth/account/profile (Self update profile, PayNow, and contact emails)
authRoutes.post("/account/profile", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized" }, 401);

  const body = await readJsonBody(c);
  const patch: Record<string, unknown> = { updated_at: Date.now() };
  if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
  if (typeof body.phone === "string") patch.phone = body.phone.trim();
  if (typeof body.paynow_name === "string") patch.paynow_name = body.paynow_name.trim();
  if (typeof body.paynow_number === "string") patch.paynow_number = body.paynow_number.trim();
  if (typeof body.notification_email === "string") {
    patch.notification_email = body.notification_email.trim();
  }
  if (typeof body.emergency_email === "string") {
    patch.emergency_email = body.emergency_email.trim();
  }
  if (typeof body.emergency_contact_name === "string") {
    patch.emergency_contact_name = body.emergency_contact_name.trim();
  }
  if (typeof body.emergency_contact_phone === "string") {
    patch.emergency_contact_phone = body.emergency_contact_phone.trim();
  }
  if (typeof body.department === "string") patch.department = body.department.trim();

  const updated = await supabaseQuery<AuthAccountRow>(c.env, "auth_accounts", {
    method: "PATCH",
    filters: { id: account.id },
    body: patch,
    single: true,
  });
  await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
  return c.json({ user: updated ? sanitizeAccount(updated) : sanitizeAccount(account) });
});

// POST /api/auth/account/photo (Upload Corporate Photo to R2)
authRoutes.post("/account/photo", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized" }, 401);
  if (!c.env.R2_BUCKET) return c.json({ error: "Storage bucket not configured." }, 500);

  const body = await readJsonBody(c);
  const dataUrl = typeof body.photo_base64 === "string" ? body.photo_base64.trim() : "";
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) {
    return c.json({ error: "Invalid image data." }, 400);
  }
  const mime = match[1];
  const ext = mime.includes("png") ? "png" : mime.includes("webp") ? "webp" : "jpg";
  const binStr = atob(match[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);

  const filename = `${account.id}.${ext}`;
  await c.env.R2_BUCKET.put(`auth/photos/${filename}`, bytes, {
    httpMetadata: { contentType: mime },
  });

  const photoUrl = `/api/auth/photo/${filename}?v=${Date.now()}`;
  const updated = await supabaseQuery<AuthAccountRow>(c.env, "auth_accounts", {
    method: "PATCH",
    filters: { id: account.id },
    body: { photo_url: photoUrl, updated_at: Date.now() },
    single: true,
  });
  await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
  return c.json({ user: updated ? sanitizeAccount(updated) : sanitizeAccount(account) });
});

// GET /api/auth/photo/:filename
authRoutes.get("/photo/:filename", async (c) => {
  if (!c.env.R2_BUCKET) return c.notFound();
  const filename = c.req.param("filename").replace(/[^a-zA-Z0-9._-]/g, "");
  const obj = await c.env.R2_BUCKET.get(`auth/photos/${filename}`);
  if (!obj) return c.notFound();
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=31536000");
  return new Response(obj.body, { headers });
});

// GET /api/auth/accounts (Director sees all; Manager sees Operator/Worker + self)
authRoutes.get("/accounts", async (c) => {
  const actor = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!actor) return c.json({ error: "Unauthorized" }, 401);
  const role = actor.role as string;
  if (role !== "Director" && role !== "Administrator" && role !== "Manager") {
    return c.json({ error: "Forbidden" }, 403);
  }

  let all = await loadAllAccounts(c.env);
  if (all.length === 0) {
    await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
    all =
      (await supabaseQuery<AuthAccountRow[]>(c.env, "auth_accounts", {
        order: "created_at.asc",
      })) || [];
  }
  const visible =
    role === "Director" || role === "Administrator"
      ? all
      : all.filter((a) => a.id === actor.id || a.role === "Operator" || a.role === "Worker");

  return c.json({ accounts: visible.map(sanitizeAccount) });
});

// POST /api/auth/accounts
authRoutes.post("/accounts", async (c) => {
  const actor = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!actor) return c.json({ error: "Unauthorized" }, 401);

  const body = await readJsonBody(c);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const role = (typeof body.role === "string" ? body.role.trim() : "Operator") as AuthRole;
  const permissions =
    body.permissions && typeof body.permissions === "object" && !Array.isArray(body.permissions)
      ? (body.permissions as Record<string, PermissionLevel>)
      : {};
  const qt = normalizeQuickTap(body.quick_color, body.quick_shape, body.pin);
  const quickAccessEnabled = body.quick_access_enabled === true;

  if (!name) return c.json({ error: "Name is required." }, 400);
  if (!email) return c.json({ error: "Email is required." }, 400);
  if (!VALID_ROLES.includes(role)) return c.json({ error: "Invalid role." }, 400);
  if (!canManageRole(actor.role, role)) {
    return c.json({ error: `Your role (${actor.role}) cannot create a ${role}.` }, 403);
  }
  if (quickAccessEnabled && !qt.pin) return c.json({ error: "4-digit PIN is required." }, 400);

  let all = await loadAllAccounts(c.env);
  if (all.length === 0) {
    await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
    all =
      (await supabaseQuery<AuthAccountRow[]>(c.env, "auth_accounts", {
        order: "created_at.asc",
      })) || [];
  }
  if (email && all.some((a) => a.email.trim().toLowerCase() === email)) {
    return c.json({ error: "Email is already registered." }, 409);
  }
  if (
    quickAccessEnabled &&
    all.some(
      (a) =>
        a.active !== false &&
        a.quick_access_enabled === true &&
        a.quick_color === qt.quick_color &&
        a.quick_shape === qt.quick_shape &&
        a.pin === qt.pin
    )
  ) {
    return c.json({ error: "Color + Shape + PIN combination is already in use." }, 409);
  }

  const now = Date.now();
  const id = `acc-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const effectivePassword = password || "HSGGlobal12345@";
  const passwordHash = await hashPassword(effectivePassword);

  const created = await supabaseQuery<AuthAccountRow>(c.env, "auth_accounts", {
    method: "POST",
    body: {
      id,
      name,
      email,
      password_hash: passwordHash,
      role,
      quick_color: qt.quick_color,
      quick_shape: qt.quick_shape,
      pin: quickAccessEnabled ? qt.pin : "",
      quick_access_enabled: quickAccessEnabled,
      permissions,
      active: body.active !== false,
      created_at: now,
      updated_at: now,
    },
    single: true,
  });

  await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
  return c.json({ account: created ? sanitizeAccount(created) : null }, 201);
});

// PATCH /api/auth/accounts/:id
authRoutes.patch("/accounts/:id", async (c) => {
  const actor = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!actor) return c.json({ error: "Unauthorized" }, 401);

  const id = c.req.param("id");
  let all = await loadAllAccounts(c.env);
  if (all.length === 0) {
    await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
    all =
      (await supabaseQuery<AuthAccountRow[]>(c.env, "auth_accounts", {
        order: "created_at.asc",
      })) || [];
  }
  const existing = all.find((a) => a.id === id);
  if (!existing) return c.json({ error: "Account not found." }, 404);
  const isSelf = actor.id === existing.id;
  if (!isSelf && !canManageRole(actor.role, existing.role)) {
    return c.json({ error: `Your role (${actor.role}) cannot modify ${existing.role}.` }, 403);
  }

  const body = await readJsonBody(c);
  const nextRole = (typeof body.role === "string" ? body.role.trim() : existing.role) as AuthRole;
  if (
    !VALID_ROLES.includes(nextRole) ||
    (!isSelf && !canManageRole(actor.role, nextRole)) ||
    (isSelf && nextRole !== existing.role)
  ) {
    return c.json({ error: `Your role (${actor.role}) cannot assign role ${nextRole}.` }, 403);
  }

  const qt = normalizeQuickTap(
    body.quick_color ?? existing.quick_color,
    body.quick_shape ?? existing.quick_shape,
    body.pin ?? existing.pin
  );
  const quickAccessEnabled =
    typeof body.quick_access_enabled === "boolean"
      ? body.quick_access_enabled
      : existing.quick_access_enabled === true;
  if (quickAccessEnabled && !qt.pin) return c.json({ error: "4-digit PIN is required." }, 400);

  const nextEmail =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : existing.email;
  if (nextEmail && all.some((a) => a.id !== id && a.email.trim().toLowerCase() === nextEmail)) {
    return c.json({ error: "Email is already registered." }, 409);
  }
  if (
    quickAccessEnabled &&
    all.some(
      (a) =>
        a.id !== id &&
        a.active !== false &&
        a.quick_access_enabled === true &&
        a.quick_color === qt.quick_color &&
        a.quick_shape === qt.quick_shape &&
        a.pin === qt.pin
    )
  ) {
    return c.json({ error: "Color + Shape + PIN combination is already in use." }, 409);
  }

  const patch: Record<string, unknown> = {
    name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : existing.name,
    email: nextEmail,
    role: nextRole,
    quick_color: qt.quick_color,
    quick_shape: qt.quick_shape,
    pin: quickAccessEnabled ? qt.pin : "",
    quick_access_enabled: quickAccessEnabled,
    updated_at: Date.now(),
  };
  if (body.permissions && typeof body.permissions === "object" && !Array.isArray(body.permissions)) {
    patch.permissions = body.permissions;
  }
  if (typeof body.active === "boolean") {
    patch.active = body.active;
  }
  if (typeof body.password === "string" && body.password.trim()) {
    patch.password_hash = await hashPassword(body.password);
  }

  const updated = await supabaseQuery<AuthAccountRow>(c.env, "auth_accounts", {
    method: "PATCH",
    filters: { id },
    body: patch,
    single: true,
  });

  await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
  return c.json({ account: updated ? sanitizeAccount(updated) : null });
});

// DELETE /api/auth/accounts/:id
authRoutes.delete("/accounts/:id", async (c) => {
  const actor = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!actor) return c.json({ error: "Unauthorized" }, 401);

  const id = c.req.param("id");
  if (id === actor.id) return c.json({ error: "Cannot delete your own account." }, 400);

  let all = await loadAllAccounts(c.env);
  if (all.length === 0) {
    await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
    all =
      (await supabaseQuery<AuthAccountRow[]>(c.env, "auth_accounts", {
        order: "created_at.asc",
      })) || [];
  }
  const existing = all.find((a) => a.id === id);
  if (!existing) return c.json({ error: "Account not found." }, 404);
  if (!canManageRole(actor.role, existing.role)) {
    return c.json({ error: `Your role (${actor.role}) cannot delete ${existing.role}.` }, 403);
  }

  await supabaseQuery(c.env, "auth_accounts", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
  return c.json({ deleted: true, id });
});

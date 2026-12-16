import { Hono } from "hono";
import { cachedKvValue, invalidateKvKeys, supabaseQuery } from "../lib/supabase";
import type { AppEnv } from "./users";

export type AuthRole = "Administrator" | "Director" | "Manager" | "Operator" | "Staff" | "Worker" | "Spectator";
export type PermissionLevel = "none" | "view" | "edit";

export function normalizeRole(r?: string): "Administrator" | "Manager" | "Operator" | "Staff" | "Spectator" {
  const s = String(r || "").trim();
  if (s === "Director" || s === "Administrator") return "Administrator";
  if (s === "Manager") return "Manager";
  if (s === "Operator") return "Operator";
  if (s === "Spectator") return "Spectator";
  return "Staff";
}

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

const VALID_ROLES: AuthRole[] = ["Administrator", "Manager", "Operator", "Staff", "Worker", "Spectator"];
const PRIMARY_ADMIN_EMAIL = "hsgglobalpteltd@gmail.com";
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

interface DeleteApproval {
  id: string;
  name: string;
  at: number;
}

interface DeleteMeta {
  delete_requested_at?: number;
  delete_requested_by?: string;
  delete_approvals?: DeleteApproval[];
  delete_execute_at?: number;
}

interface ProfileMeta {
  full_name: string;
  race: string;
  gender: string;
  nric_fin: string;
  dob: string;
  nationality: string;
  marital_status: string;
  home_address: string;
}

const EMPTY_PROFILE_META: ProfileMeta = {
  full_name: "",
  race: "",
  gender: "",
  nric_fin: "",
  dob: "",
  nationality: "",
  marital_status: "",
  home_address: "",
};

function extractDeleteMeta(rawPerms: unknown): {
  cleanPermissions: Record<string, PermissionLevel>;
  deleteMeta: DeleteMeta | null;
  workerType: "fulltime" | "parttime";
  profileMeta: ProfileMeta;
} {
  if (!rawPerms || typeof rawPerms !== "object" || Array.isArray(rawPerms)) {
    return {
      cleanPermissions: {},
      deleteMeta: null,
      workerType: "fulltime",
      profileMeta: { ...EMPTY_PROFILE_META },
    };
  }
  const obj = { ...(rawPerms as Record<string, unknown>) };
  const rawMeta = obj["__delete_meta"];
  const rawWorkerType = obj["__worker_type"];
  const rawProfile = obj["__profile_meta"];
  delete obj["__delete_meta"];
  delete obj["__worker_type"];
  delete obj["__profile_meta"];
  const cleanPermissions: Record<string, PermissionLevel> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === "none" || v === "view" || v === "edit") {
      cleanPermissions[k] = v;
    }
  }
  const deleteMeta =
    rawMeta && typeof rawMeta === "object" && !Array.isArray(rawMeta)
      ? (rawMeta as DeleteMeta)
      : null;
  const workerType = rawWorkerType === "parttime" ? "parttime" : "fulltime";
  const p =
    rawProfile && typeof rawProfile === "object" && !Array.isArray(rawProfile)
      ? (rawProfile as Record<string, unknown>)
      : {};
  const profileMeta: ProfileMeta = {
    full_name: typeof p.full_name === "string" ? p.full_name : "",
    race: typeof p.race === "string" ? p.race : "",
    gender: typeof p.gender === "string" ? p.gender : "",
    nric_fin: typeof p.nric_fin === "string" ? p.nric_fin : "",
    dob: typeof p.dob === "string" ? p.dob : "",
    nationality: typeof p.nationality === "string" ? p.nationality : "",
    marital_status: typeof p.marital_status === "string" ? p.marital_status : "",
    home_address: typeof p.home_address === "string" ? p.home_address : "",
  };
  return { cleanPermissions, deleteMeta, workerType, profileMeta };
}

function buildStoredPermissions(
  cleanPerms: Record<string, unknown>,
  deleteMeta: DeleteMeta | null,
  workerType?: "fulltime" | "parttime",
  profileMeta?: ProfileMeta
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...cleanPerms };
  if (deleteMeta) next["__delete_meta"] = deleteMeta;
  if (workerType) next["__worker_type"] = workerType;
  if (profileMeta && Object.values(profileMeta).some((v) => v !== "")) {
    next["__profile_meta"] = profileMeta;
  }
  return next;
}

function sanitizeAccount(acc: AuthAccountRow) {
  const normRole = normalizeRole(acc.role);
  const { cleanPermissions, deleteMeta, workerType, profileMeta } = extractDeleteMeta(acc.permissions);
  return {
    id: acc.id,
    name: acc.name,
    email: acc.email && acc.email.endsWith("@worker.local") ? "" : acc.email,
    role: normRole,
    worker_type: normRole === "Staff" ? workerType : undefined,
    quick_color: acc.quick_color,
    quick_shape: acc.quick_shape,
    pin: acc.pin,
    permissions: cleanPermissions,
    delete_requested_at: deleteMeta?.delete_requested_at || null,
    delete_requested_by: deleteMeta?.delete_requested_by || "",
    delete_approvals: Array.isArray(deleteMeta?.delete_approvals) ? deleteMeta!.delete_approvals : [],
    delete_execute_at: deleteMeta?.delete_execute_at || null,
    photo_url: acc.photo_url || "",
    phone: acc.phone || "",
    paynow_name: acc.paynow_name || "",
    paynow_number: acc.paynow_number || "",
    notification_email: acc.notification_email || "",
    emergency_email: acc.emergency_email || "",
    emergency_contact_name: acc.emergency_contact_name || "",
    emergency_contact_phone: acc.emergency_contact_phone || "",
    department: acc.department || "",
    full_name: profileMeta.full_name,
    race: profileMeta.race,
    gender: profileMeta.gender,
    nric_fin: profileMeta.nric_fin,
    dob: profileMeta.dob,
    nationality: profileMeta.nationality,
    marital_status: profileMeta.marital_status,
    home_address: profileMeta.home_address,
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

async function loadAndPurgeAccounts(env: AppEnv["Bindings"]): Promise<AuthAccountRow[]> {
  let all = await loadAllAccounts(env);
  if (all.length === 0) {
    await invalidateKvKeys(env, [AUTH_ACCOUNTS_KV_KEY]);
    all =
      (await supabaseQuery<AuthAccountRow[]>(env, "auth_accounts", {
        order: "created_at.asc",
      })) || [];
  }
  const now = Date.now();
  const expiredIds: string[] = [];
  for (const acc of all) {
    const { deleteMeta } = extractDeleteMeta(acc.permissions);
    if (
      deleteMeta?.delete_execute_at &&
      now >= deleteMeta.delete_execute_at &&
      acc.email.trim().toLowerCase() !== PRIMARY_ADMIN_EMAIL
    ) {
      expiredIds.push(acc.id);
    }
  }
  if (expiredIds.length > 0) {
    await Promise.all(
      expiredIds.map((eid) =>
        supabaseQuery(env, "auth_accounts", { method: "DELETE", filters: { id: eid } }).catch(() => null)
      )
    );
    all = all.filter((a) => !expiredIds.includes(a.id));
    await invalidateKvKeys(env, [AUTH_ACCOUNTS_KV_KEY]);
  }
  return all;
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
  const actor = normalizeRole(actorRole);
  const target = normalizeRole(targetRole);
  if (actor === "Administrator") {
    return (
      target === "Administrator" ||
      target === "Manager" ||
      target === "Operator" ||
      target === "Staff" ||
      target === "Spectator"
    );
  }
  if (actor === "Manager") {
    return target === "Operator" || target === "Staff" || target === "Spectator";
  }
  if (actor === "Operator") {
    return target === "Staff";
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

  let all = await loadAndPurgeAccounts(c.env);
  const account = all.find((a) => a.email.trim().toLowerCase() === email);
  if (!account || account.active === false) {
    return c.json({ error: "Invalid email or password." }, 401);
  }

  const ok = await verifyPassword(password, account.password_hash);
  if (!ok) {
    return c.json({ error: "Invalid email or password." }, 401);
  }
  if (normalizeRole(account.role) === "Staff" && account.permissions?.["panel:access"] !== "edit") {
    return c.json({ error: "You have no access here." }, 403);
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

  let all = await loadAndPurgeAccounts(c.env);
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
  const clientApp = c.req.header("X-Client-App") || (typeof body.client === "string" ? body.client : "");
  if (
    clientApp === "orbit-panel" &&
    normalizeRole(account.role) === "Staff" &&
    account.permissions?.["panel:access"] !== "edit"
  ) {
    return c.json({ error: "You have no access here." }, 403);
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

  let all = await loadAndPurgeAccounts(c.env);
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

  const profileKeys = [
    "full_name",
    "race",
    "gender",
    "nric_fin",
    "dob",
    "nationality",
    "marital_status",
    "home_address",
  ] as const;
  if (profileKeys.some((k) => typeof body[k] === "string")) {
    const { cleanPermissions, deleteMeta, workerType, profileMeta } = extractDeleteMeta(account.permissions);
    const nextProfile: ProfileMeta = { ...profileMeta };
    for (const k of profileKeys) {
      if (typeof body[k] === "string") {
        nextProfile[k] = (body[k] as string).trim();
      }
    }
    patch.permissions = buildStoredPermissions(
      cleanPermissions,
      deleteMeta,
      normalizeRole(account.role) === "Staff" ? workerType : undefined,
      nextProfile
    );
  }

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

// GET /api/auth/accounts
authRoutes.get("/accounts", async (c) => {
  const actor = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!actor) return c.json({ error: "Unauthorized" }, 401);
  const role = normalizeRole(actor.role);
  if (role !== "Administrator" && role !== "Manager" && role !== "Operator") {
    return c.json({ error: "Forbidden" }, 403);
  }

  let all = await loadAndPurgeAccounts(c.env);
  const visible =
    role === "Administrator"
      ? all
      : role === "Manager"
        ? all.filter((a) => {
            const tr = normalizeRole(a.role);
            return a.id === actor.id || tr === "Operator" || tr === "Staff" || tr === "Spectator";
          })
        : all.filter((a) => normalizeRole(a.role) === "Staff");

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
  const rawRole = typeof body.role === "string" ? body.role.trim() : "Operator";
  const role = normalizeRole(rawRole);
  const permissions =
    body.permissions && typeof body.permissions === "object" && !Array.isArray(body.permissions)
      ? (body.permissions as Record<string, PermissionLevel>)
      : {};
  const qt = normalizeQuickTap(body.quick_color, body.quick_shape, body.pin);
  // Only Staff has Quick Access directly configured & auto-activated by Admin/Manager/Operator
  const quickAccessEnabled = role === "Staff";
  const isStaffNoEmailRequired = role === "Staff";

  if (!name) return c.json({ error: "Name is required." }, 400);
  if (!email && !isStaffNoEmailRequired) return c.json({ error: "Email is required." }, 400);
  if (!VALID_ROLES.includes(role)) return c.json({ error: "Invalid role." }, 400);
  if (!canManageRole(actor.role, role)) {
    return c.json({ error: `Your role (${normalizeRole(actor.role)}) cannot create a ${role}.` }, 403);
  }
  if (quickAccessEnabled && !qt.pin) return c.json({ error: "4-digit PIN is required for Staff." }, 400);

  let all = await loadAndPurgeAccounts(c.env);
  if (role === "Administrator") {
    const adminCount = all.filter((a) => normalizeRole(a.role) === "Administrator").length;
    if (adminCount >= 3) {
      return c.json({ error: "Maximum 3 Administrator accounts allowed for backup full access." }, 400);
    }
  }
  const now = Date.now();
  const id = `acc-${now}-${Math.random().toString(36).slice(2, 7)}`;
  const effectiveEmail = email || `${id}@worker.local`;
  if (effectiveEmail && all.some((a) => a.email.trim().toLowerCase() === effectiveEmail)) {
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

  const effectivePassword = password || "HSGGlobal12345@";
  const passwordHash = await hashPassword(effectivePassword);

  const rawPerms: Record<string, unknown> = { ...permissions };
  if (role === "Staff") {
    rawPerms["__worker_type"] = body.worker_type === "parttime" ? "parttime" : "fulltime";
  }

  const created = await supabaseQuery<AuthAccountRow>(c.env, "auth_accounts", {
    method: "POST",
    body: {
      id,
      name,
      email: effectiveEmail,
      password_hash: passwordHash,
      role,
      quick_color: qt.quick_color,
      quick_shape: qt.quick_shape,
      pin: quickAccessEnabled ? qt.pin : "",
      quick_access_enabled: quickAccessEnabled,
      permissions: rawPerms,
      department: typeof body.department === "string" ? body.department.trim() : "",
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
  let all = await loadAndPurgeAccounts(c.env);
  const existing = all.find((a) => a.id === id);
  if (!existing) return c.json({ error: "Account not found." }, 404);
  const isSelf = actor.id === existing.id;
  const actorNorm = normalizeRole(actor.role);
  const existingNorm = normalizeRole(existing.role);
  if (!isSelf && !canManageRole(actorNorm, existingNorm)) {
    return c.json({ error: `Your role (${actorNorm}) cannot modify ${existingNorm}.` }, 403);
  }

  const body = await readJsonBody(c);
  const nextRole =
    typeof body.role === "string" && body.role.trim()
      ? normalizeRole(body.role.trim())
      : existingNorm;
  if (!VALID_ROLES.includes(nextRole)) {
    return c.json({ error: `Invalid role: ${nextRole}` }, 400);
  }
  if (existing.email.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL && nextRole !== "Administrator") {
    return c.json({ error: "Primary Administrator account cannot be demoted." }, 403);
  }
  if (
    (!isSelf && !canManageRole(actorNorm, nextRole)) ||
    (isSelf && actorNorm !== "Administrator" && nextRole !== existingNorm)
  ) {
    return c.json({ error: `Your role (${actorNorm}) cannot assign role ${nextRole}.` }, 403);
  }
  if (nextRole === "Administrator" && existingNorm !== "Administrator") {
    const adminCount = all.filter((a) => normalizeRole(a.role) === "Administrator").length;
    if (adminCount >= 3) {
      return c.json({ error: "Maximum 3 Administrator accounts allowed for backup full access." }, 400);
    }
  }

  const isWorkerTarget = nextRole === "Staff";
  const qt = isWorkerTarget
    ? normalizeQuickTap(
        body.quick_color ?? existing.quick_color,
        body.quick_shape ?? existing.quick_shape,
        body.pin ?? existing.pin
      )
    : {
        quick_color: existing.quick_color || "Blue",
        quick_shape: existing.quick_shape || "Circle",
        pin: existing.pin || "",
      };
  const quickAccessEnabled = isWorkerTarget ? true : existing.quick_access_enabled === true;
  if (isWorkerTarget && !qt.pin) return c.json({ error: "4-digit PIN is required for Staff." }, 400);

  const {
    cleanPermissions: existingCleanPerms,
    deleteMeta: existingDeleteMeta,
    workerType: existingWorkerType,
    profileMeta: existingProfileMeta,
  } = extractDeleteMeta(existing.permissions);
  const rawIncomingEmail =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : existing.email;
  const nextEmail =
    isWorkerTarget && !rawIncomingEmail
      ? existing.email && existing.email.endsWith("@worker.local")
        ? existing.email
        : `${existing.id}@worker.local`
      : rawIncomingEmail;
  if (nextEmail && all.some((a) => a.id !== id && a.email.trim().toLowerCase() === nextEmail)) {
    return c.json({ error: "Email is already registered." }, 409);
  }
  if (
    quickAccessEnabled &&
    qt.pin &&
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
  if (
    (body.permissions && typeof body.permissions === "object" && !Array.isArray(body.permissions)) ||
    typeof body.worker_type === "string"
  ) {
    const basePerms =
      body.permissions && typeof body.permissions === "object" && !Array.isArray(body.permissions)
        ? (body.permissions as Record<string, unknown>)
        : { ...existingCleanPerms };
    const nextWorkerType = isWorkerTarget
      ? body.worker_type === "parttime"
        ? "parttime"
        : body.worker_type === "fulltime"
          ? "fulltime"
          : existingWorkerType
      : undefined;
    patch.permissions = buildStoredPermissions(
      basePerms,
      existingDeleteMeta,
      nextWorkerType,
      existingProfileMeta
    );
  }
  if (typeof body.department === "string") {
    patch.department = body.department.trim();
  }
  if (typeof body.active === "boolean") {
    patch.active = body.active;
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

  let all = await loadAndPurgeAccounts(c.env);
  const existing = all.find((a) => a.id === id);
  if (!existing) return c.json({ error: "Account not found." }, 404);
  if (existing.email.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL) {
    return c.json({ error: "Primary Administrator account cannot be deleted." }, 403);
  }
  if (!canManageRole(actor.role, existing.role)) {
    return c.json({ error: `Your role (${normalizeRole(actor.role)}) cannot delete ${normalizeRole(existing.role)}.` }, 403);
  }

  await supabaseQuery(c.env, "auth_accounts", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
  return c.json({ deleted: true, id });
});

// POST /api/auth/accounts/:id/send-reset (Send password reset email via Resend)
authRoutes.post("/accounts/:id/send-reset", async (c) => {
  const actor = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!actor) return c.json({ error: "Unauthorized" }, 401);

  const id = c.req.param("id");
  const all = await loadAndPurgeAccounts(c.env);
  const target = all.find((a) => a.id === id);
  if (!target) return c.json({ error: "Account not found." }, 404);

  const isSelf = actor.id === target.id;
  if (!isSelf && !canManageRole(actor.role, target.role)) {
    return c.json({ error: `Your role (${normalizeRole(actor.role)}) cannot send reset email for ${normalizeRole(target.role)}.` }, 403);
  }
  const email = String(target.email || "").trim().toLowerCase();
  if (!email || email.endsWith("@worker.local")) {
    return c.json({ error: "User does not have a valid panel email address." }, 400);
  }
  const resendKey = String(c.env.RESEND_API_KEY || "").trim();
  if (!resendKey) {
    return c.json({ error: "Email service (RESEND_API_KEY) is not configured." }, 500);
  }

  const token = `${crypto.randomUUID().replace(/-/g, "")}`;
  if (c.env.CACHE_KV) {
    await c.env.CACHE_KV.put(
      `pwd_reset:${token}`,
      JSON.stringify({ account_id: target.id, email }),
      { expirationTtl: 1800 }
    );
  }

  const resetUrl = `https://orbit.hsgglobal.sg/login?reset_token=${token}`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "Orbit System <no-reply@hsgglobal.sg>",
      to: [email],
      subject: "Reset Your Orbit Panel Password",
      html: `<p>Hello ${target.name},</p><p>An administrator requested a password reset for your Orbit account.</p><p><a href="${resetUrl}">Click here to set a new password</a> (valid for 30 minutes).</p><p>If you did not request this, you can ignore this email.</p>`,
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return c.json({ error: `Failed to send reset email: ${errText || res.status}` }, 502);
  }

  return c.json({ ok: true, sent_to: email });
});

// POST /api/auth/reset-password (Complete email password reset with token)
authRoutes.post("/reset-password", async (c) => {
  const body = await readJsonBody(c);
  const token = typeof body.token === "string" ? body.token.trim() : "";
  const newPassword = typeof body.new_password === "string" ? body.new_password : "";

  if (!token) return c.json({ error: "Reset token is required." }, 400);
  if (newPassword.length < 6) {
    return c.json({ error: "New password must be at least 6 characters." }, 400);
  }
  if (!c.env.CACHE_KV) return c.json({ error: "KV storage unavailable." }, 500);

  const raw = await c.env.CACHE_KV.get(`pwd_reset:${token}`);
  if (!raw) {
    return c.json({ error: "Reset link is invalid or has expired." }, 400);
  }
  const parsed = JSON.parse(raw) as { account_id: string; email: string };
  const now = Date.now();
  const nextHash = await hashPassword(newPassword);
  const strength = evaluatePasswordStrength(newPassword);

  await supabaseQuery<AuthAccountRow>(c.env, "auth_accounts", {
    method: "PATCH",
    filters: { id: parsed.account_id },
    body: {
      password_hash: nextHash,
      password_strength: strength,
      password_changed_at: now,
      updated_at: now,
    },
    single: true,
  });

  await c.env.CACHE_KV.delete(`pwd_reset:${token}`).catch(() => {});
  await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
  return c.json({ ok: true });
});

// POST /api/auth/accounts/:id/request-delete (Soft delete: Admin immediate 30d; Manager requires 2 Manager approvals)
authRoutes.post("/accounts/:id/request-delete", async (c) => {
  const actor = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!actor) return c.json({ error: "Unauthorized" }, 401);

  const actorNorm = normalizeRole(actor.role);
  if (actorNorm !== "Administrator" && actorNorm !== "Manager") {
    return c.json({ error: "Only Administrator or Manager can request account deletion." }, 403);
  }

  const id = c.req.param("id");
  if (id === actor.id) return c.json({ error: "Cannot delete your own account." }, 400);

  const all = await loadAndPurgeAccounts(c.env);
  const existing = all.find((a) => a.id === id);
  if (!existing) return c.json({ error: "Account not found." }, 404);
  if (existing.email.trim().toLowerCase() === PRIMARY_ADMIN_EMAIL) {
    return c.json({ error: "Primary Administrator account cannot be deleted." }, 403);
  }
  if (!canManageRole(actorNorm, existing.role)) {
    return c.json({ error: `Your role (${actorNorm}) cannot delete ${normalizeRole(existing.role)}.` }, 403);
  }

  const now = Date.now();
  const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
  const { cleanPermissions, deleteMeta, workerType, profileMeta } = extractDeleteMeta(existing.permissions);

  let nextMeta: DeleteMeta;
  let nextActive = existing.active !== false;

  if (actorNorm === "Administrator") {
    nextActive = false;
    nextMeta = {
      delete_requested_at: deleteMeta?.delete_requested_at || now,
      delete_requested_by: actor.name,
      delete_approvals: [{ id: actor.id, name: actor.name, at: now }],
      delete_execute_at: now + THIRTY_DAYS_MS,
    };
  } else {
    const prevApprovals = Array.isArray(deleteMeta?.delete_approvals) ? deleteMeta!.delete_approvals : [];
    if (prevApprovals.some((a) => a.id === actor.id)) {
      return c.json({ error: "You have already approved deletion. A second Manager must approve." }, 400);
    }
    const nextApprovals = [...prevApprovals, { id: actor.id, name: actor.name, at: now }];
    const approvedByTwo = nextApprovals.length >= 2;
    if (approvedByTwo) nextActive = false;
    nextMeta = {
      delete_requested_at: deleteMeta?.delete_requested_at || now,
      delete_requested_by: deleteMeta?.delete_requested_by || actor.name,
      delete_approvals: nextApprovals,
      ...(approvedByTwo ? { delete_execute_at: now + THIRTY_DAYS_MS } : {}),
    };
  }

  const nextPerms = buildStoredPermissions(
    cleanPermissions,
    nextMeta,
    normalizeRole(existing.role) === "Staff" ? workerType : undefined,
    profileMeta
  );

  const updated = await supabaseQuery<AuthAccountRow>(c.env, "auth_accounts", {
    method: "PATCH",
    filters: { id },
    body: {
      active: nextActive,
      permissions: nextPerms,
      updated_at: now,
    },
    single: true,
  });

  await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
  return c.json({ account: updated ? sanitizeAccount(updated) : null });
});

// POST /api/auth/accounts/:id/cancel-delete (Restore account from pending deletion)
authRoutes.post("/accounts/:id/cancel-delete", async (c) => {
  const actor = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!actor) return c.json({ error: "Unauthorized" }, 401);

  const actorNorm = normalizeRole(actor.role);
  if (actorNorm !== "Administrator" && actorNorm !== "Manager") {
    return c.json({ error: "Only Administrator or Manager can restore an account." }, 403);
  }

  const id = c.req.param("id");
  const all = await loadAndPurgeAccounts(c.env);
  const existing = all.find((a) => a.id === id);
  if (!existing) return c.json({ error: "Account not found." }, 404);
  if (!canManageRole(actorNorm, existing.role)) {
    return c.json({ error: `Your role (${actorNorm}) cannot restore ${normalizeRole(existing.role)}.` }, 403);
  }

  const { cleanPermissions, workerType, profileMeta } = extractDeleteMeta(existing.permissions);
  const nextPerms = buildStoredPermissions(
    cleanPermissions,
    null,
    normalizeRole(existing.role) === "Staff" ? workerType : undefined,
    profileMeta
  );
  const updated = await supabaseQuery<AuthAccountRow>(c.env, "auth_accounts", {
    method: "PATCH",
    filters: { id },
    body: {
      active: true,
      permissions: nextPerms,
      updated_at: Date.now(),
    },
    single: true,
  });

  await invalidateKvKeys(c.env, [AUTH_ACCOUNTS_KV_KEY]);
  return c.json({ account: updated ? sanitizeAccount(updated) : null });
});

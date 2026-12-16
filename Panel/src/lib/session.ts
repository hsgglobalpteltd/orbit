export type AuthRole = "Administrator" | "Director" | "Manager" | "Operator" | "Staff" | "Worker" | "Spectator";
export type PermissionLevel = "none" | "view" | "edit";

export interface SessionUser {
  id?: number | string;
  email: string;
  name: string;
  role: AuthRole | string;
  quick_color?: string;
  quick_shape?: string;
  pin?: string;
  permissions?: Record<string, PermissionLevel>;
  photo_url?: string;
  phone?: string;
  paynow_name?: string;
  paynow_number?: string;
  notification_email?: string;
  emergency_email?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  department?: string;
  full_name?: string;
  race?: string;
  gender?: string;
  nric_fin?: string;
  dob?: string;
  nationality?: string;
  marital_status?: string;
  home_address?: string;
  password_strength?: string;
  password_changed_at?: number;
  quick_tap_changed_at?: number;
  quick_access_enabled?: boolean;
  active?: boolean | number;
  employee_id?: number | string | null;
  pages_access?: string | string[];
  modules_access?: string | Record<string, { view?: boolean; edit?: boolean; delete?: boolean }>;
}

export const DEPARTMENT_OPTIONS = [
  "Management",
  "Operations",
  "Warehouse & Logistics",
  "Marketing",
  "Sales & Trade",
  "Finance & Admin",
  "E-Commerce",
  "Retail",
];

export const PERMISSION_PAGES: Array<{ key: string; label: string; group: string }> = [
  { key: "/orders/manage", label: "Manage Fulfillment", group: "Orders" },
  { key: "/orders/b2b", label: "B2B Orders", group: "Orders" },
  { key: "/orders/non-sales", label: "Non-Sales Orders", group: "Orders" },
  { key: "/orders/b2c", label: "B2C Orders", group: "Orders" },
  { key: "/orders/tiktok", label: "Tiktok Orders", group: "Orders" },
  { key: "/orders/consignment", label: "Consignment Orders", group: "Orders" },
  { key: "/operations/picker", label: "Operations — Picker", group: "Operations" },
  { key: "/operations/driver", label: "Operations — Driver", group: "Operations" },
  { key: "/operations/merchandiser", label: "Operations — Merchandiser", group: "Operations" },
  { key: "/operations/promoter", label: "Operations — Promoter", group: "Operations" },
  { key: "/trade/registry/buyers", label: "Company Registry", group: "Trade" },
  { key: "/trade/catalog-products", label: "Catalog Products", group: "Goods" },
  { key: "/goods/tiktok-products", label: "Tiktok Products", group: "Goods" },
  { key: "/warehouse/inventory", label: "Inventory", group: "Warehouse" },
  { key: "/warehouse/manage-stock", label: "Manage Stock", group: "Warehouse" },
  { key: "/warehouse/stock-card", label: "Stock Card", group: "Warehouse" },
  { key: "/warehouse/dispose-record", label: "Dispose Record", group: "Warehouse" },
  { key: "/trade/supplier-listing", label: "Supplier Listing", group: "Trade" },
  { key: "/trade/listing", label: "Buyer Listing", group: "Trade" },
  { key: "/documents", label: "Documents", group: "Documents" },
  { key: "/documents/letterhead", label: "Letterhead", group: "Documents" },
];

export function getPagePermission(user: SessionUser | null, path: string): PermissionLevel {
  if (!user) return "none";
  if (path === "/" || path === "/account") return "edit";
  const normalized = path.startsWith("/trade/registry")
    ? "/trade/registry/buyers"
    : path === "/documents/letterhead"
      ? "/documents/letterhead"
      : path.startsWith("/documents")
        ? "/documents"
        : path;
  if (path === "/settings") {
    return user.role === "Administrator" ||
      user.role === "Director" ||
      user.role === "Manager"
      ? "edit"
      : "none";
  }
  if (path === "/settings/users") {
    return user.role === "Administrator" ||
      user.role === "Director" ||
      user.role === "Manager" ||
      user.role === "Operator"
      ? "edit"
      : "none";
  }
  if (user.role === "Administrator" || user.role === "Director" || user.role === "Manager") {
    return user.permissions?.[normalized] === "none" ? "none" : "edit";
  }
  const level = user.permissions?.[normalized];
  if (user.role === "Spectator") {
    return level === "view" || level === "edit" ? "view" : "none";
  }
  if (level === "view" || level === "edit") return level;
  return "none";
}

const SESSION_ID_KEY = "ib_p12_session_id";
const AUTH_TOKEN_KEY = "ib_p12_auth_token";
const AUTH_USER_KEY = "ib_p12_auth_user";

export function getOrCreateSessionId(): string {
  let sessionId = localStorage.getItem(SESSION_ID_KEY);
  if (!sessionId) {
    sessionId =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(SESSION_ID_KEY, sessionId);
  }
  return sessionId;
}

export function getAuthToken(): string | null {
  return localStorage.getItem(AUTH_TOKEN_KEY);
}

export function getStoredUser(): SessionUser | null {
  const raw = localStorage.getItem(AUTH_USER_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SessionUser;
  } catch {
    return null;
  }
}

export function saveAuthSession(token: string, user: SessionUser): void {
  localStorage.setItem(AUTH_TOKEN_KEY, token);
  localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
}

export function updateStoredUser(user: SessionUser): void {
  localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
}

export function clearAuthSession(): void {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_USER_KEY);
}

export function isAuthenticated(): boolean {
  return Boolean(getAuthToken() && getStoredUser());
}

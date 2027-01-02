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
  { key: "/orders/trade", label: "Trade Orders", group: "Orders" },
  { key: "/orders/consignment", label: "Consignment Orders", group: "Orders" },
  { key: "/orders/retail", label: "Retail Orders", group: "Orders" },
  { key: "/orders/tiktok", label: "Tiktok Orders", group: "Orders" },
  { key: "/orders/non-sales", label: "Non-Sales Orders", group: "Orders" },
  { key: "/operations/picker", label: "Operations — Picker", group: "Operations" },
  { key: "/operations/driver", label: "Operations — Driver", group: "Operations" },
  { key: "/operations/merchandiser", label: "Operations — Merchandiser", group: "Operations" },
  { key: "/operations/promoter", label: "Operations — Promoter", group: "Operations" },
  { key: "/trade/registry/buyers", label: "Company Registry", group: "Trade" },
  { key: "/trade/catalog-products", label: "Catalog Products", group: "Goods" },
  { key: "/goods/retail-products", label: "Retail Products", group: "Goods" },
  { key: "/goods/tiktok-products", label: "Tiktok Products", group: "Goods" },
  { key: "/warehouse/inventory", label: "Inventory", group: "Warehouse" },
  { key: "/warehouse/manage-stock", label: "Manage Stock", group: "Warehouse" },
  { key: "/warehouse/stock-take", label: "Stock Take", group: "Warehouse" },
  { key: "/warehouse/fifo", label: "FIFO", group: "Warehouse" },
  { key: "/warehouse/stock-card", label: "Stock Card", group: "Warehouse" },
  { key: "/warehouse/dispose-record", label: "Dispose Record", group: "Warehouse" },
  { key: "/trade/supplier-listing", label: "Supplier Listing", group: "Trade" },
  { key: "/trade/listing", label: "Buyer Listing", group: "Trade" },
  { key: "/documents/tax-invoice", label: "Tax Invoice", group: "Documents" },
  { key: "/documents/credit-note", label: "Credit Note", group: "Documents" },
  { key: "/documents/debit-note", label: "Debit Note", group: "Documents" },
  { key: "/document/file-directory", label: "Files Directory", group: "Documents" },
  { key: "/document/generate-letter", label: "Generate Letter", group: "Documents" },
];

export function getPagePermission(user: SessionUser | null, path: string): PermissionLevel {
  if (!user) return "none";
  if (path === "/" || path === "/account" || path === "/setting/account") return "edit";
  const normalized = path.startsWith("/trade/registry")
    ? "/trade/registry/buyers"
    : path === "/document/generate-letter" || path === "/documents/letterhead"
      ? "/document/generate-letter"
      : path === "/documents/tax-invoice" || path === "/documents/tax-invoices"
        ? "/documents/tax-invoice"
        : path === "/documents/credit-note" || path === "/documents/credit-notes"
          ? "/documents/credit-note"
          : path === "/documents/debit-note"
            ? "/documents/debit-note"
            : path === "/document/file-directory" || path.startsWith("/documents")
              ? "/document/file-directory"
              : path;
  if (path === "/settings" || path === "/setting/system") {
    return user.role === "Administrator" ||
      user.role === "Director" ||
      user.role === "Manager"
      ? "edit"
      : "none";
  }
  if (path === "/settings/users" || path === "/setting/users") {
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

const SESSION_ID_KEY = "orbit_session_id";
const AUTH_TOKEN_KEY = "orbit_auth_token";
const AUTH_USER_KEY = "orbit_auth_user";

// One-time migration from legacy ib_p12_* keys
if (typeof window !== "undefined") {
  const legacySession = localStorage.getItem("ib_p12_session_id");
  if (legacySession && !localStorage.getItem(SESSION_ID_KEY)) {
    localStorage.setItem(SESSION_ID_KEY, legacySession);
  }
  localStorage.removeItem("ib_p12_session_id");

  const legacyToken = localStorage.getItem("ib_p12_auth_token");
  if (legacyToken && !localStorage.getItem(AUTH_TOKEN_KEY)) {
    localStorage.setItem(AUTH_TOKEN_KEY, legacyToken);
  }
  localStorage.removeItem("ib_p12_auth_token");

  const legacyUser = localStorage.getItem("ib_p12_auth_user");
  if (legacyUser && !localStorage.getItem(AUTH_USER_KEY)) {
    localStorage.setItem(AUTH_USER_KEY, legacyUser);
  }
  localStorage.removeItem("ib_p12_auth_user");
}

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

import { clearOfflineDb } from "../../../shared/lib/offlineSync";

export function clearAuthSession(): void {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_USER_KEY);
  void clearOfflineDb("orbit_panel_db");
}

export function isAuthenticated(): boolean {
  return Boolean(getAuthToken() && getStoredUser());
}

import { getAuthToken, getOrCreateSessionId, type SessionUser } from "./session";

const API_BASE =
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.DEV ? "" : "https://orbit.hsgglobalpteltd.workers.dev");

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code?: string,
    data?: Record<string, unknown>
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit & { tokenOverride?: string } = {}
): Promise<T> {
  const { tokenOverride, headers: customHeaders, ...rest } = options;
  const token = tokenOverride ?? getAuthToken();
  const sessionId = getOrCreateSessionId();

  const isFormData = typeof FormData !== "undefined" && rest.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { "Content-Type": "application/json" }),
    "X-Session-ID": sessionId,
    ...(customHeaders as Record<string, string> | undefined),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const method = String(rest.method || "GET").toUpperCase();
  if (
    typeof navigator !== "undefined" &&
    !navigator.onLine &&
    method !== "GET"
  ) {
    throw new ApiError(
      "Offline — Read-Only Mode. Reconnect to save changes.",
      0,
      "OFFLINE_READ_ONLY"
    );
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    headers,
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const firstBatchError =
      Array.isArray(data?.errors) &&
      typeof data.errors[0]?.error === "string" &&
      data.errors[0].error
        ? data.errors[0].error
        : "";
    const message =
      (typeof data?.message === "string" && data.message) ||
      (typeof data?.error === "string" && data.error) ||
      firstBatchError ||
      `Request failed (${res.status})`;
    throw new ApiError(message, res.status, data?.error, data);
  }

  return data as T;
}

export interface PinLoginResponse {
  error?: string;
  message?: string;
  email?: string;
  name?: string;
  user?: SessionUser;
  token?: string;
}

export interface SyncUserResponse extends SessionUser {
  error?: string;
  message?: string;
}

export function syncGoogleUser(
  token: string,
  payload: { email: string; name: string; force?: boolean }
) {
  return apiFetch<SyncUserResponse>("/api/users/sync", {
    method: "POST",
    tokenOverride: token,
    body: JSON.stringify({
      ...payload,
      session_id: getOrCreateSessionId(),
    }),
  });
}

export function loginWithPin(payload: { pin: string; force?: boolean }) {
  return apiFetch<PinLoginResponse>("/api/users/pin-login", {
    method: "POST",
    body: JSON.stringify({
      ...payload,
      session_id: getOrCreateSessionId(),
    }),
  });
}

export function logoutUser(email?: string) {
  return apiFetch<{ success: boolean }>("/api/auth/logout", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export function loginWithEmailPassword(payload: { email: string; password: string }) {
  return apiFetch<{ token: string; user: SessionUser }>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function loginWithQuickTap(payload: { color: string; shape: string; pin: string }) {
  return apiFetch<{ token: string; user: SessionUser }>("/api/auth/quick-tap", {
    method: "POST",
    headers: { "X-Client-App": "orbit-panel" },
    body: JSON.stringify({ ...payload, client: "panel" }),
  });
}

export function verifyOwnPassword(currentPassword: string) {
  return apiFetch<{ verified: boolean }>("/api/auth/account/verify-password", {
    method: "POST",
    body: JSON.stringify({ current_password: currentPassword }),
  });
}

export function changeOwnPassword(payload: { current_password: string; new_password: string }) {
  return apiFetch<{ success: boolean; user?: SessionUser }>("/api/auth/account/password", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateOwnQuickTap(payload: {
  current_password?: string;
  quick_access_enabled?: boolean;
  quick_color: string;
  quick_shape: string;
  pin: string;
}) {
  return apiFetch<{ user: SessionUser }>("/api/auth/account/quick-tap", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateOwnProfile(payload: {
  name?: string;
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
}) {
  return apiFetch<{ user: SessionUser }>("/api/auth/account/profile", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function uploadOwnPhoto(photoBase64: string) {
  return apiFetch<{ user: SessionUser }>("/api/auth/account/photo", {
    method: "POST",
    body: JSON.stringify({ photo_base64: photoBase64 }),
  });
}

export interface AuthAccountRecord {
  id: string;
  name: string;
  email: string;
  role: "Administrator" | "Director" | "Manager" | "Operator" | "Staff" | "Worker" | "Spectator";
  worker_type?: "fulltime" | "parttime";
  quick_color: string;
  quick_shape: string;
  pin: string;
  permissions: Record<string, "none" | "view" | "edit">;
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
  delete_requested_at?: number | null;
  delete_requested_by?: string;
  delete_approvals?: Array<{ id: string; name: string; at: number }>;
  delete_execute_at?: number | null;
  active: boolean;
  created_at: number;
  updated_at: number;
}

export function fetchAuthAccounts() {
  return apiFetch<{ accounts: AuthAccountRecord[] }>("/api/auth/accounts");
}

export function createAuthAccount(payload: {
  name: string;
  email?: string;
  password?: string;
  role: string;
  department?: string;
  worker_type?: "fulltime" | "parttime";
  quick_color: string;
  quick_shape: string;
  pin: string;
  permissions?: Record<string, "none" | "view" | "edit">;
  active?: boolean;
}) {
  return apiFetch<{ account: AuthAccountRecord }>("/api/auth/accounts", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateAuthAccount(
  id: string,
  payload: Partial<{
    name: string;
    email: string;
    password: string;
    role: string;
    department: string;
    worker_type: "fulltime" | "parttime";
    quick_color: string;
    quick_shape: string;
    pin: string;
    permissions: Record<string, "none" | "view" | "edit">;
    active: boolean;
  }>
) {
  return apiFetch<{ account: AuthAccountRecord }>(
    `/api/auth/accounts/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteAuthAccount(id: string) {
  return apiFetch<{ deleted: boolean; id: string }>(
    `/api/auth/accounts/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function requestDeleteAuthAccount(id: string) {
  return apiFetch<{ account: AuthAccountRecord }>(
    `/api/auth/accounts/${encodeURIComponent(id)}/request-delete`,
    { method: "POST" }
  );
}

export function cancelDeleteAuthAccount(id: string) {
  return apiFetch<{ account: AuthAccountRecord }>(
    `/api/auth/accounts/${encodeURIComponent(id)}/cancel-delete`,
    { method: "POST" }
  );
}

export function sendAuthAccountResetEmail(id: string) {
  return apiFetch<{ ok: boolean; sent_to: string }>(
    `/api/auth/accounts/${encodeURIComponent(id)}/send-reset`,
    { method: "POST" }
  );
}

export function resetPasswordWithToken(token: string, new_password: string) {
  return apiFetch<{ ok: boolean }>("/api/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({ token, new_password }),
  });
}

export interface OrderLineItem {
  sku: string;
  buyer_sku?: string;
  product_name: string;
  uom: string;
  unit_price: number;
  qty: number;
  exclude_from_do?: boolean;
  tax_type?: "SR9" | "SR9i" | "ZR";
  packing?: number;
  remark?: string;
  remarks?: string[];
}

export interface OrderLogEntry {
  action: string;
  actionBy: string;
  remark?: string;
  timestamp: number;
  photoUrl?: string;
}

export interface OrderRecord {
  doc_number: string;
  po_number: string;
  mark_group?: string;
  channel: "B2B" | "B2C" | string;
  source: "direct" | "upload_po" | string;
  status: "Pending" | "In Progress" | "Complete" | "Issue" | string;
  create_date: number;
  delivery_date: number;
  buyer_details: {
    buyer_id?: string;
    address_id?: string;
    buyer_code?: string;
    buyer_name?: string;
    chain_name?: string;
    channel?: string;
    location_name?: string;
    billing_address?: string;
    delivery_address?: string;
    postal_code?: string;
    payment_terms_days?: number;
  };
  order_items: {
    po_items: OrderLineItem[];
    do_items: OrderLineItem[];
    gdn_items: OrderLineItem[];
  };
  ref_document: {
    do_number?: string;
    do_date?: number;
    appointment_at?: number;
    deliver_method?: "Company Delivery" | "Self Pickup" | "Outsource Delivery" | string;
    gdn_number?: string;
    inv_number?: string;
    million_inv_number?: string;
    million_recorded_by?: string;
    million_recorded_at?: number;
    inv_tally_ok?: boolean;
    inv_tally_mismatches?: string[];
    gdn_resolution?: "revoke" | "counter_cn" | string;
    po_file_url?: string;
    po_snapshot_urls?: string[];
    do_file_url?: string;
    do_img_url?: string;
    gdn_file_url?: string;
    inv_file_url?: string;
  };
  final_invoice: {
    inv_date?: number;
    tax_type?: "SR9" | "SR9i" | "ZR";
    items?: OrderLineItem[];
    total_taxable?: number;
    total_zero_tax?: number;
    subtotal?: number;
    tax_amount?: number;
    total?: number;
  };
  issue_remark?: string;
  lat_lng?: string;
  fulfillment_status?:
    | "Ready to Pick"
    | "Picking"
    | "Ready to Delivery"
    | "Loaded"
    | "Out for Delivery"
    | "Delivered"
    | string;
  fulfillment_type?: "Normal" | "Urgent" | "Appointment" | string;
  last_handled_by?: string;
  pod_details?: {
    signed_paper_img?: string;
    supporting_images?: string[];
    delivered_at?: number;
    driver_phase?: "heading" | "arrived" | null;
    driver_phase_at?: number | null;
    delete_reason?: string;
    deleted_by?: string;
    deleted_at?: number;
    discrepancies?: Array<{
      sku: string;
      qty_ordered: number;
      qty_delivered: number;
      remark?: string;
    }>;
    buyer_grn?: {
      submitted_at: number;
      submitted_by: string;
      contact_id?: string;
      remark?: string;
      status?: string;
      images: string[];
      items: Array<{
        sku: string;
        product_name: string;
        uom: string;
        gdn_qty: number;
        buyer_received_qty: number;
        remark?: string;
      }>;
    };
  };
  logs: OrderLogEntry[];
  created_by: string;
  updated_at: number;
}

export interface PagedOrdersResponse {
  orders: OrderRecord[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export function fetchOrderPendingCounts() {
  return apiFetch<{
    b2b_pending: number;
    b2b_issue: number;
    manage_pending: number;
    tiktok_pending?: number;
    consignment_pending?: number;
  }>("/api/orders/trade/pending-counts");
}

export function fetchOrderLogs(docNumber: string) {
  return apiFetch<{ logs: OrderLogEntry[] }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}/logs`
  );
}

export function fetchOrders(params: {
  channel?: "B2B" | "B2C";
  status?: string;
  fulfillment_tab?: "Pending" | "Delivered";
  delivery_filter?: "all" | "due_today" | "upcoming";
  stage_filter?: "all" | "picking" | "ready_to_delivery" | "out_for_delivery";
  search?: string;
  page?: number;
  limit?: number;
} = {}) {
  const qs = new URLSearchParams();
  qs.set("channel", params.channel || "B2B");
  if (params.status && params.status !== "All") qs.set("status", params.status);
  if (params.fulfillment_tab) qs.set("fulfillment_tab", params.fulfillment_tab);
  if (params.delivery_filter && params.delivery_filter !== "all") {
    qs.set("delivery_filter", params.delivery_filter);
  }
  if (params.stage_filter && params.stage_filter !== "all") {
    qs.set("stage_filter", params.stage_filter);
  }
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  return apiFetch<PagedOrdersResponse>(`/api/orders/trade?${qs.toString()}`);
}

export function updateOrderFulfillment(
  docNumber: string,
  payload: {
    fulfillment_status?:
      | "Ready to Pick"
      | "Picking"
      | "Ready to Delivery"
      | "Loaded"
      | "Out for Delivery"
      | "Delivered";
    fulfillment_type?: "Normal" | "Urgent" | "Appointment";
    deliver_method?: "Company Delivery" | "Self Pickup" | "Outsource Delivery";
    appointment_at?: number | null;
    last_handled_by?: string;
    buyer_details?: {
      address_id?: string;
      chain_name?: string;
      location_name?: string;
      delivery_address?: string;
      postal_code?: string;
    };
    lat_lng?: string;
    sync_to_buyer_registry?: boolean;
    action_by?: string;
    proof_photo_base64?: string;
    proof_photos_base64?: string[];
    current_password?: string;
    item_deliveries?: Array<{
      sku: string;
      ordered_qty: number;
      delivered_qty: number;
      remark?: string;
    }>;
  }
) {
  return apiFetch<{ order: OrderRecord }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}/fulfillment`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function createOrder(payload: {
  channel: "B2B" | "B2C";
  source: "direct" | "upload_po";
  po_number?: string;
  create_date?: number;
  delivery_date?: number;
  buyer_details: OrderRecord["buyer_details"];
  po_items: OrderLineItem[];
  created_by?: string;
}) {
  return apiFetch<{ order: OrderRecord }>("/api/orders/trade", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateOrder(
  docNumber: string,
  payload: {
    delivery_date?: number;
    buyer_details: OrderRecord["buyer_details"];
    po_items: OrderLineItem[];
    action_by?: string;
  }
) {
  return apiFetch<{ order: OrderRecord }>(`/api/orders/trade/${encodeURIComponent(docNumber)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function saveDeliveryOrder(
  docNumber: string,
  payload: {
    do_number: string;
    do_items: OrderLineItem[];
    buyer_details?: OrderRecord["buyer_details"];
    action_by?: string;
  }
) {
  return apiFetch<{ order: OrderRecord }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}/delivery-order`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function uploadOrderDoImage(docNumber: string, imageBase64: string) {
  return apiFetch<{ do_img_url: string; order: OrderRecord }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}/do-image`,
    {
      method: "POST",
      body: JSON.stringify({ image_base64: imageBase64 }),
    }
  );
}

export function uploadOrderPoSnapshots(docNumber: string, pages: string[]) {
  return apiFetch<{ po_snapshot_urls: string[]; order: OrderRecord }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}/po-snapshots`,
    {
      method: "POST",
      body: JSON.stringify({ pages }),
    }
  );
}

export function saveOrderInvoice(
  docNumber: string,
  payload: {
    inv_number: string;
    orbit_inv_number?: string;
    tax_type?: "SR9" | "SR9i" | "ZR";
    inv_date?: number;
    billing_address?: string;
    items: OrderLineItem[];
    action_by?: string;
  }
) {
  return apiFetch<{ order: OrderRecord }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}/invoice`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function revokeDeliveryOrder(docNumber: string, actionBy?: string) {
  return apiFetch<{ order: OrderRecord }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}/do`,
    {
      method: "DELETE",
      body: JSON.stringify({ action_by: actionBy }),
    }
  );
}

export function revokeOrderInvoice(docNumber: string, actionBy?: string) {
  return apiFetch<{ order: OrderRecord }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}/invoice`,
    {
      method: "DELETE",
      body: JSON.stringify({ action_by: actionBy }),
    }
  );
}

export function deleteOrder(
  docNumber: string,
  reason: string,
  actionBy?: string
) {
  return apiFetch<{ success: boolean }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}`,
    {
      method: "DELETE",
      body: JSON.stringify({ reason, action_by: actionBy }),
    }
  );
}

export function recordMillionInvoices(payload: {
  items: Array<{ doc_number: string; million_inv_number: string }>;
  action_by?: string;
}) {
  return apiFetch<{ orders: OrderRecord[] }>("/api/orders/trade/million-invoice", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

// ============================================================================
// Return Orders (RTV -> GRTN -> CN)
// ============================================================================

export interface ReturnOrderRecord {
  doc_number: string;
  rtv_number: string;
  channel: string;
  source: string;
  status: "Pending" | "Processing" | "Completed" | string;
  create_date: number;
  pickup_date: number;
  buyer_details: {
    buyer_id?: string;
    address_id?: string;
    buyer_code?: string;
    buyer_name?: string;
    chain_name?: string;
    location_name?: string;
    billing_address?: string;
    delivery_address?: string;
    postal_code?: string;
    payment_terms_days?: number;
  };
  return_items: {
    rtv_items: OrderLineItem[];
    grtn_items: OrderLineItem[];
  };
  ref_document: {
    grtn_number?: string;
    grtn_date?: number;
    appointment_at?: number;
    deliver_method?: "Company Delivery" | "Self Pickup" | "Outsource Delivery" | string;
    cn_number?: string;
    cn_date?: number;
    rtv_file_url?: string;
    rtv_snapshot_urls?: string[];
    grtn_file_url?: string;
    cn_file_url?: string;
  };
  final_cn: {
    cn_date?: number;
    tax_type?: "SR9" | "SR9i" | "ZR";
    items?: OrderLineItem[];
    total_taxable?: number;
    total_zero_tax?: number;
    subtotal?: number;
    tax_amount?: number;
    total?: number;
  };
  issue_remark?: string;
  lat_lng?: string;
  fulfillment_status?: "Ready to Collect" | "Out for Collection" | "Collected" | string;
  fulfillment_type?: "Normal" | "Urgent" | "Appointment" | string;
  last_handled_by?: string;
  pod_details?: {
    signed_paper_img?: string;
    supporting_images?: string[];
    picked_up_at?: number;
    remark?: string;
  };
  logs: OrderLogEntry[];
  created_by: string;
  updated_at: number;
}

export interface ParsedRtvEntry {
  rtv_number: string;
  already_exists?: boolean;
  page_numbers: number[];
  rtv_buyer_name?: string;
  pickup_date?: string;
  matched_address_id?: string;
  matched_chain_id?: string | null;
  chain_name?: string;
  location_name?: string;
  delivery_address?: string;
  postal_code?: string;
  items: Array<OrderLineItem & { matched?: boolean }>;
}

export function fetchReturnOrders(params: {
  status?: string;
  fulfillment_tab?: "Pending" | "Collected";
  search?: string;
  page?: number;
  limit?: number;
}) {
  const sp = new URLSearchParams();
  if (params.status) sp.set("status", params.status);
  if (params.fulfillment_tab) sp.set("fulfillment_tab", params.fulfillment_tab);
  if (params.search) sp.set("search", params.search);
  if (params.page) sp.set("page", String(params.page));
  if (params.limit) sp.set("limit", String(params.limit));
  return apiFetch<{
    return_orders: ReturnOrderRecord[];
    total: number;
    page: number;
    limit: number;
    total_pages: number;
  }>(`/api/return-orders?${sp.toString()}`);
}

export function updateReturnFulfillment(
  docNumber: string,
  payload: {
    fulfillment_status?: string;
    fulfillment_type?: string;
    appointment_at?: number;
    deliver_method?: string;
    last_handled_by?: string;
    buyer_details?: ReturnOrderRecord["buyer_details"];
    lat_lng?: string;
    sync_to_buyer_registry?: boolean;
    action_by?: string;
  }
) {
  return apiFetch<{ return_order: ReturnOrderRecord }>(
    `/api/return-orders/${encodeURIComponent(docNumber)}/fulfillment`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function parseRtvPdf(payload: {
  pdf: string;
  mime_type?: string;
  buyer_id: string;
  buyer_name?: string;
}) {
  return apiFetch<{ return_orders: ParsedRtvEntry[] }>("/api/return-orders/parse-rtv", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function stageRtvSnapshots(pages: string[]) {
  return apiFetch<{ urls: string[]; keys: string[] }>(
    "/api/return-orders/stage-rtv-snapshots",
    {
      method: "POST",
      body: JSON.stringify({ pages }),
    }
  );
}

export function uploadReturnOrderRtvSnapshots(docNumber: string, pages: string[]) {
  return apiFetch<{ rtv_snapshot_urls: string[]; return_order: ReturnOrderRecord }>(
    `/api/return-orders/${encodeURIComponent(docNumber)}/rtv-snapshots`,
    {
      method: "POST",
      body: JSON.stringify({ pages }),
    }
  );
}

export function bulkCreateReturnOrders(payload: {
  orders: Array<{
    rtv_number: string;
    create_date?: number;
    pickup_date?: number;
    buyer_details: ReturnOrderRecord["buyer_details"];
    rtv_items: OrderLineItem[];
    rtv_snapshot_urls?: string[];
    ref_document?: ReturnOrderRecord["ref_document"];
  }>;
  created_by?: string;
}) {
  return apiFetch<{ return_orders: ReturnOrderRecord[]; skipped: string[] }>(
    "/api/return-orders/bulk",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function createReturnOrder(payload: {
  rtv_number: string;
  create_date?: number;
  pickup_date?: number;
  buyer_details: ReturnOrderRecord["buyer_details"];
  rtv_items: OrderLineItem[];
  ref_document?: ReturnOrderRecord["ref_document"];
  created_by?: string;
}) {
  return apiFetch<{ return_order: ReturnOrderRecord }>("/api/return-orders", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function recordReturnGrtn(
  docNumber: string,
  payload: {
    grtn_number: string;
    grtn_date?: number;
    grtn_items: OrderLineItem[];
    action_by?: string;
  }
) {
  return apiFetch<{ return_order: ReturnOrderRecord }>(
    `/api/return-orders/${encodeURIComponent(docNumber)}/grtn`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function generateReturnCn(
  docNumber: string,
  payload: {
    cn_number: string;
    cn_date?: number;
    tax_type?: "SR9" | "SR9i" | "ZR";
    billing_address?: string;
    items: OrderLineItem[];
    action_by?: string;
  }
) {
  return apiFetch<{ return_order: ReturnOrderRecord }>(
    `/api/return-orders/${encodeURIComponent(docNumber)}/cn`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteReturnOrder(docNumber: string) {
  return apiFetch<{ success: boolean }>(
    `/api/return-orders/${encodeURIComponent(docNumber)}`,
    {
      method: "DELETE",
    }
  );
}

export function sendOrdersToMillionBatch(
  docNumbers: string[],
  actionBy?: string,
  mode: "order" | "invoice" = "order"
) {
  return apiFetch<{
    batch_id: string;
    orders: OrderRecord[];
    skipped: Array<{ doc_number: string; reason: string }>;
    million_json: Array<{
      doc_number?: string;
      po_number: string;
      customer_name: string;
      items: Array<{ sku_code: string; qty: number; amount_pcs: number; total_amount: number }>;
    }>;
  }>("/api/orders/trade/send-million-batch", {
    method: "POST",
    body: JSON.stringify({ doc_numbers: docNumbers, action_by: actionBy, mode }),
  });
}

export interface MillionDoQueueMatch {
  order: OrderRecord;
  do_number: string;
  do_date?: string;
  million_items: Array<{
    sku: string;
    product_name: string;
    qty: number;
    uom: string;
  }>;
}

export interface MillionDoQueueResponse {
  uploaded_at: number | null;
  file_hash: string;
  source_file: string;
  matches: MillionDoQueueMatch[];
}

export function fetchMillionDoQueue() {
  return apiFetch<MillionDoQueueResponse>("/api/orders/trade/million-do-queue");
}

export interface ParsedPoLineItem {
  buyer_sku: string;
  ean13: string;
  description: string;
  raw_qty: number;
  raw_uom: string;
  packing: number;
  qty: number;
  is_carton_converted: boolean;
  total_amount: number;
  matched: boolean;
  matched_via?: "buyer_sku" | "ean13_listing" | "ean13_product";
  sku: string | null;
  product_name: string;
  unit_price: number;
  exclude_from_do: boolean;
}

export interface ParsedPoEntry {
  purchase_order_number: string;
  page_numbers: number[];
  already_exists?: boolean;
  po_buyer_name?: string;
  buyer_mismatch?: boolean;
  detected_buyer_id?: string | null;
  detected_buyer_name?: string | null;
  delivery_to?: string;
  delivery_address?: string;
  postal_code?: string;
  delivery_date?: string;
  matched_address_id?: string | null;
  matched_chain_name?: string | null;
  location_name?: string;
  items: ParsedPoLineItem[];
}

export interface ParsePoResponse {
  pos: ParsedPoEntry[];
  catalog_products: Array<{
    sku: string;
    product_name: string;
    uom: string;
    pack_size: string;
    cost_price?: number | null;
    market_price?: number | null;
  }>;
  has_listing_sheet?: boolean;
  sheet_count?: number;
}

export function parsePoPdf(payload: {
  pdf: string;
  mime_type?: string;
  buyer_id: string;
  buyer_name?: string;
}) {
  return apiFetch<ParsePoResponse>("/api/orders/trade/parse-po", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function detectPoPages(payload: { pdf: string; mime_type?: string }) {
  return apiFetch<{
    pos: Array<{ purchase_order_number: string; page_numbers: number[] }>;
  }>("/api/orders/trade/detect-po-pages", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function stagePoSnapshots(pages: string[]) {
  return apiFetch<{ urls: string[]; keys: string[] }>(
    "/api/orders/trade/stage-po-snapshots",
    {
      method: "POST",
      body: JSON.stringify({ pages }),
    }
  );
}

export function cleanupStagedPoSnapshots(keys: string[]) {
  return apiFetch<{ ok: boolean; deleted: number }>(
    "/api/orders/trade/stage-po-snapshots",
    {
      method: "DELETE",
      body: JSON.stringify({ keys }),
    }
  );
}

export function batchCreatePoOrders(payload: {
  orders: Array<{
    po_number: string;
    delivery_date?: number;
    buyer_details: OrderRecord["buyer_details"];
    po_items: OrderLineItem[];
    po_snapshot_urls?: string[];
  }>;
  created_by?: string;
}) {
  return apiFetch<{
    orders: OrderRecord[];
    errors: Array<{ po_number: string; error: string }>;
  }>("/api/orders/trade/batch-po", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface CompanyDetails {
  company_name: string;
  co_reg_num: string;
  tax_num: string;
  email: string;
  phone: string;
}

export interface BuyerRecord {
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
  default_billing_address_id?: string;
  company_details?: CompanyDetails;
}

export interface BuyerChainRecord {
  id: string;
  buyer_id: string;
  chain_name: string;
  qty_outlet: number;
}

export interface BuyerAddressRecord {
  id: string;
  buyer_id: string;
  chain_id: string | null;
  location_type: "Outlet" | "DC" | string;
  outlet_id: string;
  location_name: string;
  address_type: string;
  address: string;
  postal_code: string;
  lat_lng: string;
  address_status: "Open" | "Temporary Close" | "Permanent Closed" | string;
  carry_status: "Carry" | "Not Carry" | string | null;
  contact_person: string;
  contact_phone: string;
}

export function fetchBuyers() {
  return apiFetch<{ buyers: BuyerRecord[] }>("/api/buyers");
}

export interface PagedBuyersResponse {
  buyers: BuyerRecord[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export function fetchPagedBuyers(params: {
  search?: string;
  status?: string;
  page?: number;
  limit?: number;
} = {}) {
  const qs = new URLSearchParams();
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.status?.trim() && params.status !== "All") qs.set("status", params.status.trim());
  qs.set("page", String(params.page || 1));
  qs.set("limit", String(params.limit || 10));
  return apiFetch<PagedBuyersResponse>(`/api/buyers?${qs.toString()}`);
}

export function fetchBuyerLocations(buyerId: string) {
  return apiFetch<{ chains: BuyerChainRecord[]; addresses: BuyerAddressRecord[] }>(
    `/api/buyers/${encodeURIComponent(buyerId)}/locations`
  );
}

export function fetchAllBuyerLocations(buyerId?: string) {
  const qs = buyerId ? `?buyer_id=${encodeURIComponent(buyerId)}` : "";
  return apiFetch<{ chains: BuyerChainRecord[]; addresses: BuyerAddressRecord[] }>(
    `/api/buyers/locations/all${qs}`
  );
}

export function fetchBuyerChains(buyerId?: string) {
  const qs = buyerId ? `?buyer_id=${encodeURIComponent(buyerId)}` : "";
  return apiFetch<{ chains: BuyerChainRecord[] }>(`/api/buyers/chains${qs}`);
}

export interface PagedBuyerAddressesResponse {
  addresses: BuyerAddressRecord[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export function fetchPagedBuyerAddresses(params: {
  buyerId?: string | null;
  chainId?: string | null;
  addressType?: string;
  search?: string;
  page?: number;
  limit?: number;
} = {}) {
  const qs = new URLSearchParams();
  if (params.buyerId) qs.set("buyer_id", params.buyerId);
  if (params.chainId) qs.set("chain_id", params.chainId);
  if (params.addressType) qs.set("address_type", params.addressType);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  return apiFetch<PagedBuyerAddressesResponse>(`/api/buyers/addresses?${qs.toString()}`);
}

export function createBuyer(payload: {
  company_code: string;
  buyer_name: string;
  channel: string;
  payment_terms_days?: number;
  vendor_code?: string;
  vendor_code_consignment?: string;
  tax_code?: string;
  status?: string;
  no_chain?: boolean;
  default_billing_address_id?: string;
  billing_address?: string;
  company_details?: CompanyDetails;
}) {
  return apiFetch<{ buyer: BuyerRecord }>("/api/buyers", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateBuyer(
  id: string,
  payload: {
    company_code?: string;
    buyer_name: string;
    channel: string;
    payment_terms_days?: number;
    vendor_code?: string;
    vendor_code_consignment?: string;
    tax_code?: string;
    status?: string;
    no_chain?: boolean;
    default_billing_address_id?: string;
    billing_address?: string;
    company_details?: CompanyDetails;
  }
) {
  return apiFetch<{ buyer: BuyerRecord }>(`/api/buyers/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteBuyer(id: string) {
  return apiFetch<{ success: boolean }>(`/api/buyers/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function createBuyerChain(payload: { buyer_id: string; chain_name: string }) {
  return apiFetch<{ chain: BuyerChainRecord }>("/api/buyers/chains", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateBuyerChain(id: string, payload: { chain_name: string }) {
  return apiFetch<{ chain: BuyerChainRecord }>(
    `/api/buyers/chains/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteBuyerChain(id: string) {
  return apiFetch<{ success: boolean }>(
    `/api/buyers/chains/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function createBuyerAddress(payload: {
  buyer_id: string;
  chain_id?: string | null;
  location_type: "Outlet" | "DC";
  outlet_id?: string;
  location_name: string;
  address_type?: string;
  address: string;
  postal_code?: string;
  lat_lng?: string;
  address_status?: "Open" | "Temporary Close" | "Permanent Closed";
  carry_status?: "Carry" | "Not Carry" | null;
  contact_person?: string;
  contact_phone?: string;
}) {
  return apiFetch<{ address: BuyerAddressRecord }>("/api/buyers/addresses", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateBuyerAddress(
  id: string,
  payload: {
    chain_id?: string | null;
    location_type: "Outlet" | "DC";
    outlet_id?: string;
    location_name: string;
    address_type?: string;
    address: string;
    postal_code?: string;
    lat_lng?: string;
    address_status?: "Open" | "Temporary Close" | "Permanent Closed";
    carry_status?: "Carry" | "Not Carry" | null;
    contact_person?: string;
    contact_phone?: string;
  }
) {
  return apiFetch<{ address: BuyerAddressRecord }>(
    `/api/buyers/addresses/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteBuyerAddress(id: string) {
  return apiFetch<{ success: boolean }>(
    `/api/buyers/addresses/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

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
  portal_requested_at?: number | null;
  portal_approved_by?: string;
  portal_approved_at?: number | null;
  created_at: number;
  updated_at: number;
}

export function updateBuyerContactPortalAccess(
  contactId: string,
  action: "approve" | "revoke",
  actionBy?: string
) {
  return apiFetch<{ contact: BuyerContactRecord }>(
    `/api/buyers/contacts/${encodeURIComponent(contactId)}/portal-access`,
    {
      method: "POST",
      body: JSON.stringify({ action, action_by: actionBy || "Admin" }),
    }
  );
}

export function fetchBuyerContacts(buyerId?: string) {
  const qs = buyerId ? `?buyer_id=${encodeURIComponent(buyerId)}` : "";
  return apiFetch<{ contacts: BuyerContactRecord[] }>(`/api/buyers/contacts${qs}`);
}

export function createBuyerContact(payload: {
  buyer_id: string;
  address_id?: string | null;
  contact_name: string;
  role?: string;
  description?: string;
  phone?: string;
  email?: string;
}) {
  return apiFetch<{ contact: BuyerContactRecord }>("/api/buyers/contacts", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateBuyerContact(
  id: string,
  payload: {
    address_id?: string | null;
    contact_name?: string;
    role?: string;
    description?: string;
    phone?: string;
    email?: string;
    is_active?: boolean;
  }
) {
  return apiFetch<{ contact: BuyerContactRecord }>(
    `/api/buyers/contacts/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteBuyerContact(id: string) {
  return apiFetch<{ success: boolean }>(
    `/api/buyers/contacts/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export interface SupplierContactRecord {
  id: string;
  supplier_id: string;
  address_id: string | null;
  contact_name: string;
  role: string;
  description: string;
  phone: string;
  email: string;
  is_active: boolean;
  portal_status?: "none" | "pending" | "approved" | "revoked" | string;
  portal_requested_at?: number | null;
  portal_approved_by?: string;
  portal_approved_at?: number | null;
  created_at: number;
  updated_at: number;
}

export function updateSupplierContactPortalAccess(
  contactId: string,
  action: "approve" | "revoke",
  actionBy?: string
) {
  return apiFetch<{ contact: SupplierContactRecord }>(
    `/api/suppliers/contacts/${encodeURIComponent(contactId)}/portal-access`,
    {
      method: "POST",
      body: JSON.stringify({ action, action_by: actionBy || "Admin" }),
    }
  );
}

export function fetchSupplierContacts(supplierId?: string) {
  const qs = supplierId ? `?supplier_id=${encodeURIComponent(supplierId)}` : "";
  return apiFetch<{ contacts: SupplierContactRecord[] }>(`/api/suppliers/contacts${qs}`);
}

export function createSupplierContact(payload: {
  supplier_id: string;
  address_id?: string | null;
  contact_name: string;
  role?: string;
  description?: string;
  phone?: string;
  email?: string;
}) {
  return apiFetch<{ contact: SupplierContactRecord }>("/api/suppliers/contacts", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateSupplierContact(
  id: string,
  payload: {
    address_id?: string | null;
    contact_name?: string;
    role?: string;
    description?: string;
    phone?: string;
    email?: string;
    is_active?: boolean;
  }
) {
  return apiFetch<{ contact: SupplierContactRecord }>(
    `/api/suppliers/contacts/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteSupplierContact(id: string) {
  return apiFetch<{ success: boolean }>(
    `/api/suppliers/contacts/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export interface B2bPortalSettings {
  id: string;
  notification_emails: string[];
  updated_by: string;
  updated_at: number;
}

export function fetchB2bPortalSettings() {
  return apiFetch<{ settings: B2bPortalSettings }>("/api/b2b-portal/settings");
}

export function updateB2bPortalSettings(payload: {
  notification_emails: string[];
  updated_by?: string;
}) {
  return apiFetch<{ settings: B2bPortalSettings }>("/api/b2b-portal/settings", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export interface BuyerPriceSheetRecord {
  id: string;
  name: string;
  buyer_ids: string[];
  description: string;
  created_at: number;
  updated_at: number;
  buyer_id: string | null;
  chain_id?: string;
  chain_name?: string;
  chain_ids?: string[];
  chain_names?: string[];
}

export interface PriceLogEntry {
  action: string;
  cost_price?: number | null;
  buyer_price?: number | null;
  market_price?: number | null;
  action_by?: string;
  timestamp: number;
}

export interface BuyerPriceSheetItemRecord {
  id: string;
  sheet_id: string;
  product_sku: string;
  product_name: string;
  buyer_sku: string;
  cost_price: number | null;
  market_price: number | null;
  promo_price: number | null;
  promo_name: string | null;
  promo_start: string | null;
  promo_end: string | null;
  uom: string;
  pack_size: string;
  status: string;
  price_logs: PriceLogEntry[];
  created_at: number;
  updated_at: number;
  buyer_price: number | null;
  listing_type: string;
  is_custom: boolean;
}

export interface PagedBuyerListingItemsResponse {
  items: BuyerPriceSheetItemRecord[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
}

export function fetchBuyerPriceSheets() {
  return apiFetch<{ sheets: BuyerPriceSheetRecord[] }>("/api/buyer-listing/sheets");
}

export function createBuyerPriceSheet(payload: {
  name: string;
  buyer_id?: string | null;
  buyer_ids?: string[];
  chain_id?: string;
  chain_name?: string;
  chain_ids?: string[];
  chain_names?: string[];
  description?: string;
}) {
  return apiFetch<{ sheet: BuyerPriceSheetRecord }>("/api/buyer-listing/sheets", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateBuyerPriceSheet(
  id: string,
  payload: {
    name: string;
    buyer_id?: string | null;
    buyer_ids?: string[];
    chain_id?: string;
    chain_name?: string;
    chain_ids?: string[];
    chain_names?: string[];
    description?: string;
  }
) {
  return apiFetch<{ sheet: BuyerPriceSheetRecord }>(
    `/api/buyer-listing/sheets/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteBuyerPriceSheet(id: string) {
  return apiFetch<{ success: boolean }>(
    `/api/buyer-listing/sheets/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function fetchPagedBuyerListingItems(params: {
  sheetId?: string | null;
  sheetIds?: string[];
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
} = {}) {
  const qs = new URLSearchParams();
  if (params.sheetIds && params.sheetIds.length > 0) {
    qs.set("sheet_ids", params.sheetIds.join(","));
  } else if (params.sheetId) {
    qs.set("sheet_id", params.sheetId);
  }
  if (params.status && params.status !== "All") qs.set("status", params.status);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  qs.set("page", String(params.page || 1));
  qs.set("limit", String(params.limit || 10));
  return apiFetch<PagedBuyerListingItemsResponse>(
    `/api/buyer-listing/items?${qs.toString()}`
  );
}

export function createBuyerListingItem(payload: {
  sheet_id: string;
  product_sku: string;
  product_name: string;
  buyer_sku?: string;
  cost_price?: number | null;
  buyer_price?: number | null;
  market_price?: number | null;
  uom?: string;
  pack_size?: string;
  listing_type?: string;
  status?: string;
  action_by?: string;
}) {
  return apiFetch<{ item: BuyerPriceSheetItemRecord }>("/api/buyer-listing/items", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateBuyerListingItem(
  id: string,
  payload: {
    product_sku?: string;
    product_name?: string;
    buyer_sku?: string;
    cost_price?: number | null;
    buyer_price?: number | null;
    market_price?: number | null;
    uom?: string;
    pack_size?: string;
    listing_type?: string;
    status?: string;
    action_by?: string;
  }
) {
  return apiFetch<{ item: BuyerPriceSheetItemRecord }>(
    `/api/buyer-listing/items/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export interface CatalogProduct {
  id?: string;
  sku: string;
  product_name: string;
  brand: string;
  uom: string;
  pack_size: string;
  cost_price: number | null;
  market_price: number | null;
}

export function fetchCatalogProducts() {
  return apiFetch<{ products: CatalogProduct[]; brands: string[] }>(
    "/api/buyer-listing/catalog"
  );
}

export function moveBuyerListingItems(payload: {
  item_ids: string[];
  target_sheet_id: string;
  action_by?: string;
}) {
  return apiFetch<{ success: boolean; moved_count: number; target_sheet_id: string }>(
    "/api/buyer-listing/items/move",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function quickRegisterBuyerListingItem(payload: {
  buyer_id: string;
  buyer_name?: string;
  chain_id?: string;
  product_sku: string;
  product_name?: string;
  buyer_sku: string;
  cost_price?: number | null;
  buyer_price?: number | null;
  market_price?: number | null;
  uom?: string;
  pack_size?: string;
  listing_type?: string;
  action_by?: string;
}) {
  return apiFetch<{
    sheet_id: string;
    sheet_name: string;
    created_sheet: boolean;
    already_registered: boolean;
    item: BuyerPriceSheetItemRecord;
  }>("/api/buyer-listing/quick-register", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function batchCreateBuyerListingItems(payload: {
  sheet_id: string;
  items: Array<{
    product_sku: string;
    product_name: string;
    buyer_sku?: string;
    cost_price?: number | null;
    buyer_price?: number | null;
    market_price?: number | null;
    uom?: string;
    pack_size?: string;
    listing_type?: string;
    is_custom?: boolean;
    bundle_components?: Array<{ sku: string; product_name: string; qty: number }>;
  }>;
  action_by?: string;
}) {
  return apiFetch<{ items: BuyerPriceSheetItemRecord[] }>("/api/buyer-listing/items/batch", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function bulkUpdateBuyerListingItems(payload: {
  updates: Array<{
    id: string;
    buyer_sku?: string;
    cost_price?: number | null;
    buyer_price?: number | null;
    market_price?: number | null;
    listing_type?: string;
  }>;
  remark?: string;
  action_by?: string;
}) {
  return apiFetch<{ success: boolean; count: number }>("/api/buyer-listing/items/bulk", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteBuyerListingItem(id: string) {
  return apiFetch<{ success: boolean }>(
    `/api/buyer-listing/items/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function sendOrderToMillion(docNumber: string, actionBy?: string) {
  return apiFetch<{ order: OrderRecord }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}/send-million`,
    {
      method: "POST",
      body: JSON.stringify({ action_by: actionBy }),
    }
  );
}

export function saveDraftDo(
  docNumber: string,
  payload: {
    do_items: OrderLineItem[];
    buyer_details?: OrderRecord["buyer_details"];
    action_by?: string;
  }
) {
  return apiFetch<{ order: OrderRecord }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}/do-draft`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export interface MillionSyncPollRow {
  doc_number: string;
  po_number: string;
  has_do: boolean;
  has_inv: boolean;
  do_synced_now: boolean;
  inv_synced_now: boolean;
  do_number?: string;
  inv_number?: string;
  tally_ok?: boolean;
  tally_source?: "GDN" | "DO" | "PO";
  tally_mismatches?: string[];
  completed: boolean;
}

export function pollMillionSync(payload?: {
  doc_numbers?: string[];
  action_by?: string;
  inv_only?: boolean;
}) {
  return apiFetch<{ results: MillionSyncPollRow[]; remaining_count: number }>(
    "/api/orders/trade/million-sync-poll",
    {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }
  );
}

export interface MillionSyncSettings {
  id: string;
  auto_sync_enabled: boolean;
  last_synced_at: number;
  last_synced_pos: string[];
  updated_at: number;
}

export function fetchMillionSyncSettings() {
  return apiFetch<MillionSyncSettings>("/api/orders/trade/million-sync-settings");
}

export function updateMillionSyncSettings(autoSyncEnabled: boolean) {
  return apiFetch<MillionSyncSettings>("/api/orders/trade/million-sync-settings", {
    method: "PUT",
    body: JSON.stringify({ auto_sync_enabled: autoSyncEnabled }),
  });
}

export function counterGdnWithCn(docNumber: string, actionBy?: string) {
  return apiFetch<{ order: OrderRecord }>(
    `/api/orders/trade/${encodeURIComponent(docNumber)}/gdn-counter-cn`,
    {
      method: "POST",
      body: JSON.stringify({ action_by: actionBy }),
    }
  );
}

export interface SupplierRecord {
  id: string;
  company_code: string;
  supplier_name: string;
  brands: string[];
  channel: string;
  company_details?: CompanyDetails;
  contact_person: string;
  phone: string;
  email: string;
  on_consignment?: boolean;
  consignment_buyer_ids?: string[];
  consignment_outlet_ids?: string[];
  created_at: number;
  updated_at: number;
}

export interface SupplierBrandRecord {
  id: string;
  supplier_id: string;
  brand_name: string;
  qty_address: number;
  created_at: number;
  updated_at: number;
}

export interface SupplierAddressRecord {
  id: string;
  supplier_id: string;
  brand_id: string;
  brand_name?: string;
  supplier_name?: string;
  company_code?: string;
  address_type: "Manufacture" | "Billing" | "Warehouse" | string;
  brands: string[];
  location_name: string;
  address: string;
  postal_code: string;
  country: string;
  contact_person: string;
  phone: string;
  created_at: number;
  updated_at: number;
}

export function fetchSuppliers() {
  return apiFetch<{ suppliers: SupplierRecord[] }>("/api/suppliers");
}

export function fetchSupplierBrands(supplierId?: string) {
  const qs = supplierId ? `?supplier_id=${encodeURIComponent(supplierId)}` : "";
  return apiFetch<{ brands: SupplierBrandRecord[] }>(`/api/suppliers/brands${qs}`);
}

export function createSupplierBrand(payload: { supplier_id: string; brand_name: string }) {
  return apiFetch<{ brand: SupplierBrandRecord }>("/api/suppliers/brands", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateSupplierBrand(id: string, payload: { brand_name: string }) {
  return apiFetch<{ brand: SupplierBrandRecord }>(
    `/api/suppliers/brands/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteSupplierBrand(id: string) {
  return apiFetch<{ deleted: boolean; id: string }>(
    `/api/suppliers/brands/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function fetchPagedSuppliers(params: {
  search?: string;
  page?: number;
  limit?: number;
} = {}) {
  const qs = new URLSearchParams();
  if (params.search?.trim()) qs.set("search", params.search.trim());
  qs.set("page", String(params.page || 1));
  qs.set("limit", String(params.limit || 10));
  return apiFetch<{
    suppliers: SupplierRecord[];
    total: number;
    page: number;
    limit: number;
    total_pages: number;
  }>(`/api/suppliers?${qs.toString()}`);
}

export function createSupplier(payload: {
  company_code: string;
  supplier_name: string;
  brands?: string[];
  channel: string;
  company_details?: CompanyDetails;
  contact_person?: string;
  phone?: string;
  email?: string;
}) {
  return apiFetch<{ supplier: SupplierRecord }>("/api/suppliers", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateSupplier(
  id: string,
  payload: Partial<{
    company_code: string;
    supplier_name: string;
    brands: string[];
    channel: string;
    company_details: CompanyDetails;
    contact_person: string;
    phone: string;
    email: string;
  }>
) {
  return apiFetch<{ supplier: SupplierRecord }>(
    `/api/suppliers/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteSupplier(id: string) {
  return apiFetch<{ deleted: boolean; id: string }>(
    `/api/suppliers/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function fetchPagedSupplierAddresses(params: {
  supplierId?: string | null;
  brandId?: string | null;
  search?: string;
  page?: number;
  limit?: number;
} = {}) {
  const qs = new URLSearchParams();
  if (params.supplierId) qs.set("supplier_id", params.supplierId);
  if (params.brandId) qs.set("brand_id", params.brandId);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  qs.set("page", String(params.page || 1));
  qs.set("limit", String(params.limit || 10));
  return apiFetch<{
    addresses: SupplierAddressRecord[];
    total: number;
    page: number;
    limit: number;
    total_pages: number;
  }>(`/api/suppliers/addresses?${qs.toString()}`);
}

export function createSupplierAddress(payload: {
  supplier_id: string;
  brand_id?: string;
  address_type: string;
  brands?: string[];
  location_name?: string;
  address: string;
  postal_code?: string;
  country?: string;
  contact_person?: string;
  phone?: string;
}) {
  return apiFetch<{ address: SupplierAddressRecord }>("/api/suppliers/addresses", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateSupplierAddress(
  id: string,
  payload: Partial<{
    supplier_id: string;
    brand_id: string;
    address_type: string;
    brands: string[];
    location_name: string;
    address: string;
    postal_code: string;
    country: string;
    contact_person: string;
    phone: string;
  }>
) {
  return apiFetch<{ address: SupplierAddressRecord }>(
    `/api/suppliers/addresses/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteSupplierAddress(id: string) {
  return apiFetch<{ deleted: boolean; id: string }>(
    `/api/suppliers/addresses/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}


export type CatalogProductStatus = "Active" | "Dormant" | "Delist";

export interface CatalogProductRecord {
  id: string;
  sku: string;
  product_name: string;
  brand: string;
  category: string;
  uom: string;
  pack_size: string;
  single_barcode: string;
  carton_barcode: string;
  image_url: string;
  image_front_url: string;
  image_side_url: string;
  image_back_url: string;
  image_nutrition_url: string;
  description: string;
  status: CatalogProductStatus | string;
  is_salable: boolean;
  sell_b2b: boolean;
  sell_b2c: boolean;
  sell_tiktok: boolean;
  sell_shopee: boolean;
  carton_weight: string;
  single_weight_g: number | null;
  volume_ml: string;
  pallet_size: number | null;
  carton_l_mm: number | null;
  carton_w_mm: number | null;
  carton_h_mm: number | null;
  ea_facing_mm: number | null;
  ea_depth_mm: number | null;
  ea_height_mm: number | null;
  has_display_box: boolean;
  display_box_same_as_carton: boolean;
  display_box_l_mm: number | null;
  display_box_w_mm: number | null;
  display_box_h_mm: number | null;
  ea_unit_type: string;
  packaging_material: string;
  handling_flags: string[];
  shelf_life: string;
  storage_condition: string;
  land_price?: number;
  price_logs?: Array<{
    at: number;
    by: string;
    old_price: number;
    new_price: number;
    note?: string;
  }>;
  created_at: number;
  updated_at: number;
}

export function bulkUpdateCatalogProducts(payload: {
  items: Array<Record<string, unknown>>;
  updated_by?: string;
}) {
  return apiFetch<{ ok: boolean; updated_count: number; skipped_count: number }>(
    "/api/catalog-products/bulk-update",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function updateCatalogProductLandPrice(
  id: string,
  payload: { land_price: number; note?: string; updated_by?: string }
) {
  return apiFetch<{ product: CatalogProductRecord }>(
    `/api/catalog-products/${encodeURIComponent(id)}/land-price`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function fetchCatalogProductList(params: {
  status?: string;
  salable?: string;
  channel?: string;
  brand?: string;
  search?: string;
  page?: number;
  pageSize?: number;
} = {}) {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.salable) qs.set("salable", params.salable);
  if (params.channel) qs.set("channel", params.channel);
  if (params.brand) qs.set("brand", params.brand);
  if (params.search) qs.set("search", params.search);
  if (params.page) qs.set("page", String(params.page));
  if (params.pageSize) qs.set("page_size", String(params.pageSize));
  const query = qs.toString();
  return apiFetch<{
    products: CatalogProductRecord[];
    brands: string[];
    total: number;
    page: number;
    page_size: number;
    total_pages: number;
  }>(`/api/catalog-products${query ? `?${query}` : ""}`);
}

export function createCatalogProduct(payload: Partial<CatalogProductRecord> & { sku: string; product_name: string }) {
  return apiFetch<{ product: CatalogProductRecord }>("/api/catalog-products", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateCatalogProduct(id: string, payload: Partial<CatalogProductRecord>) {
  return apiFetch<{ product: CatalogProductRecord }>(
    `/api/catalog-products/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteCatalogProduct(id: string) {
  return apiFetch<{ deleted: boolean; id: string }>(
    `/api/catalog-products/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function uploadCatalogProductImage(imageBase64: string, sku?: string, slot = "display") {
  return apiFetch<{ image_url: string }>("/api/catalog-products/upload-image", {
    method: "POST",
    body: JSON.stringify({ image_base64: imageBase64, sku, slot }),
  });
}

export interface SupplierPriceSheetRecord {
  id: string;
  name: string;
  supplier_id: string;
  brand_id: string | null;
  address_id: string | null;
  origin: string;
  currency: string;
  description: string;
  created_at: number;
  updated_at: number;
}

export interface SupplierPriceLogEntry {
  action: string;
  cost_price?: number | null;
  action_by?: string;
  timestamp: number;
}

export interface SupplierPriceSheetItemRecord {
  id: string;
  sheet_id: string;
  product_id: string | null;
  product_sku: string | null;
  supplier_sku: string;
  supplier_product_name: string;
  cost_price: number | null;
  uom: string;
  pack_size: string;
  moq: number | null;
  lead_time_days: number | null;
  status: string;
  price_logs: SupplierPriceLogEntry[];
  created_at: number;
  updated_at: number;
}

export function fetchSupplierPriceSheets(supplierId?: string) {
  const qs = supplierId ? `?supplier_id=${encodeURIComponent(supplierId)}` : "";
  return apiFetch<{ sheets: SupplierPriceSheetRecord[] }>(`/api/supplier-listing/sheets${qs}`);
}

export function createSupplierPriceSheet(payload: {
  name: string;
  supplier_id: string;
  brand_id?: string | null;
  address_id?: string | null;
  origin?: string;
  currency?: string;
  description?: string;
}) {
  return apiFetch<{ sheet: SupplierPriceSheetRecord }>("/api/supplier-listing/sheets", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateSupplierPriceSheet(
  id: string,
  payload: Partial<{
    name: string;
    supplier_id: string;
    brand_id: string | null;
    address_id: string | null;
    origin: string;
    currency: string;
    description: string;
  }>
) {
  return apiFetch<{ sheet: SupplierPriceSheetRecord }>(
    `/api/supplier-listing/sheets/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteSupplierPriceSheet(id: string) {
  return apiFetch<{ deleted: boolean; id: string }>(
    `/api/supplier-listing/sheets/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function fetchSupplierPriceSheetItems(params: {
  sheetId?: string;
  linked?: string;
  search?: string;
} = {}) {
  const qs = new URLSearchParams();
  if (params.sheetId) qs.set("sheet_id", params.sheetId);
  if (params.linked) qs.set("linked", params.linked);
  if (params.search) qs.set("search", params.search);
  const query = qs.toString();
  return apiFetch<{ items: SupplierPriceSheetItemRecord[] }>(
    `/api/supplier-listing/items${query ? `?${query}` : ""}`
  );
}

export function createSupplierPriceSheetItem(payload: {
  sheet_id: string;
  supplier_sku: string;
  supplier_product_name: string;
  product_id?: string | null;
  product_sku?: string | null;
  cost_price?: number | null;
  uom?: string;
  pack_size?: string;
  moq?: number | null;
  lead_time_days?: number | null;
  status?: string;
  action_by?: string;
}) {
  return apiFetch<{ item: SupplierPriceSheetItemRecord }>("/api/supplier-listing/items", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateSupplierPriceSheetItem(
  id: string,
  payload: Partial<{
    product_id: string | null;
    product_sku: string | null;
    supplier_sku: string;
    supplier_product_name: string;
    cost_price: number | null;
    uom: string;
    pack_size: string;
    moq: number | null;
    lead_time_days: number | null;
    status: string;
    action_by: string;
  }>
) {
  return apiFetch<{ item: SupplierPriceSheetItemRecord }>(
    `/api/supplier-listing/items/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function promoteSupplierItemToCatalog(
  id: string,
  payload: {
    sku?: string;
    product_name?: string;
    brand?: string;
    is_salable?: boolean;
  } = {}
) {
  return apiFetch<{ item: SupplierPriceSheetItemRecord; product: CatalogProductRecord }>(
    `/api/supplier-listing/items/${encodeURIComponent(id)}/promote`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteSupplierPriceSheetItem(id: string) {
  return apiFetch<{ deleted: boolean; id: string }>(
    `/api/supplier-listing/items/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export interface NonSalesDoItem {
  sku: string;
  product_name: string;
  qty: number;
  delivered_qty?: number;
  returned_qty?: number;
  uom: string;
  unit_price?: number;
  total_price?: number;
  pack_size?: string;
  image_url?: string;
}

export interface NonSalesBillParticular {
  party_type: "HSG Global" | "Recipient" | "3rd Party" | "Company";
  party_source: "supplier" | "buyer" | "custom";
  company_code: string;
  party_name: string;
  particulars: string;
  share_pct: number | null;
  amount: number | null;
  ref_number: string;
}

export interface OrderNonSalesRecord {
  id: string;
  do_number: string;
  purpose: string;
  sov_number: string;
  status: string;
  fulfillment_type?: string;
  appointment_at?: number | null;
  recipient_name: string;
  recipient_phone: string;
  delivery_address: string;
  postal_code: string;
  delivery_instruction: string;
  remark: string;
  items: NonSalesDoItem[];
  is_chargeable: boolean;
  charge_split_mode: "single" | "split";
  bill_to: string;
  bill_particulars: NonSalesBillParticular[];
  do_snapshot_url: string;
  picker_name: string;
  picked_at: number | null;
  picking_proof_url: string;
  driver_name: string;
  delivered_at: number | null;
  delivery_proof_url: string;
  logs: Array<{
    action: string;
    actionBy: string;
    remark?: string;
    timestamp: number;
    photoUrl?: string;
  }>;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export function fetchNonSalesDos(params: { status?: string; search?: string } = {}) {
  const qs = new URLSearchParams();
  if (params.status && params.status !== "All") qs.set("status", params.status);
  if (params.search?.trim()) qs.set("search", params.search.trim());
  const q = qs.toString();
  return apiFetch<{ items: OrderNonSalesRecord[] }>(`/api/orders/non-sales${q ? `?${q}` : ""}`);
}

export function createNonSalesDo(payload: {
  purpose: string;
  sov_number?: string;
  recipient_name: string;
  recipient_phone?: string;
  delivery_address: string;
  postal_code?: string;
  delivery_instruction?: string;
  remark?: string;
  items: NonSalesDoItem[];
  is_chargeable: boolean;
  charge_split_mode: "single" | "split";
  bill_to?: string;
  bill_particulars?: NonSalesBillParticular[];
  created_by?: string;
}) {
  return apiFetch<{ item: OrderNonSalesRecord }>("/api/orders/non-sales", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateNonSalesDo(
  id: string,
  payload: Partial<{
    purpose: string;
    sov_number: string;
    recipient_name: string;
    recipient_phone: string;
    delivery_address: string;
    postal_code: string;
    delivery_instruction: string;
    remark: string;
    items: NonSalesDoItem[];
    is_chargeable: boolean;
    charge_split_mode: "single" | "split";
    bill_to: string;
    bill_particulars: NonSalesBillParticular[];
    updated_by: string;
  }>
) {
  return apiFetch<{ item: OrderNonSalesRecord }>(
    `/api/orders/non-sales/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function uploadNonSalesDoSnapshot(id: string, imageBase64: string) {
  return apiFetch<{ do_snapshot_url: string; item: OrderNonSalesRecord }>(
    `/api/orders/non-sales/${encodeURIComponent(id)}/snapshot`,
    {
      method: "POST",
      body: JSON.stringify({ image_base64: imageBase64 }),
    }
  );
}

export function cancelNonSalesDo(id: string, actionBy?: string) {
  return apiFetch<{ item: OrderNonSalesRecord }>(
    `/api/orders/non-sales/${encodeURIComponent(id)}/cancel`,
    {
      method: "POST",
      body: JSON.stringify({ action_by: actionBy || "Admin" }),
    }
  );
}

export function deleteNonSalesDo(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/orders/non-sales/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export type B2BFlowMode = "finance_first" | "final_to_finance";
export type PrintDocSlot = "DO" | "INV" | "PO";

export interface B2BPrintRule {
  id: string;
  buyer_ids: string[];
  sequence: PrintDocSlot[];
}

export interface B2BPrintConfig {
  enabled: boolean;
  print_mark_first_do: boolean;
  default_sequence: PrintDocSlot[];
  buyer_rules: B2BPrintRule[];
}

export interface OrdersSettingRecord {
  id: string;
  b2b_flow_mode: B2BFlowMode;
  b2b_print_config?: B2BPrintConfig;
  logs?: Array<{
    from: string;
    to: string;
    changedBy: string;
    role?: string;
    timestamp: number;
  }>;
  updated_by: string;
  updated_at: number;
}

export function fetchOrdersSetting() {
  return apiFetch<{ setting: OrdersSettingRecord }>("/api/orders/trade/settings");
}

export function updateOrdersSetting(payload: {
  b2b_flow_mode: B2BFlowMode;
  current_password: string;
}) {
  return apiFetch<{ setting: OrdersSettingRecord }>("/api/orders/trade/settings", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function updateB2bPrintSettings(b2b_print_config: B2BPrintConfig) {
  return apiFetch<{ setting: OrdersSettingRecord }>("/api/orders/trade/print-settings", {
    method: "PATCH",
    body: JSON.stringify({ b2b_print_config }),
  });
}

export type DocumentCategory =
  | "my_document"
  | "company"
  | "personal"
  | "buyer"
  | "supplier";

export interface DocumentRecord {
  id: string;
  category: DocumentCategory;
  file_name: string;
  description: string;
  physical_location?: string;
  buyer_id: string | null;
  supplier_id: string | null;
  staff_name: string | null;
  allowed_roles: string[];
  allowed_user_ids: string[];
  r2_key: string;
  file_size: number;
  uploaded_by: string;
  is_locked?: boolean;
  file_hash?: string;
  doc_number?: string;
  created_at: number;
  updated_at: number;
}

export function fetchDocuments(category?: DocumentCategory | "all") {
  const qs =
    category && category !== "all"
      ? `?category=${encodeURIComponent(category)}`
      : "";
  return apiFetch<{ documents: DocumentRecord[] }>(`/api/documents${qs}`);
}

export function fetchNextLetterheadNumber() {
  return apiFetch<{ next_number: number; doc_number: string }>(
    "/api/documents/letterhead/next-number"
  );
}

export function allocateLetterheadNumber() {
  return apiFetch<{ number: number; doc_number: string; next_number: number }>(
    "/api/documents/letterhead/allocate",
    { method: "POST" }
  );
}

export function extractLetterheadPdfHtml(pdf_base64: string) {
  return apiFetch<{ html: string }>("/api/documents/letterhead/extract-pdf", {
    method: "POST",
    body: JSON.stringify({ pdf_base64 }),
  });
}

export interface PublicApiKeyRecord {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  is_active: boolean;
  request_count: number;
  last_used_at: number | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export function fetchPublicApiKeys() {
  return apiFetch<{ keys: PublicApiKeyRecord[] }>("/api/public-keys");
}

export function createPublicApiKey(payload: { name: string; scopes: string[] }) {
  return apiFetch<{ key: PublicApiKeyRecord; raw_key: string }>("/api/public-keys", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updatePublicApiKey(
  id: string,
  payload: { name?: string; scopes?: string[]; is_active?: boolean }
) {
  return apiFetch<{ key: PublicApiKeyRecord }>(
    `/api/public-keys/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deletePublicApiKey(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/public-keys/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function uploadDocument(formData: FormData): Promise<{
  document: DocumentRecord;
}> {
  const token = getAuthToken();
  const sessionId = getOrCreateSessionId();
  const res = await fetch(`${API_BASE}/api/documents`, {
    method: "POST",
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "X-Session-ID": sessionId,
    },
    body: formData,
  });
  const data = (await res.json().catch(() => ({}))) as {
    document?: DocumentRecord;
    error?: string;
  };
  if (!res.ok || !data.document) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return { document: data.document };
}

export async function uploadDocumentMultipart(params: {
  file: File;
  category: string;
  file_name: string;
  description?: string;
  physical_location?: string;
  buyer_id?: string | null;
  supplier_id?: string | null;
  staff_name?: string | null;
  allowed_roles?: string[];
  allowed_user_ids?: string[];
}): Promise<{ document: DocumentRecord }> {
  const token = getAuthToken();
  const sessionId = getOrCreateSessionId();
  const startRes = await apiFetch<{ id: string; key: string; upload_id: string }>(
    "/api/documents/multipart/start",
    {
      method: "POST",
      body: JSON.stringify({
        category: params.category,
        file_name: params.file.name,
        file_size: params.file.size,
        content_type: params.file.type,
      }),
    }
  );

  const CHUNK_SIZE = 10 * 1024 * 1024; // 10 MB chunks
  const parts: Array<{ partNumber: number; etag: string }> = [];
  let partNumber = 1;
  for (let offset = 0; offset < params.file.size; offset += CHUNK_SIZE) {
    const chunk = params.file.slice(offset, offset + CHUNK_SIZE);
    const qs = new URLSearchParams({
      key: startRes.key,
      upload_id: startRes.upload_id,
      part_number: String(partNumber),
    });
    const partRes = await fetch(`${API_BASE}/api/documents/multipart/part?${qs.toString()}`, {
      method: "PUT",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        "X-Session-ID": sessionId,
      },
      body: chunk,
    });
    const partData = (await partRes.json().catch(() => ({}))) as {
      partNumber?: number;
      etag?: string;
      error?: string;
    };
    if (!partRes.ok || !partData.etag) {
      throw new Error(partData.error || `Part ${partNumber} failed (HTTP ${partRes.status})`);
    }
    parts.push({ partNumber: partData.partNumber || partNumber, etag: partData.etag });
    partNumber += 1;
  }

  return apiFetch<{ document: DocumentRecord }>("/api/documents/multipart/complete", {
    method: "POST",
    body: JSON.stringify({
      id: startRes.id,
      key: startRes.key,
      upload_id: startRes.upload_id,
      parts,
      category: params.category,
      file_name: params.file_name,
      file_size: params.file.size,
      description: params.description || "",
      physical_location: params.physical_location || "",
      buyer_id: params.buyer_id || null,
      supplier_id: params.supplier_id || null,
      staff_name: params.staff_name || null,
      allowed_roles: params.allowed_roles || [],
      allowed_user_ids: params.allowed_user_ids || [],
    }),
  });
}

export function updateDocument(
  id: string,
  payload: {
    file_name?: string;
    description?: string;
    physical_location?: string;
    buyer_id?: string | null;
    supplier_id?: string | null;
    staff_name?: string | null;
    allowed_roles?: string[];
    allowed_user_ids?: string[];
  }
) {
  return apiFetch<{ document: DocumentRecord }>(
    `/api/documents/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteDocument(id: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/documents/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    }
  );
}

export interface OpenDropItem {
  id: string;
  kind: "file" | "text";
  file_name: string | null;
  mime_type: string;
  file_size: number;
  r2_key: string | null;
  text_content: string | null;
  uploaded_by: string;
  created_at: number;
  expires_at: number;
}

export function fetchOpenDropItems() {
  return apiFetch<{ items: OpenDropItem[] }>("/api/documents/open-drop");
}

export async function uploadOpenDropFile(file: File): Promise<{ item: OpenDropItem }> {
  const token = getAuthToken();
  const formData = new FormData();
  formData.append("file", file);
  formData.append("file_name", file.name || `pasted-${Date.now()}.png`);
  const res = await fetch(`${API_BASE}/api/documents/open-drop`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      (data as { error?: string })?.error || `Upload failed (${res.status})`
    );
  }
  return data as { item: OpenDropItem };
}

export function uploadOpenDropText(textContent: string) {
  return apiFetch<{ item: OpenDropItem }>("/api/documents/open-drop", {
    method: "POST",
    body: JSON.stringify({ text_content: textContent }),
  });
}

export function assignOpenDropItem(
  id: string,
  payload: {
    category: DocumentCategory;
    file_name?: string;
    description?: string;
    physical_location?: string;
    buyer_id?: string | null;
    supplier_id?: string | null;
    staff_name?: string | null;
    allowed_roles?: string[];
    allowed_user_ids?: string[];
  }
) {
  return apiFetch<{ document: DocumentRecord }>(
    `/api/documents/open-drop/${encodeURIComponent(id)}/assign`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteOpenDropItem(id: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/documents/open-drop/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
    }
  );
}

export async function fetchOpenDropFileBlobUrl(id: string): Promise<string> {
  const token = getAuthToken();
  const res = await fetch(
    `${API_BASE}/api/documents/open-drop/${encodeURIComponent(id)}/file`,
    {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(
      (err as { error?: string })?.error || `Failed to load file (${res.status})`
    );
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function fetchDocumentPdfBlobUrl(id: string): Promise<string> {
  const token = getAuthToken();
  const sessionId = getOrCreateSessionId();
  const res = await fetch(
    `${API_BASE}/api/documents/${encodeURIComponent(id)}/file`,
    {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        "X-Session-ID": sessionId,
      },
    }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

// ─── TikTok Orders & Settings ───────────────────────────────────────────────

export interface TiktokShop {
  id: string;
  name: string;
  seller_id: string;
  sync_start_date: number | null;
  buyer_id?: string;
  buyer_name?: string;
}

export interface TiktokOrderItem {
  product_name?: string;
  sku_name?: string;
  seller_sku?: string;
  sku_image?: string;
  quantity?: number;
  sale_price?: string;
  currency?: string;
}

export interface TiktokRecoveryItem {
  sku: string;
  product_name: string;
  qty: number;
  uom: string;
  deduct_stock?: boolean;
}

export interface TiktokRecoveryJob {
  id: string;
  order_id: string;
  status: "Pending" | "Completed" | string;
  recipient_name: string;
  recipient_phone?: string;
  delivery_address: string;
  postal_code?: string;
  client_availability?: string;
  remark?: string;
  deliver_items: TiktokRecoveryItem[];
  collect_items: TiktokRecoveryItem[];
  created_by?: string;
  created_at?: number;
  updated_at?: number;
  completed_by?: string;
  completed_at?: number;
  proof_photo?: string;
}

export interface TiktokOrderRecord {
  id: string;
  shop_id: string;
  shop_name: string;
  create_time: number;
  actual_status: string;
  system_status: string;
  tab: "pending" | "awaiting_collection" | "in_transit" | "complete" | "cancel";
  recipient_name: string;
  shipping_provider: string;
  tracking_number: string;
  total_amount: string;
  currency: string;
  items: TiktokOrderItem[];
  packed_by: string;
  packed_at: number;
  proof_photo: string;
  before_pack_photo: string;
  is_printed: boolean;
  issues: Array<{
    id?: string;
    title?: string;
    note?: string;
    done?: boolean;
    reported_by?: string;
    reported_at?: number;
    updated_by?: string;
    updated_at?: number;
  }>;
  logs?: Array<{ action?: string; actionBy?: string; remark?: string; timestamp?: number; photoUrl?: string }>;
  problem_report: {
    reason?: string;
    remark?: string;
    do_number?: string;
    reported_at?: number;
    reported_by?: string;
  } | null;
  recovery_jobs?: TiktokRecoveryJob[];
}

export interface TiktokOrdersResponse {
  orders: TiktokOrderRecord[];
  total: number;
  page: number;
  limit: number;
  range_start: number | null;
  range_end: number | null;
}

export interface TiktokSettingsRecord {
  id: string;
  sync_interval: string;
  sync_working_days: string;
  sync_time_from: string;
  sync_time_to: string;
  awb_print_scale: number;
  webhook_auto_awb: boolean;
  updated_at?: number;
}

export interface TiktokSettingsResponse {
  settings: TiktokSettingsRecord;
  shops: Array<{
    id: string;
    name: string;
    seller_id: string;
    sync_start_date: number | null;
    updated_at: number | null;
    buyer_id?: string;
    buyer_name?: string;
  }>;
  terminals: Array<{
    ip: string;
    name: string;
    allowed_pages?: string;
    created_at?: number;
  }>;
}

export function fetchTiktokShops() {
  return apiFetch<{ shops: TiktokShop[] }>("/api/orders/retail-tiktok/shops");
}

export function fetchTiktokOrders(params: {
  tab:
    | "pending"
    | "awaiting_collection"
    | "in_transit"
    | "complete"
    | "complete_with_issue"
    | "cancel"
    | "all";
  shop_id: string;
  search?: string;
  page?: number;
  limit?: number;
  range_start?: number;
  range_end?: number;
}) {
  const qs = new URLSearchParams({
    tab: params.tab,
    shop_id: params.shop_id || "all",
    page: String(params.page || 1),
    limit: String(params.limit || 50),
  });
  if (params.search) qs.set("search", params.search);
  if (params.range_start) qs.set("range_start", String(params.range_start));
  if (params.range_end) qs.set("range_end", String(params.range_end));
  return apiFetch<TiktokOrdersResponse>(`/api/orders/retail-tiktok/orders?${qs.toString()}`);
}

export function reportTiktokOrderProblem(
  orderId: string,
  payload: {
    mode?: "add" | "edit" | "delete";
    issue_id?: string;
    reason?: string;
    remark?: string;
    reported_by: string;
  }
) {
  return apiFetch<{ ok: boolean; order: TiktokOrderRecord | null }>(
    `/api/orders/retail-tiktok/orders/${encodeURIComponent(orderId)}/report-problem`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function ocrTiktokAwbImage(imageBase64: string, mimeType = "image/png") {
  return apiFetch<{
    recipient_name: string;
    delivery_address: string;
    postal_code: string;
  }>("/api/orders/retail-tiktok/awb-ocr", {
    method: "POST",
    body: JSON.stringify({ image_base64: imageBase64, mime_type: mimeType }),
  });
}

export function sendTiktokRecoveryJobToPrinter(
  orderId: string,
  jobId: string,
  pdfBase64: string,
  actor?: string
) {
  return apiFetch<{ ok: boolean; key: string }>(
    `/api/orders/retail-tiktok/orders/${encodeURIComponent(orderId)}/recovery-jobs/${encodeURIComponent(jobId)}/send-to-printer`,
    {
      method: "POST",
      body: JSON.stringify({ pdf_base64: pdfBase64, actor: actor || "Admin" }),
    }
  );
}

export function manageTiktokRecoveryJob(
  orderId: string,
  payload: {
    mode: "add" | "edit" | "delete" | "complete";
    job_id?: string;
    recipient_name?: string;
    recipient_phone?: string;
    delivery_address?: string;
    postal_code?: string;
    client_availability?: string;
    remark?: string;
    deliver_items?: TiktokRecoveryItem[];
    collect_items?: TiktokRecoveryItem[];
    actor?: string;
    created_by?: string;
  }
) {
  return apiFetch<{ ok: boolean; job: TiktokRecoveryJob | null; order: TiktokOrderRecord | null }>(
    `/api/orders/retail-tiktok/orders/${encodeURIComponent(orderId)}/recovery-jobs`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function fetchTiktokSettings() {
  return apiFetch<TiktokSettingsResponse>("/api/orders/retail-tiktok/settings");
}

export function updateTiktokShopBuyer(
  shopId: string,
  payload: { buyer_id: string; buyer_name: string }
) {
  return apiFetch<{ ok: boolean; id: string; buyer_id: string; buyer_name: string }>(
    `/api/orders/retail-tiktok/shops/${encodeURIComponent(shopId)}/buyer`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export interface TiktokTerminalRecord {
  ip: string;
  name: string;
  pin?: string;
  allowed_pages?: string;
  created_at?: number | string | null;
}

export function fetchTiktokTerminals() {
  return apiFetch<{ terminals: TiktokTerminalRecord[] }>("/api/orders/retail-tiktok/terminals");
}

export function createTiktokTerminal(payload: {
  ip: string;
  name: string;
  pin: string;
  allowed_pages: string[];
}) {
  return apiFetch<{ ok: boolean; terminal: TiktokTerminalRecord }>("/api/orders/retail-tiktok/terminals", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateTiktokTerminal(
  ip: string,
  payload: {
    name: string;
    pin: string;
    allowed_pages: string[];
  }
) {
  return apiFetch<{ ok: boolean; terminal: TiktokTerminalRecord }>(
    `/api/orders/retail-tiktok/terminals/${encodeURIComponent(ip)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteTiktokTerminal(ip: string) {
  return apiFetch<{ ok: boolean }>(`/api/orders/retail-tiktok/terminals/${encodeURIComponent(ip)}`, {
    method: "DELETE",
  });
}

export function updateTiktokSettings(payload: Partial<TiktokSettingsRecord>) {
  return apiFetch<{ ok: boolean; settings: TiktokSettingsRecord }>(
    "/api/orders/retail-tiktok/settings",
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

// ─── App Version Labels (OP / OT / OA) ──────────────────────────────────────

export interface AppVersionsRecord {
  op_version: string;
  ot_version: string;
  oa_version: string;
  updated_at?: number | null;
}

export function fetchAppVersions() {
  return apiFetch<AppVersionsRecord>("/api/app-versions");
}

export function updateAppVersions(payload: Partial<AppVersionsRecord>) {
  return apiFetch<{ ok: boolean } & AppVersionsRecord>("/api/app-versions", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export interface PanelSyncSettingsRecord {
  sync_interval_minutes: number;
  idle_sleep_minutes: number;
  updated_at?: number | null;
}

export function fetchPanelSyncSettings() {
  return apiFetch<PanelSyncSettingsRecord>("/api/panel-sync-settings");
}

export function updatePanelSyncSettings(payload: {
  sync_interval_minutes: number;
  idle_sleep_minutes: number;
}) {
  return apiFetch<{ ok: boolean } & PanelSyncSettingsRecord>("/api/panel-sync-settings", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function fetchUnderConstruction() {
  return apiFetch<{ live_keys: string[]; updated_at: number | null }>("/api/under-construction");
}

export function updateUnderConstruction(live_keys: string[]) {
  return apiFetch<{ ok: boolean; live_keys: string[] }>("/api/under-construction", {
    method: "PATCH",
    body: JSON.stringify({ live_keys }),
  });
}

export interface CompanyDetailsRecord {
  company_name: string;
  reg_no: string;
  address: string;
  email: string;
  phone: string;
  updated_at?: number | null;
}

export function fetchCompanyDetails() {
  return apiFetch<CompanyDetailsRecord>("/api/company-details");
}

export function updateCompanyDetails(payload: {
  address: string;
  email: string;
  phone: string;
}) {
  return apiFetch<{ ok: boolean } & CompanyDetailsRecord>("/api/company-details", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export async function fetchTiktokAwbBlobUrl(orderId: string): Promise<string> {
  const token = getAuthToken();
  const sessionId = getOrCreateSessionId();
  const res = await fetch(
    `${API_BASE}/api/orders/retail-tiktok/orders/${encodeURIComponent(orderId)}/awb-pdf`,
    {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        "X-Session-ID": sessionId,
      },
    }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to load AWB PDF (HTTP ${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export function generateTiktokOrderAwb(orderId: string) {
  return apiFetch<{
    ok: boolean;
    tracking_number: string;
    order?: TiktokOrderRecord;
  }>(`/api/orders/retail-tiktok/orders/${encodeURIComponent(orderId)}/generate-awb`, {
    method: "POST",
  });
}

export interface ConsignmentSheetRecord {
  id: string;
  name: string;
  buyer_id: string;
  buyer_name: string;
  accepted_outlets: string[];
  status: string;
  logs?: Array<{
    at: number;
    by: string;
    source: "OP" | "OT";
    action: string;
    changes?: string[];
  }>;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface ConsignmentGoodsRecord {
  id: string;
  sheet_id?: string;
  supplier_id: string;
  supplier_name: string;
  buyer_id: string;
  buyer_name: string;
  sku: string;
  barcode: string;
  product_name: string;
  description: string;
  uom: string;
  packing: number;
  unit_price: number;
  assigned_sku?: string;
  image_url?: string;
  accepted_outlet_ids: string[];
  details: Record<string, unknown>;
  status: string;
  logs?: Array<{
    at: number;
    by: string;
    source: "OP" | "OT";
    action: string;
    changes?: string[];
  }>;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface ConsignmentLineItem {
  sku: string;
  buyer_sku?: string;
  barcode?: string;
  product_name: string;
  uom: string;
  qty: number;
  packing?: number;
  remark?: string;
  unit_price?: number;
}

export interface ConsignmentOrderRecord {
  id: string;
  order_type: "CO" | "COR";
  source?: "OP" | "OT";
  doc_number: string;
  gdn_number?: string;
  grtn_number?: string;
  supplier_id?: string;
  supplier_name?: string;
  buyer_id: string;
  buyer_name: string;
  chain_name?: string;
  outlet_id: string | null;
  outlet_name: string;
  delivery_address: string;
  delivery_date: string;
  status: string;
  fulfillment_status?: string;
  driver_name?: string;
  picked_by?: string;
  items: ConsignmentLineItem[];
  ref_document?: {
    do_number?: string;
    gdn_number?: string;
    grtn_number?: string;
    proof_images?: string[];
    fulfillment_status?: string;
    delivered_at?: number;
    driver_name?: string;
    notes?: Array<{ text: string; by: string; at: number }>;
    [key: string]: unknown;
  };
  remark: string;
  logs?: Array<{ action: string; actionBy: string; remark?: string; timestamp: number }>;
  created_by: string;
  confirmed_by?: string;
  confirmed_at?: number | null;
  delivered_at?: number | null;
  created_at: number;
  updated_at: number;
}

export interface ConsignmentInventoryRecord {
  id: string;
  supplier_id?: string;
  supplier_name?: string;
  buyer_id: string;
  buyer_name: string;
  outlet_id: string;
  outlet_name: string;
  delivery_address?: string;
  sku: string;
  buyer_sku?: string;
  barcode?: string;
  product_name: string;
  delivered_qty: number;
  sold_qty: number;
  returned_qty: number;
  balance_qty: number;
  delivery_count?: number;
  last_delivered_at?: number | null;
  first_delivered_at?: number | null;
  updated_at: number;
}

export interface ConsignmentScanSaleItem {
  sku: string;
  buyer_sku?: string;
  barcode?: string;
  product_name: string;
  qty: number;
  unit_price?: number;
  amount: number;
}

export interface ConsignmentScanSaleRecord {
  id: string;
  ss_number: string;
  inv_number: string;
  supplier_id?: string;
  supplier_name?: string;
  buyer_id: string;
  buyer_name: string;
  outlet_id: string | null;
  outlet_name: string;
  period_start?: string;
  period_end?: string;
  sales_period?: string;
  items: ConsignmentScanSaleItem[];
  ss_total: number;
  commission_type: "percent" | "fixed";
  commission_value: number;
  commission_amount: number;
  net_balance: number;
  gst_sr9: number;
  total_invoice: number;
  image_r2_key: string;
  status: string;
  logs?: Array<{
    at: number;
    by: string;
    source: "OP" | "OT";
    action: string;
    changes?: string[];
  }>;
  created_by: string;
  invoiced_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface ConsignmentLedgerRecord {
  id: string;
  supplier_id?: string;
  supplier_name?: string;
  buyer_id: string;
  buyer_name: string;
  outlet_id: string;
  outlet_name: string;
  sku: string;
  buyer_sku?: string;
  product_name: string;
  ref_type?: "CO" | "COR" | "SCAN_SALES" | "ADJUST";
  ref_doc?: string;
  doc_type?: "GDN" | "SS" | "GRTN";
  doc_number?: string;
  qty_change: number;
  balance_after: number;
  remark: string;
  action_by?: string;
  created_by?: string;
  created_at: number;
}

export function fetchConsignmentBuyerListing(buyerId: string) {
  return apiFetch<{
    items: Array<{
      id?: string;
      sku: string;
      buyer_sku?: string;
      product_name?: string;
      uom?: string;
    }>;
  }>(`/api/orders/trade-consignment/buyer-listing/${encodeURIComponent(buyerId)}`);
}

export function fetchConsignmentOrders(orderType?: "CO" | "COR") {
  const qs = orderType ? `?order_type=${orderType}` : "";
  return apiFetch<{ orders: ConsignmentOrderRecord[] }>(`/api/orders/trade-consignment/orders${qs}`);
}

export function createConsignmentOrder(payload: {
  order_type: "CO" | "COR";
  source?: "OP" | "OT";
  confirm_immediately?: boolean;
  supplier_id?: string;
  supplier_name?: string;
  buyer_id: string;
  buyer_name?: string;
  chain_name?: string;
  outlet_id?: string | null;
  outlet_name?: string;
  delivery_address?: string;
  delivery_date?: string;
  remark?: string;
  items: Array<{
    sku: string;
    barcode?: string;
    buyer_sku?: string;
    product_name?: string;
    uom?: string;
    qty: number;
    packing?: number;
    remark?: string;
    unit_price?: number;
  }>;
}) {
  return apiFetch<{ order: ConsignmentOrderRecord }>("/api/orders/trade-consignment/orders", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function completeConsignmentOrder(id: string) {
  return apiFetch<{ order: ConsignmentOrderRecord }>(
    `/api/orders/trade-consignment/orders/${encodeURIComponent(id)}/complete`,
    { method: "POST" }
  );
}

export function revokeConsignmentDo(id: string) {
  return apiFetch<{ order: ConsignmentOrderRecord }>(
    `/api/orders/trade-consignment/orders/${encodeURIComponent(id)}/revoke-do`,
    { method: "POST" }
  );
}

export function addConsignmentOrderNote(id: string, note: string) {
  return apiFetch<{ order: ConsignmentOrderRecord }>(
    `/api/orders/trade-consignment/orders/${encodeURIComponent(id)}/note`,
    {
      method: "POST",
      body: JSON.stringify({ note }),
    }
  );
}

export function updateConsignmentOrder(
  id: string,
  payload: {
    buyer_id?: string;
    buyer_name?: string;
    outlet_id?: string | null;
    outlet_name?: string;
    delivery_address?: string;
    delivery_date?: string;
    remark?: string;
    edit_source?: "OP" | "OT";
    items?: Array<{
      sku: string;
      barcode?: string;
      buyer_sku?: string;
      product_name?: string;
      uom?: string;
      qty: number;
      packing?: number;
      remark?: string;
      unit_price?: number;
    }>;
  }
) {
  return apiFetch<{ order: ConsignmentOrderRecord }>(
    `/api/orders/trade-consignment/orders/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function sendConsignmentOrderToMf(id: string) {
  return apiFetch<{ order: ConsignmentOrderRecord }>(
    `/api/orders/trade-consignment/orders/${encodeURIComponent(id)}/send-to-mf`,
    { method: "POST" }
  );
}

export function generateConsignmentGdn(
  id: string,
  payload: { proof_images: string[]; source?: "OP" | "OT"; actor_name?: string }
) {
  return apiFetch<{ order: ConsignmentOrderRecord }>(
    `/api/orders/trade-consignment/orders/${encodeURIComponent(id)}/generate-gdn`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function revokeConsignmentGdn(id: string) {
  return apiFetch<{ order: ConsignmentOrderRecord }>(
    `/api/orders/trade-consignment/orders/${encodeURIComponent(id)}/revoke-gdn`,
    {
      method: "POST",
      body: JSON.stringify({ source: "OP" }),
    }
  );
}

export function deleteConsignmentOrder(id: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/orders/trade-consignment/orders/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function fetchConsignmentInventory(buyerId?: string) {
  const qs = buyerId ? `?buyer_id=${encodeURIComponent(buyerId)}` : "";
  return apiFetch<{ inventory: ConsignmentInventoryRecord[] }>(
    `/api/orders/trade-consignment/inventory${qs}`
  );
}

export function fetchConsignmentLedger(params: {
  buyer_id?: string;
  outlet_id?: string;
  sku?: string;
}) {
  const sp = new URLSearchParams();
  if (params.buyer_id) sp.set("buyer_id", params.buyer_id);
  if (params.outlet_id) sp.set("outlet_id", params.outlet_id);
  if (params.sku) sp.set("sku", params.sku);
  const qs = sp.toString();
  return apiFetch<{ ledger: ConsignmentLedgerRecord[] }>(
    `/api/orders/trade-consignment/ledger${qs ? `?${qs}` : ""}`
  );
}

export function fetchConsignmentScanSales() {
  return apiFetch<{ scan_sales: ConsignmentScanSaleRecord[] }>(
    "/api/orders/trade-consignment/scan-sales"
  );
}

export function ocrConsignmentScanSales(payload: {
  image_base64: string;
  mime_type: string;
  buyer_id: string;
}) {
  return apiFetch<{
    period_start?: string;
    period_end?: string;
    outlet_name?: string;
    sales_period?: string;
    items: ConsignmentScanSaleItem[];
  }>("/api/orders/trade-consignment/scan-sales/ocr", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function createConsignmentScanSale(payload: {
  supplier_id?: string;
  supplier_name?: string;
  buyer_id: string;
  buyer_name?: string;
  outlet_id?: string | null;
  outlet_name?: string;
  period_start?: string;
  period_end?: string;
  sales_period?: string;
  commission_type?: "percent" | "fixed";
  commission_value?: number;
  items: ConsignmentScanSaleItem[];
  image_base64?: string;
}) {
  return apiFetch<{ scan_sale: ConsignmentScanSaleRecord }>(
    "/api/orders/trade-consignment/scan-sales",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function invoiceConsignmentScanSale(
  id: string,
  payload: { inv_number?: string; commission_type?: "percent" | "fixed"; commission_value?: number }
) {
  return apiFetch<{ scan_sale: ConsignmentScanSaleRecord }>(
    `/api/orders/trade-consignment/scan-sales/${encodeURIComponent(id)}/invoice`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function updateConsignmentScanSale(
  id: string,
  payload: {
    outlet_id?: string | null;
    outlet_name?: string;
    sales_period?: string;
    items: ConsignmentScanSaleItem[];
  }
) {
  return apiFetch<{ scan_sale: ConsignmentScanSaleRecord }>(
    `/api/orders/trade-consignment/scan-sales/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteConsignmentScanSale(id: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/orders/trade-consignment/scan-sales/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function revokeConsignmentInvoice(id: string) {
  return apiFetch<{ scan_sale: ConsignmentScanSaleRecord }>(
    `/api/orders/trade-consignment/scan-sales/${encodeURIComponent(id)}/revoke-invoice`,
    { method: "POST" }
  );
}

export function fetchConsignmentSheets() {
  return apiFetch<{ sheets: ConsignmentSheetRecord[] }>("/api/orders/trade-consignment/sheets");
}

export function createConsignmentSheet(payload: {
  name: string;
  buyer_id: string;
  accepted_outlets?: string[];
}) {
  return apiFetch<{ sheet: ConsignmentSheetRecord }>("/api/orders/trade-consignment/sheets", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateConsignmentSheet(
  id: string,
  payload: Partial<{ name: string; buyer_id: string; accepted_outlets: string[]; status: string }>
) {
  return apiFetch<{ sheet: ConsignmentSheetRecord }>(
    `/api/orders/trade-consignment/sheets/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteConsignmentSheet(id: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/orders/trade-consignment/sheets/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function fetchConsignmentGoods(params?: {
  sheet_id?: string;
  supplier_id?: string;
  buyer_id?: string;
}) {
  const qs = new URLSearchParams();
  if (params?.sheet_id) qs.set("sheet_id", params.sheet_id);
  if (params?.supplier_id) qs.set("supplier_id", params.supplier_id);
  if (params?.buyer_id) qs.set("buyer_id", params.buyer_id);
  const q = qs.toString();
  return apiFetch<{ goods: ConsignmentGoodsRecord[] }>(
    `/api/orders/trade-consignment/goods${q ? `?${q}` : ""}`
  );
}

export function createConsignmentGoods(payload: {
  sheet_id?: string;
  supplier_id?: string;
  buyer_id: string;
  accepted_outlet_ids?: string[];
  items: Array<{
    sheet_id?: string;
    supplier_id?: string;
    sku: string;
    barcode?: string;
    product_name: string;
    description?: string;
    uom?: string;
    packing?: number;
    unit_price?: number;
    assigned_sku?: string;
    image_url?: string;
    accepted_outlet_ids?: string[];
    details?: Record<string, unknown>;
  }>;
}) {
  return apiFetch<{ goods: ConsignmentGoodsRecord[] }>("/api/orders/trade-consignment/goods", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateConsignmentGoods(
  id: string,
  payload: Partial<ConsignmentGoodsRecord> & { source?: "OP" | "OT" }
) {
  return apiFetch<{ goods: ConsignmentGoodsRecord }>(
    `/api/orders/trade-consignment/goods/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteConsignmentGoods(id: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/orders/trade-consignment/goods/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function confirmConsignmentOrder(id: string) {
  return apiFetch<{ order: ConsignmentOrderRecord }>(
    `/api/orders/trade-consignment/orders/${encodeURIComponent(id)}/confirm`,
    { method: "POST" }
  );
}

// ─── Consignment Done ───

export interface TiktokSkuMappingItem {
  sku: string;
  name: string;
  qty: number;
}

export interface TiktokSkuMappingRecord {
  id: string;
  seller_sku: string;
  tiktok_product_name: string;
  shop_id: string;
  shop_name: string;
  items: TiktokSkuMappingItem[];
  is_assigned: boolean;
  updated_at?: number | null;
  updated_by?: string | null;
}

export function editTiktokOrderSellerSku(
  orderId: string,
  payload: {
    edits: Array<{ index: number; seller_sku: string }>;
    apply_same_product?: boolean;
    updated_by?: string;
  }
) {
  return apiFetch<{
    ok: boolean;
    bulk_updated_count: number;
    order: TiktokOrderRecord | null;
  }>(`/api/orders/retail-tiktok/orders/${encodeURIComponent(orderId)}/edit-seller-sku`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchTiktokSkuMappings(month?: string) {
  const qs = month ? `?month=${encodeURIComponent(month)}` : "";
  return apiFetch<{ mappings: TiktokSkuMappingRecord[] }>(`/api/orders/retail-tiktok/sku-mappings${qs}`);
}

export function saveTiktokSkuMapping(payload: {
  seller_sku: string;
  tiktok_product_name: string;
  shop_id: string;
  shop_name: string;
  items: TiktokSkuMappingItem[];
  updated_by?: string;
}) {
  return apiFetch<{ ok: boolean; mapping: TiktokSkuMappingRecord }>(
    "/api/orders/retail-tiktok/sku-mappings",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteTiktokSkuMapping(id: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/orders/retail-tiktok/sku-mappings/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

// ─── Unified Tax Invoices ───────────────────────────────────────────────────

export interface TaxInvoiceRefDoc {
  kind: string;
  label: string;
  doc_number?: string;
  ref_id: string;
  doc_type?: string;
  file_url?: string;
}

export interface TaxInvoiceRecord {
  id: string;
  million_inv_number: string;
  source: string;
  company_code: string;
  status: string;
  inv_date: number;
  due_date: number;
  buyer_id: string;
  bill_to: string;
  billing_address: string;
  payment_terms_days: number;
  items: Array<{
    sku: string;
    product_name: string;
    qty: number;
    uom?: string;
    packing?: number;
    unit_price: number;
    tax_type?: string;
  }>;
  subtotal: number;
  gst_amount: number;
  grand_total: number;
  created_by: string;
  logs: Array<{
    action: string;
    actionBy?: string;
    remark?: string;
    timestamp: number;
  }>;
  created_at: number;
  updated_at: number;
  display_number?: string;
  ref_docs?: TaxInvoiceRefDoc[];
}

export function fetchTaxInvoicesList(params?: { source?: string; million_status?: string }) {
  const qs = new URLSearchParams();
  if (params?.source && params.source !== "All") qs.set("source", params.source);
  if (params?.million_status) qs.set("million_status", params.million_status);
  const q = qs.toString();
  return apiFetch<{ invoices: TaxInvoiceRecord[] }>(`/api/invoices${q ? `?${q}` : ""}`);
}

export function updateTaxInvoiceNumber(id: string, million_inv_number: string) {
  return apiFetch<{ invoice: TaxInvoiceRecord }>(`/api/invoices/${encodeURIComponent(id)}/million`, {
    method: "PATCH",
    body: JSON.stringify({ million_inv_number }),
  });
}

export function markTaxInvoicePaid(id: string, status = "Paid") {
  return apiFetch<{ invoice: TaxInvoiceRecord }>(`/api/invoices/${encodeURIComponent(id)}/status`, {
    method: "PATCH",
    body: JSON.stringify({ status }),
  });
}

export function fetchOrderByDocNumber(docNumber: string) {
  return apiFetch<{ order: OrderRecord }>(`/api/invoices/ref-order/${encodeURIComponent(docNumber)}`);
}

export function fetchTiktokOutputById(id: string) {
  return apiFetch<{ record: Record<string, unknown> }>(
    `/api/invoices/ref-tiktok-output/${encodeURIComponent(id)}`
  );
}

// ─── Sign & Stamp ────────────────────────────────────────────────────────────

export interface PersonalSignatureRecord {
  id: string;
  owner_user_id: string;
  owner_name: string;
  label: string;
  image_url: string;
  r2_key: string;
  created_at: number;
  updated_at: number;
  grants?: SignatureGrantRecord[];
}

export interface SignatureGrantRecord {
  id: string;
  signature_id: string;
  owner_user_id: string;
  grantee_user_id: string;
  grantee_name: string;
  max_uses: number;
  used_count: number;
  created_at: number;
  updated_at: number;
}

export interface DelegatedSignatureOption {
  grant_id: string;
  signature_id: string;
  owner_user_id: string;
  owner_name: string;
  label: string;
  image_url: string;
  max_uses: number;
  used_count: number;
  remaining_uses: number;
}

export interface CompanyStampRecord {
  id: string;
  label: string;
  image_url: string;
  r2_key: string;
  uploaded_by: string;
  created_at: number;
  updated_at: number;
}

export interface SignStampLogRecord {
  id: string;
  kind: "signature" | "stamp";
  asset_id: string;
  asset_label: string;
  owner_user_id: string;
  used_by_user_id: string;
  used_by_name: string;
  document_title: string;
  file_url: string;
  r2_key: string;
  created_at: number;
}

export function fetchSignStampAvailable() {
  return apiFetch<{
    own_signatures: PersonalSignatureRecord[];
    delegated_signatures: DelegatedSignatureOption[];
    company_stamps: CompanyStampRecord[];
    can_use_stamps: boolean;
    is_admin: boolean;
  }>("/api/sign-stamp/available");
}

export function fetchMySignatures() {
  return apiFetch<{
    signatures: PersonalSignatureRecord[];
    logs: SignStampLogRecord[];
    users: Array<{ id: string; name: string; email: string; role: string }>;
  }>("/api/sign-stamp/my-signatures");
}

export function uploadMySignature(formData: FormData) {
  return apiFetch<{ signature: PersonalSignatureRecord }>("/api/sign-stamp/my-signatures", {
    method: "POST",
    body: formData,
  });
}

export function deleteMySignature(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/sign-stamp/my-signatures/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function upsertSignatureGrant(payload: {
  signature_id: string;
  grantee_user_id: string;
  max_uses: number;
}) {
  return apiFetch<{ grant: SignatureGrantRecord }>("/api/sign-stamp/grants", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function revokeSignatureGrant(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/sign-stamp/grants/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function fetchCompanyStamps() {
  return apiFetch<{
    stamps: CompanyStampRecord[];
    logs: SignStampLogRecord[];
  }>("/api/sign-stamp/company-stamps");
}

export function uploadCompanyStamp(formData: FormData) {
  return apiFetch<{ stamp: CompanyStampRecord }>("/api/sign-stamp/company-stamps", {
    method: "POST",
    body: formData,
  });
}

export function deleteCompanyStamp(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/sign-stamp/company-stamps/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function submitSignedDocument(formData: FormData) {
  return apiFetch<{
    ok: boolean;
    document: Record<string, unknown>;
    file_url: string;
    file_name: string;
  }>("/api/sign-stamp/submit", {
    method: "POST",
    body: formData,
  });
}

// ============================================================================
// Trade Campaigns
// ============================================================================

export interface TradeCampaignItem {
  buyer_sheet_item_id: string;
  sheet_id: string;
  sheet_name?: string;
  buyer_id: string;
  buyer_sku: string;
  product_sku: string;
  product_name: string;
  normal_rsp: number | null;
  promo_rsp: number | null;
  placement: string;
  notes?: string;
}

export interface TradeCampaignDocument {
  document_id: string;
  file_name: string;
  doc_label: string;
  buyer_id: string | null;
  file_size: number;
  uploaded_by: string;
  uploaded_at: number;
}

export interface TradeCampaignInvoice {
  invoice_id: string;
  inv_number: string;
  million_inv_number?: string;
  invoice_status?: string;
  recipient_type: "Buyer" | "Supplier" | "Custom";
  recipient_id: string;
  company_code: string;
  bill_to: string;
  amount: number;
  tax_type: string;
  grand_total: number;
  description: string;
  created_by: string;
  created_at: number;
}

export interface TradeCampaignLogEntry {
  action: string;
  actor: string;
  detail?: string;
  timestamp: number;
}

export interface TradeCampaignRecord {
  id: string;
  name: string;
  description: string;
  campaign_type: string;
  buyer_ids: string[];
  supplier_ids: string[];
  start_date: string;
  end_date: string;
  fee_type: string;
  fee_amount: number;
  items: TradeCampaignItem[];
  documents: TradeCampaignDocument[];
  invoices: TradeCampaignInvoice[];
  logs?: TradeCampaignLogEntry[];
  created_by: string;
  updated_by: string;
  created_at: number;
  updated_at: number;
}

export interface EligibleCampaignItem {
  buyer_sheet_item_id: string;
  sheet_id: string;
  sheet_name: string;
  buyer_id: string;
  buyer_name: string;
  buyer_sku: string;
  product_sku: string;
  product_name: string;
  normal_rsp: number | null;
  buyer_price: number | null;
  uom: string;
  pack_size: string;
}

export function fetchTradeCampaigns(params?: { active_only?: boolean; buyer_id?: string }) {
  const qs = new URLSearchParams();
  if (params?.active_only) qs.set("active_only", "true");
  if (params?.buyer_id) qs.set("buyer_id", params.buyer_id);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return apiFetch<{ campaigns: TradeCampaignRecord[]; today_sg: string }>(
    `/api/trade-campaigns${suffix}`
  );
}

export function fetchEligibleCampaignItems(buyerIds: string[], supplierIds: string[]) {
  const qs = new URLSearchParams();
  if (buyerIds.length > 0) qs.set("buyer_ids", buyerIds.join(","));
  if (supplierIds.length > 0) qs.set("supplier_ids", supplierIds.join(","));
  return apiFetch<{ items: EligibleCampaignItem[] }>(
    `/api/trade-campaigns/eligible-items?${qs.toString()}`
  );
}

export function createTradeCampaign(payload: {
  name: string;
  description?: string;
  campaign_type: string;
  buyer_ids: string[];
  supplier_ids?: string[];
  start_date: string;
  end_date: string;
  fee_type: string;
  fee_amount?: number;
  items: TradeCampaignItem[];
}) {
  return apiFetch<{ campaign: TradeCampaignRecord }>("/api/trade-campaigns", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateTradeCampaign(
  id: string,
  payload: Partial<{
    name: string;
    description: string;
    campaign_type: string;
    buyer_ids: string[];
    supplier_ids: string[];
    start_date: string;
    end_date: string;
    fee_type: string;
    fee_amount: number;
    items: TradeCampaignItem[];
  }>
) {
  return apiFetch<{ campaign: TradeCampaignRecord }>(
    `/api/trade-campaigns/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteTradeCampaign(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/trade-campaigns/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function uploadTradeCampaignDocument(id: string, formData: FormData) {
  return apiFetch<{ document: TradeCampaignDocument; campaign: TradeCampaignRecord }>(
    `/api/trade-campaigns/${encodeURIComponent(id)}/documents`,
    {
      method: "POST",
      body: formData,
    }
  );
}

export function deleteTradeCampaignDocument(id: string, docId: string) {
  return apiFetch<{ ok: boolean; campaign: TradeCampaignRecord }>(
    `/api/trade-campaigns/${encodeURIComponent(id)}/documents/${encodeURIComponent(docId)}`,
    {
      method: "DELETE",
    }
  );
}

export function createTradeCampaignInvoice(
  id: string,
  payload: {
    recipient_type: "Buyer" | "Supplier" | "Custom";
    recipient_id?: string;
    company_code?: string;
    bill_to?: string;
    billing_address?: string;
    amount: number;
    tax_type?: string;
    description?: string;
    inv_date?: number;
  }
) {
  return apiFetch<{
    invoice: TradeCampaignInvoice;
    tax_invoice: TaxInvoiceRecord;
    campaign: TradeCampaignRecord;
  }>(`/api/trade-campaigns/${encodeURIComponent(id)}/invoices`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

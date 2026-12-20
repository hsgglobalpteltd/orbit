import { getIdbTableRows, writeIdbTableRows } from "../../shared/lib/offlineSync";

const TRADE_DB_NAME = "orbit_trade_db";

async function idbCacheFirstFetch<T>(
  key: string,
  fetcher: () => Promise<T>,
  onBackgroundUpdate?: (fresh: T) => void
): Promise<T> {
  const rows = await getIdbTableRows<T>(TRADE_DB_NAME, key);
  if (rows.length > 0) {
    const cached = rows[0];
    if (typeof navigator === "undefined" || navigator.onLine) {
      const prevJson = JSON.stringify(cached);
      fetcher()
        .then((fresh) => {
          void writeIdbTableRows(TRADE_DB_NAME, key, [fresh]);
          if (onBackgroundUpdate && JSON.stringify(fresh) !== prevJson) {
            onBackgroundUpdate(fresh);
          }
        })
        .catch(() => {});
    }
    return cached;
  }
  const fresh = await fetcher();
  await writeIdbTableRows(TRADE_DB_NAME, key, [fresh]);
  return fresh;
}

const WORKER_URL = import.meta.env.DEV
  ? ""
  : "https://orbit.hsgglobalpteltd.workers.dev";

export interface PortalProduct {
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
  description: string;
  shelf_life: string;
  storage_condition: string;
}

export interface PortalBuyerAddress {
  id: string;
  buyer_id: string;
  chain_id: string | null;
  location_type: string;
  outlet_id: string;
  location_name: string;
  address_type: string;
  address: string;
  postal_code: string;
  lat_lng: string;
}

export interface PortalBuyerContact {
  id: string;
  buyer_id: string;
  address_id: string | null;
  contact_name: string;
  role: string;
  description: string;
  phone: string;
  email: string;
  portal_status?: string;
  portal_requested_at?: string | null;
  portal_approved_at?: string | null;
}

export interface PortalPriceItem {
  sku: string;
  buyer_sku: string;
  product_name: string;
  buyer_price: number | null;
  promo_price: number | null;
  market_price?: number | null;
  listing_type?: string;
  uom: string;
  pack_size: string;
}

export interface VerifiedBuyerSession {
  status: "verified";
  portal_access_level: "basic" | "approved";
  portal_status: string;
  scoped_address_id: string | null;
  price_sheet_name: string | null;
  buyer: {
    id: string;
    company_code: string;
    buyer_name: string;
    channel: string;
    payment_terms_days?: number;
  };
  contact: PortalBuyerContact;
  chains: Array<{ id: string; chain_name: string }>;
  addresses: PortalBuyerAddress[];
  has_price_listing: boolean;
  price_items: PortalPriceItem[];
}

export interface ConfirmNewEmailResponse {
  status: "confirm_new_email";
  account_type?: "buyer" | "supplier";
  supplier_id?: string;
  buyer_id: string;
  buyer_name: string;
  chain_name?: string;
  company_code: string;
  email: string;
}

export interface PasswordRequiredResponse {
  status: "password_required";
  account_type?: "buyer" | "supplier";
  buyer_id?: string;
  buyer_name?: string;
  supplier_id?: string;
  supplier_name?: string;
  company_code: string;
  email: string;
  contact_name: string;
}

export interface SupplierSetPasswordResponse {
  status: "supplier_set_password";
  account_type: "supplier";
  supplier_id: string;
  supplier_name: string;
  company_code: string;
  email: string;
}

export interface VerifiedSupplierSession {
  status: "verified";
  account_type: "supplier";
  portal_access_level: "pending" | "approved";
  supplier: {
    id: string;
    contact_id?: string;
    company_code: string;
    supplier_name: string;
    contact_person: string;
    role?: string;
    email: string;
    phone: string;
    portal_requested_at?: number | string;
    portal_approved_at?: number | string;
    on_consignment?: boolean;
    consignment_buyer_ids?: string[];
    consignment_outlet_ids?: string[];
  };
}

export interface SupplierConsignmentBuyer {
  id: string;
  buyer_name: string;
  company_code: string;
  outlets: Array<{
    id: string;
    location_name: string;
    address: string;
    postal_code: string;
  }>;
}

export interface SupplierConsignmentGood {
  id: string;
  sheet_id?: string;
  supplier_id: string;
  supplier_name?: string;
  buyer_id: string;
  buyer_name: string;
  chain_name?: string;
  sku: string;
  barcode: string;
  product_name: string;
  description: string;
  uom: string;
  unit_price: number;
  assigned_sku?: string;
  image_url?: string;
  accepted_outlet_ids: string[];
  status: string;
  logs?: Array<{
    at: number;
    by: string;
    source: "OP" | "OT";
    action: string;
    changes?: string[];
  }>;
  created_by?: string;
  created_at?: number;
}

export interface SupplierConsignmentOrder {
  id: string;
  doc_number: string;
  order_type: "CO" | "COR";
  source?: "OP" | "OT";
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
  gdn_number?: string;
  grtn_number?: string;
  ref_document?: {
    do_number?: string;
    gdn_number?: string;
    grtn_number?: string;
    proof_images?: string[];
    [key: string]: unknown;
  };
  items: Array<{
    sku: string;
    barcode?: string;
    product_name: string;
    uom: string;
    qty: number;
    packing?: number;
    remark?: string;
  }>;
  remark: string;
  logs?: Array<{ action: string; actionBy: string; remark?: string; timestamp: number }>;
  created_by?: string;
  created_at: number;
}

export interface SupplierConsignmentInventory {
  id: string;
  buyer_id: string;
  buyer_name: string;
  chain_name?: string;
  outlet_id: string;
  outlet_name: string;
  delivery_address: string;
  sku: string;
  product_name: string;
  delivered_qty: number;
  returned_qty: number;
  sold_qty: number;
  balance_qty: number;
}

export interface SupplierConsignmentScanSale {
  id: string;
  ss_number: string;
  inv_number: string;
  buyer_id: string;
  buyer_name: string;
  chain_name?: string;
  outlet_name: string;
  period_start: string;
  period_end: string;
  items: Array<{ sku: string; product_name: string; qty: number; amount: number }>;
  ss_total: number;
}

export interface SupplierConsignmentContext {
  on_consignment: boolean;
  assigned_buyers: SupplierConsignmentBuyer[];
  sheets?: Array<{ id: string; name: string; buyer_id: string; buyer_name: string }>;
  goods: SupplierConsignmentGood[];
  orders: SupplierConsignmentOrder[];
  inventory: SupplierConsignmentInventory[];
  scan_sales: SupplierConsignmentScanSale[];
}

export async function fetchSupplierConsignmentContext(
  supplierId: string
): Promise<SupplierConsignmentContext> {
  const res = await fetch(
    `${WORKER_URL}/api/orders/trade-consignment/supplier-context/${encodeURIComponent(supplierId)}`
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || "Failed to load consignment data.");
  }
  return res.json();
}

export async function updateSupplierConsignmentGood(
  id: string,
  payload: {
    product_name: string;
    description: string;
    unit_price: number;
    barcode: string;
    image_url: string;
    updated_by?: string;
  }
) {
  const res = await fetch(
    `${WORKER_URL}/api/orders/trade-consignment/goods/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, source: "OT" }),
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || "Failed to update product.");
  }
  return res.json() as Promise<{ goods: SupplierConsignmentGood }>;
}

export async function submitSupplierConsignmentOrder(payload: {
  order_type: "CO" | "COR";
  supplier_id: string;
  supplier_name: string;
  buyer_id: string;
  outlet_id?: string | null;
  outlet_name?: string;
  delivery_address?: string;
  delivery_date?: string;
  remark?: string;
  created_by: string;
  items: Array<{
    sku: string;
    barcode?: string;
    product_name: string;
    uom: string;
    qty: number;
    packing?: number;
    remark?: string;
  }>;
}) {
  const res = await fetch(`${WORKER_URL}/api/orders/trade-consignment/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, source: "OT" }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || "Failed to submit consignment order.");
  }
  return res.json() as Promise<{ order: SupplierConsignmentOrder }>;
}

export async function updateSupplierConsignmentOrder(
  id: string,
  payload: {
    buyer_id?: string;
    outlet_id?: string | null;
    outlet_name?: string;
    delivery_address?: string;
    delivery_date?: string;
    remark?: string;
    updated_by: string;
    items: Array<{
      sku: string;
      barcode?: string;
      product_name: string;
      uom: string;
      qty: number;
      packing?: number;
      remark?: string;
    }>;
  }
) {
  const res = await fetch(`${WORKER_URL}/api/orders/trade-consignment/orders/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, edit_source: "OT" }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || "Failed to update consignment order.");
  }
  return res.json() as Promise<{ order: SupplierConsignmentOrder }>;
}

export async function deleteSupplierConsignmentOrder(id: string) {
  const res = await fetch(`${WORKER_URL}/api/orders/trade-consignment/orders/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || "Failed to delete consignment order.");
  }
  return res.json() as Promise<{ ok: boolean }>;
}

export async function generateSupplierConsignmentGdn(
  id: string,
  payload: { proof_images: string[]; actor_name: string }
) {
  const res = await fetch(
    `${WORKER_URL}/api/orders/trade-consignment/orders/${encodeURIComponent(id)}/generate-gdn`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, source: "OT" }),
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string }).error || "Failed to generate GDN/GRTN.");
  }
  return res.json() as Promise<{ order: SupplierConsignmentOrder }>;
}

export interface BuyerGrnItem {
  sku: string;
  product_name: string;
  uom: string;
  gdn_qty: number;
  buyer_received_qty: number;
  remark?: string;
}

export interface BuyerGrnRecord {
  submitted_at: string;
  submitted_by_contact_id: string;
  submitted_by_name: string;
  submitted_by_email: string;
  remark: string;
  images: string[];
  items: BuyerGrnItem[];
}

export interface PortalOrderItem {
  sku: string;
  buyer_sku?: string;
  product_name: string;
  uom: string;
  pack_size?: string;
  qty: number;
  unit_price: number;
  line_total?: number;
  tax_type?: "SR9" | "SR9i" | "ZR";
}

export interface PortalOrderRecord {
  doc_number: string;
  po_number: string;
  payment_terms_days?: number;
  create_date?: number | string | null;
  delivery_date?: number | string | null;
  updated_at?: number | string | null;
  channel?: string;
  source?: string;
  status: string;
  fulfillment_status: string;
  fulfillment_type?: string | null;
  buyer_details?: {
    buyer_id?: string;
    buyer_name?: string;
    location_name?: string;
    address?: string;
    address_id?: string;
    contact_name?: string;
    contact_phone?: string;
    contact_email?: string;
    [key: string]: unknown;
  } | null;
  order_items?:
    | PortalOrderItem[]
    | {
        po_items?: PortalOrderItem[];
        do_items?: PortalOrderItem[];
        gdn_items?: PortalOrderItem[];
      }
    | null;
  ref_document?: {
    do_number?: string;
    do_date?: number | string | null;
    gdn_number?: string;
    inv_number?: string;
    [key: string]: unknown;
  } | null;
  final_invoice?: {
    items?: PortalOrderItem[];
    subtotal?: number;
    gst?: number;
    total?: number;
    inv_number?: string;
    inv_date?: number | string | null;
    tax_type?: "SR9" | "SR9i" | "ZR";
    gdn_number?: string;
  } | null;
  pod_details?: {
    delivered_at?: number | string | null;
    buyer_grn?: BuyerGrnRecord | null;
    [key: string]: unknown;
  } | null;
}

export async function fetchB2bCatalog(
  onBackgroundUpdate?: (fresh: PortalProduct[]) => void
): Promise<PortalProduct[]> {
  return idbCacheFirstFetch<PortalProduct[]>(
    "trade_b2b_catalog",
    async () => {
      const res = await fetch(`${WORKER_URL}/api/b2b-portal/catalog`);
      const data = (await res.json().catch(() => ({}))) as {
        products?: PortalProduct[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      return data.products || [];
    },
    onBackgroundUpdate
  );
}

export async function fetchB2bPortalSettings(
  onBackgroundUpdate?: (fresh: { notification_emails: string[] }) => void
): Promise<{
  notification_emails: string[];
}> {
  return idbCacheFirstFetch(
    "trade_b2b_settings",
    async () => {
      const res = await fetch(`${WORKER_URL}/api/b2b-portal/settings`);
      const data = (await res.json().catch(() => ({}))) as {
        settings?: { notification_emails?: string[] };
      };
      return {
        notification_emails: Array.isArray(data.settings?.notification_emails)
          ? data.settings!.notification_emails
          : ["sales@hsg-global.com"],
      };
    },
    onBackgroundUpdate
  );
}

export type TradeGateResponse =
  | VerifiedBuyerSession
  | VerifiedSupplierSession
  | ConfirmNewEmailResponse
  | PasswordRequiredResponse
  | SupplierSetPasswordResponse;

export async function checkB2bGate(
  companyCode: string,
  email: string,
  options?: { password?: string; basicOnly?: boolean; accountType?: "buyer" | "supplier" }
): Promise<TradeGateResponse> {
  const res = await fetch(`${WORKER_URL}/api/b2b-portal/gate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      company_code: companyCode,
      email,
      account_type: options?.accountType || "buyer",
      ...(options?.password ? { password: options.password } : {}),
      ...(options?.basicOnly ? { basic_only: true } : {}),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as TradeGateResponse | { error?: string };
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  }
  return data as TradeGateResponse;
}

export async function refreshBuyerSession(
  companyCode: string,
  email: string
): Promise<TradeGateResponse> {
  const res = await fetch(`${WORKER_URL}/api/b2b-portal/refresh-buyer-session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ company_code: companyCode, email }),
  });
  const data = (await res.json().catch(() => ({}))) as TradeGateResponse | { error?: string };
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  }
  return data as TradeGateResponse;
}

export async function setSupplierTradePassword(payload: {
  supplier_id: string;
  email: string;
  password: string;
}): Promise<VerifiedSupplierSession> {
  const res = await fetch(`${WORKER_URL}/api/b2b-portal/supplier/set-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as VerifiedSupplierSession | { error?: string };
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  }
  return data as VerifiedSupplierSession;
}

export async function confirmB2bNewEmail(payload: {
  company_code: string;
  email: string;
  account_type?: "buyer" | "supplier";
  contact_name?: string;
  phone?: string;
  role?: string;
}): Promise<
  VerifiedBuyerSession | SupplierSetPasswordResponse | PasswordRequiredResponse
> {
  const res = await fetch(`${WORKER_URL}/api/b2b-portal/gate/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as (
    | VerifiedBuyerSession
    | SupplierSetPasswordResponse
    | PasswordRequiredResponse
  ) & {
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function submitB2bPortalOrder(payload: {
  mode: "order" | "quote" | "inquiry";
  buyer_id?: string;
  buyer_name?: string;
  chain_name?: string;
  location_name?: string;
  delivery_address?: string;
  postal_code?: string;
  address_id?: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  contact_role?: string;
  delivery_date?: number;
  remark?: string;
  items: Array<{
    sku: string;
    buyer_sku?: string;
    product_name: string;
    uom: string;
    packing?: number;
    qty: number;
    unit_price: number;
  }>;
}): Promise<{ doc_number?: string; mode: "order" | "quote" | "inquiry"; sent_to?: string[] }> {
  const res = await fetch(`${WORKER_URL}/api/b2b-portal/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    doc_number?: string;
    mode?: "order" | "quote";
    sent_to?: string[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return {
    doc_number: data.doc_number,
    mode: data.mode || payload.mode,
    sent_to: data.sent_to,
  };
}

export async function refreshSupplierSession(payload: {
  supplier_id: string;
  email: string;
}): Promise<VerifiedSupplierSession> {
  const res = await fetch(`${WORKER_URL}/api/b2b-portal/supplier/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as VerifiedSupplierSession | { error?: string };
  if (!res.ok) throw new Error((data as { error?: string }).error || `HTTP ${res.status}`);
  return data as VerifiedSupplierSession;
}

export async function updateB2bAccount(payload: {
  account_type?: "buyer" | "supplier";
  contact_id: string;
  buyer_id?: string;
  supplier_id?: string;
  email?: string;
  contact_name: string;
  phone: string;
  role: string;
}): Promise<{
  id: string;
  contact_name: string;
  role: string;
  phone: string;
  email: string;
}> {
  const res = await fetch(`${WORKER_URL}/api/b2b-portal/account`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    contact?: {
      id: string;
      contact_name: string;
      role: string;
      phone: string;
      email: string;
    };
    error?: string;
  };
  if (!res.ok || !data.contact) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data.contact;
}

export function getPortalOrderLineItems(
  order: PortalOrderRecord,
  docType: "PO" | "GDN" | "INV"
): PortalOrderItem[] {
  if (Array.isArray(order.order_items)) {
    return order.order_items;
  }
  const oi = order.order_items || {};
  const poItems = Array.isArray(oi.po_items) ? oi.po_items : [];
  const doItems = Array.isArray(oi.do_items) && oi.do_items.length > 0 ? oi.do_items : poItems;
  const gdnItems =
    Array.isArray(oi.gdn_items) && oi.gdn_items.length > 0 ? oi.gdn_items : doItems;

  if (docType === "GDN") return gdnItems;
  if (docType === "INV") {
    return Array.isArray(order.final_invoice?.items) && order.final_invoice.items.length > 0
      ? order.final_invoice.items
      : doItems;
  }
  return poItems;
}

export interface PortalDocumentRecord {
  id: string;
  file_name: string;
  description: string;
  file_size: number;
  created_at: number;
}

export async function fetchPortalDocuments(
  buyerId: string,
  contactId: string
): Promise<PortalDocumentRecord[]> {
  const params = new URLSearchParams({
    buyer_id: buyerId,
    contact_id: contactId,
  });
  const res = await fetch(
    `${WORKER_URL}/api/b2b-portal/documents?${params.toString()}`
  );
  const data = (await res.json().catch(() => ({}))) as {
    documents?: PortalDocumentRecord[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data.documents ?? [];
}

export async function fetchPortalDocumentBlobUrl(
  docId: string,
  buyerId: string,
  contactId: string
): Promise<string> {
  const params = new URLSearchParams({
    buyer_id: buyerId,
    contact_id: contactId,
  });
  const res = await fetch(
    `${WORKER_URL}/api/b2b-portal/documents/${encodeURIComponent(docId)}/file?${params.toString()}`
  );
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function requestPortalAccess(payload: {
  contact_id: string;
  buyer_id: string;
  password: string;
}): Promise<{ portal_status: string; portal_requested_at: string }> {
  const res = await fetch(`${WORKER_URL}/api/b2b-portal/request-access`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    portal_status?: string;
    portal_requested_at?: string;
    error?: string;
  };
  if (!res.ok || !data.portal_status) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return {
    portal_status: data.portal_status,
    portal_requested_at: data.portal_requested_at || new Date().toISOString(),
  };
}

export async function changePortalPassword(payload: {
  account_type?: "buyer" | "supplier";
  contact_id: string;
  buyer_id?: string;
  supplier_id?: string;
  email?: string;
  current_password: string;
  new_password: string;
}): Promise<{ ok: true; password_changed_at: number }> {
  const res = await fetch(`${WORKER_URL}/api/b2b-portal/change-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    password_changed_at?: number;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return {
    ok: true,
    password_changed_at: Number(data.password_changed_at || Date.now()),
  };
}

export async function fetchPortalOrdersHistory(
  buyerId: string,
  contactId: string,
  onBackgroundUpdate?: (fresh: PortalOrderRecord[]) => void
): Promise<PortalOrderRecord[]> {
  return idbCacheFirstFetch<PortalOrderRecord[]>(
    `trade_orders_history:${buyerId}:${contactId}`,
    async () => {
      const params = new URLSearchParams({
        buyer_id: buyerId,
        contact_id: contactId,
      });
      const res = await fetch(
        `${WORKER_URL}/api/b2b-portal/orders-history?${params.toString()}`
      );
      const data = (await res.json().catch(() => ({}))) as {
        orders?: PortalOrderRecord[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      return data.orders ?? [];
    },
    onBackgroundUpdate
  );
}

export async function submitBuyerGrn(
  docNumber: string,
  payload: {
    buyer_id: string;
    contact_id: string;
    items: BuyerGrnItem[];
    remark?: string;
    images: string[];
  }
): Promise<{ order: PortalOrderRecord; buyer_grn: BuyerGrnRecord }> {
  const res = await fetch(
    `${WORKER_URL}/api/b2b-portal/orders/${encodeURIComponent(docNumber)}/buyer-grn`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    order?: PortalOrderRecord;
    buyer_grn?: BuyerGrnRecord;
    error?: string;
  };
  if (!res.ok || !data.order || !data.buyer_grn) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return { order: data.order, buyer_grn: data.buyer_grn };
}

export async function createPortalOutlet(payload: {
  buyer_id: string;
  contact_id: string;
  location_name: string;
  address: string;
  postal_code?: string;
}): Promise<PortalBuyerAddress> {
  const res = await fetch(`${WORKER_URL}/api/b2b-portal/outlets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    address?: PortalBuyerAddress;
    error?: string;
  };
  if (!res.ok || !data.address) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data.address;
}

export async function updatePortalOutlet(
  outletId: string,
  payload: {
    buyer_id: string;
    contact_id: string;
    location_name: string;
    address: string;
    postal_code?: string;
  }
): Promise<PortalBuyerAddress> {
  const res = await fetch(
    `${WORKER_URL}/api/b2b-portal/outlets/${encodeURIComponent(outletId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    address?: PortalBuyerAddress;
    error?: string;
  };
  if (!res.ok || !data.address) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data.address;
}

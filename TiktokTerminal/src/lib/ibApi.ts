export const IB_WORKER_URL = "https://ib-v2.hsgglobalpteltd.workers.dev";

export interface TerminalVerifyResponse {
  ip: string;
  registered: boolean;
  name?: string;
  pin?: string;
  allowedPages?: string[];
  autoPrint?: boolean;
}

export interface IbOrderItem {
  product_name: string;
  sku_name: string;
  seller_sku: string;
  sku_image: string;
  quantity: number;
  sale_price: string;
  currency: string;
}

export interface IbOrderLog {
  action?: string;
  actionBy?: string;
  remark?: string;
  timestamp?: number;
  photoUrl?: string;
}

export interface IbOrder {
  id: string;
  shop_id: string;
  shop_name: string;
  create_time: number;
  actual_status: string;
  system_status: string;
  recipient_name: string;
  shipping_provider: string;
  tracking_number: string;
  total_amount: string;
  currency: string;
  items: IbOrderItem[];
  packed_by?: string;
  packed_at?: number;
  proof_photo?: string;
  before_pack_photo?: string;
  is_printed?: boolean;
  logs?: IbOrderLog[];
}

export interface IbShop {
  id: string;
  name: string;
}

export interface IbSettingsResponse {
  app_key?: string;
  app_secret?: string;
  sync_interval?: string;
  sync_working_days?: string;
  sync_time_from?: string;
  sync_time_to?: string;
  awb_print_scale?: number | string;
  webhook_auto_awb?: boolean;
}

export interface IbAuthStatusResponse {
  connected?: boolean;
  shops?: Array<{
    id: string;
    seller_name?: string;
    seller_id?: string;
    token_expires_in?: number;
  }>;
}

export async function verifyTerminalIp(localIp = ""): Promise<TerminalVerifyResponse> {
  const res = await fetch(
    `${IB_WORKER_URL}/api/tiktok/terminals/verify-ip?client_local_ip=${encodeURIComponent(localIp)}&_t=${Date.now()}`,
    { cache: "no-store" }
  );
  if (!res.ok) throw new Error(`Terminal verify failed (${res.status})`);
  return res.json();
}

export async function fetchIbOrders(sync = false): Promise<{
  success: boolean;
  shops: IbShop[];
  orders: IbOrder[];
  error?: string;
}> {
  const res = await fetch(
    `${IB_WORKER_URL}/api/tiktok/orders?sync=${sync}&_t=${Date.now()}`,
    { cache: "no-store" }
  );
  if (!res.ok) throw new Error(`Failed to load orders (${res.status})`);
  return res.json();
}

export async function createIbAwb(orderId: string, shopId: string) {
  const res = await fetch(`${IB_WORKER_URL}/api/tiktok/orders/create-awb`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ order_id: orderId, shop_id: shopId }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    throw new Error(data.error || `Failed to create AWB (${res.status})`);
  }
  return data;
}

export async function getIbAwbPrintUrl(orderId: string, shopId: string, actionBy: string) {
  const res = await fetch(
    `${IB_WORKER_URL}/api/tiktok/orders/print-awb?order_id=${encodeURIComponent(orderId)}&shop_id=${encodeURIComponent(shopId)}&action_by=${encodeURIComponent(actionBy)}`,
    { cache: "no-store" }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.doc_url) {
    throw new Error(data.error || `Failed to fetch AWB PDF (${res.status})`);
  }
  return `${IB_WORKER_URL}/api/proxy?url=${encodeURIComponent(String(data.doc_url))}`;
}

export async function toggleIbPrinted(orderId: string, isPrinted: boolean, actionBy: string) {
  const res = await fetch(`${IB_WORKER_URL}/api/tiktok/orders/toggle-printed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ order_id: orderId, is_printed: isPrinted, action_by: actionBy }),
  });
  if (!res.ok) throw new Error(`Failed to update printed status (${res.status})`);
  return res.json();
}

export async function fetchIbSettings(): Promise<IbSettingsResponse> {
  const res = await fetch(`${IB_WORKER_URL}/api/tiktok/settings?_t=${Date.now()}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Failed to load settings (${res.status})`);
  return res.json();
}

export async function saveIbSettings(payload: Record<string, unknown>) {
  const res = await fetch(`${IB_WORKER_URL}/api/tiktok/settings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to save settings (${res.status})`);
  return data;
}

export async function fetchIbAuthStatus(): Promise<IbAuthStatusResponse> {
  const res = await fetch(`${IB_WORKER_URL}/api/tiktok/auth/status?_t=${Date.now()}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Failed to load auth status (${res.status})`);
  return res.json();
}

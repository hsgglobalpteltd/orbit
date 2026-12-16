export const ORBIT_WORKER_URL = "https://orbit.hsgglobalpteltd.workers.dev";

export interface OrbitTiktokShop {
  id: string;
  name: string;
}

export interface OrbitTiktokOrderItem {
  product_name: string;
  sku_name: string;
  seller_sku: string;
  original_seller_sku?: string;
  sku_image: string;
  quantity: number;
  sale_price: string;
  currency: string;
}

export interface OrbitTiktokOrderLog {
  action?: string;
  actionBy?: string;
  remark?: string;
  timestamp?: number;
  photoUrl?: string;
}

export interface OrbitTiktokOrderRecord {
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
  items: OrbitTiktokOrderItem[];
  packed_by?: string;
  packed_at?: number;
  proof_photo?: string;
  before_pack_photo?: string;
  is_printed?: boolean;
  issues?: unknown[];
  problem_report?: {
    reason?: string;
    remark?: string;
    reported_at?: number;
    reported_by?: string;
    do_number?: string;
  } | null;
  logs: OrbitTiktokOrderLog[];
}

export interface OrbitTiktokOrdersResponse {
  total: number;
  page: number;
  limit: number;
  orders: OrbitTiktokOrderRecord[];
}

export interface OrbitTerminalVerifyResponse {
  ip: string;
  registered: boolean;
  name?: string;
  pin?: string;
  allowedPages?: string[];
}

export async function verifyOrbitTerminalIp(localIp = ""): Promise<OrbitTerminalVerifyResponse> {
  const res = await fetch(
    `${ORBIT_WORKER_URL}/api/tiktok/terminals/verify-ip?client_local_ip=${encodeURIComponent(localIp)}&_t=${Date.now()}`,
    { cache: "no-store" }
  );
  if (!res.ok) throw new Error(`Terminal verify failed (${res.status})`);
  return res.json();
}

export async function fetchOrbitTiktokShops(): Promise<{ shops: OrbitTiktokShop[] }> {
  const res = await fetch(`${ORBIT_WORKER_URL}/api/tiktok/shops`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Failed to load shops (${res.status})`);
  return res.json();
}

export async function fetchOrbitTiktokOrders(params: {
  tab: string;
  shop_id?: string;
  search?: string;
  page?: number;
  limit?: number;
  range_start?: number;
  range_end?: number;
}): Promise<OrbitTiktokOrdersResponse> {
  const qs = new URLSearchParams();
  qs.set("tab", params.tab);
  if (params.shop_id) qs.set("shop_id", params.shop_id);
  if (params.search) qs.set("search", params.search);
  if (params.page) qs.set("page", String(params.page));
  if (params.limit) qs.set("limit", String(params.limit));
  if (params.range_start) qs.set("range_start", String(params.range_start));
  if (params.range_end) qs.set("range_end", String(params.range_end));

  const res = await fetch(`${ORBIT_WORKER_URL}/api/tiktok/orders?${qs.toString()}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Failed to load orders (${res.status})`);
  return res.json();
}

export async function fetchOrbitAwbBlobUrl(orderId: string): Promise<string> {
  const res = await fetch(
    `${ORBIT_WORKER_URL}/api/tiktok/orders/${encodeURIComponent(orderId)}/awb-pdf`,
    { cache: "no-store" }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Failed to load AWB PDF (${res.status})`);
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function reportOrbitOrderProblem(
  orderId: string,
  payload: { reason: string; remark: string; reported_by: string }
) {
  const res = await fetch(
    `${ORBIT_WORKER_URL}/api/tiktok/orders/${encodeURIComponent(orderId)}/report-problem`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to report problem (${res.status})`);
  return data;
}

export async function generateOrbitOrderDo(
  orderId: string,
  payload: { recipient_name: string; note?: string; created_by: string }
) {
  const res = await fetch(
    `${ORBIT_WORKER_URL}/api/tiktok/orders/${encodeURIComponent(orderId)}/generate-do`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to generate DO (${res.status})`);
  return data;
}

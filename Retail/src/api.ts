const API_BASE =
  (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_API_BASE || "";

export interface RetailProduct {
  id: string;
  sku: string;
  product_name: string;
  brand: string;
  category: string;
  uom: string;
  pack_size: string;
  image_url: string;
  description: string;
  retail_price: number;
  b2c_price: number;
  b2c_cut_price: number | null;
  b2c_moq: number;
}

export interface RetailQuoteResponse {
  subtotal: number;
  auto_discounts: Array<{ id: string; name: string; rule_type: string; amount: number }>;
  auto_discount_total: number;
  coupon_applied: { id: string; name: string; code: string; amount: number } | null;
  coupon_error: string | null;
  free_gifts: Array<{ sku: string; product_name: string; qty: number; rule_name: string }>;
  discount_total: number;
  discounted_subtotal: number;
  gst_amount: number;
  grand_total: number;
}

export interface RetailSettings {
  min_order_amount: number;
  company_name: string;
  company_address: string;
  company_email: string;
  company_phone: string;
  whatsapp_number?: string;
  paynow_uen?: string;
  paynow_merchant_name?: string;
}

export interface CustomerOrderRecord {
  doc_number: string;
  or_number: string;
  status: string;
  create_date: number;
  grand_total: number;
  payment_verified: boolean;
  items: Array<{ sku: string; product_name: string; qty: number; unit_price: number }>;
}

export async function fetchRetailProducts(): Promise<RetailProduct[]> {
  const res = await fetch(`${API_BASE}/api/orders/retail/products`);
  if (!res.ok) throw new Error("Failed to load products");
  const data = (await res.json()) as { products: RetailProduct[] };
  return data.products || [];
}

export async function fetchRetailSettings(): Promise<RetailSettings> {
  const res = await fetch(`${API_BASE}/api/orders/retail/settings`);
  if (!res.ok) throw new Error("Failed to load store settings");
  return (await res.json()) as RetailSettings;
}

export async function quoteRetailCart(payload: {
  items: Array<{ sku: string; qty: number; unit_price?: number }>;
  coupon_code?: string;
}): Promise<RetailQuoteResponse> {
  const res = await fetch(`${API_BASE}/api/orders/retail/checkout/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to calculate cart quote");
  return (await res.json()) as RetailQuoteResponse;
}

export async function submitRetailOrder(payload: {
  customer_name: string;
  contact_phone: string;
  email?: string;
  delivery_address: string;
  postal_code?: string;
  remark?: string;
  coupon_code?: string;
  items: Array<{ sku: string; product_name: string; uom: string; qty: number; unit_price: number }>;
  payment_transactions: Array<{ reference: string; amount: number; proof_base64: string }>;
}): Promise<{ ok: boolean; doc_number: string; or_number: string; total: number }> {
  const res = await fetch(`${API_BASE}/api/orders/retail/orders`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    ok?: boolean;
    doc_number?: string;
    or_number?: string;
    total?: number;
  };
  if (!res.ok) throw new Error(data.error || "Order submission failed");
  return {
    ok: true,
    doc_number: data.doc_number || "",
    or_number: data.or_number || "",
    total: Number(data.total || 0),
  };
}

export async function initWhatsappLogin(): Promise<{
  ok: boolean;
  session_id: string;
  code: string;
  whatsapp_number: string;
  wa_url: string;
}> {
  const res = await fetch(`${API_BASE}/api/orders/retail/auth/whatsapp/init`, { method: "POST" });
  if (!res.ok) throw new Error("Failed to start WhatsApp login");
  return res.json();
}

export async function pollWhatsappLogin(sessionId: string): Promise<{
  status: "pending" | "verified" | "expired";
  customer_phone?: string;
  customer_name?: string;
}> {
  const res = await fetch(
    `${API_BASE}/api/orders/retail/auth/whatsapp/poll?session_id=${encodeURIComponent(sessionId)}`
  );
  if (!res.ok) return { status: "pending" };
  return res.json();
}

export async function fetchCustomerOrders(phone: string): Promise<CustomerOrderRecord[]> {
  const res = await fetch(
    `${API_BASE}/api/orders/retail/customer/orders?phone=${encodeURIComponent(phone)}`
  );
  if (!res.ok) throw new Error("Failed to load order history");
  const data = (await res.json()) as { orders: CustomerOrderRecord[] };
  return data.orders || [];
}

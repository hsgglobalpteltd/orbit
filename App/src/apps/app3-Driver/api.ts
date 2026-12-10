import { WORKER_URL } from '../../core/api/client';
import { compressImageToDataUrl } from '../app2-Picker/api';

export { compressImageToDataUrl };

export interface DriverOrderItem {
  sku: string;
  product_name: string;
  uom: string;
  qty: number;
  packing: number;
  remark: string;
  image_url?: string;
}

export interface DriverOrderLog {
  action: string;
  actionBy: string;
  remark?: string;
  timestamp: number;
  photoUrl?: string;
}

export interface DriverOrder {
  doc_number: string;
  po_number: string;
  do_number: string;
  do_img_url?: string;
  is_non_sales?: boolean;
  purpose?: string;
  delivery_instruction?: string;
  recipient_phone?: string;
  inv_number: string;
  gdn_number: string;
  mark: string;
  create_date: number;
  delivery_date: number;
  appointment_at: number | null;
  delivered_at: number | null;
  updated_at: number;
  fulfillment_status: string;
  fulfillment_type: string;
  deliver_method: string;
  last_handled_by: string;
  supporting_images?: string[];
  signed_paper_img?: string;
  logs: DriverOrderLog[];
  buyer_name: string;
  chain_name: string;
  location_name: string;
  delivery_address: string;
  postal_code: string;
  lat: number | null;
  lng: number | null;
  zone: string;
  items: DriverOrderItem[];
}

export interface DriverOrdersResponse {
  pending: DriverOrder[];
  in_progress: DriverOrder[];
  complete: DriverOrder[];
}

export async function fetchDriverOrders(): Promise<DriverOrdersResponse> {
  const res = await fetch(`${WORKER_URL}/api/driver/orders?t=${Date.now()}`);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function startDriverOrder(docNumber: string, actionBy: string): Promise<void> {
  const res = await fetch(
    `${WORKER_URL}/api/driver/orders/${encodeURIComponent(docNumber)}/start`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action_by: actionBy }),
    }
  );
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error((errBody as { error?: string }).error || `HTTP ${res.status}`);
  }
}

export async function unloadDriverOrder(docNumber: string, actionBy: string): Promise<void> {
  const res = await fetch(
    `${WORKER_URL}/api/driver/orders/${encodeURIComponent(docNumber)}/unload`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action_by: actionBy }),
    }
  );
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error((errBody as { error?: string }).error || `HTTP ${res.status}`);
  }
}

export async function deliverDriverOrder(
  docNumber: string,
  actionBy: string,
  proofPhotoBase64: string,
  supportingPhotosBase64: string[],
  itemDeliveries: Array<{
    sku: string;
    ordered_qty: number;
    delivered_qty: number;
    remark?: string;
  }>
): Promise<{ photo_urls?: string[] }> {
  const res = await fetch(
    `${WORKER_URL}/api/driver/orders/${encodeURIComponent(docNumber)}/deliver`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action_by: actionBy,
        proof_photo_base64: proofPhotoBase64,
        supporting_photos_base64: supportingPhotosBase64,
        item_deliveries: itemDeliveries,
      }),
    }
  );
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error((errBody as { error?: string }).error || `HTTP ${res.status}`);
  }
  return res.json();
}

// ============================================================================
// Return Collection (RTV -> Take RTV -> Collect & Auto-GRTN)
// ============================================================================

export interface DriverReturnItem {
  sku: string;
  product_name: string;
  uom: string;
  qty: number;
  unit_price: number;
  packing: number;
  remark: string;
  image_url?: string;
}

export interface DriverCatalogItem {
  sku: string;
  product_name: string;
  uom: string;
  unit_price: number;
  image_url: string;
}

export interface DriverReturnOrder {
  doc_number: string;
  rtv_number: string;
  grtn_number: string;
  cn_number: string;
  mark: string;
  create_date: number;
  pickup_date: number;
  appointment_at: number | null;
  picked_up_at: number | null;
  updated_at: number;
  status: string;
  fulfillment_status: string;
  fulfillment_type: string;
  deliver_method: string;
  last_handled_by: string;
  supporting_images?: string[];
  signed_paper_img?: string;
  logs: DriverOrderLog[];
  buyer_id: string;
  buyer_name: string;
  chain_name: string;
  location_name: string;
  delivery_address: string;
  postal_code: string;
  lat: number | null;
  lng: number | null;
  zone: string;
  items: DriverReturnItem[];
}

export interface DriverReturnsResponse {
  pending: DriverReturnOrder[];
  in_progress: DriverReturnOrder[];
  complete: DriverReturnOrder[];
  catalog: DriverCatalogItem[];
}

export async function fetchDriverReturns(): Promise<DriverReturnsResponse> {
  const res = await fetch(`${WORKER_URL}/api/driver/returns?t=${Date.now()}`);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  return res.json();
}

export async function takeDriverReturn(docNumber: string, actionBy: string): Promise<void> {
  const res = await fetch(
    `${WORKER_URL}/api/driver/returns/${encodeURIComponent(docNumber)}/take`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action_by: actionBy }),
    }
  );
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error((errBody as { error?: string }).error || `HTTP ${res.status}`);
  }
}

export async function releaseDriverReturn(docNumber: string, actionBy: string): Promise<void> {
  const res = await fetch(
    `${WORKER_URL}/api/driver/returns/${encodeURIComponent(docNumber)}/release`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action_by: actionBy }),
    }
  );
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error((errBody as { error?: string }).error || `HTTP ${res.status}`);
  }
}

export async function completeDriverReturn(
  docNumber: string,
  payload: {
    action_by: string;
    signed_paper_base64: string;
    supporting_photos_base64: string[];
    grtn_items: DriverReturnItem[];
    remark?: string;
  }
): Promise<{ grtn_number?: string; photo_urls?: string[] }> {
  const res = await fetch(
    `${WORKER_URL}/api/driver/returns/${encodeURIComponent(docNumber)}/complete`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }
  );
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error((errBody as { error?: string }).error || `HTTP ${res.status}`);
  }
  return res.json();
}

export async function fetchDriverJob(
  driverName: string
): Promise<{ active: boolean }> {
  const res = await fetch(
    `${WORKER_URL}/api/driver/job?driver=${encodeURIComponent(driverName)}&t=${Date.now()}`
  );
  if (!res.ok) return { active: false };
  return res.json();
}

export async function setDriverJobActive(
  actionBy: string,
  active: boolean
): Promise<{ success: boolean; orders_updated: number; returns_updated: number }> {
  const res = await fetch(`${WORKER_URL}/api/driver/job`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action_by: actionBy, active }),
  });
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    throw new Error((errBody as { error?: string }).error || `HTTP ${res.status}`);
  }
  return res.json();
}

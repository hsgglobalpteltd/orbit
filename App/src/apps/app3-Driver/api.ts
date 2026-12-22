import { WORKER_URL } from '../../core/api/client';
import {
  cacheOaSnapshot,
  oaMutationFetch,
  readOaSnapshot,
} from '../../core/lib/offlineQueue';
import { compressImageToDataUrl } from '../app2-Picker/api';

export { compressImageToDataUrl };

export interface DriverTiktokRecoveryJob {
  id: string;
  order_id: string;
  shop_name?: string;
  status: string;
  recipient_name: string;
  delivery_address: string;
  postal_code?: string;
  client_availability?: string;
  remark?: string;
  deliver_items?: Array<{ sku: string; product_name: string; qty: number; uom: string }>;
  collect_items?: Array<{ sku: string; product_name: string; qty: number; uom: string }>;
}

export async function fetchPendingTiktokRecoveryJobs(): Promise<DriverTiktokRecoveryJob[]> {
  const res = await fetch(
    `${WORKER_URL}/api/orders/retail-tiktok/recovery-jobs?_t=${Date.now()}`,
    { cache: 'no-store' }
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { jobs?: DriverTiktokRecoveryJob[] };
  return (data.jobs || []).filter((j) => j.status !== 'Completed');
}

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
  picking_photos?: string[];
  signed_paper_img?: string;
  driver_phase?: 'heading' | 'arrived' | null;
  driver_phase_at?: number | null;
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
  not_ready?: DriverOrder[];
}

export async function fetchDriverOrders(): Promise<DriverOrdersResponse> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const cached = await readOaSnapshot<DriverOrdersResponse>('oa_driver_orders');
    if (cached) return cached;
  }
  try {
    const res = await fetch(`${WORKER_URL}/api/driver/orders?t=${Date.now()}`);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as DriverOrdersResponse;
    const normalized: DriverOrdersResponse = {
      pending: Array.isArray(data.pending) ? data.pending : [],
      in_progress: Array.isArray(data.in_progress) ? data.in_progress : [],
      complete: Array.isArray(data.complete) ? data.complete : [],
      not_ready: Array.isArray(data.not_ready) ? data.not_ready : [],
    };
    await cacheOaSnapshot('oa_driver_orders', normalized);
    return normalized;
  } catch (err) {
    const cached = await readOaSnapshot<DriverOrdersResponse>('oa_driver_orders');
    if (cached) return cached;
    throw err;
  }
}

async function applyDriverOptimisticStatus(
  docNumber: string,
  actionBy: string,
  nextStatus: 'Out for Delivery' | 'Ready to Delivery' | 'Delivered'
): Promise<void> {
  const snap = await readOaSnapshot<DriverOrdersResponse>('oa_driver_orders');
  if (!snap) return;
  const all = [...snap.pending, ...snap.in_progress, ...snap.complete];
  const target = all.find((o) => o.doc_number === docNumber);
  if (!target) return;
  const now = Date.now();
  const updated: DriverOrder = {
    ...target,
    fulfillment_status: nextStatus,
    last_handled_by: actionBy,
    updated_at: now,
    ...(nextStatus === 'Delivered' ? { delivered_at: now } : {}),
  };
  const filterOut = (arr: DriverOrder[]) => arr.filter((o) => o.doc_number !== docNumber);
  const next: DriverOrdersResponse = {
    pending: filterOut(snap.pending),
    in_progress: filterOut(snap.in_progress),
    complete: filterOut(snap.complete),
  };
  if (nextStatus === 'Out for Delivery') next.in_progress.unshift(updated);
  else if (nextStatus === 'Delivered') next.complete.unshift(updated);
  else next.pending.unshift(updated);
  await cacheOaSnapshot('oa_driver_orders', next);
}

export async function startDriverOrder(
  docNumber: string,
  actionBy: string
): Promise<{ queued?: boolean }> {
  const res = await oaMutationFetch(
    `${WORKER_URL}/api/driver/orders/${encodeURIComponent(docNumber)}/start`,
    {
      method: 'POST',
      label: `Driver Start (${docNumber})`,
      body: { action_by: actionBy },
    }
  );
  if (res.queued) await applyDriverOptimisticStatus(docNumber, actionBy, 'Out for Delivery');
  return { queued: Boolean(res.queued) };
}

export async function unloadDriverOrder(
  docNumber: string,
  actionBy: string
): Promise<{ queued?: boolean }> {
  const res = await oaMutationFetch(
    `${WORKER_URL}/api/driver/orders/${encodeURIComponent(docNumber)}/unload`,
    {
      method: 'POST',
      label: `Driver Unload (${docNumber})`,
      body: { action_by: actionBy },
    }
  );
  if (res.queued) await applyDriverOptimisticStatus(docNumber, actionBy, 'Ready to Delivery');
  return { queued: Boolean(res.queued) };
}

async function applyDriverOptimisticPhase(
  docNumber: string,
  phase: 'heading' | 'arrived' | null,
  actionBy: string
): Promise<void> {
  const snap = await readOaSnapshot<DriverOrdersResponse>('oa_driver_orders');
  if (!snap) return;
  const now = Date.now();
  const next: DriverOrdersResponse = {
    ...snap,
    in_progress: snap.in_progress.map((o) => {
      if (o.doc_number === docNumber) {
        return {
          ...o,
          driver_phase: phase,
          driver_phase_at: phase ? now : null,
          updated_at: now,
        };
      }
      if (
        (phase === 'heading' || phase === 'arrived') &&
        (!o.last_handled_by || o.last_handled_by === actionBy) &&
        (o.driver_phase === 'heading' || o.driver_phase === 'arrived')
      ) {
        return { ...o, driver_phase: null, driver_phase_at: null };
      }
      return o;
    }),
  };
  await cacheOaSnapshot('oa_driver_orders', next);
}

export async function setDriverOrderPhase(
  docNumber: string,
  phase: 'heading' | 'arrived' | null,
  actionBy: string,
  cancelReason?: string
): Promise<{ queued?: boolean }> {
  await applyDriverOptimisticPhase(docNumber, phase, actionBy);
  const res = await oaMutationFetch(
    `${WORKER_URL}/api/driver/orders/${encodeURIComponent(docNumber)}/phase`,
    {
      method: 'POST',
      label: `Driver Phase (${docNumber})`,
      body: {
        phase,
        action_by: actionBy,
        ...(cancelReason ? { cancel_reason: cancelReason } : {}),
      },
    }
  );
  return { queued: Boolean(res.queued) };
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
): Promise<{ photo_urls?: string[]; queued?: boolean }> {
  const res = await oaMutationFetch<{ photo_urls?: string[] }>(
    `${WORKER_URL}/api/driver/orders/${encodeURIComponent(docNumber)}/deliver`,
    {
      method: 'POST',
      label: `Driver Deliver (${docNumber})`,
      body: {
        action_by: actionBy,
        proof_photo_base64: proofPhotoBase64,
        supporting_photos_base64: supportingPhotosBase64,
        item_deliveries: itemDeliveries,
      },
    }
  );
  if (res.queued) await applyDriverOptimisticStatus(docNumber, actionBy, 'Delivered');
  return res;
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
  picking_photos?: string[];
  signed_paper_img?: string;
  driver_phase?: 'heading' | 'arrived' | null;
  driver_phase_at?: number | null;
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

export interface DriverRouteLeg {
  positions: Array<[number, number]>;
  distance_km: number;
  duration_min: number;
}

export async function fetchDriverRoadRoutes(
  legs: Array<{ start: { lat: number; lng: number }; end: { lat: number; lng: number } }>
): Promise<Array<DriverRouteLeg | null>> {
  if (legs.length === 0) return [];
  const res = await fetch(`${WORKER_URL}/api/driver/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ legs }),
  });
  if (!res.ok) return legs.map(() => null);
  const data = (await res.json()) as { legs?: Array<DriverRouteLeg | null> };
  return Array.isArray(data?.legs) ? data.legs : legs.map(() => null);
}

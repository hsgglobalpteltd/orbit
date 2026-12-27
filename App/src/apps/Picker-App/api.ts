import { WORKER_URL } from '../../core/api/client';
import {
  cacheOaSnapshot,
  oaMutationFetch,
  readOaSnapshot,
} from '../../core/lib/offlineQueue';

export interface PickerOrderItem {
  sku: string;
  product_name: string;
  uom: string;
  qty: number;
  packing: number;
  remark: string;
  image_url?: string;
}

export interface PickerOrderLog {
  action: string;
  actionBy: string;
  remark?: string;
  timestamp: number;
  photoUrl?: string;
}

export interface PickerOrder {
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
  buyer_name: string;
  chain_name: string;
  location_name: string;
  delivery_address: string;
  postal_code: string;
  zone: string;
  items: PickerOrderItem[];
  supporting_images?: string[];
  logs: PickerOrderLog[];
}

export interface PickerOrdersResponse {
  pending: PickerOrder[];
  goods_ready: PickerOrder[];
  complete: PickerOrder[];
}

export async function fetchPickerOrders(): Promise<PickerOrdersResponse> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const cached = await readOaSnapshot<PickerOrdersResponse>('oa_picker_orders');
    if (cached) return cached;
  }
  try {
    const res = await fetch(`${WORKER_URL}/api/picker/orders?t=${Date.now()}`);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = (await res.json()) as PickerOrdersResponse;
    await cacheOaSnapshot('oa_picker_orders', data);
    return data;
  } catch (err) {
    const cached = await readOaSnapshot<PickerOrdersResponse>('oa_picker_orders');
    if (cached) return cached;
    throw err;
  }
}

export async function fetchPickerLocks(): Promise<
  Array<{ doc_number: string; fulfillment_status: string; last_handled_by?: string }>
> {
  const res = await fetch(`${WORKER_URL}/api/picker/locks?t=${Date.now()}`);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    locks?: Array<{ doc_number: string; fulfillment_status: string; last_handled_by?: string }>;
  };
  return json.locks || [];
}

export async function updatePickerOrderStatus(
  docNumber: string,
  fulfillmentStatus: 'Ready to Pick' | 'Picking' | 'Ready to Delivery',
  actionBy: string,
  proofPhotosBase64?: string[],
  takeOver?: boolean
): Promise<{ queued?: boolean }> {
  const res = await oaMutationFetch(
    `${WORKER_URL}/api/picker/orders/${encodeURIComponent(docNumber)}/status`,
    {
      method: 'POST',
      label: `Picker ${fulfillmentStatus} (${docNumber})`,
      body: {
        fulfillment_status: fulfillmentStatus,
        action_by: actionBy,
        ...(takeOver ? { take_over: true } : {}),
        ...(proofPhotosBase64 && proofPhotosBase64.length > 0
          ? { proof_photos_base64: proofPhotosBase64 }
          : {}),
      },
    }
  );
  if (res.queued) {
    const snap = await readOaSnapshot<PickerOrdersResponse>('oa_picker_orders');
    if (snap) {
      const all = [...snap.pending, ...snap.goods_ready, ...snap.complete];
      const target = all.find((o) => o.doc_number === docNumber);
      if (target) {
        const updated: PickerOrder = {
          ...target,
          fulfillment_status: fulfillmentStatus,
          last_handled_by: actionBy,
          updated_at: Date.now(),
        };
        const filterOut = (arr: PickerOrder[]) => arr.filter((o) => o.doc_number !== docNumber);
        const next: PickerOrdersResponse = {
          pending: filterOut(snap.pending),
          goods_ready: filterOut(snap.goods_ready),
          complete: filterOut(snap.complete),
        };
        if (fulfillmentStatus === 'Ready to Delivery') {
          next.goods_ready.unshift(updated);
        } else {
          next.pending.unshift(updated);
        }
        await cacheOaSnapshot('oa_picker_orders', next);
      }
    }
  }
  return { queued: Boolean(res.queued) };
}

export async function revertPickerOrder(docNumber: string, actionBy: string): Promise<void> {
  await oaMutationFetch(
    `${WORKER_URL}/api/picker/orders/${encodeURIComponent(docNumber)}/revert`,
    {
      method: 'POST',
      label: `Picker Revert (${docNumber})`,
      body: { action_by: actionBy },
    }
  );
}

export async function completeHandoverOrder(
  docNumber: string,
  actionBy: string,
  proofPhotoBase64?: string,
  supportingPhotosBase64?: string[],
  itemDeliveries?: Array<{
    sku: string;
    ordered_qty: number;
    delivered_qty: number;
    remark?: string;
  }>
): Promise<void> {
  await oaMutationFetch(
    `${WORKER_URL}/api/picker/orders/${encodeURIComponent(docNumber)}/handover`,
    {
      method: 'POST',
      label: `Picker Handover (${docNumber})`,
      body: {
        action_by: actionBy,
        ...(proofPhotoBase64 ? { proof_photo_base64: proofPhotoBase64 } : {}),
        ...(supportingPhotosBase64 && supportingPhotosBase64.length > 0
          ? { supporting_photos_base64: supportingPhotosBase64 }
          : {}),
        ...(itemDeliveries && itemDeliveries.length > 0
          ? { item_deliveries: itemDeliveries }
          : {}),
      },
    }
  );
}

export async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const maxDim = 1280;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable'));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      let quality = 0.78;
      let dataUrl = canvas.toDataURL('image/jpeg', quality);
      while (dataUrl.length > 340_000 && quality > 0.35) {
        quality -= 0.12;
        dataUrl = canvas.toDataURL('image/jpeg', quality);
      }
      resolve(dataUrl);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to load image'));
    };
    img.src = url;
  });
}

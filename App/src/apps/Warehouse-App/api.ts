import { WORKER_URL } from '../../core/api/client';

function getAuthHeaders(): HeadersInit {
  const token =
    typeof localStorage !== 'undefined' ? localStorage.getItem('ib_auth_token') : null;
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function warehouseFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${WORKER_URL}${path}`, {
    ...init,
    headers: {
      ...getAuthHeaders(),
      ...(init?.headers || {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string } & T;
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export interface ExpiryBatchEntry {
  expiry_month: string;
  qty_ea: number;
}

export interface WarehouseLocation {
  id: string;
  name: string;
  address: string;
  channels: string[];
  is_active: boolean;
}

export interface WarehouseInventoryItem {
  id: string;
  sku: string;
  product_name: string;
  brand: string;
  category: string;
  uom: string;
  pack_size: string;
  pack_qty: number;
  single_barcode: string;
  carton_barcode: string;
  image_url: string;
  start_qty_ea: number;
  available_qty_ea: number;
  on_hold_qty_ea: number;
  quarantine_qty_ea: number;
  earliest_expiry?: string;
  expiry_batches?: Array<{ expiry_month: string; qty_remaining_ea: number }>;
  last_updated_at: number;
}

export interface WarehouseSupplierOrder {
  id: string;
  so_number: string;
  warehouse_id: string;
  supplier_name: string;
  status: string;
  items: Array<{
    line_type?: string;
    sku: string;
    product_name: string;
    ordered_qty_ea: number;
    received_qty_ea: number;
    unit_price_ea: number;
  }>;
}

export interface WarehouseTransaction {
  id: string;
  doc_no: string;
  tx_type: string;
  warehouse_id: string;
  warehouse_name: string;
  to_warehouse_id: string;
  to_warehouse_name: string;
  reason: string;
  remark: string;
  items: Array<{
    sku: string;
    product_name?: string;
    qty_ea: number;
    expiry_batches?: ExpiryBatchEntry[];
  }>;
  photos: string[];
  is_flagged?: boolean;
  flag_remark?: string;
  flagged_by?: string;
  flagged_at?: number | null;
  flag_resolved?: boolean;
  nso_doc_no?: string;
  total_qty_ea: number;
  tx_date: number;
  created_by: string;
}

export interface StockCardLedgerRow {
  id: string;
  warehouse_id: string;
  warehouse_name: string;
  sku: string;
  product_name: string;
  bucket: string;
  direction: 'IN' | 'OUT' | string;
  doc_type: string;
  doc_no: string;
  qty_ea: number;
  balance_after_ea: number;
  transacted_at: number;
  created_by: string;
  remark: string;
}

export interface StockTakeItem {
  sku: string;
  product_id: string;
  product_name: string;
  brand: string;
  pack_qty: number;
  image_url?: string;
  single_barcode?: string;
  carton_barcode?: string;
  system_qty_ea: number;
  system_batches: ExpiryBatchEntry[];
  counted_qty_ea: number | null;
  counted_batches: ExpiryBatchEntry[];
  discrepancy_ea: number;
  discrepancy_pct: number;
  reason: string;
  next_plan: string;
  counted_by: string;
  counted_at: number | null;
}

export interface StockTakeSession {
  id: string;
  doc_no: string;
  warehouse_id: string;
  warehouse_name: string;
  scope: 'FULL' | 'PARTIAL';
  status: 'Counting' | 'Draft' | 'Submitted' | 'Approved';
  host_user_id: string;
  host_user_name: string;
  participants: Array<{ user_id: string; name: string; joined_at: number }>;
  active_locks: Record<string, { user_id: string; user_name: string; locked_at: number }>;
  items: StockTakeItem[];
  remark: string;
  submitted_by: string;
  submitted_at: number | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export function fetchLocations() {
  return warehouseFetch<{ locations: WarehouseLocation[] }>('/api/warehouse/locations');
}

export function fetchInventory(date?: string, warehouseId = 'ALL') {
  const qs = new URLSearchParams();
  if (date) qs.set('date', date);
  if (warehouseId) qs.set('warehouse_id', warehouseId);
  const s = qs.toString();
  return warehouseFetch<{
    date: string;
    warehouse_id: string;
    last_updated_at: number;
    items: WarehouseInventoryItem[];
  }>(`/api/warehouse/inventory${s ? `?${s}` : ''}`);
}

export function fetchSources() {
  return warehouseFetch<{
    quarantine_snapshots: Array<{ sku: string; quarantine_qty_ea: number }>;
    supplier_orders: WarehouseSupplierOrder[];
    grtns: Array<{ grtn_number: string; doc_number: string; buyer_name: string }>;
    locations: WarehouseLocation[];
  }>('/api/warehouse/sources');
}

export function fetchMyRecentTransactions() {
  return warehouseFetch<{ records: WarehouseTransaction[] }>(
    '/api/warehouse/transactions?mine=1'
  );
}

export function flagTransaction(id: string, flagRemark: string) {
  return warehouseFetch<{ ok: boolean; transaction: WarehouseTransaction }>(
    `/api/warehouse/transactions/${encodeURIComponent(id)}/flag`,
    {
      method: 'POST',
      body: JSON.stringify({ flag_remark: flagRemark }),
    }
  );
}

export function submitStockMovement(payload: {
  warehouse_id?: string;
  from_warehouse_id?: string;
  to_warehouse_id?: string;
  movement_type: 'IN' | 'OUT' | 'TRANSFER';
  source: 'SO' | 'GRTN' | 'WAREHOUSE' | 'QUARANTINE' | 'TRANSFER' | 'NON_SALES';
  so_id?: string;
  grtn_number?: string;
  reason?: string;
  remark?: string;
  photos: string[];
  nso_details?: {
    purpose?: string;
    recipient_name?: string;
    recipient_phone?: string;
    delivery_address?: string;
    postal_code?: string;
    delivery_instruction?: string;
    is_chargeable?: boolean;
    bill_to?: string;
    sov_number?: string;
  };
  items: Array<{
    sku: string;
    product_id?: string;
    product_name?: string;
    qty_ea: number;
    expiry_month?: string;
    expiry_batches?: ExpiryBatchEntry[];
  }>;
}) {
  return warehouseFetch<{
    ok: boolean;
    type: string;
    doc_no?: string;
    gdn_no?: string;
    nso_doc_no?: string;
  }>('/api/warehouse/stock-movement', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchSkuStockCard(sku: string, warehouseId = 'ALL') {
  const qs = new URLSearchParams({ sku });
  if (warehouseId && warehouseId !== 'ALL') qs.set('warehouse_id', warehouseId);
  return warehouseFetch<{ records: StockCardLedgerRow[] }>(
    `/api/warehouse/stock-card?${qs.toString()}`
  );
}

export function fetchStockTakes(status?: string) {
  const qs = status ? `?status=${encodeURIComponent(status)}` : '';
  return warehouseFetch<{ records: StockTakeSession[] }>(`/api/warehouse/stock-takes${qs}`);
}

export function fetchStockTakeDetail(id: string) {
  return warehouseFetch<{ record: StockTakeSession }>(
    `/api/warehouse/stock-takes/${encodeURIComponent(id)}`
  );
}

export function startStockTake(payload: {
  warehouse_id: string;
  scope: 'FULL' | 'PARTIAL';
  remark?: string;
}) {
  return warehouseFetch<{ ok: boolean; record: StockTakeSession }>('/api/warehouse/stock-takes', {
    method: 'POST',
    body: JSON.stringify({ ...payload, status: 'Counting' }),
  });
}

export function joinStockTake(id: string) {
  return warehouseFetch<{ ok: boolean; record: StockTakeSession }>(
    `/api/warehouse/stock-takes/${encodeURIComponent(id)}/join`,
    { method: 'POST', body: JSON.stringify({}) }
  );
}

export function lockStockTakeSku(id: string, sku: string, action: 'lock' | 'unlock') {
  return warehouseFetch<{
    ok: boolean;
    locked_by_other?: boolean;
    locked_by?: { user_id: string; user_name: string; locked_at: number };
    active_locks: Record<string, { user_id: string; user_name: string; locked_at: number }>;
  }>(`/api/warehouse/stock-takes/${encodeURIComponent(id)}/lock`, {
    method: 'POST',
    body: JSON.stringify({ sku, action }),
  });
}

export function saveStockTakeItem(
  id: string,
  payload: {
    sku: string;
    counted_batches: ExpiryBatchEntry[];
    release_lock?: boolean;
  }
) {
  return warehouseFetch<{ ok: boolean; item: StockTakeItem; record: StockTakeSession }>(
    `/api/warehouse/stock-takes/${encodeURIComponent(id)}/item`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }
  );
}

export function submitFinalStockTake(id: string) {
  return warehouseFetch<{ ok: boolean; record: StockTakeSession }>(
    `/api/warehouse/stock-takes/${encodeURIComponent(id)}/submit`,
    { method: 'POST', body: JSON.stringify({}) }
  );
}

import { apiFetch } from "./api";

export interface WarehouseLocationRecord {
  id: string;
  name: string;
  address: string;
  channels: string[];
  is_active: boolean;
  created_at: number;
  updated_at: number;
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
  last_updated_at: number;
}

export interface WarehouseInventoryResponse {
  date: string;
  warehouse_id: string;
  is_today: boolean;
  last_updated_at: number;
  items: WarehouseInventoryItem[];
}

export interface StockLedgerRecord {
  id: string;
  warehouse_id: string;
  warehouse_name: string;
  tx_id?: string;
  sku: string;
  product_id: string;
  product_name: string;
  bucket: "AVAILABLE" | "ON_HOLD" | "QUARANTINE" | string;
  direction: "IN" | "OUT" | string;
  doc_type: string;
  doc_id: string;
  doc_no: string;
  qty_ea: number;
  balance_after_ea: number;
  unit_price_ea: number;
  transacted_at: number;
  created_by: string;
  remark: string;
}

export interface DisposeRecord {
  id: string;
  dispose_no: string;
  warehouse_id: string;
  warehouse_name: string;
  sku: string;
  product_name: string;
  source_bucket: "AVAILABLE" | "QUARANTINE" | string;
  source_doc_no: string;
  qty_ea: number;
  reason: string;
  remark: string;
  disposed_at: number;
  created_by: string;
}

export interface SupplierOrderItem {
  line_type?: "product" | "fee";
  sku: string;
  product_name: string;
  uom?: string;
  pack_size?: string;
  packing?: number;
  description?: string;
  ordered_qty_ea: number;
  received_qty_ea: number;
  unit_price_ea: number;
}

export interface SupplierDocumentRecord {
  id: string;
  so_id: string;
  so_number: string;
  doc_type: "INV" | "DN" | "CN";
  doc_seq: number;
  doc_label: string;
  doc_number: string;
  amount: number;
  file_url: string;
  remark: string;
  uploaded_by: string;
  uploaded_at: number;
}

export interface SupplierPaymentRecord {
  id: string;
  so_id: string;
  so_number: string;
  payment_date: number;
  amount: number;
  payment_method: string;
  reference_no: string;
  file_url: string;
  remark: string;
  created_by: string;
  created_at: number;
}

export interface WarehouseGrnRecord {
  id: string;
  grn_number: string;
  warehouse_id: string;
  so_id: string;
  so_number: string;
  grn_seq: number;
  is_partial: boolean;
  has_extra: boolean;
  items: Array<{
    sku: string;
    product_name: string;
    ordered_qty_ea: number;
    received_qty_ea: number;
    extra_qty_ea: number;
    unit_price_ea: number;
  }>;
  received_at: number;
  received_by: string;
  remark: string;
}

export interface SupplierOrderRecord {
  id: string;
  so_number: string;
  warehouse_id: string;
  sheet_id?: string;
  sheet_name?: string;
  display_unit?: string;
  supplier_id: string;
  supplier_name: string;
  status: string;
  order_date: number;
  expected_date: number | null;
  items: SupplierOrderItem[];
  total_amount: number;
  remark: string;
  created_by: string;
  created_at: number;
  updated_at: number;
  documents?: SupplierDocumentRecord[];
  payments?: SupplierPaymentRecord[];
  grns?: WarehouseGrnRecord[];
}

export interface TiktokOutputItem {
  sku: string;
  product_name: string;
  qty_ea: number;
  land_price?: number;
  line_total?: number;
}

export interface TiktokOutputRecord {
  id: string;
  output_month: string;
  shop_name: string;
  warehouse_id: string;
  warehouse_name: string;
  order_count: number;
  total_qty_ea: number;
  total_amount?: number;
  items: TiktokOutputItem[];
  million_ref: string;
  do_number?: string;
  do_file_url?: string;
  invoice_number: string;
  invoice_amount: number;
  invoice_file_url: string;
  payment_status: "Unpaid" | "Paid" | string;
  payment_date: number | null;
  payment_ref: string;
  status: "Draft" | "Confirmed" | string;
  stock_out_at: number | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface TiktokOutputPreview {
  month: string;
  shop_id: string;
  shop_name: string;
  order_count: number;
  total_qty: number;
  total_amount: number;
  items: TiktokOutputItem[];
  unmapped_skus: string[];
}

export function getSgTodayIso(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function getLastMonthIso(): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function formatCtnEa(qtyEa: number, packQty: number): string {
  const ea = Math.trunc(Number(qtyEa) || 0);
  if (ea === 0) return "0";
  const pack = Math.max(1, Math.trunc(Number(packQty) || 1));
  const sign = ea < 0 ? "-" : "";
  const abs = Math.abs(ea);
  const ctn = Math.floor(abs / pack);
  const rem = abs % pack;
  if (ctn > 0 && rem > 0) return `${sign}${ctn} CTN ${rem} EA`;
  if (ctn > 0) return `${sign}${ctn} CTN`;
  return `${sign}${rem} EA`;
}

export function formatEpochDate(epochMs: number | null | undefined, withTime = false): string {
  if (!epochMs) return "-";
  const d = new Date(epochMs);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  if (!withTime) return `${dd}/${mm}/${yyyy}`;
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export function fetchWarehouseLocations() {
  return apiFetch<{ locations: WarehouseLocationRecord[] }>("/api/warehouse/locations");
}

export function createWarehouseLocation(payload: {
  name: string;
  address?: string;
  channels: string[];
}) {
  return apiFetch<{ ok: boolean; location: WarehouseLocationRecord }>("/api/warehouse/locations", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateWarehouseLocation(
  id: string,
  payload: { name?: string; address?: string; channels?: string[]; is_active?: boolean }
) {
  return apiFetch<{ ok: boolean; location: WarehouseLocationRecord }>(
    `/api/warehouse/locations/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function fetchWarehouseInventory(date?: string, warehouseId = "ALL") {
  const qs = new URLSearchParams();
  if (date) qs.set("date", date);
  if (warehouseId) qs.set("warehouse_id", warehouseId);
  const s = qs.toString();
  return apiFetch<WarehouseInventoryResponse>(`/api/warehouse/inventory${s ? `?${s}` : ""}`);
}

export function postStartQuantity(payload: {
  warehouse_id?: string;
  items: Array<{ sku: string; product_id?: string; product_name?: string; qty_ea: number }>;
  photos?: string[];
  remark?: string;
}) {
  return apiFetch<{ ok: boolean; updated: number }>("/api/warehouse/start-qty", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function postStockMovement(payload: {
  warehouse_id?: string;
  from_warehouse_id?: string;
  to_warehouse_id?: string;
  movement_type: "IN" | "OUT" | "ADJUST_UP" | "ADJUST_DOWN" | "TRANSFER";
  source?: "GRTN" | "SO" | "WAREHOUSE" | "QUARANTINE" | "ADJUSTMENT" | "TRANSFER";
  so_id?: string;
  grtn_number?: string;
  reason?: string;
  remark?: string;
  photos?: string[];
  items: Array<{ sku: string; product_id?: string; product_name?: string; qty_ea: number; unit_price_ea?: number }>;
}) {
  return apiFetch<{ ok: boolean; type: string; grn?: WarehouseGrnRecord; so_status?: string; doc_no?: string }>(
    "/api/warehouse/stock-movement",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export interface StockSummaryRow {
  sku: string;
  product_name: string;
  start_balance_ea: number;
  in_ea: number;
  out_ea: number;
  net_ea: number;
  balance_ea: number;
}

export interface WarehouseTransactionItem {
  sku: string;
  product_id?: string;
  product_name?: string;
  qty_ea: number;
  unit_price_ea?: number;
}

export interface WarehouseTransactionRecord {
  id: string;
  doc_no: string;
  tx_type: string;
  warehouse_id: string;
  warehouse_name: string;
  to_warehouse_id: string;
  to_warehouse_name: string;
  so_id: string;
  grtn_number: string;
  reason: string;
  remark: string;
  items: WarehouseTransactionItem[];
  photos: string[];
  million_ref: string;
  is_sealed: boolean;
  sealed_at: number | null;
  sealed_by: string;
  total_qty_ea: number;
  tx_date: number;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface WarehouseLockSettings {
  id: string;
  lock_enabled: boolean;
  lock_mode: "3_months" | "custom_date" | string;
  lock_before_date: string;
  updated_by: string;
  updated_at: number;
}

export function fetchStockCard(
  params: { sku?: string; doc_type?: string; warehouse_id?: string; from?: string; to?: string } = {}
) {
  const qs = new URLSearchParams();
  if (params.sku) qs.set("sku", params.sku);
  if (params.doc_type) qs.set("doc_type", params.doc_type);
  if (params.warehouse_id && params.warehouse_id !== "ALL") qs.set("warehouse_id", params.warehouse_id);
  if (params.from) qs.set("from", params.from);
  if (params.to) qs.set("to", params.to);
  const s = qs.toString();
  return apiFetch<{ records: StockLedgerRecord[]; summary: StockSummaryRow[] }>(
    `/api/warehouse/stock-card${s ? `?${s}` : ""}`
  );
}

export function fetchWarehouseTransactions(warehouseId = "ALL") {
  const qs = warehouseId && warehouseId !== "ALL" ? `?warehouse_id=${encodeURIComponent(warehouseId)}` : "";
  return apiFetch<{
    records: WarehouseTransactionRecord[];
    lock_settings: WarehouseLockSettings;
    lock_cutoff_ms: number | null;
  }>(`/api/warehouse/transactions${qs}`);
}

export function updateWarehouseTransaction(
  id: string,
  payload: { items: WarehouseTransactionItem[]; remark?: string; reason?: string }
) {
  return apiFetch<{ ok: boolean; transaction: WarehouseTransactionRecord }>(
    `/api/warehouse/transactions/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function deleteWarehouseTransaction(id: string) {
  return apiFetch<{ ok: boolean; deleted_id: string }>(
    `/api/warehouse/transactions/${encodeURIComponent(id)}`,
    { method: "DELETE" }
  );
}

export function sealWarehouseTransactions(ids: string[], millionRef: string) {
  return apiFetch<{ ok: boolean; million_ref: string; sealed_count: number }>(
    "/api/warehouse/transactions/seal",
    {
      method: "POST",
      body: JSON.stringify({ ids, million_ref: millionRef }),
    }
  );
}

export function fetchWarehouseLockSettings() {
  return apiFetch<{ settings: WarehouseLockSettings; lock_cutoff_ms: number | null }>(
    "/api/warehouse/lock-settings"
  );
}

export function updateWarehouseLockSettings(payload: Partial<WarehouseLockSettings>) {
  return apiFetch<{ ok: boolean; settings: WarehouseLockSettings; lock_cutoff_ms: number | null }>(
    "/api/warehouse/lock-settings",
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    }
  );
}

export function fetchDisposeRecords(warehouseId = "ALL") {
  const qs = warehouseId && warehouseId !== "ALL" ? `?warehouse_id=${encodeURIComponent(warehouseId)}` : "";
  return apiFetch<{ records: DisposeRecord[] }>(`/api/warehouse/dispose-records${qs}`);
}

export function fetchWarehouseSources() {
  return apiFetch<{
    quarantine_snapshots: Array<{ sku: string; quarantine_qty_ea: number }>;
    supplier_orders: SupplierOrderRecord[];
    grtns: Array<{ grtn_number: string; doc_number: string; buyer_name: string }>;
    locations: WarehouseLocationRecord[];
  }>("/api/warehouse/sources");
}

export function fetchSupplierOrders() {
  return apiFetch<{ orders: SupplierOrderRecord[] }>("/api/warehouse/supplier-orders");
}

export function createSupplierOrder(payload: {
  warehouse_id?: string;
  sheet_id?: string;
  sheet_name?: string;
  display_unit?: "EA" | "CTN";
  supplier_id?: string;
  supplier_name: string;
  order_date?: number;
  expected_date?: number | null;
  remark?: string;
  items: Array<{
    line_type?: "product" | "fee";
    sku: string;
    product_name: string;
    uom?: string;
    pack_size?: string;
    packing?: number;
    description?: string;
    ordered_qty_ea: number;
    unit_price_ea: number;
  }>;
}) {
  return apiFetch<{ ok: boolean; order: SupplierOrderRecord }>("/api/warehouse/supplier-orders", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function uploadSupplierDocument(
  soId: string,
  payload: {
    doc_type: "INV" | "DN" | "CN";
    doc_number?: string;
    amount?: number;
    file_base64?: string;
    file_url?: string;
    remark?: string;
  }
) {
  return apiFetch<{ ok: boolean; document: SupplierDocumentRecord; so_status: string }>(
    `/api/warehouse/supplier-orders/${encodeURIComponent(soId)}/documents`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function createSupplierPayment(
  soId: string,
  payload: {
    payment_date?: number;
    amount: number;
    payment_method?: string;
    reference_no?: string;
    file_base64?: string;
    remark?: string;
  }
) {
  return apiFetch<{ ok: boolean; payment: SupplierPaymentRecord }>(
    `/api/warehouse/supplier-orders/${encodeURIComponent(soId)}/payments`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function fetchTiktokOutputs(month?: string) {
  const qs = month ? `?month=${encodeURIComponent(month)}` : "";
  return apiFetch<{ records: TiktokOutputRecord[] }>(`/api/warehouse/tiktok-outputs${qs}`);
}

export function fetchAndAggregateTiktokOrders(month: string) {
  return apiFetch<{ ok: boolean; month: string; shops_count: number; records: TiktokOutputRecord[] }>(
    "/api/warehouse/tiktok-outputs/fetch",
    {
      method: "POST",
      body: JSON.stringify({ month }),
    }
  );
}

export function previewTiktokOutput(payload: {
  month: string;
  shop_id: string;
  shop_name: string;
}) {
  return apiFetch<TiktokOutputPreview>("/api/warehouse/tiktok-outputs/preview", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function saveTiktokOutput(payload: {
  month: string;
  shop_name: string;
  order_count: number;
  total_qty: number;
  total_amount: number;
  items: TiktokOutputItem[];
}) {
  return apiFetch<{ ok: boolean; record: TiktokOutputRecord }>(
    "/api/warehouse/tiktok-outputs",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function confirmTiktokOutput(id: string, doNumber: string) {
  return apiFetch<{ ok: boolean; record: TiktokOutputRecord }>(
    `/api/warehouse/tiktok-outputs/${encodeURIComponent(id)}/confirm`,
    {
      method: "POST",
      body: JSON.stringify({ do_number: doNumber, million_ref: doNumber }),
    }
  );
}

export function uploadTiktokOutputInvoice(
  id: string,
  payload: {
    invoice_number?: string;
    invoice_amount?: number;
    file_base64?: string;
    payment_status?: "Unpaid" | "Paid";
    payment_ref?: string;
  }
) {
  return apiFetch<{ ok: boolean; record: TiktokOutputRecord }>(
    `/api/warehouse/tiktok-outputs/${encodeURIComponent(id)}/invoice`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

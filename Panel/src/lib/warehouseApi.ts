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
  sales_qty_ea?: number;
  recovery_qty_ea?: number;
  land_price?: number;
  line_total?: number;
}

export interface TiktokOutputAdRecord {
  id: string;
  date: string;
  amount: number;
  image_url?: string;
  image_name?: string;
  created_at?: number;
}

export interface TiktokOutputRecord {
  id: string;
  output_month: string;
  shop_name: string;
  buyer_name?: string;
  billing_address?: string;
  term_pay?: string;
  warehouse_id: string;
  warehouse_name: string;
  customer_count?: number;
  customer_paid_amount?: number;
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
  payment_proof_urls?: Array<{ name: string; url: string; uploaded_at?: number }>;
  ads_records?: TiktokOutputAdRecord[];
  status: "Draft" | "Confirmed" | string;
  stock_out_at: number | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export interface TiktokOutputUnmappedOrder {
  order_id: string;
  create_time: number;
  item_index: number;
  product_name: string;
  seller_sku: string;
  quantity: number;
}

export interface TiktokOutputPreview {
  month: string;
  shop_id: string;
  shop_name: string;
  customer_count?: number;
  customer_paid_amount?: number;
  order_count: number;
  total_qty: number;
  total_amount: number;
  items: TiktokOutputItem[];
  unmapped_skus: string[];
  unmapped_orders?: TiktokOutputUnmappedOrder[];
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

export interface LockSettingsPending {
  lock_enabled: boolean;
  lock_mode: "3_months" | "custom_date" | string;
  lock_before_date: string;
  requested_by: string;
  requested_by_id: string;
  requested_at: number;
}

export interface WarehouseLockSettings {
  id: string;
  lock_enabled: boolean;
  lock_mode: "3_months" | "custom_date" | string;
  lock_before_date: string;
  lock_pending?: LockSettingsPending | null;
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
  shop_id?: string;
  shop_name: string;
  customer_count?: number;
  customer_paid_amount?: number;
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

export function refetchTiktokOutput(id: string) {
  return apiFetch<{ ok: boolean; record: TiktokOutputRecord; unmapped_skus: string[] }>(
    `/api/warehouse/tiktok-outputs/${encodeURIComponent(id)}/refetch`,
    {
      method: "POST",
      body: JSON.stringify({}),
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
    proof_files?: Array<{ name: string; base64: string }>;
    existing_proof_urls?: Array<{ name: string; url: string; uploaded_at?: number }>;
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

export interface StockCutoffPending {
  requested_date: string;
  requested_by: string;
  requested_by_id: string;
  requested_at: number;
}

export interface StockCutoffLog {
  action: string;
  date: string;
  by: string;
  approved_by?: string;
  at: number;
}

export interface StockCutoffSettingsResponse {
  stock_cutoff_date: string;
  stock_cutoff_pending: StockCutoffPending | null;
  stock_cutoff_logs: StockCutoffLog[];
}

export function requestLockSettingsChange(payload: {
  lock_enabled: boolean;
  lock_mode: "3_months" | "custom_date";
  lock_before_date: string;
  current_password: string;
}) {
  return apiFetch<{ ok: boolean; settings: WarehouseLockSettings; lock_cutoff_ms: number | null }>(
    "/api/warehouse/lock-settings/request",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function approveLockSettingsChange(
  decision: "approve" | "reject",
  currentPassword: string
) {
  return apiFetch<{
    ok: boolean;
    decision: "approve" | "reject";
    settings: WarehouseLockSettings;
    lock_cutoff_ms: number | null;
  }>("/api/warehouse/lock-settings/approve", {
    method: "POST",
    body: JSON.stringify({ decision, current_password: currentPassword }),
  });
}

export function fetchStockCutoffSettings() {
  return apiFetch<StockCutoffSettingsResponse>("/api/warehouse/stock-cutoff");
}

export function requestStockCutoffChange(newDate: string, currentPassword: string) {
  return apiFetch<StockCutoffSettingsResponse & { ok: boolean; mode: "applied" | "pending" }>(
    "/api/warehouse/stock-cutoff/request",
    {
      method: "POST",
      body: JSON.stringify({ new_date: newDate, current_password: currentPassword }),
    }
  );
}

export function approveStockCutoffChange(
  decision: "approve" | "reject",
  currentPassword: string
) {
  return apiFetch<StockCutoffSettingsResponse & { ok: boolean; decision: "approve" | "reject" }>(
    "/api/warehouse/stock-cutoff/approve",
    {
      method: "POST",
      body: JSON.stringify({ decision, current_password: currentPassword }),
    }
  );
}

export interface AccountingRefDocLink {
  doc_type: string;
  label: string;
  doc_number: string;
}

export interface AccountingArchiveItem {
  sku: string;
  product_name: string;
  qty: number;
  unit_price: number;
  tax_type?: "SR9" | "ZR" | string;
  approved?: boolean;
}

export interface AccountingLogEntry {
  action: string;
  actionBy: string;
  remark?: string;
  timestamp: number;
}

export interface UnifiedTaxInvoiceRow {
  id: string;
  record_origin?: "flow" | "import" | string;
  is_locked?: boolean;
  is_mismatch?: boolean;
  mismatch_reason?: string;
  to_be_inspect?: boolean;
  archive_month?: string;
  doc_number: string;
  invoice_number: string;
  pending_million: boolean;
  invoice_date: number;
  source: "B2B" | "Cash Sales" | "TikTok" | "Consignment" | "Archive" | "Mismatch" | string;
  buyer_id: string;
  bill_to: string;
  term_pay: string;
  billing_address: string;
  ref_document: string;
  ref_docs?: AccountingRefDocLink[];
  total: number;
  source_record_id: string;
  raw_data?: Record<string, unknown>;
  edited_data?: Record<string, unknown> | null;
  snapshot_payload?: { items?: AccountingArchiveItem[] };
  logs?: AccountingLogEntry[];
  b2b_order?: Record<string, unknown>;
  tiktok_record?: TiktokOutputRecord & {
    buyer_name?: string;
    billing_address?: string;
    term_pay?: string;
  };
}

export interface UnifiedCreditNoteRow {
  id: string;
  record_origin?: "flow" | "import" | string;
  is_locked?: boolean;
  is_mismatch?: boolean;
  mismatch_reason?: string;
  to_be_inspect?: boolean;
  archive_month?: string;
  doc_number: string;
  cn_number: string;
  pending_million: boolean;
  cn_date: number;
  source: "B2B Return" | "Consignment Return" | "Archive" | "Mismatch" | string;
  buyer_id: string;
  bill_to: string;
  term_pay: string;
  billing_address: string;
  ref_document: string;
  ref_docs?: AccountingRefDocLink[];
  total: number;
  source_record_id: string;
  raw_data?: Record<string, unknown>;
  edited_data?: Record<string, unknown> | null;
  snapshot_payload?: { items?: AccountingArchiveItem[] };
  logs?: AccountingLogEntry[];
  return_order?: Record<string, unknown>;
}

export function fetchTaxInvoices(params: { from_month?: string; to_month?: string; tab?: string } = {}) {
  const qs = new URLSearchParams();
  if (params.from_month) qs.set("from_month", params.from_month);
  if (params.to_month) qs.set("to_month", params.to_month);
  if (params.tab) qs.set("tab", params.tab);
  const q = qs.toString();
  return apiFetch<{ records: UnifiedTaxInvoiceRow[]; from_month: string; to_month: string }>(
    `/api/accounting-docs/tax-invoices${q ? `?${q}` : ""}`
  );
}

export function fetchCreditNotes(params: { from_month?: string; to_month?: string; tab?: string } = {}) {
  const qs = new URLSearchParams();
  if (params.from_month) qs.set("from_month", params.from_month);
  if (params.to_month) qs.set("to_month", params.to_month);
  if (params.tab) qs.set("tab", params.tab);
  const q = qs.toString();
  return apiFetch<{ records: UnifiedCreditNoteRow[]; from_month: string; to_month: string }>(
    `/api/accounting-docs/credit-notes${q ? `?${q}` : ""}`
  );
}

export interface ParsedMillionXmlRecord {
  ref_no: string;
  doc_number?: string;
  date_ms: number;
  archive_month: string;
  bill_to: string;
  term_pay: string;
  total: number;
  items: AccountingArchiveItem[];
  raw_xml: Record<string, unknown>;
}

function parseXmlDateMs(raw: string): number {
  const s = raw.trim();
  if (!s) return 0;
  // DD/MM/YYYY or DD-MM-YYYY
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmy) {
    return new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]), 4, 0, 0)).getTime();
  }
  // YYYY-MM-DD
  const ymd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (ymd) {
    return new Date(Date.UTC(Number(ymd[1]), Number(ymd[2]) - 1, Number(ymd[3]), 4, 0, 0)).getTime();
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? 0 : t;
}

export function parseMillionXmlRecords(xmlText: string): ParsedMillionXmlRecord[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, "text/xml");
  const parseErr = doc.querySelector("parsererror");
  if (parseErr) throw new Error("Invalid XML file format.");

  const candidateTags = ["Row", "row", "RECORD", "record", "INVOICE", "invoice", "ictranh", "ICTRANH", "CN"];
  let nodes: Element[] = [];
  for (const tag of candidateTags) {
    const found = Array.from(doc.getElementsByTagName(tag));
    if (found.length > 0) {
      nodes = found;
      break;
    }
  }
  if (nodes.length === 0 && doc.documentElement) {
    nodes = Array.from(doc.documentElement.children);
  }

  const getTagVal = (el: Element, keys: string[]): string => {
    for (const k of keys) {
      const attr = el.getAttribute(k);
      if (attr !== null && attr.trim()) return attr.trim();
      const child =
        Array.from(el.children).find((c) => c.tagName.toUpperCase() === k.toUpperCase()) ||
        el.getElementsByTagName(k)[0];
      if (child && child.textContent && child.textContent.trim()) {
        return child.textContent.trim();
      }
    }
    return "";
  };

  const grouped = new Map<string, ParsedMillionXmlRecord>();
  for (const el of nodes) {
    const refNo = getTagVal(el, ["REFNO", "INVNO", "CNNO", "DOCNO", "InvoiceNo", "RefNo"]);
    if (!refNo) continue;

    const rawDate = getTagVal(el, ["DATE", "INVDATE", "TRNDATE", "DocDate", "InvoiceDate"]);
    const dateMs = parseXmlDateMs(rawDate);
    const ym = dateMs
      ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore", year: "numeric", month: "2-digit" })
          .format(new Date(dateMs))
          .slice(0, 7)
      : "";
    const billTo = getTagVal(el, ["CUSTNAME", "NAME", "BILLTO", "CustomerName", "Name"]) || "-";
    const termPay = getTagVal(el, ["TERM", "TERMS", "TERMPAY", "PaymentTerms"]) || "-";
    const totalRaw = getTagVal(el, ["GROSS", "TOTAL", "AMOUNT", "NET", "INVAMT", "GrandTotal", "Amount"]);
    const totalVal = Number(totalRaw.replace(/[^0-9.-]/g, "")) || 0;

    const sku = getTagVal(el, ["ITEMNO", "SKU", "CODE", "ItemCode"]);
    const desc = getTagVal(el, ["DESP", "DESC", "DESCRIPTION", "ProductName"]);
    const qty = Number(getTagVal(el, ["QTY", "QUANTITY", "Qty"]).replace(/[^0-9.-]/g, "")) || 0;
    const price = Number(getTagVal(el, ["PRICE", "UPRICE", "UNITPRICE", "Price"]).replace(/[^0-9.-]/g, "")) || 0;

    const rawObj: Record<string, unknown> = { bill_to: billTo, term_pay: termPay, ref_no: refNo, date: rawDate, total: totalVal };
    for (const ch of Array.from(el.children)) {
      if (ch.children.length === 0 && ch.textContent) {
        rawObj[ch.tagName] = ch.textContent.trim();
      }
    }

    const existing = grouped.get(refNo.toUpperCase());
    if (existing) {
      if (sku || desc) {
        existing.items.push({ sku: sku || "-", product_name: desc || sku || "-", qty: qty || 1, unit_price: price, tax_type: "SR9" });
      }
      if (totalVal > existing.total) existing.total = totalVal;
    } else {
      const items: AccountingArchiveItem[] = [];
      if (sku || desc) {
        items.push({ sku: sku || "-", product_name: desc || sku || "-", qty: qty || 1, unit_price: price, tax_type: "SR9" });
      }
      grouped.set(refNo.toUpperCase(), {
        ref_no: refNo,
        doc_number: refNo,
        date_ms: dateMs,
        archive_month: ym,
        bill_to: billTo,
        term_pay: termPay,
        total: Math.round(totalVal * 100) / 100,
        items,
        raw_xml: rawObj,
      });
    }
  }

  return Array.from(grouped.values());
}

export function verifyAccountingXml(payload: {
  kind: "invoice" | "cn";
  selected_months: string[];
  actor: string;
  records: ParsedMillionXmlRecord[];
}) {
  return apiFetch<{
    ok: boolean;
    verified_locked: number;
    mismatches: number;
    imported_archive: number;
  }>("/api/accounting-docs/verify-xml", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function resetAccountingMonth(payload: { kind: "invoice" | "cn"; month: string }) {
  return apiFetch<{ ok: boolean; month: string }>("/api/accounting-docs/reset-month", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function toggleAccountingLock(payload: {
  kind: "invoice" | "cn";
  id: string;
  ref_number: string;
  actor: string;
}) {
  return apiFetch<{ ok: boolean; is_locked: boolean }>("/api/accounting-docs/toggle-lock", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateAccountingArchive(
  id: string,
  payload: {
    kind: "invoice" | "cn";
    buyer_id?: string;
    is_cash_sales?: boolean;
    items?: AccountingArchiveItem[];
    actor: string;
  }
) {
  return apiFetch<{ ok: boolean }>(`/api/accounting-docs/archive/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function resetAccountingArchive(id: string, payload: { kind: "invoice" | "cn"; actor: string }) {
  return apiFetch<{ ok: boolean }>(`/api/accounting-docs/archive/${encodeURIComponent(id)}/reset`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface B2cOutputRecord {
  id: string;
  output_month: string;
  customer_count?: number;
  order_count: number;
  total_qty_ea: number;
  total_amount: number;
  cost_goods?: number;
  items: Array<{ sku: string; product_name: string; qty_ea: number }>;
  order_doc_numbers: string[];
  payment_transactions: Array<{
    doc_number?: string;
    or_number?: string;
    customer_name?: string;
    reference?: string;
    amount?: number;
    paid_at?: number;
    proof_url?: string;
  }>;
  ads_records?: TiktokOutputAdRecord[];
  invoice_number: string;
  invoice_amount: number;
  status: string;
  created_by: string;
  created_at: number;
  updated_at: number;
}

export function fetchRetailSettings() {
  return apiFetch<{
    min_order_amount: number;
    b2c_buyer_id: string;
    b2c_buyer_name: string;
  }>("/api/orders/retail/settings");
}

export function updateRetailSettings(payload: {
  min_order_amount?: number;
  b2c_buyer_id?: string;
  b2c_buyer_name?: string;
}) {
  return apiFetch<{ ok: boolean }>("/api/orders/retail/settings", {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function verifyB2cPayment(docNumber: string) {
  return apiFetch<{ ok: boolean }>(
    `/api/orders/retail/orders/${encodeURIComponent(docNumber)}/verify-payment`,
    { method: "POST", body: JSON.stringify({}) }
  );
}

export function checkB2cOrderStock(docNumber: string) {
  return apiFetch<{
    before_cutoff: boolean;
    can_issue: boolean;
    items: Array<{
      sku: string;
      product_name: string;
      qty: number;
      avail: number;
      ok: boolean;
    }>;
  }>(`/api/orders/retail/orders/${encodeURIComponent(docNumber)}/stock-check`);
}

export function issueB2cDo(
  docNumber: string,
  payload?: {
    delivery_date?: number;
    remark?: string;
    buyer_details_patch?: Record<string, unknown>;
    items?: Array<{
      sku: string;
      product_name?: string;
      uom?: string;
      packing?: number | null;
      qty: number;
      unit_price?: number;
      tax_type?: string;
      remark?: string;
      remarks?: string[];
    }>;
  }
) {
  return apiFetch<{ ok: boolean; do_number: string }>(
    `/api/orders/retail/orders/${encodeURIComponent(docNumber)}/issue-do`,
    { method: "POST", body: JSON.stringify(payload || {}) }
  );
}

export function fetchB2cOutputs() {
  return apiFetch<{ records: B2cOutputRecord[] }>("/api/orders/retail/outputs");
}

export function fetchAndAggregateB2cOrders(month: string) {
  return apiFetch<{ ok: boolean; record: B2cOutputRecord }>("/api/orders/retail/outputs/fetch", {
    method: "POST",
    body: JSON.stringify({ month }),
  });
}

export function saveB2cOutputInvoice(
  id: string,
  payload: { invoice_number: string; invoice_amount?: number }
) {
  return apiFetch<{ ok: boolean }>(`/api/orders/retail/outputs/${encodeURIComponent(id)}/invoice`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function saveB2cOutputAds(
  id: string,
  records: Array<{ id?: string; date: string; amount: number; image_url?: string; image_name?: string }>
) {
  return apiFetch<{ ok: boolean }>(`/api/orders/retail/outputs/${encodeURIComponent(id)}/ads`, {
    method: "POST",
    body: JSON.stringify({ records }),
  });
}

export function saveTiktokOutputAds(
  id: string,
  records: Array<{
    id?: string;
    date: string;
    amount: number;
    image_url?: string;
    image_name?: string;
    image_base64?: string;
  }>
) {
  return apiFetch<{ ok: boolean; record: TiktokOutputRecord }>(
    `/api/warehouse/tiktok-outputs/${encodeURIComponent(id)}/ads`,
    {
      method: "POST",
      body: JSON.stringify({ records }),
    }
  );
}

export interface RetailProductRecord {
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

export type RetailPriceRuleType = "coupon" | "spend" | "combine" | "qty_tier" | "buy_x_get_y";
export type RetailDiscountType = "fixed" | "percent" | "bundle_price" | "free_item";

export interface RetailPriceRuleRecord {
  id: string;
  name: string;
  rule_type: RetailPriceRuleType;
  coupon_code: string;
  discount_type: RetailDiscountType;
  discount_value: number;
  min_spend: number;
  min_qty: number;
  get_qty: number;
  target_skus: string[];
  gift_sku: string;
  usage_limit: number;
  used_count: number;
  start_at: number;
  end_at: number;
  is_active: boolean;
  created_at?: number;
  updated_at?: number;
}

export function fetchRetailProducts() {
  return apiFetch<{ products: RetailProductRecord[] }>("/api/orders/retail/products");
}

export function updateRetailProduct(
  sku: string,
  payload: { b2c_price?: number; b2c_cut_price?: number | null; b2c_moq?: number }
) {
  return apiFetch<{ ok: boolean }>(`/api/orders/retail/products/${encodeURIComponent(sku)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function fetchRetailPriceRules() {
  return apiFetch<{ rules: RetailPriceRuleRecord[] }>("/api/orders/retail/price-rules");
}

export function createRetailPriceRule(payload: Partial<RetailPriceRuleRecord>) {
  return apiFetch<{ ok: boolean; rule: RetailPriceRuleRecord }>("/api/orders/retail/price-rules", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function updateRetailPriceRule(id: string, payload: Partial<RetailPriceRuleRecord>) {
  return apiFetch<{ ok: boolean }>(`/api/orders/retail/price-rules/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
}

export function deleteRetailPriceRule(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/orders/retail/price-rules/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

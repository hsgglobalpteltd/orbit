import { Hono } from "hono";
import { supabaseQuery, type SupabaseEnv } from "../lib/supabase";
import type { AppEnv } from "./users";

export const accountingDocsRoutes = new Hono<AppEnv>();

type DocKind = "invoice" | "cn";

interface BuyerRow {
  id: string;
  buyer_name: string;
  company_details?: { company_name?: string } | null;
  payment_terms_days?: number;
  default_billing_address_id?: string;
}

interface BuyerAddressRow {
  id: string;
  buyer_id: string;
  address_type?: string;
  address?: string;
  postal_code?: string;
}

interface TiktokShopAuthRow {
  id: string;
  seller_name?: string;
  buyer_id?: string;
  buyer_name?: string;
}

interface ArchiveLogEntry {
  action: string;
  actionBy: string;
  remark?: string;
  timestamp: number;
}

interface ArchiveRow {
  id: string;
  record_origin: "flow" | "import" | string;
  is_locked: boolean;
  is_mismatch: boolean;
  mismatch_reason: string;
  doc_number: string;
  invoice_number?: string;
  cn_number?: string;
  invoice_date?: number;
  cn_date?: number;
  archive_month: string;
  source: string;
  buyer_id: string;
  bill_to: string;
  term_pay: string;
  billing_address: string;
  ref_document: string;
  ref_docs: Array<{ doc_type: string; label: string; doc_number: string }>;
  total: number;
  raw_data: Record<string, unknown>;
  edited_data?: Record<string, unknown> | null;
  snapshot_payload: Record<string, unknown>;
  logs: ArchiveLogEntry[];
  verified_by: string;
  verified_at?: number | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

function getSgCurrentMonth(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date())
    .slice(0, 7);
}

function epochToSgMonth(ts: number): string {
  if (!ts) return "";
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
  })
    .format(d)
    .slice(0, 7);
}

function shiftMonth(ym: string, delta: number): string {
  const m = ym.match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function resolveMonthRange(fromRaw?: string, toRaw?: string): { fromMonth: string; toMonth: string } {
  const curMonth = getSgCurrentMonth();
  const ymRe = /^\d{4}-\d{2}$/;
  const toMonth = toRaw && ymRe.test(toRaw) ? toRaw : curMonth;
  let fromMonth = fromRaw && ymRe.test(fromRaw) ? fromRaw : shiftMonth(toMonth, -1);
  if (fromMonth > toMonth) fromMonth = toMonth;

  // Enforce maximum 12-month range
  const [fy, fm] = fromMonth.split("-").map(Number);
  const [ty, tm] = toMonth.split("-").map(Number);
  const span = (ty - fy) * 12 + (tm - fm) + 1;
  if (span > 12) {
    fromMonth = shiftMonth(toMonth, -11);
  }
  return { fromMonth, toMonth };
}

function formatTermPay(daysRaw: unknown): string {
  const n = Number(daysRaw);
  if (!Number.isFinite(n)) return "-";
  if (n <= 0) return "COD";
  return `${Math.round(n)} Days`;
}

function buildBuyerResolver(buyers: BuyerRow[], addresses: BuyerAddressRow[]) {
  const byId = new Map<string, BuyerRow>();
  const byName = new Map<string, BuyerRow>();
  for (const b of buyers) {
    if (b.id) byId.set(b.id, b);
    const nm = String(b.buyer_name || "").trim().toUpperCase();
    if (nm) byName.set(nm, b);
    const co = String(b.company_details?.company_name || "").trim().toUpperCase();
    if (co && !byName.has(co)) byName.set(co, b);
  }

  const addrById = new Map<string, BuyerAddressRow>();
  for (const a of addresses) {
    if (a.id) addrById.set(a.id, a);
  }

  return (buyerId?: string, buyerName?: string) => {
    const matched =
      (buyerId ? byId.get(buyerId) : undefined) ||
      (buyerName ? byName.get(String(buyerName).trim().toUpperCase()) : undefined);
    if (!matched) {
      return {
        buyer_id: buyerId || "",
        bill_to: String(buyerName || "-").trim() || "-",
        term_pay: "-",
        billing_address: "",
      };
    }

    const addrRow = matched.default_billing_address_id
      ? addrById.get(matched.default_billing_address_id)
      : undefined;
    const addrType = String(addrRow?.address_type || "").toLowerCase();
    const isValidBilling = addrRow && (addrType === "billing" || addrType === "both");
    const billingAddress = isValidBilling
      ? [addrRow.address, addrRow.postal_code ? `Singapore ${addrRow.postal_code}` : ""]
          .filter(Boolean)
          .join(", ")
      : "";

    const companyName = String(matched.company_details?.company_name || "").trim();

    return {
      buyer_id: matched.id,
      bill_to: companyName || matched.buyer_name,
      term_pay: formatTermPay(matched.payment_terms_days ?? 30),
      billing_address: billingAddress,
    };
  };
}

async function loadBuyerLookup(env: SupabaseEnv) {
  const [buyers, addresses, shops] = await Promise.all([
    supabaseQuery<BuyerRow[]>(env, "buyer_registries", {
      select: "id,buyer_name,company_details,payment_terms_days,default_billing_address_id",
      limit: 2000,
    }).then((r) => r || []),
    supabaseQuery<BuyerAddressRow[]>(env, "buyer_addresses", {
      select: "id,buyer_id,address_type,address,postal_code",
      limit: 5000,
    }).then((r) => r || []),
    supabaseQuery<TiktokShopAuthRow[]>(env, "tiktok_auth", {
      select: "id,seller_name,buyer_id,buyer_name",
      limit: 100,
    }).then((r) => r || []),
  ]);
  return {
    buyers,
    resolveBuyer: buildBuyerResolver(buyers, addresses),
    shops,
  };
}

function computeB2BOrderTotal(o: Record<string, unknown>): number {
  const finalInv = (o.final_invoice as Record<string, unknown>) || {};
  const explicit =
    finalInv.grand_total ?? finalInv.total_incl_gst ?? finalInv.total_amount;
  if (explicit !== undefined && explicit !== null && Number.isFinite(Number(explicit)) && Number(explicit) > 0) {
    return Math.round(Number(explicit) * 100) / 100;
  }

  const orderItemsObj =
    o.order_items && !Array.isArray(o.order_items)
      ? (o.order_items as Record<string, unknown>)
      : {};
  const candidateLists = [
    finalInv.items,
    orderItemsObj.do_items,
    orderItemsObj.po_items,
    Array.isArray(o.order_items) ? o.order_items : [],
  ];
  const items =
    (candidateLists.find((lst) => Array.isArray(lst) && lst.length > 0) as Array<Record<string, unknown>>) ||
    [];

  if (items.length === 0) return 0;

  const defaultTax = String(finalInv.tax_type || "SR9");
  let totalTaxable = 0;
  let totalZeroTax = 0;
  let totalTax = 0;
  for (const it of items) {
    const qty = Number(it.qty ?? it.quantity ?? 0) || 0;
    const unitPrice = Number(it.unit_price ?? it.price ?? 0) || 0;
    const lineAmount =
      it.line_total !== undefined || it.total !== undefined
        ? Number(it.line_total ?? it.total ?? 0) || 0
        : unitPrice * qty;
    const itemTax = String(it.tax_type || defaultTax);
    if (itemTax === "ZR") {
      totalZeroTax += lineAmount;
    } else if (itemTax === "SR9i") {
      const taxable = lineAmount / 1.09;
      totalTaxable += taxable;
      totalTax += lineAmount - taxable;
    } else {
      totalTaxable += lineAmount;
      totalTax += lineAmount * 0.09;
    }
  }
  return Math.round((totalTaxable + totalZeroTax + totalTax) * 100) / 100;
}

async function loadLiveTaxInvoices(env: SupabaseEnv) {
  const [{ buyers, resolveBuyer, shops }, b2bOrders, tiktokOutputs, scanSales, b2cOutputs, settingsRows] = await Promise.all([
    loadBuyerLookup(env),
    supabaseQuery<Array<Record<string, unknown>>>(env, "orders", {
      filters: { channel: "B2B" },
      rawParams: ["status=neq.Cancelled", "status=neq.Deleted"],
      order: "create_date.desc",
      limit: 2000,
    }).then((r) => r || []),
    supabaseQuery<Array<Record<string, unknown>>>(env, "tiktok_orders_output", {
      order: "output_month.desc",
      limit: 500,
    }).then((r) => r || []),
    supabaseQuery<Array<Record<string, unknown>>>(env, "consignment_scan_sales", {
      order: "created_at.desc",
      limit: 1000,
    }).then((r) => r || []),
    supabaseQuery<Array<Record<string, unknown>>>(env, "b2c_outputs", {
      order: "output_month.desc",
      limit: 500,
    })
      .then((r) => r || [])
      .catch(() => []),
    supabaseQuery<Array<Record<string, unknown>>>(env, "orders_setting", {
      select: "b2c_buyer_id,b2c_buyer_name",
      filters: { id: "default" },
      limit: 1,
    })
      .then((r) => r || [])
      .catch(() => []),
  ]);

  const shopByName = new Map<string, TiktokShopAuthRow>();
  for (const s of shops) {
    const nm = String(s.seller_name || "").trim().toUpperCase();
    if (nm) shopByName.set(nm, s);
  }

  const rows: Array<Record<string, unknown>> = [];

  for (const o of b2bOrders) {
    const ref = (o.ref_document as Record<string, unknown>) || {};
    const finalInv = (o.final_invoice as Record<string, unknown>) || {};
    const buyerDetails = (o.buyer_details as Record<string, unknown>) || {};

    const hasAnyInvOrDo = Boolean(
      ref.inv_number ||
        finalInv.inv_number ||
        ref.million_inv_number ||
        finalInv.million_inv_number ||
        (String(o.fulfillment_status || "") === "Delivered" && ref.do_number)
    );
    if (!hasAnyInvOrDo) continue;

    const docNo = String(o.doc_number || "").trim();
    const explicitMillionInv = String(
      ref.million_inv_number || finalInv.million_inv_number || ""
    ).trim();
    const refInv = String(ref.inv_number || "").trim();
    const millionInv =
      explicitMillionInv || (refInv && refInv !== docNo ? refInv : "");

    const buyer = resolveBuyer(
      String(buyerDetails.buyer_id || ""),
      String(buyerDetails.buyer_name || "")
    );
    const total = computeB2BOrderTotal(o);
    const invDate = Number(
      finalInv.inv_date || ref.inv_date || o.delivery_date || o.create_date || 0
    );
    const refDocs: Array<{ doc_type: string; label: string; doc_number: string }> = [];
    if (String(o.po_number || "").trim()) {
      refDocs.push({ doc_type: "PO", label: "PO", doc_number: String(o.po_number).trim() });
    }
    if (String(ref.do_number || "").trim()) {
      refDocs.push({ doc_type: "DO", label: "DO", doc_number: String(ref.do_number).trim() });
    }
    if (String(ref.gdn_number || "").trim()) {
      refDocs.push({ doc_type: "GDN", label: "GDN", doc_number: String(ref.gdn_number).trim() });
    }

    const isDirectConsumer = String(buyerDetails.channel || "").trim() === "Direct Consumer";
    const resolvedBillTo = isDirectConsumer
      ? String(buyerDetails.buyer_name || "-").trim()
      : buyer.bill_to;
    const resolvedTermPay = isDirectConsumer
      ? "Cash"
      : buyer.buyer_id
      ? buyer.term_pay
      : Number(buyerDetails.payment_terms_days) === 0
      ? "Cash"
      : "-";
    const resolvedBillingAddr = buyer.buyer_id
      ? buyer.billing_address
      : String(buyerDetails.billing_address || "").trim();

    const enrichedB2bOrder = {
      ...o,
      buyer_details: {
        ...buyerDetails,
        buyer_name: resolvedBillTo,
        billing_address: resolvedBillingAddr,
      },
    };

    rows.push({
      id: `B2B-${docNo}`,
      doc_number: docNo,
      invoice_number: millionInv,
      pending_million: !millionInv,
      invoice_date: invDate,
      archive_month: epochToSgMonth(invDate),
      source: isDirectConsumer ? "Cash Sales" : "B2B",
      buyer_id: buyer.buyer_id,
      bill_to: resolvedBillTo,
      term_pay: resolvedTermPay,
      billing_address: resolvedBillingAddr,
      ref_document: refDocs.map((d) => `${d.label}:${d.doc_number}`).join(" · "),
      ref_docs: refDocs,
      total,
      source_record_id: docNo,
      b2b_order: enrichedB2bOrder,
      logs: Array.isArray(o.logs) ? o.logs : [],
    });
  }

  for (const r of tiktokOutputs) {
    const invNo = String(r.invoice_number || "").trim();
    const doNo = String(r.do_number || r.million_ref || "").trim();
    if (!invNo && !doNo) continue;

    const shopName = String(r.shop_name || "").trim();
    const linkedShop = shopByName.get(shopName.toUpperCase());
    const buyer = linkedShop?.buyer_id || linkedShop?.buyer_name
      ? resolveBuyer(linkedShop.buyer_id || "", linkedShop.buyer_name || "")
      : {
          buyer_id: "",
          bill_to: "-",
          term_pay: "-",
          billing_address: "",
        };

    let invDate = Number(r.updated_at || r.created_at || 0);
    const m = String(r.output_month || "").match(/^(\d{4})-(\d{2})$/);
    if (m) {
      invDate = new Date(Date.UTC(Number(m[1]), Number(m[2]), 1, -8, 0, 0)).getTime() - 1;
    }

    const ttRecord = {
      ...r,
      buyer_name: buyer.bill_to,
      billing_address: buyer.billing_address,
      term_pay: buyer.term_pay,
    };

    rows.push({
      id: `TT-${r.id}`,
      doc_number: String(r.id || ""),
      invoice_number: invNo,
      pending_million: !invNo,
      invoice_date: invDate,
      archive_month: String(r.output_month || "") || epochToSgMonth(invDate),
      source: "TikTok",
      buyer_id: buyer.buyer_id,
      bill_to: buyer.bill_to,
      term_pay: buyer.term_pay,
      billing_address: buyer.billing_address,
      ref_document: [String(r.id || ""), doNo].filter(Boolean).join(" · "),
      ref_docs: [{ doc_type: "TO", label: "TO", doc_number: String(r.id || "") }],
      total: Math.round((Number(r.invoice_amount) || 0) * 100) / 100,
      source_record_id: String(r.id || ""),
      tiktok_record: ttRecord,
      logs: [],
    });
  }

  for (const s of scanSales) {
    const invNo = String(s.inv_number || "").trim();
    if (!invNo && String(s.status || "") !== "Invoiced") continue;
    const buyer = resolveBuyer(String(s.buyer_id || ""), String(s.buyer_name || ""));
    const invDate = Number(s.invoiced_at || s.updated_at || s.created_at || 0);

    rows.push({
      id: `CS-${s.id}`,
      doc_number: String(s.ss_number || s.id || ""),
      invoice_number: invNo,
      pending_million: !invNo,
      invoice_date: invDate,
      archive_month: epochToSgMonth(invDate),
      source: "Consignment",
      buyer_id: buyer.buyer_id,
      bill_to: buyer.bill_to,
      term_pay: buyer.term_pay,
      billing_address: buyer.billing_address,
      ref_document: String(s.ss_number || ""),
      ref_docs: s.ss_number
        ? [{ doc_type: "SS", label: "SS", doc_number: String(s.ss_number) }]
        : [],
      total: Math.round((Number(s.total_invoice) || 0) * 100) / 100,
      source_record_id: String(s.id || ""),
      logs: [],
    });
  }

  // 4. B2C Output (Monthly)
  const b2cSet = settingsRows[0] || {};
  const b2cBuyer = resolveBuyer(
    String(b2cSet.b2c_buyer_id || ""),
    String(b2cSet.b2c_buyer_name || "RETAIL CONSUMER")
  );
  for (const b2c of b2cOutputs) {
    const invNo = String(b2c.invoice_number || "").trim();
    if (!invNo && Number(b2c.order_count || 0) === 0) continue;
    let invDate = Number(b2c.updated_at || b2c.created_at || 0);
    const m = String(b2c.output_month || "").match(/^(\d{4})-(\d{2})$/);
    if (m) {
      invDate = new Date(Date.UTC(Number(m[1]), Number(m[2]), 1, -8, 0, 0)).getTime() - 1;
    }
    rows.push({
      id: `B2C-${b2c.id}`,
      doc_number: String(b2c.id || ""),
      invoice_number: invNo,
      pending_million: !invNo,
      invoice_date: invDate,
      archive_month: String(b2c.output_month || "") || epochToSgMonth(invDate),
      source: "B2C",
      buyer_id: b2cBuyer.buyer_id,
      bill_to: b2cBuyer.bill_to,
      term_pay: b2cBuyer.buyer_id ? b2cBuyer.term_pay : "Cash",
      billing_address: b2cBuyer.billing_address,
      ref_document: String(b2c.id || ""),
      ref_docs: [],
      total: Math.round((Number(b2c.invoice_amount || b2c.total_amount || 0)) * 100) / 100,
      source_record_id: String(b2c.id || ""),
      logs: [],
    });
  }

  return { rows, buyers, resolveBuyer };
}

async function loadLiveCreditNotes(env: SupabaseEnv) {
  const [{ buyers, resolveBuyer }, returnOrders, consignmentReturns] = await Promise.all([
    loadBuyerLookup(env),
    supabaseQuery<Array<Record<string, unknown>>>(env, "orders_return", {
      rawParams: ["status=neq.Cancelled", "status=neq.Deleted"],
      order: "create_date.desc",
      limit: 2000,
    }).then((r) => r || []),
    supabaseQuery<Array<Record<string, unknown>>>(env, "consignment_orders", {
      filters: { order_type: "COR" },
      order: "created_at.desc",
      limit: 1000,
    }).then((r) => r || []),
  ]);

  const rows: Array<Record<string, unknown>> = [];

  for (const r of returnOrders) {
    const ref = (r.ref_document as Record<string, unknown>) || {};
    const finalCn = (r.final_cn as Record<string, unknown>) || {};
    const buyerDetails = (r.buyer_details as Record<string, unknown>) || {};
    const docNo = String(r.doc_number || "").trim();
    const grtnNo = String(ref.grtn_number || "").trim();
    const explicitMillionCn = String(
      ref.million_cn_number || finalCn.million_cn_number || ""
    ).trim();
    const refCn = String(ref.cn_number || "").trim();
    const cnNo = explicitMillionCn || (refCn && refCn !== docNo ? refCn : "");

    if (!grtnNo && !cnNo) continue;

    const buyer = resolveBuyer(
      String(buyerDetails.buyer_id || ""),
      String(buyerDetails.buyer_name || "")
    );
    const items = Array.isArray(r.return_items)
      ? (r.return_items as Array<Record<string, unknown>>)
      : [];
    const fallbackTotal = items.reduce(
      (s, it) => s + (Number(it.line_total ?? it.total ?? 0) || 0),
      0
    );
    const total = Number(
      finalCn.grand_total ?? finalCn.total_incl_gst ?? finalCn.total_amount ?? fallbackTotal
    );

    const rtvNo = String(r.rtv_number || r.po_number || "").trim();
    const cnRefDocs: Array<{ doc_type: string; label: string; doc_number: string }> = [];
    if (rtvNo) cnRefDocs.push({ doc_type: "RTV", label: "RTV", doc_number: rtvNo });
    if (grtnNo) cnRefDocs.push({ doc_type: "GRTN", label: "GRTN", doc_number: grtnNo });

    const cnDate = Number(finalCn.cn_date || ref.cn_date || r.pickup_date || r.create_date || 0);

    rows.push({
      id: `RO-${docNo}`,
      doc_number: docNo,
      cn_number: cnNo,
      pending_million: !cnNo,
      cn_date: cnDate,
      archive_month: epochToSgMonth(cnDate),
      source: "B2B Return",
      buyer_id: buyer.buyer_id,
      bill_to: buyer.bill_to,
      term_pay: buyer.term_pay,
      billing_address: buyer.billing_address,
      ref_document: [rtvNo, grtnNo].filter(Boolean).join(" · "),
      ref_docs: cnRefDocs,
      total: Math.round((Number.isFinite(total) ? total : 0) * 100) / 100,
      source_record_id: docNo,
      return_order: {
        ...r,
        buyer_details: {
          ...buyerDetails,
          buyer_name: buyer.bill_to,
          billing_address: buyer.billing_address,
        },
      },
      logs: Array.isArray(r.logs) ? r.logs : [],
    });
  }

  for (const cr of consignmentReturns) {
    const ref = (cr.ref_document as Record<string, unknown>) || {};
    const grtnNo = String(ref.grtn_number || "").trim();
    const cnNo = String(ref.cn_number || ref.million_cn_number || "").trim();
    if (!grtnNo && !cnNo) continue;

    const buyer = resolveBuyer(String(cr.buyer_id || ""), String(cr.buyer_name || ""));
    const corRefDocs: Array<{ doc_type: string; label: string; doc_number: string }> = [];
    if (String(cr.doc_number || "").trim()) {
      corRefDocs.push({ doc_type: "COR", label: "COR", doc_number: String(cr.doc_number).trim() });
    }
    if (grtnNo) {
      corRefDocs.push({ doc_type: "GRTN", label: "GRTN", doc_number: grtnNo });
    }
    const cnDate = Number(cr.confirmed_at || cr.delivery_date || cr.created_at || 0);
    rows.push({
      id: `COR-${cr.id}`,
      doc_number: String(cr.doc_number || cr.id || ""),
      cn_number: cnNo,
      pending_million: !cnNo,
      cn_date: cnDate,
      archive_month: epochToSgMonth(cnDate),
      source: "Consignment Return",
      buyer_id: buyer.buyer_id,
      bill_to: buyer.bill_to,
      term_pay: buyer.term_pay,
      billing_address: buyer.billing_address,
      ref_document: [String(cr.doc_number || ""), grtnNo].filter(Boolean).join(" · "),
      ref_docs: corRefDocs,
      total: 0,
      source_record_id: String(cr.id || ""),
      logs: [],
    });
  }

  return { rows, buyers, resolveBuyer };
}

function mergeWithArchives(
  kind: DocKind,
  liveRows: Array<Record<string, unknown>>,
  archives: ArchiveRow[],
  registeredSkus: Set<string>,
  fromMonth: string,
  toMonth: string,
  tab: string
) {
  const curMonth = getSgCurrentMonth();
  const numField = kind === "invoice" ? "invoice_number" : "cn_number";
  const dateField = kind === "invoice" ? "invoice_date" : "cn_date";

  const flowSnapshotById = new Map<string, ArchiveRow>();
  const importRows: Array<Record<string, unknown>> = [];

  for (const a of archives) {
    if (a.record_origin === "flow" && a.is_locked) {
      flowSnapshotById.set(a.id, a);
    } else if (a.record_origin === "import") {
      const edited = a.edited_data && typeof a.edited_data === "object" ? a.edited_data : null;
      const effectiveItems = Array.isArray(edited?.items)
        ? edited.items
        : Array.isArray(a.snapshot_payload?.items)
        ? a.snapshot_payload.items
        : [];
      const ym = a.archive_month || epochToSgMonth(Number(a[dateField] || 0));
      const billTo = String(edited?.bill_to ?? a.bill_to ?? "-");
      const termPay = String(edited?.term_pay ?? a.term_pay ?? "-");
      const buyerId = String(edited?.buyer_id ?? a.buyer_id ?? "");
      const billingAddress = String(edited?.billing_address ?? a.billing_address ?? "");
      const needsBuyerAssign = !buyerId && termPay !== "Cash";
      const hasUnapprovedSku = effectiveItems.some((it: Record<string, unknown>) => {
        if (it.approved === true) return false;
        const skuUpper = String(it.sku || "").trim().toUpperCase();
        return !skuUpper || !registeredSkus.has(skuUpper);
      });
      const toBeInspect = Boolean(a.is_mismatch) || needsBuyerAssign || hasUnapprovedSku;

      importRows.push({
        id: a.id,
        record_origin: "import",
        is_locked: Boolean(a.is_locked),
        is_mismatch: Boolean(a.is_mismatch),
        mismatch_reason: a.mismatch_reason || "",
        to_be_inspect: toBeInspect,
        doc_number: a.doc_number || "",
        [numField]: String(a[numField] || ""),
        pending_million: false,
        [dateField]: Number(a[dateField] || 0),
        archive_month: ym,
        source: a.source || "Archive",
        buyer_id: buyerId,
        bill_to: billTo,
        term_pay: termPay,
        billing_address: billingAddress,
        ref_document: a.ref_document || "",
        ref_docs: Array.isArray(a.ref_docs) ? a.ref_docs : [],
        total: Number(a.total || 0),
        raw_data: a.raw_data || {},
        edited_data: edited,
        snapshot_payload: { ...(a.snapshot_payload || {}), items: effectiveItems },
        logs: Array.isArray(a.logs) ? a.logs : [],
        verified_by: a.verified_by || "",
        verified_at: a.verified_at || null,
      });
    }
  }

  const mergedFlow = liveRows.map((live) => {
    const id = String(live.id || "");
    const snap = flowSnapshotById.get(id);
    const ym = String(live.archive_month || epochToSgMonth(Number(live[dateField] || 0)));
    if (snap) {
      const payload = snap.snapshot_payload || {};
      return {
        ...live,
        ...payload,
        id: snap.id,
        record_origin: "flow",
        is_locked: true,
        is_mismatch: false,
        mismatch_reason: "",
        to_be_inspect: false,
        doc_number: snap.doc_number || live.doc_number,
        [numField]: String(snap[numField] || live[numField] || ""),
        pending_million: !String(snap[numField] || live[numField] || "").trim(),
        [dateField]: Number(snap[dateField] || live[dateField] || 0),
        archive_month: snap.archive_month || ym,
        source: snap.source || live.source,
        buyer_id: snap.buyer_id || live.buyer_id,
        bill_to: snap.bill_to || live.bill_to,
        term_pay: snap.term_pay || live.term_pay,
        billing_address: snap.billing_address || live.billing_address,
        ref_document: snap.ref_document || live.ref_document,
        ref_docs: Array.isArray(snap.ref_docs) && snap.ref_docs.length > 0 ? snap.ref_docs : live.ref_docs,
        total: Number(snap.total ?? live.total ?? 0),
        logs: Array.isArray(snap.logs) && snap.logs.length > 0 ? snap.logs : live.logs,
        verified_by: snap.verified_by || "",
        verified_at: snap.verified_at || null,
      };
    }
    const isPastMonth = Boolean(ym) && ym < curMonth;
    return {
      ...live,
      record_origin: "flow",
      is_locked: false,
      is_mismatch: false,
      mismatch_reason: "",
      to_be_inspect: isPastMonth,
      archive_month: ym,
    };
  });

  const combined = [...mergedFlow, ...importRows].filter((r) => {
    const ym = String(r.archive_month || "");
    if (tab === "inspect") {
      return Boolean(r.to_be_inspect);
    }
    if (!ym) return true;
    return ym >= fromMonth && ym <= toMonth;
  });

  combined.sort((a, b) => Number(b[dateField] || 0) - Number(a[dateField] || 0));
  return combined;
}

// GET /api/accounting-docs/tax-invoices
accountingDocsRoutes.get("/tax-invoices", async (c) => {
  const tab = String(c.req.query("tab") || "all").toLowerCase();
  const { fromMonth, toMonth } = resolveMonthRange(
    c.req.query("from_month"),
    c.req.query("to_month")
  );
  const [{ rows: liveRows }, archives, catalogRows] = await Promise.all([
    loadLiveTaxInvoices(c.env),
    supabaseQuery<ArchiveRow[]>(c.env, "invoice_archives", { limit: 5000 })
      .then((r) => r || [])
      .catch(() => []),
    supabaseQuery<Array<{ sku?: string }>>(c.env, "catalog_products", {
      select: "sku",
      limit: 3000,
    })
      .then((r) => r || [])
      .catch(() => []),
  ]);
  const registeredSkus = new Set(
    catalogRows.map((p) => String(p.sku || "").trim().toUpperCase()).filter(Boolean)
  );

  const records = mergeWithArchives("invoice", liveRows, archives, registeredSkus, fromMonth, toMonth, tab);
  return c.json({ records, from_month: fromMonth, to_month: toMonth });
});

// GET /api/accounting-docs/credit-notes
accountingDocsRoutes.get("/credit-notes", async (c) => {
  const tab = String(c.req.query("tab") || "all").toLowerCase();
  const { fromMonth, toMonth } = resolveMonthRange(
    c.req.query("from_month"),
    c.req.query("to_month")
  );
  const [{ rows: liveRows }, archives, catalogRows] = await Promise.all([
    loadLiveCreditNotes(c.env),
    supabaseQuery<ArchiveRow[]>(c.env, "cn_archives", { limit: 5000 })
      .then((r) => r || [])
      .catch(() => []),
    supabaseQuery<Array<{ sku?: string }>>(c.env, "catalog_products", {
      select: "sku",
      limit: 3000,
    })
      .then((r) => r || [])
      .catch(() => []),
  ]);
  const registeredSkus = new Set(
    catalogRows.map((p) => String(p.sku || "").trim().toUpperCase()).filter(Boolean)
  );

  const records = mergeWithArchives("cn", liveRows, archives, registeredSkus, fromMonth, toMonth, tab);
  return c.json({ records, from_month: fromMonth, to_month: toMonth });
});

// POST /api/accounting-docs/verify-xml
accountingDocsRoutes.post("/verify-xml", async (c) => {
  const body = await c.req.json<{
    kind?: DocKind;
    selected_months?: string[];
    actor?: string;
    records?: Array<{
      ref_no: string;
      doc_number?: string;
      date_ms: number;
      archive_month?: string;
      bill_to: string;
      term_pay?: string;
      total: number;
      items?: Array<Record<string, unknown>>;
      raw_xml?: Record<string, unknown>;
    }>;
  }>();

  const kind: DocKind = body.kind === "cn" ? "cn" : "invoice";
  const table = kind === "invoice" ? "invoice_archives" : "cn_archives";
  const numField = kind === "invoice" ? "invoice_number" : "cn_number";
  const dateField = kind === "invoice" ? "invoice_date" : "cn_date";
  const curMonth = getSgCurrentMonth();
  const actor = String(body.actor || "Operator").trim() || "Operator";
  const selectedMonths = Array.isArray(body.selected_months) ? body.selected_months : [];

  if (selectedMonths.some((m) => m >= curMonth)) {
    return c.json({ error: "Current or future month cannot be imported." }, 400);
  }

  const inputRecords = Array.isArray(body.records) ? body.records : [];
  if (inputRecords.length === 0) {
    return c.json({ error: "No valid records found in XML." }, 400);
  }

  const { rows: liveRows, buyers, resolveBuyer } =
    kind === "invoice"
      ? await loadLiveTaxInvoices(c.env)
      : await loadLiveCreditNotes(c.env);

  const liveByRefNo = new Map<string, Record<string, unknown>>();
  for (const r of liveRows) {
    const ref = String(r[numField] || "").trim().toUpperCase();
    if (ref) liveByRefNo.set(ref, r);
  }

  const buyerByName = new Map<string, BuyerRow>();
  for (const b of buyers) {
    const nm = String(b.buyer_name || "").trim().toUpperCase();
    if (nm) buyerByName.set(nm, b);
    const co = String(b.company_details?.company_name || "").trim().toUpperCase();
    if (co && !buyerByName.has(co)) buyerByName.set(co, b);
  }

  const now = Date.now();
  let verifiedLocked = 0;
  let mismatches = 0;
  let importedArchive = 0;

  for (const rec of inputRecords) {
    const refNo = String(rec.ref_no || "").trim();
    if (!refNo) continue;
    const ym = rec.archive_month || epochToSgMonth(rec.date_ms);
    if (!ym || ym >= curMonth) continue;
    if (selectedMonths.length > 0 && !selectedMonths.includes(ym)) continue;

    const live = liveByRefNo.get(refNo.toUpperCase());
    if (live) {
      const liveTotal = Number(live.total || 0);
      const xmlTotal = Number(rec.total || 0);
      const diff = Math.abs(liveTotal - xmlTotal);

      if (diff <= 0.05) {
        // 100% match -> auto-lock & snapshot live flow record
        const snapshotPayload: Record<string, unknown> = {};
        if (live.b2b_order) snapshotPayload.b2b_order = live.b2b_order;
        if (live.tiktok_record) snapshotPayload.tiktok_record = live.tiktok_record;
        if (live.return_order) snapshotPayload.return_order = live.return_order;

        const existingLogs = Array.isArray(live.logs) ? (live.logs as ArchiveLogEntry[]) : [];
        const rowPayload = {
          id: String(live.id),
          record_origin: "flow",
          is_locked: true,
          is_mismatch: false,
          mismatch_reason: "",
          doc_number: String(live.doc_number || ""),
          [numField]: refNo,
          [dateField]: Number(live[dateField] || rec.date_ms || 0),
          archive_month: ym,
          source: String(live.source || "B2B"),
          buyer_id: String(live.buyer_id || ""),
          bill_to: String(live.bill_to || ""),
          term_pay: String(live.term_pay || ""),
          billing_address: String(live.billing_address || ""),
          ref_document: String(live.ref_document || ""),
          ref_docs: Array.isArray(live.ref_docs) ? live.ref_docs : [],
          total: liveTotal,
          raw_data: rec.raw_xml || rec,
          snapshot_payload: snapshotPayload,
          logs: [
            ...existingLogs,
            {
              action: "Verified & Locked via Million XML",
              actionBy: actor,
              remark: `Verified $${xmlTotal.toFixed(2)} matches Orbit $${liveTotal.toFixed(2)}`,
              timestamp: now,
            },
          ],
          verified_by: actor,
          verified_at: now,
          created_by: actor,
          created_at: now,
          updated_at: now,
        };

        await supabaseQuery(c.env, table, {
          method: "POST",
          upsert: true,
          onConflict: "id",
          body: rowPayload,
        });
        verifiedLocked++;
      } else {
        // Mismatch -> flag in red for To Be Inspect
        const impId = `IMP-${kind.toUpperCase()}-${ym}-${refNo}`;
        await supabaseQuery(c.env, table, {
          method: "POST",
          upsert: true,
          onConflict: "id",
          body: {
            id: impId,
            record_origin: "import",
            is_locked: false,
            is_mismatch: true,
            mismatch_reason: `Amount mismatch: Orbit $${liveTotal.toFixed(2)} vs Million $${xmlTotal.toFixed(2)}`,
            doc_number: String(rec.doc_number || refNo),
            [numField]: refNo,
            [dateField]: Number(rec.date_ms || 0),
            archive_month: ym,
            source: "Mismatch",
            buyer_id: String(live.buyer_id || ""),
            bill_to: String(rec.bill_to || live.bill_to || "-"),
            term_pay: String(rec.term_pay || live.term_pay || "-"),
            billing_address: String(live.billing_address || ""),
            ref_document: "",
            ref_docs: [],
            total: xmlTotal,
            raw_data: rec.raw_xml || rec,
            snapshot_payload: { items: rec.items || [] },
            logs: [
              {
                action: "XML Verification Mismatch",
                actionBy: actor,
                remark: `Orbit $${liveTotal.toFixed(2)} vs Million $${xmlTotal.toFixed(2)}`,
                timestamp: now,
              },
            ],
            verified_by: "",
            created_by: actor,
            created_at: now,
            updated_at: now,
          },
        });
        mismatches++;
      }
    } else {
      // Historical archive import (no live match)
      const matchedBuyer = buyerByName.get(String(rec.bill_to || "").trim().toUpperCase());
      const resolved = matchedBuyer
        ? resolveBuyer(matchedBuyer.id, matchedBuyer.buyer_name)
        : {
            buyer_id: "",
            bill_to: String(rec.bill_to || "-").trim() || "-",
            term_pay: String(rec.term_pay || "-").trim() || "-",
            billing_address: "",
          };

      const impId = `IMP-${kind.toUpperCase()}-${ym}-${refNo}`;
      await supabaseQuery(c.env, table, {
        method: "POST",
        upsert: true,
        onConflict: "id",
        body: {
          id: impId,
          record_origin: "import",
          is_locked: true,
          is_mismatch: false,
          mismatch_reason: "",
          doc_number: String(rec.doc_number || refNo),
          [numField]: refNo,
          [dateField]: Number(rec.date_ms || 0),
          archive_month: ym,
          source: "Archive",
          buyer_id: resolved.buyer_id,
          bill_to: resolved.bill_to,
          term_pay: rec.term_pay || resolved.term_pay,
          billing_address: resolved.billing_address,
          ref_document: "",
          ref_docs: [],
          total: Number(rec.total || 0),
          raw_data: rec.raw_xml || rec,
          snapshot_payload: { items: rec.items || [] },
          logs: [
            {
              action: "Imported via Million XML",
              actionBy: actor,
              remark: `Archived ${refNo} ($${Number(rec.total || 0).toFixed(2)})`,
              timestamp: now,
            },
          ],
          verified_by: actor,
          verified_at: now,
          created_by: actor,
          created_at: now,
          updated_at: now,
        },
      });
      importedArchive++;
    }
  }

  return c.json({
    ok: true,
    verified_locked: verifiedLocked,
    mismatches,
    imported_archive: importedArchive,
  });
});

// POST /api/accounting-docs/reset-month
accountingDocsRoutes.post("/reset-month", async (c) => {
  const body = await c.req.json<{ kind?: DocKind; month?: string }>();
  const kind: DocKind = body.kind === "cn" ? "cn" : "invoice";
  const month = String(body.month || "").trim();
  const curMonth = getSgCurrentMonth();
  if (!/^\d{4}-\d{2}$/.test(month) || month >= curMonth) {
    return c.json({ error: "Select a valid past month to reset." }, 400);
  }
  const table = kind === "invoice" ? "invoice_archives" : "cn_archives";
  await supabaseQuery(c.env, table, {
    method: "DELETE",
    filters: { archive_month: month, record_origin: "import" },
  });
  return c.json({ ok: true, month });
});

// POST /api/accounting-docs/toggle-lock
accountingDocsRoutes.post("/toggle-lock", async (c) => {
  const body = await c.req.json<{
    kind?: DocKind;
    id?: string;
    ref_number?: string;
    actor?: string;
  }>();
  const kind: DocKind = body.kind === "cn" ? "cn" : "invoice";
  const id = String(body.id || "").trim();
  const refNo = String(body.ref_number || "").trim().toUpperCase();
  const actor = String(body.actor || "Operator").trim() || "Operator";
  const table = kind === "invoice" ? "invoice_archives" : "cn_archives";
  const numField = kind === "invoice" ? "invoice_number" : "cn_number";

  // Check if this invoice/CN exists in active live sources
  const { rows: liveRows } =
    kind === "invoice"
      ? await loadLiveTaxInvoices(c.env)
      : await loadLiveCreditNotes(c.env);

  const existsInLive = liveRows.some(
    (r) =>
      String(r.id) === id ||
      (refNo && String(r[numField] || "").trim().toUpperCase() === refNo)
  );

  if (existsInLive) {
    return c.json(
      { error: "This record has been verified and is permanently locked." },
      400
    );
  }

  const existing = await supabaseQuery<ArchiveRow>(c.env, table, {
    filters: { id },
    single: true,
  });
  if (!existing || existing.record_origin !== "import") {
    return c.json({ error: "Archive record not found." }, 404);
  }

  const nextLocked = !existing.is_locked;
  const now = Date.now();
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: nextLocked ? "Locked Archive Record" : "Unlocked Archive Record",
      actionBy: actor,
      timestamp: now,
    },
  ];
  await supabaseQuery(c.env, table, {
    method: "PATCH",
    filters: { id },
    body: { is_locked: nextLocked, logs: nextLogs, updated_at: now },
  });

  return c.json({ ok: true, is_locked: nextLocked });
});

// PATCH /api/accounting-docs/archive/:id
accountingDocsRoutes.patch("/archive/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{
    kind?: DocKind;
    buyer_id?: string;
    is_cash_sales?: boolean;
    items?: Array<{
      sku: string;
      product_name: string;
      qty: number;
      unit_price: number;
      tax_type?: string;
    }>;
    actor?: string;
  }>();
  const kind: DocKind = body.kind === "cn" ? "cn" : "invoice";
  const table = kind === "invoice" ? "invoice_archives" : "cn_archives";
  const actor = String(body.actor || "Operator").trim() || "Operator";

  const existing = await supabaseQuery<ArchiveRow>(c.env, table, {
    filters: { id },
    single: true,
  });
  if (!existing || existing.record_origin !== "import") {
    return c.json({ error: "Only imported archive records can be edited." }, 404);
  }
  if (existing.is_locked) {
    return c.json({ error: "Unlock the record first before editing." }, 400);
  }

  const originalTotal = Number(existing.total || 0);
  if (Array.isArray(body.items) && body.items.length > 0 && originalTotal > 0) {
    let calcTotal = 0;
    for (const it of body.items) {
      const line = Number(it.qty || 0) * Number(it.unit_price || 0);
      const t = String(it.tax_type || "SR9");
      if (t === "ZR" || t === "SR9i") {
        calcTotal += line;
      } else {
        calcTotal += line * 1.09;
      }
    }
    if (Math.abs(calcTotal - originalTotal) > 0.05) {
      return c.json(
        {
          error: `Items total ($${calcTotal.toFixed(2)}) must match original invoice total ($${originalTotal.toFixed(2)}).`,
        },
        400
      );
    }
  }

  const { resolveBuyer } = await loadBuyerLookup(c.env);
  let buyerId = existing.buyer_id;
  let billTo = existing.bill_to;
  let termPay = existing.term_pay;
  let billingAddress = existing.billing_address;

  if (body.is_cash_sales) {
    buyerId = "";
    billTo = String(existing.raw_data?.bill_to || existing.bill_to || "CASH SALES").trim();
    termPay = "Cash";
    billingAddress = "";
  } else if (body.buyer_id) {
    const resolved = resolveBuyer(body.buyer_id);
    buyerId = resolved.buyer_id;
    billTo = resolved.bill_to;
    termPay = resolved.term_pay;
    billingAddress = resolved.billing_address;
  }

  const now = Date.now();
  const nextEdited = {
    ...(existing.edited_data || {}),
    buyer_id: buyerId,
    bill_to: billTo,
    term_pay: termPay,
    billing_address: billingAddress,
    is_cash_sales: Boolean(body.is_cash_sales),
    ...(Array.isArray(body.items) ? { items: body.items } : {}),
  };

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Edited Archive Record",
      actionBy: actor,
      remark: `Updated ${billTo}`,
      timestamp: now,
    },
  ];

  await supabaseQuery(c.env, table, {
    method: "PATCH",
    filters: { id },
    body: {
      buyer_id: buyerId,
      bill_to: billTo,
      term_pay: termPay,
      billing_address: billingAddress,
      edited_data: nextEdited,
      logs: nextLogs,
      updated_at: now,
    },
  });

  return c.json({ ok: true });
});

// POST /api/accounting-docs/archive/:id/reset
accountingDocsRoutes.post("/archive/:id/reset", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{ kind?: DocKind; actor?: string }>();
  const kind: DocKind = body.kind === "cn" ? "cn" : "invoice";
  const table = kind === "invoice" ? "invoice_archives" : "cn_archives";
  const actor = String(body.actor || "Operator").trim() || "Operator";

  const existing = await supabaseQuery<ArchiveRow>(c.env, table, {
    filters: { id },
    single: true,
  });
  if (!existing || existing.record_origin !== "import") {
    return c.json({ error: "Archive record not found." }, 404);
  }

  const rawBillTo = String(existing.raw_data?.bill_to || existing.bill_to || "-").trim();
  const rawTermPay = String(existing.raw_data?.term_pay || "-").trim();
  const now = Date.now();
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Reset to Original",
      actionBy: actor,
      timestamp: now,
    },
  ];

  await supabaseQuery(c.env, table, {
    method: "PATCH",
    filters: { id },
    body: {
      buyer_id: "",
      bill_to: rawBillTo,
      term_pay: rawTermPay,
      billing_address: "",
      edited_data: null,
      logs: nextLogs,
      updated_at: now,
    },
  });

  return c.json({ ok: true });
});

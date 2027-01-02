import { supabaseQuery, type SupabaseEnv } from "./supabase";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function randomCode6(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < 6; i++) {
    out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return out;
}

function randomDigits9(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000000 + (buf[0] % 900000000));
}

export function generateOrbitInvNumber(): string {
  return `INV${randomCode6()}`;
}

export function normalizeInvoiceId(raw?: string | null): string {
  const s = String(raw || "").trim().toUpperCase();
  return s.startsWith("INV") && s.length > 3 ? s.slice(3) : s;
}

export function generateOrbitCnNumber(): string {
  return `CN${randomCode6()}`;
}

export function formatInvoiceDisplay(idOrInv?: string | null, millionInvNumber?: string | null): string {
  const code = normalizeInvoiceId(idOrInv);
  const inv = code ? `INV${code}` : "";
  const mil = String(millionInvNumber || "").trim();
  if (!inv) return mil || "-";
  return mil ? `${inv} ${mil}` : inv;
}

export function formatCnDisplay(cnNumber?: string | null, millionCnNumber?: string | null): string {
  const cn = String(cnNumber || "").trim();
  const mil = String(millionCnNumber || "").trim();
  if (!cn) return mil || "-";
  return mil ? `${cn} ${mil}` : cn;
}

export interface PartyClassification {
  party_type: "Buyer" | "Supplier" | "Direct Consumer";
  company_code: string;
  channel: string;
  payment_terms_days: number;
}

/**
 * Resolves reporting classification for invoices & credit notes:
 * - B2C or unset company_code -> Cash Sales / Direct Consumer (company_code = "CASH", terms = 0)
 * - Registered Buyer / Supplier -> preserves company_code, party_type, channel, and payment_terms_days
 */
export function resolvePartyClassification(
  buyerDetails: Record<string, unknown> | undefined | null,
  orderChannel?: string
): PartyClassification {
  const bd = buyerDetails || {};
  const rawChannel = String(orderChannel || bd.channel || "").trim();
  const rawCode = String(bd.company_code || bd.buyer_code || "").trim();
  const isB2c = rawChannel.toUpperCase() === "B2C" || rawChannel.toLowerCase() === "direct consumer";

  if (isB2c || !rawCode) {
    return {
      party_type: "Direct Consumer",
      company_code: "CASH",
      channel: "Direct Consumer",
      payment_terms_days: 0,
    };
  }

  const rawParty = String(bd.party_type || "").trim();
  const partyType: "Buyer" | "Supplier" | "Direct Consumer" =
    rawParty === "Supplier" ? "Supplier" : "Buyer";
  const terms = Math.max(0, Math.floor(Number(bd.payment_terms_days || 0)));

  return {
    party_type: partyType,
    company_code: rawCode,
    channel: String(bd.channel || rawChannel || "B2B").trim() || "B2B",
    payment_terms_days: terms,
  };
}

export function computeInvoiceTotals(
  items: Array<{ qty?: number; unit_price?: number; tax_type?: string }>
): { subtotal: number; gst_amount: number; grand_total: number } {
  let subtotal = 0;
  let gst = 0;
  for (const it of items) {
    const qty = Number(it.qty || 0);
    const price = Number(it.unit_price || 0);
    const lineTotal = qty * price;
    const taxType = String(it.tax_type || "SR9").trim();
    if (taxType === "SR9") {
      subtotal += lineTotal;
      gst += lineTotal * 0.09;
    } else if (taxType === "SR9i") {
      const excl = lineTotal / 1.09;
      subtotal += excl;
      gst += lineTotal - excl;
    } else {
      subtotal += lineTotal;
    }
  }
  const s = Math.round(subtotal * 100) / 100;
  const g = Math.round(gst * 100) / 100;
  return {
    subtotal: s,
    gst_amount: g,
    grand_total: Math.round((s + g) * 100) / 100,
  };
}

export interface UnifiedInvoiceRecord {
  id: string;
  million_inv_number: string;
  source: string;
  company_code: string;
  status: string;
  inv_date: number;
  due_date: number;
  buyer_id: string;
  bill_to: string;
  billing_address: string;
  payment_terms_days: number;
  items: Array<Record<string, unknown>>;
  subtotal: number;
  gst_amount: number;
  grand_total: number;
  created_by: string;
  logs: Array<Record<string, unknown>>;
  created_at: number;
  updated_at: number;
}

function normalizeInvoiceSource(raw?: string): string {
  const s = String(raw || "").trim();
  const u = s.toUpperCase();
  if (u === "B2B" || u === "TRADE") return "Trade";
  if (u === "TRADE CAMPAIGN" || u === "CAMPAIGN") return "Trade Campaign";
  if (u === "B2C" || u === "RETAIL" || u === "DIRECT CONSUMER") return "Retail";
  if (u === "TIKTOK") return "TikTok";
  if (u === "NSO" || u === "NON-SALES" || u === "NON SALES") return "NSO";
  if (u === "CONSIGNMENT" || u === "CON") return "Consignment";
  return s || "Trade";
}

async function resolveInvoiceBilling(
  env: SupabaseEnv,
  buyerDetails: Record<string, unknown> | undefined | null,
  rawSource?: string
): Promise<{ source: string; company_code: string; payment_terms_days: number }> {
  const bd = buyerDetails || {};
  const source = normalizeInvoiceSource(rawSource || String(bd.source || bd.channel || ""));
  let companyCode = String(bd.company_code || bd.buyer_code || "").trim();
  let terms = Math.max(0, Math.floor(Number(bd.payment_terms_days || 0)));

  const buyerId = String(bd.buyer_id || "").trim();
  if ((!companyCode || !terms) && buyerId) {
    const buyer = await supabaseQuery<{ company_code?: string; payment_terms_days?: number }>(
      env,
      "buyer_registries",
      {
        select: "company_code,payment_terms_days",
        filters: { id: buyerId },
        limit: 1,
        single: true,
      }
    ).catch(() => null);
    if (buyer) {
      if (!companyCode) companyCode = String(buyer.company_code || "").trim();
      if (!terms && buyer.payment_terms_days != null) {
        terms = Math.max(0, Math.floor(Number(buyer.payment_terms_days || 0)));
      }
    }
  }

  if (!companyCode) {
    companyCode = source === "Retail" || source === "TikTok" ? "CASH" : buyerId || "CASH";
  }
  return { source, company_code: companyCode, payment_terms_days: terms };
}

export async function createUnifiedInvoice(
  env: SupabaseEnv,
  input: {
    id?: string;
    inv_number?: string;
    million_inv_number?: string;
    buyer_details?: Record<string, unknown>;
    source?: string;
    order_channel?: string;
    inv_date?: number;
    bill_to?: string;
    billing_address?: string;
    items: Array<Record<string, unknown>>;
    created_by: string;
    links?: Array<{
      ref_id?: string;
      order_id?: string;
      do_number?: string;
      allocated_amount?: number;
    }>;
  }
): Promise<UnifiedInvoiceRecord> {
  const now = Date.now();
  const invDate = Number(input.inv_date || now);
  const id = normalizeInvoiceId(input.id || input.inv_number) || randomCode6();
  const millionInv = String(input.million_inv_number || "").trim();
  const billing = await resolveInvoiceBilling(
    env,
    input.buyer_details,
    input.source || input.order_channel
  );
  const totals = computeInvoiceTotals(
    input.items as Array<{ qty?: number; unit_price?: number; tax_type?: string }>
  );
  const dueDate = invDate + billing.payment_terms_days * 24 * 60 * 60 * 1000;

  const row: UnifiedInvoiceRecord = {
    id,
    million_inv_number: millionInv,
    source: billing.source,
    company_code: billing.company_code,
    status: "Issued",
    inv_date: invDate,
    due_date: dueDate,
    buyer_id: String(input.buyer_details?.buyer_id || ""),
    bill_to: String(input.bill_to || input.buyer_details?.bill_to || input.buyer_details?.buyer_name || ""),
    billing_address: String(input.billing_address || input.buyer_details?.billing_address || ""),
    payment_terms_days: billing.payment_terms_days,
    items: input.items,
    subtotal: totals.subtotal,
    gst_amount: totals.gst_amount,
    grand_total: totals.grand_total,
    created_by: input.created_by,
    logs: [
      {
        action: "Invoice Created",
        actionBy: input.created_by,
        remark: `Issued ${formatInvoiceDisplay(id, millionInv)}`,
        timestamp: now,
      },
    ],
    created_at: now,
    updated_at: now,
  };

  const inserted = await supabaseQuery<UnifiedInvoiceRecord>(env, "invoices", {
    method: "POST",
    body: row,
    single: true,
  });

  const links = Array.isArray(input.links) ? input.links : [];
  for (let i = 0; i < links.length; i++) {
    const lnk = links[i];
    await supabaseQuery(env, "invoice_order_links", {
      method: "POST",
      body: {
        id: randomDigits9(),
        invoice_id: id,
        ref_id: lnk.ref_id || lnk.order_id || "",
        do_number: lnk.do_number || "",
        allocated_amount: Number(lnk.allocated_amount ?? totals.grand_total),
        created_at: now,
      },
    }).catch((err) => console.error("invoice_order_links insert failed:", err));
  }

  return inserted || row;
}

export async function createUnifiedCreditNote(
  env: SupabaseEnv,
  input: {
    cn_number?: string;
    million_cn_number?: string;
    buyer_details?: Record<string, unknown>;
    order_channel?: string;
    cn_date?: number;
    bill_to?: string;
    billing_address?: string;
    items: Array<Record<string, unknown>>;
    created_by: string;
    links?: Array<{
      return_order_id?: string;
      delivery_order_id?: string;
      ref_number?: string;
      allocated_amount?: number;
    }>;
  }
) {
  const now = Date.now();
  const cnDate = Number(input.cn_date || now);
  const cnNumber = String(input.cn_number || "").trim() || generateOrbitCnNumber();
  const millionCn = String(input.million_cn_number || "").trim();
  const party = resolvePartyClassification(input.buyer_details, input.order_channel);
  const totals = computeInvoiceTotals(
    input.items as Array<{ qty?: number; unit_price?: number; tax_type?: string }>
  );
  const id = `CNREC-${now}-${randomCode6()}`;

  const row = {
    id,
    cn_number: cnNumber,
    million_cn_number: millionCn,
    party_type: party.party_type,
    company_code: party.company_code,
    channel: party.channel,
    status: "Issued",
    cn_date: cnDate,
    buyer_id: String(input.buyer_details?.buyer_id || ""),
    bill_to: String(input.bill_to || input.buyer_details?.bill_to || input.buyer_details?.buyer_name || ""),
    billing_address: String(input.billing_address || input.buyer_details?.billing_address || ""),
    items: input.items,
    subtotal: totals.subtotal,
    gst_amount: totals.gst_amount,
    grand_total: totals.grand_total,
    million_sync: millionCn ? { synced: true, synced_at: now } : { synced: false },
    created_by: input.created_by,
    logs: [
      {
        action: "Credit Note Created",
        actionBy: input.created_by,
        remark: `Issued ${formatCnDisplay(cnNumber, millionCn)}`,
        timestamp: now,
      },
    ],
    created_at: now,
    updated_at: now,
  };

  const inserted = await supabaseQuery<Record<string, unknown>>(env, "credit_notes", {
    method: "POST",
    body: row,
    single: true,
  });

  const links = Array.isArray(input.links) ? input.links : [];
  for (let i = 0; i < links.length; i++) {
    const lnk = links[i];
    await supabaseQuery(env, "credit_note_links", {
      method: "POST",
      body: {
        id: `CNLNK-${now}-${i + 1}-${randomCode6()}`,
        credit_note_id: id,
        return_order_id: lnk.return_order_id || null,
        delivery_order_id: lnk.delivery_order_id || null,
        ref_number: lnk.ref_number || "",
        allocated_amount: Number(lnk.allocated_amount ?? totals.grand_total),
        created_at: now,
      },
    }).catch((err) => console.error("credit_note_links insert failed:", err));
  }

  return inserted || row;
}

export interface TimelineLogEntry {
  action: string;
  actionBy: string;
  remark?: string;
  timestamp: number;
  source: "Order" | "Fulfillment";
}

/**
 * Merges Order logs (orders_delivery / orders_return) and Fulfillment logs (orders_fulfillment)
 * sorted chronologically by timestamp.
 */
export function mergeTimelineLogs(
  orderLogs?: Array<Record<string, unknown>> | null,
  mfLogs?: Array<Record<string, unknown>> | null
): TimelineLogEntry[] {
  const combined: TimelineLogEntry[] = [];
  for (const l of Array.isArray(orderLogs) ? orderLogs : []) {
    combined.push({
      action: String(l.action || ""),
      actionBy: String(l.actionBy || l.action_by || "System"),
      remark: l.remark ? String(l.remark) : undefined,
      timestamp: Number(l.timestamp || 0),
      source: "Order",
    });
  }
  for (const l of Array.isArray(mfLogs) ? mfLogs : []) {
    combined.push({
      action: String(l.action || ""),
      actionBy: String(l.actionBy || l.action_by || "System"),
      remark: l.remark ? String(l.remark) : undefined,
      timestamp: Number(l.timestamp || 0),
      source: "Fulfillment",
    });
  }
  combined.sort((a, b) => a.timestamp - b.timestamp);
  return combined;
}

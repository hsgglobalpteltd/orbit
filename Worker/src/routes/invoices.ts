import { Hono } from "hono";
import { invalidateTableCache, supabaseQuery } from "../lib/supabase";
import { resolveSessionAccount } from "./auth";
import type { AppEnv } from "./users";
import {
  createUnifiedCreditNote,
  createUnifiedInvoice,
  formatCnDisplay,
  formatInvoiceDisplay,
  type UnifiedInvoiceRecord,
} from "../lib/invoice-helpers";

export const invoicesRoutes = new Hono<AppEnv>();

// GET /api/invoices
invoicesRoutes.get("/", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const source = String(c.req.query("source") || "").trim();
  const companyCode = String(c.req.query("company_code") || "").trim();
  const millionStatus = String(c.req.query("million_status") || "").trim(); // pending | synced

  const filters: Record<string, string> = {};
  if (source && source !== "All") filters.source = source;
  if (companyCode) filters.company_code = companyCode;

  const [rows, links] = await Promise.all([
    supabaseQuery<UnifiedInvoiceRecord[]>(c.env, "invoices", {
      filters,
      order: "inv_date.desc,created_at.desc",
      limit: 500,
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "invoice_order_links", {
      limit: 2000,
    }),
  ]);

  const refIds = Array.from(
    new Set(
      (links || [])
        .map((l) => String(l.ref_id || "").trim())
        .filter(Boolean)
    )
  );
  const orderIds = refIds.filter(
    (id) =>
      !id.startsWith("TT") &&
      !id.startsWith("TKO-") &&
      !id.startsWith("RET") &&
      !id.startsWith("B2C") &&
      !id.startsWith("SS") &&
      !id.startsWith("TC-")
  );
  const ttIds = refIds.filter((id) => id.startsWith("TKO-"));
  const ordersMap = new Map<string, Record<string, unknown>>();
  const ttMap = new Map<string, Record<string, unknown>>();
  if (orderIds.length > 0) {
    const ordRows =
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "orders_delivery", {
        select: "doc_number,po_number,ref_document,channel,source",
        rawParams: [`doc_number=in.(${orderIds.map((id) => `"${id}"`).join(",")})`],
        limit: 1000,
      }).catch(() => [])) || [];
    for (const o of ordRows) {
      ordersMap.set(String(o.doc_number || ""), o);
    }
  }
  if (ttIds.length > 0) {
    const ttRows =
      (await supabaseQuery<Array<Record<string, unknown>>>(c.env, "tiktok_orders_output", {
        select: "id,output_month,shop_name,invoice_file_url",
        rawParams: [`id=in.(${ttIds.map((id) => `"${id}"`).join(",")})`],
        limit: 500,
      }).catch(() => [])) || [];
    for (const t of ttRows) {
      ttMap.set(String(t.id || ""), t);
    }
  }

  const linkMap = new Map<string, Array<Record<string, unknown>>>();
  for (const lnk of links || []) {
    const k = String(lnk.invoice_id || "");
    if (!linkMap.has(k)) linkMap.set(k, []);
    linkMap.get(k)!.push(lnk);
  }

  let list = (rows || []).map((r) => {
    const rowLinks = linkMap.get(r.id) || [];
    const refDocs: Array<{
      kind: string;
      label: string;
      doc_number?: string;
      ref_id: string;
      doc_type?: string;
    }> = [];
    for (const lnk of rowLinks) {
      const refId = String(lnk.ref_id || "").trim();
      const doNo = String(lnk.do_number || "").trim();
      const ord = ordersMap.get(refId);
      if (ord) {
        const refDoc = (ord.ref_document || {}) as Record<string, unknown>;
        const poNo = String(ord.po_number || "").trim();
        const ordDo = String(refDoc.do_number || doNo || "").trim();
        const gdnNo = String(refDoc.gdn_number || "").trim();
        if (poNo) {
          refDocs.push({
            kind: "PO",
            label: "PO",
            doc_number: poNo,
            ref_id: refId,
            doc_type: refDoc.po_original_url || refDoc.po_snapshot_urls ? "ORIGINAL_PO" : "PO",
          });
        }
        if (ordDo) {
          refDocs.push({
            kind: "DO",
            label: "DO",
            doc_number: ordDo,
            ref_id: refId,
            doc_type: "DO",
          });
        }
        if (gdnNo) {
          refDocs.push({
            kind: "GDN",
            label: "GDN",
            doc_number: gdnNo,
            ref_id: refId,
            doc_type: "GDN",
          });
        }
      } else {
        if (doNo) {
          refDocs.push({ kind: "DO", label: "DO", doc_number: doNo, ref_id: refId, doc_type: "DO" });
        } else if (refId) {
          const tt = ttMap.get(refId);
          const k =
            r.source === "Trade Campaign"
              ? "TC"
              : r.source === "Consignment"
                ? "CO"
                : r.source === "TikTok"
                  ? "TO"
                  : r.source === "Retail"
                    ? "RET"
                    : "REF";
          refDocs.push({
            kind: k,
            label: k,
            doc_number: tt ? `${tt.output_month || ""} ${tt.shop_name || ""}`.trim() : refId,
            ref_id: refId,
            ...(tt?.invoice_file_url ? { file_url: String(tt.invoice_file_url) } : {}),
          });
        }
      }
    }
    return {
      ...r,
      display_number: formatInvoiceDisplay(r.id, r.million_inv_number),
      links: rowLinks,
      ref_docs: refDocs,
    };
  });

  if (millionStatus === "pending") {
    list = list.filter((r) => !String(r.million_inv_number || "").trim());
  } else if (millionStatus === "synced") {
    list = list.filter((r) => Boolean(String(r.million_inv_number || "").trim()));
  }

  return c.json({ invoices: list });
});

// GET /api/invoices/ref-order/:docNumber (Fetch single order for Ref Document PDF preview)
invoicesRoutes.get("/ref-order/:docNumber", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const docNumber = decodeURIComponent(c.req.param("docNumber") || "").trim();
  const order = await supabaseQuery<Record<string, unknown>>(c.env, "orders_delivery", {
    filters: { doc_number: docNumber },
    single: true,
  });
  if (!order) return c.json({ error: "Order not found." }, 404);
  return c.json({ order });
});

// GET /api/invoices/ref-tiktok-output/:id (Fetch TikTok Output for TO PDF preview)
invoicesRoutes.get("/ref-tiktok-output/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = decodeURIComponent(c.req.param("id") || "").trim();
  const record = await supabaseQuery<Record<string, unknown>>(c.env, "tiktok_orders_output", {
    filters: { id },
    single: true,
  });
  if (!record) return c.json({ error: "TikTok Output not found." }, 404);
  return c.json({ record });
});

// GET /api/invoices/summary (Grouped by source, company_code)
invoicesRoutes.get("/summary", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const rows =
    (await supabaseQuery<UnifiedInvoiceRecord[]>(c.env, "invoices", {
      select: "source,company_code,bill_to,subtotal,gst_amount,grand_total,million_inv_number",
      limit: 2000,
    })) || [];

  const buckets = new Map<
    string,
    {
      source: string;
      company_code: string;
      bill_to: string;
      count: number;
      pending_million_count: number;
      subtotal: number;
      gst_amount: number;
      grand_total: number;
    }
  >();

  for (const r of rows) {
    const key = `${r.source}::${r.company_code}`;
    const cur = buckets.get(key) || {
      source: r.source,
      company_code: r.company_code,
      bill_to: r.bill_to,
      count: 0,
      pending_million_count: 0,
      subtotal: 0,
      gst_amount: 0,
      grand_total: 0,
    };
    cur.count += 1;
    if (!String(r.million_inv_number || "").trim()) cur.pending_million_count += 1;
    cur.subtotal = Math.round((cur.subtotal + Number(r.subtotal || 0)) * 100) / 100;
    cur.gst_amount = Math.round((cur.gst_amount + Number(r.gst_amount || 0)) * 100) / 100;
    cur.grand_total = Math.round((cur.grand_total + Number(r.grand_total || 0)) * 100) / 100;
    buckets.set(key, cur);
  }

  return c.json({ summary: Array.from(buckets.values()) });
});

// POST /api/invoices (Create 1:1, 1:N split, or N:1 consolidated invoice)
invoicesRoutes.post("/", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const items = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
  if (items.length === 0) return c.json({ error: "Invoice requires at least one item." }, 400);

  const actor = String(account.name || account.email || "Admin");
  const created = await createUnifiedInvoice(c.env, {
    id: typeof body.id === "string" ? body.id : undefined,
    inv_number: typeof body.inv_number === "string" ? body.inv_number : undefined,
    million_inv_number:
      typeof body.million_inv_number === "string" ? body.million_inv_number : undefined,
    buyer_details: (body.buyer_details as Record<string, unknown>) || {},
    source: typeof body.source === "string" ? body.source : undefined,
    order_channel: typeof body.channel === "string" ? body.channel : undefined,
    inv_date: typeof body.inv_date === "number" ? body.inv_date : undefined,
    bill_to: typeof body.bill_to === "string" ? body.bill_to : undefined,
    billing_address: typeof body.billing_address === "string" ? body.billing_address : undefined,
    items,
    created_by: actor,
    links: Array.isArray(body.links)
      ? (body.links as Array<{
          ref_id?: string;
          order_id?: string;
          do_number?: string;
          allocated_amount?: number;
        }>)
      : [],
  });

  await invalidateTableCache(c.env, "invoices");

  return c.json(
    {
      invoice: {
        ...created,
        display_number: formatInvoiceDisplay(created.id, created.million_inv_number),
      },
    },
    201
  );
});

// PATCH /api/invoices/:id/million (Record/update Million Invoice number)
invoicesRoutes.patch("/:id/million", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = decodeURIComponent(c.req.param("id") || "").trim();
  const body = (await c.req.json().catch(() => ({}))) as { million_inv_number?: string };
  const existing = await supabaseQuery<UnifiedInvoiceRecord>(c.env, "invoices", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Invoice not found." }, 404);

  const now = Date.now();
  const actor = String(account.name || account.email || "Admin");
  const millionInv = String(body.million_inv_number || "").trim();
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Million Invoice Updated",
      actionBy: actor,
      remark: `Updated to ${formatInvoiceDisplay(existing.id, millionInv)}`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<UnifiedInvoiceRecord>(c.env, "invoices", {
    method: "PATCH",
    filters: { id },
    body: {
      million_inv_number: millionInv,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "invoices");

  return c.json({
    invoice: {
      ...(updated || existing),
      million_inv_number: millionInv,
      display_number: formatInvoiceDisplay(existing.id, millionInv),
    },
  });
});

// PATCH /api/invoices/:id/status (e.g. Mark as Paid)
invoicesRoutes.patch("/:id/status", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = decodeURIComponent(c.req.param("id") || "").trim();
  const body = (await c.req.json().catch(() => ({}))) as { status?: string };
  const nextStatus = String(body.status || "").trim();
  if (!nextStatus) return c.json({ error: "Status is required." }, 400);

  const existing = await supabaseQuery<UnifiedInvoiceRecord>(c.env, "invoices", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Invoice not found." }, 404);

  const now = Date.now();
  const actor = String(account.name || account.email || "Admin");
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: nextStatus === "Paid" ? "Marked as Paid" : `Status: ${nextStatus}`,
      actionBy: actor,
      remark: `${formatInvoiceDisplay(existing.id, existing.million_inv_number)} -> ${nextStatus}`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<UnifiedInvoiceRecord>(c.env, "invoices", {
    method: "PATCH",
    filters: { id },
    body: {
      status: nextStatus,
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "invoices");

  return c.json({
    invoice: {
      ...(updated || existing),
      status: nextStatus,
      display_number: formatInvoiceDisplay(existing.id, existing.million_inv_number),
    },
  });
});

// Credit Notes Routes (100% parity with invoices)
export const creditNotesRoutes = new Hono<AppEnv>();

creditNotesRoutes.get("/", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const [rows, links] = await Promise.all([
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "credit_notes", {
      order: "cn_date.desc,created_at.desc",
      limit: 500,
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "credit_note_links", {
      limit: 2000,
    }),
  ]);

  const linkMap = new Map<string, Array<Record<string, unknown>>>();
  for (const lnk of links || []) {
    const k = String(lnk.credit_note_id || "");
    if (!linkMap.has(k)) linkMap.set(k, []);
    linkMap.get(k)!.push(lnk);
  }

  return c.json({
    credit_notes: (rows || []).map((r) => ({
      ...r,
      display_number: formatCnDisplay(
        String(r.cn_number || ""),
        String(r.million_cn_number || "")
      ),
      links: linkMap.get(String(r.id || "")) || [],
    })),
  });
});

creditNotesRoutes.post("/", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const items = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
  if (items.length === 0) return c.json({ error: "Credit Note requires at least one item." }, 400);

  const actor = String(account.name || account.email || "Admin");
  const created = await createUnifiedCreditNote(c.env, {
    cn_number: typeof body.cn_number === "string" ? body.cn_number : undefined,
    million_cn_number:
      typeof body.million_cn_number === "string" ? body.million_cn_number : undefined,
    buyer_details: (body.buyer_details as Record<string, unknown>) || {},
    order_channel: typeof body.channel === "string" ? body.channel : undefined,
    cn_date: typeof body.cn_date === "number" ? body.cn_date : undefined,
    bill_to: typeof body.bill_to === "string" ? body.bill_to : undefined,
    billing_address: typeof body.billing_address === "string" ? body.billing_address : undefined,
    items,
    created_by: actor,
    links: Array.isArray(body.links)
      ? (body.links as Array<{
          return_order_id?: string;
          delivery_order_id?: string;
          ref_number?: string;
          allocated_amount?: number;
        }>)
      : [],
  });

  await invalidateTableCache(c.env, "credit_notes");

  return c.json(
    {
      credit_note: {
        ...created,
        display_number: formatCnDisplay(
          String(created.cn_number || ""),
          String(created.million_cn_number || "")
        ),
      },
    },
    201
  );
});

creditNotesRoutes.patch("/:id/million", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = decodeURIComponent(c.req.param("id") || "").trim();
  const body = (await c.req.json().catch(() => ({}))) as { million_cn_number?: string };
  const existing = await supabaseQuery<Record<string, unknown>>(c.env, "credit_notes", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Credit Note not found." }, 404);

  const now = Date.now();
  const actor = String(account.name || account.email || "Admin");
  const millionCn = String(body.million_cn_number || "").trim();
  const cnNo = String(existing.cn_number || "");
  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action: "Million Credit Note Updated",
      actionBy: actor,
      remark: `Updated to ${formatCnDisplay(cnNo, millionCn)}`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<Record<string, unknown>>(c.env, "credit_notes", {
    method: "PATCH",
    filters: { id },
    body: {
      million_cn_number: millionCn,
      million_sync: millionCn ? { synced: true, synced_at: now } : { synced: false },
      logs: nextLogs,
      updated_at: now,
    },
    single: true,
  });

  await invalidateTableCache(c.env, "credit_notes");

  return c.json({
    credit_note: {
      ...(updated || existing),
      million_cn_number: millionCn,
      display_number: formatCnDisplay(cnNo, millionCn),
    },
  });
});

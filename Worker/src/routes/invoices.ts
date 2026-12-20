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

  const channel = String(c.req.query("channel") || "").trim();
  const partyType = String(c.req.query("party_type") || "").trim();
  const companyCode = String(c.req.query("company_code") || "").trim();
  const millionStatus = String(c.req.query("million_status") || "").trim(); // pending | synced

  const filters: Record<string, string> = {};
  if (channel && channel !== "All") filters.channel = channel;
  if (partyType && partyType !== "All") filters.party_type = partyType;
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

  const linkMap = new Map<string, Array<Record<string, unknown>>>();
  for (const lnk of links || []) {
    const k = String(lnk.invoice_id || "");
    if (!linkMap.has(k)) linkMap.set(k, []);
    linkMap.get(k)!.push(lnk);
  }

  let list = (rows || []).map((r) => ({
    ...r,
    display_number: formatInvoiceDisplay(r.inv_number, r.million_inv_number),
    links: linkMap.get(r.id) || [],
  }));

  if (millionStatus === "pending") {
    list = list.filter((r) => !String(r.million_inv_number || "").trim());
  } else if (millionStatus === "synced") {
    list = list.filter((r) => Boolean(String(r.million_inv_number || "").trim()));
  }

  return c.json({ invoices: list });
});

// GET /api/invoices/summary (Grouped by party_type, company_code, channel)
invoicesRoutes.get("/summary", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const rows =
    (await supabaseQuery<UnifiedInvoiceRecord[]>(c.env, "invoices", {
      select: "party_type,company_code,channel,bill_to,subtotal,gst_amount,grand_total,million_inv_number",
      limit: 2000,
    })) || [];

  const buckets = new Map<
    string,
    {
      party_type: string;
      company_code: string;
      channel: string;
      bill_to: string;
      count: number;
      pending_million_count: number;
      subtotal: number;
      gst_amount: number;
      grand_total: number;
    }
  >();

  for (const r of rows) {
    const key = `${r.party_type}::${r.company_code}::${r.channel}`;
    const cur = buckets.get(key) || {
      party_type: r.party_type,
      company_code: r.company_code,
      channel: r.channel,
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
    inv_number: typeof body.inv_number === "string" ? body.inv_number : undefined,
    million_inv_number:
      typeof body.million_inv_number === "string" ? body.million_inv_number : undefined,
    buyer_details: (body.buyer_details as Record<string, unknown>) || {},
    order_channel: typeof body.channel === "string" ? body.channel : undefined,
    inv_date: typeof body.inv_date === "number" ? body.inv_date : undefined,
    bill_to: typeof body.bill_to === "string" ? body.bill_to : undefined,
    billing_address: typeof body.billing_address === "string" ? body.billing_address : undefined,
    items,
    created_by: actor,
    links: Array.isArray(body.links)
      ? (body.links as Array<{
          order_id?: string;
          tiktok_output_id?: string;
          b2c_output_id?: string;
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
        display_number: formatInvoiceDisplay(created.inv_number, created.million_inv_number),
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
      remark: `Updated to ${formatInvoiceDisplay(existing.inv_number, millionInv)}`,
      timestamp: now,
    },
  ];

  const updated = await supabaseQuery<UnifiedInvoiceRecord>(c.env, "invoices", {
    method: "PATCH",
    filters: { id },
    body: {
      million_inv_number: millionInv,
      million_sync: millionInv ? { synced: true, synced_at: now } : { synced: false },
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
      display_number: formatInvoiceDisplay(existing.inv_number, millionInv),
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

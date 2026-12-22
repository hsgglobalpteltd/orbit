import { Hono } from "hono";
import {
  cachedTableMirror,
  invalidateKvKeys,
  invalidateTableCache,
  supabaseQuery,
} from "../lib/supabase";
import {
  ensureValidAccessToken,
  generateTikTokSignature,
  getOrbitTiktokAppCreds,
  resolveShopList,
  verifyTikTokWebhookSignature,
  type TiktokAuthTokenRow,
} from "../lib/tiktok-api";
import type { AppEnv } from "./users";

export const tiktokRoutes = new Hono<AppEnv>();

interface TiktokAuthRow {
  id: string;
  seller_name: string;
  seller_id: string;
  shop_cipher?: string;
  sync_start_date?: number | string | null;
  updated_at?: number | string | null;
  buyer_id?: string | null;
  buyer_name?: string | null;
}

interface TiktokOrderRow {
  id: string;
  create_time: number | string;
  updated_at?: number | string | null;
  is_printed?: boolean;
  raw_data?: string | null;
  pack_data?: string | null;
  logs?: string | null;
}

interface TiktokSettingsRow {
  id: string;
  sync_interval?: string;
  sync_working_days?: string;
  sync_time_from?: string;
  sync_time_to?: string;
  awb_print_scale?: number;
  webhook_auto_awb?: boolean;
  updated_at?: number | string | null;
}

interface TiktokTerminalRow {
  ip: string;
  name: string;
  pin?: string;
  allowed_pages?: string;
  created_at?: number | string | null;
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function normalizeCreateTimeMs(val: unknown): number {
  const n = Number(val || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 1e12 ? n * 1000 : n;
}

function classifyOrderTab(
  raw: Record<string, unknown>,
  pack: Record<string, unknown>
): "pending" | "awaiting_collection" | "in_transit" | "complete" | "cancel" {
  const actual = String(raw.actual_status || "").toUpperCase();
  const sysStatus = String(raw.system_status || "").toLowerCase();
  const packStatus = String(pack.status || "").toLowerCase();

  if (actual === "CANCELLED" || actual === "CANCELED") return "cancel";
  if (actual === "DELIVERED" || actual === "COMPLETED") return "complete";
  if (actual === "IN_TRANSIT" || actual === "SHIPPED" || actual === "PICK_UP") {
    return "in_transit";
  }
  const isPacked =
    packStatus === "unpacked"
      ? Boolean(pack.packed_at)
      : sysStatus === "packed" ||
        packStatus === "packed" ||
        Boolean(pack.packed_at);
  if (!isPacked) return "pending";
  return "awaiting_collection";
}

async function invalidateTiktokOrdersCache(env: AppEnv["Bindings"]): Promise<void> {
  await Promise.all([
    invalidateTableCache(env, "tiktok_orders_recent"),
    invalidateKvKeys(env, ["orders_pending_counts_v1"]),
  ]);
}

export async function getTiktokPendingCount(env: AppEnv["Bindings"]): Promise<number> {
  const rows =
    (await supabaseQuery<TiktokOrderRow[]>(env, "tiktok_orders", {
      select: "id,raw_data,pack_data",
      order: "create_time.desc",
      limit: 500,
    })) || [];
  let count = 0;
  for (const row of rows) {
    const raw = safeParseJson<Record<string, unknown>>(row.raw_data, {});
    const pack = safeParseJson<Record<string, unknown>>(row.pack_data, {});
    if (classifyOrderTab(raw, pack) === "pending") count += 1;
  }
  return count;
}

function withSellerSkuSet(
  items: unknown,
  prevItems?: unknown
): Array<Record<string, unknown>> {
  const arr = Array.isArray(items) ? (items as Array<Record<string, unknown>>) : [];
  const prevArr = Array.isArray(prevItems) ? (prevItems as Array<Record<string, unknown>>) : [];
  return arr.map((it, idx) => {
    const rawSku = String(it?.seller_sku || "N/A").trim() || "N/A";
    const existingSet = String(it?.seller_sku_set || "").trim();
    const prevSet = String(prevArr[idx]?.seller_sku_set || "").trim();
    return {
      ...it,
      seller_sku_set: existingSet || prevSet || rawSku,
    };
  });
}

function normalizeOrder(row: TiktokOrderRow) {
  const raw = safeParseJson<Record<string, unknown>>(row.raw_data, {});
  const pack = safeParseJson<Record<string, unknown>>(row.pack_data, {});
  const logs = safeParseJson<Array<Record<string, unknown>>>(row.logs, []);
  const tab = classifyOrderTab(raw, pack);

  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items = rawItems.map((it: Record<string, unknown>) => {
    const origSku = String(it.seller_sku || "N/A").trim() || "N/A";
    const effectiveSku = String(it.seller_sku_set || origSku).trim() || "N/A";
    return {
      ...it,
      original_seller_sku: origSku,
      seller_sku: effectiveSku,
      seller_sku_set: effectiveSku,
    };
  });

  const isUnpacked = String(pack.status || "").toLowerCase() === "unpacked";
  const lastRedoTs = Number(pack.last_before_pack_redo_at || 0);
  const lastBeforeLog = !isUnpacked
    ? [...logs]
        .reverse()
        .find(
          (l) =>
            l.action === "Picking Items Verified" &&
            typeof l.photoUrl === "string" &&
            l.photoUrl &&
            Number(l.timestamp || 0) > lastRedoTs
        )
    : undefined;
  const lastPackLog = !isUnpacked
    ? [...logs]
        .reverse()
        .find(
          (l) =>
            (l.action === "Parcel Packed" || l.action === "Parcel Packed (Without Before Pack)") &&
            typeof l.photoUrl === "string" &&
            l.photoUrl
        )
    : undefined;

  return {
    id: row.id,
    shop_id: String(raw.shop_id || ""),
    shop_name: String(raw.shop_name || ""),
    create_time: normalizeCreateTimeMs(row.create_time || raw.create_time),
    actual_status: String(raw.actual_status || ""),
    system_status: String(raw.system_status || ""),
    tab,
    recipient_name: String(raw.recipient_name || ""),
    shipping_provider: String(raw.shipping_provider || ""),
    tracking_number: String(raw.tracking_number || ""),
    total_amount: String(raw.total_amount || "0"),
    currency: String(raw.currency || "SGD"),
    items,
    packed_by: String(pack.packed_by || raw.packed_by || ""),
    packed_at: Number(pack.packed_at || raw.packed_at || 0),
    before_pack_at: Number(pack.before_pack_at || raw.before_pack_at || 0),
    proof_photo: String(pack.proof_photo || raw.proof_photo || lastPackLog?.photoUrl || ""),
    before_pack_photo: String(
      pack.before_pack_photo || raw.before_pack_photo || lastBeforeLog?.photoUrl || ""
    ),
    is_printed: Boolean(row.is_printed ?? raw.is_printed),
    issues: Array.isArray(raw.issues) ? raw.issues : [],
    problem_report: (raw.problem_report as Record<string, unknown> | undefined) || null,
    recovery_jobs: Array.isArray(raw.recovery_jobs) ? raw.recovery_jobs : [],
    logs,
  };
}

function formatNsDoPrefix(nowMs: number): string {
  const d = new Date(nowMs);
  const yy = String(d.getUTCFullYear()).slice(-2);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `NS-${yy}${mm}${dd}-`;
}

// GET /api/tiktok/shops
tiktokRoutes.get("/shops", async (c) => {
  const rows = await cachedTableMirror<TiktokAuthRow[]>(
    c.env,
    "tiktok_auth",
    async () =>
      (await supabaseQuery<TiktokAuthRow[]>(c.env, "tiktok_auth", {
        select: "id,seller_name,seller_id,shop_cipher,sync_start_date,updated_at,buyer_id,buyer_name",
        order: "seller_name.asc",
      })) || []
  );

  return c.json({
    shops: rows.map((r) => ({
      id: r.id,
      name: r.seller_name || r.id,
      seller_id: r.seller_id || r.id,
      sync_start_date: r.sync_start_date ? Number(r.sync_start_date) : null,
      buyer_id: r.buyer_id || "",
      buyer_name: r.buyer_name || "",
    })),
  });
});

// GET /api/tiktok/orders
tiktokRoutes.get("/orders", async (c) => {
  const tab = String(c.req.query("tab") || "pending").toLowerCase();
  const shopId = String(c.req.query("shop_id") || "all").trim();
  const search = String(c.req.query("search") || "").trim().toLowerCase();
  const page = Math.max(1, Number(c.req.query("page") || 1) || 1);
  const limit = Math.min(300, Math.max(10, Number(c.req.query("limit") || 50) || 50));

  const now = Date.now();
  const THIRTY_ONE_DAYS_MS = 31 * 24 * 60 * 60 * 1000;
  const THREE_MONTHS_MS = 92 * 24 * 60 * 60 * 1000;

  let rangeEnd = Number(c.req.query("range_end") || 0) || now;
  let rangeStart = Number(c.req.query("range_start") || 0) || rangeEnd - THIRTY_ONE_DAYS_MS;
  if (rangeEnd - rangeStart > THREE_MONTHS_MS) {
    rangeStart = rangeEnd - THREE_MONTHS_MS;
  }

  const isDateRangeTab =
    tab === "complete" || tab === "complete_with_issue" || tab === "cancel" || tab === "all";

  // For Complete, Cancel, and All tabs, strictly enforce max 3-month range per load
  const rows = isDateRangeTab
    ? (await supabaseQuery<TiktokOrderRow[]>(c.env, "tiktok_orders", {
        select: "id,create_time,updated_at,is_printed,raw_data,pack_data,logs",
        filters: {
          create_time: `gte.${rangeStart}`,
        },
        order: "create_time.desc",
        limit: 2500,
      })) || []
    : await cachedTableMirror<TiktokOrderRow[]>(
        c.env,
        "tiktok_orders_recent",
        async () =>
          (await supabaseQuery<TiktokOrderRow[]>(c.env, "tiktok_orders", {
            select: "id,create_time,updated_at,is_printed,raw_data,pack_data,logs",
            order: "create_time.desc",
            limit: 500,
          })) || []
      );

  let normalized = rows.map(normalizeOrder);

  if (isDateRangeTab) {
    normalized = normalized.filter(
      (o) => o.create_time >= rangeStart && o.create_time <= rangeEnd
    );
  }

  if (shopId && shopId.toLowerCase() !== "all") {
    normalized = normalized.filter((o) => o.shop_id === shopId);
  }

  if (tab === "complete_with_issue") {
    normalized = normalized.filter(
      (o) =>
        o.tab === "complete" &&
        (Boolean(o.problem_report) || (Array.isArray(o.issues) && o.issues.length > 0))
    );
  } else if (tab !== "all") {
    normalized = normalized.filter((o) => o.tab === tab);
  }

  if (search) {
    normalized = normalized.filter((o) => {
      if (o.id.toLowerCase().includes(search)) return true;
      if (o.tracking_number.toLowerCase().includes(search)) return true;
      if (o.recipient_name.toLowerCase().includes(search)) return true;
      if (o.shop_name.toLowerCase().includes(search)) return true;
      return o.items.some((it: Record<string, unknown>) => {
        const sku = String(it.seller_sku || "").toLowerCase();
        const name = String(it.product_name || "").toLowerCase();
        return sku.includes(search) || name.includes(search);
      });
    });
  }

  const total = normalized.length;
  const startIdx = (page - 1) * limit;
  const paged = normalized.slice(startIdx, startIdx + limit);

  return c.json({
    orders: paged,
    total,
    page,
    limit,
    range_start: isDateRangeTab ? rangeStart : null,
    range_end: isDateRangeTab ? rangeEnd : null,
  });
});

// POST /api/tiktok/orders/:id/report-problem
// Add, edit, or delete problem remarks on the TikTok order
tiktokRoutes.post("/orders/:id/report-problem", async (c) => {
  const orderId = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

  const mode = String(body.mode || "add").trim().toLowerCase() as "add" | "edit" | "delete";
  const issueId = String(body.issue_id || "").trim();
  const reason = String(body.reason || "Missing Item").trim() || "Missing Item";
  const remark = String(body.remark || "").trim();
  const reportedBy = String(body.reported_by || "Admin").trim() || "Admin";

  if ((mode === "add" || mode === "edit") && !remark) {
    return c.json({ error: "Remark is required." }, 400);
  }
  if ((mode === "edit" || mode === "delete") && !issueId) {
    return c.json({ error: "issue_id is required." }, 400);
  }

  const existing = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    filters: { id: orderId },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "TikTok order not found." }, 404);
  }

  const now = Date.now();
  const raw = safeParseJson<Record<string, unknown>>(existing.raw_data, {});
  let issues = Array.isArray(raw.issues) ? [...(raw.issues as Array<Record<string, unknown>>)] : [];
  const existingReport = (raw.problem_report as Record<string, unknown> | undefined) || {};
  const logs = safeParseJson<Array<Record<string, unknown>>>(existing.logs, []);

  if (mode === "delete") {
    const target = issues.find((iss) => String(iss.id || "") === issueId);
    if (!target) {
      return c.json({ error: "Problem remark not found." }, 404);
    }
    issues = issues.filter((iss) => String(iss.id || "") !== issueId);
    logs.push({
      action: "Problem Removed",
      actionBy: reportedBy,
      remark: `${String(target.title || "Issue")} — ${String(target.note || "")}`,
      timestamp: now,
    });
  } else if (mode === "edit") {
    const idx = issues.findIndex((iss) => String(iss.id || "") === issueId);
    if (idx < 0) {
      return c.json({ error: "Problem remark not found." }, 404);
    }
    issues[idx] = {
      ...issues[idx],
      title: reason,
      note: remark,
      updated_by: reportedBy,
      updated_at: now,
    };
    logs.push({
      action: "Problem Updated",
      actionBy: reportedBy,
      remark: `${reason} — ${remark}`,
      timestamp: now,
    });
  } else {
    issues.push({
      id: `iss-${now}`,
      title: reason,
      note: remark,
      done: false,
      reported_by: reportedBy,
      reported_at: now,
    });
    logs.push({
      action: "Problem Reported",
      actionBy: reportedBy,
      remark: `${reason} — ${remark}`,
      timestamp: now,
    });
  }

  let nextProblemReport: Record<string, unknown> | undefined;
  if (issues.length > 0) {
    const latest = issues[issues.length - 1];
    nextProblemReport = {
      ...existingReport,
      reason: String(latest.title || reason),
      remark: String(latest.note || remark),
      reported_at: existingReport.reported_at || latest.reported_at || now,
      reported_by: existingReport.reported_by || latest.reported_by || reportedBy,
      updated_at: now,
      updated_by: reportedBy,
    };
  } else if (existingReport.do_number) {
    nextProblemReport = {
      do_number: existingReport.do_number,
      do_generated_at: existingReport.do_generated_at,
      do_generated_by: existingReport.do_generated_by,
    };
  } else {
    nextProblemReport = undefined;
  }

  const nextRaw: Record<string, unknown> = {
    ...raw,
    issues,
  };
  if (nextProblemReport) {
    nextRaw.problem_report = nextProblemReport;
  } else {
    delete nextRaw.problem_report;
  }

  const updatedOrder = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    method: "PATCH",
    filters: { id: orderId },
    body: {
      raw_data: JSON.stringify(nextRaw),
      logs: JSON.stringify(logs),
      updated_at: now,
    },
    single: true,
  });
  await invalidateTiktokOrdersCache(c.env);

  return c.json({
    ok: true,
    order: updatedOrder ? normalizeOrder(updatedOrder) : null,
  });
});

// GET /api/orders/retail-tiktok/recovery-jobs
// Lists all TikTok recovery jobs across orders (for OA TikTok App Recovery menu)
tiktokRoutes.get("/recovery-jobs", async (c) => {
  const rows =
    (await supabaseQuery<TiktokOrderRow[]>(c.env, "tiktok_orders", {
      select: "id,create_time,updated_at,is_printed,raw_data,pack_data,logs",
      order: "updated_at.desc",
      limit: 500,
    })) || [];

  const jobs: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const raw = safeParseJson<Record<string, unknown>>(row.raw_data, {});
    const list = Array.isArray(raw.recovery_jobs) ? raw.recovery_jobs : [];
    if (list.length === 0) continue;
    const issues = Array.isArray(raw.issues) ? raw.issues : [];
    const shopId = String(raw.shop_id || "");
    const shopName = String(raw.shop_name || raw.shop_id || "");
    for (const j of list) {
      if (!j || typeof j !== "object") continue;
      jobs.push({
        ...(j as Record<string, unknown>),
        order_id: row.id,
        shop_id: shopId,
        shop_name: shopName,
        issues,
      });
    }
  }

  jobs.sort((a, b) => Number(b.created_at || 0) - Number(a.created_at || 0));
  return c.json({ jobs });
});

// POST /api/orders/retail-tiktok/awb-ocr
// OCR fallback for image-based TikTok AWB PDFs using Gemini Vision
tiktokRoutes.post("/awb-ocr", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    image_base64?: string;
    mime_type?: string;
  };
  const imageBase64 = String(body.image_base64 || "").trim();
  const mimeType = String(body.mime_type || "image/png").trim();
  if (!imageBase64) {
    return c.json({ error: "image_base64 is required." }, 400);
  }

  const keyRows = await supabaseQuery<Array<Record<string, unknown>>>(c.env, "setting_api", {
    filters: { id: "Gemini_API" },
    limit: 1,
  });
  const apiKey = String(
    keyRows?.[0]?.api_key ?? keyRows?.[0]?.value ?? keyRows?.[0]?.key ?? ""
  ).trim();
  if (!apiKey) {
    return c.json({ error: "Gemini_API key is not configured." }, 500);
  }

  const prompt = `Extract the recipient details from this Singapore TikTok Shop / J&T AWB shipping label.
Return strict JSON with these exact keys:
{
  "recipient_name": "Full unmasked receiver name shown next to Reciver/Receiver (exclude phone number)",
  "delivery_address": "Street address and unit number shown below Reciver (exclude sender address)",
  "postal_code": "6-digit Singapore postal code"
}`;

  const models = ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"];
  for (const model of models) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                { inline_data: { mime_type: mimeType, data: imageBase64 } },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: "application/json",
          },
        }),
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = data.candidates?.[0]?.content?.parts?.[0]?.text || "";
      if (!text) continue;
      const parsed = JSON.parse(text) as Record<string, unknown>;
      return c.json({
        recipient_name: String(parsed.recipient_name || "").trim(),
        delivery_address: String(parsed.delivery_address || "").trim(),
        postal_code: String(parsed.postal_code || "").trim(),
      });
    } catch {
      // Try next model
    }
  }

  return c.json({ recipient_name: "", delivery_address: "", postal_code: "" });
});

// POST /api/orders/retail-tiktok/orders/:id/recovery-jobs
// Add, edit, delete, or complete a Recovery Job inside tiktok_orders.raw_data.recovery_jobs
tiktokRoutes.post("/orders/:id/recovery-jobs", async (c) => {
  const orderId = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const mode = String(body.mode || "add").trim().toLowerCase() as
    | "add"
    | "edit"
    | "delete"
    | "complete";
  const jobId = String(body.job_id || "").trim();
  const actor = String(body.actor || body.created_by || "Admin").trim() || "Admin";

  const existing = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    filters: { id: orderId },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "TikTok order not found." }, 404);
  }

  const now = Date.now();
  const raw = safeParseJson<Record<string, unknown>>(existing.raw_data, {});
  let recoveryJobs = Array.isArray(raw.recovery_jobs)
    ? [...(raw.recovery_jobs as Array<Record<string, unknown>>)]
    : [];
  const logs = safeParseJson<Array<Record<string, unknown>>>(existing.logs, []);

  const cleanItemList = (input: unknown, withDeductFlag: boolean) => {
    const arr = Array.isArray(input) ? input : [];
    return arr
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .map((x) => ({
        sku: String(x.sku || "").trim(),
        product_name: String(x.product_name || "").trim(),
        qty: Math.max(0, Number(x.qty || 0)),
        uom: String(x.uom || "EA").trim() || "EA",
        ...(withDeductFlag ? { deduct_stock: x.deduct_stock !== false } : {}),
      }))
      .filter((x) => (x.product_name || x.sku) && x.qty > 0);
  };

  let targetJob: Record<string, unknown> | null = null;

  if (mode === "delete") {
    if (!jobId) return c.json({ error: "job_id is required." }, 400);
    const found = recoveryJobs.find((j) => String(j.id || "") === jobId);
    if (!found) return c.json({ error: "Recovery job not found." }, 404);
    recoveryJobs = recoveryJobs.filter((j) => String(j.id || "") !== jobId);
    logs.push({
      action: "Recovery Job Deleted",
      actionBy: actor,
      remark: `Deleted ${jobId}`,
      timestamp: now,
    });
  } else if (mode === "complete") {
    if (!jobId) return c.json({ error: "job_id is required." }, 400);
    const idx = recoveryJobs.findIndex((j) => String(j.id || "") === jobId);
    if (idx < 0) return c.json({ error: "Recovery job not found." }, 404);
    targetJob = {
      ...recoveryJobs[idx],
      status: "Completed",
      completed_by: actor,
      completed_at: now,
      completion_note: String(body.completion_note || "").trim(),
      proof_photo: String(body.proof_photo || recoveryJobs[idx].proof_photo || "").trim(),
      updated_at: now,
    };
    recoveryJobs[idx] = targetJob;
    logs.push({
      action: "Recovery Job Completed",
      actionBy: actor,
      remark: `Completed ${jobId}`,
      timestamp: now,
    });
  } else {
    const recipientName = String(body.recipient_name || "").trim();
    const recipientPhone = String(body.recipient_phone || "").trim();
    const deliveryAddress = String(body.delivery_address || "").trim();
    const postalCode = String(body.postal_code || "").trim();
    const clientAvailability = String(body.client_availability || "").trim();
    const remark = String(body.remark || "").trim();
    const deliverItems = cleanItemList(body.deliver_items, true);
    const collectItems = cleanItemList(body.collect_items, false);

    if (!recipientName || !deliveryAddress) {
      return c.json({ error: "Recipient name and address are required." }, 400);
    }
    if (deliverItems.length === 0 && collectItems.length === 0) {
      return c.json(
        { error: "Add at least one item to Deliver or Collect." },
        400
      );
    }

    if (mode === "edit") {
      if (!jobId) return c.json({ error: "job_id is required." }, 400);
      const idx = recoveryJobs.findIndex((j) => String(j.id || "") === jobId);
      if (idx < 0) return c.json({ error: "Recovery job not found." }, 404);
      targetJob = {
        ...recoveryJobs[idx],
        recipient_name: recipientName,
        recipient_phone: recipientPhone,
        delivery_address: deliveryAddress,
        postal_code: postalCode,
        client_availability: clientAvailability,
        remark,
        deliver_items: deliverItems,
        collect_items: collectItems,
        updated_by: actor,
        updated_at: now,
      };
      recoveryJobs[idx] = targetJob;
      logs.push({
        action: "Recovery Job Updated",
        actionBy: actor,
        remark: `Updated ${jobId}`,
        timestamp: now,
      });
    } else {
      const seq = recoveryJobs.length + 1;
      const newId = `REC-${orderId.slice(-6)}-${String(seq).padStart(2, "0")}`;
      targetJob = {
        id: newId,
        order_id: orderId,
        status: "Pending",
        recipient_name: recipientName,
        recipient_phone: recipientPhone,
        delivery_address: deliveryAddress,
        postal_code: postalCode,
        client_availability: clientAvailability,
        remark,
        deliver_items: deliverItems,
        collect_items: collectItems,
        created_by: actor,
        created_at: now,
        updated_at: now,
      };
      recoveryJobs.push(targetJob);
      logs.push({
        action: "Recovery Job Created",
        actionBy: actor,
        remark: `Created ${newId} (${deliverItems.length} deliver, ${collectItems.length} collect)`,
        timestamp: now,
      });
    }
  }

  const updatedOrder = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    method: "PATCH",
    filters: { id: orderId },
    body: {
      raw_data: JSON.stringify({ ...raw, recovery_jobs: recoveryJobs }),
      logs: JSON.stringify(logs),
      updated_at: now,
    },
    single: true,
  });
  await invalidateTiktokOrdersCache(c.env);

  return c.json({
    ok: true,
    job: targetJob,
    order: updatedOrder ? normalizeOrder(updatedOrder) : null,
  });
});

// POST /api/orders/retail-tiktok/orders/:id/recovery-jobs/:jobId/send-to-printer
// Uploads thermal-scaled Recovery Paper PDF to ib-storage TiktokAWBPrintPending/AutoPrintAWB_*.pdf
tiktokRoutes.post("/orders/:id/recovery-jobs/:jobId/send-to-printer", async (c) => {
  const orderId = c.req.param("id");
  const jobId = c.req.param("jobId");
  const body = (await c.req.json().catch(() => ({}))) as {
    pdf_base64?: string;
    actor?: string;
  };
  const pdfBase64 = String(body.pdf_base64 || "").trim();
  const actor = String(body.actor || "Admin").trim() || "Admin";
  if (!pdfBase64) {
    return c.json({ error: "pdf_base64 is required." }, 400);
  }
  if (!c.env.IB_R2_BUCKET) {
    return c.json({ error: "IB_R2_BUCKET is not bound on this worker." }, 500);
  }

  const existing = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    filters: { id: orderId },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "TikTok order not found." }, 404);
  }

  const binaryStr = atob(pdfBase64);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }

  const now = Date.now();
  const r2Key = `TiktokAWBPrintPending/AutoPrintAWB_${jobId}_${now}.pdf`;
  await c.env.IB_R2_BUCKET.put(r2Key, bytes.buffer, {
    httpMetadata: { contentType: "application/pdf" },
  });

  const logs = safeParseJson<Array<Record<string, unknown>>>(existing.logs, []);
  logs.push({
    action: "Recovery Paper Sent to Printer",
    actionBy: actor,
    remark: `Queued ${r2Key}`,
    timestamp: now,
  });

  await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    method: "PATCH",
    filters: { id: orderId },
    body: {
      logs: JSON.stringify(logs),
      updated_at: now,
    },
    single: true,
  });
  await invalidateTiktokOrdersCache(c.env);

  return c.json({ ok: true, key: r2Key });
});

// POST /api/tiktok/orders/:id/generate-do
// Generates a Non-Sales Delivery Order (orders_non_sales) with custom catalog items
tiktokRoutes.post("/orders/:id/generate-do", async (c) => {
  const orderId = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;

  const remark = String(body.remark || "").trim();
  const recipientName = String(body.recipient_name || "").trim();
  const recipientPhone = String(body.recipient_phone || "").trim();
  const deliveryAddress = String(body.delivery_address || "").trim();
  const postalCode = String(body.postal_code || "").trim();
  const createdBy = String(body.created_by || "Admin").trim() || "Admin";
  const rawItems = Array.isArray(body.items) ? body.items : [];

  const cleanItems = rawItems
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .map((x) => ({
      sku: String(x.sku || "").trim(),
      product_name: String(x.product_name || "").trim(),
      qty: Math.max(0, Number(x.qty || 0)),
      uom: String(x.uom || "EA").trim() || "EA",
    }))
    .filter((x) => x.product_name && x.qty > 0);

  if (!recipientName || !deliveryAddress) {
    return c.json(
      { error: "Recipient name and delivery address are required for Driver delivery." },
      400
    );
  }
  if (cleanItems.length === 0) {
    return c.json({ error: "Select at least one catalog item with quantity > 0." }, 400);
  }

  const existing = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    filters: { id: orderId },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "TikTok order not found." }, 404);
  }

  const now = Date.now();
  const prefix = formatNsDoPrefix(now);
  const existingNs =
    (await supabaseQuery<Array<{ do_number: string }>>(c.env, "orders_non_sales", {
      select: "do_number",
      filters: { do_number: `like.${prefix}*` },
    })) || [];

  let maxSeq = 0;
  for (const r of existingNs) {
    const m = String(r.do_number || "").slice(prefix.length).match(/^(\d+)$/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
  }
  const doNumber = `${prefix}${String(maxSeq + 1).padStart(3, "0")}`;

  const raw = safeParseJson<Record<string, unknown>>(existing.raw_data, {});
  const existingReport = (raw.problem_report as Record<string, unknown> | undefined) || {};
  const reason = String(existingReport.reason || "TikTok Replacement");

  const nsPayload = {
    id: doNumber,
    do_number: doNumber,
    purpose: "TikTok Replacement",
    sov_number: orderId,
    status: "Ready to Pick",
    fulfillment_type: "Normal",
    appointment_at: null,
    recipient_name: recipientName,
    recipient_phone: recipientPhone,
    delivery_address: deliveryAddress,
    postal_code: postalCode,
    delivery_instruction: `TikTok ${reason} replacement`,
    remark: remark || `TikTok Order #${orderId} (${reason})`,
    items: cleanItems,
    is_chargeable: false,
    charge_split_mode: "single",
    bill_to: "",
    bill_particulars: [],
    do_snapshot_url: "",
    picker_name: "",
    picked_at: null,
    picking_proof_url: "",
    driver_name: "",
    delivered_at: null,
    delivery_proof_url: "",
    logs: [
      {
        action: "Non-Sales DO Created",
        actionBy: createdBy,
        remark: `TikTok Replacement for #${orderId} (${reason})`,
        timestamp: now,
      },
    ],
    created_by: createdBy,
    created_at: now,
    updated_at: now,
  };

  const createdNs = await supabaseQuery<Record<string, unknown>>(
    c.env,
    "orders_non_sales",
    {
      method: "POST",
      body: nsPayload,
      single: true,
    }
  );
  await invalidateTableCache(c.env, "orders_non_sales");

  const logs = safeParseJson<Array<Record<string, unknown>>>(existing.logs, []);
  logs.push({
    action: "Delivery Order Generated",
    actionBy: createdBy,
    remark: `Generated Non-Sales DO ${doNumber}`,
    timestamp: now,
  });

  const nextRaw = {
    ...raw,
    problem_report: {
      ...existingReport,
      do_number: doNumber,
      do_generated_at: now,
      do_generated_by: createdBy,
    },
  };

  const updatedOrder = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    method: "PATCH",
    filters: { id: orderId },
    body: {
      raw_data: JSON.stringify(nextRaw),
      logs: JSON.stringify(logs),
      updated_at: now,
    },
    single: true,
  });
  await invalidateTiktokOrdersCache(c.env);

  return c.json({
    ok: true,
    do_number: doNumber,
    non_sales_order: createdNs,
    order: updatedOrder ? normalizeOrder(updatedOrder) : null,
  });
});

async function generateTikTokSignature(
  path: string,
  params: Record<string, string>,
  appSecret: string,
  body: unknown = null
): Promise<string> {
  const sortedKeys = Object.keys(params).sort();
  let signString = appSecret + path;
  for (const key of sortedKeys) {
    signString += key + params[key];
  }
  if (body) {
    signString += typeof body === "string" ? body : JSON.stringify(body);
  }
  signString += appSecret;

  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(signString));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function ensureValidAccessToken(
  env: AppEnv["Bindings"],
  shop: TiktokAuthRow & {
    access_token?: string;
    refresh_token?: string;
    access_token_expires_at?: number | string | null;
  },
  appKey: string,
  appSecret: string
): Promise<string> {
  const now = Date.now();
  const expiresAt = Number(shop.access_token_expires_at || 0);
  if (shop.access_token && expiresAt > 0 && now < expiresAt - 5 * 60 * 1000) {
    return shop.access_token;
  }
  if (!shop.refresh_token) return shop.access_token || "";

  const refreshUrl =
    `https://auth.tiktok-shops.com/api/v2/token/refresh?app_key=${encodeURIComponent(appKey)}` +
    `&app_secret=${encodeURIComponent(appSecret)}` +
    `&refresh_token=${encodeURIComponent(shop.refresh_token)}` +
    `&grant_type=refresh_token`;

  const res = await fetch(refreshUrl);
  if (!res.ok) return shop.access_token || "";
  const json = (await res.json().catch(() => ({}))) as {
    code?: number;
    data?: {
      access_token?: string;
      refresh_token?: string;
      access_token_expire_in?: number;
      access_token_expires_in?: number;
      refresh_token_expire_in?: number;
      refresh_token_expires_in?: number;
    };
  };
  if (json.code !== 0 || !json.data?.access_token) return shop.access_token || "";

  const d = json.data;
  const accIn = Number(d.access_token_expire_in || d.access_token_expires_in || 0);
  const refIn = Number(d.refresh_token_expire_in || d.refresh_token_expires_in || 0);
  const newAccExp = accIn > 1e11 ? accIn : accIn > 1e8 ? accIn * 1000 : now + accIn * 1000;
  const newRefExp = refIn > 1e11 ? refIn : refIn > 1e8 ? refIn * 1000 : now + refIn * 1000;

  await supabaseQuery(env, "tiktok_auth", {
    method: "PATCH",
    filters: { id: shop.id },
    body: {
      access_token: d.access_token,
      refresh_token: d.refresh_token || shop.refresh_token,
      access_token_expires_at: newAccExp,
      refresh_token_expires_at: newRefExp,
      updated_at: now,
    },
  });
  await invalidateTableCache(env, "tiktok_auth");
  return d.access_token;
}

const IB_SUPABASE_URL = "https://vchycfmqbidakugpslup.supabase.co";

async function pushPackToIb(
  env: AppEnv["Bindings"],
  orderId: string,
  nextPack: Record<string, unknown>,
  logs: Array<Record<string, unknown>>,
  now: number
): Promise<boolean> {
  const ibKey = env.IB_SUPABASE_KEY || "";
  if (!ibKey) return false;
  try {
    const getUrl = `${IB_SUPABASE_URL}/rest/v1/tiktok_orders?select=id,raw_data,pack_data&id=eq.${encodeURIComponent(orderId)}&limit=1`;
    const getRes = await fetch(getUrl, {
      headers: {
        apikey: ibKey,
        Authorization: `Bearer ${ibKey}`,
      },
    });
    if (!getRes.ok) return false;
    const rows = (await getRes.json().catch(() => [])) as Array<{
      id: string;
      raw_data?: string;
      pack_data?: string;
    }>;
    if (!rows || rows.length === 0) return false;

    const ibPrevPack = safeParseJson<Record<string, unknown>>(rows[0].pack_data, {});
    const mergedForIb: Record<string, unknown> = {
      ...ibPrevPack,
      ...nextPack,
    };

    const nextStatus = String(nextPack.status || "");
    const patchBody: Record<string, unknown> = {
      pack_data: JSON.stringify(mergedForIb),
      logs: JSON.stringify(logs),
      updated_at: now,
    };
    if (nextStatus === "Packed" || nextStatus === "Unpacked") {
      const ibPrevRaw = safeParseJson<Record<string, unknown>>(rows[0].raw_data, {});
      patchBody.raw_data = JSON.stringify({
        ...ibPrevRaw,
        system_status: nextStatus === "Packed" ? "Packed" : "Pending",
      });
    }

    const patchUrl = `${IB_SUPABASE_URL}/rest/v1/tiktok_orders?id=eq.${encodeURIComponent(orderId)}`;
    const patchRes = await fetch(patchUrl, {
      method: "PATCH",
      headers: {
        apikey: ibKey,
        Authorization: `Bearer ${ibKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(patchBody),
    });

    // Also keep iB's Tiktok_Pending checklist in sync for Project 3
    const ibPendingBody: Record<string, string | null> = {};
    if (nextStatus === "Packed") {
      ibPendingBody.batch_id_packed = `ORBIT_${now}`;
    } else if (nextStatus === "Unpacked") {
      ibPendingBody.batch_id_packed = null;
      ibPendingBody.batch_id_packing = null;
    } else if (Number(nextPack.before_pack_at || 0) > 0) {
      ibPendingBody.batch_id_packing = `ORBIT_${now}`;
    } else if (Number(nextPack.last_before_pack_redo_at || 0) > 0 && !nextPack.before_pack_at) {
      ibPendingBody.batch_id_packing = null;
    }

    if (Object.keys(ibPendingBody).length > 0) {
      await fetch(
        `${IB_SUPABASE_URL}/rest/v1/Tiktok_Pending?order_id=eq.${encodeURIComponent(orderId)}`,
        {
          method: "PATCH",
          headers: {
            apikey: ibKey,
            Authorization: `Bearer ${ibKey}`,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify(ibPendingBody),
        }
      ).catch(() => {});
    }

    return patchRes.ok;
  } catch (err) {
    console.warn("pushPackToIb failed:", err);
    return false;
  }
}

async function reconcileIbPendingFromOrbit(env: AppEnv["Bindings"]) {
  const ibKey = env.IB_SUPABASE_KEY || "";
  if (!ibKey) return { checked: 0, updated: 0 };

  const pendingRes = await fetch(
    `${IB_SUPABASE_URL}/rest/v1/Tiktok_Pending?select=order_id,tracking_number,batch_id_packing,batch_id_packed`,
    {
      headers: {
        apikey: ibKey,
        Authorization: `Bearer ${ibKey}`,
      },
    }
  );
  if (!pendingRes.ok) {
    throw new Error(`Failed to fetch iB Tiktok_Pending (HTTP ${pendingRes.status})`);
  }
  const ibPendingRows = (await pendingRes.json().catch(() => [])) as Array<{
    order_id: string;
    tracking_number?: string;
    batch_id_packing?: string | null;
    batch_id_packed?: string | null;
  }>;
  if (!Array.isArray(ibPendingRows) || ibPendingRows.length === 0) {
    return { checked: 0, updated: 0 };
  }

  const ids = ibPendingRows.map((r) => String(r.order_id));
  const orbitRows =
    (await supabaseQuery<TiktokOrderRow[]>(env, "tiktok_orders", {
      select: "id,create_time,updated_at,is_printed,raw_data,pack_data,logs",
      filters: { id: `in.(${ids.map((x) => `"${x}"`).join(",")})` },
    })) || [];
  const orbitMap = new Map(orbitRows.map((r) => [r.id, normalizeOrder(r)]));

  let updated = 0;
  for (const ibRow of ibPendingRows) {
    const oid = String(ibRow.order_id);
    const ord = orbitMap.get(oid);
    if (!ord) continue;

    const patchBody: Record<string, string | null> = {};
    if (ord.tab === "awaiting_collection") {
      if (!ibRow.batch_id_packed) {
        patchBody.batch_id_packed = `ORBIT_${ord.packed_at || Date.now()}`;
      }
    } else if (ord.tab === "pending") {
      if (ord.before_pack_photo) {
        if (!ibRow.batch_id_packing) {
          patchBody.batch_id_packing = `ORBIT_${Date.now()}`;
        }
      } else if (ibRow.batch_id_packing) {
        patchBody.batch_id_packing = null;
      }
      if (ibRow.batch_id_packed) {
        patchBody.batch_id_packed = null;
      }
    }

    if (Object.keys(patchBody).length > 0) {
      const pRes = await fetch(
        `${IB_SUPABASE_URL}/rest/v1/Tiktok_Pending?order_id=eq.${encodeURIComponent(oid)}`,
        {
          method: "PATCH",
          headers: {
            apikey: ibKey,
            Authorization: `Bearer ${ibKey}`,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify(patchBody),
        }
      );
      if (pRes.ok) updated++;
    }
  }

  return { checked: ibPendingRows.length, updated };
}

export async function syncTiktokFromIb(
  env: AppEnv["Bindings"],
  shopFilter = "all",
  days = 15,
  onProgress?: (payload: Record<string, unknown>) => void
) {
  const emit = onProgress || (() => {});
  emit({ stage: "auth", progress: 10, message: "Connecting to iB TikTok database..." });

  const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
  const ibUrl =
    `${IB_SUPABASE_URL}/rest/v1/tiktok_orders` +
    `?select=id,create_time,updated_at,is_printed,raw_data,pack_data,logs` +
    `&or=(create_time.gte.${cutoffMs},updated_at.gte.${cutoffMs})` +
    `&order=create_time.desc&limit=1000`;

  const ibKey = env.IB_SUPABASE_KEY || "";
  if (!ibKey) {
    throw new Error("Missing IB_SUPABASE_KEY secret on Worker.");
  }
  const res = await fetch(ibUrl, {
    headers: {
      apikey: ibKey,
      Authorization: `Bearer ${ibKey}`,
    },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch from iB (HTTP ${res.status})`);
  }

  const rawRows = (await res.json().catch(() => [])) as TiktokOrderRow[];
  const recentOrders = (Array.isArray(rawRows) ? rawRows : []).filter((row) => {
    if (shopFilter === "all") return true;
    const raw = safeParseJson<Record<string, unknown>>(row.raw_data, {});
    return String(raw.shop_id || "") === shopFilter;
  });

  emit({
    stage: "page",
    progress: 45,
    fetched: recentOrders.length,
    message: `Fetched ${recentOrders.length} recent orders from iB...`,
  });

  let newCount = 0;
  let updatedCount = 0;
  const total = recentOrders.length;

  for (let i = 0; i < total; i += 25) {
    const chunk = recentOrders.slice(i, i + 25);
    const ids = chunk.map((o) => String(o.id));
    const existingRows =
      (await supabaseQuery<TiktokOrderRow[]>(env, "tiktok_orders", {
        select: "id,raw_data,pack_data,logs,is_printed",
        filters: { id: `in.(${ids.map((x) => `"${x}"`).join(",")})` },
      })) || [];
    const existingMap = new Map(existingRows.map((r) => [r.id, r]));
    const now = Date.now();

    for (const ibRow of chunk) {
      const oid = String(ibRow.id);
      const prev = existingMap.get(oid);
      const prevRaw = prev ? safeParseJson<Record<string, unknown>>(prev.raw_data, {}) : {};
      const prevPack = prev ? safeParseJson<Record<string, unknown>>(prev.pack_data, {}) : {};
      const ibRaw = safeParseJson<Record<string, unknown>>(ibRow.raw_data, {});
      const ibPack = safeParseJson<Record<string, unknown>>(ibRow.pack_data, {});

      const prevLogs = prev ? safeParseJson<Array<Record<string, unknown>>>(prev.logs, []) : [];
      const orbPackTs = Math.max(
        Number(prevPack.packed_at || 0),
        Number(prevPack.before_pack_at || 0),
        Number(prevPack.last_repack_at || 0),
        Number(prevPack.last_before_pack_redo_at || 0)
      );
      const ibPackTs = Math.max(
        Number(ibPack.packed_at || 0),
        Number(ibPack.before_pack_at || 0),
        Number(ibPack.last_repack_at || 0),
        Number(ibPack.last_before_pack_redo_at || 0)
      );
      const ibUpdatedAt = Number(ibRow.updated_at || 0);
      const ibWasResetMoreRecently = ibPackTs === 0 && ibUpdatedAt > orbPackTs;
      const orbitIsNewer = !ibWasResetMoreRecently && orbPackTs > ibPackTs;
      const winningPack = orbitIsNewer ? prevPack : ibPack;
      const isReset =
        String(winningPack.status || "").toLowerCase() === "unpacked" ||
        Number(winningPack.last_before_pack_redo_at || 0) > Number(prevPack.before_pack_at || 0);
      const mergedPack = {
        ...(orbitIsNewer ? ibPack : prevPack),
        ...winningPack,
        status: String(
          winningPack.status ||
            (orbitIsNewer ? prevPack.status : ibRaw.system_status) ||
            "Unpacked"
        ),
        packed_by: String(winningPack.packed_by || ""),
        packed_at: Number(winningPack.packed_at || 0),
        proof_photo: String(
          winningPack.proof_photo ||
            (isReset ? "" : orbitIsNewer ? ibPack.proof_photo : prevPack.proof_photo) ||
            ""
        ),
        before_pack_photo: String(
          winningPack.before_pack_photo ||
            (isReset ? "" : orbitIsNewer ? ibPack.before_pack_photo : prevPack.before_pack_photo) ||
            ""
        ),
      };

      const nextRaw: Record<string, unknown> = {
        ...prevRaw,
        ...ibRaw,
        items: withSellerSkuSet(
          Array.isArray(ibRaw.items) ? ibRaw.items : prevRaw.items || [],
          prevRaw.items
        ),
        issues:
          Array.isArray(prevRaw.issues) && prevRaw.issues.length > 0
            ? prevRaw.issues
            : Array.isArray(ibRaw.issues)
              ? ibRaw.issues
              : [],
        problem_report: prevRaw.problem_report || undefined,
      };

      const createTimeMs = normalizeCreateTimeMs(ibRow.create_time || ibRaw.create_time);
      if (prev) {
        await supabaseQuery(env, "tiktok_orders", {
          method: "PATCH",
          filters: { id: oid },
          body: {
            raw_data: JSON.stringify(nextRaw),
            pack_data: JSON.stringify(mergedPack),
            ...(ibPackTs > orbPackTs && ibRow.logs
              ? { logs: ibRow.logs }
              : prevLogs.length > 0
                ? {}
                : ibRow.logs
                  ? { logs: ibRow.logs }
                  : {}),
            is_printed: Boolean(ibRow.is_printed ?? prev.is_printed),
            create_time: createTimeMs,
            updated_at: now,
          },
        });
        updatedCount++;
        if (orbitIsNewer) {
          await pushPackToIb(env, oid, mergedPack, prevLogs, now);
        }
      } else {
        await supabaseQuery(env, "tiktok_orders", {
          method: "POST",
          body: {
            id: oid,
            create_time: createTimeMs,
            updated_at: now,
            is_printed: Boolean(ibRow.is_printed),
            raw_data: JSON.stringify(nextRaw),
            pack_data: JSON.stringify(mergedPack),
            logs:
              ibRow.logs ||
              JSON.stringify([
                {
                  action: "Order Sync",
                  actionBy: "iB Live Sync",
                  remark: "Synced from iB",
                  timestamp: now,
                },
              ]),
          },
        });
        newCount++;
      }
    }

    const savedSoFar = Math.min(total, i + chunk.length);
    emit({
      stage: "saving",
      progress: Math.round(50 + (savedSoFar / Math.max(1, total)) * 45),
      saved: savedSoFar,
      total,
      new_count: newCount,
      updated_count: updatedCount,
      message: `Updating Orbit Saas (${savedSoFar}/${total})...`,
    });
  }

  await reconcileIbPendingFromOrbit(env).catch((err) => {
    console.warn("reconcileIbPendingFromOrbit failed:", err);
  });

  await invalidateTiktokOrdersCache(env);
  await invalidateTableCache(env, "tiktok_sku_mappings");

  const summary = {
    stage: "done",
    progress: 100,
    total,
    new_count: newCount,
    updated_count: updatedCount,
    message: `Sync from iB complete: ${newCount} new, ${updatedCount} updated (${total} checked).`,
  };
  emit(summary);
  return summary;
}

// GET /api/tiktok/sync-stream (Live SSE sync from iB (ib-v2) -> Orbit Saas, zero TikTok token refresh)
tiktokRoutes.get("/sync-stream", async (c) => {
  const shopFilter = String(c.req.query("shop_id") || "all").trim();
  const days = Math.min(30, Math.max(1, Number(c.req.query("days") || 15) || 15));
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const send = (payload: Record<string, unknown>) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          // Stream closed
        }
      };

      try {
        await syncTiktokFromIb(c.env, shopFilter, days, send);
      } catch (err) {
        send({
          stage: "error",
          message: err instanceof Error ? err.message : "Live sync failed.",
        });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    },
  });
});

// GET /api/orders/retail-tiktok/orders/:id/awb-pdf
tiktokRoutes.get("/orders/:id/awb-pdf", async (c) => {
  const orderId = c.req.param("id");
  const existing = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    filters: { id: orderId },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "TikTok order not found." }, 404);
  }

  const raw = safeParseJson<Record<string, unknown>>(existing.raw_data, {});
  const shopName = String(raw.shop_name || "Unknown").replace(/[\\/:*?"<>|]/g, "_").trim();

  const orbitKey = `tiktok/awb/${shopName}/${orderId}.pdf`;
  if (c.env.R2_BUCKET) {
    const cachedObj = await c.env.R2_BUCKET.get(orbitKey);
    if (cachedObj) {
      const headers = new Headers();
      headers.set("Content-Type", "application/pdf");
      headers.set("Content-Disposition", `inline; filename="${orderId}.pdf"`);
      return new Response(cachedObj.body, { status: 200, headers });
    }
  }

  if (c.env.IB_R2_BUCKET) {
    const ibKeys = [
      `Tiktok AWB/${shopName}/${orderId}.pdf`,
      `Tiktok AWB/Unknown Shop/${orderId}.pdf`,
      orbitKey,
    ];
    for (const key of ibKeys) {
      const ibObj = await c.env.IB_R2_BUCKET.get(key);
      if (ibObj) {
        const headers = new Headers();
        headers.set("Content-Type", "application/pdf");
        headers.set("Content-Disposition", `inline; filename="${orderId}.pdf"`);
        return new Response(ibObj.body, { status: 200, headers });
      }
    }
  }

  return c.json(
    { error: `AWB PDF not found in storage for order ${orderId} (${shopName}).` },
    404
  );
});

// POST /api/orders/retail-tiktok/orders/:id/generate-awb
// Ships package on TikTok Open API if tracking number is missing, updates DB + KV, returns order (no PDF opened)
tiktokRoutes.post("/orders/:id/generate-awb", async (c) => {
  const orderId = c.req.param("id");
  const existing = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    filters: { id: orderId },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "TikTok order not found." }, 404);
  }

  const raw = safeParseJson<Record<string, unknown>>(existing.raw_data, {});
  const shopId = String(raw.shop_id || "").trim();
  if (!shopId) {
    return c.json({ error: "Shop ID missing on this TikTok order." }, 400);
  }

  const [shopRows, apiRows] = await Promise.all([
    supabaseQuery<Array<TiktokAuthRow & { access_token?: string }>>(c.env, "tiktok_auth", {
      select: "id,shop_cipher,access_token",
      filters: { id: shopId },
      limit: 1,
    }),
    supabaseQuery<Array<Record<string, unknown>>>(c.env, "setting_api", {
      select: "id,key",
    }),
  ]);

  const shopAuth = shopRows?.[0];
  if (!shopAuth?.access_token) {
    return c.json({ error: "TikTok shop access token not found." }, 400);
  }
  const appKey = String(apiRows?.find((r) => r.id === "Tiktok_App_Key")?.key || "").trim();
  const appSecret = String(apiRows?.find((r) => r.id === "Tiktok_App_Secret")?.key || "").trim();
  if (!appKey || !appSecret) {
    return c.json({ error: "TikTok API credentials not configured." }, 400);
  }

  const fetchLatestTikTokOrder = async () => {
    const orderPath = "/order/202309/orders";
    const orderParams: Record<string, string> = {
      app_key: appKey,
      timestamp: Math.floor(Date.now() / 1000).toString(),
      ids: orderId,
    };
    if (shopAuth.shop_cipher) orderParams.shop_cipher = shopAuth.shop_cipher;
    const sign = await generateTikTokSignature(orderPath, orderParams, appSecret);
    const qs = Object.entries(orderParams)
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .concat(`sign=${sign}`)
      .join("&");
    const ordRes = await fetch(`https://open-api.tiktokglobalshop.com${orderPath}?${qs}`, {
      headers: { "x-tts-access-token": shopAuth.access_token! },
    });
    const ordJson = (await ordRes.json().catch(() => ({}))) as {
      data?: { orders?: Array<Record<string, unknown>> };
    };
    return ordJson.data?.orders?.[0] || null;
  };

  let detail = await fetchLatestTikTokOrder();
  let trackingNumber = String(detail?.tracking_number || raw.tracking_number || "").trim();
  let packages = Array.isArray(detail?.packages)
    ? (detail!.packages as Array<Record<string, unknown>>)
    : Array.isArray(raw.package_list)
      ? (raw.package_list as Array<Record<string, unknown>>)
      : [];
  const packageId = String(packages[0]?.id || "").trim();
  const ttStatus = String(detail?.status || raw.actual_status || "").toUpperCase();

  if (!trackingNumber && packageId && (ttStatus === "AWAITING_SHIPMENT" || !ttStatus)) {
    const shipPath = `/fulfillment/202309/packages/${packageId}/ship`;
    const shipParams: Record<string, string> = {
      app_key: appKey,
      timestamp: Math.floor(Date.now() / 1000).toString(),
      ...(shopAuth.shop_cipher ? { shop_cipher: shopAuth.shop_cipher } : {}),
    };
    const shipBody = { handover_method: "PICKUP" };
    const shipSign = await generateTikTokSignature(shipPath, shipParams, appSecret, shipBody);
    const shipQs = new URLSearchParams({ ...shipParams, sign: shipSign }).toString();
    const shipRes = await fetch(`https://open-api.tiktokglobalshop.com${shipPath}?${shipQs}`, {
      method: "POST",
      headers: {
        "x-tts-access-token": shopAuth.access_token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(shipBody),
    });
    const shipJson = (await shipRes.json().catch(() => ({}))) as {
      code?: number;
      message?: string;
    };
    if (!shipRes.ok || (shipJson.code !== undefined && shipJson.code !== 0)) {
      return c.json(
        { error: shipJson.message || `TikTok ship failed (code ${shipJson.code ?? shipRes.status}).` },
        502
      );
    }
    const refreshed = await fetchLatestTikTokOrder();
    if (refreshed) {
      detail = refreshed;
      trackingNumber = String(refreshed.tracking_number || "").trim();
      if (Array.isArray(refreshed.packages)) {
        packages = refreshed.packages as Array<Record<string, unknown>>;
      }
    }
  }

  if (!trackingNumber) {
    return c.json(
      { error: "TikTok did not return a tracking number yet. Please try again in a moment." },
      409
    );
  }

  const now = Date.now();
  const nextRaw: Record<string, unknown> = {
    ...raw,
    tracking_number: trackingNumber,
    package_list: packages,
    ...(detail?.status ? { actual_status: detail.status } : {}),
    ...(detail?.shipping_provider ? { shipping_provider: detail.shipping_provider } : {}),
  };

  const updated = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    method: "PATCH",
    filters: { id: orderId },
    body: {
      raw_data: JSON.stringify(nextRaw),
      updated_at: now,
    },
    single: true,
  });

  await invalidateTiktokOrdersCache(c.env);

  return c.json({
    ok: true,
    tracking_number: trackingNumber,
    order: updated ? normalizeOrder(updated) : undefined,
  });
});

// POST /api/tiktok/orders/:id/edit-seller-sku
// Updates raw_data.items[idx].seller_sku_set (keeping original raw_data.items[idx].seller_sku untouched)
tiktokRoutes.post("/orders/:id/edit-seller-sku", async (c) => {
  const orderId = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const edits = Array.isArray(body.edits) ? body.edits : [];
  const applySameProduct = body.apply_same_product === true;
  const updatedBy = String(body.updated_by || "Admin").trim() || "Admin";

  const cleanEdits = edits
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .map((x) => ({
      index: Number(x.index),
      seller_sku: String(x.seller_sku || "").trim(),
    }))
    .filter((x) => Number.isInteger(x.index) && x.index >= 0 && x.seller_sku);

  if (cleanEdits.length === 0) {
    return c.json({ error: "At least one valid Seller SKU is required." }, 400);
  }

  const existing = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    filters: { id: orderId },
    single: true,
  });
  if (!existing) {
    return c.json({ error: "TikTok order not found." }, 404);
  }

  const now = Date.now();
  const raw = safeParseJson<Record<string, unknown>>(existing.raw_data, {});
  const logs = safeParseJson<Array<Record<string, unknown>>>(existing.logs, []);
  const rawItems = withSellerSkuSet(Array.isArray(raw.items) ? raw.items : []);

  const matchTargets: Array<{
    shop_id: string;
    product_name: string;
    sku_name: string;
    new_sku: string;
  }> = [];

  for (const edit of cleanEdits) {
    const item = rawItems[edit.index];
    if (!item) continue;
    const prevSetSku = String(item.seller_sku_set || item.seller_sku || "N/A");
    rawItems[edit.index] = {
      ...item,
      seller_sku_set: edit.seller_sku,
    };
    logs.push({
      action: "Seller SKU Edited",
      actionBy: updatedBy,
      remark: `${String(item.product_name || "Item")}: "${prevSetSku}" → "${edit.seller_sku}"`,
      timestamp: now,
    });
    if (applySameProduct) {
      matchTargets.push({
        shop_id: String(raw.shop_id || ""),
        product_name: String(item.product_name || "").trim(),
        sku_name: String(item.sku_name || "").trim(),
        new_sku: edit.seller_sku,
      });
    }
  }

  const updatedOrder = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
    method: "PATCH",
    filters: { id: orderId },
    body: {
      raw_data: JSON.stringify({ ...raw, items: rawItems }),
      logs: JSON.stringify(logs),
      updated_at: now,
    },
    single: true,
  });

  let bulkUpdatedCount = 0;
  if (applySameProduct && matchTargets.length > 0) {
    const recentRows =
      (await supabaseQuery<TiktokOrderRow[]>(c.env, "tiktok_orders", {
        select: "id,raw_data,logs",
        order: "create_time.desc",
        limit: 5000,
      })) || [];

    for (const row of recentRows) {
      if (row.id === orderId) continue;
      const rRaw = safeParseJson<Record<string, unknown>>(row.raw_data, {});
      const rShop = String(rRaw.shop_id || "");
      const rItems = withSellerSkuSet(Array.isArray(rRaw.items) ? rRaw.items : []);
      const rLogs = safeParseJson<Array<Record<string, unknown>>>(row.logs, []);
      let changed = false;

      rItems.forEach((it, idx) => {
        const pName = String(it.product_name || "").trim();
        const vName = String(it.sku_name || "").trim();
        const curSkuSet = String(it.seller_sku_set || it.seller_sku || "").trim();
        const target = matchTargets.find(
          (t) =>
            t.shop_id === rShop &&
            t.product_name === pName &&
            t.sku_name === vName
        );
        if (target && (!curSkuSet || curSkuSet.toUpperCase() === "N/A")) {
          rItems[idx] = {
            ...it,
            seller_sku_set: target.new_sku,
          };
          rLogs.push({
            action: "Seller SKU Edited",
            actionBy: updatedBy,
            remark: `${pName}: "${curSkuSet || "N/A"}" → "${target.new_sku}" (matched product)`,
            timestamp: now,
          });
          changed = true;
        }
      });

      if (changed) {
        await supabaseQuery(c.env, "tiktok_orders", {
          method: "PATCH",
          filters: { id: row.id },
          body: {
            raw_data: JSON.stringify({ ...rRaw, items: rItems }),
            logs: JSON.stringify(rLogs),
            updated_at: now,
          },
        });
        bulkUpdatedCount++;
      }
    }
  }

  await invalidateTiktokOrdersCache(c.env);

  return c.json({
    ok: true,
    bulk_updated_count: bulkUpdatedCount,
    order: updatedOrder ? normalizeOrder(updatedOrder) : null,
  });
});

// ─── TikTok SKU Mappings (TikTok Products) ──────────────────────────────────

interface TiktokSkuMappingRow {
  id: string;
  seller_sku: string;
  tiktok_product_name: string;
  shop_id: string;
  shop_name: string;
  items: Array<{ sku: string; name: string; qty: number }>;
  is_assigned: boolean;
  updated_at?: number | string | null;
  updated_by?: string | null;
}

// GET /api/tiktok/sku-mappings?month=YYYY-MM
tiktokRoutes.get("/sku-mappings", async (c) => {
  const month = (c.req.query("month") || "").trim();
  const hasMonth = /^\d{4}-\d{2}$/.test(month);

  const mappings = await cachedTableMirror<TiktokSkuMappingRow[]>(
    c.env,
    "tiktok_sku_mappings",
    async () =>
      (await supabaseQuery<TiktokSkuMappingRow[]>(c.env, "tiktok_sku_mappings", {
        order: "seller_sku.asc",
        limit: 2000,
      })) || []
  );

  const savedByKey = new Map<string, TiktokSkuMappingRow>();
  for (const m of mappings) {
    savedByKey.set(m.id, {
      ...m,
      items: Array.isArray(m.items) ? m.items : [],
      is_assigned: Boolean(m.is_assigned && Array.isArray(m.items) && m.items.length > 0),
    });
  }

  if (hasMonth) {
    const [yr, mo] = month.split("-").map(Number);
    const startMs = new Date(Date.UTC(yr, mo - 1, 1, -8, 0, 0)).getTime();
    const endMs = new Date(Date.UTC(yr, mo, 1, -8, 0, 0)).getTime() - 1;
    const monthOrders =
      (await supabaseQuery<Array<{ id: string; create_time: number | string; raw_data?: string | null }>>(
        c.env,
        "tiktok_orders",
        {
          select: "id,create_time,raw_data",
          rawParams: [`create_time=gte.${startMs}`, `create_time=lte.${endMs}`],
          order: "create_time.desc",
          limit: 5000,
        }
      )) || [];

    const monthByKey = new Map<string, TiktokSkuMappingRow>();
    for (const row of monthOrders) {
      const raw = safeParseJson<Record<string, unknown>>(row.raw_data, {});
      const shopId = String(raw.shop_id || "").trim();
      const shopName = String(raw.shop_name || "").trim();
      const rawItems = Array.isArray(raw.items) ? (raw.items as Array<Record<string, unknown>>) : [];
      for (const it of rawItems) {
        const sellerSku = String(it.seller_sku_set || it.seller_sku || "").trim();
        if (!sellerSku || sellerSku.toUpperCase() === "N/A") continue;
        const key = `${sellerSku}__${shopId}`;
        if (monthByKey.has(key)) continue;
        const existingSaved = savedByKey.get(key);
        if (existingSaved) {
          monthByKey.set(key, existingSaved);
        } else {
          monthByKey.set(key, {
            id: key,
            seller_sku: sellerSku,
            tiktok_product_name: String(it.product_name || ""),
            shop_id: shopId,
            shop_name: shopName,
            items: [],
            is_assigned: false,
            updated_at: null,
            updated_by: null,
          });
        }
      }
    }

    return c.json({
      mappings: Array.from(monthByKey.values()).sort((a, b) =>
        a.seller_sku.localeCompare(b.seller_sku)
      ),
    });
  }

  const recentOrders = await cachedTableMirror<TiktokOrderRow[]>(
    c.env,
    "tiktok_orders_recent",
    async () =>
      (await supabaseQuery<TiktokOrderRow[]>(c.env, "tiktok_orders", {
        select: "id,create_time,updated_at,is_printed,raw_data,pack_data,logs",
        order: "create_time.desc",
        limit: 500,
      })) || []
  );

  // Surface any Seller SKUs seen in recent TikTok orders that aren't in mappings yet
  for (const row of recentOrders) {
    const ord = normalizeOrder(row);
    for (const it of ord.items as Array<Record<string, unknown>>) {
      const sellerSku = String(it.seller_sku || "").trim();
      if (!sellerSku || sellerSku.toUpperCase() === "N/A") continue;
      const key = `${sellerSku}__${ord.shop_id}`;
      if (!savedByKey.has(key)) {
        savedByKey.set(key, {
          id: key,
          seller_sku: sellerSku,
          tiktok_product_name: String(it.product_name || ""),
          shop_id: ord.shop_id,
          shop_name: ord.shop_name,
          items: [],
          is_assigned: false,
          updated_at: null,
          updated_by: null,
        });
      }
    }
  }

  return c.json({
    mappings: Array.from(savedByKey.values()).sort((a, b) =>
      a.seller_sku.localeCompare(b.seller_sku)
    ),
  });
});

// POST /api/tiktok/sku-mappings (Upsert mapping)
tiktokRoutes.post("/sku-mappings", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const sellerSku = String(body.seller_sku || "").trim();
  const shopId = String(body.shop_id || "").trim();
  const shopName = String(body.shop_name || "").trim();
  const tiktokProductName = String(body.tiktok_product_name || "").trim();
  const updatedBy = String(body.updated_by || "Admin").trim() || "Admin";
  const rawItems = Array.isArray(body.items) ? body.items : [];

  if (!sellerSku || !shopId) {
    return c.json({ error: "seller_sku and shop_id are required." }, 400);
  }

  const cleanItems = rawItems
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .map((x) => ({
      sku: String(x.sku || "").trim(),
      name: String(x.name || x.product_name || "").trim(),
      qty: Math.max(1, Number(x.qty || 1)),
    }))
    .filter((x) => x.sku);

  const id = `${sellerSku}__${shopId}`;
  const now = Date.now();
  const record = {
    id,
    seller_sku: sellerSku,
    tiktok_product_name: tiktokProductName,
    shop_id: shopId,
    shop_name: shopName,
    items: cleanItems,
    is_assigned: cleanItems.length > 0,
    updated_at: now,
    updated_by: updatedBy,
  };

  const existing = await supabaseQuery<TiktokSkuMappingRow>(c.env, "tiktok_sku_mappings", {
    filters: { id },
    single: true,
  });

  const saved = existing
    ? await supabaseQuery<TiktokSkuMappingRow>(c.env, "tiktok_sku_mappings", {
        method: "PATCH",
        filters: { id },
        body: record,
        single: true,
      })
    : await supabaseQuery<TiktokSkuMappingRow>(c.env, "tiktok_sku_mappings", {
        method: "POST",
        body: record,
        single: true,
      });

  await invalidateTableCache(c.env, "tiktok_sku_mappings");
  return c.json({ ok: true, mapping: saved || record });
});

// DELETE /api/tiktok/sku-mappings/:id
tiktokRoutes.delete("/sku-mappings/:id", async (c) => {
  const id = c.req.param("id");
  await supabaseQuery(c.env, "tiktok_sku_mappings", {
    method: "DELETE",
    filters: { id },
  });
  await invalidateTableCache(c.env, "tiktok_sku_mappings");
  return c.json({ ok: true });
});

// ─── Orbit App (OA) Unified TikTok Fulfillment Endpoints ────────────────────

// GET /api/tiktok/summary
// Returns shop counts + compact tracking lookup with expanded Catalog items + CANCELLED alert support
tiktokRoutes.get("/summary", async (c) => {
  const [authRows, orderRows, mappingRows, catalogRows] = await Promise.all([
    cachedTableMirror<TiktokAuthRow[]>(
      c.env,
      "tiktok_auth",
      async () =>
        (await supabaseQuery<TiktokAuthRow[]>(c.env, "tiktok_auth", {
          select: "id,seller_name,seller_id,shop_cipher,sync_start_date,updated_at",
          order: "seller_name.asc",
        })) || []
    ),
    cachedTableMirror<TiktokOrderRow[]>(
      c.env,
      "tiktok_orders_recent",
      async () =>
        (await supabaseQuery<TiktokOrderRow[]>(c.env, "tiktok_orders", {
          select: "id,create_time,updated_at,is_printed,raw_data,pack_data,logs",
          order: "create_time.desc",
          limit: 500,
        })) || []
    ),
    cachedTableMirror<TiktokSkuMappingRow[]>(
      c.env,
      "tiktok_sku_mappings",
      async () =>
        (await supabaseQuery<TiktokSkuMappingRow[]>(c.env, "tiktok_sku_mappings", {
          limit: 2000,
        })) || []
    ),
    cachedTableMirror<Array<{ sku: string; product_name: string; image_url?: string }>>(
      c.env,
      "catalog_products_oa_lookup",
      async () =>
        (await supabaseQuery<Array<{ sku: string; product_name: string; image_url?: string }>>(
          c.env,
          "catalog_products",
          {
            select: "sku,product_name,image_url",
            limit: 2000,
          }
        )) || []
    ),
  ]);

  const mappingByKey = new Map<string, TiktokSkuMappingRow>();
  for (const m of mappingRows) {
    mappingByKey.set(`${String(m.seller_sku || "").trim().toUpperCase()}__${m.shop_id}`, m);
  }
  const catalogBySku = new Map<string, { sku: string; product_name: string; image_url?: string }>();
  for (const p of catalogRows) {
    catalogBySku.set(String(p.sku || "").trim().toUpperCase(), p);
  }

  const cutoffMs = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const shopMap = new Map<
    string,
    { id: string; name: string; pending: number; packed: number; cancelled: number }
  >();
  for (const s of authRows) {
    shopMap.set(s.id, {
      id: s.id,
      name: s.seller_name || s.id,
      pending: 0,
      packed: 0,
      cancelled: 0,
    });
  }

  const orders: Array<Record<string, unknown>> = [];
  for (const row of orderRows) {
    const ord = normalizeOrder(row);
    if (ord.create_time < cutoffMs && ord.tab !== "pending" && ord.tab !== "awaiting_collection") {
      continue;
    }

    if (ord.shop_id) {
      if (!shopMap.has(ord.shop_id)) {
        shopMap.set(ord.shop_id, {
          id: ord.shop_id,
          name: ord.shop_name || ord.shop_id,
          pending: 0,
          packed: 0,
          cancelled: 0,
        });
      }
      const stat = shopMap.get(ord.shop_id)!;
      if (ord.tab === "pending") stat.pending++;
      else if (ord.tab === "awaiting_collection") stat.packed++;
      else if (ord.tab === "cancel") stat.cancelled++;
    }

    if (
      ord.tab === "pending" ||
      ord.tab === "awaiting_collection" ||
      ord.tab === "cancel"
    ) {
      // Expand Seller SKUs via tiktok_sku_mappings -> catalog_products
      const expandedMap = new Map<
        string,
        { sku: string; name: string; qty: number; image_url: string; unmapped?: boolean }
      >();

      for (const it of ord.items as Array<Record<string, unknown>>) {
        const sellerSku = String(it.seller_sku || "").trim();
        const orderQty = Math.max(1, Number(it.quantity || 1));
        const mapping = mappingByKey.get(`${sellerSku.toUpperCase()}__${ord.shop_id}`);

        if (mapping && mapping.is_assigned && Array.isArray(mapping.items) && mapping.items.length > 0) {
          for (const mi of mapping.items) {
            if (mi.sku === "FREE_ITEM") continue;
            const cat = catalogBySku.get(String(mi.sku || "").trim().toUpperCase());
            const totalQty = orderQty * Math.max(1, Number(mi.qty || 1));
            const key = mi.sku.toUpperCase();
            const existing = expandedMap.get(key);
            if (existing) {
              existing.qty += totalQty;
            } else {
              expandedMap.set(key, {
                sku: mi.sku,
                name: cat?.product_name || mi.name || mi.sku,
                qty: totalQty,
                image_url: cat?.image_url || "",
              });
            }
          }
        } else {
          // Fallback if unmapped or N/A: show clearly so warehouse knows it's unmapped
          const fallbackKey = `UNMAPPED:${sellerSku || String(it.product_name || "ITEM")}`;
          const existing = expandedMap.get(fallbackKey);
          if (existing) {
            existing.qty += orderQty;
          } else {
            expandedMap.set(fallbackKey, {
              sku: sellerSku || "N/A",
              name: String(it.product_name || "Unmapped Item"),
              qty: orderQty,
              image_url: String(it.sku_image || ""),
              unmapped: true,
            });
          }
        }
      }

      orders.push({
        id: ord.id,
        tracking_number: ord.tracking_number,
        shop_id: ord.shop_id,
        shop_name: ord.shop_name,
        shipping_provider: ord.shipping_provider,
        actual_status: ord.actual_status,
        tab: ord.tab,
        packed_by: ord.packed_by,
        packed_at: ord.packed_at,
        before_pack_at: ord.before_pack_at,
        before_pack_photo: ord.before_pack_photo,
        proof_photo: ord.proof_photo,
        create_time: ord.create_time,
        catalog_items: Array.from(expandedMap.values()),
      });
    }
  }

  return c.json({
    shops: Array.from(shopMap.values()),
    orders,
  });
});

// POST /api/tiktok/pack
// stage: "before_pack" (picking item photo + scan) or "after_pack" (sealed parcel photo + scan)
tiktokRoutes.post("/pack", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const code = String(body.tracking_or_order_id || "").trim();
  const stage = body.stage === "before_pack" ? "before_pack" : "after_pack";
  const operator = String(body.operator || "Staff").trim() || "Staff";
  const photoBase64 = typeof body.photo_base64 === "string" ? body.photo_base64.trim() : "";
  const forceWithoutBeforePack = Boolean(body.force_without_before_pack);

  if (!code) {
    return c.json({ error: "Tracking number or Order ID is required." }, 400);
  }

  const recentRows = await cachedTableMirror<TiktokOrderRow[]>(
    c.env,
    "tiktok_orders_recent",
    async () =>
      (await supabaseQuery<TiktokOrderRow[]>(c.env, "tiktok_orders", {
        select: "id,create_time,updated_at,is_printed,raw_data,pack_data,logs",
        order: "create_time.desc",
        limit: 500,
      })) || []
  );

  const upperCode = code.toUpperCase();
  let matchedRow = recentRows.find((r) => {
    if (r.id.toUpperCase() === upperCode) return true;
    const raw = safeParseJson<Record<string, unknown>>(r.raw_data, {});
    return String(raw.tracking_number || "").trim().toUpperCase() === upperCode;
  });

  if (!matchedRow) {
    matchedRow =
      (await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
        filters: { id: code },
        single: true,
      })) || undefined;
  }

  if (!matchedRow) {
    return c.json({ error: "Order / Tracking number not found in Orbit." }, 404);
  }

  const ord = normalizeOrder(matchedRow);
  if (ord.tab === "cancel") {
    return c.json(
      {
        error: "ORDER_CANCELLED",
        message: "ORDER CANCELLED — DO NOT PACK!",
        order: ord,
      },
      409
    );
  }
  if (ord.tab === "awaiting_collection") {
    return c.json(
      {
        error: "ALREADY_PACKED",
        message: `Order already packed by ${ord.packed_by || "Staff"}. Go to Packed List → RePack if needed.`,
        packed_by: ord.packed_by || "Staff",
        packed_at: ord.packed_at || null,
        order: ord,
      },
      409
    );
  }
  if (ord.tab === "in_transit" || ord.tab === "complete") {
    return c.json(
      {
        error: "ALREADY_IN_TRANSIT",
        message: "Order already in transit / collected — cannot pack!",
        status: ord.tab,
        order: ord,
      },
      409
    );
  }

  const prevPack = safeParseJson<Record<string, unknown>>(matchedRow.pack_data, {});
  const hasBeforePack = Boolean(
    prevPack.before_pack_at || prevPack.before_pack_photo || ord.before_pack_photo
  );
  if (stage === "after_pack" && !hasBeforePack && !forceWithoutBeforePack) {
    return c.json(
      {
        error: "BEFORE_PACK_REQUIRED",
        message: "Before Pack not recorded yet — please do Before Pack first!",
        order: ord,
      },
      409
    );
  }

  const now = Date.now();
  let photoUrl = "";
  if (photoBase64) {
    const match = photoBase64.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (match && c.env.R2_BUCKET) {
      const mime = match[1];
      const ext = mime.includes("png") ? "png" : "jpg";
      const bin = atob(match[2]);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const safeId = ord.id.replace(/[^a-zA-Z0-9._-]/g, "_");
      const filename = `${safeId}-${stage}-${now}.${ext}`;
      await c.env.R2_BUCKET.put(`tiktok/proof/${filename}`, bytes, {
        httpMetadata: { contentType: mime },
      });
      photoUrl = `https://orbit.hsgglobalpteltd.workers.dev/api/orders/retail-tiktok/proof/${filename}`;
    }
  }

  const nextPack =
    stage === "before_pack"
      ? {
          ...prevPack,
          before_pack_by: operator,
          before_pack_at: now,
          ...(photoUrl ? { before_pack_photo: photoUrl } : {}),
        }
      : {
          ...prevPack,
          status: "Packed",
          packed_by: operator,
          packed_at: now,
          ...(photoUrl ? { proof_photo: photoUrl } : {}),
          ...(!hasBeforePack && forceWithoutBeforePack
            ? { packed_without_before_pack: true }
            : {}),
        };

  const logs = safeParseJson<Array<Record<string, unknown>>>(matchedRow.logs, []);
  logs.push({
    action:
      stage === "before_pack"
        ? "Picking Items Verified"
        : !hasBeforePack && forceWithoutBeforePack
          ? "Parcel Packed (Without Before Pack)"
          : "Parcel Packed",
    actionBy: operator,
    remark:
      stage === "after_pack" && !hasBeforePack && forceWithoutBeforePack
        ? `User acknowledged missing Before Pack and continued (${ord.tracking_number || ord.id})`
        : `Scanned via Orbit App (${ord.tracking_number || ord.id})`,
    timestamp: now,
    ...(photoUrl ? { photoUrl } : {}),
  });

  const patchOrbitBody: Record<string, unknown> = {
    pack_data: JSON.stringify(nextPack),
    logs: JSON.stringify(logs),
    updated_at: now,
  };
  if (stage !== "before_pack") {
    const prevRaw = safeParseJson<Record<string, unknown>>(matchedRow.raw_data, {});
    patchOrbitBody.raw_data = JSON.stringify({
      ...prevRaw,
      system_status: "Packed",
    });
  }

  const [updated, ibSynced] = await Promise.all([
    supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
      method: "PATCH",
      filters: { id: ord.id },
      body: patchOrbitBody,
      single: true,
    }),
    pushPackToIb(c.env, ord.id, nextPack, logs, now),
  ]);

  await invalidateTiktokOrdersCache(c.env);

  return c.json({
    ok: true,
    stage,
    ib_synced: ibSynced,
    photo_url: photoUrl,
    order: updated ? normalizeOrder(updated) : ord,
  });
});

// POST /api/tiktok/repack
// Resets a packed (awaiting_collection) order back to Pending Pack with an audit reason
tiktokRoutes.post("/repack", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const code = String(body.tracking_or_order_id || "").trim();
  const operator = String(body.operator || "Staff").trim() || "Staff";
  const reason = String(body.reason || "").trim();

  if (!code) {
    return c.json({ error: "Tracking number or Order ID is required." }, 400);
  }
  if (!reason) {
    return c.json({ error: "RePack reason is required." }, 400);
  }

  const recentRows = await cachedTableMirror<TiktokOrderRow[]>(
    c.env,
    "tiktok_orders_recent",
    async () =>
      (await supabaseQuery<TiktokOrderRow[]>(c.env, "tiktok_orders", {
        select: "id,create_time,updated_at,is_printed,raw_data,pack_data,logs",
        order: "create_time.desc",
        limit: 500,
      })) || []
  );

  const upperCode = code.toUpperCase();
  let matchedRow = recentRows.find((r) => {
    if (r.id.toUpperCase() === upperCode) return true;
    const raw = safeParseJson<Record<string, unknown>>(r.raw_data, {});
    return String(raw.tracking_number || "").trim().toUpperCase() === upperCode;
  });

  if (!matchedRow) {
    matchedRow =
      (await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
        filters: { id: code },
        single: true,
      })) || undefined;
  }

  if (!matchedRow) {
    return c.json({ error: "Order / Tracking number not found in Orbit." }, 404);
  }

  const ord = normalizeOrder(matchedRow);
  if (ord.tab === "cancel") {
    return c.json(
      { error: "ORDER_CANCELLED", message: "Order is cancelled — cannot repack." },
      409
    );
  }
  if (ord.tab === "in_transit" || ord.tab === "complete") {
    return c.json(
      {
        error: "ALREADY_IN_TRANSIT",
        message: "Order already in transit / collected — cannot repack.",
      },
      409
    );
  }

  const now = Date.now();
  const prevRaw = safeParseJson<Record<string, unknown>>(matchedRow.raw_data, {});
  const nextRaw: Record<string, unknown> = {
    ...prevRaw,
    system_status: "Pending",
  };
  const prevPack = safeParseJson<Record<string, unknown>>(matchedRow.pack_data, {});
  const nextPack: Record<string, unknown> = {
    status: "Unpacked",
    packed_by: "",
    packed_at: 0,
    proof_photo: "",
    before_pack_photo: "",
    repack_count: Number(prevPack.repack_count || 0) + 1,
    last_repack_by: operator,
    last_repack_at: now,
    last_repack_reason: reason,
  };

  const logs = safeParseJson<Array<Record<string, unknown>>>(matchedRow.logs, []);
  logs.push({
    action: "RePack Reset",
    actionBy: operator,
    remark: reason,
    timestamp: now,
  });

  const [updated, ibSynced] = await Promise.all([
    supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
      method: "PATCH",
      filters: { id: ord.id },
      body: {
        raw_data: JSON.stringify(nextRaw),
        pack_data: JSON.stringify(nextPack),
        logs: JSON.stringify(logs),
        updated_at: now,
      },
      single: true,
    }),
    pushPackToIb(c.env, ord.id, nextPack, logs, now),
  ]);

  await invalidateTiktokOrdersCache(c.env);

  return c.json({
    ok: true,
    ib_synced: ibSynced,
    order: updated ? normalizeOrder(updated) : ord,
  });
});

// POST /api/tiktok/redo-before-pack
// Clears Before Pack photo/state on an unpacked order (no reason required)
tiktokRoutes.post("/redo-before-pack", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const code = String(body.tracking_or_order_id || "").trim();
  const operator = String(body.operator || "Staff").trim() || "Staff";

  if (!code) {
    return c.json({ error: "Tracking number or Order ID is required." }, 400);
  }

  const recentRows = await cachedTableMirror<TiktokOrderRow[]>(
    c.env,
    "tiktok_orders_recent",
    async () =>
      (await supabaseQuery<TiktokOrderRow[]>(c.env, "tiktok_orders", {
        select: "id,create_time,updated_at,is_printed,raw_data,pack_data,logs",
        order: "create_time.desc",
        limit: 500,
      })) || []
  );

  const upperCode = code.toUpperCase();
  let matchedRow = recentRows.find((r) => {
    if (r.id.toUpperCase() === upperCode) return true;
    const raw = safeParseJson<Record<string, unknown>>(r.raw_data, {});
    return String(raw.tracking_number || "").trim().toUpperCase() === upperCode;
  });

  if (!matchedRow) {
    matchedRow =
      (await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
        filters: { id: code },
        single: true,
      })) || undefined;
  }

  if (!matchedRow) {
    return c.json({ error: "Order / Tracking number not found in Orbit." }, 404);
  }

  const ord = normalizeOrder(matchedRow);
  if (ord.tab === "cancel") {
    return c.json(
      { error: "ORDER_CANCELLED", message: "Order is cancelled." },
      409
    );
  }
  if (ord.tab === "in_transit" || ord.tab === "complete") {
    return c.json(
      { error: "ALREADY_IN_TRANSIT", message: "Order already in transit / collected." },
      409
    );
  }
  if (ord.tab === "awaiting_collection") {
    return c.json(
      { error: "ALREADY_PACKED", message: "Order already packed — use RePack instead." },
      409
    );
  }

  const now = Date.now();
  const prevPack = safeParseJson<Record<string, unknown>>(matchedRow.pack_data, {});
  const nextPack: Record<string, unknown> = {
    ...prevPack,
    before_pack_by: "",
    before_pack_at: 0,
    before_pack_photo: "",
    last_before_pack_redo_by: operator,
    last_before_pack_redo_at: now,
  };

  const logs = safeParseJson<Array<Record<string, unknown>>>(matchedRow.logs, []);
  logs.push({
    action: "Before Pack Redo",
    actionBy: operator,
    timestamp: now,
  });

  const patchOrbitBody: Record<string, unknown> = {
    pack_data: JSON.stringify(nextPack),
    logs: JSON.stringify(logs),
    updated_at: now,
  };
  if (stage !== "before_pack") {
    const prevRaw = safeParseJson<Record<string, unknown>>(matchedRow.raw_data, {});
    patchOrbitBody.raw_data = JSON.stringify({
      ...prevRaw,
      system_status: "Packed",
    });
  }

  const [updated, ibSynced] = await Promise.all([
    supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
      method: "PATCH",
      filters: { id: ord.id },
      body: patchOrbitBody,
      single: true,
    }),
    pushPackToIb(c.env, ord.id, nextPack, logs, now),
  ]);

  await invalidateTiktokOrdersCache(c.env);

  return c.json({
    ok: true,
    ib_synced: ibSynced,
    order: updated ? normalizeOrder(updated) : ord,
  });
});

// POST /api/tiktok/reconcile-ib-pending
tiktokRoutes.post("/reconcile-ib-pending", async (c) => {
  const result = await reconcileIbPendingFromOrbit(c.env);
  return c.json({ ok: true, ...result });
});

// GET /api/tiktok/proof/:filename
tiktokRoutes.get("/proof/:filename", async (c) => {
  if (!c.env.R2_BUCKET) return c.notFound();
  const filename = c.req.param("filename").replace(/[^a-zA-Z0-9._-]/g, "");
  const obj = await c.env.R2_BUCKET.get(`tiktok/proof/${filename}`);
  if (!obj) return c.notFound();
  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("Cache-Control", "public, max-age=31536000");
  headers.set("Access-Control-Allow-Origin", "*");
  return new Response(obj.body, { headers });
});

// GET /api/tiktok/settings
tiktokRoutes.get("/settings", async (c) => {
  const [settingsRows, shops, terminals] = await Promise.all([
    supabaseQuery<TiktokSettingsRow[]>(c.env, "tiktok_settings", {
      filters: { id: "global" },
      limit: 1,
    }),
    supabaseQuery<TiktokAuthRow[]>(c.env, "tiktok_auth", {
      select: "id,seller_name,seller_id,shop_cipher,sync_start_date,updated_at,buyer_id,buyer_name",
      order: "seller_name.asc",
    }),
    supabaseQuery<TiktokTerminalRow[]>(c.env, "tiktok_terminals", {
      select: "ip,name,allowed_pages,created_at",
      order: "created_at.asc",
    }),
  ]);

  return c.json({
    settings: settingsRows?.[0] || {
      id: "global",
      sync_interval: "5M",
      sync_working_days: "Mon,Tue,Wed,Thu,Fri,Sat,Sun",
      sync_time_from: "06:00",
      sync_time_to: "21:00",
      awb_print_scale: 65,
      webhook_auto_awb: true,
    },
    shops: (shops || []).map((s) => ({
      id: s.id,
      name: s.seller_name || s.id,
      seller_id: s.seller_id || s.id,
      sync_start_date: s.sync_start_date ? Number(s.sync_start_date) : null,
      updated_at: s.updated_at ? Number(s.updated_at) : null,
      buyer_id: s.buyer_id || "",
      buyer_name: s.buyer_name || "",
    })),
    terminals: terminals || [],
  });
});

// PATCH /api/tiktok/settings
tiktokRoutes.patch("/settings", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const now = Date.now();
  const patch: Record<string, unknown> = { updated_at: now };

  if (body.sync_interval !== undefined) patch.sync_interval = String(body.sync_interval);
  if (body.sync_working_days !== undefined) patch.sync_working_days = String(body.sync_working_days);
  if (body.sync_time_from !== undefined) patch.sync_time_from = String(body.sync_time_from);
  if (body.sync_time_to !== undefined) patch.sync_time_to = String(body.sync_time_to);
  if (body.awb_print_scale !== undefined) {
    patch.awb_print_scale = Math.min(100, Math.max(30, Number(body.awb_print_scale) || 65));
  }
  if (body.webhook_auto_awb !== undefined) {
    patch.webhook_auto_awb = Boolean(body.webhook_auto_awb);
  }

  const updated = await supabaseQuery<TiktokSettingsRow>(c.env, "tiktok_settings", {
    method: "PATCH",
    filters: { id: "global" },
    body: patch,
    single: true,
  });

  return c.json({ ok: true, settings: updated });
});

// GET /api/tiktok/terminals/verify-ip
tiktokRoutes.get("/terminals/verify-ip", async (c) => {
  const clientLocalIp = String(c.req.query("client_local_ip") || "").trim();
  const clientIp =
    clientLocalIp ||
    c.req.header("CF-Connecting-IP") ||
    c.req.header("x-real-ip") ||
    "127.0.0.1";

  const rows = await supabaseQuery<TiktokTerminalRow[]>(c.env, "tiktok_terminals", {
    select: "ip,name,pin,allowed_pages",
    filters: { ip: clientIp },
    limit: 1,
  });

  if (rows && rows.length > 0) {
    const terminal = rows[0];
    let allowedPages: string[] = [];
    try {
      const parsed = JSON.parse(terminal.allowed_pages || "[]");
      if (Array.isArray(parsed)) {
        allowedPages = Array.from(
          new Set(
            parsed.map((p) => (String(p) === "Scan Handover" ? "Handover Parcel" : String(p)))
          )
        );
      }
    } catch {
      allowedPages = [];
    }

    return c.json({
      ip: clientIp,
      registered: true,
      name: terminal.name,
      pin: terminal.pin || "",
      allowedPages,
    });
  }

  return c.json({
    ip: clientIp,
    registered: false,
  });
});

// GET /api/tiktok/terminals
tiktokRoutes.get("/terminals", async (c) => {
  const rows = await supabaseQuery<TiktokTerminalRow[]>(c.env, "tiktok_terminals", {
    select: "ip,name,pin,allowed_pages,created_at",
    order: "created_at.asc",
  });
  return c.json({ terminals: rows || [] });
});

// POST /api/tiktok/terminals
tiktokRoutes.post("/terminals", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const ip = String(body.ip || "").trim();
  const name = String(body.name || "").trim();
  const pin = String(body.pin || "").trim();
  const allowedPages = Array.isArray(body.allowed_pages)
    ? JSON.stringify(Array.from(new Set(body.allowed_pages.map((p) => String(p)))))
    : typeof body.allowed_pages === "string"
      ? body.allowed_pages
      : JSON.stringify(["Orders"]);

  if (!ip || !name || !pin) {
    return c.json({ error: "IP Address, Terminal Name, and PIN are required." }, 400);
  }
  if (!/^\d{4}$/.test(pin)) {
    return c.json({ error: "PIN must be a 4-digit number." }, 400);
  }

  const created = await supabaseQuery<TiktokTerminalRow>(c.env, "tiktok_terminals", {
    method: "POST",
    body: {
      ip,
      name,
      pin,
      allowed_pages: allowedPages,
      created_at: Date.now(),
    },
    single: true,
  });

  return c.json({ ok: true, terminal: created });
});

// PATCH /api/tiktok/terminals/:ip
tiktokRoutes.patch("/terminals/:ip", async (c) => {
  const ip = decodeURIComponent(c.req.param("ip") || "").trim();
  if (!ip) return c.json({ error: "Missing terminal IP." }, 400);

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = String(body.name || "").trim();
    if (!name) return c.json({ error: "Terminal Name is required." }, 400);
    patch.name = name;
  }
  if (body.pin !== undefined) {
    const pin = String(body.pin || "").trim();
    if (!/^\d{4}$/.test(pin)) return c.json({ error: "PIN must be a 4-digit number." }, 400);
    patch.pin = pin;
  }
  if (body.allowed_pages !== undefined) {
    patch.allowed_pages = Array.isArray(body.allowed_pages)
      ? JSON.stringify(Array.from(new Set(body.allowed_pages.map((p) => String(p)))))
      : String(body.allowed_pages);
  }

  const updated = await supabaseQuery<TiktokTerminalRow>(c.env, "tiktok_terminals", {
    method: "PATCH",
    filters: { ip },
    body: patch,
    single: true,
  });

  return c.json({ ok: true, terminal: updated });
});

// DELETE /api/tiktok/terminals/:ip
tiktokRoutes.delete("/terminals/:ip", async (c) => {
  const ip = decodeURIComponent(c.req.param("ip") || "").trim();
  if (!ip) return c.json({ error: "Missing terminal IP." }, 400);

  await supabaseQuery(c.env, "tiktok_terminals", {
    method: "DELETE",
    filters: { ip },
  });

  return c.json({ ok: true });
});

tiktokRoutes.patch("/shops/:id/buyer", async (c) => {
  const shopId = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as {
    buyer_id?: string;
    buyer_name?: string;
  };
  const buyerId = String(body.buyer_id || "").trim();
  const buyerName = String(body.buyer_name || "").trim();

  await supabaseQuery(c.env, "tiktok_auth", {
    method: "PATCH",
    filters: { id: shopId },
    body: {
      buyer_id: buyerId,
      buyer_name: buyerName,
      updated_at: Date.now(),
    },
  });
  await invalidateTableCache(c.env, "tiktok_auth");
  return c.json({ ok: true, id: shopId, buyer_id: buyerId, buyer_name: buyerName });
});

// GET /api/tiktok/auth/callback — OAuth callback for Orbit TikTok Partner App
tiktokRoutes.get("/auth/callback", async (c) => {
  const code = String(c.req.query("code") || c.req.query("auth_code") || "").trim();
  if (!code) {
    return c.text("Missing authorization code", 400);
  }

  try {
    const { appKey, appSecret } = await getOrbitTiktokAppCreds(c.env);
    if (!appKey || !appSecret) {
      return c.text("Error: TikTok API keys are not configured in Orbit setting_api.", 500);
    }

    const tokenUrl = `https://auth.tiktok-shops.com/api/v2/token/get?app_key=${encodeURIComponent(appKey)}&app_secret=${encodeURIComponent(appSecret)}&auth_code=${encodeURIComponent(code)}&grant_type=authorized_code`;
    const tokenRes = await fetch(tokenUrl);
    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      return c.text(`Token request failed (${tokenRes.status}): ${errText}`, 500);
    }

    const tokenData = (await tokenRes.json()) as {
      data?: Record<string, unknown>;
      access_token?: string;
      refresh_token?: string;
      access_token_expire_in?: number;
      refresh_token_expire_in?: number;
      seller_id?: string;
    };
    const dataNode = (tokenData.data || tokenData) as Record<string, unknown>;
    const accessToken = String(dataNode.access_token || "");
    const refreshToken = String(dataNode.refresh_token || "");
    if (!accessToken || !refreshToken) {
      return c.text(`Invalid token response: ${JSON.stringify(tokenData)}`, 500);
    }

    const now = Date.now();
    const accessExpRaw = Number(dataNode.access_token_expire_in || dataNode.access_token_expires_in || 0);
    const refreshExpRaw = Number(dataNode.refresh_token_expire_in || dataNode.refresh_token_expires_in || 0);
    const accessExpiresAt =
      accessExpRaw > 1e11 ? accessExpRaw : accessExpRaw > 1e8 ? accessExpRaw * 1000 : now + accessExpRaw * 1000;
    const refreshExpiresAt =
      refreshExpRaw > 1e11
        ? refreshExpRaw
        : refreshExpRaw > 1e8
          ? refreshExpRaw * 1000
          : now + refreshExpRaw * 1000;
    const sellerId = String(dataNode.seller_id || "");

    const shops = await resolveShopList(appKey, appSecret, accessToken);
    if (shops.length === 0) {
      return c.text("No authorized shops returned from TikTok.", 400);
    }

    for (const shop of shops) {
      const existing =
        (await supabaseQuery<TiktokAuthRow>(c.env, "tiktok_auth", {
          select: "id,sync_start_date",
          filters: { id: shop.shop_id },
          single: true,
        })) || null;

      const payload = {
        id: shop.shop_id,
        access_token: accessToken,
        refresh_token: refreshToken,
        access_token_expires_at: accessExpiresAt,
        refresh_token_expires_at: refreshExpiresAt,
        seller_name: shop.name,
        seller_id: sellerId || shop.shop_id,
        shop_cipher: shop.cipher,
        app_key: appKey,
        updated_at: now,
        sync_start_date: existing?.sync_start_date ? Number(existing.sync_start_date) : now,
      };

      if (existing) {
        await supabaseQuery(c.env, "tiktok_auth", {
          method: "PATCH",
          filters: { id: shop.shop_id },
          body: payload,
        });
      } else {
        await supabaseQuery(c.env, "tiktok_auth", {
          method: "POST",
          body: payload,
        });
      }
    }

    await invalidateTableCache(c.env, "tiktok_auth");

    return c.html(
      `<!doctype html><html><body style="font-family:sans-serif;padding:40px;text-align:center;">
        <h2>Orbit TikTok Shop Authorized</h2>
        <p>Authorized shops: ${shops.map((s) => s.name).join(", ")}</p>
        <p>You can close this window.</p>
      </body></html>`
    );
  } catch (err) {
    return c.text(err instanceof Error ? err.message : "OAuth callback failed", 500);
  }
});

// POST /api/tiktok/webhook — Real-time TikTok Shop Webhook for Orbit App
tiktokRoutes.post("/webhook", async (c) => {
  try {
    const rawBody = await c.req.text();
    const authHeader = c.req.header("Authorization") || null;
    const { appKey, appSecret } = await getOrbitTiktokAppCreds(c.env);

    if (appKey && appSecret && authHeader) {
      const ok = await verifyTikTokWebhookSignature(rawBody, authHeader, appKey, appSecret);
      if (!ok) {
        return c.json({ success: false, error: "Invalid signature" }, 401);
      }
    }

    const payload = safeParseJson<Record<string, unknown>>(rawBody, {});
    const isStatusEvent = payload.event === "ORDER_STATUS_CHANGE" || payload.type === 1;
    const dataNode = (payload.data as Record<string, unknown> | undefined) || {};
    const orderId = String(dataNode.order_id || "").trim();
    const shopId = String(payload.shop_id || "").trim();

    if (isStatusEvent && orderId && shopId && appKey && appSecret) {
      c.executionCtx.waitUntil(
        (async () => {
          try {
            const [settingsRows, shopAuth] = await Promise.all([
              supabaseQuery<TiktokSettingsRow[]>(c.env, "tiktok_settings", {
                filters: { id: "global" },
                limit: 1,
              }),
              supabaseQuery<TiktokAuthTokenRow>(c.env, "tiktok_auth", {
                filters: { id: shopId },
                single: true,
              }),
            ]);

            if (!shopAuth || shopAuth.app_key !== appKey) return;

            const token = await ensureValidAccessToken(c.env, shopAuth, appKey, appSecret);
            if (!token) return;

            const ts = Math.floor(Date.now() / 1000).toString();
            const pathStr = "/order/202309/orders";
            const qParams: Record<string, string> = {
              app_key: appKey,
              timestamp: ts,
              ids: orderId,
              ...(shopAuth.shop_cipher ? { shop_cipher: shopAuth.shop_cipher } : {}),
            };
            const sign = await generateTikTokSignature(pathStr, qParams, appSecret);
            const qs = new URLSearchParams({ ...qParams, sign }).toString();
            const orderRes = await fetch(`https://open-api.tiktokglobalshop.com${pathStr}?${qs}`, {
              headers: { "x-tts-access-token": token },
            });
            const orderJson = (await orderRes.json().catch(() => ({}))) as {
              code?: number;
              data?: { orders?: Array<Record<string, unknown>> };
            };
            const detail = orderJson.data?.orders?.[0];
            if (!detail) return;

            const now = Date.now();
            const existingOrder = await supabaseQuery<TiktokOrderRow>(c.env, "tiktok_orders", {
              filters: { id: orderId },
              single: true,
            });
            const prevRaw = existingOrder
              ? safeParseJson<Record<string, unknown>>(existingOrder.raw_data, {})
              : {};

            const nextRaw: Record<string, unknown> = {
              ...prevRaw,
              id: orderId,
              shop_id: shopId,
              shop_name: shopAuth.seller_name || prevRaw.shop_name || "",
              actual_status: String(detail.status || prevRaw.actual_status || ""),
              create_time: normalizeCreateTimeMs(detail.create_time || prevRaw.create_time || now),
              tracking_number: String(detail.tracking_number || prevRaw.tracking_number || "N/A"),
              shipping_provider: String(detail.shipping_provider || prevRaw.shipping_provider || "N/A"),
              total_amount: String(
                (detail.payment as Record<string, unknown> | undefined)?.total_amount ||
                  prevRaw.total_amount ||
                  "0"
              ),
              currency: String(
                (detail.payment as Record<string, unknown> | undefined)?.currency ||
                  prevRaw.currency ||
                  "SGD"
              ),
              items: withSellerSkuSet(
                Array.isArray(detail.line_items) ? detail.line_items : prevRaw.items || [],
                prevRaw.items
              ),
            };

            const isAutoAwb = Boolean(settingsRows?.[0]?.webhook_auto_awb);
            if (isAutoAwb && String(detail.status || "").toUpperCase() === "AWAITING_SHIPMENT") {
              const pkgs = Array.isArray(detail.packages)
                ? (detail.packages as Array<Record<string, unknown>>)
                : [];
              const packageId = String(pkgs[0]?.id || "");
              if (packageId) {
                const shipTs = Math.floor(Date.now() / 1000).toString();
                const shipPath = `/fulfillment/202309/packages/${packageId}/ship`;
                const shipParams: Record<string, string> = {
                  app_key: appKey,
                  timestamp: shipTs,
                  ...(shopAuth.shop_cipher ? { shop_cipher: shopAuth.shop_cipher } : {}),
                };
                const shipBody = { handover_method: "PICKUP" };
                const shipSign = await generateTikTokSignature(shipPath, shipParams, appSecret, shipBody);
                const shipQs = new URLSearchParams({ ...shipParams, sign: shipSign }).toString();
                await fetch(`https://open-api.tiktokglobalshop.com${shipPath}?${shipQs}`, {
                  method: "POST",
                  headers: {
                    "x-tts-access-token": token,
                    "Content-Type": "application/json",
                  },
                  body: JSON.stringify(shipBody),
                }).catch(() => {});
              }
            }

            if (existingOrder) {
              await supabaseQuery(c.env, "tiktok_orders", {
                method: "PATCH",
                filters: { id: orderId },
                body: {
                  raw_data: JSON.stringify(nextRaw),
                  updated_at: now,
                },
              });
            } else {
              await supabaseQuery(c.env, "tiktok_orders", {
                method: "POST",
                body: {
                  id: orderId,
                  create_time: nextRaw.create_time,
                  updated_at: now,
                  is_printed: false,
                  raw_data: JSON.stringify(nextRaw),
                  pack_data: JSON.stringify({ status: "Unpacked" }),
                  logs: JSON.stringify([
                    {
                      action: "Order Webhook",
                      actionBy: "Orbit Webhook",
                      remark: `Status: ${nextRaw.actual_status}`,
                      timestamp: now,
                    },
                  ]),
                },
              });
            }
            await invalidateTiktokOrdersCache(c.env);
          } catch (bgErr) {
            console.error("Orbit TikTok webhook background error:", bgErr);
          }
        })()
      );
    }

    return c.json({ success: true, message: "Webhook accepted" });
  } catch (err) {
    return c.json(
      { success: false, error: err instanceof Error ? err.message : "Webhook failed" },
      500
    );
  }
});

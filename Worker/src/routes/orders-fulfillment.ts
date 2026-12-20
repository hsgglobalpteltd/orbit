import { Hono } from "hono";
import { cachedTableMirror, invalidateTableCache, supabaseQuery } from "../lib/supabase";
import { resolveSessionAccount } from "./auth";
import type { AppEnv } from "./users";
import {
  hydrateFulfillmentRows,
  syncFulfillmentToSource,
  type HydratedFulfillmentRecord,
  type SlimFulfillmentRow,
} from "../lib/fulfillment-gate";
import { postFulfillmentStockLedger, type UnifiedOrderChannel } from "../lib/stock-gate";

export const ordersFulfillmentRoutes = new Hono<AppEnv>();

const DONE_STATUSES = new Set(["Delivered", "Collected", "Cancelled"]);

// GET /api/orders/fulfillment (Slim MF table + live recall from orders_delivery / orders_return)
ordersFulfillmentRoutes.get("/", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const typeFilter = String(c.req.query("type") || "All").trim(); // Deliver | Return | All
  const tab = String(c.req.query("tab") || "Pending").trim(); // Pending | Delivered | Collected | All
  const channel = String(c.req.query("channel") || "").trim();
  const search = String(c.req.query("search") || "").trim().toLowerCase();
  const page = Math.max(1, Number(c.req.query("page") || 1) || 1);
  const limit = Math.min(300, Math.max(1, Number(c.req.query("limit") || 15) || 15));

  const allHydrated = await cachedTableMirror<HydratedFulfillmentRecord[]>(
    c.env,
    "orders_fulfillment_hydrated",
    async () => {
      const slimRows =
        (await supabaseQuery<SlimFulfillmentRow[]>(c.env, "orders_fulfillment", {
          filters: { is_archived: "eq.false" },
          order: "created_at.desc",
          limit: 300,
        })) || [];
      const list = await hydrateFulfillmentRows(c.env, slimRows);
      list.sort((a, b) => (a.delivery_date || 0) - (b.delivery_date || 0));
      return list;
    }
  );

  const filtered = allHydrated.filter((r) => {
    if ((typeFilter === "Deliver" || typeFilter === "Return") && r.type !== typeFilter) return false;
    if (channel && channel !== "All" && r.source_channel !== channel) return false;
    const st = String(r.fulfillment_status || "");
    if (tab === "Pending" && DONE_STATUSES.has(st)) return false;
    if (tab === "Delivered" && st !== "Delivered") return false;
    if (tab === "Collected" && st !== "Collected") return false;
    if (search) {
      const hay = [
        r.id,
        r.do_number,
        r.source_doc_number,
        r.po_number,
        r.receiver_name,
        r.buyer_name,
        r.chain_name,
        r.location_name,
        r.delivery_address,
        r.gdn_number,
        r.grtn_number,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const records = filtered.slice((page - 1) * limit, page * limit);

  return c.json({
    records,
    total,
    page,
    limit,
    total_pages: totalPages,
  });
});

// PATCH /api/orders/fulfillment/:id (Update MF status, mark_group, receiver/pin, GDN/GRTN + gdn_items)
ordersFulfillmentRoutes.patch("/:id", async (c) => {
  const account = await resolveSessionAccount(c.env, c.req.header("Authorization"));
  if (!account) return c.json({ error: "Unauthorized." }, 401);

  const id = decodeURIComponent(c.req.param("id") || "").trim();
  const existing = await supabaseQuery<SlimFulfillmentRow>(c.env, "orders_fulfillment", {
    filters: { id },
    single: true,
  });
  if (!existing) return c.json({ error: "Fulfillment record not found." }, 404);

  const hydratedList = await hydrateFulfillmentRows(c.env, [existing]);
  const hydrated = hydratedList[0];

  const body = (await c.req.json().catch(() => ({}))) as {
    fulfillment_status?: string;
    fulfillment_type?: string;
    deliver_method?: string;
    mark_group?: string;
    appointment_at?: number | null;
    receiver_name?: string;
    delivery_address?: string;
    postal_code?: string;
    lat_lng?: string;
    delivered_items?: Array<Record<string, unknown>>;
    proof_photos?: string[];
    pod_details?: Record<string, unknown>;
    remark?: string;
  };

  const now = Date.now();
  const actor = String(account.name || account.email || "Admin");
  const nextStatus = body.fulfillment_status || existing.fulfillment_status;
  const isNowDelivered = nextStatus === "Delivered" && existing.fulfillment_status !== "Delivered";
  const isNowCollected = nextStatus === "Collected" && existing.fulfillment_status !== "Collected";

  let gdnNumber = hydrated.gdn_number || "";
  let gdnDate = hydrated.gdn_date ?? null;
  let grtnNumber = hydrated.grtn_number || "";
  let grtnDate = hydrated.grtn_date ?? null;

  const finalItems =
    Array.isArray(body.delivered_items) && body.delivered_items.length > 0
      ? body.delivered_items
      : hydrated.delivered_items.length > 0
        ? hydrated.delivered_items
        : hydrated.items;

  if (isNowDelivered && existing.type === "Deliver") {
    gdnNumber = gdnNumber || `GDN-${hydrated.do_number || hydrated.source_doc_number}`;
    gdnDate = now;
    await postFulfillmentStockLedger(c.env, {
      type: "Deliver",
      channel: hydrated.source_channel as UnifiedOrderChannel,
      doc_number: hydrated.source_doc_number,
      gdn_or_grtn_number: gdnNumber,
      create_date: hydrated.create_date,
      items: finalItems,
      ordered_items: hydrated.items,
      action_by: actor,
      transacted_at: now,
    });
  }

  if (isNowCollected && existing.type === "Return") {
    grtnNumber = grtnNumber || `GRTN-${hydrated.do_number || hydrated.source_doc_number}`;
    grtnDate = now;
    await postFulfillmentStockLedger(c.env, {
      type: "Return",
      channel: hydrated.source_channel as UnifiedOrderChannel,
      doc_number: hydrated.source_doc_number,
      gdn_or_grtn_number: grtnNumber,
      create_date: hydrated.create_date,
      items: finalItems,
      ordered_items: hydrated.items,
      action_by: actor,
      transacted_at: now,
    });
  }

  const nextPod = {
    ...(existing.pod_details || {}),
    ...(body.pod_details || {}),
    ...(Array.isArray(body.proof_photos) ? { proof_photos: body.proof_photos } : {}),
    ...(isNowDelivered || isNowCollected ? { completed_at: now, completed_by: actor } : {}),
  };

  const nextLogs = [
    ...(Array.isArray(existing.logs) ? existing.logs : []),
    {
      action:
        isNowDelivered
          ? `Delivered (${gdnNumber})`
          : isNowCollected
            ? `Collected (${grtnNumber})`
            : `Fulfillment Updated (${nextStatus})`,
      actionBy: actor,
      remark: body.remark || "",
      timestamp: now,
    },
  ];

  const patch: Partial<SlimFulfillmentRow> = {
    fulfillment_status: nextStatus,
    fulfillment_type: body.fulfillment_type || existing.fulfillment_type,
    deliver_method: body.deliver_method || existing.deliver_method,
    mark_group: body.mark_group !== undefined ? body.mark_group : existing.mark_group,
    appointment_at:
      body.appointment_at !== undefined ? body.appointment_at : existing.appointment_at,
    receiver_name: body.receiver_name !== undefined ? body.receiver_name : existing.receiver_name,
    delivery_address:
      body.delivery_address !== undefined ? body.delivery_address : existing.delivery_address,
    postal_code: body.postal_code !== undefined ? body.postal_code : existing.postal_code,
    lat_lng: body.lat_lng !== undefined ? body.lat_lng : existing.lat_lng,
    last_hand: actor,
    pod_details: nextPod,
    logs: nextLogs,
    updated_at: now,
  };

  const updated =
    (await supabaseQuery<SlimFulfillmentRow>(c.env, "orders_fulfillment", {
      method: "PATCH",
      filters: { id },
      body: patch,
      single: true,
    })) || { ...existing, ...patch };

  await syncFulfillmentToSource(c.env, updated, {
    gdn_number: gdnNumber || undefined,
    gdn_date: gdnDate,
    grtn_number: grtnNumber || undefined,
    grtn_date: grtnDate,
    delivered_items: isNowDelivered || isNowCollected ? finalItems : undefined,
    action_by: actor,
  }).catch((err) => console.error("syncFulfillmentToSource failed:", err));

  await invalidateTableCache(c.env, "orders_fulfillment_hydrated");
  const [rehydrated] = await hydrateFulfillmentRows(c.env, [updated]);
  return c.json({ ok: true, record: rehydrated });
});

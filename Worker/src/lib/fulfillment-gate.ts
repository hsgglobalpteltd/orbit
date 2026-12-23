import { invalidateTableCache, supabaseQuery, type SupabaseEnv } from "./supabase";
import type { UnifiedOrderChannel } from "./stock-gate";
import { mergeTimelineLogs, type TimelineLogEntry } from "./invoice-helpers";

export type FulfillmentDirection = "Deliver" | "Return";
export type FulfillmentSourceTable =
  | "orders_delivery"
  | "orders_return"
  | "orders_consignment"
  | "orders"
  | "orders_non_sales"
  | "consignment_orders"
  | "return_orders";

export interface SlimFulfillmentRow {
  id: string;
  type: FulfillmentDirection;
  delivery_order_id: string | null;
  return_order_id: string | null;
  consignment_order_id?: string | null;
  receiver_name: string;
  delivery_address: string;
  postal_code: string;
  lat_lng: string;
  mark_group: string;
  fulfillment_status: string;
  fulfillment_type: string;
  deliver_method: string;
  appointment_at?: number | null;
  last_hand: string;
  pod_details: Record<string, unknown>;
  logs: Array<Record<string, unknown>>;
  created_at: number;
  updated_at: number;
}

export interface HydratedFulfillmentRecord extends SlimFulfillmentRow {
  source_channel: string;
  source_table: "orders_delivery" | "orders_return";
  source_id: string;
  source_doc_number: string;
  do_number: string;
  po_number: string;
  create_date: number;
  delivery_date: number;
  buyer_name: string;
  chain_name: string;
  location_name: string;
  buyer_details: Record<string, unknown>;
  items: Array<Record<string, unknown>>;
  delivered_items: Array<Record<string, unknown>>;
  gdn_number: string;
  gdn_date?: number | null;
  grtn_number: string;
  grtn_date?: number | null;
  proof_photos: string[];
  last_handled_by: string;
  combined_logs: TimelineLogEntry[];
}

export interface SendToFulfillmentInput {
  type: FulfillmentDirection;
  source_channel: Exclude<UnifiedOrderChannel, "retail-tiktok">;
  source_table: FulfillmentSourceTable;
  source_id: string;
  source_doc_number: string;
  do_number: string;
  po_number?: string;
  fulfillment_status?: string;
  fulfillment_type?: string;
  deliver_method?: string;
  appointment_at?: number | null;
  create_date: number;
  delivery_date?: number;
  buyer_name?: string;
  chain_name?: string;
  location_name?: string;
  delivery_address?: string;
  postal_code?: string;
  lat_lng?: string;
  buyer_details?: Record<string, unknown>;
  items?: Array<Record<string, unknown>>;
  action_by: string;
  remark?: string;
}

function makeFulfillmentId(type: FulfillmentDirection, docNumber: string): string {
  return `${type === "Return" ? "MF-RET" : "MF-DEL"}-${docNumber}`;
}

const MARK_LETTERS = "ABCDEFGHIJKLMNOPQSTUVWXYZ"; // 25 letters (R reserved for Returns)
const SGT_OFFSET_MS = 8 * 60 * 60 * 1000;

export function formatMarkAt(index: number, isReturn: boolean): string {
  const safe = Math.max(0, index);
  const repeat = Math.floor(safe / MARK_LETTERS.length) + 1;
  const ch = MARK_LETTERS[safe % MARK_LETTERS.length];
  const base = ch.repeat(repeat);
  return isReturn ? `R${base}` : base;
}

export async function assignNextMarkGroup(
  env: SupabaseEnv,
  type: FulfillmentDirection
): Promise<string> {
  const isReturn = type === "Return";
  const now = Date.now();
  const sgtNow = new Date(now + SGT_OFFSET_MS);
  const sgtDayStartMs =
    Date.UTC(sgtNow.getUTCFullYear(), sgtNow.getUTCMonth(), sgtNow.getUTCDate()) - SGT_OFFSET_MS;

  const existingRows =
    (await supabaseQuery<
      Array<{
        id: string;
        mark_group?: string;
        fulfillment_status?: string;
        updated_at?: number;
      }>
    >(env, "orders_fulfillment", {
      select: "id,mark_group,fulfillment_status,updated_at",
      filters: { type },
      limit: 1000,
    })) || [];

  const blocked = new Set<string>();
  for (const row of existingRows) {
    const mg = String(row.mark_group || "").trim().toUpperCase();
    if (!mg) continue;
    const st = String(row.fulfillment_status || "");
    if (st === "Cancelled") continue;
    const isCompleted = st === "Delivered" || st === "Collected";
    if (!isCompleted) {
      blocked.add(mg);
    } else if (Number(row.updated_at || 0) >= sgtDayStartMs) {
      blocked.add(mg);
    }
  }

  for (let i = 0; i < 5000; i++) {
    const candidate = formatMarkAt(i, isReturn);
    if (!blocked.has(candidate)) {
      return candidate;
    }
  }
  return formatMarkAt(existingRows.length, isReturn);
}

/**
 * Slim FK-linked Send-to-MF Gate:
 * Stores ONLY job state + receiver/address/postal/lat_lng + FK (delivery_order_id or return_order_id).
 * Items, buyer_details, billing, and ref_document are recalled live from orders_delivery / orders_return.
 */
export async function sendToFulfillment(
  env: SupabaseEnv,
  input: SendToFulfillmentInput
): Promise<SlimFulfillmentRow> {
  const now = Date.now();
  const isReturn = input.type === "Return";
  const isConsignment =
    input.source_table === "orders_consignment" ||
    input.source_table === "consignment_orders" ||
    input.source_channel === "trade-consignment";
  const docNumber = String(input.source_doc_number || input.source_id).trim();
  const id = isConsignment ? `MF-CO-${docNumber}` : makeFulfillmentId(input.type, docNumber);

  const filterKey = isConsignment
    ? "consignment_order_id"
    : isReturn
      ? "return_order_id"
      : "delivery_order_id";
  const existing = await supabaseQuery<SlimFulfillmentRow>(env, "orders_fulfillment", {
    filters: { [filterKey]: docNumber },
    single: true,
  });

  const defaultStatus = isReturn ? "Pending Collect" : "Ready to Pick";
  const receiverName = String(
    input.location_name || input.chain_name || input.buyer_name || ""
  ).trim();
  const logEntry = {
    action: isReturn ? "Sent to MF (Collect)" : "Sent to MF (Dispatch)",
    actionBy: input.action_by,
    remark: input.remark || `DO ${input.do_number || docNumber} queued for fulfillment`,
    timestamp: now,
  };

  if (existing) {
    const nextLogs = [...(Array.isArray(existing.logs) ? existing.logs : []), logEntry];
    const resolvedMark =
      String(existing.mark_group || "").trim() || (await assignNextMarkGroup(env, input.type));
    const patch = {
      type: input.type,
      receiver_name: receiverName || existing.receiver_name,
      delivery_address: input.delivery_address ?? existing.delivery_address,
      postal_code: input.postal_code ?? existing.postal_code,
      lat_lng: input.lat_lng !== undefined ? input.lat_lng : existing.lat_lng,
      mark_group: resolvedMark,
      fulfillment_status: input.fulfillment_status || existing.fulfillment_status || defaultStatus,
      fulfillment_type:
        input.fulfillment_type || existing.fulfillment_type || (isReturn ? "Return" : "Delivery"),
      deliver_method: input.deliver_method || existing.deliver_method || "Company Delivery",
      appointment_at:
        input.appointment_at !== undefined ? input.appointment_at : existing.appointment_at,
      last_hand: input.action_by,
      logs: nextLogs,
      updated_at: now,
    };
    const updated = await supabaseQuery<SlimFulfillmentRow>(env, "orders_fulfillment", {
      method: "PATCH",
      filters: { id: existing.id },
      body: patch,
      single: true,
    });
    await invalidateTableCache(env as SupabaseEnv & { CACHE_KV?: KVNamespace }, "orders_fulfillment_hydrated");
    return updated || { ...existing, ...patch };
  }

  const row: SlimFulfillmentRow = {
    id,
    type: input.type,
    delivery_order_id: !isConsignment && !isReturn ? docNumber : null,
    return_order_id: !isConsignment && isReturn ? docNumber : null,
    consignment_order_id: isConsignment ? docNumber : null,
    receiver_name: receiverName,
    delivery_address: input.delivery_address || "",
    postal_code: input.postal_code || "",
    lat_lng: input.lat_lng || "",
    mark_group: await assignNextMarkGroup(env, input.type),
    fulfillment_status: input.fulfillment_status || defaultStatus,
    fulfillment_type: input.fulfillment_type || (isReturn ? "Return" : "Delivery"),
    deliver_method: input.deliver_method || "Company Delivery",
    appointment_at: input.appointment_at ?? null,
    last_hand: input.action_by,
    pod_details: {},
    logs: [logEntry],
    created_at: now,
    updated_at: now,
  };

  const inserted = await supabaseQuery<SlimFulfillmentRow>(env, "orders_fulfillment", {
    method: "POST",
    body: row,
    single: true,
  });
  await invalidateTableCache(env as SupabaseEnv & { CACHE_KV?: KVNamespace }, "orders_fulfillment_hydrated");
  return inserted || row;
}

/**
 * Hydrates slim orders_fulfillment rows by recalling live order details from orders_delivery & orders_return.
 */
export async function hydrateFulfillmentRows(
  env: SupabaseEnv,
  rows: SlimFulfillmentRow[]
): Promise<HydratedFulfillmentRecord[]> {
  if (rows.length === 0) return [];

  const deliveryIds = Array.from(
    new Set(rows.map((r) => r.delivery_order_id).filter(Boolean) as string[])
  );
  const returnIds = Array.from(
    new Set(rows.map((r) => r.return_order_id).filter(Boolean) as string[])
  );
  const consignmentIds = Array.from(
    new Set(rows.map((r) => r.consignment_order_id).filter(Boolean) as string[])
  );

  const [deliveryOrders, returnOrders, consignmentOrders] = await Promise.all([
    deliveryIds.length > 0
      ? supabaseQuery<Array<Record<string, unknown>>>(env, "orders_delivery", {
          filters: {
            doc_number: `in.(${deliveryIds.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`,
          },
          limit: 300,
        })
      : Promise.resolve([]),
    returnIds.length > 0
      ? supabaseQuery<Array<Record<string, unknown>>>(env, "orders_return", {
          filters: {
            doc_number: `in.(${returnIds.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`,
          },
          limit: 300,
        })
      : Promise.resolve([]),
    consignmentIds.length > 0
      ? supabaseQuery<Array<Record<string, unknown>>>(env, "orders_consignment", {
          filters: {
            doc_number: `in.(${consignmentIds.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})`,
          },
          limit: 300,
        })
      : Promise.resolve([]),
  ]);

  const delMap = new Map<string, Record<string, unknown>>();
  for (const o of deliveryOrders || []) {
    delMap.set(String(o.doc_number || ""), o);
  }
  const retMap = new Map<string, Record<string, unknown>>();
  for (const o of returnOrders || []) {
    retMap.set(String(o.doc_number || ""), o);
  }
  const coMap = new Map<string, Record<string, unknown>>();
  for (const o of consignmentOrders || []) {
    coMap.set(String(o.doc_number || ""), o);
  }

  const coOutletIds = Array.from(
    new Set(
      (consignmentOrders || [])
        .map((o) => String(o.outlet_id || "").trim())
        .filter(Boolean)
    )
  );
  const coChainByOutletId = new Map<string, string>();
  if (coOutletIds.length > 0) {
    const [addrRows, chainRows] = await Promise.all([
      supabaseQuery<Array<{ id: string; chain_id?: string | null }>>(env, "buyer_addresses", {
        select: "id,chain_id",
        filters: { id: `in.(${coOutletIds.map((id) => `"${id.replace(/"/g, "")}"`).join(",")})` },
        limit: 500,
      }),
      supabaseQuery<Array<{ id: string; chain_name?: string | null }>>(env, "buyer_chains", {
        select: "id,chain_name",
        limit: 2000,
      }),
    ]);
    const chainById = new Map<string, string>();
    for (const ch of chainRows || []) {
      if (ch.id && ch.chain_name) chainById.set(ch.id, String(ch.chain_name).trim());
    }
    for (const a of addrRows || []) {
      if (a.id && a.chain_id) {
        const cname = chainById.get(a.chain_id);
        if (cname) coChainByOutletId.set(a.id, cname);
      }
    }
  }

  return rows.map((mf) => {
    const isConsignment = Boolean(mf.consignment_order_id);
    const isReturn = mf.type === "Return";
    const docNo = String(
      (isConsignment
        ? mf.consignment_order_id
        : isReturn
          ? mf.return_order_id
          : mf.delivery_order_id) || ""
    );
    const ord = (isConsignment ? coMap.get(docNo) : isReturn ? retMap.get(docNo) : delMap.get(docNo)) || {};
    const bd = isConsignment
      ? {
          buyer_id: ord.buyer_id,
          buyer_name: ord.buyer_name,
          chain_name:
            String(ord.chain_name || "").trim() ||
            (ord.outlet_id ? coChainByOutletId.get(String(ord.outlet_id).trim()) || "" : "") ||
            String(ord.buyer_name || ""),
          location_name: ord.outlet_name,
          delivery_address: ord.delivery_address,
        }
      : ((ord.buyer_details as Record<string, unknown>) || {});
    const ref = (ord.ref_document as Record<string, unknown>) || {};
    const oi = (ord.order_items as Record<string, unknown>) || {};
    const pod = (mf.pod_details as Record<string, unknown>) || {};

    const items = (
      isConsignment
        ? Array.isArray(ord.items)
          ? ord.items
          : []
        : isReturn
          ? Array.isArray(oi.rtv_items)
            ? oi.rtv_items
            : []
          : Array.isArray(oi.do_items) && oi.do_items.length > 0
            ? oi.do_items
            : Array.isArray(oi.po_items)
              ? oi.po_items
              : []
    ) as Array<Record<string, unknown>>;

    const deliveredItems = (
      isConsignment
        ? []
        : isReturn
          ? Array.isArray(oi.grtn_items)
            ? oi.grtn_items
            : []
          : Array.isArray(oi.gdn_items)
            ? oi.gdn_items
            : []
    ) as Array<Record<string, unknown>>;

    const rawChannel = isConsignment ? "Consignment" : String(ord.channel || "B2B");
    const sourceChannel =
      rawChannel === "B2C"
        ? "retail"
        : rawChannel === "Non-Sales"
          ? "non-sales"
          : rawChannel === "Consignment"
            ? "trade-consignment"
            : "trade";

    return {
      ...mf,
      source_channel: sourceChannel,
      source_table: isConsignment
        ? ("orders_delivery" as const)
        : isReturn
          ? ("orders_return" as const)
          : ("orders_delivery" as const),
      source_id: docNo,
      source_doc_number: docNo,
      do_number: String(
        (isReturn ? ord.rtv_number || ref.rtv_number : ref.do_number) || docNo
      ),
      po_number: String(ord.po_number || ord.rtv_number || docNo),
      create_date: Number(ord.create_date || mf.created_at || 0),
      delivery_date: Number(
        (isReturn ? ord.pickup_date : ord.delivery_date) || ord.create_date || mf.created_at || 0
      ),
      buyer_name: String(bd.buyer_name || mf.receiver_name || ""),
      chain_name: String(bd.chain_name || ""),
      location_name: String(bd.location_name || mf.receiver_name || ""),
      buyer_details: bd,
      items,
      delivered_items: deliveredItems,
      gdn_number: String(ref.gdn_number || ""),
      gdn_date: ref.gdn_date ? Number(ref.gdn_date) : null,
      grtn_number: String(ref.grtn_number || ""),
      grtn_date: ref.grtn_date ? Number(ref.grtn_date) : null,
      proof_photos: Array.isArray(pod.proof_photos) ? (pod.proof_photos as string[]) : [],
      last_handled_by: mf.last_hand,
      combined_logs: mergeTimelineLogs(
        Array.isArray(ord.logs) ? (ord.logs as Array<Record<string, unknown>>) : [],
        mf.logs
      ),
    };
  });
}

/**
 * Syncs terminal completion (GDN / GRTN) back to orders_delivery or orders_return:
 * - Writes gdn_items (or grtn_items) into order_items
 * - Writes gdn_number (or grtn_number) into ref_document
 * - Updates order.status to Complete (or Cancelled)
 */
export async function syncFulfillmentToSource(
  env: SupabaseEnv,
  mf: SlimFulfillmentRow,
  opts: {
    gdn_number?: string;
    gdn_date?: number | null;
    grtn_number?: string;
    grtn_date?: number | null;
    delivered_items?: Array<Record<string, unknown>>;
    action_by: string;
  }
): Promise<void> {
  const now = Date.now();
  const isReturn = mf.type === "Return";

  if (mf.consignment_order_id) {
    const existingCons = await supabaseQuery<Record<string, unknown>>(env, "orders_consignment", {
      filters: { doc_number: mf.consignment_order_id },
      single: true,
    });
    if (!existingCons) return;

    const isDone = mf.fulfillment_status === "Delivered" || mf.fulfillment_status === "Collected";
    const isCancelled = mf.fulfillment_status === "Cancelled";
    const nextConsStatus = isCancelled
      ? "Cancelled"
      : isDone
        ? isReturn
          ? "Collected"
          : "Delivered"
        : String(existingCons.status || "In Progress");

    const existingRef = (existingCons.ref_document as Record<string, unknown>) || {};
    const mfPod = (mf.pod_details as Record<string, unknown>) || {};

    const nextRef: Record<string, unknown> = {
      ...existingRef,
      fulfillment_status: mf.fulfillment_status,
      ...(opts.gdn_number ? { gdn_number: opts.gdn_number, gdn_date: opts.gdn_date || now } : {}),
      ...(opts.grtn_number
        ? { grtn_number: opts.grtn_number, grtn_date: opts.grtn_date || now }
        : {}),
      ...(mfPod.completed_at ? { delivered_at: mfPod.completed_at } : {}),
      ...(mfPod.driver_name ? { driver_name: mfPod.driver_name } : {}),
      ...(mfPod.signed_paper_img ? { signed_paper_img: mfPod.signed_paper_img } : {}),
    };

    const consPatch: Record<string, unknown> = {
      status: nextConsStatus,
      ref_document: nextRef,
      updated_at: now,
    };
    if (isDone && !existingCons.confirmed_at) {
      consPatch.confirmed_by = opts.action_by;
      consPatch.confirmed_at = now;
    }

    await supabaseQuery(env, "orders_consignment", {
      method: "PATCH",
      filters: { doc_number: mf.consignment_order_id },
      body: consPatch,
    });

    await invalidateTableCache(
      env as SupabaseEnv & { CACHE_KV?: KVNamespace },
      "orders_fulfillment_hydrated",
      "orders_consignment",
      "consignment_inventory",
      "consignment_ledger"
    );
    return;
  }

  const table = isReturn ? "orders_return" : "orders_delivery";
  const docNo = isReturn ? mf.return_order_id : mf.delivery_order_id;
  if (!docNo) return;

  const existing = await supabaseQuery<Record<string, unknown>>(env, table, {
    filters: { doc_number: docNo },
    single: true,
  });
  if (!existing) return;

  const isDone = mf.fulfillment_status === "Delivered" || mf.fulfillment_status === "Collected";
  const isCancelled = mf.fulfillment_status === "Cancelled";
  const nextStatus = isCancelled ? "Cancelled" : isDone ? "Complete" : "In Progress";

  const existingRef = (existing.ref_document as Record<string, unknown>) || {};
  const existingOi = (existing.order_items as Record<string, unknown>) || {};
  const existingPod = (existing.pod_details as Record<string, unknown>) || {};
  const mfPod = (mf.pod_details as Record<string, unknown>) || {};

  const nextRef: Record<string, unknown> = {
    ...existingRef,
    ...(opts.gdn_number ? { gdn_number: opts.gdn_number, gdn_date: opts.gdn_date || now } : {}),
    ...(opts.grtn_number
      ? { grtn_number: opts.grtn_number, grtn_date: opts.grtn_date || now }
      : {}),
  };

  const nextOi: Record<string, unknown> = {
    ...existingOi,
    ...(isReturn && opts.delivered_items ? { grtn_items: opts.delivered_items } : {}),
    ...(!isReturn && opts.delivered_items ? { gdn_items: opts.delivered_items } : {}),
  };

  const nextPod: Record<string, unknown> = {
    ...existingPod,
    ...mfPod,
  };

  await supabaseQuery(env, table, {
    method: "PATCH",
    filters: { doc_number: docNo },
    body: {
      status: nextStatus,
      ref_document: nextRef,
      order_items: nextOi,
      pod_details: nextPod,
      updated_at: now,
    },
  });

  await invalidateTableCache(
    env as SupabaseEnv & { CACHE_KV?: KVNamespace },
    "orders_fulfillment_hydrated",
    "orders_delivery_300"
  );
}

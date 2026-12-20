import type { SupabaseEnv } from "./supabase";
import {
  aggregateOrderItemsQtyEa,
  applyGdnStockOut,
  isBeforeStockCutoff,
  moveBetweenBuckets,
  recordStockMovement,
  resolveWarehouseForChannel,
  validateStockAvailability,
} from "./warehouse-ledger";

export type UnifiedOrderChannel =
  | "trade"
  | "trade-consignment"
  | "retail"
  | "retail-tiktok"
  | "non-sales";

export interface StockGateItem {
  sku?: string;
  product_name?: string;
  qty?: number;
  qty_ea?: number;
  uom?: string;
  pack_size?: string;
  packing?: number;
}

export interface CheckAndReserveStockParams {
  channel: UnifiedOrderChannel;
  doc_number: string;
  do_number: string;
  create_date: number;
  items: StockGateItem[];
  previous_items?: StockGateItem[];
  action_by: string;
  reserve_on_hold?: boolean;
  action_label?: string;
}

export type StockGateResult =
  | {
      ok: true;
      before_cutoff: boolean;
      reserved: boolean;
      warehouse_id: string;
    }
  | {
      ok: false;
      error: string;
      insufficient: Array<{ sku: string; needed_ea: number; available_ea: number }>;
    };

function mapChannelToWarehouseKey(channel: UnifiedOrderChannel): string {
  if (channel === "retail-tiktok") return "TikTok";
  if (channel === "trade-consignment") return "Consignment";
  if (channel === "non-sales") return "Non-Sales";
  if (channel === "retail") return "B2C";
  return "B2B";
}

/**
 * Unified Stock Gate for all 5 order channels when issuing a DO:
 * - If create_date < stock_cutoff_date: skips stock check, no on-hold, no ledger writes.
 * - If create_date >= stock_cutoff_date: validates available stock and reserves ON_HOLD.
 */
export async function checkAndReserveStockForDo(
  env: SupabaseEnv,
  params: CheckAndReserveStockParams
): Promise<StockGateResult> {
  const wh = await resolveWarehouseForChannel(env, mapChannelToWarehouseKey(params.channel));
  const beforeCutoff = await isBeforeStockCutoff(env, params.create_date);
  if (beforeCutoff) {
    return {
      ok: true,
      before_cutoff: true,
      reserved: false,
      warehouse_id: wh.warehouse_id,
    };
  }

  const nextAgg = aggregateOrderItemsQtyEa(
    params.items.map((it) => ({
      sku: it.sku,
      product_name: it.product_name,
      qty: it.qty ?? it.qty_ea ?? 0,
      uom: it.uom,
      pack_size: it.pack_size,
      packing: it.packing,
    }))
  );

  const prevAgg = params.previous_items?.length
    ? aggregateOrderItemsQtyEa(
        params.previous_items.map((it) => ({
          sku: it.sku,
          product_name: it.product_name,
          qty: it.qty ?? it.qty_ea ?? 0,
          uom: it.uom,
          pack_size: it.pack_size,
          packing: it.packing,
        }))
      )
    : new Map<string, { qty_ea: number; product_name: string }>();

  const requiredDeltaBySku = new Map<string, number>();
  const allSkus = new Set<string>([...nextAgg.keys(), ...prevAgg.keys()]);
  for (const sku of allSkus) {
    const delta = (nextAgg.get(sku)?.qty_ea || 0) - (prevAgg.get(sku)?.qty_ea || 0);
    if (delta > 0) requiredDeltaBySku.set(sku, delta);
  }

  if (requiredDeltaBySku.size > 0) {
    const check = await validateStockAvailability(env, {
      warehouse_id: wh.warehouse_id,
      bucket: "AVAILABLE",
      requiredBySku: requiredDeltaBySku,
      actionLabel: params.action_label || `${params.channel} DO ${params.do_number}`,
      transacted_at: params.create_date,
    });
    if (!check.ok) {
      return {
        ok: false,
        error: check.error,
        insufficient: check.insufficient,
      };
    }
  }

  const shouldReserve = params.reserve_on_hold !== false;
  if (shouldReserve) {
    const now = Date.now();
    for (const sku of allSkus) {
      const nextEntry = nextAgg.get(sku);
      const prevEntry = prevAgg.get(sku);
      const delta = (nextEntry?.qty_ea || 0) - (prevEntry?.qty_ea || 0);
      const productName = nextEntry?.product_name || prevEntry?.product_name || sku;
      if (delta > 0) {
        await moveBetweenBuckets(env, {
          warehouse_id: wh.warehouse_id,
          warehouse_name: wh.warehouse_name,
          sku,
          product_name: productName,
          fromBucket: "AVAILABLE",
          toBucket: "ON_HOLD",
          doc_type: "DO",
          doc_id: params.doc_number,
          doc_no: params.do_number,
          qty_ea: delta,
          remark: `DO reserved (${params.channel})`,
          created_by: params.action_by,
          transacted_at: now,
        });
      } else if (delta < 0) {
        await moveBetweenBuckets(env, {
          warehouse_id: wh.warehouse_id,
          warehouse_name: wh.warehouse_name,
          sku,
          product_name: productName,
          fromBucket: "ON_HOLD",
          toBucket: "AVAILABLE",
          doc_type: "DO",
          doc_id: params.doc_number,
          doc_no: params.do_number,
          qty_ea: Math.abs(delta),
          remark: `DO hold adjusted (${params.channel})`,
          created_by: params.action_by,
          transacted_at: now,
        });
      }
    }
  }

  return {
    ok: true,
    before_cutoff: false,
    reserved: shouldReserve,
    warehouse_id: wh.warehouse_id,
  };
}

/**
 * Posts final stock out (GDN) or stock in (GRTN) on fulfillment completion,
 * strictly skipping ledger writes if order create_date is before stock_cutoff_date.
 */
export async function postFulfillmentStockLedger(
  env: SupabaseEnv,
  params: {
    type: "Deliver" | "Return";
    channel: UnifiedOrderChannel;
    doc_number: string;
    gdn_or_grtn_number: string;
    create_date: number;
    items: StockGateItem[];
    ordered_items?: StockGateItem[];
    action_by: string;
    transacted_at?: number;
  }
): Promise<{ skipped_pre_cutoff: boolean }> {
  const beforeCutoff = await isBeforeStockCutoff(env, params.create_date);
  if (beforeCutoff) {
    return { skipped_pre_cutoff: true };
  }

  const wh = await resolveWarehouseForChannel(env, mapChannelToWarehouseKey(params.channel));
  const ts = params.transacted_at || Date.now();

  if (params.type === "Deliver") {
    await applyGdnStockOut(env, {
      channel: mapChannelToWarehouseKey(params.channel),
      docNumber: params.doc_number,
      gdnNo: params.gdn_or_grtn_number,
      hadDo: true,
      doItems: (params.ordered_items || params.items).map((it) => ({
        sku: it.sku,
        product_name: it.product_name,
        qty: it.qty ?? it.qty_ea ?? 0,
        uom: it.uom,
        pack_size: it.pack_size,
        packing: it.packing,
      })),
      gdnItems: params.items.map((it) => ({
        sku: it.sku,
        product_name: it.product_name,
        qty: it.qty ?? it.qty_ea ?? 0,
        uom: it.uom,
        pack_size: it.pack_size,
        packing: it.packing,
      })),
      actionBy: params.action_by,
      transactedAt: ts,
    });
  } else {
    const agg = aggregateOrderItemsQtyEa(
      params.items.map((it) => ({
        sku: it.sku,
        product_name: it.product_name,
        qty: it.qty ?? it.qty_ea ?? 0,
        uom: it.uom,
        pack_size: it.pack_size,
        packing: it.packing,
      }))
    );
    for (const [sku, entry] of agg.entries()) {
      if (entry.qty_ea <= 0) continue;
      await recordStockMovement(env, {
        warehouse_id: wh.warehouse_id,
        warehouse_name: wh.warehouse_name,
        sku,
        product_name: entry.product_name,
        bucket: "QUARANTINE",
        direction: "IN",
        qty_ea: entry.qty_ea,
        doc_type: "GRTN",
        doc_id: params.doc_number,
        doc_no: params.gdn_or_grtn_number,
        remark: `Return collected (${params.channel})`,
        created_by: params.action_by,
        transacted_at: ts,
      });
    }
  }

  return { skipped_pre_cutoff: false };
}

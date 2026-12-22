import {
  fetchConsignmentGoods,
  fetchNonSalesDos,
  fetchOrdersSetting,
  type B2BPrintConfig,
  type OrderRecord,
} from "@/lib/api";
import {
  generateB2CDoAndOrPdfBlobUrl,
  generateCustomPrintPackPdfBlobUrl,
  generateMergedConsignmentDoAndCoPdfBlobUrl,
  generateMergedDoAndInvPdfBlobUrl,
  generateNonSalesPdfBlobUrl,
} from "../../../shared/lib/pdfGenerator";

/**
 * Shared Print Document builder used by both Manage Fulfillment and Pending Task.
 */
export async function generateFulfillmentPrintDocument(
  order: OrderRecord,
  mark?: string,
  printCfg?: B2BPrintConfig | null
): Promise<{ title: string; blobUrl: string }> {
  if (
    order.channel === "Non-Sales" ||
    order.doc_number.startsWith("NSO") ||
    order.doc_number.startsWith("SOV-DO-")
  ) {
    const res = await fetchNonSalesDos({ search: order.doc_number });
    const found =
      (res.items || []).find((r) => r.do_number === order.doc_number) || res.items?.[0];
    if (!found) throw new Error("Non-Sales Order not found.");
    const blobUrl = await generateNonSalesPdfBlobUrl(found, "DO", mark);
    return {
      title: `Delivery Order — ${found.do_number}`,
      blobUrl,
    };
  }

  if (order.channel === "B2C") {
    const blobUrl = await generateB2CDoAndOrPdfBlobUrl(order, mark);
    return {
      title: `DO & OR — ${order.doc_number}`,
      blobUrl,
    };
  }

  if (
    order.channel === "Consignment" ||
    String(order.po_number || "").startsWith("CO")
  ) {
    let enrichedOrder = order;
    const rawItems = order.order_items?.do_items || order.order_items?.po_items || [];
    const needsEnrich = rawItems.some((it) => {
      const rec = it as unknown as Record<string, unknown>;
      return !String(rec.stock_number || "").trim() || !String(rec.barcode || "").trim();
    });
    if (needsEnrich) {
      try {
        const goodsRes = await fetchConsignmentGoods(
          order.buyer_details?.buyer_id ? { buyer_id: order.buyer_details.buyer_id } : undefined
        );
        const buyerGoods = goodsRes.goods || [];
        const mapItems = (list: typeof rawItems) =>
          list.map((it) => {
            const rec = it as unknown as Record<string, unknown>;
            const skuTrim = String(it.sku || "").trim();
            const stockTrim = String(rec.stock_number || "").trim();
            const nameLow = String(it.product_name || "").trim().toLowerCase();
            const matched = buyerGoods.find(
              (g) =>
                (stockTrim && g.sku === stockTrim) ||
                (skuTrim && (g.assigned_sku === skuTrim || g.sku === skuTrim)) ||
                (nameLow && g.product_name.trim().toLowerCase() === nameLow)
            );
            return matched
              ? {
                  ...it,
                  stock_number: stockTrim || matched.sku,
                  barcode: String(rec.barcode || "") || matched.barcode || "",
                  product_name: matched.product_name || it.product_name,
                }
              : it;
          });
        enrichedOrder = {
          ...order,
          order_items: {
            ...order.order_items,
            do_items: mapItems(order.order_items?.do_items || []),
            po_items: mapItems(order.order_items?.po_items || []),
          },
        };
      } catch {
        // Proceed with existing snapshot if goods lookup fails
      }
    }
    const blobUrl = await generateMergedConsignmentDoAndCoPdfBlobUrl(enrichedOrder, mark);
    return {
      title: `DO & CO — ${order.po_number || order.doc_number}`,
      blobUrl,
    };
  }

  let effectivePrintCfg = printCfg;
  if (effectivePrintCfg === undefined) {
    try {
      const settingsRes = await fetchOrdersSetting();
      effectivePrintCfg = settingsRes?.setting?.b2b_print_config ?? null;
    } catch {
      effectivePrintCfg = null;
    }
  }

  const blobUrl = effectivePrintCfg?.enabled
    ? await generateCustomPrintPackPdfBlobUrl([{ order, mark }], effectivePrintCfg)
    : order.ref_document?.po_snapshot_urls?.length
      ? await generateCustomPrintPackPdfBlobUrl([{ order, mark }], null)
      : await generateMergedDoAndInvPdfBlobUrl(order);

  return {
    title: `Print Document — ${order.po_number}`,
    blobUrl,
  };
}

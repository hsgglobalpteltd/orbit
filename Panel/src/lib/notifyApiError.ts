import { notifications } from "@mantine/notifications";
import { ApiError } from "./api";

export interface InsufficientStockItem {
  sku: string;
  product_name?: string;
  needed_ea: number;
  available_ea: number;
}

/**
 * Show one red toast per insufficient/out-of-stock SKU when the API returns
 * `insufficient_items`, or fall back to a single error toast.
 */
export function notifyApiError(err: unknown, fallbackTitle: string): void {
  if (err instanceof ApiError && Array.isArray(err.data?.insufficient_items)) {
    const items = err.data.insufficient_items as InsufficientStockItem[];
    if (items.length > 0) {
      for (const item of items) {
        const avail = Number(item.available_ea) || 0;
        const needed = Number(item.needed_ea) || 0;
        const title =
          avail <= 0 ? `${item.sku} — Out of Stock` : `${item.sku} — Insufficient Stock`;
        const detail = `Need ${needed} EA, Available ${avail} EA`;
        notifications.show({
          color: "red",
          title,
          message: item.product_name ? `${item.product_name} (${detail})` : detail,
        });
      }
      return;
    }
  }

  notifications.show({
    color: "red",
    title: fallbackTitle,
    message: err instanceof Error ? err.message : "Something went wrong.",
  });
}

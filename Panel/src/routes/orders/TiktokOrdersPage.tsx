import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActionIcon, Alert, Checkbox, Progress } from "@mantine/core";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import { ExpandableSearchInput } from "../../../../shared/components/ExpandableSearchInput";
import {
  Box,
  Button,
  Divider,
  Group,
  Image,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  notifications,
} from "@/ui";
import {
  IconAlertTriangle,
  IconChevronDown,
  IconEdit,
  IconFileTypePdf,
  IconHistory,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconTruckDelivery,
} from "@tabler/icons-react";
import { TiktokOutputContent } from "../warehouse/TiktokOutputPage";
import {
  editTiktokOrderSellerSku,
  fetchCatalogProducts,
  fetchTiktokAwbBlobUrl,
  fetchTiktokOrders,
  fetchTiktokSettings,
  fetchTiktokShops,
  manageTiktokRecoveryJob,
  ocrTiktokAwbImage,
  reportTiktokOrderProblem,
  sendTiktokRecoveryJobToPrinter,
  type TiktokOrderRecord,
  type TiktokRecoveryItem,
  type TiktokRecoveryJob,
} from "@/lib/api";
import { getPagePermission, getStoredUser } from "@/lib/session";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import { readLocalCache, writeLocalCache } from "../../../../shared/lib/local-cache";
import { extractTiktokAwbRecipientFromBlobUrl } from "../../../../shared/lib/pdfGenerator";
import {
  buildTiktokRecoveryJobPdfBlobUrl,
  buildTiktokRecoveryJobThermalPdfBase64,
} from "../../../../shared/lib/tiktokRecoveryPdf";

type OrderTab = "pending" | "awaiting_collection" | "in_transit" | "all";
type AllSubFilter = "complete" | "complete_with_issue" | "cancel" | "all";

const THREE_MONTHS_MS = 92 * 24 * 60 * 60 * 1000;

function toInputDate(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function parseInputDateStart(val: string): number {
  const [y, m, d] = val.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0).getTime();
}

function parseInputDateEnd(val: string): number {
  const [y, m, d] = val.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999).getTime();
}

function formatDateTimeDMY(ts?: number | null): string {
  if (!ts) return "-";
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "-";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function formatStatusText(status: string): string {
  const s = String(status || "").toUpperCase();
  if (s === "AWAITING_SHIPMENT") return "Awaiting Shipment";
  if (s === "AWAITING_COLLECTION") return "Awaiting Collection";
  if (s === "IN_TRANSIT" || s === "SHIPPED" || s === "PICK_UP") return "In Transit";
  if (s === "DELIVERED" || s === "COMPLETED") return "Delivered";
  if (s === "CANCELLED" || s === "CANCELED") return "Cancelled";
  return status || "-";
}

export function TiktokOrdersPage() {
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const canEdit = getPagePermission(currentUser, "/orders/tiktok") === "edit";

  const [parentTab, setParentTab] = useState<"orders" | "output">("orders");
  const [createOutputSignal, setCreateOutputSignal] = useState(0);
  const [activeTab, setActiveTab] = useState<OrderTab>("pending");
  const [allSubFilter, setAllSubFilter] = useState<AllSubFilter>("complete");
  const [selectedShop, setSelectedShop] = useState<string>("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<string>("50");

  const queryTab = activeTab === "all" ? allSubFilter : activeTab;
  const isDateRangeTab = activeTab === "all";

  // Date-to-date filter (default past 31 days, max 3 months) for Complete, Cancel, All
  const defaultEndStr = useMemo(() => toInputDate(Date.now()), []);
  const defaultStartStr = useMemo(
    () => toInputDate(Date.now() - 31 * 24 * 60 * 60 * 1000),
    []
  );
  const [fromDateInput, setFromDateInput] = useState(defaultStartStr);
  const [toDateInput, setToDateInput] = useState(defaultEndStr);
  const [appliedFrom, setAppliedFrom] = useState(defaultStartStr);
  const [appliedTo, setAppliedTo] = useState(defaultEndStr);

  const rangeStart = useMemo(() => parseInputDateStart(appliedFrom), [appliedFrom]);
  const rangeEnd = useMemo(() => parseInputDateEnd(appliedTo), [appliedTo]);

  // Edit Seller SKU modal
  const [editSkuOrder, setEditSkuOrder] = useState<TiktokOrderRecord | null>(null);
  const [skuEdits, setSkuEdits] = useState<
    Array<{
      index: number;
      product_name: string;
      sku_name: string;
      original_sku: string;
      seller_sku: string;
    }>
  >([]);
  const [applySameProduct, setApplySameProduct] = useState(false);
  const [detailOrder, setDetailOrder] = useState<TiktokOrderRecord | null>(null);
  const [logsOrder, setLogsOrder] = useState<TiktokOrderRecord | null>(null);
  const [awbModalOrder, setAwbModalOrder] = useState<TiktokOrderRecord | null>(null);
  const [awbBlobUrl, setAwbBlobUrl] = useState<string | null>(null);
  const [awbLoading, setAwbLoading] = useState(false);

  // Live SSE sync progress
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState(0);
  const [syncMessage, setSyncMessage] = useState("");
  const [syncStats, setSyncStats] = useState<{
    new_count?: number;
    updated_count?: number;
    total?: number;
  } | null>(null);

  const [problemOrder, setProblemOrder] = useState<TiktokOrderRecord | null>(null);
  const [editingIssueId, setEditingIssueId] = useState<string | null>(null);
  const [reason, setReason] = useState<string>("Missing Item");
  const [problemRemark, setProblemRemark] = useState<string>("");

  const [recoveryOrder, setRecoveryOrder] = useState<TiktokOrderRecord | null>(null);
  const [showRecoveryForm, setShowRecoveryForm] = useState(false);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [awbExtracting, setAwbExtracting] = useState(false);
  const [recipientName, setRecipientName] = useState<string>("");
  const [deliveryAddress, setDeliveryAddress] = useState<string>("");
  const [postalCode, setPostalCode] = useState<string>("");
  const [clientAvailability, setClientAvailability] = useState<string>("");
  const [doRemark, setDoRemark] = useState<string>("");
  const [skuSearch, setSkuSearch] = useState<string>("");
  const [collectSearch, setCollectSearch] = useState<string>("");
  const [deliverItems, setDeliverItems] = useState<TiktokRecoveryItem[]>([]);
  const [collectItems, setCollectItems] = useState<TiktokRecoveryItem[]>([]);
  const [recoveryPdfTitle, setRecoveryPdfTitle] = useState("");
  const [recoveryPdfUrl, setRecoveryPdfUrl] = useState<string | null>(null);
  const [recoveryPdfLoading, setRecoveryPdfLoading] = useState(false);

  const shopsQuery = useQuery({
    queryKey: ["tiktok", "shops"],
    initialData: () =>
      readLocalCache<Awaited<ReturnType<typeof fetchTiktokShops>>>("tiktok_shops") ?? undefined,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const res = await fetchTiktokShops();
      writeLocalCache("tiktok_shops", res);
      return res;
    },
  });

  const catalogQuery = useQuery({
    queryKey: ["catalog-products", "all"],
    queryFn: fetchCatalogProducts,
    enabled: Boolean(recoveryOrder),
  });

  const pageLimit = Math.min(300, Math.max(50, Number(pageSize) || 50));
  const ordersCacheKey = `tiktok_orders_${queryTab}_${selectedShop}_${appliedSearch}_${page}_${pageLimit}_${isDateRangeTab ? appliedFrom : ""}_${isDateRangeTab ? appliedTo : ""}`;

  const ordersQuery = useQuery({
    queryKey: [
      "tiktok",
      "orders",
      queryTab,
      selectedShop,
      appliedSearch,
      page,
      pageLimit,
      isDateRangeTab ? appliedFrom : "",
      isDateRangeTab ? appliedTo : "",
    ],
    initialData: () =>
      readLocalCache<Awaited<ReturnType<typeof fetchTiktokOrders>>>(ordersCacheKey) ?? undefined,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const res = await fetchTiktokOrders({
        tab: queryTab,
        shop_id: selectedShop,
        search: appliedSearch,
        page,
        limit: pageLimit,
        ...(isDateRangeTab
          ? { range_start: rangeStart, range_end: rangeEnd }
          : {}),
      });
      writeLocalCache(ordersCacheKey, res);
      return res;
    },
  });

  const handleApplyFilterSearch = () => {
    if (isDateRangeTab) {
      const s = parseInputDateStart(fromDateInput);
      const e = parseInputDateEnd(toDateInput);
      if (Number.isNaN(s) || Number.isNaN(e) || s > e) {
        notifications.show({
          color: "red",
          title: "Invalid Date Range",
          message: "From Date must be earlier than To Date.",
        });
        return;
      }
      if (e - s > THREE_MONTHS_MS) {
        notifications.show({
          color: "red",
          title: "Date Range Too Large",
          message: "Maximum allowed date range is 3 months per search.",
        });
        return;
      }
      setAppliedFrom(fromDateInput);
      setAppliedTo(toDateInput);
    }
    setAppliedSearch(searchInput.trim());
    setPage(1);
  };

  const shopOptions = useMemo(() => {
    const base = [{ value: "all", label: "All TikTok Shops" }];
    const list = (shopsQuery.data?.shops || []).map((s) => ({
      value: s.id,
      label: s.name,
    }));
    return [...base, ...list];
  }, [shopsQuery.data]);

  const catalogSearchOptions = useMemo(() => {
    const products = catalogQuery.data?.products || [];
    const q = skuSearch.trim().toLowerCase();
    const filtered = q
      ? products.filter(
          (p) =>
            String(p.sku || "").toLowerCase().includes(q) ||
            String(p.product_name || "").toLowerCase().includes(q)
        )
      : products;
    return filtered.slice(0, 40).map((p) => ({
      value: p.sku,
      label: `${p.sku} — ${p.product_name}`,
    }));
  }, [catalogQuery.data, skuSearch]);

  const handleStartLiveSync = () => {
    if (syncing) return;
    setSyncing(true);
    setSyncProgress(5);
    setSyncMessage("Starting live TikTok sync...");
    setSyncStats(null);

    const url = `https://orbit.hsgglobalpteltd.workers.dev/api/orders/retail-tiktok/sync-stream?shop_id=${encodeURIComponent(selectedShop)}&days=15`;
    const es = new EventSource(url);

    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data) as {
          stage?: string;
          progress?: number;
          message?: string;
          new_count?: number;
          updated_count?: number;
          total?: number;
        };
        if (typeof data.progress === "number") setSyncProgress(data.progress);
        if (data.message) setSyncMessage(data.message);
        if (data.new_count !== undefined || data.updated_count !== undefined) {
          setSyncStats({
            new_count: data.new_count,
            updated_count: data.updated_count,
            total: data.total,
          });
        }
        if (data.stage === "done") {
          es.close();
          setSyncing(false);
          queryClient.invalidateQueries({ queryKey: ["tiktok", "orders"] });
          queryClient.invalidateQueries({ queryKey: ["tiktok", "sku-mappings"] });
          queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
          notifications.show({
            color: "teal",
            title: "Live Sync Complete",
            message: data.message || "TikTok orders updated.",
          });
        } else if (data.stage === "error") {
          es.close();
          setSyncing(false);
          notifications.show({
            color: "red",
            title: "Live Sync Failed",
            message: data.message || "Could not sync from TikTok.",
          });
        }
      } catch {
        // Ignore parse error
      }
    };

    es.onerror = () => {
      es.close();
      setSyncing(false);
      notifications.show({
        color: "red",
        title: "Sync Disconnected",
        message: "Lost connection to live sync stream.",
      });
    };
  };

  const openEditSkuModal = (order: TiktokOrderRecord) => {
    if (!canEdit) {
      notifications.show({
        color: "orange",
        title: "Read-Only Access",
        message: "You do not have permission to edit Seller SKU.",
      });
      return;
    }
    setEditSkuOrder(order);
    setApplySameProduct(false);
    setSkuEdits(
      (order.items || []).map((it, idx) => ({
        index: idx,
        product_name: String(it.product_name || "Item"),
        sku_name: String(it.sku_name || ""),
        original_sku: String(it.seller_sku || "N/A"),
        seller_sku:
          String(it.seller_sku || "").toUpperCase() === "N/A"
            ? ""
            : String(it.seller_sku || ""),
      }))
    );
  };

  const editSkuMutation = useMutation({
    mutationFn: () => {
      if (!editSkuOrder) throw new Error("No order selected.");
      const edits = skuEdits
        .filter((e) => e.seller_sku.trim())
        .map((e) => ({ index: e.index, seller_sku: e.seller_sku.trim() }));
      return editTiktokOrderSellerSku(editSkuOrder.id, {
        edits,
        apply_same_product: applySameProduct,
        updated_by: currentUser?.name || "Admin",
      });
    },
    onSuccess: (res) => {
      notifications.show({
        color: "teal",
        title: "Seller SKU Updated",
        message:
          res.bulk_updated_count > 0
            ? `Updated this order + ${res.bulk_updated_count} matching order(s).`
            : "Seller SKU override saved (original raw data preserved).",
      });
      setEditSkuOrder(null);
      queryClient.invalidateQueries({ queryKey: ["tiktok", "orders"] });
      queryClient.invalidateQueries({ queryKey: ["tiktok", "sku-mappings"] });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Failed to Update Seller SKU",
        message: err.message,
      });
    },
  });

  const openReportProblemModal = (order: TiktokOrderRecord) => {
    setProblemOrder(order);
    setEditingIssueId(null);
    setReason("Missing Item");
    setProblemRemark("");
  };

  const handleOpenAwb = async (order: TiktokOrderRecord) => {
    setAwbModalOrder(order);
    setAwbLoading(true);
    if (awbBlobUrl) {
      URL.revokeObjectURL(awbBlobUrl);
      setAwbBlobUrl(null);
    }
    try {
      const blobUrl = await fetchTiktokAwbBlobUrl(order.id);
      setAwbBlobUrl(blobUrl);
    } catch (err) {
      setAwbModalOrder(null);
      notifications.show({
        color: "red",
        title: "Failed to Open AWB",
        message: err instanceof Error ? err.message : "Could not load AWB PDF.",
      });
    } finally {
      setAwbLoading(false);
    }
  };

  const closeAwbModal = () => {
    setAwbModalOrder(null);
    if (awbBlobUrl) {
      URL.revokeObjectURL(awbBlobUrl);
      setAwbBlobUrl(null);
    }
  };

  const openRecoveryLogsModal = (order: TiktokOrderRecord) => {
    setRecoveryOrder(order);
    setShowRecoveryForm(false);
    setEditingJobId(null);
  };

  const startCreateRecoveryJob = async (order: TiktokOrderRecord) => {
    setEditingJobId(null);
    setShowRecoveryForm(true);
    setRecipientName(order.recipient_name || "");
    setDeliveryAddress("");
    setPostalCode("");
    setClientAvailability("");
    setDoRemark("");
    setSkuSearch("");
    setCollectSearch("");
    setDeliverItems([]);
    setCollectItems([]);

    // Auto-extract Recipient Name, Address, Postal Code from stored AWB PDF (+ OCR fallback)
    setAwbExtracting(true);
    try {
      const blobUrl = await fetchTiktokAwbBlobUrl(order.id);
      try {
        const extracted = await extractTiktokAwbRecipientFromBlobUrl(blobUrl);
        let name = extracted.recipient_name;
        let addr = extracted.delivery_address;
        let postal = extracted.postal_code;
        if ((!name || !addr || !postal) && extracted.pageImageBase64) {
          try {
            const ocr = await ocrTiktokAwbImage(extracted.pageImageBase64);
            if (!name && ocr.recipient_name) name = ocr.recipient_name;
            if (!addr && ocr.delivery_address) addr = ocr.delivery_address;
            if (!postal && ocr.postal_code) postal = ocr.postal_code;
          } catch {
            // OCR fallback optional
          }
        }
        if (name) setRecipientName(name);
        if (addr) setDeliveryAddress(addr);
        if (postal) setPostalCode(postal);
      } finally {
        URL.revokeObjectURL(blobUrl);
      }
    } catch {
      // AWB may not exist yet; user can fill fields manually
    } finally {
      setAwbExtracting(false);
    }
  };

  const startEditRecoveryJob = (job: TiktokRecoveryJob) => {
    setEditingJobId(job.id);
    setShowRecoveryForm(true);
    setRecipientName(job.recipient_name || "");
    setDeliveryAddress(job.delivery_address || "");
    setPostalCode(job.postal_code || "");
    setClientAvailability(job.client_availability || "");
    setDoRemark(job.remark || "");
    setSkuSearch("");
    setCollectSearch("");
    setDeliverItems(
      Array.isArray(job.deliver_items)
        ? job.deliver_items.map((x) => ({ ...x, deduct_stock: x.deduct_stock !== false }))
        : []
    );
    setCollectItems(Array.isArray(job.collect_items) ? job.collect_items.map((x) => ({ ...x })) : []);
  };

  const handlePrintRecoveryPaper = async (order: TiktokOrderRecord, job: TiktokRecoveryJob) => {
    if (recoveryPdfUrl) {
      URL.revokeObjectURL(recoveryPdfUrl);
      setRecoveryPdfUrl(null);
    }
    setRecoveryPdfTitle(`Recovery Paper Job — ${job.id}`);
    setRecoveryPdfLoading(true);
    try {
      const issueRemarks = Array.isArray(order.issues)
        ? order.issues.map((i) => `[${i.title || "Issue"}] ${i.note || ""}`.trim()).filter(Boolean)
        : [];
      const url = await buildTiktokRecoveryJobPdfBlobUrl({
        id: job.id,
        order_id: order.id,
        shop_name: order.shop_name || order.shop_id,
        recipient_name: job.recipient_name,
        recipient_phone: job.recipient_phone,
        delivery_address: job.delivery_address,
        postal_code: job.postal_code,
        client_availability: job.client_availability,
        remark: job.remark,
        issue_remarks: issueRemarks,
        deliver_items: job.deliver_items,
        collect_items: job.collect_items,
        created_at: job.created_at,
      });
      setRecoveryPdfUrl(url);
    } catch (err) {
      setRecoveryPdfTitle("");
      notifications.show({
        color: "red",
        title: "Failed to Generate Paper Job",
        message: err instanceof Error ? err.message : "Could not generate PDF.",
      });
    } finally {
      setRecoveryPdfLoading(false);
    }
  };

  const tiktokSettingsQuery = useQuery({
    queryKey: ["tiktok", "settings"],
    queryFn: fetchTiktokSettings,
  });

  const [sendingPrinterJobId, setSendingPrinterJobId] = useState<string | null>(null);
  const handleSendRecoveryToPrinter = async (
    order: TiktokOrderRecord,
    job: TiktokRecoveryJob
  ) => {
    setSendingPrinterJobId(job.id);
    try {
      const issueRemarks = Array.isArray(order.issues)
        ? order.issues.map((i) => `[${i.title || "Issue"}] ${i.note || ""}`.trim()).filter(Boolean)
        : [];
      const printScale =
        (Number(tiktokSettingsQuery.data?.settings?.awb_print_scale) || 65) / 100;
      const pdfBase64 = await buildTiktokRecoveryJobThermalPdfBase64(
        {
          id: job.id,
          order_id: order.id,
          shop_name: order.shop_name || order.shop_id,
          recipient_name: job.recipient_name,
          delivery_address: job.delivery_address,
          postal_code: job.postal_code,
          client_availability: job.client_availability,
          remark: job.remark,
          issue_remarks: issueRemarks,
          deliver_items: job.deliver_items,
          collect_items: job.collect_items,
          created_at: job.created_at,
        },
        printScale
      );
      await sendTiktokRecoveryJobToPrinter(
        order.id,
        job.id,
        pdfBase64,
        currentUser?.name || "Admin"
      );
      notifications.show({
        color: "teal",
        title: "Sent to Printer",
        message: `${job.id} queued to iB Pending Printer R2.`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Failed to Send to Printer",
        message: err instanceof Error ? err.message : "Could not queue print job.",
      });
    } finally {
      setSendingPrinterJobId(null);
    }
  };

  const addDeliverSku = (sku: string | null) => {
    if (!sku) return;
    const prod = (catalogQuery.data?.products || []).find((p) => p.sku === sku);
    if (!prod) return;
    setDeliverItems((prev) => {
      const idx = prev.findIndex((r) => r.sku === prod.sku);
      if (idx >= 0) {
        return prev.map((r, i) => (i === idx ? { ...r, qty: r.qty + 1 } : r));
      }
      return [
        ...prev,
        {
          sku: prod.sku,
          product_name: prod.product_name,
          qty: 1,
          uom: "EA",
          deduct_stock: true,
        },
      ];
    });
    setSkuSearch("");
  };

  const addCollectSku = (sku: string | null) => {
    if (!sku) return;
    const prod = (catalogQuery.data?.products || []).find((p) => p.sku === sku);
    if (!prod) return;
    setCollectItems((prev) => {
      const idx = prev.findIndex((r) => r.sku === prod.sku);
      if (idx >= 0) {
        return prev.map((r, i) => (i === idx ? { ...r, qty: r.qty + 1 } : r));
      }
      return [
        ...prev,
        {
          sku: prod.sku,
          product_name: prod.product_name,
          qty: 1,
          uom: "EA",
        },
      ];
    });
    setCollectSearch("");
  };

  const reportMutation = useMutation({
    mutationFn: (vars: { mode: "add" | "edit" | "delete"; issueId?: string }) => {
      if (!problemOrder) throw new Error("No order selected.");
      return reportTiktokOrderProblem(problemOrder.id, {
        mode: vars.mode,
        issue_id: vars.issueId,
        reason,
        remark: problemRemark.trim(),
        reported_by: currentUser?.name || "Admin",
      });
    },
    onSuccess: (res, vars) => {
      const msg =
        vars.mode === "delete"
          ? "Problem remark removed."
          : vars.mode === "edit"
            ? "Problem remark updated."
            : "Problem remark added.";
      notifications.show({
        title: vars.mode === "delete" ? "Problem Removed" : "Problem Saved",
        message: msg,
        color: "teal",
      });
      if (res.order) {
        setProblemOrder(res.order);
      }
      setEditingIssueId(null);
      setReason("Missing Item");
      setProblemRemark("");
      queryClient.invalidateQueries({ queryKey: ["tiktok", "orders"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
    },
    onError: (err: Error) => {
      notifications.show({
        title: "Failed to Update Problem",
        message: err.message,
        color: "red",
      });
    },
  });

  const recoveryJobMutation = useMutation({
    mutationFn: (vars: { mode: "add" | "edit" | "delete"; jobId?: string }) => {
      if (!recoveryOrder) throw new Error("No order selected.");
      return manageTiktokRecoveryJob(recoveryOrder.id, {
        mode: vars.mode,
        job_id: vars.jobId,
        recipient_name: recipientName.trim(),
        delivery_address: deliveryAddress.trim(),
        postal_code: postalCode.trim(),
        client_availability: clientAvailability.trim(),
        remark: doRemark.trim(),
        deliver_items: deliverItems,
        collect_items: collectItems,
        actor: currentUser?.name || "Admin",
      });
    },
    onSuccess: (res, vars) => {
      notifications.show({
        title:
          vars.mode === "delete"
            ? "Recovery Job Deleted"
            : vars.mode === "edit"
              ? "Recovery Job Updated"
              : "Recovery Job Created",
        message:
          vars.mode === "delete"
            ? "Recovery job removed."
            : `Saved ${res.job?.id || "Recovery Job"} — ready in OA TikTok App.`,
        color: "teal",
      });
      if (res.order) {
        setRecoveryOrder(res.order);
      }
      setShowRecoveryForm(false);
      setEditingJobId(null);
      queryClient.invalidateQueries({ queryKey: ["tiktok", "orders"] });
      queryClient.invalidateQueries({ queryKey: ["tiktok", "recovery-jobs"] });
    },
    onError: (err: Error) => {
      notifications.show({
        title: "Recovery Job Failed",
        message: err.message,
        color: "red",
      });
    },
  });

  const orders = ordersQuery.data?.orders || [];
  const total = ordersQuery.data?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / pageLimit));

  const selectedShopName = useMemo(() => {
    if (!selectedShop || selectedShop === "all") return null;
    const found = (shopsQuery.data?.shops || []).find((s) => s.id === selectedShop);
    return found?.name || null;
  }, [selectedShop, shopsQuery.data?.shops]);

  return (
    <Paper withBorder h="100%" style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* Top Header Bar (matches B2B Orders) */}
      <Group
        px="md"
        py="sm"
        justify="space-between"
        style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
      >
        <Box>
          <Text size="md" fw={700}>
            {parentTab === "orders" ? "TikTok Orders" : "TikTok Output"}
          </Text>
          <Text size="xs" c="dimmed">
            {parentTab === "orders"
              ? "Review TikTok shop orders, track fulfillment status, and manage problem replacements."
              : "Monthly output summary per TikTok shop, Million Ref stock-out & single monthly invoice/payment."}
          </Text>
        </Box>

        <Group gap="sm" wrap="nowrap">
          {parentTab === "orders" ? (
            <Button
              size="xs"
              leftSection={<IconRefresh size={14} />}
              loading={syncing}
              onClick={handleStartLiveSync}
            >
              Re-Sync
            </Button>
          ) : (
            <Button
              size="xs"
              onClick={() => setCreateOutputSignal((n) => n + 1)}
            >
              Create Summary Output
            </Button>
          )}
          <Select
            aria-label="Filter by TikTok Shop"
            placeholder="All TikTok Shops"
            data={shopOptions}
            value={selectedShop}
            onChange={(val) => {
              setSelectedShop(val || "all");
              setPage(1);
            }}
            w={210}
            size="xs"
          />
          <Tabs
            value={parentTab}
            onChange={(v) => setParentTab((v as "orders" | "output") || "orders")}
          >
            <Tabs.List>
              <Tabs.Tab value="orders">TikTok Orders</Tabs.Tab>
              <Tabs.Tab value="output">TikTok Output</Tabs.Tab>
            </Tabs.List>
          </Tabs>
        </Group>
      </Group>

      {parentTab === "output" ? (
        <Box flex={1} mih={0} p="md" style={{ display: "flex", flexDirection: "column" }}>
          <TiktokOutputContent
            selectedShopName={selectedShopName}
            hideShopFilter
            createModalSignal={createOutputSignal}
          />
        </Box>
      ) : (
        <>

      {(syncing || syncMessage) && (
        <Box
          px="md"
          py="xs"
          style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
        >
          <Group justify="space-between" mb={4}>
            <Text size="xs" fw={600}>
              {syncMessage}
            </Text>
            <Group gap="sm">
              {syncStats && (
                <Text size="xs" c="dimmed">
                  New: <strong>{syncStats.new_count ?? 0}</strong> · Updated:{" "}
                  <strong>{syncStats.updated_count ?? 0}</strong>
                </Text>
              )}
              {!syncing && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => setSyncMessage("")}
                >
                  Dismiss
                </Button>
              )}
            </Group>
          </Group>
          <Progress value={syncProgress} size="sm" animated={syncing} />
        </Box>
      )}

      {/* Body (matches B2B Orders) */}
      <Stack flex={1} mih={0} p="md" gap="md">
        <Group justify="space-between" align="center" wrap="nowrap">
          <Group gap="xs" align="center" wrap="nowrap">
            <Tabs
              value={activeTab}
              onChange={(val) => {
                setActiveTab((val as OrderTab) || "pending");
                setPage(1);
              }}
            >
              <Tabs.List>
                <Tabs.Tab value="pending">Pending</Tabs.Tab>
                <Tabs.Tab value="awaiting_collection">Awaiting Collection</Tabs.Tab>
                <Tabs.Tab value="in_transit">In Transit</Tabs.Tab>
                <Tabs.Tab value="all">All</Tabs.Tab>
              </Tabs.List>
            </Tabs>
            {activeTab === "all" && (
              <Select
                aria-label="Filter All Orders Status"
                data={[
                  { value: "complete", label: "Complete" },
                  { value: "complete_with_issue", label: "Complete with Issue" },
                  { value: "cancel", label: "Cancel" },
                  { value: "all", label: "All" },
                ]}
                value={allSubFilter}
                onChange={(val) => {
                  setAllSubFilter((val as AllSubFilter) || "complete");
                  setPage(1);
                }}
                w={185}
                size="sm"
                allowDeselect={false}
              />
            )}
          </Group>

          <Group gap="xs" wrap="wrap">
            {isDateRangeTab && (
              <Group gap="xs" wrap="nowrap">
                <TextInput
                  type="date"
                  aria-label="From Date"
                  value={fromDateInput}
                  onChange={(e) => setFromDateInput(e.currentTarget.value)}
                  size="xs"
                  h={36}
                  styles={{ input: { height: 36 } }}
                />
                <Text size="xs" c="dimmed">
                  to
                </Text>
                <TextInput
                  type="date"
                  aria-label="To Date"
                  value={toDateInput}
                  onChange={(e) => setToDateInput(e.currentTarget.value)}
                  size="xs"
                  h={36}
                  styles={{ input: { height: 36 } }}
                />
              </Group>
            )}
            {isDateRangeTab && (
              <Button
                size="xs"
                h={36}
                leftSection={<IconSearch size={14} />}
                onClick={handleApplyFilterSearch}
              >
                Search
              </Button>
            )}
            <ExpandableSearchInput
              value={searchInput}
              onChange={(e) => {
                const val = e.currentTarget.value;
                setSearchInput(val);
                if (!isDateRangeTab) {
                  setAppliedSearch(val.trim());
                  setPage(1);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleApplyFilterSearch();
              }}
            />
          </Group>
        </Group>

        {/* Table Container (matches B2B Orders) */}
        <Box
          flex={1}
          mih={0}
          style={{
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            border: "1px solid var(--mantine-color-default-border)",
            borderRadius: "var(--mantine-radius-default)",
          }}
        >
          <ScrollArea flex={1}>
            {ordersQuery.isLoading ? (
              <Group justify="center" py="xl">
                <Loader size="sm" />
                <Text size="xs" c="dimmed">
                  Loading TikTok orders...
                </Text>
              </Group>
            ) : ordersQuery.isError ? (
              <Box p="md">
                <Alert color="red" title="Failed to load TikTok orders">
                  {(ordersQuery.error as Error)?.message || "Unknown error"}
                </Alert>
              </Box>
            ) : orders.length === 0 ? (
              <Text size="sm" c="dimmed" ta="center" py="xl">
                No TikTok orders found in this view.
              </Text>
            ) : (
              <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>Order / Date</Table.Th>
                    <Table.Th>Shop</Table.Th>
                    <Table.Th>Items</Table.Th>
                    <Table.Th>Courier / Tracking</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th w={105} ta="right">Amount</Table.Th>
                    <Table.Th ta="right">Action</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {orders.map((order) => {
                    const firstItem = order.items?.[0];
                    const extraCount = Math.max(0, (order.items?.length || 0) - 1);
                    const hasReportedProblem = Boolean(
                      order.problem_report?.reported_at || (order.issues?.length || 0) > 0
                    );
                    const hasDo = Boolean(order.problem_report?.do_number);

                    return (
                      <Table.Tr key={order.id}>
                        <Table.Td>
                          <Text size="xs" fw={500}>
                            {order.id}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {formatDateTimeDMY(order.create_time)}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">
                            {order.shop_name || order.shop_id || "-"}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {order.recipient_name || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td maw={260}>
                          {firstItem ? (
                            <Group gap="xs" wrap="nowrap">
                              {firstItem.sku_image && (
                                <Image
                                  src={firstItem.sku_image}
                                  w={32}
                                  h={32}
                                  radius="sm"
                                  fit="cover"
                                />
                              )}
                              <Box style={{ minWidth: 0 }}>
                                <Text size="xs" truncate>
                                  {firstItem.product_name || firstItem.seller_sku}
                                </Text>
                                <Text size="xs" c="dimmed">
                                  {firstItem.seller_sku} × {firstItem.quantity || 1}
                                  {extraCount > 0 ? ` (+${extraCount} more)` : ""}
                                </Text>
                              </Box>
                            </Group>
                          ) : (
                            <Text size="xs" c="dimmed">
                              -
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">
                            {order.shipping_provider || "-"}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {order.tracking_number || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" fw={500}>
                            {formatStatusText(order.actual_status)}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {order.packed_by
                              ? `Packed: ${order.packed_by}`
                              : order.system_status || "Unpacked"}
                          </Text>
                          {hasReportedProblem && !hasDo && (
                            <Text size="xs" c="orange" fw={500}>
                              {(order.issues?.length || 0) > 1
                                ? `${order.issues.length} Problems Reported`
                                : "Problem Reported"}
                            </Text>
                          )}
                          {hasDo && (
                            <Text size="xs" c="teal" fw={500}>
                              DO: {order.problem_report?.do_number}
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <Group justify="flex-end" gap={4} wrap="nowrap">
                            <Text size="xs" c="dimmed">
                              {order.currency || "SGD"}$
                            </Text>
                            <Text
                              size="xs"
                              fw={500}
                              w={46}
                              ta="right"
                              style={{ fontVariantNumeric: "tabular-nums" }}
                            >
                              {Number(order.total_amount || 0).toFixed(2)}
                            </Text>
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <Group justify="flex-end" wrap="nowrap">
                            <SplitActionButton
                              label="View"
                              onClick={() => setDetailOrder(order)}
                            >
                              <Menu.Item
                                onClick={() => void handleOpenAwb(order)}
                              >
                                Open AWB
                              </Menu.Item>
                              {activeTab === "all" && (
                                <Menu.Item
                                  style={!canEdit ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                                  onClick={() => openEditSkuModal(order)}
                                >
                                  Edit Seller SKU
                                </Menu.Item>
                              )}
                              <Menu.Item
                                onClick={() => setLogsOrder(order)}
                              >
                                Logs
                              </Menu.Item>
                              {activeTab === "all" && order.tab === "complete" && (
                                <>
                                  <Menu.Item
                                    color="orange"
                                    onClick={() => openReportProblemModal(order)}
                                  >
                                    Report Problem
                                  </Menu.Item>
                                  {hasReportedProblem && (
                                    <Menu.Item
                                      color="teal"
                                      onClick={() => openRecoveryLogsModal(order)}
                                    >
                                      Recovery Logs
                                    </Menu.Item>
                                  )}
                                </>
                              )}
                            </SplitActionButton>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            )}
          </ScrollArea>

          <TablePaginationFooter
            page={page}
            totalPages={totalPages}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(val) => {
              setPageSize(val);
              setPage(1);
            }}
            totalCount={total}
            countLabel="Orders"
            pageSizeOptions={["50", "100", "300"]}
          />
        </Box>
      </Stack>

      {/* View Order Modal */}
      <Modal
        opened={Boolean(detailOrder)}
        onClose={() => setDetailOrder(null)}
        title={`TikTok Order ${detailOrder?.id || ""}`}
        size="lg"
        centered
      >
        {detailOrder && (
          <Stack gap="sm">
            <Group justify="space-between">
              <Box>
                <Text size="xs" c="dimmed">
                  Shop
                </Text>
                <Text size="sm" fw={500}>
                  {detailOrder.shop_name}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Status
                </Text>
                <Text size="sm" fw={500}>
                  {formatStatusText(detailOrder.actual_status)}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Tracking
                </Text>
                <Text size="sm" fw={500}>
                  {detailOrder.tracking_number || "-"}
                </Text>
              </Box>
            </Group>

            <Divider />

            <Text size="xs" fw={600}>
              Order Items
            </Text>
            <Stack gap="xs">
              {(detailOrder.items || []).map((it, idx) => (
                <Group key={idx} justify="space-between" wrap="nowrap" gap="sm">
                  <Group gap="xs" wrap="nowrap" miw={0} flex={1}>
                    {it.sku_image && (
                      <Image
                        src={it.sku_image}
                        w={36}
                        h={36}
                        radius="sm"
                        fit="cover"
                        style={{ flexShrink: 0 }}
                      />
                    )}
                    <Box miw={0} flex={1}>
                      <Text size="xs" fw={500}>
                        {it.product_name}
                      </Text>
                      <Text size="xs" c="dimmed">
                        SKU: {it.seller_sku}
                      </Text>
                    </Box>
                  </Group>
                  <Text size="xs" fw={500} style={{ whiteSpace: "nowrap", flexShrink: 0 }}>
                    × {it.quantity || 1}
                  </Text>
                </Group>
              ))}
            </Stack>

            {(detailOrder.issues?.length || 0) > 0 && (
              <>
                <Divider />
                <Text size="xs" fw={600}>
                  Problem Remarks
                </Text>
                <Stack gap="xs">
                  {detailOrder.issues.map((iss, i) => (
                    <Alert key={i} color="orange" title={iss.title || "Problem"}>
                      <Text size="xs">{iss.note}</Text>
                    </Alert>
                  ))}
                </Stack>
              </>
            )}

            {detailOrder.problem_report?.do_number && (
              <Alert color="teal" title="Replacement Delivery Order">
                <Text size="xs">
                  Non-Sales DO: <strong>{detailOrder.problem_report.do_number}</strong>
                </Text>
              </Alert>
            )}
          </Stack>
        )}
      </Modal>

      {/* Logs Modal */}
      <Modal
        opened={Boolean(logsOrder)}
        onClose={() => setLogsOrder(null)}
        title={`Order Logs — ${logsOrder?.id || ""}`}
        size="lg"
        centered
      >
        {logsOrder && (
          <Stack gap="sm">
            {(logsOrder.before_pack_photo || logsOrder.proof_photo) && (
              <Group grow align="flex-start" gap="sm">
                <Box>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>
                    Before Pack (Picking)
                  </Text>
                  {logsOrder.before_pack_photo ? (
                    <Image
                      src={logsOrder.before_pack_photo}
                      radius="sm"
                      fit="cover"
                      bg="#F8FAFC"
                      style={{ width: "100%", maxWidth: 220, aspectRatio: "1 / 1", cursor: "pointer" }}
                      onClick={() => window.open(logsOrder.before_pack_photo, "_blank")}
                    />
                  ) : (
                    <Text size="xs" c="dimmed">
                      No picking photo
                    </Text>
                  )}
                </Box>
                <Box>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>
                    After Pack (Parcel)
                  </Text>
                  {logsOrder.proof_photo ? (
                    <Image
                      src={logsOrder.proof_photo}
                      radius="sm"
                      fit="cover"
                      bg="#F8FAFC"
                      style={{ width: "100%", maxWidth: 220, aspectRatio: "1 / 1", cursor: "pointer" }}
                      onClick={() => window.open(logsOrder.proof_photo, "_blank")}
                    />
                  ) : (
                    <Text size="xs" c="dimmed">
                      No pack photo
                    </Text>
                  )}
                </Box>
              </Group>
            )}

            <Divider />

            {(logsOrder.logs || []).length === 0 ? (
              <Text size="xs" c="dimmed">
                No logs recorded for this order.
              </Text>
            ) : (
              [...(logsOrder.logs || [])].reverse().map((log, idx) => (
                <Paper key={idx} withBorder p="xs" radius="sm">
                  <Group justify="space-between">
                    <Text size="xs" fw={700}>
                      {log.action || "Activity"}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {formatDateTimeDMY(log.timestamp)}
                    </Text>
                  </Group>
                  <Text size="xs" c="dimmed">
                    By: {log.actionBy || "-"}
                  </Text>
                  {log.remark && <Text size="xs" mt={4}>{log.remark}</Text>}
                  {log.photoUrl && (
                    <Image
                      src={log.photoUrl}
                      w={120}
                      h={120}
                      radius="sm"
                      fit="cover"
                      mt={6}
                      style={{ cursor: "pointer" }}
                      onClick={() => window.open(log.photoUrl, "_blank")}
                    />
                  )}
                </Paper>
              ))
            )}
          </Stack>
        )}
      </Modal>

      {/* Edit Seller SKU Modal */}
      <Modal
        opened={Boolean(editSkuOrder)}
        onClose={() => setEditSkuOrder(null)}
        title={`Edit Seller SKU — ${editSkuOrder?.id || ""}`}
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Overrides are saved separately without altering the original TikTok raw order data.
          </Text>

          {skuEdits.map((row, i) => (
            <Paper key={row.index} withBorder p="xs" radius="sm">
              <Stack gap="xs">
                <Box>
                  <Text size="xs" fw={600}>
                    {row.product_name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {row.sku_name ? `Variation: ${row.sku_name} · ` : ""}
                    Current: {row.original_sku}
                  </Text>
                </Box>
                <TextInput
                  label="Seller SKU"
                  placeholder="Enter Seller SKU (e.g. BESR-400G)"
                  size="xs"
                  value={row.seller_sku}
                  onChange={(e) => {
                    const val = e.currentTarget.value;
                    setSkuEdits((prev) =>
                      prev.map((item, idx) =>
                        idx === i ? { ...item, seller_sku: val } : item
                      )
                    );
                  }}
                />
              </Stack>
            </Paper>
          ))}

          <Checkbox
            label="Apply to other orders with the same Shop + Product Name + Variation (where Seller SKU is N/A)"
            size="xs"
            checked={applySameProduct}
            onChange={(e) => setApplySameProduct(e.currentTarget.checked)}
          />

          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setEditSkuOrder(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              loading={editSkuMutation.isPending}
              disabled={skuEdits.every((e) => !e.seller_sku.trim())}
              onClick={() => editSkuMutation.mutate()}
            >
              Save Seller SKU
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Open AWB PDF Blob Modal */}
      <PdfModule
        opened={Boolean(awbModalOrder)}
        onClose={closeAwbModal}
        title={`AWB PDF — ${awbModalOrder?.id || ""}`}
        pdfUrl={awbBlobUrl}
        loading={awbLoading}
        loadingText="Loading AWB PDF..."
      />

      {/* Report Problem Modal (Multiple Remarks: Add / Edit / Delete) */}
      <Modal
        opened={Boolean(problemOrder)}
        onClose={() => {
          setProblemOrder(null);
          setEditingIssueId(null);
          setProblemRemark("");
        }}
        title={`Report Problem — ${problemOrder?.id || ""}`}
        size="md"
        centered
      >
        <Stack gap="sm">
          {Array.isArray(problemOrder?.issues) && problemOrder.issues.length > 0 && (
            <Stack gap={0}>
              <Text size="xs" fw={600} c="dimmed" mb={4}>
                Reported Problems
              </Text>
              <Box
                style={{
                  borderTop: "1px solid var(--mantine-color-default-border)",
                  maxHeight: 220,
                  overflowY: "auto",
                }}
              >
                {problemOrder.issues.map((iss, idx) => {
                  const issId = String(iss.id || idx);
                  const isEditing = editingIssueId === issId;
                  return (
                    <Group
                      key={issId}
                      justify="space-between"
                      align="flex-start"
                      wrap="nowrap"
                      py="xs"
                      style={{
                        borderBottom: "1px solid var(--mantine-color-default-border)",
                      }}
                    >
                      <Box style={{ minWidth: 0, flex: 1 }}>
                        <Group gap="xs" wrap="wrap">
                          <Text size="xs" fw={600} c="orange">
                            {iss.title || "Issue"}
                          </Text>
                          {iss.reported_by && (
                            <Text size="xs" c="dimmed">
                              by {iss.reported_by}
                            </Text>
                          )}
                          {iss.reported_at && (
                            <Text size="xs" c="dimmed">
                              {formatDateTimeDMY(iss.reported_at)}
                            </Text>
                          )}
                        </Group>
                        <Text size="xs" mt={2} style={{ whiteSpace: "pre-wrap" }}>
                          {iss.note || "-"}
                        </Text>
                      </Box>
                      <Group gap="xs" wrap="nowrap">
                        <Button
                          size="compact-xs"
                          variant={isEditing ? "filled" : "default"}
                          disabled={reportMutation.isPending}
                          onClick={() => {
                            setEditingIssueId(issId);
                            setReason(iss.title || "Missing Item");
                            setProblemRemark(iss.note || "");
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          color="red"
                          loading={
                            reportMutation.isPending &&
                            reportMutation.variables?.mode === "delete" &&
                            reportMutation.variables?.issueId === issId
                          }
                          disabled={reportMutation.isPending}
                          onClick={() =>
                            reportMutation.mutate({ mode: "delete", issueId: issId })
                          }
                        >
                          Delete
                        </Button>
                      </Group>
                    </Group>
                  );
                })}
              </Box>
            </Stack>
          )}

          <Select
            label={editingIssueId ? "Edit Problem Type" : "Problem Type"}
            data={["Missing Item", "Damaged", "Wrong Item", "Other"]}
            value={reason}
            onChange={(val) => setReason(val || "Missing Item")}
            size="xs"
            required
          />
          <Textarea
            label={editingIssueId ? "Edit Remark" : "Add Remark"}
            placeholder="Describe the issue (missing/damaged details, customer request, etc.)"
            value={problemRemark}
            onChange={(e) => setProblemRemark(e.currentTarget.value)}
            size="xs"
            rows={3}
            required
          />
          <Group justify="flex-end" mt="xs">
            {editingIssueId ? (
              <Button
                variant="default"
                size="xs"
                onClick={() => {
                  setEditingIssueId(null);
                  setReason("Missing Item");
                  setProblemRemark("");
                }}
              >
                Cancel Edit
              </Button>
            ) : (
              <Button
                variant="default"
                size="xs"
                onClick={() => {
                  setProblemOrder(null);
                  setEditingIssueId(null);
                  setProblemRemark("");
                }}
              >
                Close
              </Button>
            )}
            <Button
              size="xs"
              color="orange"
              loading={
                reportMutation.isPending &&
                reportMutation.variables?.mode !== "delete"
              }
              disabled={!problemRemark.trim()}
              onClick={() =>
                reportMutation.mutate(
                  editingIssueId
                    ? { mode: "edit", issueId: editingIssueId }
                    : { mode: "add" }
                )
              }
            >
              {editingIssueId ? "Update Problem" : "Add Problem"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Recovery Logs & Create Recovery Job Modal */}
      <Modal
        opened={Boolean(recoveryOrder)}
        onClose={() => {
          setRecoveryOrder(null);
          setShowRecoveryForm(false);
          setEditingJobId(null);
        }}
        title={`Recovery Logs — ${recoveryOrder?.id || ""}`}
        size="xl"
        centered
      >
        {recoveryOrder && (
          <Stack gap="sm">
            {Array.isArray(recoveryOrder.issues) && recoveryOrder.issues.length > 0 && (
              <Box
                pb="xs"
                style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
              >
                <Text size="xs" fw={600} c="dimmed" mb={4}>
                  Reported Problems
                </Text>
                <Stack gap={4}>
                  {recoveryOrder.issues.map((iss, idx) => (
                    <Text key={iss.id || idx} size="xs">
                      <Text span fw={600} c="orange">
                        [{iss.title || "Issue"}]
                      </Text>{" "}
                      {iss.note || "-"}
                    </Text>
                  ))}
                </Stack>
              </Box>
            )}

            {!showRecoveryForm ? (
              <>
                <Group justify="space-between" align="center">
                  <Text size="xs" fw={600} c="dimmed">
                    Recovery Jobs
                  </Text>
                  <Button
                    size="xs"
                    color="teal"
                    onClick={() => void startCreateRecoveryJob(recoveryOrder)}
                  >
                    Create Recovery Job
                  </Button>
                </Group>

                {!Array.isArray(recoveryOrder.recovery_jobs) ||
                recoveryOrder.recovery_jobs.length === 0 ? (
                  <Text size="xs" c="dimmed" py="md" ta="center">
                    No recovery jobs yet. Click &quot;Create Recovery Job&quot; to create one.
                  </Text>
                ) : (
                  <Stack gap={0} style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}>
                    {recoveryOrder.recovery_jobs.map((job) => (
                      <Box
                        key={job.id}
                        py="xs"
                        style={{
                          borderBottom: "1px solid var(--mantine-color-default-border)",
                        }}
                      >
                        <Group justify="space-between" align="flex-start" wrap="nowrap">
                          <Box style={{ minWidth: 0, flex: 1 }}>
                            <Group gap="xs" wrap="wrap">
                              <Text size="xs" fw={700}>
                                {job.id}
                              </Text>
                              <Text
                                size="xs"
                                fw={600}
                                c={job.status === "Completed" ? "green" : "orange"}
                              >
                                {job.status || "Pending"}
                              </Text>
                              {job.created_at && (
                                <Text size="xs" c="dimmed">
                                  {formatDateTimeDMY(job.created_at)}
                                </Text>
                              )}
                            </Group>
                            <Text size="xs" mt={2}>
                              <strong>{job.recipient_name}</strong>
                              {job.recipient_phone ? ` (${job.recipient_phone})` : ""} —{" "}
                              {job.delivery_address}
                              {job.postal_code ? ` Singapore ${job.postal_code}` : ""}
                            </Text>
                            {job.client_availability && (
                              <Text size="xs" c="blue" mt={2}>
                                Deal Time / Instruction: {job.client_availability}
                              </Text>
                            )}
                            {Array.isArray(job.deliver_items) && job.deliver_items.length > 0 && (
                              <Text size="xs" c="dimmed" mt={2}>
                                Deliver:{" "}
                                {job.deliver_items
                                  .map(
                                    (it) =>
                                      `${it.product_name || it.sku} × ${it.qty} ${it.uom} (${
                                        it.deduct_stock !== false ? "Stock Out" : "No Stock Out"
                                      })`
                                  )
                                  .join(", ")}
                              </Text>
                            )}
                            {Array.isArray(job.collect_items) && job.collect_items.length > 0 && (
                              <Text size="xs" c="dimmed" mt={2}>
                                Collect Back:{" "}
                                {job.collect_items
                                  .map((it) => `${it.product_name || it.sku} × ${it.qty} ${it.uom}`)
                                  .join(", ")}
                              </Text>
                            )}
                            {job.remark && (
                              <Text size="xs" c="dimmed" mt={2}>
                                Remark: {job.remark}
                              </Text>
                            )}
                          </Box>

                          <SplitActionButton
                            label="Print Paper"
                            loading={sendingPrinterJobId === job.id}
                            onClick={() => void handlePrintRecoveryPaper(recoveryOrder, job)}
                          >
                            <Menu.Item
                              disabled={sendingPrinterJobId === job.id}
                              onClick={() => void handleSendRecoveryToPrinter(recoveryOrder, job)}
                            >
                              Send to Printer
                            </Menu.Item>
                            {job.status !== "Completed" && (
                              <>
                                <Menu.Item onClick={() => startEditRecoveryJob(job)}>
                                  Edit
                                </Menu.Item>
                                <Menu.Item
                                  color="red"
                                  disabled={recoveryJobMutation.isPending}
                                  onClick={() =>
                                    recoveryJobMutation.mutate({ mode: "delete", jobId: job.id })
                                  }
                                >
                                  Delete
                                </Menu.Item>
                              </>
                            )}
                          </SplitActionButton>
                        </Group>
                      </Box>
                    ))}
                  </Stack>
                )}

                <Group justify="flex-end" mt="xs">
                  <Button variant="default" size="xs" onClick={() => setRecoveryOrder(null)}>
                    Close
                  </Button>
                </Group>
              </>
            ) : (
              <Stack gap="sm">
                <Group justify="space-between" align="center">
                  <Text size="xs" fw={700}>
                    {editingJobId ? `Edit Recovery Job (${editingJobId})` : "Create Recovery Job"}
                  </Text>
                  {awbExtracting && (
                    <Text size="xs" c="dimmed">
                      Reading recipient &amp; address from AWB PDF...
                    </Text>
                  )}
                </Group>

                <Group align="flex-start" gap="md" wrap="nowrap">
                  <Stack gap="xs" flex={1} miw={0}>
                    <TextInput
                      label="Recipient Name"
                      placeholder="From AWB or type manually"
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.currentTarget.value)}
                      size="xs"
                      required
                    />
                    <Group gap="xs" wrap="nowrap">
                      <TextInput
                        label="Address"
                        placeholder="Full address (auto-filled from AWB)"
                        value={deliveryAddress}
                        onChange={(e) => setDeliveryAddress(e.currentTarget.value)}
                        size="xs"
                        flex={1}
                        required
                      />
                      <TextInput
                        label="Postal Code"
                        placeholder="123456"
                        value={postalCode}
                        onChange={(e) => setPostalCode(e.currentTarget.value)}
                        size="xs"
                        w={110}
                      />
                    </Group>
                  </Stack>

                  <Stack gap={6} flex={1} miw={0}>
                    <Textarea
                      label="Client Free Time / Instruction"
                      placeholder="e.g. 2pm - 5pm, Put at Door, Take from Outside"
                      value={clientAvailability}
                      onChange={(e) => setClientAvailability(e.currentTarget.value)}
                      size="xs"
                      rows={3}
                    />
                    <Group gap="xs">
                      {["Put at Door", "Take from Outside", "Meet Client"].map((preset) => (
                        <Button
                          key={preset}
                          size="compact-xs"
                          variant="default"
                          onClick={() =>
                            setClientAvailability((prev) =>
                              prev.trim() ? `${prev.trim()} · ${preset}` : preset
                            )
                          }
                        >
                          {preset}
                        </Button>
                      ))}
                    </Group>
                  </Stack>
                </Group>

                <Divider label="Deliver Items" labelPosition="left" />

                <Select
                  label="Search & Add Deliver SKU"
                  placeholder="Type SKU or product name..."
                  searchable
                  clearable
                  searchValue={skuSearch}
                  onSearchChange={setSkuSearch}
                  data={catalogSearchOptions}
                  value={null}
                  onChange={(val) => addDeliverSku(val)}
                  size="xs"
                  nothingFoundMessage={
                    catalogQuery.isLoading ? "Loading catalog..." : "No matching catalog SKU"
                  }
                />

                {deliverItems.length > 0 && (
                  <Stack gap="xs">
                    {deliverItems.map((it, idx) => (
                      <Group key={`del-${it.sku}-${idx}`} justify="space-between" wrap="nowrap">
                        <Box style={{ minWidth: 0, flex: 1 }}>
                          <Text size="xs" fw={600} truncate>
                            {it.product_name}
                          </Text>
                          <Text size="xs" c="dimmed">
                            SKU: {it.sku}
                          </Text>
                        </Box>
                        <Group gap="xs" wrap="nowrap">
                          <Checkbox
                            size="xs"
                            label="Stock Out"
                            checked={it.deduct_stock !== false}
                            onChange={(e) => {
                              const checked = e.currentTarget.checked;
                              setDeliverItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, deduct_stock: checked } : row
                                )
                              );
                            }}
                          />
                          <NumberInput
                            value={it.qty}
                            min={1}
                            max={9999}
                            w={75}
                            size="xs"
                            onChange={(val) => {
                              const qty = Math.max(1, Number(val || 1));
                              setDeliverItems((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, qty } : row))
                              );
                            }}
                          />
                          <Select
                            data={["EA", "CTN"]}
                            value={it.uom || "EA"}
                            w={75}
                            size="xs"
                            onChange={(val) => {
                              setDeliverItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, uom: val || "EA" } : row
                                )
                              );
                            }}
                          />
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            color="red"
                            onClick={() =>
                              setDeliverItems((prev) => prev.filter((_, i) => i !== idx))
                            }
                          >
                            Remove
                          </Button>
                        </Group>
                      </Group>
                    ))}
                  </Stack>
                )}

                <Divider label="Collect Items" labelPosition="left" />

                <Select
                  label="Search & Add Collect Item"
                  placeholder="Type SKU or product name..."
                  searchable
                  clearable
                  searchValue={collectSearch}
                  onSearchChange={setCollectSearch}
                  data={catalogSearchOptions}
                  value={null}
                  onChange={(val) => addCollectSku(val)}
                  size="xs"
                  nothingFoundMessage={
                    catalogQuery.isLoading ? "Loading catalog..." : "No matching catalog SKU"
                  }
                />

                {collectItems.length > 0 && (
                  <Stack gap="xs">
                    {collectItems.map((it, idx) => (
                      <Group key={`col-${it.sku}-${idx}`} justify="space-between" wrap="nowrap">
                        <Box style={{ minWidth: 0, flex: 1 }}>
                          <Text size="xs" fw={600} truncate>
                            {it.product_name}
                          </Text>
                          <Text size="xs" c="dimmed">
                            SKU: {it.sku}
                          </Text>
                        </Box>
                        <Group gap="xs" wrap="nowrap">
                          <NumberInput
                            value={it.qty}
                            min={1}
                            max={9999}
                            w={75}
                            size="xs"
                            onChange={(val) => {
                              const qty = Math.max(1, Number(val || 1));
                              setCollectItems((prev) =>
                                prev.map((row, i) => (i === idx ? { ...row, qty } : row))
                              );
                            }}
                          />
                          <Select
                            data={["EA", "CTN"]}
                            value={it.uom || "EA"}
                            w={75}
                            size="xs"
                            onChange={(val) => {
                              setCollectItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, uom: val || "EA" } : row
                                )
                              );
                            }}
                          />
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            color="red"
                            onClick={() =>
                              setCollectItems((prev) => prev.filter((_, i) => i !== idx))
                            }
                          >
                            Remove
                          </Button>
                        </Group>
                      </Group>
                    ))}
                  </Stack>
                )}

                <Textarea
                  label="Recovery Remark"
                  placeholder="Notes for TikTok App / Rider"
                  value={doRemark}
                  onChange={(e) => setDoRemark(e.currentTarget.value)}
                  size="xs"
                  rows={2}
                />

                <Group justify="flex-end" mt="xs">
                  <Button
                    variant="default"
                    size="xs"
                    onClick={() => {
                      setShowRecoveryForm(false);
                      setEditingJobId(null);
                    }}
                  >
                    Back
                  </Button>
                  <Button
                    size="xs"
                    color="teal"
                    loading={recoveryJobMutation.isPending}
                    disabled={
                      !recipientName.trim() ||
                      !deliveryAddress.trim() ||
                      (deliverItems.length === 0 && collectItems.length === 0)
                    }
                    onClick={() =>
                      recoveryJobMutation.mutate(
                        editingJobId
                          ? { mode: "edit", jobId: editingJobId }
                          : { mode: "add" }
                      )
                    }
                  >
                    {editingJobId ? "Update Recovery Job" : "Save Recovery Job"}
                  </Button>
                </Group>
              </Stack>
            )}
          </Stack>
        )}
      </Modal>

      {/* Recovery Paper Job PDF Modal */}
      <PdfModule
        opened={Boolean(recoveryPdfTitle) || recoveryPdfLoading}
        onClose={() => {
          setRecoveryPdfTitle("");
          if (recoveryPdfUrl) {
            URL.revokeObjectURL(recoveryPdfUrl);
            setRecoveryPdfUrl(null);
          }
        }}
        title={recoveryPdfTitle || "Recovery Paper Job"}
        pdfUrl={recoveryPdfUrl}
        loading={recoveryPdfLoading}
        loadingText="Generating A4 Paper Job..."
      />
        </>
      )}
    </Paper>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { ReturnOrdersPanel } from "./ReturnOrdersPage";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebouncedValue } from "@mantine/hooks";
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconExternalLink,
  IconPlus,
  IconSearch,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Center,
  Checkbox,
  Divider,
  FileInput,
  Flex,
  Group,
  Image,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Pagination,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  notifications,
} from "@/ui";
import {
  batchCreatePoOrders,
  counterGdnWithCn,
  createBuyerAddress,
  createBuyerPriceSheet,
  deleteOrder,
  fetchBuyerLocations,
  fetchBuyerPriceSheets,
  fetchBuyers,
  fetchCatalogProducts,
  fetchMillionDoQueue,
  fetchMillionSyncSettings,
  fetchOrderLogs,
  fetchOrders,
  fetchOrdersSetting,
  fetchPagedBuyerListingItems,
  parsePoPdf,
  pollMillionSync,
  quickRegisterBuyerListingItem,
  recordMillionInvoices,
  revokeDeliveryOrder,
  revokeOrderInvoice,
  saveDeliveryOrder,
  saveDraftDo,
  saveOrderInvoice,
  sendOrderToMillion,
  sendOrdersToMillionBatch,
  updateMillionSyncSettings,
  uploadOrderPoSnapshots,
  type MillionDoQueueMatch,
  type MillionSyncPollRow,
  type OrderLineItem,
  type OrderRecord,
  type ParsedPoLineItem,
} from "@/lib/api";
import { notifyApiError } from "@/lib/notifyApiError";
import {
  formatDateDMY,
  generateB2BPdfBlobUrl,
  syncOrderDoSnapshot,
  type B2BDocType,
  renderPdfFilePagesToDataUrls,
} from "../../../../shared/lib/pdfGenerator";
import { getStoredUser } from "@/lib/session";

type TabFilter = "Pending" | "In Progress" | "Complete" | "Issue" | "All" | "Deleted";

const BASE_STATUS_TABS: TabFilter[] = ["Pending", "In Progress", "Complete", "Issue", "All"];
const TABLE_HEADER_HEIGHT = 38;
const TABLE_ROW_HEIGHT = 48;

const DOC_MODAL_TITLES: Record<B2BDocType, string> = {
  PO: "Purchase Order",
  DO: "Delivery Order",
  GDN: "Goods Delivery Note",
  INV: "Tax Invoice",
};

function formatDateTimeDMY(epochMs: number): string {
  const d = new Date(epochMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${formatDateDMY(epochMs)} ${hh}:${mm}`;
}

interface DraftPoState {
  purchase_order_number: string;
  page_numbers: number[];
  already_exists: boolean;
  po_buyer_name: string;
  buyer_mismatch: boolean;
  detected_buyer_id: string | null;
  detected_buyer_name: string | null;
  delivery_date: string;
  delivery_to: string;
  location_name: string;
  delivery_address: string;
  postal_code: string;
  matched_address_id: string | null;
  matched_chain_name: string | null;
  items: ParsedPoLineItem[];
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read PDF file."));
    reader.readAsDataURL(file);
  });
}

function createEmptyLine(): OrderLineItem {
  return { sku: "", product_name: "", uom: "EA", unit_price: 0, qty: 1, remark: "" };
}

export function B2BOrdersPage() {
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const actorName = currentUser?.name || currentUser?.email || "Operator";
  const canViewDeleted =
    currentUser?.role === "Director" ||
    currentUser?.role === "Administrator" ||
    currentUser?.role === "Manager";
  const statusTabs: TabFilter[] = canViewDeleted
    ? [...BASE_STATUS_TABS, "Deleted"]
    : BASE_STATUS_TABS;

  const [orderMode, setOrderMode] = useState<"purchase" | "returns">("purchase");
  const [activeTab, setActiveTab] = useState<TabFilter>("Pending");
  const [search, setSearch] = useState("");
  const [debouncedSearch] = useDebouncedValue(search, 250);
  const [page, setPage] = useState(1);
  const [pageSizeStr, setPageSizeStr] = useState<string>("15");
  const pageSize = Number(pageSizeStr) || 15;

  // PDF Viewer state
  const [viewer, setViewer] = useState<{
    order: OrderRecord;
    docType: B2BDocType;
    blobUrl: string | null;
  } | null>(null);

  // Logs Modal state
  const [logsOrder, setLogsOrder] = useState<OrderRecord | null>(null);
  const [buyerGrnOrder, setBuyerGrnOrder] = useState<OrderRecord | null>(null);

  // Delete Purchase Order confirm modal state
  const [deleteConfirmOrder, setDeleteConfirmOrder] = useState<OrderRecord | null>(null);
  const [deleteReason, setDeleteReason] = useState("");

  // Batch Send to Million selection state
  const [selectedDocNumbers, setSelectedDocNumbers] = useState<string[]>([]);
  const [selectedInvDocs, setSelectedInvDocs] = useState<string[]>([]);
  const [millionInvModalRows, setMillionInvModalRows] = useState<
    Array<{
      doc_number: string;
      po_number: string;
      buyer_name: string;
      million_inv_number: string;
    }>
  >([]);

  // Sync DO (rptsdo1.xml comparison modal) state
  const [syncDoModalOpen, setSyncDoModalOpen] = useState(false);
  const [syncMillionOpen, setSyncMillionOpen] = useState(false);
  const [syncMillionRows, setSyncMillionRows] = useState<MillionSyncPollRow[]>([]);
  const [syncMillionTargetDocs, setSyncMillionTargetDocs] = useState<string[]>([]);
  const [syncMillionInvOnly, setSyncMillionInvOnly] = useState(false);
  const [syncMillionInitializing, setSyncMillionInitializing] = useState(false);

  // Bulk Generate DO's & INV's modal state
  const [bulkDoDrafts, setBulkDoDrafts] = useState<
    Array<{
      doc_number: string;
      po_number: string;
      delivery_date?: number;
      buyer_name: string;
      location_name: string;
      postal_code: string;
      delivery_address: string;
      billing_address: string;
      matched_address_id: string | null;
      do_number: string;
      items: OrderLineItem[];
      original_items: OrderLineItem[];
      buyer_details?: OrderRecord["buyer_details"];
      checked: boolean;
    }>
  >([]);
  const [bulkDoActiveIdx, setBulkDoActiveIdx] = useState(0);
  const [isChangingBulkDoLocation, setIsChangingBulkDoLocation] = useState(false);
  const [syncDoIdx, setSyncDoIdx] = useState(0);
  const [syncDoNumber, setSyncDoNumber] = useState("");
  const [syncDoLines, setSyncDoLines] = useState<
    Array<{
      sku: string;
      product_name: string;
      uom: string;
      po_qty: number | null;
      do_qty: number;
      unit_price: number;
      status_note: "Match" | "Qty Changed" | "Extra Item" | "Missing in DO" | "Excluded";
    }>
  >([]);

  // Generate / Edit Delivery Order Modal state
  const [doModalOrder, setDoModalOrder] = useState<OrderRecord | null>(null);
  const [doNumber, setDoNumber] = useState("");
  const [doLines, setDoLines] = useState<OrderLineItem[]>([]);
  const [doBuyerDetails, setDoBuyerDetails] = useState<OrderRecord["buyer_details"]>({});
  const [isChangingDoLocation, setIsChangingDoLocation] = useState(false);

  // Generate Invoice Modal state
  const [invModalOrder, setInvModalOrder] = useState<OrderRecord | null>(null);
  const [invNumber, setInvNumber] = useState("");
  const [invLines, setInvLines] = useState<OrderLineItem[]>([]);
  const [invBillingAddress, setInvBillingAddress] = useState("");
  const [invBillingPostal, setInvBillingPostal] = useState("");
  const [selectedBillingAddrId, setSelectedBillingAddrId] = useState<string | null>(null);
  const [isAddingInvBilling, setIsAddingInvBilling] = useState(false);
  const [isSavingInvBilling, setIsSavingInvBilling] = useState(false);

  // Upload PO OCR & Multi-PO Draft state
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [selectedBuyerId, setSelectedBuyerId] = useState<string | null>(null);
  const [isParsingPo, setIsParsingPo] = useState(false);
  const [draftPos, setDraftPos] = useState<DraftPoState[]>([]);
  const [activeDraftIdx, setActiveDraftIdx] = useState(0);
  const [catalogProducts, setCatalogProducts] = useState<
    Array<{ sku: string; product_name: string; uom: string; pack_size: string }>
  >([]);
  const [saveAddrChainId, setSaveAddrChainId] = useState<string | null>(null);
  const [saveAddrLocType, setSaveAddrLocType] = useState<"Outlet" | "DC">("Outlet");
  const [isSavingNewAddr, setIsSavingNewAddr] = useState(false);
  const [hasListingSheet, setHasListingSheet] = useState<boolean | null>(null);
  const [isCreatingSheet, setIsCreatingSheet] = useState(false);
  const [editingSkuCell, setEditingSkuCell] = useState<{
    poIdx: number;
    lineIdx: number;
  } | null>(null);
  const [registeringLineKey, setRegisteringLineKey] = useState<string | null>(null);

  const buyersQuery = useQuery({
    queryKey: ["buyers"],
    queryFn: fetchBuyers,
  });

  const buyers = buyersQuery.data?.buyers || [];
  const buyerOptions = buyers.map((b) => ({
    value: b.id,
    label: b.company_code ? `${b.buyer_name} (${b.company_code})` : b.buyer_name,
  }));
  const selectedBuyer = buyers.find((b) => b.id === selectedBuyerId) || null;

  const ordersSettingQuery = useQuery({
    queryKey: ["orders-setting"],
    queryFn: fetchOrdersSetting,
  });
  const flowMode = ordersSettingQuery.data?.setting?.b2b_flow_mode || "finance_first";

  const locationsQuery = useQuery({
    queryKey: ["buyer-locations", selectedBuyerId],
    queryFn: () => fetchBuyerLocations(selectedBuyerId!),
    enabled: Boolean(selectedBuyerId),
  });
  const savedChains = locationsQuery.data?.chains || [];
  const chainOptions = savedChains.map((c) => ({
    value: c.id,
    label: c.chain_name,
  }));
  const savedAddresses = locationsQuery.data?.addresses || [];
  const addressOptions = savedAddresses.map((a) => ({
    value: a.id,
    label: `${a.location_type}: ${a.location_name}${a.outlet_id ? ` (${a.outlet_id})` : ""}`,
  }));

  const doBuyerIdForLocations =
    doModalOrder?.buyer_details?.buyer_id ||
    buyers.find(
      (b) =>
        b.buyer_name.trim().toLowerCase() ===
        (doModalOrder?.buyer_details?.buyer_name || "").trim().toLowerCase()
    )?.id ||
    null;

  const doLocationsQuery = useQuery({
    queryKey: ["buyer-locations", doBuyerIdForLocations],
    queryFn: () => fetchBuyerLocations(doBuyerIdForLocations!),
    enabled: Boolean(doModalOrder && doBuyerIdForLocations),
  });

  const bulkActiveDraft = bulkDoDrafts[bulkDoActiveIdx] || bulkDoDrafts[0];
  const bulkActiveBuyerId =
    bulkActiveDraft?.buyer_details?.buyer_id ||
    buyers.find(
      (b) =>
        b.buyer_name.trim().toLowerCase() ===
        (bulkActiveDraft?.buyer_name || "").trim().toLowerCase()
    )?.id ||
    null;
  const bulkDoLocationsQuery = useQuery({
    queryKey: ["buyer-locations", bulkActiveBuyerId],
    queryFn: () => fetchBuyerLocations(bulkActiveBuyerId!),
    enabled: Boolean(bulkDoDrafts.length > 0 && bulkActiveBuyerId),
  });
  const bulkDoSavedAddresses = bulkDoLocationsQuery.data?.addresses || [];
  const bulkDoAddressOptions = bulkDoSavedAddresses.map((a) => ({
    value: a.id,
    label: `${a.location_type}: ${a.location_name}${a.outlet_id ? ` (${a.outlet_id})` : ""}`,
  }));

  const formatBuyerBillingAddress = (
    addrs: Array<{ address_type?: string; address: string; postal_code?: string }>
  ) => {
    const found = addrs.find(
      (a) => a.address_type === "billing" || a.address_type === "both"
    );
    if (!found) return "";
    return found.postal_code
      ? `${found.address}, ${found.postal_code}`
      : found.address;
  };

  useEffect(() => {
    if (!doModalOrder) return;
    const addrs = doLocationsQuery.data?.addresses || [];
    const regBilling = formatBuyerBillingAddress(addrs);
    if (regBilling && !doBuyerDetails?.billing_address?.trim()) {
      setDoBuyerDetails((prev) =>
        prev?.billing_address?.trim()
          ? prev
          : { ...(prev || {}), billing_address: regBilling }
      );
    }
  }, [doModalOrder, doLocationsQuery.data]);

  const catalogProductsQuery = useQuery({
    queryKey: ["buyer-listing-catalog"],
    queryFn: fetchCatalogProducts,
    staleTime: 30 * 60_000,
  });
  const buyerSheetsQuery = useQuery({
    queryKey: ["buyer-price-sheets"],
    queryFn: fetchBuyerPriceSheets,
    staleTime: 30 * 60_000,
  });
  const doBuyerSheetId = useMemo(() => {
    if (!doBuyerIdForLocations) return null;
    const sheets = buyerSheetsQuery.data?.sheets || [];
    return (
      sheets.find(
        (s) =>
          s.buyer_id === doBuyerIdForLocations ||
          (Array.isArray(s.buyer_ids) && s.buyer_ids.includes(doBuyerIdForLocations))
      )?.id || null
    );
  }, [buyerSheetsQuery.data, doBuyerIdForLocations]);
  const doBuyerListingQuery = useQuery({
    queryKey: ["buyer-listing-items-for-do", doBuyerSheetId],
    queryFn: () => fetchPagedBuyerListingItems({ sheetId: doBuyerSheetId, limit: 500 }),
    enabled: Boolean(doModalOrder && doBuyerSheetId),
    staleTime: 60_000,
  });

  const packQtyBySku = useMemo(() => {
    const parsePack = (raw?: string | number | null): number => {
      if (typeof raw === "number" && raw > 0) return raw;
      if (typeof raw === "string") {
        const m = raw.trim().match(/(\d+)/);
        if (m && Number(m[1]) > 0) return Number(m[1]);
      }
      return 1;
    };
    const map: Record<string, number> = {};
    for (const p of catalogProductsQuery.data?.products || []) {
      const key = (p.sku || "").trim().toUpperCase();
      if (key) map[key] = parsePack(p.pack_size);
    }
    for (const item of doBuyerListingQuery.data?.items || []) {
      const key = (item.product_sku || "").trim().toUpperCase();
      if (key) map[key] = parsePack(item.pack_size);
    }
    return map;
  }, [catalogProductsQuery.data, doBuyerListingQuery.data]);

  useEffect(() => {
    if (!doModalOrder) return;
    if (
      catalogProductsQuery.isLoading ||
      buyerSheetsQuery.isLoading ||
      (doBuyerSheetId && doBuyerListingQuery.isLoading)
    ) {
      return;
    }
    setDoLines((prev) => {
      let changed = false;
      const next = prev.map((line) => {
        if (line.packing && line.packing > 0) return line;
        const resolved = packQtyBySku[(line.sku || "").trim().toUpperCase()] || 1;
        changed = true;
        return { ...line, packing: resolved };
      });
      return changed ? next : prev;
    });
  }, [
    doModalOrder,
    packQtyBySku,
    catalogProductsQuery.isLoading,
    buyerSheetsQuery.isLoading,
    doBuyerSheetId,
    doBuyerListingQuery.isLoading,
  ]);
  const doSavedChains = doLocationsQuery.data?.chains || [];
  const doSavedAddresses = doLocationsQuery.data?.addresses || [];
  const doLocationOptions = doSavedAddresses.map((a) => {
    const ch = doSavedChains.find((c) => c.id === a.chain_id)?.chain_name;
    return {
      value: a.id,
      label: `${a.location_name}${a.outlet_id ? ` (${a.outlet_id})` : ""}${ch ? ` — ${ch}` : ""}`,
    };
  });

  const ordersQuery = useQuery({
    queryKey: ["orders", "B2B", activeTab, debouncedSearch, page, pageSize],
    queryFn: () =>
      fetchOrders({
        channel: "B2B",
        status: activeTab,
        search: debouncedSearch,
        page,
        limit: pageSize,
      }),
    placeholderData: keepPreviousData,
  });

  const invBuyerId = invModalOrder?.buyer_details?.buyer_id || "";
  const invBuyerAddressesQuery = useQuery({
    queryKey: ["buyer-locations", invBuyerId],
    queryFn: () => fetchBuyerLocations(invBuyerId),
    enabled: Boolean(invBuyerId),
  });
  const billingAddressList = useMemo(() => {
    const addrs = invBuyerAddressesQuery.data?.addresses || [];
    return addrs.filter(
      (a) => a.address_type === "billing" || a.address_type === "both"
    );
  }, [invBuyerAddressesQuery.data]);
  const billingAddressOptions = useMemo(
    () =>
      billingAddressList.map((a) => ({
        value: a.id,
        label: a.postal_code ? `${a.address}, ${a.postal_code}` : a.address,
      })),
    [billingAddressList]
  );
  const registeredBillingAddr = useMemo(
    () =>
      billingAddressList.find((a) => a.id === selectedBillingAddrId) ||
      billingAddressList[0] ||
      undefined,
    [billingAddressList, selectedBillingAddrId]
  );
  const effectiveBillingAddress = useMemo(() => {
    if (registeredBillingAddr) {
      return registeredBillingAddr.postal_code
        ? `${registeredBillingAddr.address}, ${registeredBillingAddr.postal_code}`
        : registeredBillingAddr.address;
    }
    return invModalOrder?.buyer_details?.billing_address?.trim() || "";
  }, [registeredBillingAddr, invModalOrder]);

  const handleRegisterInvBillingAddress = async () => {
    if (!invBuyerId) {
      notifications.show({
        color: "red",
        title: "Buyer Not Linked",
        message: "This order is missing a registered Buyer ID.",
      });
      return;
    }
    if (!invBillingAddress.trim()) {
      notifications.show({
        color: "yellow",
        title: "Billing Address Required",
        message: "Enter the billing address before registering.",
      });
      return;
    }
    setIsSavingInvBilling(true);
    try {
      const created = await createBuyerAddress({
        buyer_id: invBuyerId,
        chain_id: null,
        location_type: "Outlet",
        location_name: "BILLING",
        address_type: "billing",
        address: invBillingAddress.trim(),
        postal_code: invBillingPostal.trim(),
      });
      setSelectedBillingAddrId(created.address.id);
      setIsAddingInvBilling(false);
      setInvBillingAddress("");
      setInvBillingPostal("");
      await queryClient.invalidateQueries({ queryKey: ["buyer-addresses", invBuyerId] });
      await queryClient.invalidateQueries({ queryKey: ["buyer-locations", invBuyerId] });
      notifications.show({
        color: "green",
        title: "Billing Address Registered",
        message: "Saved billing address to Buyer Registry.",
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Registration Failed",
        message: err instanceof Error ? err.message : "Could not save billing address.",
      });
    } finally {
      setIsSavingInvBilling(false);
    }
  };

  const issueCountQuery = useQuery({
    queryKey: ["orders", "B2B", "Issue", "count"],
    queryFn: () => fetchOrders({ channel: "B2B", status: "Issue", page: 1, limit: 1 }),
  });
  const issueCount = issueCountQuery.data?.total || 0;

  const millionDoQueueQuery = useQuery({
    queryKey: ["million-do-queue"],
    queryFn: fetchMillionDoQueue,
    staleTime: 5 * 60_000,
  });
  const millionDoMatches = millionDoQueueQuery.data?.matches || [];

  const millionSyncSettingsQuery = useQuery({
    queryKey: ["million-sync-settings"],
    queryFn: fetchMillionSyncSettings,
    staleTime: 5 * 60_000,
  });
  const logsModalQuery = useQuery({
    queryKey: ["order-logs", logsOrder?.doc_number],
    queryFn: () => fetchOrderLogs(logsOrder!.doc_number),
    enabled: Boolean(logsOrder?.doc_number),
    staleTime: 30_000,
  });
  const activeLogsList = logsModalQuery.data?.logs ?? logsOrder?.logs ?? [];
  const autoSyncEnabled = Boolean(millionSyncSettingsQuery.data?.auto_sync_enabled);
  const lastSeenMillionSyncRef = useRef<number | null>(null);

  useEffect(() => {
    const ts = millionSyncSettingsQuery.data?.last_synced_at;
    if (typeof ts !== "number") return;
    if (lastSeenMillionSyncRef.current === null) {
      lastSeenMillionSyncRef.current = ts;
      return;
    }
    if (ts > lastSeenMillionSyncRef.current) {
      lastSeenMillionSyncRef.current = ts;
      window.dispatchEvent(new CustomEvent("db-refresh"));
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
    }
  }, [millionSyncSettingsQuery.data?.last_synced_at, queryClient]);

  const toggleAutoSyncMutation = useMutation({
    mutationFn: (enabled: boolean) => updateMillionSyncSettings(enabled),
    onSuccess: (updated) => {
      queryClient.setQueryData(["million-sync-settings"], updated);
      notifications.show({
        color: updated.auto_sync_enabled ? "green" : "gray",
        title: updated.auto_sync_enabled ? "Auto-Sync Enabled" : "Auto-Sync Disabled",
        message: updated.auto_sync_enabled
          ? "Orders will auto-update whenever Million Assistant uploads DO or INV. You can close this window."
          : "Auto-Sync turned off. Sync will only run when this popup is open.",
      });
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Failed to Update Auto-Sync",
        message: err instanceof Error ? err.message : "Could not save Million auto-sync setting.",
      });
    },
  });

  const paginatedOrders = ordersQuery.data?.orders || [];
  const totalPages = ordersQuery.data?.total_pages || 1;
  const noDoOrders = paginatedOrders.filter((o) => !o.ref_document?.do_number);
  const invStarOrders = paginatedOrders.filter(
    (o) => Boolean(o.ref_document?.inv_number) && !o.ref_document?.million_inv_number
  );
  const showBatchMillion = noDoOrders.length > 1;
  const showInvCheckboxes = invStarOrders.length > 0;
  const showSelectionCol =
    activeTab !== "Deleted" && (showBatchMillion || showInvCheckboxes);
  const allNoDoSelected =
    noDoOrders.length > 0 && noDoOrders.every((o) => selectedDocNumbers.includes(o.doc_number));
  const allInvStarSelected =
    invStarOrders.length > 0 && invStarOrders.every((o) => selectedInvDocs.includes(o.doc_number));

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  useEffect(() => {
    if (ordersQuery.isSuccess && page < totalPages) {
      queryClient.prefetchQuery({
        queryKey: ["orders", "B2B", activeTab, debouncedSearch, page + 1, pageSize],
        queryFn: () =>
          fetchOrders({
            channel: "B2B",
            status: activeTab,
            search: debouncedSearch,
            page: page + 1,
            limit: pageSize,
          }),
      });
    }
  }, [ordersQuery.isSuccess, page, totalPages, activeTab, debouncedSearch, pageSize, queryClient]);

  const sendMillionMutation = useMutation({
    mutationFn: (docNumber: string) => sendOrderToMillion(docNumber, actorName),
    onSuccess: (res) => {
      void syncOrderDoSnapshot(res.order);
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      notifications.show({
        color: "green",
        title: "Sent to Million",
        message: `${res.order.po_number} has been sent to Million.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Failed",
        message: err.message,
      });
    },
  });

  const sendMillionBatchMutation = useMutation({
    mutationFn: (docNumbers: string[]) => sendOrdersToMillionBatch(docNumbers, actorName),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      setSelectedDocNumbers([]);
      notifications.show({
        color: "green",
        title: "Sent to Million",
        message: `Sent ${res.orders.length} order${res.orders.length === 1 ? "" : "s"} to Million JSON.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Batch Send Failed",
        message: err.message,
      });
    },
  });

  const sendInvoiceMillionBatchMutation = useMutation({
    mutationFn: (docNumbers: string[]) =>
      sendOrdersToMillionBatch(docNumbers, actorName, "invoice"),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      setSelectedInvDocs([]);
      notifications.show({
        color: "green",
        title: "Sent Invoice to Million",
        message: `Sent ${res.orders.length} invoice${res.orders.length === 1 ? "" : "s"} to Million JSON.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Send Invoice Failed",
        message: err.message,
      });
    },
  });

  const bulkSaveDraftDoMutation = useMutation({
    mutationFn: async (
      drafts: Array<{
        doc_number: string;
        items: OrderLineItem[];
        buyer_details?: OrderRecord["buyer_details"];
      }>
    ) => {
      for (const d of drafts) {
        await saveDraftDo(d.doc_number, {
          do_items: d.items.filter((l) => l.sku.trim() || l.product_name.trim()),
          buyer_details: d.buyer_details,
          action_by: actorName,
        });
      }
      return drafts.length;
    },
    onSuccess: (count) => {
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      setBulkDoDrafts([]);
      notifications.show({
        color: "green",
        title: "Draft DOs Saved",
        message: `Saved draft DO items for ${count} order${count === 1 ? "" : "s"}.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Save Draft DO Failed",
        message: err.message,
      });
    },
  });

  const bulkGenerateDoMutation = useMutation({
    mutationFn: async (
      drafts: Array<{
        doc_number: string;
        do_number: string;
        items: OrderLineItem[];
        buyer_details?: OrderRecord["buyer_details"];
      }>
    ) => {
      if (flowMode === "final_to_finance") {
        const missingBilling = drafts.find(
          (d) => !d.buyer_details?.billing_address?.trim()
        );
        if (missingBilling) {
          throw new Error(
            `Billing address is required to generate Invoice (${missingBilling.doc_number}).`
          );
        }
      }
      const updatedOrders: OrderRecord[] = [];
      for (const d of drafts) {
        const cleanItems = d.items.filter((l) => l.sku.trim() || l.product_name.trim());
        const res = await saveDeliveryOrder(d.doc_number, {
          do_number: d.do_number.trim(),
          do_items: cleanItems,
          buyer_details: d.buyer_details,
          action_by: actorName,
        });
        let finalOrder = res?.order;
        if (
          flowMode === "final_to_finance" &&
          finalOrder &&
          !finalOrder.ref_document?.inv_number
        ) {
          const billingAddr = d.buyer_details?.billing_address?.trim() || "";
          const invRes = await saveOrderInvoice(d.doc_number, {
            inv_number: d.do_number.trim(),
            billing_address: billingAddr,
            items: cleanItems,
            action_by: actorName,
          });
          if (invRes?.order) {
            finalOrder = invRes.order;
          }
        }
        if (finalOrder) {
          updatedOrders.push(finalOrder);
          void syncOrderDoSnapshot(finalOrder);
        }
      }
      return updatedOrders;
    },
    onSuccess: (orders) => {
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      setBulkDoDrafts([]);
      setSelectedDocNumbers([]);
      notifications.show({
        color: "green",
        title: flowMode === "final_to_finance" ? "DO's & INV's Generated" : "Delivery Orders Saved",
        message: `Processed ${orders.length} order${orders.length === 1 ? "" : "s"}.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Bulk Generate Failed",
        message: err.message,
      });
    },
  });

  const openBulkDoModal = () => {
    const selected = paginatedOrders.filter(
      (o) => selectedDocNumbers.includes(o.doc_number) && !o.ref_document?.do_number
    );
    if (selected.length === 0) return;
    const drafts = selected.map((order) => {
      const millionMatch = millionDoMatches.find(
        (m) => m.order.doc_number === order.doc_number
      );
      const sourceLines = order.order_items?.do_items?.length
        ? order.order_items.do_items
        : (order.order_items?.po_items || []).filter((it) => !it.exclude_from_do);
      const poOriginLines = (order.order_items?.po_items || []).filter(
        (it) => !it.exclude_from_do
      );
      const normalizeLine = (it: OrderLineItem): OrderLineItem => {
        const isBcrs =
          (it.sku || "").toUpperCase().includes("BCRS") ||
          (it.product_name || "").toUpperCase().includes("BCRS");
        return {
          ...it,
          product_name: (it.product_name || "").toUpperCase(),
          packing: it.packing && it.packing > 0 ? it.packing : undefined,
          tax_type: it.tax_type || (isBcrs ? "ZR" : "SR9"),
        };
      };
      const normalizedSource: OrderLineItem[] =
        sourceLines.length > 0
          ? sourceLines.map(normalizeLine)
          : [{ ...createEmptyLine(), tax_type: "SR9" }];
      const normalizedOriginal =
        poOriginLines.length > 0
          ? poOriginLines.map(normalizeLine)
          : normalizedSource.map((it) => ({ ...it }));
      return {
        doc_number: order.doc_number,
        po_number: order.po_number,
        delivery_date: order.delivery_date,
        buyer_name: order.buyer_details?.buyer_name || "-",
        location_name: order.buyer_details?.location_name || "",
        postal_code: order.buyer_details?.postal_code || "",
        delivery_address: order.buyer_details?.delivery_address || "",
        billing_address: order.buyer_details?.billing_address || "",
        matched_address_id: null,
        do_number:
          flowMode === "final_to_finance"
            ? order.doc_number
            : millionMatch?.do_number || "",
        items: normalizedSource,
        original_items: normalizedOriginal,
        buyer_details: order.buyer_details ? { ...order.buyer_details } : undefined,
        checked: false,
      };
    });
    setBulkDoDrafts(drafts);
    setBulkDoActiveIdx(0);

    // Pre-fill billing_address from registered Buyer addresses for orders missing it (never from delivery_address)
    const missingBuyerMap = new Map<string, string>();
    selected.forEach((order) => {
      if (order.buyer_details?.billing_address?.trim()) return;
      const bId =
        order.buyer_details?.buyer_id ||
        buyers.find(
          (b) =>
            b.buyer_name.trim().toLowerCase() ===
            (order.buyer_details?.buyer_name || "").trim().toLowerCase()
        )?.id ||
        "";
      if (bId) {
        missingBuyerMap.set(order.doc_number, bId);
      }
    });

    if (missingBuyerMap.size > 0) {
      const uniqueBuyerIds = Array.from(new Set(missingBuyerMap.values()));
      void Promise.all(
        uniqueBuyerIds.map(async (bId) => {
          try {
            const res = await fetchBuyerLocations(bId);
            return [bId, formatBuyerBillingAddress(res.addresses || [])] as const;
          } catch {
            return [bId, ""] as const;
          }
        })
      ).then((entries) => {
        const billingByBuyer = new Map(entries);
        setBulkDoDrafts((prev) =>
          prev.map((d) => {
            if (d.billing_address.trim()) return d;
            const bId = missingBuyerMap.get(d.doc_number);
            const regBilling = bId ? billingByBuyer.get(bId) || "" : "";
            if (!regBilling) return d;
            return {
              ...d,
              billing_address: regBilling,
              buyer_details: {
                ...(d.buyer_details || {}),
                billing_address: regBilling,
              },
            };
          })
        );
      });
    }
  };

  const revokeDoMutation = useMutation({
    mutationFn: (docNumber: string) => revokeDeliveryOrder(docNumber, actorName),
    onMutate: async (docNumber) => {
      await queryClient.cancelQueries({ queryKey: ["orders", "B2B"] });
      const prev = queryClient.getQueriesData<{ orders: OrderRecord[]; total: number }>({
        queryKey: ["orders", "B2B"],
      });
      queryClient.setQueriesData<{ orders: OrderRecord[]; total: number }>(
        { queryKey: ["orders", "B2B"] },
        (old) =>
          old
            ? {
                ...old,
                orders: old.orders.map((o) =>
                  o.doc_number === docNumber
                    ? { ...o, ref_document: { ...(o.ref_document || {}), do_number: "" } }
                    : o
                ),
              }
            : old
      );
      return { prev };
    },
    onSuccess: (res) => {
      void syncOrderDoSnapshot(res.order);
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      notifications.show({
        color: "orange",
        title: "Delivery Order Revoked",
        message: `Delivery Order number cleared for ${res.order.po_number}.`,
      });
    },
    onError: (err: Error, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Revoke DO Failed",
        message: err.message,
      });
    },
  });

  const deleteOrderMutation = useMutation({
    mutationFn: ({ docNumber, reason }: { docNumber: string; reason: string }) =>
      deleteOrder(docNumber, reason, actorName),
    onMutate: async ({ docNumber }) => {
      await queryClient.cancelQueries({ queryKey: ["orders", "B2B"] });
      const prev = queryClient.getQueriesData<{ orders: OrderRecord[]; total: number }>({
        queryKey: ["orders", "B2B"],
      });
      queryClient.setQueriesData<{ orders: OrderRecord[]; total: number }>(
        { queryKey: ["orders", "B2B"] },
        (old) =>
          old
            ? {
                ...old,
                orders: old.orders.filter((o) => o.doc_number !== docNumber),
                total: Math.max(0, (old.total || 0) - 1),
              }
            : old
      );
      const po = deleteConfirmOrder?.po_number || "";
      setDeleteConfirmOrder(null);
      setDeleteReason("");
      return { prev, po };
    },
    onSuccess: (_res, _doc, ctx) => {
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      notifications.show({
        color: "green",
        title: "Purchase Order Deleted",
        message: `${ctx?.po || ""} has been moved to Deleted.`,
      });
    },
    onError: (err: Error, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Delete Failed",
        message: err.message,
      });
    },
  });

  const recordMillionInvMutation = useMutation({
    mutationFn: (items: Array<{ doc_number: string; million_inv_number: string }>) =>
      recordMillionInvoices({ items, action_by: actorName }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      setMillionInvModalRows([]);
      setSelectedInvDocs([]);
      notifications.show({
        color: "green",
        title: "Million Invoice Recorded",
        message: `Updated ${res.orders.length} order${res.orders.length === 1 ? "" : "s"}.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Failed",
        message: err.message,
      });
    },
  });

  const saveDraftDoMutation = useMutation({
    mutationFn: (payload: {
      docNumber: string;
      doItems: OrderLineItem[];
      buyerDetails?: OrderRecord["buyer_details"];
    }) =>
      saveDraftDo(payload.docNumber, {
        do_items: payload.doItems,
        buyer_details: payload.buyerDetails,
        action_by: actorName,
      }),
    onMutate: async (payload) => {
      await queryClient.cancelQueries({ queryKey: ["orders", "B2B"] });
      const prev = queryClient.getQueriesData<{ orders: OrderRecord[]; total: number }>({
        queryKey: ["orders", "B2B"],
      });
      queryClient.setQueriesData<{ orders: OrderRecord[]; total: number }>(
        { queryKey: ["orders", "B2B"] },
        (old) =>
          old
            ? {
                ...old,
                orders: old.orders.map((o) =>
                  o.doc_number === payload.docNumber
                    ? {
                        ...o,
                        order_items: { ...(o.order_items || {}), do_items: payload.doItems },
                        ...(payload.buyerDetails ? { buyer_details: payload.buyerDetails } : {}),
                      }
                    : o
                ),
              }
            : old
      );
      setDoModalOrder(null);
      return { prev };
    },
    onSuccess: (res) => {
      void syncOrderDoSnapshot(res.order);
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      notifications.show({
        color: "blue",
        title: "Draft DO Saved",
        message: `Draft DO saved for ${res.order.po_number}. Ready to sync to Million.`,
      });
    },
    onError: (err: Error, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Save Draft DO Failed",
        message: err.message,
      });
    },
  });

  const counterGdnCnMutation = useMutation({
    mutationFn: (docNumber: string) => counterGdnWithCn(docNumber, actorName),
    onMutate: async (docNumber) => {
      await queryClient.cancelQueries({ queryKey: ["orders", "B2B"] });
      const prev = queryClient.getQueriesData<{ orders: OrderRecord[]; total: number }>({
        queryKey: ["orders", "B2B"],
      });
      queryClient.setQueriesData<{ orders: OrderRecord[]; total: number }>(
        { queryKey: ["orders", "B2B"] },
        (old) =>
          old
            ? {
                ...old,
                orders: old.orders.map((o) =>
                  o.doc_number === docNumber
                    ? {
                        ...o,
                        ref_document: { ...(o.ref_document || {}), gdn_resolution: "counter_cn" },
                      }
                    : o
                ),
              }
            : old
      );
      return { prev };
    },
    onSuccess: (res) => {
      void syncOrderDoSnapshot(res.order);
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      notifications.show({
        color: "green",
        title: "Countered with CN",
        message: `GDN on ${res.order.po_number} marked as countered with Credit Note.`,
      });
    },
    onError: (err: Error, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Action Failed",
        message: err.message,
      });
    },
  });

  const saveDoMutation = useMutation({
    mutationFn: async (payload: {
      docNumber: string;
      doNumber: string;
      doItems: OrderLineItem[];
      buyerDetails?: OrderRecord["buyer_details"];
    }) => {
      const doRes = await saveDeliveryOrder(payload.docNumber, {
        do_number: payload.doNumber,
        do_items: payload.doItems,
        buyer_details: payload.buyerDetails,
        action_by: actorName,
      });
      if (flowMode === "final_to_finance" && !doRes.order.ref_document?.inv_number) {
        const billingAddr = payload.buyerDetails?.billing_address?.trim() || "";
        if (!billingAddr) {
          throw new Error("Billing address is required to generate Invoice.");
        }
        return saveOrderInvoice(payload.docNumber, {
          inv_number: payload.doNumber,
          billing_address: billingAddr,
          items: payload.doItems,
          action_by: actorName,
        });
      }
      return doRes;
    },
    onSuccess: (res) => {
      void syncOrderDoSnapshot(res.order);
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      queryClient.invalidateQueries({ queryKey: ["million-do-queue"] });
      setDoModalOrder(null);
      notifications.show({
        color: "green",
        title:
          flowMode === "final_to_finance" ? "DO & INV Generated" : "Delivery Order Saved",
        message:
          flowMode === "final_to_finance"
            ? `DO & INV ${res.order.ref_document?.do_number || ""} generated for ${res.order.po_number}.`
            : `DO ${res.order.ref_document?.do_number || ""} saved for ${res.order.po_number}.`,
      });
    },
    onError: (err: Error) => {
      notifyApiError(err, "Save DO Failed");
    },
  });

  const saveInvoiceMutation = useMutation({
    mutationFn: (payload: {
      docNumber: string;
      invNumber: string;
      billingAddress?: string;
      items: OrderLineItem[];
    }) =>
      saveOrderInvoice(payload.docNumber, {
        inv_number: payload.invNumber,
        billing_address: payload.billingAddress,
        items: payload.items,
        action_by: actorName,
      }),
    onMutate: async (payload) => {
      await queryClient.cancelQueries({ queryKey: ["orders", "B2B"] });
      const prev = queryClient.getQueriesData<{ orders: OrderRecord[]; total: number }>({
        queryKey: ["orders", "B2B"],
      });
      queryClient.setQueriesData<{ orders: OrderRecord[]; total: number }>(
        { queryKey: ["orders", "B2B"] },
        (old) =>
          old
            ? {
                ...old,
                orders: old.orders.map((o) =>
                  o.doc_number === payload.docNumber
                    ? { ...o, ref_document: { ...(o.ref_document || {}), inv_number: payload.invNumber } }
                    : o
                ),
              }
            : old
      );
      setInvModalOrder(null);
      return { prev };
    },
    onSuccess: (res) => {
      void syncOrderDoSnapshot(res.order);
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      notifications.show({
        color: "green",
        title: "Invoice Generated",
        message: `Invoice ${res.order.ref_document?.inv_number || ""} saved for ${res.order.po_number}.`,
      });
    },
    onError: (err: Error, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Generate Invoice Failed",
        message: err.message,
      });
    },
  });

  const revokeInvoiceMutation = useMutation({
    mutationFn: (docNumber: string) => revokeOrderInvoice(docNumber, actorName),
    onMutate: async (docNumber) => {
      await queryClient.cancelQueries({ queryKey: ["orders", "B2B"] });
      const prev = queryClient.getQueriesData<{ orders: OrderRecord[]; total: number }>({
        queryKey: ["orders", "B2B"],
      });
      queryClient.setQueriesData<{ orders: OrderRecord[]; total: number }>(
        { queryKey: ["orders", "B2B"] },
        (old) =>
          old
            ? {
                ...old,
                orders: old.orders.map((o) =>
                  o.doc_number === docNumber
                    ? { ...o, ref_document: { ...(o.ref_document || {}), inv_number: "" } }
                    : o
                ),
              }
            : old
      );
      return { prev };
    },
    onSuccess: (res) => {
      void syncOrderDoSnapshot(res.order);
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      notifications.show({
        color: "green",
        title: "Invoice Revoked",
        message: `Invoice cleared for ${res.order.po_number}. You can now edit the DO or generate a new Invoice.`,
      });
    },
    onError: (err: Error, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Revoke Invoice Failed",
        message: err.message,
      });
    },
  });

  const buildSyncComparisonForMatch = (match: MillionDoQueueMatch) => {
    const poItems = match.order.order_items?.po_items || [];
    const poBySku = new Map<string, OrderLineItem>();
    for (const p of poItems) {
      if (p.sku) poBySku.set(p.sku.trim().toUpperCase(), p);
    }

    const seenSkus = new Set<string>();
    const rows: typeof syncDoLines = [];

    for (const mItem of match.million_items) {
      const key = mItem.sku.trim().toUpperCase();
      seenSkus.add(key);
      const poMatch = poBySku.get(key);
      const poQty = poMatch ? Number(poMatch.qty) || 0 : null;
      const doQty = Number(mItem.qty) || 0;
      const status_note: (typeof syncDoLines)[number]["status_note"] = !poMatch
        ? "Extra Item"
        : poMatch.exclude_from_do
          ? "Excluded"
          : poQty === doQty
            ? "Match"
            : "Qty Changed";

      rows.push({
        sku: mItem.sku,
        product_name: mItem.product_name || poMatch?.product_name || "",
        uom: mItem.uom || poMatch?.uom || "EA",
        po_qty: poQty,
        do_qty: doQty,
        unit_price: poMatch ? Number(poMatch.unit_price) || 0 : 0,
        status_note,
      });
    }

    // Also show PO items missing from DO
    for (const pItem of poItems) {
      const key = (pItem.sku || "").trim().toUpperCase();
      if (!key || seenSkus.has(key)) continue;
      rows.push({
        sku: pItem.sku,
        product_name: pItem.product_name || "",
        uom: pItem.uom || "EA",
        po_qty: Number(pItem.qty) || 0,
        do_qty: 0,
        unit_price: Number(pItem.unit_price) || 0,
        status_note: pItem.exclude_from_do ? "Excluded" : "Missing in DO",
      });
    }

    setSyncDoNumber(match.do_number);
    setSyncDoLines(rows);
  };

  const openSyncDoModal = () => {
    if (millionDoMatches.length === 0) return;
    setSyncDoIdx(0);
    buildSyncComparisonForMatch(millionDoMatches[0]);
    setSyncDoModalOpen(true);
  };

  const handleConfirmSyncDo = async () => {
    const activeMatch = millionDoMatches[syncDoIdx];
    if (!activeMatch || !syncDoNumber.trim()) return;
    const doItems: OrderLineItem[] = syncDoLines
      .filter((l) => l.do_qty > 0 && l.sku.trim())
      .map((l) => ({
        sku: l.sku.trim(),
        product_name: l.product_name.trim(),
        uom: l.uom || "EA",
        qty: l.do_qty,
        unit_price: l.unit_price,
      }));
    await saveDoMutation.mutateAsync({
      docNumber: activeMatch.order.doc_number,
      doNumber: syncDoNumber.trim(),
      doItems,
    });
    const nextMatches = millionDoMatches.filter((_, i) => i !== syncDoIdx);
    if (nextMatches.length === 0) {
      setSyncDoModalOpen(false);
    } else {
      const nextIdx = Math.min(syncDoIdx, nextMatches.length - 1);
      setSyncDoIdx(nextIdx);
      buildSyncComparisonForMatch(nextMatches[nextIdx]);
    }
  };

  const activeDraft = draftPos[activeDraftIdx] || null;
  const catalogOptions = catalogProducts.map((p) => ({
    value: p.sku,
    label: `${p.sku} — ${p.product_name}`,
  }));

  const unmatchedDraftCount = draftPos.reduce(
    (sum, po) =>
      sum + po.items.filter((it) => !it.exclude_from_do && (!it.sku || !it.sku.trim())).length,
    0
  );

  const handleParsePo = async (fileToRead?: File | null, buyerIdToUse?: string | null) => {
    const file = fileToRead ?? uploadFile;
    const bId = buyerIdToUse ?? selectedBuyerId;
    if (!file || !bId) return;
    const buyerObj = buyers.find((b) => b.id === bId) || null;
    setIsParsingPo(true);
    try {
      const base64 = await fileToBase64(file);
      const res = await parsePoPdf({
        pdf: base64,
        mime_type: file.type || "application/pdf",
        buyer_id: bId,
        buyer_name: buyerObj?.buyer_name,
      });
      setCatalogProducts(res.catalog_products || []);
      setHasListingSheet(res.has_listing_sheet ?? true);
      const defaultDate = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      const mapped: DraftPoState[] = (res.pos || []).map((po) => ({
        purchase_order_number: po.purchase_order_number || "",
        page_numbers: po.page_numbers || [],
        already_exists: Boolean(po.already_exists),
        po_buyer_name: po.po_buyer_name || "",
        buyer_mismatch: Boolean(po.buyer_mismatch),
        detected_buyer_id: po.detected_buyer_id || null,
        detected_buyer_name: po.detected_buyer_name || null,
        delivery_date: po.delivery_date || defaultDate,
        delivery_to: po.delivery_to || "",
        location_name: po.location_name || po.delivery_to || "",
        delivery_address: po.delivery_address || "",
        postal_code: po.postal_code || "",
        matched_address_id: po.matched_address_id || null,
        matched_chain_name: po.matched_chain_name || null,
        items: po.items || [],
      }));
      setDraftPos(mapped);
      setActiveDraftIdx(0);
      setSaveAddrChainId(null);
      setEditingSkuCell(null);
      if (mapped.length === 0) {
        notifications.show({
          color: "yellow",
          title: "No POs Detected",
          message: "Could not detect any purchase orders in the uploaded PDF.",
        });
      } else if (mapped.some((p) => p.buyer_mismatch)) {
        const firstMismatch = mapped.find((p) => p.buyer_mismatch);
        notifications.show({
          color: "red",
          title: "Wrong Buyer Detected",
          message: `PO appears to belong to "${firstMismatch?.detected_buyer_name || firstMismatch?.po_buyer_name}", not "${buyerObj?.buyer_name || "selected buyer"}".`,
        });
      } else if (res.has_listing_sheet === false) {
        notifications.show({
          color: "yellow",
          title: "No Listing Sheet",
          message: `"${buyerObj?.buyer_name || "Selected buyer"}" has no listing sheet yet.`,
        });
      } else {
        notifications.show({
          color: "green",
          title: "PO Read Complete",
          message: `Extracted ${mapped.length} PO${mapped.length === 1 ? "" : "s"} from PDF.`,
        });
      }
    } catch (err) {
      notifications.show({
        color: "red",
        title: "PO OCR Failed",
        message: err instanceof Error ? err.message : "Failed to read PO PDF.",
      });
    } finally {
      setIsParsingPo(false);
    }
  };

  const resetUploadModal = () => {
    setUploadModalOpen(false);
    setUploadFile(null);
    setSelectedBuyerId(null);
    setDraftPos([]);
    setActiveDraftIdx(0);
    setCatalogProducts([]);
    setSaveAddrChainId(null);
    setHasListingSheet(null);
    setEditingSkuCell(null);
  };

  const handleCreateListingSheet = async () => {
    if (!selectedBuyer) return;
    setIsCreatingSheet(true);
    try {
      await createBuyerPriceSheet({
        name: `${selectedBuyer.buyer_name} Listing`,
        buyer_id: selectedBuyer.id,
        buyer_ids: [selectedBuyer.id],
      });
      setHasListingSheet(true);
      await queryClient.invalidateQueries({ queryKey: ["buyer-price-sheets"] });
      notifications.show({
        color: "green",
        title: "Listing Sheet Created",
        message: `Created "${selectedBuyer.buyer_name} Listing".`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Create Sheet Failed",
        message: err instanceof Error ? err.message : "Could not create listing sheet.",
      });
    } finally {
      setIsCreatingSheet(false);
    }
  };

  const handleSaveNewAddress = async () => {
    if (!selectedBuyerId || !activeDraft || !saveAddrChainId) return;
    if (!activeDraft.location_name.trim() || !activeDraft.delivery_address.trim()) {
      notifications.show({
        color: "yellow",
        title: "Missing Fields",
        message: "Location Name and Delivery Address are required to save a new address.",
      });
      return;
    }
    setIsSavingNewAddr(true);
    try {
      const res = await createBuyerAddress({
        buyer_id: selectedBuyerId,
        chain_id: saveAddrChainId,
        location_type: saveAddrLocType,
        location_name: activeDraft.location_name.trim(),
        address_type: "delivery",
        address: activeDraft.delivery_address.trim(),
        postal_code: activeDraft.postal_code.trim(),
      });
      const chainLabel =
        savedChains.find((c) => c.id === saveAddrChainId)?.chain_name || null;
      updateDraftPo({
        matched_address_id: res.address.id,
        matched_chain_name: chainLabel,
      });
      await queryClient.invalidateQueries({ queryKey: ["buyer-locations", selectedBuyerId] });
      notifications.show({
        color: "green",
        title: "Address Saved",
        message: `Saved "${res.address.location_name}" to Buyer Registry.`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Save Address Failed",
        message: err instanceof Error ? err.message : "Could not save new address.",
      });
    } finally {
      setIsSavingNewAddr(false);
    }
  };

  const buildDraftOrderPayload = (po: DraftPoState) => {
    const deliveryEpoch = po.delivery_date
      ? new Date(po.delivery_date).getTime()
      : Date.now() + 4 * 24 * 60 * 60 * 1000;
    return {
      po_number: po.purchase_order_number.trim(),
      delivery_date: Number.isNaN(deliveryEpoch) ? Date.now() : deliveryEpoch,
      buyer_details: {
        buyer_id: selectedBuyer?.id,
        address_id: po.matched_address_id || undefined,
        buyer_code: selectedBuyer?.company_code,
        buyer_name: selectedBuyer?.buyer_name || "",
        chain_name: po.matched_chain_name || undefined,
        channel: selectedBuyer?.channel,
        location_name: po.location_name.trim(),
        delivery_address: po.delivery_address.trim(),
        postal_code: po.postal_code.trim(),
      },
      po_items: po.items
        .filter((it) => it.sku || it.buyer_sku || it.description)
        .map((it) => ({
          sku: it.sku || it.buyer_sku || "",
          buyer_sku: it.buyer_sku || "",
          product_name: it.product_name || it.description || "",
          uom: "EA",
          unit_price: Number(it.unit_price) || 0,
          qty: Number(it.qty) || 0,
          exclude_from_do: Boolean(it.exclude_from_do),
        })),
    };
  };

  const uploadPoSnapshotsForCreatedOrders = async (
    createdOrders: OrderRecord[],
    draftSnapshot: DraftPoState[],
    file: File | null
  ) => {
    if (!file || createdOrders.length === 0) return;
    for (const ord of createdOrders) {
      try {
        const matchedDraft = draftSnapshot.find(
          (d) =>
            d.purchase_order_number.trim().toUpperCase() ===
            (ord.po_number || "").trim().toUpperCase()
        );
        const pages = await renderPdfFilePagesToDataUrls(file, matchedDraft?.page_numbers);
        if (pages.length > 0) {
          await uploadOrderPoSnapshots(ord.doc_number, pages);
        }
      } catch {
        // Non-blocking snapshot upload
      }
    }
    queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
  };

  const registerSinglePoMutation = useMutation({
    mutationFn: (po: DraftPoState) =>
      batchCreatePoOrders({
        orders: [buildDraftOrderPayload(po)],
        created_by: actorName,
      }),
    onSuccess: (res, po) => {
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      const createdPo = res.orders?.[0];
      if (!createdPo) {
        const errMsg = res.errors?.[0]?.error || "Could not register PO.";
        notifications.show({ color: "red", title: "Register PO Failed", message: errMsg });
        return;
      }
      void uploadPoSnapshotsForCreatedOrders([createdPo], [po], uploadFile);
      const remaining = draftPos.filter((_, i) => i !== activeDraftIdx);
      setEditingSkuCell(null);
      if (remaining.length === 0) {
        resetUploadModal();
      } else {
        setDraftPos(remaining);
        setActiveDraftIdx(Math.min(activeDraftIdx, remaining.length - 1));
      }
      notifications.show({
        color: "green",
        title: "PO Registered",
        message: `Registered ${createdPo.po_number} (${createdPo.doc_number}).${remaining.length > 0 ? ` ${remaining.length} PO remaining.` : ""}`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Register PO Failed",
        message: err.message,
      });
    },
  });

  const registerDraftPosMutation = useMutation({
    mutationFn: () =>
      batchCreatePoOrders({
        orders: draftPos.map(buildDraftOrderPayload),
        created_by: actorName,
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      const createdList = res.orders || [];
      void uploadPoSnapshotsForCreatedOrders(createdList, draftPos, uploadFile);
      const createdCount = createdList.length;
      const errList = res.errors || [];
      if (errList.length > 0) {
        const failedSet = new Set(errList.map((e) => e.po_number.trim().toUpperCase()));
        setDraftPos((prev) =>
          prev.filter((p) => failedSet.has(p.purchase_order_number.trim().toUpperCase()))
        );
        setActiveDraftIdx(0);
      } else {
        resetUploadModal();
      }
      notifications.show({
        color: errList.length > 0 ? "yellow" : "green",
        title: "POs Registered",
        message:
          errList.length > 0
            ? `Registered ${createdCount} PO(s); ${errList.length} skipped (${errList.map((e) => `${e.po_number}: ${e.error}`).join("; ")}).`
            : `Registered ${createdCount} PO${createdCount === 1 ? "" : "s"} successfully.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Register PO Failed",
        message: err.message,
      });
    },
  });

  const closeViewer = () => {
    if (viewer?.blobUrl) {
      URL.revokeObjectURL(viewer.blobUrl);
    }
    setViewer(null);
  };

  useEffect(() => {
    return () => {
      if (viewer?.blobUrl) {
        URL.revokeObjectURL(viewer.blobUrl);
      }
    };
  }, [viewer]);

  const enrichOrderForPdf = async (order: OrderRecord): Promise<OrderRecord> => {
    let enrichedOrder = order;
    const matchedBuyer = buyers.find(
      (b) =>
        b.id === order.buyer_details?.buyer_id ||
        b.buyer_name.trim().toLowerCase() ===
          (order.buyer_details?.buyer_name || "").trim().toLowerCase()
    );
    const buyerIdForLookup =
      order.buyer_details?.buyer_id || matchedBuyer?.id;

    if (matchedBuyer) {
      enrichedOrder = {
        ...enrichedOrder,
        buyer_details: {
          ...enrichedOrder.buyer_details,
          payment_terms_days: Number(matchedBuyer.payment_terms_days ?? 30),
        },
      };
    }

    if (!order.buyer_details?.chain_name && buyerIdForLookup) {
      try {
        const locRes = await fetchBuyerLocations(buyerIdForLookup);
        const normPostal = (v: unknown) => String(v || "").replace(/\D/g, "");
        const normText = (v: unknown) =>
          String(v || "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, "");
        const targetPostal = normPostal(order.buyer_details?.postal_code);
        const targetLoc = normText(order.buyer_details?.location_name);
        const matchedAddr =
          (targetPostal.length >= 5
            ? (locRes.addresses || []).find((a) => normPostal(a.postal_code) === targetPostal)
            : undefined) ||
          (targetLoc.length >= 3
            ? (locRes.addresses || []).find((a) => {
                const n = normText(a.location_name);
                return n && (n.includes(targetLoc) || targetLoc.includes(n));
              })
            : undefined);
        if (matchedAddr?.chain_id) {
          const matchedChain = (locRes.chains || []).find((c) => c.id === matchedAddr.chain_id);
          if (matchedChain?.chain_name) {
            enrichedOrder = {
              ...enrichedOrder,
              buyer_details: {
                ...enrichedOrder.buyer_details,
                chain_name: matchedChain.chain_name,
              },
            };
          }
        }
      } catch {
        // Keep existing buyer_name fallback if location lookup fails
      }
    }

    // Enrich packing strictly from Buyer Listing for items that have a SKU
    const doItems = enrichedOrder.order_items?.do_items || [];
    const poItems = enrichedOrder.order_items?.po_items || [];
    const needsSkuPack =
      doItems.some((it) => Boolean(it.sku?.trim()) && (!it.packing || it.packing <= 1)) ||
      poItems.some((it) => Boolean(it.sku?.trim()) && (!it.packing || it.packing <= 1));
    if (needsSkuPack && buyerIdForLookup) {
      try {
        const sheetsRes = await fetchBuyerPriceSheets();
        const buyerSheets = (sheetsRes.sheets || []).filter(
          (sh) => sh.buyer_id === buyerIdForLookup
        );
        const packMap = new Map<string, number>();
        for (const sh of buyerSheets) {
          const listRes = await fetchPagedBuyerListingItems({
            sheetId: sh.id,
            page: 1,
            limit: 1000,
          });
          for (const item of listRes.items || []) {
            const m = String(item.pack_size ?? "").match(/(\d+(?:\.\d+)?)/);
            const pack = m ? Number(m[1]) : 0;
            if (!Number.isFinite(pack) || pack <= 0) continue;
            const pSku = String(item.product_sku || "").trim().toUpperCase();
            if (pSku && !packMap.has(pSku)) packMap.set(pSku, pack);
            const bSku = String(item.buyer_sku || "").trim().toUpperCase();
            if (bSku && !packMap.has(bSku)) packMap.set(bSku, pack);
          }
        }
        const applyListingPack = (list: OrderLineItem[]) =>
          list.map((it) => {
            const skuKey = String(it.sku || "").trim().toUpperCase();
            if (!skuKey) return { ...it, packing: Number(it.packing || 0) };
            const resolved = packMap.get(skuKey);
            return resolved ? { ...it, packing: resolved } : it;
          });
        enrichedOrder = {
          ...enrichedOrder,
          order_items: {
            ...enrichedOrder.order_items,
            do_items: applyListingPack(doItems),
            po_items: applyListingPack(poItems),
          },
        };
      } catch {
        // Keep existing packing if buyer listing lookup fails
      }
    }

    return enrichedOrder;
  };

  const openDocument = async (order: OrderRecord, docType: B2BDocType) => {
    try {
      if (viewer?.blobUrl) {
        URL.revokeObjectURL(viewer.blobUrl);
      }
      const isAvailable =
        docType === "PO" ||
        (docType === "DO" && Boolean(order.ref_document?.do_number)) ||
        (docType === "GDN" && Boolean(order.ref_document?.gdn_number)) ||
        (docType === "INV" && Boolean(order.ref_document?.inv_number));
      if (!isAvailable) {
        setViewer({ order, docType, blobUrl: null });
        return;
      }
      const enrichedOrder = await enrichOrderForPdf(order);
      const blobUrl = await generateB2BPdfBlobUrl(enrichedOrder, docType);
      setViewer({ order: enrichedOrder, docType, blobUrl });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "PDF Generation Failed",
        message: err instanceof Error ? err.message : "Could not generate PDF document.",
      });
    }
  };

  const handleOpenSyncMillion = async () => {
    const selectedInvOrders =
      selectedInvDocs.length > 0
        ? paginatedOrders.filter((o) => selectedInvDocs.includes(o.doc_number))
        : [];
    const pendingOrders =
      selectedInvOrders.length > 0
        ? selectedInvOrders
        : paginatedOrders.filter(
            (o) =>
              !o.ref_document?.do_number ||
              !o.ref_document?.inv_number ||
              !o.ref_document?.million_inv_number
          );
    if (pendingOrders.length === 0) {
      notifications.show({
        color: "green",
        title: "All Orders Synced",
        message: "All visible B2B orders already have DO and Million Invoice numbers.",
      });
      return;
    }

    const invOnly =
      selectedInvOrders.length > 0 ||
      pendingOrders.every((o) => Boolean(o.ref_document?.do_number));
    const targetDocs = pendingOrders.map((o) => o.doc_number);
    setSyncMillionInvOnly(invOnly);
    setSyncMillionTargetDocs(targetDocs);
    setSyncMillionRows(
      pendingOrders.map((o) => ({
        doc_number: o.doc_number,
        po_number: o.po_number,
        has_do: Boolean(o.ref_document?.do_number),
        has_inv: Boolean(o.ref_document?.inv_number && o.ref_document?.million_inv_number),
        do_synced_now: false,
        inv_synced_now: false,
        do_number: o.ref_document?.do_number,
        inv_number: o.ref_document?.million_inv_number || o.ref_document?.inv_number,
        tally_ok: o.ref_document?.inv_tally_ok,
        tally_mismatches: o.ref_document?.inv_tally_mismatches,
        completed: invOnly
          ? Boolean(o.ref_document?.million_inv_number)
          : Boolean(o.ref_document?.do_number && o.ref_document?.million_inv_number),
      }))
    );
    setSyncMillionOpen(true);
    setSyncMillionInitializing(true);

    try {
      if (!invOnly) {
        const noDoDocs = pendingOrders
          .filter((o) => !o.ref_document?.do_number)
          .map((o) => o.doc_number);
        if (noDoDocs.length > 0) {
          try {
            await sendOrdersToMillionBatch(noDoDocs, actorName);
          } catch {
            // Non-fatal: still proceed to poll R2 for DO & INV
          }
        }
      }
      const res = await pollMillionSync({
        doc_numbers: targetDocs,
        action_by: actorName,
        inv_only: invOnly,
      });
      setSyncMillionRows(res.results);
      if (res.results.some((r) => r.do_synced_now || r.inv_synced_now)) {
        window.dispatchEvent(new CustomEvent("db-refresh"));
        queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      }
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Sync Million Failed",
        message: err instanceof Error ? err.message : "Could not initialize Million sync.",
      });
    } finally {
      setSyncMillionInitializing(false);
    }
  };

  useEffect(() => {
    if (!syncMillionOpen || syncMillionTargetDocs.length === 0) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await pollMillionSync({
          doc_numbers: syncMillionTargetDocs,
          action_by: actorName,
          inv_only: syncMillionInvOnly,
        });
        setSyncMillionRows(res.results);
        if (res.results.some((r) => r.do_synced_now || r.inv_synced_now)) {
          window.dispatchEvent(new CustomEvent("db-refresh"));
          queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
        }
        const hasUntalliedAlert = res.results.some(
          (r) => r.has_inv && r.tally_ok === false
        );
        if (res.remaining_count === 0 && !hasUntalliedAlert) {
          window.setTimeout(() => {
            setSyncMillionOpen(false);
            notifications.show({
              color: "green",
              title: "Sync Million Complete",
              message: "All pending Delivery Orders and Invoices synced from Million.",
            });
          }, 900);
        }
      } catch {
        // Keep polling silently on transient errors
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [syncMillionOpen, syncMillionTargetDocs, syncMillionInvOnly, actorName, queryClient]);

  const openDoModal = (order: OrderRecord) => {
    const existingDo = order.ref_document?.do_number || "";
    const millionMatch = !existingDo
      ? millionDoMatches.find((m) => m.order.doc_number === order.doc_number)
      : undefined;
    const sourceLines =
      order.order_items?.do_items?.length
        ? order.order_items.do_items
        : (order.order_items?.po_items || []).filter((it) => !it.exclude_from_do);
    setDoNumber(
      existingDo ||
        (flowMode === "final_to_finance"
          ? order.doc_number
          : millionMatch?.do_number || "")
    );
    setDoLines(
      sourceLines.length > 0
        ? sourceLines.map((item) => {
            const isBcrs =
              (item.sku || "").toUpperCase().includes("BCRS") ||
              (item.product_name || "").toUpperCase().includes("BCRS");
            return {
              ...item,
              product_name: (item.product_name || "").toUpperCase(),
              packing: item.packing && item.packing > 0 ? item.packing : undefined,
              remark: item.remark || "",
              tax_type: item.tax_type || (isBcrs ? "ZR" : "SR9"),
            };
          })
        : [createEmptyLine()]
    );
    setDoBuyerDetails({ ...(order.buyer_details || {}) });
    setIsChangingDoLocation(false);
    setDoModalOrder(order);
  };

  const updateDoLine = (idx: number, patch: Partial<OrderLineItem>) => {
    setDoLines((prev) => prev.map((line, i) => (i === idx ? { ...line, ...patch } : line)));
  };

  const openInvModal = (order: OrderRecord) => {
    const gdnDiscrepancies = order.pod_details?.discrepancies || [];
    const applyGdnQty = (list: OrderLineItem[]) =>
      list
        .map((item) => {
          const skuKey = String(item.sku || "").trim().toUpperCase();
          const disc = skuKey
            ? gdnDiscrepancies.find(
                (d) => String(d.sku || "").trim().toUpperCase() === skuKey
              )
            : undefined;
          return disc ? { ...item, qty: Number(disc.qty_delivered ?? 0) } : item;
        })
        .filter((item) => Number(item.qty || 0) > 0);

    const sourceLines = order.final_invoice?.items?.length
      ? order.final_invoice.items
      : order.order_items?.gdn_items?.length
        ? applyGdnQty(order.order_items.gdn_items)
        : order.order_items?.do_items?.length
          ? gdnDiscrepancies.length > 0
            ? applyGdnQty(order.order_items.do_items)
            : order.order_items.do_items
          : (order.order_items?.po_items || []).filter((it) => !it.exclude_from_do);
    const defaultTax = order.final_invoice?.tax_type || "SR9";
    setInvNumber(order.ref_document?.inv_number || "");
    setInvBillingAddress(order.buyer_details?.billing_address || "");
    setInvBillingPostal("");
    setSelectedBillingAddrId(null);
    setIsAddingInvBilling(false);
    setInvLines(
      sourceLines.length > 0
        ? sourceLines.map((item) => ({
            ...item,
            tax_type: item.tax_type || defaultTax,
            remark: item.remark || "",
          }))
        : [{ ...createEmptyLine(), tax_type: defaultTax }]
    );
    setInvModalOrder(order);
  };

  const updateInvLine = (idx: number, patch: Partial<OrderLineItem>) => {
    setInvLines((prev) => prev.map((line, i) => (i === idx ? { ...line, ...patch } : line)));
  };

  const updateDraftPo = (patch: Partial<DraftPoState>) => {
    setDraftPos((prev) =>
      prev.map((po, i) => (i === activeDraftIdx ? { ...po, ...patch } : po))
    );
  };

  const updateDraftLine = (lineIdx: number, patch: Partial<ParsedPoLineItem>) => {
    setDraftPos((prev) =>
      prev.map((po, i) =>
        i === activeDraftIdx
          ? {
              ...po,
              items: po.items.map((it, j) => (j === lineIdx ? { ...it, ...patch } : it)),
            }
          : po
      )
    );
  };

  return (
    <Paper withBorder h="100%" style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* Top Header Bar */}
      <Group
        px="md"
        py="sm"
        justify="space-between"
        style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
      >
        <Box>
          <Text size="md" fw={700}>
            B2B Orders
          </Text>
          <Text size="xs" c="dimmed">
            Review uploaded buyer purchase orders, verify line items, and track fulfillment status.
          </Text>
        </Box>

        <Tabs
          value={orderMode}
          onChange={(val) => setOrderMode(val === "returns" ? "returns" : "purchase")}
        >
          <Tabs.List>
            <Tabs.Tab value="purchase">Purchase Orders</Tabs.Tab>
            <Tabs.Tab value="returns">Return Orders</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      </Group>

      {orderMode === "returns" ? (
        <ReturnOrdersPanel />
      ) : (
      <Stack flex={1} mih={0} p="md" gap="md">
      <Group justify="space-between" align="center" wrap="wrap">
        <Tabs
          value={activeTab}
          onChange={(val) => {
            setActiveTab((val as TabFilter) || "Pending");
            setPage(1);
          }}
        >
          <Tabs.List>
            {statusTabs.map((tab) => (
              <Tabs.Tab key={tab} value={tab}>
                <Group gap={6} wrap="nowrap">
                  <span>{tab}</span>
                  {tab === "Issue" && issueCount > 0 && (
                    <Text span size="xs" fw={700} c="red">
                      {issueCount}
                    </Text>
                  )}
                </Group>
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs>

        <Group gap="xs" wrap="nowrap">
          <TextInput
            placeholder="Search"
            leftSection={<IconSearch size={16} stroke={1.6} />}
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setPage(1);
            }}
            w={260}
          />
          {millionDoMatches.length > 0 && (
            <Button size="xs" h={36} variant="default" onClick={openSyncDoModal}>
              Sync DO
            </Button>
          )}
          <Group gap={0} wrap="nowrap">
            <Button
              size="xs"
              h={36}
              leftSection={<IconUpload size={14} stroke={1.6} />}
              style={{
                borderTopRightRadius: 0,
                borderBottomRightRadius: 0,
              }}
              onClick={() => setUploadModalOpen(true)}
            >
              Upload PO
            </Button>
            <Menu position="bottom-end" withinPortal>
              <Menu.Target>
                <ActionIcon
                  size={36}
                  variant="filled"
                  aria-label="Upload PO and Million actions"
                  style={{
                    borderTopLeftRadius: 0,
                    borderBottomLeftRadius: 0,
                    borderLeft: "1px solid rgba(255,255,255,0.22)",
                  }}
                >
                  <IconChevronDown size={14} stroke={1.6} />
                </ActionIcon>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item onClick={() => void handleOpenSyncMillion()}>
                  Sync Million
                </Menu.Item>
                <Menu.Divider />
                {(showBatchMillion || showInvCheckboxes) && (
                  <>
                    {showBatchMillion && (
                      <>
                        {selectedDocNumbers.length > 1 && (
                          <Menu.Item
                            color="teal"
                            onClick={openBulkDoModal}
                          >
                            {flowMode === "final_to_finance"
                              ? "Generate DO's & INV's"
                              : "Generate DO's"}
                          </Menu.Item>
                        )}
                        <Menu.Item
                          disabled={selectedDocNumbers.length === 0 || sendMillionBatchMutation.isPending}
                          onClick={() => sendMillionBatchMutation.mutate(selectedDocNumbers)}
                        >
                          Send Bulk to Million
                        </Menu.Item>
                      </>
                    )}
                    {showInvCheckboxes && (
                      <>
                        <Menu.Item
                          color="orange"
                          disabled={
                            selectedInvDocs.length === 0 ||
                            sendInvoiceMillionBatchMutation.isPending
                          }
                          onClick={() =>
                            sendInvoiceMillionBatchMutation.mutate(selectedInvDocs)
                          }
                        >
                          Send Invoice to Million
                        </Menu.Item>
                        <Menu.Item
                          disabled={selectedInvDocs.length === 0}
                          onClick={() => {
                            const rows = paginatedOrders
                              .filter((o) => selectedInvDocs.includes(o.doc_number))
                              .map((o) => ({
                                doc_number: o.doc_number,
                                po_number: o.po_number,
                                buyer_name: o.buyer_details?.buyer_name || "",
                                million_inv_number:
                                  o.ref_document?.million_inv_number ||
                                  o.ref_document?.inv_number ||
                                  o.doc_number,
                              }));
                            setMillionInvModalRows(rows);
                          }}
                        >
                          Assign Million Invoice
                        </Menu.Item>
                      </>
                    )}
                    <Menu.Divider />
                  </>
                )}
                <Menu.Item
                  component="a"
                  href="/MillionAssistant.exe"
                  download="MillionAssistant.exe"
                >
                  Download Million Assistant
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>
      </Group>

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
        <Table style={{ tableLayout: "fixed", width: "100%" }}>
          <Table.Thead>
            <Table.Tr>
              {showSelectionCol && (
                <Table.Th w={42}>
                  <Checkbox
                    aria-label="Select eligible orders"
                    checked={
                      showInvCheckboxes && !showBatchMillion
                        ? allInvStarSelected
                        : allNoDoSelected
                    }
                    indeterminate={
                      showInvCheckboxes && !showBatchMillion
                        ? selectedInvDocs.length > 0 && !allInvStarSelected
                        : selectedDocNumbers.length > 0 && !allNoDoSelected
                    }
                    onChange={() => {
                      if (showInvCheckboxes) {
                        if (allInvStarSelected) {
                          setSelectedInvDocs([]);
                        } else {
                          setSelectedInvDocs(invStarOrders.map((o) => o.doc_number));
                        }
                      }
                      if (showBatchMillion) {
                        if (allNoDoSelected) {
                          setSelectedDocNumbers([]);
                        } else {
                          setSelectedDocNumbers(noDoOrders.map((o) => o.doc_number));
                        }
                      }
                    }}
                  />
                </Table.Th>
              )}
              {activeTab === "Deleted" ? (
                <>
                  <Table.Th w={135}>Doc Number</Table.Th>
                  <Table.Th w={160}>Purchase Order</Table.Th>
                  <Table.Th w={115}>Date</Table.Th>
                  <Table.Th>Buyer</Table.Th>
                  <Table.Th>Reason</Table.Th>
                  <Table.Th w={110}>Action</Table.Th>
                </>
              ) : (
                <>
                  <Table.Th w={160}>Purchase Order</Table.Th>
                  <Table.Th w={115}>Date</Table.Th>
                  <Table.Th>Buyer</Table.Th>
                  <Table.Th>Deliver To</Table.Th>
                  <Table.Th w={125}>Delivery Date</Table.Th>
                  <Table.Th w={150}>Ref Document</Table.Th>
                  <Table.Th w={175}>Action</Table.Th>
                </>
              )}
            </Table.Tr>
          </Table.Thead>
        </Table>

        {ordersQuery.isLoading ? (
          <Center flex={1}>
            <Loader size="sm" />
          </Center>
        ) : paginatedOrders.length === 0 ? (
          <Center flex={1}>
            <Text size="sm" c="dimmed">
              No Order Found
            </Text>
          </Center>
        ) : (
          <ScrollArea flex={1}>
            <Table
              striped
              highlightOnHover
              style={{ tableLayout: "fixed", width: "100%" }}
            >
              <Table.Tbody>
                {paginatedOrders.map((order) => {
                const hasDo = Boolean(order.ref_document?.do_number);
                const hasGdn = Boolean(order.ref_document?.gdn_number);
                const hasInv = Boolean(order.ref_document?.inv_number);
                const isInvStar = hasInv && !order.ref_document?.million_inv_number;
                const canSelectDo = showBatchMillion && !hasDo && order.status !== "Deleted";
                const canSelectInv = isInvStar && order.status !== "Deleted";
                const isSelectable = canSelectDo || canSelectInv;
                const isSelected = canSelectInv
                  ? selectedInvDocs.includes(order.doc_number)
                  : selectedDocNumbers.includes(order.doc_number);

                return (
                  <Table.Tr key={order.doc_number}>
                    {showSelectionCol && (
                      <Table.Td w={42}>
                        <Checkbox
                          aria-label={`Select ${order.po_number}`}
                          disabled={!isSelectable}
                          checked={isSelected}
                          onChange={(e) => {
                            const checked = e.currentTarget.checked;
                            if (canSelectInv) {
                              setSelectedInvDocs((prev) =>
                                checked
                                  ? Array.from(new Set([...prev, order.doc_number]))
                                  : prev.filter((id) => id !== order.doc_number)
                              );
                            } else if (canSelectDo) {
                              setSelectedDocNumbers((prev) =>
                                checked
                                  ? Array.from(new Set([...prev, order.doc_number]))
                                  : prev.filter((id) => id !== order.doc_number)
                              );
                            }
                          }}
                        />
                      </Table.Td>
                    )}
                    {activeTab === "Deleted" ? (
                      <>
                        <Table.Td w={135}>
                          <Text size="xs" ff="monospace" fw={600}>
                            {order.doc_number}
                          </Text>
                        </Table.Td>
                        <Table.Td w={160}>
                          <Anchor
                            component="button"
                            type="button"
                            underline="never"
                            size="xs"
                            fw={700}
                            onClick={() => openDocument(order, "PO")}
                          >
                            {order.po_number}
                          </Anchor>
                        </Table.Td>
                        <Table.Td w={115}>
                          <Text size="xs">{formatDateDMY(order.create_date)}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" truncate>
                            {order.buyer_details?.buyer_name || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text
                            size="xs"
                            c="red.7"
                            truncate
                            title={order.pod_details?.delete_reason || ""}
                          >
                            {order.pod_details?.delete_reason || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td w={110}>
                          <Button
                            size="xs"
                            variant="default"
                            onClick={() => setLogsOrder(order)}
                          >
                            Logs
                          </Button>
                        </Table.Td>
                      </>
                    ) : (
                      <>
                    <Table.Td w={160}>
                      <Anchor
                        component="button"
                        type="button"
                        underline="never"
                        size="xs"
                        fw={700}
                        onClick={() => openDocument(order, "PO")}
                      >
                        {order.po_number}
                      </Anchor>
                      {order.status === "Deleted" &&
                        order.pod_details?.delete_reason && (
                          <Text size="11px" c="red.7" truncate title={order.pod_details.delete_reason}>
                            Deleted: {order.pod_details.delete_reason}
                          </Text>
                        )}
                    </Table.Td>
                    <Table.Td w={115}>
                      <Text size="xs">{formatDateDMY(order.create_date)}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" truncate>
                        {order.buyer_details?.buyer_name || "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" truncate>
                        {order.buyer_details?.location_name || "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td w={125}>
                      <Text
                        size="xs"
                        fw={order.pod_details?.delivered_at ? 600 : undefined}
                        c={order.pod_details?.delivered_at ? "teal" : undefined}
                        title={
                          order.pod_details?.delivered_at
                            ? `Actual Delivered Date (PO Delivery Date: ${formatDateDMY(order.delivery_date)})`
                            : "PO Delivery Date"
                        }
                      >
                        {formatDateDMY(order.pod_details?.delivered_at || order.delivery_date)}
                      </Text>
                    </Table.Td>
                    <Table.Td w={150}>
                      <Group gap="sm">
                        {hasDo && (
                          <Anchor
                            component="button"
                            type="button"
                            underline="never"
                            size="xs"
                            fw={700}
                            c="var(--mantine-color-text)"
                            onClick={() => openDocument(order, "DO")}
                          >
                            DO
                          </Anchor>
                        )}
                        {hasGdn && (
                          <Anchor
                            component="button"
                            type="button"
                            underline="never"
                            size="xs"
                            fw={700}
                            c="var(--mantine-color-text)"
                            onClick={() => openDocument(order, "GDN")}
                          >
                            GDN
                          </Anchor>
                        )}
                        {hasInv && (
                          <Anchor
                            component="button"
                            type="button"
                            underline="never"
                            size="xs"
                            fw={700}
                            c={isInvStar ? "orange.7" : "var(--mantine-color-text)"}
                            title={
                              isInvStar
                                ? "Million Invoice Number not recorded yet"
                                : `Million INV: ${order.ref_document?.million_inv_number}`
                            }
                            onClick={() => openDocument(order, "INV")}
                          >
                            {isInvStar ? "INV*" : "INV"}
                          </Anchor>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td w={175}>
                      {order.status === "Deleted" ? (
                        <Button
                          size="xs"
                          variant="default"
                          onClick={() => setLogsOrder(order)}
                        >
                          Logs
                        </Button>
                      ) : (
                      <Group gap={0} wrap="nowrap">
                        <Button
                          size="xs"
                          variant="default"
                          style={{
                            borderTopRightRadius: 0,
                            borderBottomRightRadius: 0,
                          }}
                          onClick={() => {
                            if (!hasDo) openDoModal(order);
                            else if (!hasInv) openInvModal(order);
                            else setLogsOrder(order);
                          }}
                        >
                          {!hasDo
                            ? flowMode === "final_to_finance"
                              ? "Generate DO & INV"
                              : "Generate DO"
                            : !hasInv
                              ? "Generate INV"
                              : "Logs"}
                        </Button>
                        <Menu position="bottom-end" withinPortal>
                          <Menu.Target>
                            <ActionIcon
                              size={30}
                              variant="default"
                              aria-label="Order actions"
                              style={{
                                borderTopLeftRadius: 0,
                                borderBottomLeftRadius: 0,
                                borderLeft: 0,
                              }}
                            >
                              <IconChevronDown size={14} stroke={1.6} />
                            </ActionIcon>
                          </Menu.Target>
                          <Menu.Dropdown>
                            {!hasDo ? (
                              <>
                                <Menu.Item
                                  disabled={sendMillionMutation.isPending}
                                  onClick={() => sendMillionMutation.mutate(order.doc_number)}
                                >
                                  Send Order to Million
                                </Menu.Item>
                                <Menu.Item onClick={() => setLogsOrder(order)}>
                                  Logs
                                </Menu.Item>
                                <Menu.Divider />
                                <Menu.Item
                                  color="red"
                                  onClick={() => {
                                    setDeleteReason("");
                                    setDeleteConfirmOrder(order);
                                  }}
                                >
                                  Delete Purchase Order
                                </Menu.Item>
                              </>
                            ) : !hasInv ? (
                              <>
                                <Menu.Item onClick={() => openDoModal(order)}>
                                  Edit Delivery Order
                                </Menu.Item>
                                <Menu.Item onClick={() => setLogsOrder(order)}>
                                  Logs
                                </Menu.Item>
                                <Menu.Divider />
                                <Menu.Item
                                  color="red"
                                  disabled={revokeDoMutation.isPending}
                                  onClick={() => revokeDoMutation.mutate(order.doc_number)}
                                >
                                  Revoke Delivery Order
                                </Menu.Item>
                              </>
                            ) : (
                              <>
                                {isInvStar && (
                                  <Menu.Item
                                    color="orange"
                                    disabled={sendInvoiceMillionBatchMutation.isPending}
                                    onClick={() =>
                                      sendInvoiceMillionBatchMutation.mutate([
                                        order.doc_number,
                                      ])
                                    }
                                  >
                                    Send Invoice to Million
                                  </Menu.Item>
                                )}
                                {hasInv && (
                                  <>
                                    <Menu.Item
                                      onClick={() =>
                                        setMillionInvModalRows([
                                          {
                                            doc_number: order.doc_number,
                                            po_number: order.po_number,
                                            buyer_name:
                                              order.buyer_details?.buyer_name || "",
                                            million_inv_number:
                                              order.ref_document?.million_inv_number ||
                                              order.ref_document?.inv_number ||
                                              order.doc_number,
                                          },
                                        ])
                                      }
                                    >
                                      {order.ref_document?.million_inv_number
                                        ? "Re-Assign Million Invoice"
                                        : "Assign Million Invoice"}
                                    </Menu.Item>
                                    <Menu.Divider />
                                  </>
                                )}
                                {(Boolean(order.ref_document?.gdn_number) ||
                                  (order.order_items?.gdn_items?.length || 0) > 0) &&
                                  order.ref_document?.gdn_resolution !== "counter_cn" && (
                                    <>
                                      <Menu.Item
                                        color="orange"
                                        disabled={revokeInvoiceMutation.isPending}
                                        onClick={() => revokeInvoiceMutation.mutate(order.doc_number)}
                                      >
                                        GDN: Revoke Invoice &amp; Re-sync
                                      </Menu.Item>
                                      <Menu.Item
                                        color="blue"
                                        disabled={counterGdnCnMutation.isPending}
                                        onClick={() => counterGdnCnMutation.mutate(order.doc_number)}
                                      >
                                        GDN: Counter with CN
                                      </Menu.Item>
                                      <Menu.Divider />
                                    </>
                                  )}
                                <Menu.Item
                                  color="red"
                                  disabled={revokeInvoiceMutation.isPending}
                                  onClick={() => revokeInvoiceMutation.mutate(order.doc_number)}
                                >
                                  Revoke Invoice
                                </Menu.Item>
                                {order.pod_details?.buyer_grn && (
                                  <>
                                    <Menu.Divider />
                                    <Menu.Item
                                      color="blue"
                                      onClick={() => setBuyerGrnOrder(order)}
                                    >
                                      View Buyer GRN
                                    </Menu.Item>
                                  </>
                                )}
                              </>
                            )}
                          </Menu.Dropdown>
                        </Menu>
                      </Group>
                      )}
                    </Table.Td>
                      </>
                    )}
                  </Table.Tr>
                );
              })}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}

        <Box
          px="md"
          py="xs"
          style={{
            display: "grid",
            gridTemplateColumns: "1fr auto 1fr",
            alignItems: "center",
            gap: 12,
            borderTop: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Group gap="xs" align="center">
            <Text size="xs" c="dimmed">
              Page {page} of {totalPages}
            </Text>
            <Select
              aria-label="Rows per page"
              data={[
                { value: "15", label: "15 / page" },
                { value: "30", label: "30 / page" },
                { value: "100", label: "100 / page" },
                { value: "300", label: "300 / page" },
              ]}
              value={pageSizeStr}
              onChange={(val) => {
                setPageSizeStr(val || "15");
                setPage(1);
              }}
              w={120}
              size="xs"
            />
          </Group>
          <Text size="xs" c="dimmed" ta="center">
            {ordersQuery.data?.total ?? 0}{" "}
            {activeTab === "All" ? "Orders" : `Orders ${activeTab}`}
          </Text>
          <Group justify="flex-end">
            {totalPages > 1 && (
              <Pagination total={totalPages} value={page} onChange={setPage} size="xs" />
            )}
          </Group>
        </Box>
      </Box>

      {/* PDF Blob Viewer Modal */}
      <PdfModule
        opened={Boolean(viewer)}
        onClose={closeViewer}
        blobUrl={viewer?.blobUrl}
        iframeTitle={
          viewer ? `${viewer.order.po_number} ${DOC_MODAL_TITLES[viewer.docType]}` : "Document Preview"
        }
        tabs={[
          { value: "PO", label: "Purchase Order" },
          { value: "DO", label: "Delivery Order" },
          { value: "GDN", label: "Goods Delivery Note" },
          { value: "INV", label: "Tax Invoice" },
        ]}
        activeTab={viewer?.docType}
        onTabChange={(val) => {
          if (viewer) openDocument(viewer.order, val as B2BDocType);
        }}
        emptyTitle={
          viewer?.docType === "DO"
            ? "Delivery Order Not Generated Yet"
            : viewer?.docType === "GDN"
              ? "Goods Delivery Note Pending Delivery"
              : "Tax Invoice Not Generated Yet"
        }
        emptyDescription={
          viewer?.docType === "DO"
            ? "Generate a Delivery Order first to preview this document."
            : viewer?.docType === "GDN"
              ? "The Goods Delivery Note will be available once delivery is completed."
              : "Generate a Tax Invoice after the Delivery Order is ready to preview this document."
        }
      />

      {/* Buyer GRN Counter-Check Modal */}
      <Modal
        opened={Boolean(buyerGrnOrder?.pod_details?.buyer_grn)}
        onClose={() => setBuyerGrnOrder(null)}
        title={
          buyerGrnOrder
            ? `Buyer GRN Counter-Check — ${buyerGrnOrder.po_number || buyerGrnOrder.doc_number}`
            : "Buyer GRN"
        }
        size="lg"
        centered
      >
        {buyerGrnOrder?.pod_details?.buyer_grn && (
          <Stack gap="md">
            <Group justify="space-between" align="flex-start">
              <Stack gap={2}>
                <Text size="xs" fw={700}>
                  {buyerGrnOrder.buyer_details?.buyer_name || "-"}
                </Text>
                <Text size="xs" c="dimmed">
                  {buyerGrnOrder.buyer_details?.location_name || "-"}
                </Text>
                <Text size="xs" c="dimmed">
                  GDN: {buyerGrnOrder.ref_document?.gdn_number || "-"} · INV:{" "}
                  {buyerGrnOrder.ref_document?.inv_number || "-"}
                </Text>
              </Stack>
              <Stack gap={2} align="flex-end">
                <Text size="xs" fw={600}>
                  Submitted By: {buyerGrnOrder.pod_details.buyer_grn.submitted_by || "-"}
                </Text>
                <Text size="xs" c="dimmed">
                  {formatDateTimeDMY(buyerGrnOrder.pod_details.buyer_grn.submitted_at)}
                </Text>
              </Stack>
            </Group>

            {buyerGrnOrder.pod_details.buyer_grn.remark && (
              <Text size="xs" c="orange.8" fw={600}>
                Buyer Remark: {buyerGrnOrder.pod_details.buyer_grn.remark}
              </Text>
            )}

            <ScrollArea.Autosize mah={260}>
              <Table withTableBorder withColumnBorders fz="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>SKU</Table.Th>
                    <Table.Th>Description</Table.Th>
                    <Table.Th w={80} ta="right">
                      GDN Qty
                    </Table.Th>
                    <Table.Th w={95} ta="right">
                      Buyer GRN
                    </Table.Th>
                    <Table.Th w={140}>Remark</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(buyerGrnOrder.pod_details.buyer_grn.items || []).map((it, idx) => {
                    const diff = Number(it.buyer_received_qty || 0) !== Number(it.gdn_qty || 0);
                    return (
                      <Table.Tr key={`${it.sku}-${idx}`}>
                        <Table.Td>
                          <Text size="xs" ff="monospace">
                            {it.sku}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{it.product_name}</Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs">{it.gdn_qty}</Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" fw={700} c={diff ? "red.7" : undefined}>
                            {it.buyer_received_qty}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{it.remark || "-"}</Text>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </ScrollArea.Autosize>

            {Array.isArray(buyerGrnOrder.pod_details.buyer_grn.images) &&
              buyerGrnOrder.pod_details.buyer_grn.images.length > 0 && (
                <Box>
                  <Text size="xs" fw={700} mb={6}>
                    Buyer Proof Photos ({buyerGrnOrder.pod_details.buyer_grn.images.length})
                  </Text>
                  <Flex gap="sm" wrap="wrap">
                    {buyerGrnOrder.pod_details.buyer_grn.images.map((url, idx) => (
                      <Anchor key={idx} href={url} target="_blank" rel="noopener noreferrer">
                        <Image
                          src={url}
                          alt={`Buyer GRN ${idx + 1}`}
                          w={120}
                          h={120}
                          fit="cover"
                          radius="sm"
                        />
                      </Anchor>
                    ))}
                  </Flex>
                </Box>
              )}
          </Stack>
        )}
      </Modal>

      {/* Order Activity Logs Modal */}
      <Modal
        opened={Boolean(logsOrder)}
        onClose={() => setLogsOrder(null)}
        title={logsOrder ? `Order Logs — ${logsOrder.po_number}` : "Order Logs"}
        size="md"
        centered
      >
        {logsOrder && (
          <Stack gap="sm">
            {logsModalQuery.isLoading && activeLogsList.length === 0 ? (
              <Center py="md">
                <Loader size="sm" />
              </Center>
            ) : activeLogsList.length > 0 ? (
              [...activeLogsList].reverse().map((log, idx) => (
                <Box
                  key={`${log.timestamp}-${idx}`}
                  pb="xs"
                  style={{
                    borderBottom: "1px solid var(--mantine-color-default-border)",
                  }}
                >
                  <Group justify="space-between" gap="xs">
                    <Text size="sm" fw={600}>
                      {log.action}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {formatDateTimeDMY(log.timestamp)}
                    </Text>
                  </Group>
                  <Text size="xs" c="dimmed">
                    By {log.actionBy}
                  </Text>
                  {log.remark && (
                    <Text size="xs" mt={4}>
                      {log.remark}
                    </Text>
                  )}
                </Box>
              ))
            ) : (
              <Text size="sm" c="dimmed">
                No activity logs yet.
              </Text>
            )}
          </Stack>
        )}
      </Modal>

      {/* Bulk Generate DO's & INV's Modal (2-Column Fixed Height matching Upload PO) */}
      <Modal
        opened={bulkDoDrafts.length > 0}
        onClose={() => {
          if (!bulkSaveDraftDoMutation.isPending && !bulkGenerateDoMutation.isPending) {
            setBulkDoDrafts([]);
          }
        }}
        title={
          flowMode === "final_to_finance"
            ? `Generate DO's & INV's (${bulkDoDrafts.length} Orders)`
            : `Generate Delivery Orders (${bulkDoDrafts.length} Orders)`
        }
        size="92%"
        centered
        styles={{
          content: { overflow: "hidden" },
          body: {
            height: "78vh",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          },
        }}
      >
        {(() => {
          const activeDraft = bulkDoDrafts[bulkDoActiveIdx] || bulkDoDrafts[0];
          if (!activeDraft) return null;
          const allChecked = bulkDoDrafts.every((d) => d.checked);
          const allHaveDo = bulkDoDrafts.every((d) => Boolean(d.do_number.trim()));
          const allHaveBilling =
            flowMode !== "final_to_finance" ||
            bulkDoDrafts.every((d) => Boolean(d.billing_address.trim()));
          const updateActiveDraft = (
            patch: Partial<typeof activeDraft>
          ) => {
            setBulkDoDrafts((prev) =>
              prev.map((d, i) => (i === bulkDoActiveIdx ? { ...d, ...patch } : d))
            );
          };

          return (
            <>
              <Flex flex={1} mih={0} gap="md" style={{ overflow: "hidden" }}>
                {/* Column 1 (Left): DO Header & Delivery Details (100% matching Generate DO & INV) */}
                <ScrollArea w={405} style={{ flexShrink: 0 }} type="auto">
                  <Stack gap="sm" pr="md">
                    <Group justify="space-between" align="center">
                      {bulkDoDrafts.length > 1 ? (
                        <Group gap={4} align="center">
                          <ActionIcon
                            size="sm"
                            variant="default"
                            radius="xl"
                            aria-label="Previous order"
                            disabled={bulkDoActiveIdx === 0}
                            onClick={() => {
                              setIsChangingBulkDoLocation(false);
                              setBulkDoActiveIdx((i) => Math.max(0, i - 1));
                            }}
                          >
                            <IconChevronLeft size={14} />
                          </ActionIcon>
                          <Text size="xs" fw={700} px={6}>
                            Order {bulkDoActiveIdx + 1} of {bulkDoDrafts.length}
                          </Text>
                          <ActionIcon
                            size="sm"
                            variant="default"
                            radius="xl"
                            aria-label="Next order"
                            disabled={bulkDoActiveIdx >= bulkDoDrafts.length - 1}
                            onClick={() => {
                              setIsChangingBulkDoLocation(false);
                              setBulkDoActiveIdx((i) =>
                                Math.min(bulkDoDrafts.length - 1, i + 1)
                              );
                            }}
                          >
                            <IconChevronRight size={14} />
                          </ActionIcon>
                        </Group>
                      ) : (
                        <Text size="xs" fw={600}>
                          Order 1 of 1
                        </Text>
                      )}
                      <Text size="xs" c="dimmed">
                        {bulkDoDrafts.filter((d) => d.checked).length}/{bulkDoDrafts.length} checked
                      </Text>
                    </Group>

                    <TextInput
                      label={flowMode === "final_to_finance" ? "DO & INV Number" : "DO Number"}
                      placeholder="DO number from Million System (e.g. DO002570)"
                      required
                      disabled={flowMode === "final_to_finance"}
                      value={activeDraft.do_number}
                      onChange={(e) =>
                        updateActiveDraft({ do_number: e.currentTarget.value })
                      }
                    />

                    <Group grow>
                      <TextInput
                        label="PO Number"
                        value={activeDraft.po_number}
                        disabled
                      />
                      <TextInput
                        label="Delivery Date"
                        value={
                          activeDraft.delivery_date
                            ? formatDateDMY(activeDraft.delivery_date)
                            : "-"
                        }
                        readOnly
                      />
                    </Group>

                    <Group justify="space-between" align="center">
                      <Text size="xs" c="dimmed" fw={500}>
                        Delivery Location
                      </Text>
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        onClick={() => setIsChangingBulkDoLocation((v) => !v)}
                      >
                        {isChangingBulkDoLocation ? "Cancel" : "Change"}
                      </Button>
                    </Group>

                    {isChangingBulkDoLocation && (
                      <Select
                        label="Search Outlet Name"
                        placeholder="Type outlet name to change location..."
                        searchable
                        clearable
                        nothingFoundMessage="No outlet found"
                        data={bulkDoAddressOptions}
                        value={activeDraft.matched_address_id}
                        onChange={(addrId) => {
                          const found = bulkDoSavedAddresses.find((a) => a.id === addrId);
                          if (found) {
                            updateActiveDraft({
                              matched_address_id: found.id,
                              location_name: found.location_name,
                              postal_code: found.postal_code,
                              delivery_address: found.address,
                              buyer_details: {
                                ...(activeDraft.buyer_details || {}),
                                address_id: found.id,
                                location_name: found.location_name,
                                postal_code: found.postal_code,
                                delivery_address: found.address,
                              },
                            });
                            setIsChangingBulkDoLocation(false);
                          }
                        }}
                      />
                    )}

                    <TextInput
                      label="Buyer / Chain"
                      value={
                        activeDraft.buyer_details?.chain_name ||
                        activeDraft.buyer_name ||
                        "-"
                      }
                      readOnly
                    />

                    <Group gap="xs" wrap="nowrap" align="flex-end">
                      <TextInput
                        flex={1}
                        label="Location / Outlet Name"
                        value={activeDraft.location_name || "-"}
                        readOnly
                      />
                      <TextInput
                        w={110}
                        label="Postal Code"
                        value={activeDraft.postal_code || "-"}
                        readOnly
                      />
                    </Group>

                    <Textarea
                      label="Delivery Address"
                      rows={2}
                      value={activeDraft.delivery_address || "-"}
                      readOnly
                    />

                    {flowMode === "final_to_finance" && (
                      <Textarea
                        label="Billing Address"
                        placeholder="Enter billing address (required for INV)"
                        required
                        error={
                          !activeDraft.billing_address.trim()
                            ? "Billing address is required for Invoice"
                            : undefined
                        }
                        rows={2}
                        value={activeDraft.billing_address}
                        onChange={(e) =>
                          updateActiveDraft({
                            billing_address: e.currentTarget.value,
                            buyer_details: {
                              ...(activeDraft.buyer_details || {}),
                              billing_address: e.currentTarget.value,
                            },
                          })
                        }
                      />
                    )}

                    <Divider />

                    <Group justify="space-between">
                      <Text size="xs" c="dimmed">
                        Total DO Qty
                      </Text>
                      <Text size="sm" fw={700}>
                        {(() => {
                          const totalEa = activeDraft.items.reduce(
                            (sum, l) => sum + (Number(l.qty) || 0),
                            0
                          );
                          const totalCtn = activeDraft.items.reduce((sum, l) => {
                            const q = Number(l.qty) || 0;
                            const p = Number(l.packing) || 1;
                            return sum + (p > 0 ? q / p : q);
                          }, 0);
                          const ctnFmt = Number.isInteger(totalCtn)
                            ? String(totalCtn)
                            : totalCtn.toFixed(2);
                          return `${totalEa} EA | ${ctnFmt} CTN`;
                        })()}
                      </Text>
                    </Group>
                  </Stack>
                </ScrollArea>

                <Divider orientation="vertical" />

                {/* Column 2 (Right): Delivery Order Items Table + Sticky Totals Bar (matching Generate DO & INV) */}
                <Box
                  flex={1}
                  miw={0}
                  mih={0}
                  style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
                >
                  <Group justify="space-between" align="center" mb="xs">
                    <Text size="sm" fw={600}>
                      Delivery Order Items ({activeDraft.items.length})
                    </Text>
                    <Group gap="xs">
                      <Button
                        size="xs"
                        variant="default"
                        onClick={() =>
                          updateActiveDraft({
                            items: activeDraft.original_items.map((it) => ({ ...it })),
                          })
                        }
                      >
                        Reset to PO
                      </Button>
                      <Button
                        size="xs"
                        variant="default"
                        leftSection={<IconPlus size={14} />}
                        onClick={() =>
                          updateActiveDraft({
                            items: [
                              ...activeDraft.items,
                              { ...createEmptyLine(), tax_type: "SR9" as const },
                            ],
                          })
                        }
                      >
                        Add Line
                      </Button>
                    </Group>
                  </Group>

                  <Box
                    flex={1}
                    mih={0}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      border: "1px solid var(--mantine-color-default-border)",
                      borderRadius: "var(--mantine-radius-default)",
                      overflow: "hidden",
                    }}
                  >
                    <ScrollArea flex={1} mih={0}>
                      <Table highlightOnHover>
                        <Table.Thead>
                          <Table.Tr>
                            <Table.Th w={110}>SKU</Table.Th>
                            <Table.Th>Description</Table.Th>
                            <Table.Th w={85}>Qty</Table.Th>
                            <Table.Th w={75}>Packing</Table.Th>
                            <Table.Th w={90}>Unit Price</Table.Th>
                            <Table.Th w={95}>Tax Code</Table.Th>
                            <Table.Th w={150}>Remark</Table.Th>
                            <Table.Th w={40} />
                          </Table.Tr>
                        </Table.Thead>
                        <Table.Tbody>
                          {activeDraft.items.map((it, itemIdx) => (
                            <Table.Tr key={`${it.sku}-${itemIdx}`}>
                              <Table.Td>
                                <TextInput
                                  size="xs"
                                  value={it.sku}
                                  onChange={(e) => {
                                    const val = e.currentTarget.value;
                                    const nextItems = activeDraft.items.map((x, j) =>
                                      j === itemIdx ? { ...x, sku: val } : x
                                    );
                                    updateActiveDraft({ items: nextItems });
                                  }}
                                />
                              </Table.Td>
                              <Table.Td>
                                <TextInput
                                  size="xs"
                                  value={it.product_name}
                                  onChange={(e) => {
                                    const val = e.currentTarget.value.toUpperCase();
                                    const nextItems = activeDraft.items.map((x, j) =>
                                      j === itemIdx ? { ...x, product_name: val } : x
                                    );
                                    updateActiveDraft({ items: nextItems });
                                  }}
                                />
                              </Table.Td>
                              <Table.Td>
                                <NumberInput
                                  size="xs"
                                  min={0}
                                  hideControls
                                  rightSection={
                                    <Text size="xs" c="dimmed">
                                      EA
                                    </Text>
                                  }
                                  rightSectionWidth={28}
                                  rightSectionPointerEvents="none"
                                  value={it.qty}
                                  onChange={(v) => {
                                    const nextItems = activeDraft.items.map((x, j) =>
                                      j === itemIdx ? { ...x, qty: Number(v) || 0 } : x
                                    );
                                    updateActiveDraft({ items: nextItems });
                                  }}
                                />
                              </Table.Td>
                              <Table.Td>
                                <NumberInput
                                  size="xs"
                                  min={0}
                                  hideControls
                                  value={it.packing ?? (it.sku?.trim() ? 1 : 0)}
                                  onChange={(v) => {
                                    const nextItems = activeDraft.items.map((x, j) =>
                                      j === itemIdx
                                        ? { ...x, packing: Math.max(0, Number(v) || 0) }
                                        : x
                                    );
                                    updateActiveDraft({ items: nextItems });
                                  }}
                                />
                              </Table.Td>
                              <Table.Td>
                                <NumberInput
                                  size="xs"
                                  min={0}
                                  decimalScale={4}
                                  hideControls
                                  value={it.unit_price ?? 0}
                                  onChange={(v) => {
                                    const nextItems = activeDraft.items.map((x, j) =>
                                      j === itemIdx
                                        ? { ...x, unit_price: Number(v) || 0 }
                                        : x
                                    );
                                    updateActiveDraft({ items: nextItems });
                                  }}
                                />
                              </Table.Td>
                              <Table.Td>
                                <Select
                                  size="xs"
                                  data={[
                                    { value: "SR9", label: "SR9" },
                                    { value: "SR9i", label: "SR9i" },
                                    { value: "ZR", label: "ZR" },
                                  ]}
                                  value={
                                    it.tax_type ||
                                    ((it.sku || "").toUpperCase().includes("BCRS") ||
                                    (it.product_name || "").toUpperCase().includes("BCRS")
                                      ? "ZR"
                                      : "SR9")
                                  }
                                  onChange={(val) => {
                                    const nextItems = activeDraft.items.map((x, j) =>
                                      j === itemIdx
                                        ? {
                                            ...x,
                                            tax_type: (val === "SR9i" || val === "ZR"
                                              ? val
                                              : "SR9") as "SR9" | "SR9i" | "ZR",
                                          }
                                        : x
                                    );
                                    updateActiveDraft({ items: nextItems });
                                  }}
                                />
                              </Table.Td>
                              <Table.Td>
                                <TextInput
                                  size="xs"
                                  placeholder="Line remark"
                                  value={it.remark || ""}
                                  onChange={(e) => {
                                    const val = e.currentTarget.value;
                                    const nextItems = activeDraft.items.map((x, j) =>
                                      j === itemIdx ? { ...x, remark: val } : x
                                    );
                                    updateActiveDraft({ items: nextItems });
                                  }}
                                />
                              </Table.Td>
                              <Table.Td>
                                <ActionIcon
                                  size="sm"
                                  variant="subtle"
                                  color="gray"
                                  aria-label="Delete line"
                                  onClick={() => {
                                    const nextItems = activeDraft.items.filter(
                                      (_, j) => j !== itemIdx
                                    );
                                    updateActiveDraft({ items: nextItems });
                                  }}
                                >
                                  <IconTrash size={15} stroke={1.6} />
                                </ActionIcon>
                              </Table.Td>
                            </Table.Tr>
                          ))}
                        </Table.Tbody>
                      </Table>
                    </ScrollArea>

                    {/* Sticky Bottom Totals Bar matching Invoice */}
                    {(() => {
                      let totalTaxable = 0;
                      let totalZeroTax = 0;
                      let totalTax = 0;
                      for (const item of activeDraft.items) {
                        const q = Number(item.qty || 0);
                        const amt = Number(item.unit_price || 0) * q;
                        const t = item.tax_type || "SR9";
                        if (t === "ZR") {
                          totalZeroTax += amt;
                        } else if (t === "SR9i") {
                          const taxable = amt / 1.09;
                          totalTaxable += taxable;
                          totalTax += amt - taxable;
                        } else {
                          totalTaxable += amt;
                          totalTax += amt * 0.09;
                        }
                      }
                      const subtotal = totalTaxable + totalZeroTax;
                      const totalAmount = subtotal + totalTax;
                      const hasZeroTaxItems = activeDraft.items.some(
                        (i) => (i.tax_type || "SR9") === "ZR"
                      );

                      return (
                        <Group
                          justify="flex-end"
                          align="center"
                          px="md"
                          py="xs"
                          bg="var(--mantine-color-body)"
                          style={{
                            borderTop: "1px solid var(--mantine-color-default-border)",
                            flexShrink: 0,
                          }}
                        >
                          <Group gap="lg">
                            <Text size="xs" c="dimmed">
                              Taxable:{" "}
                              <Text
                                span
                                fw={600}
                                c="var(--mantine-color-text)"
                                style={{ fontVariantNumeric: "tabular-nums" }}
                              >
                                ${totalTaxable.toFixed(2)}
                              </Text>
                            </Text>
                            {hasZeroTaxItems && (
                              <Text size="xs" c="dimmed">
                                Zero-Rated:{" "}
                                <Text
                                  span
                                  fw={600}
                                  c="var(--mantine-color-text)"
                                  style={{ fontVariantNumeric: "tabular-nums" }}
                                >
                                  ${totalZeroTax.toFixed(2)}
                                </Text>
                              </Text>
                            )}
                            <Text size="xs" c="dimmed">
                              Subtotal:{" "}
                              <Text
                                span
                                fw={600}
                                c="var(--mantine-color-text)"
                                style={{ fontVariantNumeric: "tabular-nums" }}
                              >
                                ${subtotal.toFixed(2)}
                              </Text>
                            </Text>
                            <Text size="xs" c="dimmed">
                              GST (9%):{" "}
                              <Text
                                span
                                fw={600}
                                c="var(--mantine-color-text)"
                                style={{ fontVariantNumeric: "tabular-nums" }}
                              >
                                ${totalTax.toFixed(2)}
                              </Text>
                            </Text>
                            <Text size="sm" fw={700} style={{ fontVariantNumeric: "tabular-nums" }}>
                              Total: ${totalAmount.toFixed(2)}
                            </Text>
                          </Group>
                        </Group>
                      );
                    })()}
                  </Box>
                </Box>
              </Flex>

              <Divider my="sm" />

              <Group justify="space-between" align="center">
                <Checkbox
                  label="I have checked the order items"
                  checked={activeDraft.checked}
                  onChange={(e) =>
                    updateActiveDraft({ checked: e.currentTarget.checked })
                  }
                />
                <Group gap="sm">
                  <Button
                    variant="default"
                    onClick={() => setBulkDoDrafts([])}
                  >
                    Cancel
                  </Button>
                <Button
                  variant="light"
                  loading={bulkSaveDraftDoMutation.isPending}
                  onClick={() => bulkSaveDraftDoMutation.mutate(bulkDoDrafts)}
                >
                  Save Draft DO
                </Button>
                <Button
                  loading={bulkGenerateDoMutation.isPending}
                  disabled={!allChecked || !allHaveDo || !allHaveBilling}
                  onClick={() => bulkGenerateDoMutation.mutate(bulkDoDrafts)}
                >
                  {flowMode === "final_to_finance"
                    ? "Generate DO & INV"
                    : "Save Delivery Orders"}
                </Button>
                </Group>
              </Group>
            </>
          );
        })()}
      </Modal>

      {/* Generate / Edit Delivery Order Modal (2-Column Fixed Height matching PO Form) */}
      <Modal
        opened={Boolean(doModalOrder)}
        onClose={() => setDoModalOrder(null)}
        title={
          doModalOrder?.ref_document?.do_number
            ? `Edit Delivery Order — ${doModalOrder.po_number}`
            : flowMode === "final_to_finance"
              ? `Generate DO & INV — ${doModalOrder?.po_number || ""}`
              : `Generate Delivery Order — ${doModalOrder?.po_number || ""}`
        }
        size="92%"
        centered
        styles={{
          content: { overflow: "hidden" },
          body: {
            height: "78vh",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          },
        }}
      >
        {doModalOrder && (
          <>
            <Flex flex={1} mih={0} gap="md" style={{ overflow: "hidden" }}>
              {/* Column 1 (Left): DO Header & Delivery Details */}
              <ScrollArea w={405} style={{ flexShrink: 0 }} type="auto">
                <Stack gap="sm" pr="md">
                  <TextInput
                    label={flowMode === "final_to_finance" ? "DO & INV Number" : "DO Number"}
                    placeholder="DO number from Million System (e.g. DO002570)"
                    required
                    disabled={
                      flowMode === "final_to_finance" &&
                      !doModalOrder?.ref_document?.do_number
                    }
                    value={doNumber}
                    onChange={(e) => setDoNumber(e.currentTarget.value)}
                  />

                  <Group grow>
                    <TextInput
                      label="PO Number"
                      value={doModalOrder.po_number}
                      disabled
                    />
                    <TextInput
                      label="Delivery Date"
                      value={formatDateDMY(doModalOrder.delivery_date)}
                      readOnly
                    />
                  </Group>

                  <Group justify="space-between" align="center">
                    <Text size="xs" c="dimmed" fw={500}>
                      Delivery Location
                    </Text>
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      onClick={() => setIsChangingDoLocation((v) => !v)}
                    >
                      {isChangingDoLocation ? "Cancel" : "Change"}
                    </Button>
                  </Group>

                  {isChangingDoLocation && (
                    <Select
                      label="Search Outlet Name"
                      placeholder="Type outlet name to change location..."
                      searchable
                      clearable
                      nothingFoundMessage="No outlet found"
                      data={doLocationOptions}
                      onChange={(addrId) => {
                        const found = doSavedAddresses.find((a) => a.id === addrId);
                        if (found) {
                          const chName =
                            doSavedChains.find((c) => c.id === found.chain_id)?.chain_name ||
                            doBuyerDetails?.chain_name;
                          setDoBuyerDetails({
                            ...doBuyerDetails,
                            address_id: found.id,
                            chain_name: chName,
                            location_name: found.location_name,
                            delivery_address: found.address,
                            postal_code: found.postal_code,
                          });
                          setIsChangingDoLocation(false);
                        }
                      }}
                    />
                  )}

                  <TextInput
                    label="Buyer / Chain"
                    value={
                      doBuyerDetails?.chain_name ||
                      doBuyerDetails?.buyer_name ||
                      "-"
                    }
                    readOnly
                  />

                  <Group gap="xs" wrap="nowrap" align="flex-end">
                    <TextInput
                      flex={1}
                      label="Location / Outlet Name"
                      value={doBuyerDetails?.location_name || "-"}
                      readOnly
                    />
                    <TextInput
                      w={110}
                      label="Postal Code"
                      value={doBuyerDetails?.postal_code || "-"}
                      readOnly
                    />
                  </Group>

                  <Textarea
                    label="Delivery Address"
                    rows={2}
                    value={doBuyerDetails?.delivery_address || "-"}
                    readOnly
                  />

                  {flowMode === "final_to_finance" && (
                    <Textarea
                      label="Billing Address"
                      placeholder="Enter billing address (required for INV)"
                      required
                      error={
                        !doBuyerDetails?.billing_address?.trim()
                          ? "Billing address is required for Invoice"
                          : undefined
                      }
                      rows={2}
                      value={doBuyerDetails?.billing_address || ""}
                      onChange={(e) =>
                        setDoBuyerDetails((prev) => ({
                          ...(prev || {}),
                          billing_address: e.currentTarget.value,
                        }))
                      }
                    />
                  )}

                  <Divider />

                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      Total DO Qty
                    </Text>
                    <Text size="sm" fw={700}>
                      {(() => {
                        const totalEa = doLines.reduce((sum, l) => sum + (Number(l.qty) || 0), 0);
                        const totalCtn = doLines.reduce((sum, l) => {
                          const q = Number(l.qty) || 0;
                          const p = Number(l.packing) || 1;
                          return sum + (p > 0 ? q / p : q);
                        }, 0);
                        const ctnFmt = Number.isInteger(totalCtn)
                          ? String(totalCtn)
                          : totalCtn.toFixed(2);
                        return `${totalEa} EA | ${ctnFmt} CTN`;
                      })()}
                    </Text>
                  </Group>
                </Stack>
              </ScrollArea>

              <Divider orientation="vertical" />

              {/* Column 2 (Right): Scrollable Delivery Order Items Table */}
              <Box
                flex={1}
                miw={0}
                mih={0}
                style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
              >
                <Group justify="space-between" align="center" mb="xs">
                  <Text size="sm" fw={600}>
                    Delivery Order Items ({doLines.length})
                  </Text>
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconPlus size={14} />}
                    onClick={() => setDoLines((prev) => [...prev, createEmptyLine()])}
                  >
                    Add Line
                  </Button>
                </Group>

                <ScrollArea
                  flex={1}
                  mih={0}
                  style={{
                    border: "1px solid var(--mantine-color-default-border)",
                    borderRadius: "var(--mantine-radius-default)",
                  }}
                >
                  <Table highlightOnHover>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th w={110}>SKU</Table.Th>
                        <Table.Th>Description</Table.Th>
                        <Table.Th w={75}>Qty (EA)</Table.Th>
                        <Table.Th w={75}>Packing</Table.Th>
                        <Table.Th w={90}>Unit Price</Table.Th>
                        <Table.Th w={95}>Tax Code</Table.Th>
                        <Table.Th w={150}>Remark</Table.Th>
                        <Table.Th w={40} />
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {doLines.map((line, idx) => (
                        <Table.Tr key={idx}>
                          <Table.Td>
                            <TextInput
                              size="xs"
                              value={line.sku}
                              onChange={(e) => updateDoLine(idx, { sku: e.currentTarget.value })}
                            />
                          </Table.Td>
                          <Table.Td>
                            <TextInput
                              size="xs"
                              value={line.product_name}
                              onChange={(e) =>
                                updateDoLine(idx, { product_name: e.currentTarget.value })
                              }
                            />
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={0}
                              hideControls
                              value={line.qty}
                              onChange={(val) => updateDoLine(idx, { qty: Number(val) || 0 })}
                            />
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={0}
                              hideControls
                              value={line.packing ?? (line.sku?.trim() ? 1 : 0)}
                              onChange={(val) =>
                                updateDoLine(idx, { packing: Math.max(0, Number(val) || 0) })
                              }
                            />
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={0}
                              decimalScale={4}
                              hideControls
                              value={line.unit_price ?? 0}
                              onChange={(val) =>
                                updateDoLine(idx, { unit_price: Number(val) || 0 })
                              }
                            />
                          </Table.Td>
                          <Table.Td>
                            <Select
                              size="xs"
                              data={[
                                { value: "SR9", label: "SR9" },
                                { value: "SR9i", label: "SR9i" },
                                { value: "ZR", label: "ZR" },
                              ]}
                              value={
                                line.tax_type ||
                                ((line.sku || "").toUpperCase().includes("BCRS") ||
                                (line.product_name || "").toUpperCase().includes("BCRS")
                                  ? "ZR"
                                  : "SR9")
                              }
                              onChange={(val) =>
                                updateDoLine(idx, {
                                  tax_type:
                                    val === "SR9i" || val === "ZR" ? val : "SR9",
                                })
                              }
                            />
                          </Table.Td>
                          <Table.Td>
                            <TextInput
                              size="xs"
                              placeholder="Line remark"
                              value={line.remark || ""}
                              onChange={(e) => updateDoLine(idx, { remark: e.currentTarget.value })}
                            />
                          </Table.Td>
                          <Table.Td>
                            <ActionIcon
                              size="sm"
                              variant="subtle"
                              color="red"
                              aria-label="Delete line"
                              onClick={() =>
                                setDoLines((prev) => prev.filter((_, i) => i !== idx))
                              }
                            >
                              <IconTrash size={15} stroke={1.6} />
                            </ActionIcon>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              </Box>
            </Flex>

            <Divider my="sm" />

            <Group justify="flex-end">
              <Button variant="default" onClick={() => setDoModalOrder(null)}>
                Cancel
              </Button>
              {!doModalOrder.ref_document?.do_number && (
                <Button
                  variant="light"
                  loading={saveDraftDoMutation.isPending}
                  onClick={() =>
                    saveDraftDoMutation.mutate({
                      docNumber: doModalOrder.doc_number,
                      doItems: doLines.filter((l) => l.sku.trim() || l.product_name.trim()),
                      buyerDetails: doBuyerDetails,
                    })
                  }
                >
                  Save Draft DO
                </Button>
              )}
              <Button
                loading={saveDoMutation.isPending}
                disabled={
                  !doNumber.trim() ||
                  (flowMode === "final_to_finance" &&
                    !doModalOrder.ref_document?.inv_number &&
                    !doBuyerDetails?.billing_address?.trim())
                }
                onClick={() =>
                  saveDoMutation.mutate({
                    docNumber: doModalOrder.doc_number,
                    doNumber: doNumber.trim(),
                    doItems: doLines.filter((l) => l.sku.trim() || l.product_name.trim()),
                    buyerDetails: doBuyerDetails,
                  })
                }
              >
                {doModalOrder.ref_document?.do_number
                  ? "Save Delivery Order"
                  : flowMode === "final_to_finance"
                    ? "Generate DO & INV"
                    : "Save Delivery Order"}
              </Button>
            </Group>
          </>
        )}
      </Modal>

      {/* Generate Invoice Modal (2-Column Fixed Height matching PO & DO Forms) */}
      <Modal
        opened={Boolean(invModalOrder)}
        onClose={() => setInvModalOrder(null)}
        title={`Generate Invoice — ${invModalOrder?.po_number || ""}`}
        size="92%"
        centered
        styles={{
          content: { overflow: "hidden" },
          body: {
            height: "78vh",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          },
        }}
      >
        {invModalOrder && (
          <>
            <Flex flex={1} mih={0} gap="md" style={{ overflow: "hidden" }}>
              {/* Column 1 (Left): Invoice Header, Disabled PO/DO & Totals */}
              <ScrollArea w={405} style={{ flexShrink: 0 }} type="auto">
                <Stack gap="sm" pr="md">
                  <TextInput
                    label="Invoice Number"
                    placeholder="Invoice number from Million (e.g. INV001234)"
                    required
                    value={invNumber}
                    onChange={(e) => setInvNumber(e.currentTarget.value)}
                  />

                  <Group grow>
                    <TextInput
                      label="PO Number"
                      value={invModalOrder.po_number}
                      disabled
                    />
                    <TextInput
                      label="DO Number"
                      value={invModalOrder.ref_document?.do_number || "-"}
                      disabled
                    />
                  </Group>

                  <Group justify="space-between" align="center">
                    <Text size="xs" fw={600} c="dimmed">
                      Billing Details
                    </Text>
                    {billingAddressOptions.length > 0 && !isAddingInvBilling && (
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        onClick={() => setIsAddingInvBilling(true)}
                      >
                        + Register New
                      </Button>
                    )}
                  </Group>

                  <TextInput
                    label="Buyer"
                    value={
                      invModalOrder.buyer_details?.buyer_name ||
                      invModalOrder.buyer_details?.chain_name ||
                      "-"
                    }
                    disabled
                  />

                  {billingAddressOptions.length > 0 && !isAddingInvBilling ? (
                    <Select
                      label="Billing Address"
                      placeholder="Select billing address"
                      searchable
                      data={billingAddressOptions}
                      value={selectedBillingAddrId || billingAddressOptions[0]?.value || null}
                      onChange={(v) => setSelectedBillingAddrId(v)}
                    />
                  ) : (
                    <Stack gap="xs">
                      <Textarea
                        label="Billing Address"
                        placeholder="No billing address registered yet — enter billing address"
                        required
                        rows={2}
                        value={invBillingAddress}
                        onChange={(e) => setInvBillingAddress(e.currentTarget.value)}
                      />
                      <Group gap="xs" align="flex-end">
                        <TextInput
                          w={120}
                          label="Postal Code"
                          placeholder="e.g. 619523"
                          value={invBillingPostal}
                          onChange={(e) => setInvBillingPostal(e.currentTarget.value)}
                        />
                        <Button
                          flex={1}
                          variant="light"
                          loading={isSavingInvBilling}
                          disabled={!invBillingAddress.trim() || !invBuyerId}
                          onClick={handleRegisterInvBillingAddress}
                        >
                          Register Billing Address
                        </Button>
                        {isAddingInvBilling && billingAddressOptions.length > 0 && (
                          <Button
                            variant="default"
                            onClick={() => setIsAddingInvBilling(false)}
                          >
                            Cancel
                          </Button>
                        )}
                      </Group>
                    </Stack>
                  )}

                  <Divider />

                  {(() => {
                    let totalTaxable = 0;
                    let totalZeroTax = 0;
                    let totalTax = 0;
                    for (const item of invLines) {
                      const lineAmount = Number(item.unit_price || 0) * Number(item.qty || 0);
                      const itemTax = item.tax_type || "SR9";
                      if (itemTax === "ZR") {
                        totalZeroTax += lineAmount;
                      } else if (itemTax === "SR9i") {
                        const taxable = lineAmount / 1.09;
                        totalTaxable += taxable;
                        totalTax += lineAmount - taxable;
                      } else {
                        totalTaxable += lineAmount;
                        totalTax += lineAmount * 0.09;
                      }
                    }
                    const subtotal = totalTaxable + totalZeroTax;
                    const totalAmountToPaid = subtotal + totalTax;
                    const hasZeroTaxItems = invLines.some((i) => (i.tax_type || "SR9") === "ZR");
                    return (
                      <Stack gap={4}>
                        <Group justify="space-between">
                          <Text size="xs" c="dimmed">
                            Taxable Amount
                          </Text>
                          <Text size="xs" fw={600}>
                            ${totalTaxable.toFixed(2)}
                          </Text>
                        </Group>
                        {hasZeroTaxItems && (
                          <Group justify="space-between">
                            <Text size="xs" c="dimmed">
                              Zero-Rated Amount
                            </Text>
                            <Text size="xs" fw={600}>
                              ${totalZeroTax.toFixed(2)}
                            </Text>
                          </Group>
                        )}
                        <Group justify="space-between">
                          <Text size="xs" c="dimmed">
                            Subtotal
                          </Text>
                          <Text size="xs" fw={600}>
                            ${subtotal.toFixed(2)}
                          </Text>
                        </Group>
                        <Group justify="space-between">
                          <Text size="xs" c="dimmed">
                            Total GST
                          </Text>
                          <Text size="xs" fw={600}>
                            ${totalTax.toFixed(2)}
                          </Text>
                        </Group>
                        <Divider my={2} />
                        <Group justify="space-between">
                          <Text size="xs" fw={700}>
                            Total Amount Payable
                          </Text>
                          <Text size="sm" fw={700}>
                            ${totalAmountToPaid.toFixed(2)}
                          </Text>
                        </Group>
                      </Stack>
                    );
                  })()}
                </Stack>
              </ScrollArea>

              <Divider orientation="vertical" />

              {/* Column 2 (Right): Scrollable Invoice Items Table */}
              <Box
                flex={1}
                miw={0}
                mih={0}
                style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
              >
                <Group justify="space-between" align="center" mb="xs">
                  <Text size="sm" fw={600}>
                    Invoice Line Items ({invLines.length})
                  </Text>
                </Group>

                <ScrollArea
                  flex={1}
                  mih={0}
                  style={{
                    border: "1px solid var(--mantine-color-default-border)",
                    borderRadius: "var(--mantine-radius-default)",
                  }}
                >
                  <Table highlightOnHover>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th w={115}>SKU</Table.Th>
                        <Table.Th>Description</Table.Th>
                        <Table.Th w={95}>Qty (EA)</Table.Th>
                        <Table.Th w={105}>Unit Price</Table.Th>
                        <Table.Th w={95}>Tax</Table.Th>
                        <Table.Th w={105} ta="right">
                          Amount
                        </Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {invLines.map((line, idx) => (
                        <Table.Tr key={idx}>
                          <Table.Td>
                            <Text size="xs" ff="monospace" fw={600}>
                              {line.sku}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" truncate maw={220}>
                              {line.product_name}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={0}
                              hideControls
                              value={line.qty}
                              onChange={(val) => updateInvLine(idx, { qty: Number(val) || 0 })}
                            />
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={0}
                              decimalScale={4}
                              hideControls
                              value={line.unit_price}
                              onChange={(val) =>
                                updateInvLine(idx, { unit_price: Number(val) || 0 })
                              }
                            />
                          </Table.Td>
                          <Table.Td>
                            <Select
                              size="xs"
                              data={["SR9", "SR9i", "ZR"]}
                              value={line.tax_type || "SR9"}
                              onChange={(v) =>
                                updateInvLine(idx, {
                                  tax_type: v === "SR9i" || v === "ZR" ? v : "SR9",
                                })
                              }
                            />
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" fw={600}>
                              ${(Number(line.qty || 0) * Number(line.unit_price || 0)).toFixed(2)}
                              {(line.tax_type || "SR9") === "ZR" ? " *" : ""}
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              </Box>
            </Flex>

            <Divider my="sm" />

            <Group justify="flex-end">
              <Button variant="default" onClick={() => setInvModalOrder(null)}>
                Cancel
              </Button>
              <Button
                loading={saveInvoiceMutation.isPending}
                disabled={!invNumber.trim() || !effectiveBillingAddress.trim()}
                onClick={() =>
                  saveInvoiceMutation.mutate({
                    docNumber: invModalOrder.doc_number,
                    invNumber: invNumber.trim(),
                    billingAddress: effectiveBillingAddress,
                    items: invLines.filter(
                      (l) => (l.sku.trim() || l.product_name.trim()) && Number(l.qty || 0) > 0
                    ),
                  })
                }
              >
                Generate Invoice
              </Button>
            </Group>
          </>
        )}
      </Modal>

      {/* Upload PO Modal (2-Column Fixed Height + Scrollable Table in Column 2) */}
      <Modal
        opened={uploadModalOpen}
        onClose={resetUploadModal}
        title="Upload Buyer Purchase Order"
        size="92%"
        centered
        styles={{
          content: { overflow: "hidden" },
          body: {
            height: "78vh",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          },
        }}
      >
        <Flex flex={1} mih={0} gap="md" style={{ overflow: "hidden" }}>
          {/* Column 1: Buyer, PDF Upload, PO Header & Delivery Location */}
          <ScrollArea w={405} style={{ flexShrink: 0 }} type="auto">
            <Stack gap="sm" pr="md">
              <Select
                label="Buyer"
                placeholder="Select buyer first..."
                searchable
                nothingFoundMessage="No buyer found"
                required
                data={buyerOptions}
                value={selectedBuyerId}
                onChange={(val) => {
                  setSelectedBuyerId(val);
                  if (val && uploadFile) {
                    void handleParsePo(uploadFile, val);
                  }
                }}
              />

              <Group align="flex-end" gap="xs" wrap="nowrap" miw={0}>
                <FileInput
                  flex={1}
                  miw={0}
                  maw={265}
                  label="Purchase Order (PDF / Image)"
                  placeholder="Select PDF or image..."
                  accept="application/pdf,image/*"
                  leftSection={<IconUpload size={16} stroke={1.6} />}
                  styles={{
                    input: {
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    },
                  }}
                  value={uploadFile}
                  onChange={(file) => {
                    setUploadFile(file);
                    if (file && selectedBuyerId) {
                      void handleParsePo(file, selectedBuyerId);
                    }
                  }}
                />
                <Button
                  style={{ flexShrink: 0 }}
                  loading={isParsingPo}
                  disabled={!selectedBuyerId || !uploadFile}
                  onClick={() => void handleParsePo()}
                >
                  Read PO
                </Button>
              </Group>

              {activeDraft && (
                <>
                  {activeDraft.buyer_mismatch && (
                    <Box
                      p="xs"
                      style={{
                        border: "1px solid var(--mantine-color-red-5)",
                        backgroundColor: "rgba(250, 82, 82, 0.08)",
                        borderRadius: "var(--mantine-radius-default)",
                      }}
                    >
                      <Group gap={6} wrap="nowrap" align="flex-start">
                        <IconAlertTriangle
                          size={15}
                          color="var(--mantine-color-red-6)"
                          style={{ flexShrink: 0, marginTop: 2 }}
                        />
                        <Stack gap={6} flex={1}>
                          <Text size="xs" c="red" fw={700}>
                            Wrong Buyer Detected
                          </Text>
                          <Text size="xs" c="red">
                            PO shows &ldquo;{activeDraft.detected_buyer_name || activeDraft.po_buyer_name}&rdquo;, but selected buyer is &ldquo;{selectedBuyer?.buyer_name}&rdquo;.
                          </Text>
                          {activeDraft.detected_buyer_id && uploadFile && (
                            <Button
                              size="compact-xs"
                              color="red"
                              variant="light"
                              onClick={() => {
                                const nextBuyerId = activeDraft.detected_buyer_id!;
                                setSelectedBuyerId(nextBuyerId);
                                void handleParsePo(uploadFile, nextBuyerId);
                              }}
                            >
                              Switch to {activeDraft.detected_buyer_name} &amp; Re-read
                            </Button>
                          )}
                        </Stack>
                      </Group>
                    </Box>
                  )}

                  {hasListingSheet === false && (
                    <Box
                      p="xs"
                      style={{
                        border: "1px solid var(--mantine-color-yellow-6)",
                        backgroundColor: "rgba(250, 176, 5, 0.08)",
                        borderRadius: "var(--mantine-radius-default)",
                      }}
                    >
                      <Stack gap={6}>
                        <Text size="xs" fw={700}>
                          No Listing Sheet Found
                        </Text>
                        <Text size="xs" c="dimmed">
                          {selectedBuyer?.buyer_name} has no listing sheet yet. Create one now or assign SKUs manually.
                        </Text>
                        <Button
                          size="compact-xs"
                          variant="default"
                          loading={isCreatingSheet}
                          onClick={() => void handleCreateListingSheet()}
                        >
                          Create Listing Sheet
                        </Button>
                      </Stack>
                    </Box>
                  )}

                  <Divider />

                  {/* Multi-PO Left / Right Switcher */}
                  <Group justify="space-between" align="center">
                    {draftPos.length > 1 ? (
                      <Group gap={4}>
                        <ActionIcon
                          size="sm"
                          variant="default"
                          disabled={activeDraftIdx === 0}
                          aria-label="Previous PO"
                          onClick={() => setActiveDraftIdx((i) => Math.max(0, i - 1))}
                        >
                          <IconChevronLeft size={14} />
                        </ActionIcon>
                        <Text size="xs" fw={700} px={6}>
                          PO {activeDraftIdx + 1} of {draftPos.length}
                        </Text>
                        <ActionIcon
                          size="sm"
                          variant="default"
                          disabled={activeDraftIdx >= draftPos.length - 1}
                          aria-label="Next PO"
                          onClick={() =>
                            setActiveDraftIdx((i) => Math.min(draftPos.length - 1, i + 1))
                          }
                        >
                          <IconChevronRight size={14} />
                        </ActionIcon>
                      </Group>
                    ) : (
                      <Text size="xs" fw={600}>
                        Draft PO Details
                      </Text>
                    )}
                    <Text size="xs" c="dimmed">
                      Pages: {activeDraft.page_numbers.join(", ") || "-"}
                    </Text>
                  </Group>

                  <Group grow>
                    <TextInput
                      label="PO Number"
                      required
                      value={activeDraft.purchase_order_number}
                      error={
                        activeDraft.already_exists
                          ? "PO number already exists in B2B Orders"
                          : draftPos.filter(
                                (p) =>
                                  p.purchase_order_number.trim().toUpperCase() ===
                                  activeDraft.purchase_order_number.trim().toUpperCase()
                              ).length > 1
                            ? "Duplicate PO number in this upload"
                            : undefined
                      }
                      onChange={(e) =>
                        updateDraftPo({
                          purchase_order_number: e.currentTarget.value,
                          already_exists: false,
                        })
                      }
                    />
                    <TextInput
                      label="Delivery Date"
                      type="date"
                      value={activeDraft.delivery_date}
                      onChange={(e) => updateDraftPo({ delivery_date: e.currentTarget.value })}
                    />
                  </Group>

                  <Divider label="Delivery Location" labelPosition="left" />

                  <Text size="xs" c={activeDraft.matched_address_id ? "green" : "orange"} fw={600}>
                    {activeDraft.matched_address_id
                      ? `Matched Chain Address${activeDraft.matched_chain_name ? ` (${activeDraft.matched_chain_name})` : ""}`
                      : "New / Unmatched Delivery Address"}
                  </Text>

                  {addressOptions.length > 0 && (
                    <Select
                      label="Select Saved Chain Address"
                      placeholder="Auto-matched or choose outlet/DC..."
                      searchable
                      clearable
                      data={addressOptions}
                      value={activeDraft.matched_address_id}
                      onChange={(addrId) => {
                        const found = savedAddresses.find((a) => a.id === addrId);
                        if (found) {
                          const chName =
                            savedChains.find((c) => c.id === found.chain_id)?.chain_name || null;
                          updateDraftPo({
                            matched_address_id: found.id,
                            matched_chain_name: chName,
                            location_name: found.location_name,
                            delivery_address: found.address,
                            postal_code: found.postal_code,
                          });
                        } else {
                          updateDraftPo({
                            matched_address_id: null,
                            matched_chain_name: null,
                          });
                        }
                      }}
                    />
                  )}

                  <Group gap="xs" wrap="nowrap" align="flex-end">
                    <TextInput
                      flex={1}
                      label="Delivery To / Location Name"
                      placeholder="Outlet or DC name"
                      value={activeDraft.location_name}
                      onChange={(e) => updateDraftPo({ location_name: e.currentTarget.value })}
                    />
                    <TextInput
                      w={110}
                      label="Postal Code"
                      placeholder="6 digits"
                      value={activeDraft.postal_code}
                      onChange={(e) => updateDraftPo({ postal_code: e.currentTarget.value })}
                    />
                  </Group>

                  <Textarea
                    label="Delivery Address"
                    placeholder="Street & unit number"
                    rows={2}
                    value={activeDraft.delivery_address}
                    onChange={(e) =>
                      updateDraftPo({ delivery_address: e.currentTarget.value })
                    }
                  />

                  {/* Save New Address when unmatched */}
                  {!activeDraft.matched_address_id &&
                    (activeDraft.location_name.trim() || activeDraft.delivery_address.trim()) && (
                      <Box
                        p="xs"
                        style={{
                          border: "1px dashed var(--mantine-color-default-border)",
                          borderRadius: "var(--mantine-radius-default)",
                        }}
                      >
                        <Text size="xs" fw={600} mb={6}>
                          Save New Address to Buyer Registry
                        </Text>
                        <Stack gap="xs">
                          <Group grow>
                            <Select
                              size="xs"
                              placeholder="Select Chain..."
                              searchable
                              data={chainOptions}
                              value={saveAddrChainId}
                              onChange={setSaveAddrChainId}
                            />
                            <Select
                              size="xs"
                              data={["Outlet", "DC"]}
                              value={saveAddrLocType}
                              onChange={(v) => setSaveAddrLocType(v === "DC" ? "DC" : "Outlet")}
                              maw={100}
                            />
                          </Group>
                          <Button
                            size="xs"
                            variant="default"
                            loading={isSavingNewAddr}
                            disabled={!saveAddrChainId}
                            onClick={() => void handleSaveNewAddress()}
                          >
                            Save New Address
                          </Button>
                        </Stack>
                      </Box>
                    )}
                </>
              )}
            </Stack>
          </ScrollArea>

          <Divider orientation="vertical" />

          {/* Column 2: Fixed-height Scrollable PO Line Items Table */}
          <Box
            flex={1}
            miw={0}
            mih={0}
            style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
          >
            <Group justify="space-between" align="center" mb="xs">
              <Text size="sm" fw={600}>
                PO Line Items{activeDraft ? ` (${activeDraft.items.length})` : ""}
              </Text>
            </Group>

            {isParsingPo ? (
              <Center flex={1}>
                <Stack align="center" gap="xs">
                  <Loader size="sm" />
                  <Text size="xs" c="dimmed">
                    Reading PO PDF with OCR, matching Buyer SKUs &amp; delivery address...
                  </Text>
                </Stack>
              </Center>
            ) : !activeDraft ? (
              <Center
                flex={1}
                style={{
                  border: "1px dashed var(--mantine-color-default-border)",
                  borderRadius: "var(--mantine-radius-default)",
                }}
              >
                <Text size="xs" c="dimmed">
                  Select a Buyer and upload a PO PDF on the left to preview extracted items.
                </Text>
              </Center>
            ) : (
              <ScrollArea
                flex={1}
                mih={0}
                style={{
                  border: "1px solid var(--mantine-color-default-border)",
                  borderRadius: "var(--mantine-radius-default)",
                }}
              >
                <Table highlightOnHover>
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th w={115}>Buyer SKU</Table.Th>
                      <Table.Th>Our SKU / Product</Table.Th>
                      <Table.Th w={105}>PO Qty / Pack</Table.Th>
                      <Table.Th w={90}>Qty (EA)</Table.Th>
                      <Table.Th w={105}>Price (EA)</Table.Th>
                      <Table.Th w={90} ta="center">
                        Exclude DO
                      </Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {activeDraft.items.map((line, idx) => {
                      const isMissingSku = !line.exclude_from_do && (!line.sku || !line.sku.trim());
                      const isRegisteredInListing =
                        line.matched_via === "buyer_sku" || line.matched_via === "ean13_listing";
                      const isEditingThisSku =
                        editingSkuCell?.poIdx === activeDraftIdx &&
                        editingSkuCell?.lineIdx === idx;
                      return (
                        <Table.Tr
                          key={idx}
                          style={{
                            opacity: line.exclude_from_do ? 0.55 : 1,
                            backgroundColor: isMissingSku
                              ? "rgba(250, 82, 82, 0.08)"
                              : undefined,
                          }}
                        >
                          <Table.Td>
                            <Text size="xs" ff="monospace" fw={600}>
                              {line.buyer_sku || "-"}
                            </Text>
                            {line.ean13 && (
                              <Text fz={10} c="dimmed" ff="monospace">
                                {line.ean13}
                              </Text>
                            )}
                          </Table.Td>
                          <Table.Td>
                            {line.sku && !isEditingThisSku ? (
                              <Box>
                                <Group justify="space-between" gap="xs" wrap="nowrap">
                                  <Text size="xs" ff="monospace" fw={600}>
                                    {line.sku}
                                  </Text>
                                  {!isRegisteredInListing && (
                                    <Group gap={4} wrap="nowrap">
                                      <Button
                                        size="compact-xs"
                                        variant="light"
                                        color="teal"
                                        loading={registeringLineKey === `${activeDraftIdx}:${idx}`}
                                        onClick={async () => {
                                          if (!selectedBuyerId || !line.sku) return;
                                          const key = `${activeDraftIdx}:${idx}`;
                                          setRegisteringLineKey(key);
                                          try {
                                            const res = await quickRegisterBuyerListingItem({
                                              buyer_id: selectedBuyerId,
                                              buyer_name: selectedBuyer?.buyer_name,
                                              product_sku: line.sku,
                                              product_name: line.product_name || line.description,
                                              buyer_sku: line.buyer_sku || "",
                                              buyer_price: Number(line.unit_price) || 0,
                                              uom: line.raw_uom || "CTN",
                                              action_by: actorName,
                                            });
                                            updateDraftLine(idx, {
                                              matched: true,
                                              matched_via: "buyer_sku",
                                            });
                                            setHasListingSheet(true);
                                            queryClient.invalidateQueries({ queryKey: ["buyer-price-sheets"] });
                                            queryClient.invalidateQueries({ queryKey: ["buyer-listing-items"] });
                                            notifications.show({
                                              color: "green",
                                              title: res.created_sheet
                                                ? "Listing Sheet Created & Item Registered"
                                                : "Registered to Listing",
                                              message: `${line.sku} saved to ${res.sheet_name}.`,
                                            });
                                          } catch (err) {
                                            notifications.show({
                                              color: "red",
                                              title: "Register Failed",
                                              message:
                                                err instanceof Error ? err.message : "Failed to register item",
                                            });
                                          } finally {
                                            setRegisteringLineKey(null);
                                          }
                                        }}
                                      >
                                        + Listing
                                      </Button>
                                      <Button
                                        size="compact-xs"
                                        variant="subtle"
                                        onClick={() =>
                                          setEditingSkuCell({ poIdx: activeDraftIdx, lineIdx: idx })
                                        }
                                      >
                                        Change
                                      </Button>
                                    </Group>
                                  )}
                                </Group>
                                <Text size="xs" c="dimmed" truncate maw={240}>
                                  {line.product_name || line.description}
                                </Text>
                              </Box>
                            ) : (
                              <Stack gap={4}>
                                {!line.sku && (
                                  <Group gap={4} wrap="nowrap">
                                    <IconAlertTriangle size={13} color="var(--mantine-color-red-6)" />
                                    <Text fz={11} c="red" fw={600}>
                                      Not in listing — assign SKU
                                    </Text>
                                  </Group>
                                )}
                                <Group gap={4} wrap="nowrap">
                                  <Select
                                    flex={1}
                                    size="xs"
                                    placeholder="Select Our SKU..."
                                    searchable
                                    data={catalogOptions}
                                    value={line.sku}
                                    onChange={(val) => {
                                      const found = catalogProducts.find((p) => p.sku === val);
                                      updateDraftLine(idx, {
                                        sku: val,
                                        matched: Boolean(val),
                                        product_name: found?.product_name || line.description,
                                      });
                                      setEditingSkuCell(null);
                                    }}
                                  />
                                  {isEditingThisSku && (
                                    <Button
                                      size="compact-xs"
                                      variant="default"
                                      onClick={() => setEditingSkuCell(null)}
                                    >
                                      Cancel
                                    </Button>
                                  )}
                                </Group>
                              </Stack>
                            )}
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">
                              {line.raw_qty} {line.raw_uom}
                              {line.packing > 1 ? ` × ${line.packing}` : ""}
                            </Text>
                            <Text fz={10} c="dimmed">
                              Total: ${Number(line.total_amount || 0).toFixed(2)}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={0}
                              hideControls
                              value={line.qty}
                              onChange={(val) => {
                                const nextQty = Number(val) || 0;
                                const nextUnit =
                                  nextQty > 0 && line.total_amount > 0
                                    ? Number((line.total_amount / nextQty).toFixed(4))
                                    : line.unit_price;
                                updateDraftLine(idx, { qty: nextQty, unit_price: nextUnit });
                              }}
                            />
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={0}
                              decimalScale={4}
                              hideControls
                              value={line.unit_price}
                              onChange={(val) =>
                                updateDraftLine(idx, { unit_price: Number(val) || 0 })
                              }
                            />
                          </Table.Td>
                          <Table.Td ta="center">
                            <Center>
                              <Checkbox
                                checked={Boolean(line.exclude_from_do)}
                                onChange={(e) =>
                                  updateDraftLine(idx, {
                                    exclude_from_do: e.currentTarget.checked,
                                  })
                                }
                              />
                            </Center>
                          </Table.Td>
                        </Table.Tr>
                      );
                    })}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            )}
          </Box>
        </Flex>

        <Divider my="sm" />

        {(() => {
          const activeUnmatched = activeDraft
            ? activeDraft.items.filter((it) => !it.exclude_from_do && (!it.sku || !it.sku.trim()))
                .length
            : 0;
          const poCounts = new Map<string, number>();
          for (const p of draftPos) {
            const k = p.purchase_order_number.trim().toUpperCase();
            if (k) poCounts.set(k, (poCounts.get(k) || 0) + 1);
          }
          const activePoKey = activeDraft?.purchase_order_number.trim().toUpperCase() || "";
          const activeDuplicatePo = Boolean(
            activeDraft && (activeDraft.already_exists || (poCounts.get(activePoKey) || 0) > 1)
          );
          const anyDuplicatePo = draftPos.some(
            (p) =>
              p.already_exists ||
              (poCounts.get(p.purchase_order_number.trim().toUpperCase()) || 0) > 1
          );

          return (
            <Group justify="space-between" align="center">
              <Box>
                {anyDuplicatePo ? (
                  <Text size="xs" c="red" fw={600}>
                    Duplicate or existing PO number detected — update or register non-duplicate POs only.
                  </Text>
                ) : unmatchedDraftCount > 0 ? (
                  <Text size="xs" c="red" fw={600}>
                    {unmatchedDraftCount} item{unmatchedDraftCount === 1 ? "" : "s"} missing Our SKU — assign SKU or tick Exclude DO before registering.
                  </Text>
                ) : null}
              </Box>
              <Group>
                <Button variant="default" onClick={resetUploadModal}>
                  Cancel
                </Button>
                {draftPos.length > 1 && activeDraft && (
                  <Button
                    variant="default"
                    loading={registerSinglePoMutation.isPending}
                    disabled={
                      !activeDraft.purchase_order_number.trim() ||
                      activeUnmatched > 0 ||
                      activeDuplicatePo
                    }
                    onClick={() => registerSinglePoMutation.mutate(activeDraft)}
                  >
                    Register This PO
                  </Button>
                )}
                <Button
                  loading={registerDraftPosMutation.isPending}
                  disabled={
                    draftPos.length === 0 ||
                    unmatchedDraftCount > 0 ||
                    anyDuplicatePo ||
                    draftPos.some((p) => !p.purchase_order_number.trim())
                  }
                  onClick={() => registerDraftPosMutation.mutate()}
                >
                  {draftPos.length > 1 ? `Register All (${draftPos.length} POs)` : "Register PO"}
                </Button>
              </Group>
            </Group>
          );
        })()}
      </Modal>

      {/* Delete Purchase Order Confirmation Modal */}
      <Modal
        opened={Boolean(deleteConfirmOrder)}
        onClose={() => {
          setDeleteConfirmOrder(null);
          setDeleteReason("");
        }}
        title="Delete Purchase Order"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            Are you sure you want to delete Purchase Order{" "}
            <strong>{deleteConfirmOrder?.po_number}</strong> ({deleteConfirmOrder?.doc_number})?
            This will move it to the Manager-only Deleted tab and preserve the running number.
          </Text>
          <Textarea
            label="Reason for Delete"
            placeholder="Enter reason (required)..."
            required
            minRows={2}
            value={deleteReason}
            onChange={(e) => setDeleteReason(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => {
                setDeleteConfirmOrder(null);
                setDeleteReason("");
              }}
            >
              Cancel
            </Button>
            <Button
              color="red"
              loading={deleteOrderMutation.isPending}
              disabled={!deleteReason.trim()}
              onClick={() => {
                if (deleteConfirmOrder && deleteReason.trim()) {
                  deleteOrderMutation.mutate({
                    docNumber: deleteConfirmOrder.doc_number,
                    reason: deleteReason.trim(),
                  });
                }
              }}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Send Invoice to Million Modal (Single / Bulk INV*) */}
      <Modal
        opened={millionInvModalRows.length > 0}
        onClose={() => {
          if (!recordMillionInvMutation.isPending) setMillionInvModalRows([]);
        }}
        title="Assign Million Invoice"
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Record the Million Invoice Number for internal Finance tracking. The
            Buyer-facing Invoice Number remains unchanged.
          </Text>
          <ScrollArea mah={360}>
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Doc / PO</Table.Th>
                  <Table.Th>Buyer</Table.Th>
                  <Table.Th w={190}>Million Invoice No.</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {millionInvModalRows.map((row, idx) => (
                  <Table.Tr key={row.doc_number}>
                    <Table.Td>
                      <Text size="xs" fw={600}>
                        {row.po_number || row.doc_number}
                      </Text>
                      <Text size="11px" c="dimmed">
                        {row.doc_number}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" truncate maw={220}>
                        {row.buyer_name || "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <TextInput
                        size="xs"
                        placeholder="e.g. INV2612-0012"
                        value={row.million_inv_number}
                        onChange={(e) => {
                          const val = e.currentTarget.value;
                          setMillionInvModalRows((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, million_inv_number: val } : r
                            )
                          );
                        }}
                      />
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
          <Group justify="flex-end" mt="xs">
            <Button
              variant="default"
              size="xs"
              disabled={recordMillionInvMutation.isPending}
              onClick={() => setMillionInvModalRows([])}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              color="dark"
              loading={recordMillionInvMutation.isPending}
              disabled={millionInvModalRows.some(
                (r) => !r.million_inv_number.trim()
              )}
              onClick={() =>
                recordMillionInvMutation.mutate(
                  millionInvModalRows.map((r) => ({
                    doc_number: r.doc_number,
                    million_inv_number: r.million_inv_number.trim(),
                  }))
                )
              }
            >
              Save Million Invoice
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Sync DO Comparison Modal (2-Column Fixed Height matching PO Form) */}
      <Modal
        opened={syncDoModalOpen && Boolean(millionDoMatches[syncDoIdx])}
        onClose={() => setSyncDoModalOpen(false)}
        title="Sync DO — Compare PO &amp; Million DO"
        size="92%"
        centered
        styles={{
          content: { overflow: "hidden" },
          body: {
            height: "78vh",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          },
        }}
      >
        {millionDoMatches[syncDoIdx] && (
          <>
            <Flex flex={1} mih={0} gap="md" style={{ overflow: "hidden" }}>
              {/* Column 1 (Left): DO Header, Switcher & Delivery Info */}
              <ScrollArea w={405} style={{ flexShrink: 0 }} type="auto">
                <Stack gap="sm" pr="md">
                  {millionDoMatches.length > 1 && (
                    <Group justify="space-between" align="center">
                      <Group gap={4}>
                        <ActionIcon
                          size="sm"
                          variant="default"
                          disabled={syncDoIdx === 0}
                          aria-label="Previous DO"
                          onClick={() => {
                            const nextIdx = Math.max(0, syncDoIdx - 1);
                            setSyncDoIdx(nextIdx);
                            buildSyncComparisonForMatch(millionDoMatches[nextIdx]);
                          }}
                        >
                          <IconChevronLeft size={14} />
                        </ActionIcon>
                        <Text size="xs" fw={700} px={6}>
                          {syncDoIdx + 1} of {millionDoMatches.length}
                        </Text>
                        <ActionIcon
                          size="sm"
                          variant="default"
                          disabled={syncDoIdx >= millionDoMatches.length - 1}
                          aria-label="Next DO"
                          onClick={() => {
                            const nextIdx = Math.min(millionDoMatches.length - 1, syncDoIdx + 1);
                            setSyncDoIdx(nextIdx);
                            buildSyncComparisonForMatch(millionDoMatches[nextIdx]);
                          }}
                        >
                          <IconChevronRight size={14} />
                        </ActionIcon>
                      </Group>
                      <Text size="xs" c="dimmed">
                        Million XML Sync
                      </Text>
                    </Group>
                  )}

                  <TextInput
                    label="Delivery Order Number"
                    required
                    value={syncDoNumber}
                    onChange={(e) => setSyncDoNumber(e.currentTarget.value)}
                  />

                  <Group grow>
                    <TextInput
                      label="PO Number"
                      value={millionDoMatches[syncDoIdx].order.po_number}
                      readOnly
                    />
                    <TextInput
                      label="Million DO Date"
                      value={millionDoMatches[syncDoIdx].do_date || "-"}
                      readOnly
                    />
                  </Group>

                  <Divider label="Delivery Location" labelPosition="left" />

                  <TextInput
                    label="Buyer / Chain"
                    value={
                      millionDoMatches[syncDoIdx].order.buyer_details?.chain_name ||
                      millionDoMatches[syncDoIdx].order.buyer_details?.buyer_name ||
                      "-"
                    }
                    readOnly
                  />

                  <Group gap="xs" wrap="nowrap" align="flex-end">
                    <TextInput
                      flex={1}
                      label="Location / Outlet Name"
                      value={millionDoMatches[syncDoIdx].order.buyer_details?.location_name || "-"}
                      readOnly
                    />
                    <TextInput
                      w={110}
                      label="Postal Code"
                      value={millionDoMatches[syncDoIdx].order.buyer_details?.postal_code || "-"}
                      readOnly
                    />
                  </Group>

                  <Textarea
                    label="Delivery Address"
                    rows={2}
                    value={
                      millionDoMatches[syncDoIdx].order.buyer_details?.delivery_address || "-"
                    }
                    readOnly
                  />
                </Stack>
              </ScrollArea>

              <Divider orientation="vertical" />

              {/* Column 2 (Right): Scrollable Comparison Table */}
              <Box
                flex={1}
                miw={0}
                mih={0}
                style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
              >
                <Group justify="space-between" align="center" mb="xs">
                  <Text size="sm" fw={600}>
                    PO vs Million DO Comparison ({syncDoLines.length})
                  </Text>
                </Group>

                <ScrollArea
                  flex={1}
                  mih={0}
                  style={{
                    border: "1px solid var(--mantine-color-default-border)",
                    borderRadius: "var(--mantine-radius-default)",
                  }}
                >
                  <Table highlightOnHover>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th w={115}>SKU</Table.Th>
                        <Table.Th>Description</Table.Th>
                        <Table.Th w={75} ta="right">
                          PO Qty
                        </Table.Th>
                        <Table.Th w={95}>DO Qty</Table.Th>
                        <Table.Th w={105}>Unit Price</Table.Th>
                        <Table.Th w={120}>Status</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {syncDoLines.map((line, idx) => (
                        <Table.Tr
                          key={`${line.sku}-${idx}`}
                          style={{
                            backgroundColor:
                              line.status_note === "Extra Item"
                                ? "rgba(26, 115, 232, 0.06)"
                                : line.status_note === "Qty Changed" ||
                                    line.status_note === "Missing in DO"
                                  ? "rgba(250, 176, 5, 0.08)"
                                  : undefined,
                          }}
                        >
                          <Table.Td>
                            <Text size="xs" ff="monospace" fw={600}>
                              {line.sku}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" truncate maw={220}>
                              {line.product_name}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" c="dimmed">
                              {line.po_qty !== null ? `${line.po_qty} EA` : "-"}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={0}
                              hideControls
                              value={line.do_qty}
                              onChange={(val) =>
                                setSyncDoLines((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, do_qty: Number(val) || 0 } : row
                                  )
                                )
                              }
                            />
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={0}
                              decimalScale={4}
                              hideControls
                              value={line.unit_price}
                              onChange={(val) =>
                                setSyncDoLines((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, unit_price: Number(val) || 0 } : row
                                  )
                                )
                              }
                            />
                          </Table.Td>
                          <Table.Td>
                            <Text
                              size="xs"
                              fw={600}
                              c={
                                line.status_note === "Match"
                                  ? "green"
                                  : line.status_note === "Extra Item"
                                    ? "blue"
                                    : line.status_note === "Excluded"
                                      ? "dimmed"
                                      : "orange"
                              }
                            >
                              {line.status_note}
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              </Box>
            </Flex>

            <Divider my="sm" />

            <Group justify="flex-end">
              <Button variant="default" onClick={() => setSyncDoModalOpen(false)}>
                Cancel
              </Button>
              <Button
                loading={saveDoMutation.isPending}
                disabled={!syncDoNumber.trim()}
                onClick={() => void handleConfirmSyncDo()}
              >
                Confirm &amp; Generate DO
              </Button>
            </Group>
          </>
        )}
      </Modal>

      {/* Sync Million Live Modal */}
      <Modal
        opened={syncMillionOpen}
        onClose={() => setSyncMillionOpen(false)}
        title="Sync Million — Live DO & Invoice Sync"
        size="xl"
        centered
      >
        <Stack gap="sm">
          <Paper withBorder p="xs" radius="sm">
            <Group justify="space-between" align="center" wrap="nowrap">
              <Stack gap={2}>
                <Text size="xs" fw={600}>
                  Auto-Sync on Million Assistant Upload
                </Text>
                <Text size="11px" c="dimmed">
                  When ON, pending orders auto-update whenever Million Assistant uploads Delivery Orders or Invoices — no need to keep this window open.
                </Text>
              </Stack>
              <Switch
                checked={autoSyncEnabled}
                disabled={toggleAutoSyncMutation.isPending}
                onLabel="ON"
                offLabel="OFF"
                onChange={(e) => toggleAutoSyncMutation.mutate(e.currentTarget.checked)}
              />
            </Group>
          </Paper>

          <Group justify="space-between" align="center">
            <Text size="xs" c="dimmed">
              Pending POs without DO have been queued. Waiting for Delivery Order &amp; Invoice updates from Million Assistant.
            </Text>
            {syncMillionInitializing && <Loader size="xs" />}
          </Group>

          <ScrollArea h={380} style={{ border: "1px solid var(--mantine-color-default-border)", borderRadius: "var(--mantine-radius-default)" }}>
            <Table highlightOnHover>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={150}>PO Number</Table.Th>
                  <Table.Th>Delivery Order (DO)</Table.Th>
                  <Table.Th>Invoice (INV)</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {syncMillionRows
                  .filter((row) => !row.completed || row.tally_ok === false)
                  .map((row) => (
                    <Table.Tr key={row.doc_number}>
                      <Table.Td>
                        <Text size="xs" fw={700} ff="monospace">
                          {row.po_number}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        {row.has_do ? (
                          <Group gap={6}>
                            <IconCheck size={15} color="var(--mantine-color-green-6)" />
                            <Text size="xs" c="green" fw={600}>
                              {row.do_number}
                            </Text>
                          </Group>
                        ) : (
                          <Group gap={8}>
                            <Loader size={14} />
                            <Text size="xs" c="blue" fw={500}>
                              Sync Delivery Order from Million...
                            </Text>
                          </Group>
                        )}
                      </Table.Td>
                      <Table.Td>
                        {row.has_inv ? (
                          <Stack gap={2}>
                            <Group gap={6}>
                              {row.tally_ok === false ? (
                                <IconAlertTriangle size={15} color="var(--mantine-color-red-6)" />
                              ) : (
                                <IconCheck size={15} color="var(--mantine-color-green-6)" />
                              )}
                              <Text
                                size="xs"
                                c={row.tally_ok === false ? "red" : "green"}
                                fw={600}
                              >
                                {row.inv_number}
                                {row.tally_ok === false ? " — Tally Alert!" : ""}
                              </Text>
                            </Group>
                            {row.tally_ok === false &&
                              Array.isArray(row.tally_mismatches) &&
                              row.tally_mismatches.length > 0 && (
                                <Text size="11px" c="red">
                                  {row.tally_mismatches.join(" | ")}
                                </Text>
                              )}
                          </Stack>
                        ) : (
                          <Group gap={8}>
                            <Loader size={14} color={row.has_do ? "green" : "gray"} />
                            <Text size="xs" c={row.has_do ? "teal" : "dimmed"} fw={500}>
                              Sync Invoice from Million...
                            </Text>
                          </Group>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                {syncMillionRows.filter((row) => !row.completed || row.tally_ok === false).length === 0 && (
                  <Table.Tr>
                    <Table.Td colSpan={3}>
                      <Center py="xl">
                        <Group gap={8}>
                          <IconCheck size={18} color="var(--mantine-color-green-6)" />
                          <Text size="sm" c="green" fw={600}>
                            All orders synced! Closing...
                          </Text>
                        </Group>
                      </Center>
                    </Table.Td>
                  </Table.Tr>
                )}
              </Table.Tbody>
            </Table>
          </ScrollArea>

          <Group justify="flex-end">
            <Button variant="default" onClick={() => setSyncMillionOpen(false)}>
              Close
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
      )}
    </Paper>
  );
}

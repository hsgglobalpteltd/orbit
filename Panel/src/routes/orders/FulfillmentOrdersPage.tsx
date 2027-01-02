import { useEffect, useMemo, useRef, useState } from "react";
import { generateFulfillmentPrintDocument } from "@/lib/fulfillmentPrint";
import { CollectFulfillmentPanel } from "./FulfillmentReturnsPage";
import { FulfillmentMapPanel } from "./FulfillmentMapPanel";
import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebouncedValue } from "@mantine/hooks";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import { ExpandableSearchInput } from "../../../../shared/components/ExpandableSearchInput";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import {
  IconAlertTriangle,
  IconChevronDown,
  IconClipboard,
  IconMapPin,
  IconPhoto,
  IconPrinter,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react";
import { Alert, PasswordInput } from "@mantine/core";
import { lookupSingaporePin } from "../../lib/geocode";
import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Center,
  Checkbox,
  Divider,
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
  SegmentedControl,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Tooltip,
  notifications,
} from "@/ui";
import {
  fetchBuyerLocations,
  fetchBuyers,
  fetchConsignmentGoods,
  fetchNonSalesDos,
  fetchOrderLogs,
  fetchOrders,
  fetchOrdersSetting,
  updateNonSalesDo,
  updateOrderFulfillment,
  verifyOwnPassword,
  type OrderNonSalesRecord,
  type OrderRecord,
} from "@/lib/api";
import {
  buildConsignmentOrderPdfBlobUrl,
  formatDateDMY,
  generateB2BPdfBlobUrl,
  generateB2CDoAndOrPdfBlobUrl,
  generateCustomPrintPackPdfBlobUrl,
  generateMergedConsignmentDoAndCoPdfBlobUrl,
  generateMergedDoAndInvPdfBlobUrl,
  generateNonSalesPdfBlobUrl,
  generateOriginalPoPdfBlobUrl,
  syncNonSalesDoSnapshot,
  syncOrderDoSnapshot,
  type B2BDocType,
} from "../../../../shared/lib/pdfGenerator";
import { getStoredUser } from "@/lib/session";

type FulfillmentTab = "Pending" | "Delivered";
type FulfillmentStage =
  | "Ready to Pick"
  | "Picking"
  | "Ready to Delivery"
  | "Loaded"
  | "Out for Delivery"
  | "Delivered";
type FulfillmentOrderType = "Normal" | "Urgent" | "Appointment";
type DeliverMethodType = "Company Delivery" | "Self Pickup" | "Outsource Delivery";

const FULFILLMENT_STAGES: FulfillmentStage[] = [
  "Ready to Pick",
  "Picking",
  "Ready to Delivery",
  "Loaded",
  "Out for Delivery",
  "Delivered",
];

const ORDER_TYPES: FulfillmentOrderType[] = ["Normal", "Urgent", "Appointment"];
const DELIVER_METHODS: DeliverMethodType[] = [
  "Company Delivery",
  "Self Pickup",
  "Outsource Delivery",
];

const DISPATCH_ALPHA = "ABCDEFGHIJKLMNOPQSTUVWXYZ"; // Skips 'R' (reserved for Return Orders)

function indexToAlphaMark(index: number): string {
  const safe = Math.max(0, index);
  const repeat = Math.floor(safe / DISPATCH_ALPHA.length) + 1;
  return DISPATCH_ALPHA[safe % DISPATCH_ALPHA.length].repeat(repeat);
}

function alphaMarkToIndex(mark: string): number {
  const upper = mark.trim().toUpperCase();
  if (!upper) return -1;
  const ch = upper[0];
  const pos = DISPATCH_ALPHA.indexOf(ch);
  if (pos === -1) return -1;
  if (!upper.split("").every((c) => c === ch)) return -1;
  return (upper.length - 1) * DISPATCH_ALPHA.length + pos;
}

function formatDateTimeDMY(ms?: number): string {
  if (!ms) return "-";
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export function ManageFulfillmentPage() {
  const currentUser = getStoredUser();
  const actorName = currentUser?.name || currentUser?.email || "Operator";
  const queryClient = useQueryClient();
  const [pageSizeStr, setPageSizeStr] = useState<string>("15");
  const pageSize = Number(pageSizeStr) || 15;

  const [mfMode, setMfMode] = useState<"dispatch" | "collect" | "map">("dispatch");
  const [activeTab, setActiveTab] = useState<FulfillmentTab>("Pending");
  const [deliveryFilter, setDeliveryFilter] = useState<"all" | "due_today" | "upcoming">("all");
  const [stageFilter, setStageFilter] = useState<
    "all" | "picking" | "ready_to_delivery" | "out_for_delivery"
  >("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch] = useDebouncedValue(search, 250);
  const [page, setPage] = useState(1);

  const [viewer, setViewer] = useState<{
    title: string;
    blobUrl: string | null;
    loading?: boolean;
  } | null>(null);
  const [logsOrder, setLogsOrder] = useState<OrderRecord | null>(null);
  const logsModalQuery = useQuery({
    queryKey: ["order-logs", logsOrder?.doc_number],
    queryFn: () => fetchOrderLogs(logsOrder!.doc_number),
    enabled: Boolean(logsOrder?.doc_number),
    staleTime: 30_000,
  });
  const activeMfLogsList = logsModalQuery.data?.logs ?? logsOrder?.logs ?? [];
  const [podOrder, setPodOrder] = useState<OrderRecord | null>(null);
  const [overwriteOrder, setOverwriteOrder] = useState<OrderRecord | null>(null);
  const [overwriteStage, setOverwriteStage] = useState<FulfillmentStage>("Ready to Pick");
  const [overwriteHandler, setOverwriteHandler] = useState("");
  const [overwriteConfirmChecked, setOverwriteConfirmChecked] = useState(false);
  const [overwritePassword, setOverwritePassword] = useState("");
  const [overwritePasswordError, setOverwritePasswordError] = useState("");
  const [isVerifyingOverwrite, setIsVerifyingOverwrite] = useState(false);
  const [confirmDeliveryOrder, setConfirmDeliveryOrder] = useState<OrderRecord | null>(null);
  const [confirmDeliveryHandler, setConfirmDeliveryHandler] = useState("");
  const [confirmDeliveryItems, setConfirmDeliveryItems] = useState<
    Array<{
      sku: string;
      product_name: string;
      uom: string;
      ordered_qty: number;
      delivered_qty: number;
      remark: string;
    }>
  >([]);
  const [confirmDeliveryPhotos, setConfirmDeliveryPhotos] = useState<string[]>([]);
  const [pasteActive, setPasteActive] = useState(false);
  const [confirmDeliveryPassword, setConfirmDeliveryPassword] = useState("");
  const deliveryPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [appointmentOrder, setAppointmentOrder] = useState<OrderRecord | null>(null);
  const [appointmentDate, setAppointmentDate] = useState("");
  const [appointmentTime, setAppointmentTime] = useState("10:00");
  const [readdressOrder, setReaddressOrder] = useState<OrderRecord | null>(null);
  const [readdressAddressId, setReaddressAddressId] = useState("");
  const [readdressChainName, setReaddressChainName] = useState("");
  const [readdressLocationName, setReaddressLocationName] = useState("");
  const [readdressDeliveryAddress, setReaddressDeliveryAddress] = useState("");
  const [readdressPostalCode, setReaddressPostalCode] = useState("");
  const [readdressLatLng, setReaddressLatLng] = useState("");
  const [syncLatLngToRegistry, setSyncLatLngToRegistry] = useState(true);
  const [readdressFetchingPin, setReaddressFetchingPin] = useState(false);
  const [readdressSavedOptions, setReaddressSavedOptions] = useState<
    Array<{
      value: string;
      label: string;
      chain_name: string;
      location_name: string;
      address: string;
      postal_code: string;
      lat_lng: string;
    }>
  >([]);
  const [readdressLoadingOptions, setReaddressLoadingOptions] = useState(false);

  // Separate Non-Sales Re-Address / Delivery Edit Modal state
  const [nonSalesEditRow, setNonSalesEditRow] = useState<OrderNonSalesRecord | null>(null);
  const [nsMethod, setNsMethod] = useState<"Company Delivery" | "Self-Pickup">("Self-Pickup");
  const [nsRecipientName, setNsRecipientName] = useState("");
  const [nsRecipientPhone, setNsRecipientPhone] = useState("");
  const [nsDeliveryAddress, setNsDeliveryAddress] = useState("");
  const [nsPostalCode, setNsPostalCode] = useState("");
  const [nsDeliveryInstruction, setNsDeliveryInstruction] = useState("");

  useEffect(() => {
    setPage(1);
  }, [activeTab, deliveryFilter, stageFilter, debouncedSearch]);

  const markMatch =
    activeTab === "Pending" ? debouncedSearch.trim().match(/^([a-zA-Z]+)\.$/) : null;
  const markTargetIndex = markMatch ? alphaMarkToIndex(markMatch[1]) : null;

  const ordersQuery = useQuery({
    queryKey: [
      "orders",
      "fulfillment",
      activeTab,
      activeTab === "Pending" ? deliveryFilter : "all",
      activeTab === "Pending" ? stageFilter : "all",
      debouncedSearch,
      page,
      pageSize,
    ],
    queryFn: () =>
      fetchOrders({
        channel: "B2B,B2C" as "B2B",
        fulfillment_tab: activeTab,
        delivery_filter: activeTab === "Pending" ? deliveryFilter : undefined,
        stage_filter: activeTab === "Pending" ? stageFilter : undefined,
        search: debouncedSearch,
        page,
        limit: pageSize,
      }),
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
  });

  const orders = ordersQuery.data?.orders || [];
  const totalPages = ordersQuery.data?.total_pages || 1;
  const totalCount = ordersQuery.data?.total || 0;

  const missingChainBuyerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const o of orders) {
      if (!o.buyer_details?.chain_name?.trim() && o.buyer_details?.buyer_id) {
        ids.add(o.buyer_details.buyer_id);
      }
    }
    return Array.from(ids);
  }, [orders]);

  const buyerLocQueries = useQueries({
    queries: missingChainBuyerIds.map((buyerId) => ({
      queryKey: ["buyer-locations", buyerId],
      queryFn: () => fetchBuyerLocations(buyerId),
      staleTime: 60_000,
    })),
  });

  const resolvedChainByDoc = useMemo(() => {
    const locByBuyer = new Map<string, Awaited<ReturnType<typeof fetchBuyerLocations>>>();
    missingChainBuyerIds.forEach((buyerId, i) => {
      const data = buyerLocQueries[i]?.data;
      if (data) locByBuyer.set(buyerId, data);
    });
    const normPostal = (v: unknown) => String(v || "").replace(/\D/g, "");
    const normText = (v: unknown) =>
      String(v || "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");

    const map: Record<string, string> = {};
    for (const o of orders) {
      if (o.buyer_details?.chain_name?.trim()) continue;
      const buyerId = o.buyer_details?.buyer_id;
      if (!buyerId) continue;
      const locRes = locByBuyer.get(buyerId);
      if (!locRes) continue;
      const targetPostal = normPostal(o.buyer_details?.postal_code);
      const targetLoc = normText(o.buyer_details?.location_name);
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
        const ch = (locRes.chains || []).find((c) => c.id === matchedAddr.chain_id);
        if (ch?.chain_name) {
          map[o.doc_number] = ch.chain_name;
        }
      }
    }
    return map;
  }, [orders, missingChainBuyerIds, buyerLocQueries]);

  useEffect(() => {
    if (page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  const updateFulfillmentMutation = useMutation({
    mutationFn: (payload: {
      docNumber: string;
      fulfillment_status?: FulfillmentStage;
      fulfillment_type?: FulfillmentOrderType;
      deliver_method?: DeliverMethodType;
      appointment_at?: number | null;
      last_handled_by?: string;
      buyer_details?: {
        address_id?: string;
        chain_name?: string;
        location_name?: string;
        delivery_address?: string;
        postal_code?: string;
      };
      lat_lng?: string;
      sync_to_buyer_registry?: boolean;
      proof_photos_base64?: string[];
      current_password?: string;
      item_deliveries?: Array<{
        sku: string;
        ordered_qty: number;
        delivered_qty: number;
        remark?: string;
      }>;
    }) =>
      updateOrderFulfillment(payload.docNumber, {
        fulfillment_status: payload.fulfillment_status,
        fulfillment_type: payload.fulfillment_type,
        deliver_method: payload.deliver_method,
        appointment_at: payload.appointment_at,
        last_handled_by: payload.last_handled_by,
        buyer_details: payload.buyer_details,
        lat_lng: payload.lat_lng,
        sync_to_buyer_registry: payload.sync_to_buyer_registry,
        action_by: actorName,
        proof_photos_base64: payload.proof_photos_base64,
        current_password: payload.current_password,
        item_deliveries: payload.item_deliveries,
      }),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: ["orders", "fulfillment"] });
      const prevList = queryClient.getQueriesData<{
        orders: OrderRecord[];
        total: number;
        page: number;
        limit: number;
        total_pages: number;
      }>({ queryKey: ["orders", "fulfillment"] });
      const prevConfirmOrder = confirmDeliveryOrder;

      for (const [qKey, old] of prevList) {
        if (!old || !Array.isArray(old.orders)) continue;
        const qTab = Array.isArray(qKey) ? qKey[2] : undefined;
        const movesOutOfPending =
          qTab === "Pending" && vars.fulfillment_status === "Delivered";
        const movesOutOfDelivered =
          qTab === "Delivered" &&
          Boolean(vars.fulfillment_status) &&
          vars.fulfillment_status !== "Delivered";

        if (movesOutOfPending || movesOutOfDelivered) {
          const hadTarget = old.orders.some((o) => o.doc_number === vars.docNumber);
          queryClient.setQueryData(qKey, {
            ...old,
            orders: old.orders.filter((o) => o.doc_number !== vars.docNumber),
            total: hadTarget ? Math.max(0, Number(old.total || 0) - 1) : old.total,
          });
          continue;
        }

        queryClient.setQueryData(qKey, {
          ...old,
          orders: old.orders.map((o) => {
            if (o.doc_number !== vars.docNumber) return o;
            const optimisticDiscrepancies = (vars.item_deliveries || [])
              .filter((d) => d.delivered_qty < d.ordered_qty)
              .map((d) => ({
                sku: d.sku,
                qty_ordered: d.ordered_qty,
                qty_delivered: d.delivered_qty,
                remark: d.remark || "",
              }));
            return {
              ...o,
              ...(vars.fulfillment_status ? { fulfillment_status: vars.fulfillment_status } : {}),
              ...(vars.fulfillment_type ? { fulfillment_type: vars.fulfillment_type } : {}),
              ...(vars.last_handled_by !== undefined ? { last_handled_by: vars.last_handled_by } : {}),
              ...(vars.lat_lng !== undefined ? { lat_lng: vars.lat_lng } : {}),
              ...(vars.buyer_details
                ? { buyer_details: { ...(o.buyer_details || {}), ...vars.buyer_details } }
                : {}),
              ...(vars.fulfillment_status === "Delivered"
                ? {
                    pod_details: {
                      ...(o.pod_details || {}),
                      delivered_at: o.pod_details?.delivered_at || Date.now(),
                      ...(vars.proof_photos_base64 && vars.proof_photos_base64.length > 0
                        ? {
                            signed_paper_img: vars.proof_photos_base64[0],
                            ...(vars.proof_photos_base64.length > 1
                              ? {
                                  supporting_images: [
                                    ...(o.pod_details?.supporting_images || []),
                                    ...vars.proof_photos_base64.slice(1),
                                  ],
                                }
                              : {}),
                          }
                        : {}),
                      ...(optimisticDiscrepancies.length > 0
                        ? { discrepancies: optimisticDiscrepancies }
                        : {}),
                    },
                  }
                : {}),
              ref_document: {
                ...(o.ref_document || {}),
                ...(vars.deliver_method ? { deliver_method: vars.deliver_method } : {}),
                ...(vars.appointment_at !== undefined
                  ? { appointment_at: vars.appointment_at ?? undefined }
                  : {}),
              },
            };
          }),
        });
      }

      setOverwriteOrder(null);
      setConfirmDeliveryOrder(null);
      setAppointmentOrder(null);
      setReaddressOrder(null);
      return { prevList, prevConfirmOrder };
    },
    onSuccess: (res, vars) => {
      if (vars.buyer_details || vars.fulfillment_type || vars.appointment_at !== undefined) {
        if (vars.docNumber.startsWith("NSO") || vars.docNumber.startsWith("SOV-DO-")) {
          if (res.order) {
            void syncNonSalesDoSnapshot(res.order as unknown as OrderNonSalesRecord);
          }
        } else if (res.order?.ref_document?.do_number) {
          void syncOrderDoSnapshot(res.order);
        }
      }
      queryClient.invalidateQueries({ queryKey: ["orders", "fulfillment"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "B2B"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      if (vars.sync_to_buyer_registry) {
        queryClient.invalidateQueries({ queryKey: ["buyer-locations"] });
      }
      notifications.show({
        color: "green",
        title: "Fulfillment Updated",
        message: "Order fulfillment details updated.",
      });
    },
    onError: (err: Error, _vars, ctx) => {
      if (ctx?.prevList) {
        for (const [key, data] of ctx.prevList) {
          queryClient.setQueryData(key, data);
        }
      }
      if (ctx?.prevConfirmOrder) {
        setConfirmDeliveryOrder(ctx.prevConfirmOrder);
      }
      notifications.show({
        color: "red",
        title: "Update Failed",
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

  const snapshotOrderForPdf = (order: OrderRecord): OrderRecord => {
    const preResolvedChain = resolvedChainByDoc[order.doc_number];
    if (preResolvedChain && !order.buyer_details?.chain_name?.trim()) {
      return {
        ...order,
        buyer_details: {
          ...(order.buyer_details || {}),
          chain_name: preResolvedChain,
        },
      };
    }
    return order;
  };

  const openSingleDocument = async (order: OrderRecord, docType: B2BDocType) => {
    try {
      if (viewer?.blobUrl) {
        URL.revokeObjectURL(viewer.blobUrl);
      }
      if (
        order.channel === "Non-Sales" ||
        order.doc_number.startsWith("NSO") ||
        order.doc_number.startsWith("SOV-DO-")
      ) {
        setViewer({ title: `${docType} — ${order.doc_number}`, blobUrl: null, loading: true });
        const res = await fetchNonSalesDos({ search: order.doc_number });
        const found =
          (res.items || []).find((r) => r.do_number === order.doc_number) || res.items?.[0];
        if (!found) throw new Error("Non-Sales Order not found.");
        const nsType: "DO" | "GDN" = docType === "GDN" ? "GDN" : "DO";
        const blobUrl = await generateNonSalesPdfBlobUrl(found, nsType);
        setViewer({
          title: `${nsType} — ${found.do_number}`,
          blobUrl,
          loading: false,
        });
        return;
      }
      if (
        (order.source === "consignment" ||
          order.channel === "Consignment" ||
          order.channel === "Consignment Return") &&
        docType === "PO"
      ) {
        setViewer({ title: `CO — ${order.doc_number}`, blobUrl: null, loading: true });
        const goodsRes = await fetchConsignmentGoods().catch(() => ({ goods: [] }));
        const allGoods = goodsRes.goods || [];
        const buyerGoods = allGoods.filter(
          (g) => !order.buyer_details?.buyer_id || g.buyer_id === order.buyer_details.buyer_id
        );
        const doItems = order.order_items?.do_items || order.order_items?.po_items || [];
        const coItems = doItems.map((it) => {
          const rec = it as unknown as Record<string, unknown>;
          const skuTrim = String(it.sku || "").trim().toUpperCase();
          const stockTrim = String(rec.stock_number || "").trim().toUpperCase();
          const nameLow = String(it.product_name || "").trim().toLowerCase();
          const findMatch = (list: typeof allGoods) =>
            list.find(
              (g) =>
                (stockTrim && g.sku.trim().toUpperCase() === stockTrim) ||
                (skuTrim &&
                  (String(g.assigned_sku || "").trim().toUpperCase() === skuTrim ||
                    g.sku.trim().toUpperCase() === skuTrim)) ||
                (nameLow && g.product_name.trim().toLowerCase() === nameLow)
            );
          const matched = findMatch(buyerGoods) || findMatch(allGoods);
          return {
            sku: it.sku,
            stock_number: String(rec.stock_number || "") || matched?.sku || "",
            barcode: String(rec.barcode || "") || matched?.barcode || "",
            product_name: matched?.product_name || it.product_name,
            uom: it.uom || "EA",
            qty: Number(it.qty || 0),
            packing: Number(it.packing || 1),
            remark: it.remark || "",
            unit_price: Number(it.unit_price || 0),
            rsp: Number(matched?.unit_price || rec.rsp || it.unit_price || 0),
          };
        });
        const coPdfUrl = await buildConsignmentOrderPdfBlobUrl({
          id: order.doc_number,
          doc_number: order.doc_number,
          order_type: order.channel === "Consignment Return" ? "COR" : "CO",
          source: "OP",
          supplier_id: "HSG",
          supplier_name: "HSG GLOBAL PTE LTD",
          buyer_id: order.buyer_details?.buyer_id || "",
          buyer_name: order.buyer_details?.buyer_name || "",
          outlet_id: order.buyer_details?.address_id || null,
          outlet_name: order.buyer_details?.location_name || "",
          delivery_address: order.buyer_details?.delivery_address || "",
          delivery_date: formatDateDMY(order.delivery_date || order.create_date),
          remark: "",
          status: order.status || "In Progress",
          items: coItems,
          created_at: Number(order.create_date || Date.now()),
        });
        setViewer({ title: `CO — ${order.doc_number}`, blobUrl: coPdfUrl, loading: false });
        return;
      }
      if (docType === "PO") {
        if (order.ref_document?.po_file_url) {
          setViewer({
            title: `Original PO — ${order.po_number}`,
            blobUrl: order.ref_document.po_file_url,
            loading: false,
          });
          return;
        }
        const snapUrls = Array.isArray(order.ref_document?.po_snapshot_urls)
          ? order.ref_document.po_snapshot_urls
          : [];
        if (snapUrls.length > 0) {
          setViewer({ title: `Original PO — ${order.po_number}`, blobUrl: null, loading: true });
          const origUrl = await generateOriginalPoPdfBlobUrl(snapUrls);
          if (origUrl) {
            setViewer({
              title: `Original PO — ${order.po_number}`,
              blobUrl: origUrl,
              loading: false,
            });
            return;
          }
        }
      }
      setViewer({ title: `${docType} — ${order.po_number}`, blobUrl: null, loading: true });
      const snapshotOrder = snapshotOrderForPdf(order);
      const blobUrl = await generateB2BPdfBlobUrl(snapshotOrder, docType);
      setViewer({
        title: `${docType} — ${order.po_number}`,
        blobUrl,
        loading: false,
      });
    } catch (err) {
      setViewer(null);
      notifications.show({
        color: "red",
        title: "Document Error",
        message: err instanceof Error ? err.message : "Failed to generate PDF.",
      });
    }
  };

  const ordersSettingQuery = useQuery({
    queryKey: ["orders-setting"],
    queryFn: fetchOrdersSetting,
  });

  const [selectedDocNumbers, setSelectedDocNumbers] = useState<string[]>([]);
  const [isBatchPrinting, setIsBatchPrinting] = useState(false);

  const openMergedDocument = async (order: OrderRecord, mark?: string) => {
    try {
      if (viewer?.blobUrl) {
        URL.revokeObjectURL(viewer.blobUrl);
      }
      setViewer({
        title:
          order.channel === "B2C"
            ? `DO & OR — ${order.doc_number}`
            : `Print Document — ${order.po_number || order.doc_number}`,
        blobUrl: null,
        loading: true,
      });
      const snapshotOrder = snapshotOrderForPdf(order);
      const printCfg = ordersSettingQuery.data?.setting?.b2b_print_config;
      const result = await generateFulfillmentPrintDocument(snapshotOrder, mark, printCfg);
      setViewer({
        title: result.title,
        blobUrl: result.blobUrl,
        loading: false,
      });
    } catch (err) {
      setViewer(null);
      notifications.show({
        color: "red",
        title: "Document Error",
        message: err instanceof Error ? err.message : "Failed to generate combined PDF.",
      });
    }
  };

  const openBatchPrintDocuments = async () => {
    const selectedSet = new Set(selectedDocNumbers);
    const selectedEntries = orders
      .map((order, idx) => ({
        order,
        mark:
          order.mark_group?.trim() ||
          (markTargetIndex !== null && markTargetIndex >= 0
            ? indexToAlphaMark(markTargetIndex)
            : indexToAlphaMark((page - 1) * pageSize + idx)),
      }))
      .filter(
        ({ order }) =>
          selectedSet.has(order.doc_number) &&
          order.channel !== "Non-Sales" &&
          !order.doc_number.startsWith("NSO") &&
          !order.doc_number.startsWith("SOV-DO-")
      );
    if (selectedEntries.length === 0) {
      notifications.show({
        color: "yellow",
        title: "No Trade Orders Selected",
        message: "Select at least one Trade order to batch print.",
      });
      return;
    }
    setIsBatchPrinting(true);
    try {
      if (viewer?.blobUrl) {
        URL.revokeObjectURL(viewer.blobUrl);
      }
      const snapshotEntries = selectedEntries.map((entry) => ({
        order: snapshotOrderForPdf(entry.order),
        mark: entry.mark,
      }));
      const printCfg = ordersSettingQuery.data?.setting?.b2b_print_config;
      const blobUrl = await generateCustomPrintPackPdfBlobUrl(snapshotEntries, printCfg);
      setViewer({
        title: `Batch Print (${snapshotEntries.length} Orders)`,
        blobUrl,
        loading: false,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Batch Print Failed",
        message: err instanceof Error ? err.message : "Failed to generate combined PDF.",
      });
    } finally {
      setIsBatchPrinting(false);
    }
  };

  const openAppointmentModal = (order: OrderRecord) => {
    const existingMs = order.ref_document?.appointment_at;
    const base = existingMs ? new Date(existingMs) : new Date(order.delivery_date || Date.now());
    const pad = (n: number) => String(n).padStart(2, "0");
    setAppointmentDate(
      `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`
    );
    setAppointmentTime(
      existingMs ? `${pad(base.getHours())}:${pad(base.getMinutes())}` : "10:00"
    );
    setAppointmentOrder(order);
  };

  const saveNonSalesReaddressMutation = useMutation({
    mutationFn: async () => {
      if (!nonSalesEditRow) throw new Error("No order selected.");
      const isSelfPickup = nsMethod === "Self-Pickup";
      if (!nsRecipientName.trim()) throw new Error("Recipient name is required.");
      if (!isSelfPickup && !nsDeliveryAddress.trim()) {
        throw new Error("Delivery address is required.");
      }
      const res = await updateNonSalesDo(nonSalesEditRow.id, {
        recipient_name: nsRecipientName.trim(),
        recipient_phone: nsRecipientPhone.trim(),
        delivery_address: isSelfPickup ? "Self-Pickup" : nsDeliveryAddress.trim(),
        postal_code: isSelfPickup ? "" : nsPostalCode.trim(),
        delivery_instruction: isSelfPickup ? "" : nsDeliveryInstruction.trim(),
        updated_by: actorName,
      });
      await syncNonSalesDoSnapshot(res.item);
      return res.item;
    },
    onSuccess: (saved) => {
      queryClient.invalidateQueries({ queryKey: ["orders", "fulfillment"] });
      queryClient.invalidateQueries({ queryKey: ["orders-non-sales"] });
      setNonSalesEditRow(null);
      notifications.show({
        color: "teal",
        title: "Non-Sales Order Updated",
        message: `${saved.do_number} delivery details saved.`,
      });
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Update Failed",
        message: err instanceof Error ? err.message : "Failed to update Non-Sales Order.",
      });
    },
  });

  const openReaddressModal = async (order: OrderRecord) => {
    if (
      order.channel === "Non-Sales" ||
      order.doc_number.startsWith("NSO") ||
      order.doc_number.startsWith("SOV-DO-")
    ) {
      try {
        const res = await fetchNonSalesDos({ search: order.doc_number });
        const found =
          (res.items || []).find((r) => r.do_number === order.doc_number) || res.items?.[0];
        if (!found) throw new Error("Non-Sales Order not found.");
        const isSp = found.delivery_address === "Self-Pickup";
        setNsMethod(isSp ? "Self-Pickup" : "Company Delivery");
        setNsRecipientName(found.recipient_name || "");
        setNsRecipientPhone(found.recipient_phone || "");
        setNsDeliveryAddress(isSp ? "" : found.delivery_address || "");
        setNsPostalCode(isSp ? "" : found.postal_code || "");
        setNsDeliveryInstruction(isSp ? "" : found.delivery_instruction || "");
        setNonSalesEditRow(found);
      } catch (err) {
        notifications.show({
          color: "red",
          title: "Load Failed",
          message: err instanceof Error ? err.message : "Failed to load Non-Sales Order.",
        });
      }
      return;
    }

    const isSelfPickupAddr =
      (order.buyer_details?.location_name || "").trim() === "HSG Global (Self Pickup)";
    setReaddressAddressId(isSelfPickupAddr ? "" : order.buyer_details?.address_id || "");
    setReaddressChainName(order.buyer_details?.chain_name || resolvedChainByDoc[order.doc_number] || "");
    setReaddressLocationName(isSelfPickupAddr ? "" : order.buyer_details?.location_name || "");
    setReaddressDeliveryAddress(isSelfPickupAddr ? "" : order.buyer_details?.delivery_address || "");
    setReaddressPostalCode(isSelfPickupAddr ? "" : order.buyer_details?.postal_code || "");
    setReaddressLatLng(isSelfPickupAddr ? "" : order.lat_lng || "");
    setSyncLatLngToRegistry(true);
    setReaddressSavedOptions([]);
    setReaddressOrder(order);

    setReaddressLoadingOptions(true);
    try {
      let buyerId = order.buyer_details?.buyer_id;
      if (!buyerId) {
        const buyersRes = await fetchBuyers();
        const bName = (order.buyer_details?.buyer_name || "").trim().toLowerCase();
        const matched = bName
          ? (buyersRes.buyers || []).find((b) => b.buyer_name.trim().toLowerCase() === bName)
          : undefined;
        if (matched) buyerId = matched.id;
      }
      if (buyerId) {
        const locRes = await fetchBuyerLocations(buyerId);
        const chainMap = new Map<string, string>();
        for (const ch of locRes.chains || []) {
          chainMap.set(ch.id, ch.chain_name);
        }
        const opts = (locRes.addresses || [])
          .map((a) => {
            const cName = a.chain_id ? chainMap.get(a.chain_id) || "" : "";
            return {
              value: a.id,
              label: [cName, a.location_name, a.postal_code].filter(Boolean).join(" - "),
              chain_name: cName,
              location_name: a.location_name,
              address: a.address,
              postal_code: a.postal_code,
              lat_lng: a.lat_lng || "",
            };
          });
        setReaddressSavedOptions(opts);
        if (!order.lat_lng && !isSelfPickupAddr) {
          const normPostal = (v: unknown) => String(v || "").replace(/\D/g, "");
          const normText = (v: unknown) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");
          const targetAddrId = String(order.buyer_details?.address_id || "").trim();
          const targetPostal = normPostal(order.buyer_details?.postal_code);
          const targetLoc = normText(order.buyer_details?.location_name);
          const matchedOpt =
            (targetAddrId ? opts.find((o) => o.value === targetAddrId && o.lat_lng) : undefined) ||
            (targetPostal.length >= 5
              ? opts.find((o) => normPostal(o.postal_code) === targetPostal && o.lat_lng)
              : undefined) ||
            (targetLoc.length >= 3
              ? opts.find((o) => {
                  const n = normText(o.location_name);
                  return Boolean(o.lat_lng && n && (n.includes(targetLoc) || targetLoc.includes(n)));
                })
              : undefined);
          if (matchedOpt?.lat_lng) {
            setReaddressLatLng(matchedOpt.lat_lng);
            if (!targetAddrId) setReaddressAddressId(matchedOpt.value);
          }
        }
      }
    } catch {
      // Allow manual entry if buyer address lookup fails
    } finally {
      setReaddressLoadingOptions(false);
    }
  };

  const handleGetLocationPin = async () => {
    if (
      !readdressPostalCode.trim() &&
      !readdressDeliveryAddress.trim() &&
      !readdressLocationName.trim()
    ) {
      notifications.show({
        color: "yellow",
        title: "Address Required",
        message: "Enter a Postal Code or Address first.",
      });
      return;
    }
    setReaddressFetchingPin(true);
    try {
      const result = await lookupSingaporePin({
        postalCode: readdressPostalCode,
        address: readdressDeliveryAddress,
        locationName: readdressLocationName,
      });
      if (result) {
        setReaddressLatLng(result.coords);
        notifications.show({
          color: "green",
          title: "Location Pin Found",
          message: `${result.coords} (${result.matchedLabel})`,
        });
      } else {
        notifications.show({
          color: "red",
          title: "Pin Not Found",
          message: "Could not find coordinates for this postal code or address.",
        });
      }
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Lookup Failed",
        message: err instanceof Error ? err.message : "Failed to look up coordinates",
      });
    } finally {
      setReaddressFetchingPin(false);
    }
  };

  const openOverwriteModal = (order: OrderRecord) => {
    const current = (order.fulfillment_status || "Ready to Pick") as FulfillmentStage;
    setOverwriteStage(FULFILLMENT_STAGES.includes(current) ? current : "Ready to Pick");
    setOverwriteHandler(order.last_handled_by || actorName);
    setOverwriteConfirmChecked(false);
    setOverwritePassword("");
    setOverwritePasswordError("");
    setOverwriteOrder(order);
  };

  const openConfirmDeliveryModal = (order: OrderRecord, handlerName: string) => {
    const rawItems =
      Array.isArray(order.order_items?.do_items) && order.order_items.do_items.length > 0
        ? order.order_items.do_items
        : Array.isArray(order.order_items?.po_items)
          ? order.order_items.po_items
          : [];
    setConfirmDeliveryItems(
      rawItems.map((it) => ({
        sku: String(it.sku || ""),
        product_name: String(it.product_name || ""),
        uom: String(it.uom || ""),
        ordered_qty: Number(it.qty || 0),
        delivered_qty: Number(it.qty || 0),
        remark: "",
      }))
    );
    setConfirmDeliveryHandler(handlerName || order.last_handled_by || actorName);
    setConfirmDeliveryPhotos([]);
    setPasteActive(false);
    setConfirmDeliveryPassword("");
    setOverwriteOrder(null);
    setConfirmDeliveryOrder(order);
  };

  const compressImageToDataUrl = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!rawDataUrl) return;
      const img = new window.Image();
      img.onload = () => {
        const maxDim = 1600;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          setConfirmDeliveryPhotos((prev) => [...prev, rawDataUrl]);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        setConfirmDeliveryPhotos((prev) => [...prev, canvas.toDataURL("image/jpeg", 0.85)]);
      };
      img.onerror = () => {
        setConfirmDeliveryPhotos((prev) => [...prev, rawDataUrl]);
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    if (!confirmDeliveryOrder || !pasteActive) return;
    const onWindowPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      let foundImage = false;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            foundImage = true;
            compressImageToDataUrl(file);
          }
        }
      }
      if (foundImage) {
        e.preventDefault();
      }
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [confirmDeliveryOrder, pasteActive]);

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
            Manage Fulfillment
          </Text>
          <Text size="xs" c="dimmed">
            Track warehouse picking, delivery dispatch, return collection, and proof of delivery.
          </Text>
        </Box>

        <Tabs
          value={mfMode}
          onChange={(val) =>
            setMfMode(val === "collect" ? "collect" : val === "map" ? "map" : "dispatch")
          }
        >
          <Tabs.List>
            <Tabs.Tab value="dispatch">Dispatch</Tabs.Tab>
            <Tabs.Tab value="collect">Collect</Tabs.Tab>
            <Tabs.Tab value="map">Map</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      </Group>

      {mfMode === "collect" ? (
        <CollectFulfillmentPanel />
      ) : mfMode === "map" ? (
        <FulfillmentMapPanel onSelectOrder={(order) => setLogsOrder(order)} />
      ) : (
      <>
      <Stack gap="md" p="md" flex={1} mih={0} style={{ overflow: "hidden" }}>
        <Group justify="space-between" align="center" wrap="nowrap">
          <Tabs
            value={activeTab}
            onChange={(val) => {
              setActiveTab(val === "Delivered" ? "Delivered" : "Pending");
              setSelectedDocNumbers([]);
            }}
          >
            <Tabs.List>
              <Tabs.Tab value="Pending">Pending</Tabs.Tab>
              <Tabs.Tab value="Delivered">Delivered</Tabs.Tab>
            </Tabs.List>
          </Tabs>

          <Group gap="xs" wrap="nowrap">
            {selectedDocNumbers.length > 0 && (
              <Button
                size="xs"
                leftSection={<IconPrinter size={14} stroke={1.6} />}
                loading={isBatchPrinting}
                onClick={openBatchPrintDocuments}
              >
                Print Selected ({selectedDocNumbers.length})
              </Button>
            )}
            {activeTab === "Pending" && (
              <>
                <Select
                  size="xs"
                  w={130}
                  value={deliveryFilter}
                  onChange={(val) => {
                    setDeliveryFilter(
                      val === "due_today" || val === "upcoming" ? val : "all"
                    );
                    setSelectedDocNumbers([]);
                  }}
                  data={[
                    { value: "all", label: "All Dates" },
                    { value: "due_today", label: "Due Today" },
                    { value: "upcoming", label: "Upcoming" },
                  ]}
                  allowDeselect={false}
                />
                <Select
                  size="xs"
                  w={190}
                  value={stageFilter}
                  onChange={(val) => {
                    setStageFilter(
                      val === "picking" ||
                        val === "ready_to_delivery" ||
                        val === "out_for_delivery"
                        ? val
                        : "all"
                    );
                    setSelectedDocNumbers([]);
                  }}
                  data={[
                    { value: "all", label: "All Status" },
                    { value: "picking", label: "Ready to Pick & Picking" },
                    { value: "ready_to_delivery", label: "Ready to Delivery" },
                    { value: "out_for_delivery", label: "Load & Out for Delivery" },
                  ]}
                  allowDeselect={false}
                />
              </>
            )}
            <ExpandableSearchInput
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
            />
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
          <ScrollArea flex={1} h="100%">
            <Table stickyHeader highlightOnHover verticalSpacing="xs">
              <Table.Thead bg="var(--mantine-color-body)">
                <Table.Tr>
                  <Table.Th w={38} ta="center">
                    <Checkbox
                      size="xs"
                      checked={orders.length > 0 && orders.every((o) => selectedDocNumbers.includes(o.doc_number))}
                      indeterminate={
                        selectedDocNumbers.length > 0 &&
                        !orders.every((o) => selectedDocNumbers.includes(o.doc_number))
                      }
                      onChange={(e) => {
                        if (e.currentTarget.checked) {
                          setSelectedDocNumbers(orders.map((o) => o.doc_number));
                        } else {
                          setSelectedDocNumbers([]);
                        }
                      }}
                    />
                  </Table.Th>
                  {activeTab === "Pending" ? (
                    <>
                      <Table.Th w={65} ta="center">
                        Mark
                      </Table.Th>
                      <Table.Th w={145}>Type / Deliver By</Table.Th>
                      <Table.Th w={165}>Order Reference</Table.Th>
                      <Table.Th>Deliver To</Table.Th>
                      <Table.Th w={135} ta="center" style={{ whiteSpace: "nowrap" }}>
                        Delivery Date
                      </Table.Th>
                      <Table.Th w={150}>Status</Table.Th>
                      <Table.Th w={150}>Last Handled By</Table.Th>
                      <Table.Th w={175}>Action</Table.Th>
                    </>
                  ) : (
                    <>
                      <Table.Th w={140} style={{ whiteSpace: "nowrap" }}>
                        Delivery Order
                      </Table.Th>
                      <Table.Th w={165} style={{ whiteSpace: "nowrap" }}>
                        Ref Document
                      </Table.Th>
                      <Table.Th w={190}>Buyer</Table.Th>
                      <Table.Th>Deliver To</Table.Th>
                      <Table.Th w={225}>Action</Table.Th>
                    </>
                  )}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {ordersQuery.isLoading ? (
                  <Table.Tr>
                    <Table.Td colSpan={activeTab === "Pending" ? 9 : 6}>
                      <Center py="xl">
                        <Loader size="sm" />
                      </Center>
                    </Table.Td>
                  </Table.Tr>
                ) : orders.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={activeTab === "Pending" ? 9 : 6}>
                      <Center py="xl">
                        <Text size="sm" c="dimmed">
                          {activeTab === "Pending"
                            ? "No orders pending fulfillment."
                            : "No delivered orders found."}
                        </Text>
                      </Center>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  orders.map((order, idx) => {
                    const mark =
                      order.mark_group?.trim() ||
                      (markTargetIndex !== null && markTargetIndex >= 0
                        ? indexToAlphaMark(markTargetIndex)
                        : indexToAlphaMark((page - 1) * pageSize + idx));
                    const stage = (order.fulfillment_status || "Ready to Pick") as FulfillmentStage;
                    const orderType = (order.fulfillment_type || "Normal") as FulfillmentOrderType;
                    const isDelivered = stage === "Delivered";
                    const resolvedChain =
                      order.buyer_details?.chain_name?.trim() ||
                      resolvedChainByDoc[order.doc_number] ||
                      order.buyer_details?.buyer_name ||
                      "-";
                    const resolvedLoc = order.buyer_details?.location_name?.trim() || "";
                    const deliverOneLine = resolvedLoc
                      ? `${resolvedChain} - ${resolvedLoc}`
                      : resolvedChain;
                    const needsReaddress =
                      (order.ref_document?.deliver_method || "Company Delivery") !== "Self Pickup" &&
                      resolvedLoc === "HSG Global (Self Pickup)";
                    return (
                      <Table.Tr key={order.doc_number}>
                        <Table.Td ta="center">
                          <Checkbox
                            size="xs"
                            checked={selectedDocNumbers.includes(order.doc_number)}
                            onChange={(e) => {
                              const checked = e.currentTarget.checked;
                              setSelectedDocNumbers((prev) =>
                                checked
                                  ? [...prev, order.doc_number]
                                  : prev.filter((id) => id !== order.doc_number)
                              );
                            }}
                          />
                        </Table.Td>
                        {activeTab === "Pending" ? (
                          <>
                            <Table.Td ta="center">
                              <Text size="sm" fw={700} ff="monospace">
                                {mark}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Stack gap={1} align="flex-start">
                                <Menu position="bottom-start" withinPortal>
                                  <Menu.Target>
                                    <Button
                                      size="compact-xs"
                                      variant="subtle"
                                      color={
                                        orderType === "Urgent"
                                          ? "red"
                                          : orderType === "Appointment"
                                            ? "blue"
                                            : "gray"
                                      }
                                      h={20}
                                      px={4}
                                      fz={11}
                                      fw={orderType === "Normal" ? 500 : 600}
                                      rightSection={<IconChevronDown size={10} stroke={1.6} />}
                                      styles={{ inner: { justifyContent: "flex-start" } }}
                                    >
                                      {ORDER_TYPES.includes(orderType) ? orderType : "Normal"}
                                    </Button>
                                  </Menu.Target>
                                  <Menu.Dropdown>
                                    {ORDER_TYPES.map((t) => (
                                      <Menu.Item
                                        key={t}
                                        fz="xs"
                                        onClick={() => {
                                          if (t === "Appointment") {
                                            openAppointmentModal(order);
                                            return;
                                          }
                                          if (t === orderType) return;
                                          updateFulfillmentMutation.mutate({
                                            docNumber: order.doc_number,
                                            fulfillment_type: t,
                                          });
                                        }}
                                      >
                                        {t}
                                      </Menu.Item>
                                    ))}
                                  </Menu.Dropdown>
                                </Menu>
                                <Menu position="bottom-start" withinPortal>
                                  <Menu.Target>
                                    <Button
                                      size="compact-xs"
                                      variant="subtle"
                                      color={
                                        order.ref_document?.deliver_method &&
                                        order.ref_document.deliver_method !== "Company Delivery"
                                          ? "teal"
                                          : "gray"
                                      }
                                      h={20}
                                      px={4}
                                      fz={11}
                                      fw={500}
                                      rightSection={<IconChevronDown size={10} stroke={1.6} />}
                                      styles={{ inner: { justifyContent: "flex-start" } }}
                                    >
                                      {order.ref_document?.deliver_method || "Company Delivery"}
                                    </Button>
                                  </Menu.Target>
                                  <Menu.Dropdown>
                                    {DELIVER_METHODS.map((method) => (
                                      <Menu.Item
                                        key={method}
                                        fz="xs"
                                        onClick={() => {
                                          const curr =
                                            order.ref_document?.deliver_method ||
                                            "Company Delivery";
                                          if (method === curr) return;
                                          updateFulfillmentMutation.mutate({
                                            docNumber: order.doc_number,
                                            deliver_method: method,
                                          });
                                        }}
                                      >
                                        {method}
                                      </Menu.Item>
                                    ))}
                                  </Menu.Dropdown>
                                </Menu>
                              </Stack>
                            </Table.Td>
                            <Table.Td>
                              <Stack gap={1}>
                                <Text size="xs" fw={600} ff="monospace">
                                  PO: {order.po_number}
                                </Text>
                                <Text size="xs" c="dimmed" ff="monospace">
                                  DO: {order.ref_document?.do_number || "-"}
                                </Text>
                              </Stack>
                            </Table.Td>
                            <Table.Td>
                              <Stack gap={1}>
                                <Text size="xs" fw={600} truncate>
                                  {resolvedChain}
                                </Text>
                                <Group gap={4} wrap="nowrap">
                                  {!(order.lat_lng || "").trim() &&
                                    (order.ref_document?.deliver_method || "Company Delivery") !==
                                      "Self Pickup" && (
                                      <Tooltip label="Map pin needed — click to set coordinate">
                                        <ActionIcon
                                          size={18}
                                          variant="subtle"
                                          color="red"
                                          aria-label="Set map pin"
                                          onClick={() => void openReaddressModal(order)}
                                        >
                                          <IconAlertTriangle size={14} stroke={2} />
                                        </ActionIcon>
                                      </Tooltip>
                                    )}
                                  <Text
                                    size="xs"
                                    c={needsReaddress ? "red" : "dimmed"}
                                    fw={needsReaddress ? 600 : undefined}
                                    truncate
                                  >
                                    {resolvedLoc || "-"}
                                  </Text>
                                </Group>
                              </Stack>
                            </Table.Td>
                            <Table.Td ta="center">
                              {orderType === "Appointment" && order.ref_document?.appointment_at ? (
                                <Text size="xs" fw={600} c="blue">
                                  {formatDateTimeDMY(order.ref_document.appointment_at)}
                                </Text>
                              ) : orderType === "Urgent" ? (
                                <Text size="xs" fw={600} c="red">
                                  {formatDateDMY(Date.now())}
                                </Text>
                              ) : (() => {
                                const sgNow = new Date(Date.now() + 8 * 3600 * 1000);
                                const todayStartMs =
                                  Date.UTC(
                                    sgNow.getUTCFullYear(),
                                    sgNow.getUTCMonth(),
                                    sgNow.getUTCDate()
                                  ) -
                                  8 * 3600 * 1000;
                                const isPastDue =
                                  activeTab === "Pending" &&
                                  Boolean(order.delivery_date) &&
                                  Number(order.delivery_date) < todayStartMs;
                                if (isPastDue) {
                                  return (
                                    <Stack gap={1} align="center">
                                      <Text size="xs">{formatDateDMY(Date.now())}</Text>
                                      <Text
                                        c="red"
                                        style={{ fontSize: 9.5, lineHeight: 1.2 }}
                                      >
                                        Due : {formatDateDMY(order.delivery_date)}
                                      </Text>
                                    </Stack>
                                  );
                                }
                                return <Text size="xs">{formatDateDMY(order.delivery_date)}</Text>;
                              })()}
                            </Table.Td>
                            <Table.Td>
                              <Stack gap={2}>
                                <Text size="xs" fw={600}>
                                  {stage}
                                </Text>
                                {stage === "Out for Delivery" &&
                                  order.pod_details?.driver_phase === "heading" && (
                                    <Text size="xs" c="blue">
                                      Driver heading here
                                    </Text>
                                  )}
                                {stage === "Out for Delivery" &&
                                  order.pod_details?.driver_phase === "arrived" && (
                                    <Text size="xs" c="teal">
                                      Driver arrived
                                    </Text>
                                  )}
                              </Stack>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" truncate>
                                {order.last_handled_by || "-"}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <TableSplitButton
                                label="Print Document"
                                onClick={() => openMergedDocument(order, mark)}
                              >
                                <Menu.Item
                                  color={needsReaddress ? "red" : undefined}
                                  onClick={() => openReaddressModal(order)}
                                >
                                  Re-Address
                                </Menu.Item>
                                <Menu.Item onClick={() => openOverwriteModal(order)}>
                                  Overwrite Status
                                </Menu.Item>
                                <Menu.Item onClick={() => setLogsOrder(order)}>
                                  Logs
                                </Menu.Item>
                                {isDelivered && (
                                  <>
                                    <Menu.Divider />
                                    <Menu.Item onClick={() => setPodOrder(order)}>
                                      Proof of Delivery
                                    </Menu.Item>
                                  </>
                                )}
                              </TableSplitButton>
                            </Table.Td>
                          </>
                        ) : (
                          <>
                            <Table.Td>
                              <Anchor
                                component="button"
                                type="button"
                                underline="never"
                                size="xs"
                                fw={700}
                                c="var(--mantine-color-text)"
                                onClick={() => openSingleDocument(order, "DO")}
                              >
                                {order.ref_document?.do_number || "-"}
                              </Anchor>
                            </Table.Td>
                            <Table.Td style={{ whiteSpace: "nowrap" }}>
                              <Group gap="sm" wrap="nowrap">
                                <Anchor
                                  component="button"
                                  type="button"
                                  underline="never"
                                  size="xs"
                                  fw={700}
                                  c="var(--mantine-color-text)"
                                  onClick={() => openSingleDocument(order, "PO")}
                                >
                                  {order.source === "consignment" ||
                                  order.channel === "Consignment" ||
                                  order.channel === "Consignment Return"
                                    ? "CO"
                                    : "PO"}
                                </Anchor>
                                {Boolean(order.ref_document?.gdn_number) && (
                                  <Anchor
                                    component="button"
                                    type="button"
                                    underline="never"
                                    size="xs"
                                    fw={700}
                                    c="var(--mantine-color-text)"
                                    onClick={() => openSingleDocument(order, "GDN")}
                                  >
                                    GDN
                                  </Anchor>
                                )}
                                {Boolean(order.ref_document?.inv_number) && (
                                  <Anchor
                                    component="button"
                                    type="button"
                                    underline="never"
                                    size="xs"
                                    fw={700}
                                    c="var(--mantine-color-text)"
                                    onClick={() => openSingleDocument(order, "INV")}
                                  >
                                    INV
                                  </Anchor>
                                )}
                              </Group>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" truncate>
                                {order.buyer_details?.buyer_name || "-"}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text
                                size="xs"
                                c={needsReaddress ? "red" : undefined}
                                fw={needsReaddress ? 600 : undefined}
                                truncate
                              >
                                {deliverOneLine}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <TableSplitButton
                                label="Preview Proof of Delivery"
                                onClick={() => setPodOrder(order)}
                              >
                                <Menu.Item onClick={() => openMergedDocument(order)}>
                                  Print Document
                                </Menu.Item>
                                <Menu.Item onClick={() => openOverwriteModal(order)}>
                                  Overwrite Status
                                </Menu.Item>
                                <Menu.Item onClick={() => setLogsOrder(order)}>
                                  Logs
                                </Menu.Item>
                              </TableSplitButton>
                            </Table.Td>
                          </>
                        )}
                      </Table.Tr>
                    );
                  })
                )}
              </Table.Tbody>
            </Table>
          </ScrollArea>

          <TablePaginationFooter
            page={page}
            totalPages={totalPages}
            pageSize={pageSizeStr}
            onPageChange={setPage}
            onPageSizeChange={setPageSizeStr}
            totalCount={totalCount}
            countLabel={`Orders ${activeTab}`}
          />
        </Box>
      </Stack>

      {/* Set Appointment Date & Time Modal */}
      <Modal
        opened={Boolean(appointmentOrder)}
        onClose={() => setAppointmentOrder(null)}
        title={`Appointment Date & Time — ${appointmentOrder?.po_number || ""}`}
        size="sm"
        centered
      >
        {appointmentOrder && (
          <Stack gap="sm">
            <TextInput
              type="date"
              label="Appointment Date"
              value={appointmentDate}
              onChange={(e) => setAppointmentDate(e.currentTarget.value)}
            />
            <TextInput
              type="time"
              label="Appointment Time"
              value={appointmentTime}
              onChange={(e) => setAppointmentTime(e.currentTarget.value)}
            />
            <Group justify="flex-end" mt="xs">
              <Button variant="default" onClick={() => setAppointmentOrder(null)}>
                Cancel
              </Button>
              <Button
                loading={updateFulfillmentMutation.isPending}
                disabled={!appointmentDate || !appointmentTime}
                onClick={() => {
                  const ts = new Date(`${appointmentDate}T${appointmentTime}:00`).getTime();
                  if (!Number.isFinite(ts) || ts <= 0) return;
                  updateFulfillmentMutation.mutate({
                    docNumber: appointmentOrder.doc_number,
                    fulfillment_type: "Appointment",
                    appointment_at: ts,
                  });
                }}
              >
                Save Appointment
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Overwrite Fulfillment Status Modal */}
      <Modal
        opened={Boolean(overwriteOrder)}
        onClose={() => {
          setOverwriteOrder(null);
          setOverwriteConfirmChecked(false);
          setOverwritePassword("");
          setOverwritePasswordError("");
        }}
        title={`Overwrite Fulfillment Status — ${overwriteOrder?.po_number || ""}`}
        size="sm"
        centered
      >
        {overwriteOrder &&
          (() => {
            const fromDelivered = overwriteOrder.fulfillment_status === "Delivered";
            const toDelivered = overwriteStage === "Delivered";
            const isBigDeliveredTransition =
              (fromDelivered && !toDelivered) || (!fromDelivered && toDelivered);
            return (
              <Stack gap="sm">
                <Select
                  label="Fulfillment Status"
                  data={FULFILLMENT_STAGES}
                  value={overwriteStage}
                  onChange={(val) => {
                    if (val) {
                      setOverwriteStage(val as FulfillmentStage);
                      setOverwriteConfirmChecked(false);
                      setOverwritePasswordError("");
                    }
                  }}
                />
                <TextInput
                  label="Handled By"
                  placeholder="Picker / Driver / Operator name"
                  value={overwriteHandler}
                  onChange={(e) => setOverwriteHandler(e.currentTarget.value)}
                />
                {isBigDeliveredTransition && (
                  <Stack gap="xs">
                    <Alert
                      color="orange"
                      variant="light"
                      icon={<IconAlertTriangle size={16} />}
                      title="Confirmation & Password Required"
                    >
                      <Text size="xs">
                        {fromDelivered
                          ? "This order is already Delivered (GDN attached). Changing it back will move it out of the Delivered tab and reopen fulfillment."
                          : "Marking this order as Delivered is a final step and will move it to the Delivered tab."}
                      </Text>
                    </Alert>
                    <Checkbox
                      size="xs"
                      label="I confirm I want to overwrite this Delivered status"
                      checked={overwriteConfirmChecked}
                      onChange={(e) => setOverwriteConfirmChecked(e.currentTarget.checked)}
                    />
                    <PasswordInput
                      size="xs"
                      label="Re-enter Your Password"
                      placeholder="Enter account password to authorize"
                      value={overwritePassword}
                      error={overwritePasswordError}
                      onChange={(e) => {
                        setOverwritePassword(e.currentTarget.value);
                        if (overwritePasswordError) setOverwritePasswordError("");
                      }}
                    />
                  </Stack>
                )}
                <Group justify="flex-end" mt="xs">
                  <Button
                    variant="default"
                    onClick={() => {
                      setOverwriteOrder(null);
                      setOverwriteConfirmChecked(false);
                      setOverwritePassword("");
                      setOverwritePasswordError("");
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    loading={updateFulfillmentMutation.isPending || isVerifyingOverwrite}
                    disabled={
                      isBigDeliveredTransition &&
                      (!overwriteConfirmChecked || !overwritePassword.trim())
                    }
                    onClick={async () => {
                      if (isBigDeliveredTransition) {
                        if (!overwriteConfirmChecked) return;
                        if (!overwritePassword.trim()) {
                          setOverwritePasswordError("Password is required.");
                          return;
                        }
                        setIsVerifyingOverwrite(true);
                        try {
                          await verifyOwnPassword(overwritePassword);
                        } catch (err) {
                          setOverwritePasswordError(
                            err instanceof Error ? err.message : "Incorrect password."
                          );
                          setIsVerifyingOverwrite(false);
                          return;
                        }
                        setIsVerifyingOverwrite(false);
                      }

                      if (toDelivered && !fromDelivered) {
                        openConfirmDeliveryModal(
                          overwriteOrder,
                          overwriteHandler.trim() || actorName
                        );
                        return;
                      }
                      updateFulfillmentMutation.mutate({
                        docNumber: overwriteOrder.doc_number,
                        fulfillment_status: overwriteStage,
                        last_handled_by: overwriteHandler.trim() || actorName,
                      });
                    }}
                  >
                    {toDelivered && !fromDelivered ? "Next: Confirm Delivery" : "Save Status"}
                  </Button>
                </Group>
              </Stack>
            );
          })()}
      </Modal>

      {/* Confirm Delivery Modal — Item Quantities + Multi-Image Upload / Paste Mode or Password */}
      <Modal
        opened={Boolean(confirmDeliveryOrder)}
        onClose={() => {
          setPasteActive(false);
          setConfirmDeliveryOrder(null);
        }}
        title={`Confirm Delivery — ${confirmDeliveryOrder?.po_number || confirmDeliveryOrder?.doc_number || ""}`}
        size="lg"
        centered
      >
        {confirmDeliveryOrder && (
          <Stack gap="md">
            <Group
              justify="space-between"
              align="flex-start"
              onFocusCapture={() => setPasteActive(false)}
            >
              <Stack gap={2}>
                <Text size="xs" fw={700}>
                  {confirmDeliveryOrder.buyer_details?.buyer_name || "-"}
                </Text>
                <Text size="xs" c="dimmed">
                  {confirmDeliveryOrder.buyer_details?.location_name || "-"}
                </Text>
              </Stack>
              <TextInput
                size="xs"
                label="Handled By"
                value={confirmDeliveryHandler}
                onChange={(e) => setConfirmDeliveryHandler(e.currentTarget.value)}
                w={220}
              />
            </Group>

            <Box onFocusCapture={() => setPasteActive(false)}>
              <Text size="xs" fw={700} mb={6}>
                Confirm Delivered Quantities
              </Text>
              {confirmDeliveryItems.length === 0 ? (
                <Text size="xs" c="dimmed">
                  No line items found on this order.
                </Text>
              ) : (
                <ScrollArea.Autosize mah={240}>
                  <Table withTableBorder withColumnBorders fz="xs">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>Item</Table.Th>
                        <Table.Th w={80} ta="right">
                          Ordered
                        </Table.Th>
                        <Table.Th w={110}>Delivered</Table.Th>
                        <Table.Th w={150}>Remark</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {confirmDeliveryItems.map((it, idx) => (
                        <Table.Tr key={`${it.sku}-${idx}`}>
                          <Table.Td>
                            <Text size="xs" fw={600}>
                              {it.product_name || it.sku}
                            </Text>
                            <Text size="xs" c="dimmed" ff="monospace">
                              {it.sku} · {it.uom}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" fw={600}>
                              {it.ordered_qty}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={0}
                              max={it.ordered_qty}
                              value={it.delivered_qty}
                              onChange={(val) => {
                                const nextQty =
                                  typeof val === "number" && Number.isFinite(val) ? val : 0;
                                setConfirmDeliveryItems((prev) =>
                                  prev.map((row, rIdx) =>
                                    rIdx === idx ? { ...row, delivered_qty: nextQty } : row
                                  )
                                );
                              }}
                            />
                          </Table.Td>
                          <Table.Td>
                            <TextInput
                              size="xs"
                              placeholder={
                                it.delivered_qty < it.ordered_qty ? "Shortage reason" : "Optional"
                              }
                              value={it.remark}
                              onChange={(e) => {
                                const v = e.currentTarget.value;
                                setConfirmDeliveryItems((prev) =>
                                  prev.map((row, rIdx) =>
                                    rIdx === idx ? { ...row, remark: v } : row
                                  )
                                );
                              }}
                            />
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea.Autosize>
              )}
            </Box>

            <Box>
              <Group justify="space-between" mb={6}>
                <Text size="xs" fw={700}>
                  Delivery Proof Photos
                </Text>
                <Group gap="xs">
                  <input
                    ref={deliveryPhotoInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const files = e.currentTarget.files;
                      if (files) {
                        for (let i = 0; i < files.length; i++) {
                          compressImageToDataUrl(files[i]);
                        }
                      }
                      e.currentTarget.value = "";
                    }}
                  />
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconPhoto size={14} />}
                    onClick={() => {
                      setPasteActive(false);
                      deliveryPhotoInputRef.current?.click();
                    }}
                  >
                    Upload Images
                  </Button>
                  <Button
                    size="xs"
                    variant={pasteActive ? "filled" : "outline"}
                    color={pasteActive ? "blue" : "gray"}
                    leftSection={<IconClipboard size={14} />}
                    onClick={() => setPasteActive((prev) => !prev)}
                  >
                    {pasteActive ? "Paste Active (Press Ctrl+V)" : "Paste Image"}
                  </Button>
                </Group>
              </Group>

              {pasteActive && (
                <Paper
                  withBorder
                  p="xs"
                  mb="xs"
                  radius="sm"
                  style={{
                    borderColor: "var(--mantine-color-blue-5)",
                    backgroundColor: "var(--mantine-color-blue-0)",
                  }}
                >
                  <Text size="xs" fw={600} c="blue.8" ta="center">
                    Paste Mode Active — Press Ctrl+V to add image(s). Clicking any other input will turn Paste Mode off.
                  </Text>
                </Paper>
              )}

              {confirmDeliveryPhotos.length > 0 ? (
                <Flex gap="sm" wrap="wrap">
                  {confirmDeliveryPhotos.map((src, idx) => (
                    <Paper key={idx} withBorder p={6} radius="sm" pos="relative">
                      <Stack gap={6} align="center">
                        <Image
                          src={src}
                          alt={`Delivery Proof ${idx + 1}`}
                          w={120}
                          h={120}
                          fit="cover"
                          radius="sm"
                        />
                        <Button
                          size="compact-xs"
                          color="red"
                          variant="light"
                          leftSection={<IconTrash size={12} />}
                          onClick={() => {
                            setPasteActive(false);
                            setConfirmDeliveryPhotos((prev) =>
                              prev.filter((_, pIdx) => pIdx !== idx)
                            );
                          }}
                        >
                          Remove
                        </Button>
                      </Stack>
                    </Paper>
                  ))}
                </Flex>
              ) : (
                <Paper
                  withBorder
                  p="sm"
                  radius="sm"
                  style={{
                    borderStyle: "dashed",
                    textAlign: "center",
                    backgroundColor: "var(--mantine-color-gray-0)",
                  }}
                >
                  <Text size="xs" c="dimmed">
                    No images attached. Click <strong>Upload Images</strong> to select files, or click <strong>Paste Image</strong> above to activate paste mode.
                  </Text>
                </Paper>
              )}
            </Box>

            {confirmDeliveryPhotos.length === 0 && (
              <Box onFocusCapture={() => setPasteActive(false)}>
                <PasswordInput
                  label="Current Password (Required without delivery photo)"
                  description="No delivery photo attached. Enter your current account password to confirm delivery."
                  placeholder="Enter your current password"
                  required
                  value={confirmDeliveryPassword}
                  onChange={(e) => setConfirmDeliveryPassword(e.currentTarget.value)}
                />
              </Box>
            )}

            <Group justify="flex-end" mt="xs" onFocusCapture={() => setPasteActive(false)}>
              <Button
                variant="default"
                onClick={() => {
                  setPasteActive(false);
                  setConfirmDeliveryOrder(null);
                }}
              >
                Cancel
              </Button>
              <Button
                color="green"
                loading={updateFulfillmentMutation.isPending}
                disabled={confirmDeliveryPhotos.length === 0 && !confirmDeliveryPassword.trim()}
                onClick={() => {
                  setPasteActive(false);
                  updateFulfillmentMutation.mutate({
                    docNumber: confirmDeliveryOrder.doc_number,
                    fulfillment_status: "Delivered",
                    last_handled_by: confirmDeliveryHandler.trim() || actorName,
                    proof_photos_base64:
                      confirmDeliveryPhotos.length > 0 ? confirmDeliveryPhotos : undefined,
                    current_password:
                      confirmDeliveryPhotos.length === 0 ? confirmDeliveryPassword : undefined,
                    item_deliveries: confirmDeliveryItems.map((it) => ({
                      sku: it.sku,
                      ordered_qty: it.ordered_qty,
                      delivered_qty: it.delivered_qty,
                      remark: it.remark.trim() || undefined,
                    })),
                  });
                }}
              >
                Confirm Delivered
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Proof of Delivery Modal — Delivered Orders Only */}
      <Modal
        opened={Boolean(podOrder)}
        onClose={() => setPodOrder(null)}
        title={`Proof of Delivery — ${podOrder?.po_number || ""}`}
        size="lg"
        centered
      >
        {podOrder && (
          <Stack gap="md">
            <Group justify="space-between" align="flex-start">
              <Stack gap={2}>
                <Text size="xs" fw={700}>
                  {podOrder.buyer_details?.buyer_name || "-"}
                </Text>
                <Text size="xs" c="dimmed">
                  {podOrder.buyer_details?.location_name || "-"}
                </Text>
                <Text size="xs" c="dimmed">
                  PO: {podOrder.po_number} | DO: {podOrder.ref_document?.do_number || "-"}
                </Text>
              </Stack>
              <Stack gap={2} align="flex-end">
                <Text size="xs" fw={600}>
                  Handled By: {podOrder.last_handled_by || "-"}
                </Text>
                <Text size="xs" c="dimmed">
                  Delivered: {formatDateTimeDMY(podOrder.pod_details?.delivered_at)}
                </Text>
              </Stack>
            </Group>

            <Divider />

            <Box>
              <Text size="xs" fw={600} mb="xs">
                Signed GDN / DO Paper
              </Text>
              {podOrder.pod_details?.signed_paper_img ? (
                <Image
                  src={podOrder.pod_details.signed_paper_img}
                  alt="Signed GDN Paper"
                  mah={260}
                  fit="contain"
                  radius="sm"
                />
              ) : (
                <Text size="xs" c="dimmed">
                  No signed paper uploaded yet (will be synced from Driver App).
                </Text>
              )}
            </Box>

            {Array.isArray(podOrder.pod_details?.supporting_images) &&
              podOrder.pod_details.supporting_images.length > 0 && (
                <Box>
                  <Text size="xs" fw={600} mb="xs">
                    Delivery Supporting Photos
                  </Text>
                  <Flex gap="sm" wrap="wrap">
                    {podOrder.pod_details.supporting_images.map((url, idx) => (
                      <Image
                        key={idx}
                        src={url}
                        alt={`Proof ${idx + 1}`}
                        w={140}
                        h={140}
                        fit="cover"
                        radius="sm"
                      />
                    ))}
                  </Flex>
                </Box>
              )}

            {Array.isArray(podOrder.pod_details?.discrepancies) &&
              podOrder.pod_details.discrepancies.length > 0 && (
                <Box>
                  <Text size="xs" fw={600} mb="xs" c="red">
                    Delivery Discrepancies
                  </Text>
                  <Table withTableBorder>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th>SKU</Table.Th>
                        <Table.Th>Ordered</Table.Th>
                        <Table.Th>Delivered</Table.Th>
                        <Table.Th>Remark</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {podOrder.pod_details.discrepancies.map((d, idx) => (
                        <Table.Tr key={idx}>
                          <Table.Td>
                            <Text size="xs" ff="monospace">
                              {d.sku}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{d.qty_ordered}</Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{d.qty_delivered}</Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{d.remark || "-"}</Text>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </Box>
              )}
          </Stack>
        )}
      </Modal>
      </>
      )}

      {/* Activity Logs Modal */}
      <Modal
        opened={Boolean(logsOrder)}
        onClose={() => setLogsOrder(null)}
        title={`Fulfillment Logs — ${logsOrder?.po_number || ""}`}
        size="md"
        centered
      >
        {logsOrder && (
          <Stack gap="sm">
            <Group gap="xs" wrap="wrap">
              <Button
                size="xs"
                variant="default"
                onClick={() => void openSingleDocument(logsOrder, "PO")}
              >
                PO
              </Button>
              {logsOrder.ref_document?.do_number && (
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => void openSingleDocument(logsOrder, "DO")}
                >
                  DO
                </Button>
              )}
              {logsOrder.ref_document?.gdn_number && (
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => void openSingleDocument(logsOrder, "GDN")}
                >
                  GDN
                </Button>
              )}
              {logsOrder.ref_document?.inv_number && (
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => void openSingleDocument(logsOrder, "INV")}
                >
                  INV
                </Button>
              )}
            </Group>
            <ScrollArea mah={420}>
              <Stack gap="sm">
                {logsModalQuery.isLoading && activeMfLogsList.length === 0 ? (
                  <Center py="md">
                    <Loader size="sm" />
                  </Center>
                ) : (
                  activeMfLogsList
                    .slice()
                    .reverse()
                    .map((entry, idx) => (
                    <Box
                      key={`${entry.timestamp}-${idx}`}
                      pb="xs"
                      style={{
                        borderBottom: "1px solid var(--mantine-color-default-border)",
                      }}
                    >
                      <Group justify="space-between" gap="xs">
                        <Text size="sm" fw={600}>
                          {entry.action}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {formatDateTimeDMY(entry.timestamp)}
                        </Text>
                      </Group>
                      <Text size="xs" c="dimmed">
                        By {entry.actionBy}
                      </Text>
                      {entry.remark && (
                        <Text size="xs" mt={4}>
                          {entry.remark}
                        </Text>
                      )}
                    </Box>
                  )))}
              </Stack>
            </ScrollArea>
          </Stack>
        )}
      </Modal>

      {/* Combined PDF Viewer Modal */}
      <PdfModule
        opened={Boolean(viewer)}
        onClose={closeViewer}
        title={viewer?.title || "Document Preview"}
        blobUrl={viewer?.blobUrl}
        loading={Boolean(viewer?.loading)}
        iframeTitle={viewer?.title}
      />

      {/* Re-Address Modal */}
      <Modal
        opened={Boolean(readdressOrder)}
        onClose={() => setReaddressOrder(null)}
        title={`Re-Address — ${readdressOrder?.po_number || readdressOrder?.doc_number || ""}`}
        size="md"
        centered
      >
        {readdressOrder && (
          <Stack gap="sm">
            <Select
              label="Select Saved Buyer Address"
              placeholder={
                readdressLoadingOptions
                  ? "Loading buyer addresses..."
                  : readdressSavedOptions.length > 0
                    ? "Choose saved outlet / warehouse..."
                    : "No saved addresses found (enter manually below)"
              }
              searchable
              clearable
              disabled={readdressLoadingOptions || readdressSavedOptions.length === 0}
              data={readdressSavedOptions.map((o) => ({ value: o.value, label: o.label }))}
              onChange={(val) => {
                if (!val) return;
                const found = readdressSavedOptions.find((o) => o.value === val);
                if (!found) return;
                setReaddressAddressId(found.value);
                if (found.chain_name) setReaddressChainName(found.chain_name);
                setReaddressLocationName(found.location_name);
                setReaddressDeliveryAddress(found.address);
                setReaddressPostalCode(found.postal_code);
                if (found.lat_lng) setReaddressLatLng(found.lat_lng);
              }}
            />
            <TextInput
              label="Chain Name"
              value={readdressChainName}
              onChange={(e) => setReaddressChainName(e.currentTarget.value)}
              placeholder="e.g. FairPrice"
            />
            <TextInput
              label="Location / Outlet Name"
              required
              value={readdressLocationName}
              onChange={(e) => setReaddressLocationName(e.currentTarget.value)}
              placeholder="e.g. Joo Koon Hub"
            />
            <TextInput
              label="Delivery Address"
              required
              value={readdressDeliveryAddress}
              onChange={(e) => setReaddressDeliveryAddress(e.currentTarget.value)}
              placeholder="Street address"
            />
            <TextInput
              label="Postal Code"
              value={readdressPostalCode}
              onChange={(e) => setReaddressPostalCode(e.currentTarget.value)}
              placeholder="6-digit postal code"
            />
            <Box>
              <Group justify="space-between" align="center" mb={4}>
                <Text size="sm" fw={500}>
                  Lat, Lng Coordinate
                </Text>
                <Button
                  size="compact-xs"
                  variant="light"
                  leftSection={<IconMapPin size={12} stroke={1.8} />}
                  loading={readdressFetchingPin}
                  onClick={() => void handleGetLocationPin()}
                >
                  Get Location Pin
                </Button>
              </Group>
              <TextInput
                value={readdressLatLng}
                onChange={(e) => setReaddressLatLng(e.currentTarget.value)}
                placeholder="e.g. 1.3268, 103.6791"
              />
            </Box>
            <Checkbox
              size="xs"
              label="Also save coordinate to Buyer Registry"
              checked={syncLatLngToRegistry}
              onChange={(e) => setSyncLatLngToRegistry(e.currentTarget.checked)}
            />
            <Group justify="flex-end" mt="xs">
              <Button variant="default" size="xs" onClick={() => setReaddressOrder(null)}>
                Cancel
              </Button>
              <Button
                size="xs"
                loading={updateFulfillmentMutation.isPending}
                disabled={!readdressLocationName.trim() || !readdressDeliveryAddress.trim()}
                onClick={() => {
                  updateFulfillmentMutation.mutate({
                    docNumber: readdressOrder.doc_number,
                    buyer_details: {
                      address_id: readdressAddressId.trim() || undefined,
                      chain_name: readdressChainName.trim(),
                      location_name: readdressLocationName.trim(),
                      delivery_address: readdressDeliveryAddress.trim(),
                      postal_code: readdressPostalCode.trim(),
                    },
                    lat_lng: readdressLatLng.trim(),
                    sync_to_buyer_registry: syncLatLngToRegistry,
                  });
                }}
              >
                Save Address
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Separate Non-Sales Order Delivery Edit Modal */}
      <Modal
        opened={Boolean(nonSalesEditRow)}
        onClose={() => setNonSalesEditRow(null)}
        title={`Edit Non-Sales Delivery — ${nonSalesEditRow?.do_number || ""}`}
        size="md"
        centered
      >
        {nonSalesEditRow && (
          <Stack gap="sm">
            <Stack gap={4}>
              <Text size="xs" fw={600}>
                Delivery Method
              </Text>
              <SegmentedControl
                size="xs"
                value={nsMethod}
                onChange={(v) => setNsMethod(v as "Company Delivery" | "Self-Pickup")}
                data={[
                  { label: "Company Delivery", value: "Company Delivery" },
                  { label: "Self-Pickup", value: "Self-Pickup" },
                ]}
              />
            </Stack>

            <Group grow>
              <TextInput
                label="Recipient Name"
                required
                value={nsRecipientName}
                onChange={(e) => setNsRecipientName(e.currentTarget.value)}
              />
              <TextInput
                label="Recipient Phone"
                value={nsRecipientPhone}
                onChange={(e) => setNsRecipientPhone(e.currentTarget.value)}
              />
            </Group>

            {nsMethod === "Company Delivery" && (
              <>
                <Textarea
                  label="Delivery Address"
                  required
                  rows={3}
                  value={nsDeliveryAddress}
                  onChange={(e) => setNsDeliveryAddress(e.currentTarget.value)}
                />
                <TextInput
                  label="Postal Code"
                  value={nsPostalCode}
                  onChange={(e) => setNsPostalCode(e.currentTarget.value)}
                />
                <Textarea
                  label="Delivery Instruction"
                  rows={2}
                  value={nsDeliveryInstruction}
                  onChange={(e) => setNsDeliveryInstruction(e.currentTarget.value)}
                />
              </>
            )}

            <Group justify="flex-end" mt="xs">
              <Button variant="default" size="xs" onClick={() => setNonSalesEditRow(null)}>
                Cancel
              </Button>
              <Button
                size="xs"
                loading={saveNonSalesReaddressMutation.isPending}
                onClick={() => saveNonSalesReaddressMutation.mutate()}
              >
                Save Delivery Details
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Paper>
  );
}

import { useMemo, useState } from "react";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import { ExpandableSearchInput } from "../../../../shared/components/ExpandableSearchInput";
import {
  UnifiedOrderFormModal,
  type UnifiedBuyerOption,
  type UnifiedOrderFormValue,
  type UnifiedProductOption,
} from "../../../../shared/components/UnifiedOrderFormModal";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebouncedValue } from "@mantine/hooks";
import {
  IconAlertTriangle,
  IconChevronDown,
  IconFileText,
  IconPlus,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Center,
  Divider,
  FileInput,
  Flex,
  Group,
  Loader,
  Menu,
  Modal,
  NumberInput,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  notifications,
} from "@/ui";
import {
  createReturnOrder,
  deleteReturnOrder,
  fetchAllBuyerLocations,
  fetchBuyerLocations,
  fetchBuyerPriceSheets,
  fetchBuyers,
  fetchCatalogProducts,
  fetchPagedBuyerListingItems,
  fetchReturnOrders,
  generateReturnCn,
  parseRtvPdf,
  quickRegisterBuyerListingItem,
  recordReturnGrtn,
  type OrderLineItem,
  type ReturnOrderRecord,
} from "@/lib/api";
import { getStoredUser } from "@/lib/session";
import { generateReturnPdfBlobUrl, type ReturnDocType } from "../../../../shared/lib/pdfGenerator";

type ReturnTabFilter = "Pending" | "Processing" | "Completed";
const RETURN_STATUS_TABS: ReturnTabFilter[] = ["Pending", "Processing", "Completed"];

function formatDateDMY(ms?: number | null): string {
  if (!ms) return "-";
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function toDateInputValue(ms?: number | null): string {
  const d = ms ? new Date(ms) : new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function fromDateInputValue(val: string): number {
  if (!val) return Date.now();
  const parsed = Date.parse(`${val}T00:00:00+08:00`);
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

export function ReturnOrdersPanel() {
  const queryClient = useQueryClient();
  const user = getStoredUser();
  const actionBy = user?.name || user?.email || "Operator";

  const [activeTab, setActiveTab] = useState<ReturnTabFilter>("Pending");
  const [search, setSearch] = useState("");
  const [debouncedSearch] = useDebouncedValue(search, 250);
  const [page, setPage] = useState(1);
  const [pageSizeStr, setPageSizeStr] = useState<string>("15");
  const pageSize = Number(pageSizeStr) || 15;

  // Upload RTV Modal state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [rtvBuyerId, setRtvBuyerId] = useState<string | null>(null);
  const [rtvAddressId, setRtvAddressId] = useState<string | null>(null);
  const [rtvFile, setRtvFile] = useState<File | null>(null);
  const [rtvNumber, setRtvNumber] = useState("");
  const [rtvDateStr, setRtvDateStr] = useState(() => toDateInputValue());
  const [rtvItems, setRtvItems] = useState<Array<OrderLineItem & { matched?: boolean }>>([]);
  const [isParsingRtv, setIsParsingRtv] = useState(false);
  const [registeringRtvIdx, setRegisteringRtvIdx] = useState<number | null>(null);

  // Unified RTV Modal state (Upload RTV Pre-filled & Create Custom Return)
  const [unifiedRtvOpen, setUnifiedRtvOpen] = useState(false);
  const [unifiedRtvMode, setUnifiedRtvMode] = useState<"upload" | "custom">("custom");
  const [unifiedActiveBuyerId, setUnifiedActiveBuyerId] = useState<string>("");
  const [unifiedRtvInitialValue, setUnifiedRtvInitialValue] = useState<
    Partial<UnifiedOrderFormValue> | undefined
  >(undefined);

  // PDF Blob Viewer state (matching Purchase Orders)
  const [viewer, setViewer] = useState<{
    order: ReturnOrderRecord;
    docType: ReturnDocType;
    blobUrl: string | null;
  } | null>(null);

  const closeViewer = () => {
    if (viewer?.blobUrl) {
      URL.revokeObjectURL(viewer.blobUrl);
    }
    setViewer(null);
  };

  const openReturnDocument = async (order: ReturnOrderRecord, docType: ReturnDocType) => {
    if (viewer?.blobUrl) {
      URL.revokeObjectURL(viewer.blobUrl);
    }
    const isGenerated =
      docType === "RTV"
        ? true
        : docType === "GRTN"
          ? Boolean(order.ref_document?.grtn_number)
          : Boolean(order.ref_document?.cn_number);

    if (!isGenerated) {
      setViewer({ order, docType, blobUrl: null });
      return;
    }

    try {
      const blobUrl = await generateReturnPdfBlobUrl(order, docType);
      setViewer({ order, docType, blobUrl });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "PDF Generation Failed",
        message: err instanceof Error ? err.message : "Failed to generate PDF",
      });
    }
  };

  // Record GRTN Modal state
  const [grtnModalOrder, setGrtnModalOrder] = useState<ReturnOrderRecord | null>(null);
  const [grtnNumberInput, setGrtnNumberInput] = useState("");
  const [grtnDateStr, setGrtnDateStr] = useState(() => toDateInputValue());
  const [grtnItemsDraft, setGrtnItemsDraft] = useState<OrderLineItem[]>([]);

  // Generate CN Modal state
  const [cnModalOrder, setCnModalOrder] = useState<ReturnOrderRecord | null>(null);
  const [cnNumberInput, setCnNumberInput] = useState("");
  const [cnDateStr, setCnDateStr] = useState(() => toDateInputValue());
  const [cnTaxType, setCnTaxType] = useState<"SR9" | "SR9i" | "ZR">("SR9");
  const [cnBillingAddress, setCnBillingAddress] = useState("");
  const [cnItemsDraft, setCnItemsDraft] = useState<OrderLineItem[]>([]);

  // Delete confirm modal
  const [deleteTarget, setDeleteTarget] = useState<ReturnOrderRecord | null>(null);

  const returnOrdersQuery = useQuery({
    queryKey: ["return-orders", activeTab, debouncedSearch, page, pageSize],
    queryFn: () =>
      fetchReturnOrders({
        status: activeTab,
        search: debouncedSearch || undefined,
        page,
        limit: pageSize,
      }),
    placeholderData: keepPreviousData,
  });

  const buyersQuery = useQuery({
    queryKey: ["buyers-list"],
    queryFn: () => fetchBuyers(),
  });

  const buyerLocationsQuery = useQuery({
    queryKey: ["buyer-locations", rtvBuyerId],
    queryFn: () => fetchBuyerLocations(rtvBuyerId!),
    enabled: Boolean(rtvBuyerId),
  });

  const catalogQuery = useQuery({
    queryKey: ["catalog-products"],
    queryFn: () => fetchCatalogProducts(),
  });

  const catalogProducts = catalogQuery.data?.products || [];
  const catalogOptions = useMemo(
    () =>
      catalogProducts.map((p) => ({
        value: p.sku,
        label: `${p.sku} — ${p.product_name}`,
      })),
    [catalogProducts]
  );

  const allBuyerLocationsQuery = useQuery({
    queryKey: ["buyer-locations", "all-unified-rtv"],
    queryFn: () => fetchAllBuyerLocations(),
    enabled: unifiedRtvOpen || uploadOpen,
    staleTime: 5 * 60_000,
  });

  const buyerSheetsQuery = useQuery({
    queryKey: ["buyer-price-sheets"],
    queryFn: fetchBuyerPriceSheets,
    staleTime: 30 * 60_000,
  });

  const unifiedBuyerSheetId = useMemo(() => {
    if (!unifiedActiveBuyerId) return null;
    const sheets = buyerSheetsQuery.data?.sheets || [];
    return sheets.find((s) => s.buyer_id === unifiedActiveBuyerId)?.id || null;
  }, [unifiedActiveBuyerId, buyerSheetsQuery.data]);

  const unifiedBuyerPriceItemsQuery = useQuery({
    queryKey: ["buyer-listing-items", "unified-rtv", unifiedBuyerSheetId],
    queryFn: () =>
      fetchPagedBuyerListingItems({
        sheetId: unifiedBuyerSheetId!,
        status: "Active",
        page: 1,
        limit: 500,
      }),
    enabled: Boolean(unifiedRtvOpen && unifiedBuyerSheetId),
    staleTime: 5 * 60_000,
  });

  const getUnifiedCatalogPrice = useMemo(() => {
    const priceMap = new Map<string, number>();
    for (const it of unifiedBuyerPriceItemsQuery.data?.items || []) {
      const k = String(it.product_sku || "").trim().toUpperCase();
      if (k && it.buyer_price !== null && it.buyer_price !== undefined) {
        priceMap.set(k, Number(it.buyer_price));
      }
    }
    return (_buyerId: string, sku: string): number | undefined => {
      const k = String(sku || "").trim().toUpperCase();
      return priceMap.has(k) ? priceMap.get(k) : undefined;
    };
  }, [unifiedBuyerPriceItemsQuery.data]);

  const activeBuyers = useMemo(
    () =>
      (buyersQuery.data?.buyers || []).filter(
        (b) => String(b.status || "").trim().toLowerCase() === "active"
      ),
    [buyersQuery.data]
  );

  const buyerOptions = useMemo(
    () =>
      activeBuyers.map((b) => ({
        value: b.id,
        label: b.company_code ? `${b.buyer_name} (${b.company_code})` : b.buyer_name,
      })),
    [activeBuyers]
  );

  const unifiedBuyers = useMemo<UnifiedBuyerOption[]>(() => {
    const allChains = allBuyerLocationsQuery.data?.chains || [];
    const allAddresses = allBuyerLocationsQuery.data?.addresses || [];
    return activeBuyers.map((b) => ({
      id: b.id,
      buyer_name: b.buyer_name,
      payment_terms_days: Number(b.payment_terms_days || 0),
      chains: allChains
        .filter((c) => c.buyer_id === b.id)
        .map((c) => ({ id: c.id, chain_name: c.chain_name })),
      addresses: allAddresses
        .filter((a) => a.buyer_id === b.id)
        .map((a) => ({
          id: a.id,
          address_type: a.address_type,
          chain_id: a.chain_id,
          location_name: a.location_name,
          full_address: a.address,
          postal_code: a.postal_code,
          is_default: b.default_billing_address_id === a.id,
        })),
    }));
  }, [activeBuyers, allBuyerLocationsQuery.data]);

  const unifiedCatalogProducts = useMemo<UnifiedProductOption[]>(() => {
    return catalogProducts.map((p) => {
      const m = String(p.pack_size || "").match(/(\d+)/);
      const packNum = m ? Math.max(1, Number(m[1])) : 1;
      return {
        sku: p.sku,
        product_name: p.product_name,
        packing: packNum,
        uom: p.uom || "EA",
      };
    });
  }, [catalogProducts]);

  const openCustomReturnModal = () => {
    setUnifiedRtvMode("custom");
    setUnifiedActiveBuyerId("");
    setUnifiedRtvInitialValue({
      po_number: "",
      order_date: toDateInputValue(),
      delivery_date: toDateInputValue(),
      account_key: "__CUSTOM__",
      chargeable: "C",
      payment_terms: "Cash Sales",
      items: [],
    });
    setUnifiedRtvOpen(true);
  };

  const selectedBuyer = useMemo(
    () => (buyersQuery.data?.buyers || []).find((b) => b.id === rtvBuyerId) || null,
    [buyersQuery.data, rtvBuyerId]
  );

  const addressOptions = useMemo(() => {
    const addrs = buyerLocationsQuery.data?.addresses || [];
    const chains = buyerLocationsQuery.data?.chains || [];
    const chainMap = new Map(chains.map((c) => [c.id, c.chain_name]));
    return addrs.map((a) => {
      const ch = a.chain_id ? chainMap.get(a.chain_id) : "";
      return {
        value: a.id,
        label: ch ? `${ch} — ${a.location_name}` : a.location_name,
      };
    });
  }, [buyerLocationsQuery.data]);

  const resetUploadModal = () => {
    setUploadOpen(false);
    setRtvBuyerId(null);
    setRtvAddressId(null);
    setRtvFile(null);
    setRtvNumber("");
    setRtvDateStr(toDateInputValue());
    setRtvItems([]);
  };

  const handleReadRtv = async (overrideFile?: File | null, overrideBuyerId?: string | null) => {
    const targetBuyerId = overrideBuyerId !== undefined ? overrideBuyerId : rtvBuyerId;
    const targetFile = overrideFile !== undefined ? overrideFile : rtvFile;
    if (!targetBuyerId) {
      notifications.show({ color: "red", title: "Buyer Required", message: "Select a buyer first." });
      return;
    }
    if (!targetFile) {
      notifications.show({ color: "red", title: "File Required", message: "Choose an RTV PDF or image." });
      return;
    }
    const targetBuyerName =
      (buyersQuery.data?.buyers || []).find((b) => b.id === targetBuyerId)?.buyer_name ||
      selectedBuyer?.buyer_name;
    setIsParsingRtv(true);
    try {
      const base64 = await fileToBase64(targetFile);
      const res = await parseRtvPdf({
        pdf: base64,
        mime_type: targetFile.type || "application/pdf",
        buyer_id: targetBuyerId,
        buyer_name: targetBuyerName,
      });
      const first = res.return_orders?.[0];
      if (!first) {
        notifications.show({
          color: "yellow",
          title: "No RTV Found",
          message: "Could not extract RTV details. You can fill them manually.",
        });
        return;
      }
      setRtvNumber(first.rtv_number || "");
      if (first.pickup_date) setRtvDateStr(first.pickup_date);
      if (first.matched_address_id) setRtvAddressId(first.matched_address_id);
      setRtvItems(first.items || []);

      const buyerObj = activeBuyers.find((b) => b.id === targetBuyerId);
      const allChains = allBuyerLocationsQuery.data?.chains || [];
      const allAddresses = allBuyerLocationsQuery.data?.addresses || [];
      const buyerChains = allChains.filter((c) => c.buyer_id === targetBuyerId);
      const buyerAddrs = allAddresses.filter((a) => a.buyer_id === targetBuyerId);
      const matchedAddr = first.matched_address_id
        ? buyerAddrs.find((a) => a.id === first.matched_address_id)
        : undefined;
      const matchedChain = matchedAddr?.chain_id
        ? buyerChains.find((c) => c.id === matchedAddr.chain_id)
        : buyerChains.length === 1
          ? buyerChains[0]
          : undefined;
      const billingAddr =
        buyerAddrs.find(
          (a) =>
            String(a.address_type || "").toLowerCase() === "billing" &&
            buyerObj?.default_billing_address_id === a.id
        ) ||
        buyerAddrs.find((a) => String(a.address_type || "").toLowerCase() === "billing");
      const termsDays = Number(buyerObj?.payment_terms_days || 0);
      const accountKey = buyerObj
        ? matchedChain
          ? `buyer:${buyerObj.id}:chain:${matchedChain.id}`
          : `buyer:${buyerObj.id}`
        : "__CUSTOM__";

      setUploadOpen(false);
      setUnifiedRtvMode("upload");
      setUnifiedActiveBuyerId(targetBuyerId);
      setUnifiedRtvInitialValue({
        po_number: first.rtv_number || "",
        order_date: first.pickup_date || toDateInputValue(),
        delivery_date: first.pickup_date || toDateInputValue(),
        account_key: accountKey,
        buyer_id: buyerObj?.id || "",
        chain_id: matchedChain?.id || "",
        chain_name: matchedChain?.chain_name || "",
        recipient_name: matchedChain?.chain_name || buyerObj?.buyer_name || "",
        address_id: matchedAddr?.id || "",
        location_name: matchedAddr?.location_name || "",
        delivery_address: matchedAddr?.address || "",
        postal_code: matchedAddr?.postal_code || "",
        chargeable: "C",
        bill_to: buyerObj?.buyer_name || "",
        billing_address: billingAddr?.address || "",
        payment_terms: termsDays > 0 ? `${termsDays} Days` : "Cash Sales",
        items: (first.items || []).map((it) => {
          const sku = String(it.sku || "").trim();
          return {
            sku,
            sku_mode: sku ? "catalog" : "custom",
            product_name: String(it.product_name || ""),
            qty: Math.max(1, Math.floor(Number(it.qty || 1))),
            packing: sku ? Math.max(1, Math.floor(Number(it.packing || 1))) : null,
            unit_price: Number(it.unit_price || 0),
            tax_type:
              it.tax_type === "ZR" ? "ZR" : it.tax_type === "SR9i" ? "SR9i" : "SR9",
            remarks: [],
            remark: String(it.remark || ""),
          };
        }),
      });
      setUnifiedRtvOpen(true);

      notifications.show({
        color: "green",
        title: "RTV Extracted",
        message: `Loaded ${first.rtv_number} (${first.items?.length || 0} item(s)).`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Read RTV Failed",
        message: err instanceof Error ? err.message : "Failed to parse RTV",
      });
    } finally {
      setIsParsingRtv(false);
    }
  };

  const createMutation = useMutation({
    mutationFn: createReturnOrder,
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["return-orders"] });
      notifications.show({
        color: "green",
        title: "RTV Created",
        message: `Return Order ${res.return_order.rtv_number} is now Pending.`,
      });
      setUnifiedRtvOpen(false);
      resetUploadModal();
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Create RTV Failed",
        message: err instanceof Error ? err.message : "Failed to create Return Order",
      });
    },
  });

  const grtnMutation = useMutation({
    mutationFn: (vars: {
      docNumber: string;
      grtn_number: string;
      grtn_date: number;
      grtn_items: OrderLineItem[];
    }) =>
      recordReturnGrtn(vars.docNumber, {
        grtn_number: vars.grtn_number,
        grtn_date: vars.grtn_date,
        grtn_items: vars.grtn_items,
        action_by: actionBy,
      }),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: ["return-orders"] });
      const prev = queryClient.getQueriesData<{ return_orders: ReturnOrderRecord[] }>({
        queryKey: ["return-orders"],
      });
      queryClient.setQueriesData<{ return_orders: ReturnOrderRecord[] }>(
        { queryKey: ["return-orders"] },
        (old) =>
          old && Array.isArray(old.return_orders)
            ? {
                ...old,
                return_orders: old.return_orders.map((o) =>
                  o.doc_number === vars.docNumber
                    ? {
                        ...o,
                        status: "Processing",
                        ref_document: {
                          ...(o.ref_document || {}),
                          grtn_number: vars.grtn_number,
                          grtn_date: vars.grtn_date,
                        },
                      }
                    : o
                ),
              }
            : old
      );
      setGrtnModalOrder(null);
      return { prev };
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["return-orders"] });
      notifications.show({
        color: "green",
        title: "GRTN Recorded",
        message: `${res.return_order.rtv_number} moved to Processing.`,
      });
    },
    onError: (err, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Generate GRTN Failed",
        message: err instanceof Error ? err.message : "Failed to generate GRTN",
      });
    },
  });

  const cnMutation = useMutation({
    mutationFn: (vars: {
      docNumber: string;
      cn_number: string;
      cn_date: number;
      tax_type: "SR9" | "SR9i" | "ZR";
      billing_address: string;
      items: OrderLineItem[];
    }) =>
      generateReturnCn(vars.docNumber, {
        cn_number: vars.cn_number,
        cn_date: vars.cn_date,
        tax_type: vars.tax_type,
        billing_address: vars.billing_address,
        items: vars.items,
        action_by: actionBy,
      }),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: ["return-orders"] });
      const prev = queryClient.getQueriesData<{ return_orders: ReturnOrderRecord[] }>({
        queryKey: ["return-orders"],
      });
      queryClient.setQueriesData<{ return_orders: ReturnOrderRecord[] }>(
        { queryKey: ["return-orders"] },
        (old) =>
          old && Array.isArray(old.return_orders)
            ? {
                ...old,
                return_orders: old.return_orders.map((o) =>
                  o.doc_number === vars.docNumber
                    ? {
                        ...o,
                        status: "Completed",
                        ref_document: {
                          ...(o.ref_document || {}),
                          cn_number: vars.cn_number,
                          cn_date: vars.cn_date,
                        },
                      }
                    : o
                ),
              }
            : old
      );
      setCnModalOrder(null);
      return { prev };
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["return-orders"] });
      notifications.show({
        color: "green",
        title: "Credit Note Generated",
        message: `${res.return_order.rtv_number} is now Completed (${res.return_order.ref_document?.cn_number}).`,
      });
    },
    onError: (err, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Generate CN Failed",
        message: err instanceof Error ? err.message : "Failed to generate CN",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: deleteReturnOrder,
    onMutate: async (docNumber) => {
      await queryClient.cancelQueries({ queryKey: ["return-orders"] });
      const prev = queryClient.getQueriesData<{ return_orders: ReturnOrderRecord[]; total?: number }>({
        queryKey: ["return-orders"],
      });
      queryClient.setQueriesData<{ return_orders: ReturnOrderRecord[]; total?: number }>(
        { queryKey: ["return-orders"] },
        (old) =>
          old && Array.isArray(old.return_orders)
            ? {
                ...old,
                return_orders: old.return_orders.filter((o) => o.doc_number !== docNumber),
              }
            : old
      );
      setDeleteTarget(null);
      return { prev };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["return-orders"] });
      notifications.show({ color: "green", title: "Deleted", message: "Return Order deleted." });
    },
    onError: (err, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Delete Failed",
        message: err instanceof Error ? err.message : "Failed to delete Return Order",
      });
    },
  });

  const openGrtnModal = (order: ReturnOrderRecord) => {
    setGrtnModalOrder(order);
    setGrtnNumberInput(order.ref_document?.grtn_number || `GRTN-${order.rtv_number}`);
    setGrtnDateStr(toDateInputValue(order.ref_document?.grtn_date || Date.now()));
    const baseItems =
      order.return_items?.grtn_items?.length > 0
        ? order.return_items.grtn_items
        : order.return_items?.rtv_items || [];
    setGrtnItemsDraft(baseItems.map((it) => ({ ...it })));
  };

  const openCnModal = (order: ReturnOrderRecord) => {
    setCnModalOrder(order);
    setCnNumberInput(order.ref_document?.cn_number || "");
    setCnDateStr(toDateInputValue(order.ref_document?.cn_date || Date.now()));
    setCnTaxType(order.final_cn?.tax_type || "SR9");
    setCnBillingAddress(order.buyer_details?.billing_address || "");
    const baseItems =
      order.final_cn?.items && order.final_cn.items.length > 0
        ? order.final_cn.items
        : order.return_items?.grtn_items?.length > 0
          ? order.return_items.grtn_items
          : order.return_items?.rtv_items || [];
    setCnItemsDraft(baseItems.map((it) => ({ ...it })));
  };

  const cnTotals = useMemo(() => {
    let taxable = 0;
    let zeroTax = 0;
    let tax = 0;
    for (const it of cnItemsDraft) {
      const amt = (Number(it.qty) || 0) * (Number(it.unit_price) || 0);
      const t = it.tax_type || cnTaxType;
      if (t === "ZR") {
        zeroTax += amt;
      } else if (t === "SR9i") {
        const base = amt / 1.09;
        taxable += base;
        tax += amt - base;
      } else {
        taxable += amt;
        tax += amt * 0.09;
      }
    }
    const subtotal = taxable + zeroTax;
    const total = subtotal + tax;
    return { subtotal, tax, total };
  }, [cnItemsDraft, cnTaxType]);

  const handleSubmitRtv = () => {
    if (!rtvBuyerId || !selectedBuyer) {
      notifications.show({ color: "red", title: "Buyer Required", message: "Select a buyer." });
      return;
    }
    if (!rtvNumber.trim()) {
      notifications.show({ color: "red", title: "RTV Number Required", message: "Enter RTV Number." });
      return;
    }
    const addr = (buyerLocationsQuery.data?.addresses || []).find((a) => a.id === rtvAddressId);
    const chain = (buyerLocationsQuery.data?.chains || []).find((c) => c.id === addr?.chain_id);
    const dateMs = fromDateInputValue(rtvDateStr);

    createMutation.mutate({
      rtv_number: rtvNumber.trim(),
      create_date: dateMs,
      pickup_date: dateMs,
      buyer_details: {
        buyer_id: selectedBuyer.id,
        address_id: addr?.id || undefined,
        buyer_code: selectedBuyer.company_code,
        buyer_name: selectedBuyer.buyer_name,
        chain_name: chain?.chain_name || "",
        location_name: addr?.location_name || "",
        delivery_address: addr?.address || "",
        postal_code: addr?.postal_code || "",
      },
      rtv_items: rtvItems,
      created_by: actionBy,
    });
  };

  const returnOrders = returnOrdersQuery.data?.return_orders || [];
  const totalPages = returnOrdersQuery.data?.total_pages || 1;

  return (
    <>
      <Stack flex={1} mih={0} p="md" gap="md">
        <Group justify="space-between" align="center" wrap="wrap">
          <Tabs
            value={activeTab}
            onChange={(val) => {
              setActiveTab((val as ReturnTabFilter) || "Pending");
              setPage(1);
            }}
          >
            <Tabs.List>
              {RETURN_STATUS_TABS.map((tab) => (
                <Tabs.Tab key={tab} value={tab}>
                  {tab}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs>

          <Group gap="xs" wrap="nowrap">
            <Group gap={0} wrap="nowrap">
              <Button
                size="xs"
                h={36}
                leftSection={<IconUpload size={14} stroke={1.6} />}
                style={{
                  borderTopRightRadius: 0,
                  borderBottomRightRadius: 0,
                }}
                onClick={() => setUploadOpen(true)}
              >
                Upload RTV
              </Button>
              <Menu position="bottom-end" withinPortal>
                <Menu.Target>
                  <ActionIcon
                    size={36}
                    variant="filled"
                    aria-label="Upload RTV and custom return actions"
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
                  <Menu.Item onClick={openCustomReturnModal}>
                    Create Custom Return
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            </Group>
            <ExpandableSearchInput
              value={search}
              onChange={(e) => {
                setSearch(e.currentTarget.value);
                setPage(1);
              }}
            />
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
          <Table verticalSpacing="xs" style={{ tableLayout: "fixed", width: "100%" }}>
            <Table.Thead bg="var(--mantine-color-body)">
              <Table.Tr>
                <Table.Th w={160}>Return Order</Table.Th>
                <Table.Th w={115}>Date</Table.Th>
                <Table.Th>Buyer</Table.Th>
                <Table.Th>Collect From</Table.Th>
                <Table.Th w={125}>Collection Date</Table.Th>
                <Table.Th w={150}>Ref Document</Table.Th>
                <Table.Th w={175}>Action</Table.Th>
              </Table.Tr>
            </Table.Thead>
          </Table>

          {returnOrdersQuery.isLoading ? (
            <Center flex={1}>
              <Loader size="sm" />
            </Center>
          ) : returnOrders.length === 0 ? (
            <Center flex={1}>
              <Text size="sm" c="dimmed">
                No Return Order Found
              </Text>
            </Center>
          ) : (
            <ScrollArea flex={1}>
              <Table
                striped
                highlightOnHover
                verticalSpacing="xs"
                style={{ tableLayout: "fixed", width: "100%" }}
              >
                <Table.Tbody>
                  {returnOrders.map((ro) => {
                    const hasGrtn = Boolean(ro.ref_document?.grtn_number);
                    const hasCn = Boolean(ro.ref_document?.cn_number);
                    return (
                      <Table.Tr key={ro.doc_number}>
                        <Table.Td w={160}>
                          <Anchor
                            component="button"
                            type="button"
                            underline="never"
                            size="xs"
                            fw={700}
                            onClick={() => void openReturnDocument(ro, "RTV")}
                          >
                            {ro.rtv_number}
                          </Anchor>
                        </Table.Td>
                        <Table.Td w={115}>
                          <Text size="xs">{formatDateDMY(ro.create_date)}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" truncate>
                            {ro.buyer_details?.buyer_name || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" truncate>
                            {ro.buyer_details?.location_name || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td w={125}>
                          <Text
                            size="xs"
                            fw={ro.pod_details?.picked_up_at ? 600 : undefined}
                            c={ro.pod_details?.picked_up_at ? "teal" : undefined}
                          >
                            {formatDateDMY(ro.pod_details?.picked_up_at || ro.pickup_date)}
                          </Text>
                        </Table.Td>
                        <Table.Td w={150}>
                          {hasGrtn || hasCn ? (
                            <Group gap="sm">
                              {hasGrtn && (
                                <Anchor
                                  component="button"
                                  type="button"
                                  underline="never"
                                  size="xs"
                                  fw={600}
                                  onClick={() => void openReturnDocument(ro, "GRTN")}
                                >
                                  GRTN
                                </Anchor>
                              )}
                              {hasCn && (
                                <Anchor
                                  component="button"
                                  type="button"
                                  underline="never"
                                  size="xs"
                                  fw={600}
                                  onClick={() => void openReturnDocument(ro, "CN")}
                                >
                                  CN
                                </Anchor>
                              )}
                            </Group>
                          ) : (
                            <Text size="xs" c="dimmed">
                              -
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td w={175}>
                          <Group gap={0} wrap="nowrap">
                            <Button
                              size="xs"
                              variant="default"
                              style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
                              onClick={() => void openReturnDocument(ro, "RTV")}
                            >
                              Preview
                            </Button>
                            <Menu position="bottom-end" withinPortal>
                              <Menu.Target>
                                <ActionIcon
                                  size={30}
                                  variant="default"
                                  aria-label="Return order actions"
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
                                <Menu.Item
                                  leftSection={<IconFileText size={14} stroke={1.6} />}
                                  onClick={() => openGrtnModal(ro)}
                                >
                                  {hasGrtn ? "Edit GRTN" : "Generate GRTN"}
                                </Menu.Item>
                                {hasGrtn && (
                                  <Menu.Item
                                    leftSection={<IconFileText size={14} stroke={1.6} />}
                                    onClick={() => openCnModal(ro)}
                                  >
                                    {hasCn ? "Edit CN" : "Generate CN"}
                                  </Menu.Item>
                                )}
                                {ro.status !== "Completed" && (
                                  <>
                                    <Menu.Divider />
                                    <Menu.Item
                                      color="red"
                                      leftSection={<IconTrash size={14} stroke={1.6} />}
                                      onClick={() => setDeleteTarget(ro)}
                                    >
                                      Delete
                                    </Menu.Item>
                                  </>
                                )}
                              </Menu.Dropdown>
                            </Menu>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}

          <TablePaginationFooter
            page={page}
            totalPages={totalPages}
            pageSize={pageSizeStr}
            onPageChange={setPage}
            onPageSizeChange={(val) => {
              setPageSizeStr(val);
              setPage(1);
            }}
            totalCount={returnOrdersQuery.data?.total ?? 0}
            countLabel={activeTab === "Completed" ? "Returns Completed" : `Returns ${activeTab}`}
          />
        </Box>
      </Stack>

      {/* Upload RTV Modal (Compact Centered — parses file then loads into UnifiedOrderFormModal) */}
      <Modal
        opened={uploadOpen}
        onClose={() => {
          if (!isParsingRtv) resetUploadModal();
        }}
        title="Upload RTV"
        size="sm"
        centered
      >
        <Stack gap="md">
          <Select
            label="Select Buyer"
            placeholder="Choose buyer..."
            searchable
            nothingFoundMessage="No buyer found"
            required
            data={buyerOptions}
            value={rtvBuyerId}
            onChange={(val) => setRtvBuyerId(val)}
          />

          <FileInput
            label="Select File to Upload"
            placeholder="Select PDF or image..."
            required
            accept="application/pdf,image/*"
            leftSection={<IconUpload size={16} stroke={1.6} />}
            value={rtvFile}
            onChange={(file) => setRtvFile(file)}
          />

          <Group justify="flex-end" gap="xs" mt="xs">
            <Button
              variant="default"
              disabled={isParsingRtv}
              onClick={resetUploadModal}
            >
              Cancel
            </Button>
            <Button
              loading={isParsingRtv}
              disabled={!rtvBuyerId || !rtvFile}
              onClick={() => void handleReadRtv()}
            >
              Continue
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Unified Return Order Modal (Upload RTV Pre-filled & Create Custom Return) */}
      <UnifiedOrderFormModal
        opened={unifiedRtvOpen}
        onClose={() => {
          if (createMutation.isPending) return;
          setUnifiedRtvOpen(false);
          if (unifiedRtvMode === "upload") {
            resetUploadModal();
          }
        }}
        title={unifiedRtvMode === "upload" ? "Upload RTV" : "Create Custom Return"}
        submitLabel="Create Return Order"
        submitLoading={createMutation.isPending}
        showPoFields
        poNumberLabel="RTV Number"
        orderDateLabel="RTV Date"
        initialValue={unifiedRtvInitialValue}
        buyers={unifiedBuyers}
        catalogProducts={unifiedCatalogProducts}
        getCatalogPrice={getUnifiedCatalogPrice}
        onBuyerChange={(buyerId) => setUnifiedActiveBuyerId(buyerId)}
        onSubmit={(val) => {
          const activeBuyer = val.buyer_id
            ? activeBuyers.find((b) => b.id === val.buyer_id)
            : undefined;
          const isCustom = !activeBuyer;
          const createMs = fromDateInputValue(val.order_date);
          const pickupMs = fromDateInputValue(val.delivery_date || val.order_date);
          const rtvNum = val.po_number.trim() || `RTV-${Date.now()}`;

          createMutation.mutate({
            rtv_number: rtvNum,
            create_date: createMs,
            pickup_date: pickupMs,
            buyer_details: {
              buyer_id: activeBuyer?.id,
              address_id: val.address_id || undefined,
              buyer_code: activeBuyer?.company_code || "",
              buyer_name: isCustom
                ? val.recipient_name.trim()
                : String(
                    activeBuyer?.company_details?.company_name || activeBuyer?.buyer_name || ""
                  ).trim(),
              chain_name: val.chain_name || (isCustom ? "Direct Consumer" : ""),
              location_name: val.location_name || "",
              delivery_address: val.delivery_address.trim(),
              postal_code: val.postal_code.trim(),
            },
            rtv_items: val.items.map((it) => ({
              sku: it.sku,
              product_name: it.product_name,
              uom: "EA",
              packing: it.packing ?? undefined,
              qty: it.qty,
              unit_price: it.unit_price,
              tax_type: it.tax_type,
              remark: it.remark || undefined,
              remarks: it.remarks.length > 0 ? it.remarks : undefined,
            })),
            created_by: actionBy,
          });
        }}
      />

      {/* Generate GRTN Modal */}
      <Modal
        opened={Boolean(grtnModalOrder)}
        onClose={() => setGrtnModalOrder(null)}
        title={`Generate GRTN — ${grtnModalOrder?.rtv_number || ""}`}
        size="xl"
      >
        <Stack gap="sm">
          <Group grow>
            <TextInput
              label="GRTN Number"
              value={grtnNumberInput}
              onChange={(e) => setGrtnNumberInput(e.currentTarget.value)}
              required
            />
            <TextInput
              label="GRTN Date"
              type="date"
              value={grtnDateStr}
              onChange={(e) => setGrtnDateStr(e.currentTarget.value)}
            />
          </Group>

          <ScrollArea mah={300}>
            <Table withTableBorder>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={110}>SKU</Table.Th>
                  <Table.Th>Product Name</Table.Th>
                  <Table.Th w={90}>Qty</Table.Th>
                  <Table.Th w={80}>UOM</Table.Th>
                  <Table.Th w={100}>Unit Price</Table.Th>
                  <Table.Th w={50}></Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {grtnItemsDraft.map((it, idx) => (
                  <Table.Tr key={idx}>
                    <Table.Td>
                      <TextInput
                        size="xs"
                        value={it.sku}
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setGrtnItemsDraft((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, sku: v } : row))
                          );
                        }}
                      />
                    </Table.Td>
                    <Table.Td>
                      <TextInput
                        size="xs"
                        value={it.product_name}
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setGrtnItemsDraft((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, product_name: v } : row))
                          );
                        }}
                      />
                    </Table.Td>
                    <Table.Td>
                      <NumberInput
                        size="xs"
                        min={0}
                        value={it.qty}
                        onChange={(val) => {
                          const n = Number(val) || 0;
                          setGrtnItemsDraft((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, qty: n } : row))
                          );
                        }}
                      />
                    </Table.Td>
                    <Table.Td>
                      <TextInput
                        size="xs"
                        value={it.uom}
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setGrtnItemsDraft((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, uom: v } : row))
                          );
                        }}
                      />
                    </Table.Td>
                    <Table.Td>
                      <NumberInput
                        size="xs"
                        min={0}
                        decimalScale={2}
                        value={it.unit_price}
                        onChange={(val) => {
                          const n = Number(val) || 0;
                          setGrtnItemsDraft((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, unit_price: n } : row))
                          );
                        }}
                      />
                    </Table.Td>
                    <Table.Td>
                      <ActionIcon
                        size="sm"
                        color="red"
                        variant="subtle"
                        onClick={() =>
                          setGrtnItemsDraft((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <IconTrash size={14} />
                      </ActionIcon>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>

          <Group justify="space-between">
            <Button
              size="xs"
              variant="default"
              leftSection={<IconPlus size={14} />}
              onClick={() =>
                setGrtnItemsDraft((prev) => [
                  ...prev,
                  { sku: "", product_name: "", uom: "PCS", unit_price: 0, qty: 1 },
                ])
              }
            >
              Add Collected Item
            </Button>
            <Group gap="xs">
              <Button variant="default" onClick={() => setGrtnModalOrder(null)}>
                Cancel
              </Button>
              <Button
                loading={grtnMutation.isPending}
                onClick={() => {
                  if (!grtnModalOrder) return;
                  grtnMutation.mutate({
                    docNumber: grtnModalOrder.doc_number,
                    grtn_number: grtnNumberInput.trim(),
                    grtn_date: fromDateInputValue(grtnDateStr),
                    grtn_items: grtnItemsDraft,
                  });
                }}
              >
                Generate GRTN
              </Button>
            </Group>
          </Group>
        </Stack>
      </Modal>

      {/* Generate CN Modal (Million CN Number + GRTN items -> Completed) */}
      <Modal
        opened={Boolean(cnModalOrder)}
        onClose={() => setCnModalOrder(null)}
        title={`Generate Credit Note (CN) — ${cnModalOrder?.rtv_number || ""}`}
        size="xl"
      >
        <Stack gap="sm">
          <Group grow>
            <TextInput
              label="Million CN Number"
              placeholder="Enter CN Number from Million"
              value={cnNumberInput}
              onChange={(e) => setCnNumberInput(e.currentTarget.value)}
              required
            />
            <TextInput
              label="CN Date"
              type="date"
              value={cnDateStr}
              onChange={(e) => setCnDateStr(e.currentTarget.value)}
            />
            <Select
              label="Tax Type"
              data={[
                { value: "SR9", label: "SR9 (9% Exclusive)" },
                { value: "SR9i", label: "SR9i (9% Inclusive)" },
                { value: "ZR", label: "ZR (Zero Rated)" },
              ]}
              value={cnTaxType}
              onChange={(v) => setCnTaxType((v as "SR9" | "SR9i" | "ZR") || "SR9")}
            />
          </Group>

          <Textarea
            label="Billing Address"
            minRows={2}
            value={cnBillingAddress}
            onChange={(e) => setCnBillingAddress(e.currentTarget.value)}
          />

          <Divider label="Items from GRTN (Product In / Amount Out)" />

          <ScrollArea mah={260}>
            <Table withTableBorder>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={110}>SKU</Table.Th>
                  <Table.Th>Product Name</Table.Th>
                  <Table.Th w={85}>Qty</Table.Th>
                  <Table.Th w={75}>UOM</Table.Th>
                  <Table.Th w={105}>Unit Price</Table.Th>
                  <Table.Th w={100} ta="right">
                    Amount
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {cnItemsDraft.map((it, idx) => (
                  <Table.Tr key={idx}>
                    <Table.Td>
                      <Text size="xs" ff="monospace">
                        {it.sku || "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{it.product_name}</Text>
                    </Table.Td>
                    <Table.Td>
                      <NumberInput
                        size="xs"
                        min={0}
                        value={it.qty}
                        onChange={(val) => {
                          const n = Number(val) || 0;
                          setCnItemsDraft((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, qty: n } : row))
                          );
                        }}
                      />
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{it.uom}</Text>
                    </Table.Td>
                    <Table.Td>
                      <NumberInput
                        size="xs"
                        min={0}
                        decimalScale={2}
                        value={it.unit_price}
                        onChange={(val) => {
                          const n = Number(val) || 0;
                          setCnItemsDraft((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, unit_price: n } : row))
                          );
                        }}
                      />
                    </Table.Td>
                    <Table.Td ta="right">
                      <Text size="xs" fw={600}>
                        -${((Number(it.qty) || 0) * (Number(it.unit_price) || 0)).toFixed(2)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>

          <Group justify="space-between" align="center">
            <Group gap="lg">
              <Text size="xs">Subtotal: -${cnTotals.subtotal.toFixed(2)}</Text>
              <Text size="xs">GST: -${cnTotals.tax.toFixed(2)}</Text>
              <Text size="sm" fw={700} c="red">
                Total Credit: -${cnTotals.total.toFixed(2)}
              </Text>
            </Group>
            <Group gap="xs">
              <Button variant="default" onClick={() => setCnModalOrder(null)}>
                Cancel
              </Button>
              <Button
                loading={cnMutation.isPending}
                onClick={() => {
                  if (!cnModalOrder) return;
                  cnMutation.mutate({
                    docNumber: cnModalOrder.doc_number,
                    cn_number: cnNumberInput.trim(),
                    cn_date: fromDateInputValue(cnDateStr),
                    tax_type: cnTaxType,
                    billing_address: cnBillingAddress.trim(),
                    items: cnItemsDraft,
                  });
                }}
              >
                Generate CN
              </Button>
            </Group>
          </Group>
        </Stack>
      </Modal>

      {/* PDF Blob Viewer Modal */}
      <PdfModule
        opened={Boolean(viewer)}
        onClose={closeViewer}
        blobUrl={viewer?.blobUrl}
        iframeTitle={viewer ? `${viewer.order.rtv_number} ${viewer.docType}` : "Document Preview"}
        tabs={[
          { value: "RTV", label: "Return Order" },
          { value: "GRTN", label: "Goods Return Note" },
          { value: "CN", label: "Credit Note" },
        ]}
        activeTab={viewer?.docType}
        onTabChange={(val) => {
          if (viewer) void openReturnDocument(viewer.order, val as ReturnDocType);
        }}
        emptyTitle={
          viewer?.docType === "GRTN"
            ? "Goods Return Note Not Generated Yet"
            : "Credit Note Not Generated Yet"
        }
        emptyDescription={
          viewer?.docType === "GRTN"
            ? "Generate the GRTN first to preview this document."
            : "Generate the Credit Note first to preview this document."
        }
        emptyAction={
          viewer?.docType === "GRTN" ? (
            <Button
              size="xs"
              mt="xs"
              onClick={() => {
                const target = viewer.order;
                closeViewer();
                openGrtnModal(target);
              }}
            >
              Generate GRTN
            </Button>
          ) : viewer?.order.ref_document?.grtn_number ? (
            <Button
              size="xs"
              mt="xs"
              onClick={() => {
                const target = viewer.order;
                closeViewer();
                openCnModal(target);
              }}
            >
              Generate CN
            </Button>
          ) : null
        }
      />

      {/* Delete Confirmation Modal */}
      <Modal
        opened={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Return Order"
        size="sm"
      >
        <Stack gap="md">
          <Text size="sm">
            Delete Return Order <strong>{deleteTarget?.rtv_number}</strong>?
          </Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={deleteMutation.isPending}
              onClick={() => {
                if (deleteTarget) deleteMutation.mutate(deleteTarget.doc_number);
              }}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

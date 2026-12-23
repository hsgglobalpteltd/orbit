import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconPlus, IconSearch, IconTrash, IconUpload } from "@tabler/icons-react";
import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Center,
  Group,
  Image,
  Loader,
  Menu,
  Modal,
  NumberInput,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
  notifications,
} from "@/ui";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { DataTable } from "../../../../shared/components/DataTable";
import { ExpandableSearchInput } from "../../../../shared/components/ExpandableSearchInput";
import { ConfirmModal } from "../../../../shared/components/ConfirmModal";
import {
  UnifiedOrderFormModal,
  type UnifiedBuyerOption,
  type UnifiedOrderFormValue,
  type UnifiedProductOption,
  type UnifiedVendorGoodOption,
} from "../../../../shared/components/UnifiedOrderFormModal";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import { ConsignmentScanSalesPanel } from "./ConsignmentScanSalesPage";
import {
  buildConsignmentOrderPdfBlobUrl,
  generateB2BPdfBlobUrl,
  generateReturnPdfBlobUrl,
} from "../../../../shared/lib/pdfGenerator";
import {
  addConsignmentOrderNote,
  createConsignmentOrder,
  deleteConsignmentOrder,
  fetchAllBuyerLocations,
  fetchBuyerLocations,
  fetchBuyers,
  fetchConsignmentGoods,
  fetchConsignmentInventory,
  fetchConsignmentOrders,
  fetchSuppliers,
  generateConsignmentGdn,
  revokeConsignmentDo,
  revokeConsignmentGdn,
  sendConsignmentOrderToMf,
  updateConsignmentOrder,
  type ConsignmentOrderRecord,
  type OrderRecord,
  type ReturnOrderRecord,
} from "@/lib/api";

function formatOrderDateDdMmYyyy(raw: string | undefined, fallbackTs: number): string {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    const [y, m, d] = raw.trim().split("-");
    return `${d}/${m}/${y}`;
  }
  const num = Number(raw);
  const dt = new Date(Number.isFinite(num) && num > 1000000000 ? num : fallbackTs);
  if (Number.isNaN(dt.getTime())) return "-";
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${dt.getFullYear()}`;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.readAsDataURL(file);
  });
}

interface DraftOrderItem {
  sku: string;
  barcode?: string;
  product_name: string;
  uom: string;
  qty: number;
  packing: number;
  remark: string;
  unit_price?: number;
}

const EMPTY_ORDER_ITEM = (): DraftOrderItem => ({
  sku: "",
  barcode: "",
  product_name: "",
  uom: "EA",
  qty: 1,
  packing: 1,
  remark: "",
  unit_price: 0,
});

export function ConsignmentOrdersPage() {
  const queryClient = useQueryClient();
  const [parentTab, setParentTab] = useState<"orders" | "scan-sales">("orders");
  const [statusTab, setStatusTab] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const [createType, setCreateType] = useState<"CO" | "COR" | null>(null);
  const [editingOrder, setEditingOrder] = useState<ConsignmentOrderRecord | null>(null);
  const [formSupplierId, setFormSupplierId] = useState<string>("HSG");
  const [formBuyerId, setFormBuyerId] = useState<string | null>(null);
  const [formOutletId, setFormOutletId] = useState<string | null>(null);
  const [formDate, setFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formRemark, setFormRemark] = useState("");
  const [formItems, setFormItems] = useState<DraftOrderItem[]>([EMPTY_ORDER_ITEM()]);

  const [logsTarget, setLogsTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [proofTarget, setProofTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [gdnTarget, setGdnTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [gdnProofImages, setGdnProofImages] = useState<string[]>([]);
  const [revokeTarget, setRevokeTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [revokeDoTarget, setRevokeDoTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [addNoteTarget, setAddNoteTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [addNoteText, setAddNoteText] = useState("");
  const [viewNoteTarget, setViewNoteTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [inspectInvTarget, setInspectInvTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [pdfModal, setPdfModal] = useState<{
    open: boolean;
    title: string;
    url: string | null;
    loading: boolean;
  }>({ open: false, title: "", url: null, loading: false });
  const [deleteTarget, setDeleteTarget] = useState<ConsignmentOrderRecord | null>(null);

  const ordersQuery = useQuery({
    queryKey: ["consignment-orders"],
    queryFn: () => fetchConsignmentOrders(),
  });

  const storeInventoryQuery = useQuery({
    queryKey: [
      "consignment-inventory",
      inspectInvTarget?.buyer_id,
      inspectInvTarget?.outlet_id,
    ],
    queryFn: () => fetchConsignmentInventory(inspectInvTarget?.buyer_id),
    enabled: Boolean(inspectInvTarget),
  });

  // Lazy-load modal reference data only when Create Delivery/Return modal is open
  const goodsQuery = useQuery({
    queryKey: ["consignment-goods"],
    queryFn: () => fetchConsignmentGoods(),
    enabled: Boolean(createType),
    staleTime: 5 * 60_000,
  });
  const suppliersQuery = useQuery({
    queryKey: ["suppliers-all"],
    queryFn: fetchSuppliers,
    enabled: Boolean(createType),
    staleTime: 5 * 60_000,
  });
  const buyersQuery = useQuery({
    queryKey: ["buyers"],
    queryFn: fetchBuyers,
    enabled: Boolean(createType),
    staleTime: 5 * 60_000,
  });
  const buyerLocationsQuery = useQuery({
    queryKey: ["buyer-locations", formBuyerId],
    queryFn: () => fetchBuyerLocations(formBuyerId!),
    enabled: Boolean(createType && formBuyerId),
    staleTime: 5 * 60_000,
  });

  const supplierOptions = useMemo(
    () => [
      { value: "HSG", label: "HSG Global Pte Ltd" },
      ...(suppliersQuery.data?.suppliers || [])
        .filter((s) => s.on_consignment)
        .map((s) => ({ value: s.id, label: s.supplier_name })),
    ],
    [suppliersQuery.data]
  );

  const availableGoods = useMemo(
    () =>
      !formBuyerId
        ? []
        : (goodsQuery.data?.goods || []).filter(
            (g) => g.supplier_id === formSupplierId && g.buyer_id === formBuyerId
          ),
    [goodsQuery.data, formSupplierId, formBuyerId]
  );

  const buyerOptions = useMemo(() => {
    const buyerIds = new Set(
      (goodsQuery.data?.goods || [])
        .filter((g) => g.supplier_id === formSupplierId)
        .map((g) => g.buyer_id)
    );
    const buyers = (buyersQuery.data?.buyers || []).filter((b) =>
      Boolean(b.vendor_code_consignment?.trim())
    );
    const matched = buyers.filter((b) => buyerIds.has(b.id));
    return (matched.length > 0 ? matched : buyers).map((b) => ({
      value: b.id,
      label: b.buyer_name,
    }));
  }, [goodsQuery.data, buyersQuery.data, formSupplierId]);

  const buyerAddresses = buyerLocationsQuery.data?.addresses || [];
  const outletOptions = useMemo(
    () =>
      buyerAddresses.map((a) => ({
        value: a.id,
        label: `${a.location_name}${a.postal_code ? ` (${a.postal_code})` : ""}`,
      })),
    [buyerAddresses]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (ordersQuery.data?.orders || []).filter((o) => {
      if (statusTab === "Pending" && o.status !== "Pending") return false;
      if (statusTab === "CO" && o.order_type !== "CO") return false;
      if (statusTab === "COR" && o.order_type !== "COR") return false;
      if (q) {
        const hay = `${o.doc_number} ${o.supplier_name || ""} ${o.buyer_name} ${o.outlet_name} ${o.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ordersQuery.data, statusTab, search]);

  const paginated = useMemo(
    () => filtered.slice((page - 1) * pageSize, page * pageSize),
    [filtered, page, pageSize]
  );

  const openCreateModal = (type: "CO" | "COR") => {
    setEditingOrder(null);
    setCreateType(type);
    setFormSupplierId("HSG");
    setFormBuyerId(null);
    setFormOutletId(null);
    setFormDate(new Date().toISOString().slice(0, 10));
    setFormRemark("");
    setFormItems([EMPTY_ORDER_ITEM()]);
  };

  const openEditModal = (order: ConsignmentOrderRecord) => {
    setEditingOrder(order);
    setCreateType(order.order_type);
    setFormSupplierId(order.supplier_id || "HSG");
    setFormBuyerId(order.buyer_id);
    setFormOutletId(order.outlet_id || null);
    setFormDate(
      order.delivery_date && /^\d{4}-\d{2}-\d{2}$/.test(order.delivery_date)
        ? order.delivery_date
        : new Date().toISOString().slice(0, 10)
    );
    setFormRemark(order.remark || "");
    setFormItems(
      (order.items || []).length > 0
        ? order.items.map((it) => ({
            sku: it.sku,
            barcode: it.barcode || "",
            product_name: it.product_name,
            uom: it.uom || "EA",
            qty: Number(it.qty) || 1,
            packing: Number(it.packing) || 1,
            remark: it.remark || "",
            unit_price: Number(it.unit_price) || 0,
          }))
        : [EMPTY_ORDER_ITEM()]
    );
  };

  const openOrderPdf = async (order: ConsignmentOrderRecord) => {
    setPdfModal({
      open: true,
      title: `${order.order_type === "COR" ? "Consignment Return" : "Consignment DO"} — ${order.doc_number}`,
      url: null,
      loading: true,
    });
    try {
      const allGoods =
        goodsQuery.data?.goods ?? (await fetchConsignmentGoods()).goods ?? [];
      const buyerGoods = allGoods.filter(
        (g) => !order.buyer_id || g.buyer_id === order.buyer_id
      );
      const enrichedOrder: ConsignmentOrderRecord = {
        ...order,
        items: (order.items || []).map((it) => {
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
          return matched
            ? {
                ...it,
                stock_number: String(rec.stock_number || "") || matched.sku,
                barcode: it.barcode || matched.barcode || "",
                product_name: matched.product_name || it.product_name,
                rsp: Number(matched.unit_price || rec.rsp || it.unit_price || 0),
              }
            : {
                ...it,
                rsp: Number(rec.rsp || it.unit_price || 0),
              };
        }),
      };
      const url = await buildConsignmentOrderPdfBlobUrl(enrichedOrder);
      setPdfModal((p) => ({ ...p, url, loading: false }));
    } catch (err) {
      setPdfModal({ open: false, title: "", url: null, loading: false });
      notifications.show({
        color: "red",
        title: "PDF Failed",
        message: err instanceof Error ? err.message : "Could not generate PDF.",
      });
    }
  };

  const allBuyerLocationsQuery = useQuery({
    queryKey: ["buyer-locations", "all-unified-co"],
    queryFn: () => fetchAllBuyerLocations(),
    enabled: Boolean(createType),
    staleTime: 5 * 60_000,
  });

  const unifiedBuyers = useMemo<UnifiedBuyerOption[]>(() => {
    const allChains = allBuyerLocationsQuery.data?.chains || [];
    const allAddresses = allBuyerLocationsQuery.data?.addresses || [];
    const buyerIds = new Set(
      (goodsQuery.data?.goods || [])
        .filter((g) => g.supplier_id === formSupplierId)
        .map((g) => g.buyer_id)
    );
    const allActive = (buyersQuery.data?.buyers || []).filter(
      (b) =>
        String(b.status || "").trim().toLowerCase() === "active" &&
        Boolean(b.vendor_code_consignment?.trim())
    );
    const matched = allActive.filter((b) => buyerIds.has(b.id));
    const list = matched.length > 0 ? matched : allActive;
    return list.map((b) => ({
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
  }, [goodsQuery.data, buyersQuery.data, allBuyerLocationsQuery.data, formSupplierId]);

  const openConsignmentRefPdf = async (
    o: ConsignmentOrderRecord,
    docType: "DO" | "GDN" | "GRTN",
    docNum: string
  ) => {
    const titleLabel =
      docType === "DO"
        ? `Delivery Order — ${docNum}`
        : docType === "GDN"
          ? `Goods Delivery Note — ${docNum}`
          : `Goods Return Note — ${docNum}`;
    setPdfModal({ open: true, title: titleLabel, url: null, loading: true });
    try {
      const proofImages = Array.isArray(o.ref_document?.proof_images)
        ? (o.ref_document?.proof_images as string[])
        : [];
      const buyerGoods = (goodsQuery.data?.goods || []).filter(
        (g) => !o.buyer_id || g.buyer_id === o.buyer_id
      );
      const items = (o.items || []).map((it) => {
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
        return {
          sku: it.sku,
          stock_number: stockTrim || matched?.sku || "",
          barcode: String(it.barcode || matched?.barcode || ""),
          product_name: it.product_name,
          uom: it.uom || "EA",
          qty: Number(it.qty || 0),
          packing: Number(it.packing || 1),
          remark: it.remark || "",
          unit_price: Number(it.unit_price || 0),
        };
      });
      const buyerDetails = {
        buyer_id: o.buyer_id,
        buyer_name: o.buyer_name,
        chain_name: o.chain_name || o.buyer_name,
        location_name: o.outlet_name || "",
        delivery_address: o.delivery_address || "",
        address_id: o.outlet_id || "",
      };
      const createTs = Number(o.created_at || Date.now());
      const deliveryTs = o.delivery_date ? new Date(o.delivery_date).getTime() : createTs;

      let blobUrl: string;
      if (docType === "GRTN") {
        const roRec: ReturnOrderRecord = {
          doc_number: docNum,
          rtv_number: o.doc_number,
          channel: "Consignment",
          source: o.source || "OP",
          status: o.status,
          create_date: createTs,
          pickup_date: deliveryTs,
          final_cn: {},
          logs: [],
          created_by: o.created_by || "System",
          updated_at: Number(o.updated_at || createTs),
          buyer_details: buyerDetails,
          return_items: { rtv_items: items, grtn_items: items },
          pod_details: proofImages.length > 0 ? { supporting_images: proofImages } : undefined,
          ref_document: {
            grtn_number: docNum,
          },
        };
        blobUrl = await generateReturnPdfBlobUrl(roRec, "GRTN");
      } else {
        const orderRec: OrderRecord = {
          doc_number: docNum,
          po_number: o.doc_number,
          channel: "Consignment",
          source: o.source || "OP",
          status: o.status,
          create_date: createTs,
          delivery_date: deliveryTs,
          final_invoice: {},
          logs: [],
          created_by: o.created_by || "System",
          updated_at: Number(o.updated_at || createTs),
          buyer_details: buyerDetails,
          order_items: { po_items: items, do_items: items, gdn_items: items },
          pod_details: proofImages.length > 0 ? { supporting_images: proofImages } : undefined,
          ref_document: {
            do_number: String(o.ref_document?.do_number || (docType === "DO" ? docNum : "")),
            gdn_number: String(o.ref_document?.gdn_number || o.gdn_number || (docType === "GDN" ? docNum : "")),
          },
        };
        blobUrl = await generateB2BPdfBlobUrl(orderRec, docType);
      }
      setPdfModal((p) => ({ ...p, url: blobUrl, loading: false }));
    } catch (err) {
      setPdfModal({ open: false, title: "", url: null, loading: false });
      notifications.show({
        color: "red",
        title: `${docType} PDF Failed`,
        message: err instanceof Error ? err.message : `Could not open ${docType} PDF.`,
      });
    }
  };

  const unifiedCatalogProducts = useMemo<UnifiedProductOption[]>(() => {
    const seen = new Set<string>();
    const out: UnifiedProductOption[] = [];
    for (const g of availableGoods) {
      if (formSupplierId !== "HSG") continue;
      // Only show products assigned to Catalog Goods (assigned_sku) when Product Own By HSG Global Pte Ltd
      const origSku = String(g.assigned_sku || "").trim();
      if (!origSku || seen.has(origSku)) continue;
      seen.add(origSku);
      out.push({
        sku: origSku,
        product_name: g.product_name,
        packing: Math.max(1, Number(g.packing) || 1),
        default_price: Number(g.unit_price) || 0,
        uom: "EA",
      });
    }
    return out;
  }, [availableGoods, formSupplierId]);

  const unifiedVendorGoods = useMemo<UnifiedVendorGoodOption[]>(() => {
    if (formSupplierId === "HSG") return [];
    return availableGoods.map((g) => ({
      id: g.id,
      sku: g.sku,
      product_name: g.product_name,
      unit_price: Number(g.unit_price) || 0,
    }));
  }, [availableGoods, formSupplierId]);

  const coInitialValue = useMemo<Partial<UnifiedOrderFormValue> | undefined>(() => {
    if (!createType) return undefined;
    if (!editingOrder) {
      return {
        account_key: "",
        buyer_id: "",
        delivery_date: new Date().toISOString().slice(0, 10),
        chargeable: "NC",
        items: [],
      };
    }
    const matchedBuyer = (buyersQuery.data?.buyers || []).find((b) => b.id === editingOrder.buyer_id);
    const allChains = allBuyerLocationsQuery.data?.chains || [];
    const matchedChain = matchedBuyer
      ? allChains.find((c) => c.buyer_id === matchedBuyer.id)
      : undefined;
    const accountKey = matchedBuyer
      ? matchedChain
        ? `buyer:${matchedBuyer.id}:chain:${matchedChain.id}`
        : `buyer:${matchedBuyer.id}`
      : "__CUSTOM__";
    return {
      account_key: accountKey,
      buyer_id: editingOrder.buyer_id || "",
      chain_id: matchedChain?.id || "",
      chain_name: matchedChain?.chain_name || "",
      recipient_name: matchedChain?.chain_name || editingOrder.buyer_name || "",
      address_id: editingOrder.outlet_id || "",
      location_name: editingOrder.outlet_name || "",
      delivery_address: editingOrder.delivery_address || "",
      delivery_date:
        editingOrder.delivery_date && /^\d{4}-\d{2}-\d{2}$/.test(editingOrder.delivery_date)
          ? editingOrder.delivery_date
          : new Date().toISOString().slice(0, 10),
      chargeable: "NC",
      items: (editingOrder.items || []).map((it) => {
        const sku = String(it.sku || "").trim();
        const isVendor = formSupplierId !== "HSG";
        const remarksArr = String(it.remark || "")
          .split("\n")
          .map((r) => r.trim())
          .filter(Boolean)
          .slice(0, 5);
        return {
          sku,
          sku_mode: isVendor ? "vendor" : sku ? "catalog" : "custom",
          product_name: it.product_name || "",
          qty: Number(it.qty || 1) || 1,
          packing: !isVendor && sku ? Math.max(1, Number(it.packing || 1)) : null,
          unit_price: Number(it.unit_price || 0) || 0,
          tax_type: "SR9" as const,
          remarks: remarksArr,
          remark: remarksArr.join("\n"),
        };
      }),
    };
  }, [createType, editingOrder, buyersQuery.data, allBuyerLocationsQuery.data, formSupplierId]);

  const saveOrderMutation = useMutation({
    mutationFn: (val: UnifiedOrderFormValue) => {
      if (!createType) throw new Error("Missing order type.");
      const buyerIdToUse = val.buyer_id || formBuyerId;
      if (!buyerIdToUse) throw new Error("Select a Buyer account.");
      if (!String(val.delivery_address || "").trim()) {
        throw new Error("Please select a Delivery Address.");
      }
      const buyerGoods = (goodsQuery.data?.goods || []).filter(
        (g) => !buyerIdToUse || g.buyer_id === buyerIdToUse
      );
      const clean = val.items
        .filter((i) => (i.sku.trim() || i.product_name.trim()) && i.qty > 0)
        .map((i) => {
          const skuTrim = i.sku.trim();
          const nameLow = i.product_name.trim().toLowerCase();
          const matchedGood =
            buyerGoods.find(
              (g) =>
                (skuTrim && (g.assigned_sku === skuTrim || g.sku === skuTrim)) ||
                (nameLow && g.product_name.trim().toLowerCase() === nameLow)
            ) ||
            (goodsQuery.data?.goods || []).find(
              (g) =>
                (skuTrim && (g.assigned_sku === skuTrim || g.sku === skuTrim)) ||
                (nameLow && g.product_name.trim().toLowerCase() === nameLow)
            );
          return {
            sku: i.sku_mode === "vendor" ? matchedGood?.sku || i.sku || "VENDOR" : i.sku,
            stock_number: matchedGood?.sku || "",
            barcode: matchedGood?.barcode || "",
            product_name: matchedGood?.product_name || i.product_name,
            uom: "EA",
            qty: i.qty,
            packing: i.packing ?? 1,
            remark: i.remark || "",
            unit_price: 0,
            rsp: Number(matchedGood?.unit_price || i.unit_price || 0),
          };
        });
      if (clean.length === 0) throw new Error("Add at least one item with qty > 0.");

      if (editingOrder) {
        return updateConsignmentOrder(editingOrder.id, {
          buyer_id: buyerIdToUse,
          outlet_id: val.address_id && val.address_id !== "__HSG_GLOBAL__" ? val.address_id : null,
          outlet_name: val.location_name || editingOrder.outlet_name || "",
          delivery_address: val.delivery_address || editingOrder.delivery_address || "",
          delivery_date: val.delivery_date || formDate,
          remark: formRemark,
          edit_source: "OP",
          items: clean,
        });
      }
      return createConsignmentOrder({
        order_type: createType,
        source: "OP",
        supplier_id: formSupplierId,
        buyer_id: buyerIdToUse,
        outlet_id: val.address_id && val.address_id !== "__HSG_GLOBAL__" ? val.address_id : null,
        outlet_name: val.location_name || "",
        delivery_address: val.delivery_address || "",
        delivery_date: val.delivery_date || formDate,
        remark: formRemark,
        items: clean,
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      setCreateType(null);
      setEditingOrder(null);
      notifications.show({
        color: "green",
        title: editingOrder ? "Order Updated" : "Order Created",
        message: `${res.order.doc_number} (${res.order.status}) saved.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Failed", message: err.message });
    },
  });

  const sendToMfMutation = useMutation({
    mutationFn: (id: string) => sendConsignmentOrderToMf(id),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      notifications.show({
        color: "green",
        title: "Sent to Fulfillment",
        message: `${res.order.doc_number} sent to Manage Fulfillment (${String(res.order.ref_document?.do_number || "")}).`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Failed", message: err.message });
    },
  });

  const generateGdnMutation = useMutation({
    mutationFn: () => {
      if (!gdnTarget) throw new Error("No order selected.");
      if (gdnProofImages.length < 2 || gdnProofImages.length > 8) {
        throw new Error("Attach between 2 and 8 proof images.");
      }
      return generateConsignmentGdn(gdnTarget.id, {
        proof_images: gdnProofImages,
        source: "OP",
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-inventory"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-ledger"] });
      setGdnTarget(null);
      setGdnProofImages([]);
      notifications.show({
        color: "green",
        title: res.order.order_type === "COR" ? "GRTN Generated" : "GDN Generated",
        message: `${res.order.doc_number} marked as ${res.order.status} and outlet stock updated.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Failed", message: err.message });
    },
  });

  const revokeDoMutation = useMutation({
    mutationFn: (id: string) => revokeConsignmentDo(id),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "fulfillment"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "pending-counts"] });
      setRevokeDoTarget(null);
      notifications.show({
        color: "orange",
        title: "DO Revoked",
        message: `${res.order.doc_number} returned to Pending.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Revoke DO Failed", message: err.message });
    },
  });

  const addNoteMutation = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) => addConsignmentOrderNote(id, note),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      setAddNoteTarget(null);
      setAddNoteText("");
      notifications.show({
        color: "green",
        title: "Note Saved",
        message: "Note added to consignment order.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Note Failed", message: err.message });
    },
  });

  const revokeGdnMutation = useMutation({
    mutationFn: (id: string) => revokeConsignmentGdn(id),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-inventory"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-ledger"] });
      setRevokeTarget(null);
      notifications.show({
        color: "orange",
        title: "Revoked",
        message: `${res.order.doc_number} reverted to Pending and outlet stock reversed.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Revoke Failed", message: err.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteConsignmentOrder(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      setDeleteTarget(null);
      notifications.show({ color: "green", title: "Deleted", message: "Pending order deleted." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  return (
    <PageContainer
      title="Consignment Orders"
      subtitle="Manage Consignment Delivery, Return, and Buyer Scan Sales."
      headerRight={
        <Tabs
          value={parentTab}
          onChange={(v) => setParentTab((v as "orders" | "scan-sales") || "orders")}
        >
          <Tabs.List>
            <Tabs.Tab value="orders">Orders</Tabs.Tab>
            <Tabs.Tab value="scan-sales">Scan Sales</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      }
    >
      {parentTab === "scan-sales" ? (
        <ConsignmentScanSalesPanel />
      ) : (
        <Stack gap="md" flex={1} mih={0}>
          <Group justify="space-between" align="center" wrap="nowrap">
            <Tabs
              value={statusTab}
              onChange={(v) => {
                setStatusTab(v || "ALL");
                setPage(1);
              }}
            >
              <Tabs.List>
                <Tabs.Tab value="ALL">All</Tabs.Tab>
                <Tabs.Tab value="Pending">Pending</Tabs.Tab>
                <Tabs.Tab value="CO">Delivery</Tabs.Tab>
                <Tabs.Tab value="COR">Return</Tabs.Tab>
              </Tabs.List>
            </Tabs>

            <Group gap="xs" wrap="nowrap">
              <SplitActionButton
                size="sm"
                label="Create Delivery"
                onClick={() => openCreateModal("CO")}
              >
                <Menu.Item onClick={() => openCreateModal("COR")}>
                  Create Return
                </Menu.Item>
              </SplitActionButton>
              <ExpandableSearchInput
                value={search}
                onChange={(e) => {
                  setSearch(e.currentTarget.value);
                  setPage(1);
                }}
              />
            </Group>
          </Group>

          <DataTable
            loading={ordersQuery.isLoading}
            empty={paginated.length === 0}
            emptyText="No consignment orders found."
            pagination={{
              page,
              totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)),
              pageSize: String(pageSize),
              onPageChange: setPage,
              onPageSizeChange: (v) => {
                setPageSize(Number(v) || 15);
                setPage(1);
              },
              totalCount: filtered.length,
              countLabel: "orders",
            }}
            header={
              <Table.Tr>
                <Table.Th w={95} style={{ whiteSpace: "nowrap" }}>Type</Table.Th>
                <Table.Th w={155} style={{ whiteSpace: "nowrap" }}>Consignment No</Table.Th>
                <Table.Th w={105} style={{ whiteSpace: "nowrap" }}>Date</Table.Th>
                <Table.Th w={170} style={{ whiteSpace: "nowrap" }}>Supplier</Table.Th>
                <Table.Th style={{ whiteSpace: "nowrap" }}>Deliver to</Table.Th>
                <Table.Th w={180} style={{ whiteSpace: "nowrap" }}>Ref Document</Table.Th>
                <Table.Th w={150} style={{ whiteSpace: "nowrap" }}>Action</Table.Th>
              </Table.Tr>
            }
          >
            {paginated.map((o) => {
              const isHsg = (o.supplier_id || "HSG") === "HSG";
              const isReturn = o.order_type === "COR";
              const isDelivered = o.status === "Delivered" || o.status === "Collected";
              const refDo = String(o.ref_document?.do_number || "");
              const refGdn = String(
                o.ref_document?.gdn_number ||
                  o.gdn_number ||
                  (o.status === "Delivered" && !isReturn
                    ? `GDN-${refDo || o.doc_number}`
                    : "")
              );
              const refGrtn = String(
                o.ref_document?.grtn_number ||
                  o.grtn_number ||
                  (o.status === "Collected" && isReturn ? `GRTN-${o.doc_number}` : "")
              );
              const refProofs = Array.isArray(o.ref_document?.proof_images)
                ? (o.ref_document?.proof_images as string[])
                : [];
              const locationStore = `${o.chain_name || o.buyer_name}${o.outlet_name ? ` - ${o.outlet_name}` : ""}`;

              return (
                <Table.Tr key={o.id}>
                  <Table.Td>
                    <Text size="xs" fw={500}>
                      {isReturn ? "Return" : "Delivery"}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Anchor
                      component="button"
                      type="button"
                      underline="never"
                      size="xs"
                      fw={700}
                      onClick={() => void openOrderPdf(o)}
                    >
                      {o.doc_number}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs">
                      {formatOrderDateDdMmYyyy(o.delivery_date, o.created_at)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" truncate>
                      {o.supplier_name || "HSG Global Pte Ltd"}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" truncate>
                      {locationStore || "-"}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {!refDo && !refGdn && !refGrtn ? (
                      <Text size="xs" c="dimmed">
                        -
                      </Text>
                    ) : (
                      <Group gap="sm">
                        {refDo && (
                          <Anchor
                            component="button"
                            type="button"
                            underline="never"
                            size="xs"
                            fw={700}
                            c="var(--mantine-color-text)"
                            title={refDo}
                            onClick={() => void openConsignmentRefPdf(o, "DO", refDo)}
                          >
                            DO
                          </Anchor>
                        )}
                        {refGdn && (
                          <Anchor
                            component="button"
                            type="button"
                            underline="never"
                            size="xs"
                            fw={700}
                            c="var(--mantine-color-text)"
                            title={refGdn}
                            onClick={() => void openConsignmentRefPdf(o, "GDN", refGdn)}
                          >
                            GDN
                          </Anchor>
                        )}
                        {refGrtn && (
                          <Anchor
                            component="button"
                            type="button"
                            underline="never"
                            size="xs"
                            fw={700}
                            c="var(--mantine-color-text)"
                            title={refGrtn}
                            onClick={() => void openConsignmentRefPdf(o, "GRTN", refGrtn)}
                          >
                            GRTN
                          </Anchor>
                        )}
                      </Group>
                    )}
                  </Table.Td>
                  <Table.Td>
                    {o.status === "Pending" && isHsg ? (
                      <TableSplitButton
                        label="Issue DO"
                        onClick={() => sendToMfMutation.mutate(o.id)}
                      >
                        <Menu.Item onClick={() => openEditModal(o)}>Edit Order</Menu.Item>
                        <Menu.Item color="red" onClick={() => setDeleteTarget(o)}>
                          Delete Order
                        </Menu.Item>
                        <Menu.Item onClick={() => setLogsTarget(o)}>Logs</Menu.Item>
                      </TableSplitButton>
                    ) : o.status === "Pending" && !isHsg ? (
                      <TableSplitButton
                        label={isReturn ? "Generate GRTN" : "Generate GDN"}
                        onClick={() => {
                          setGdnTarget(o);
                          setGdnProofImages([]);
                        }}
                      >
                        <Menu.Item onClick={() => openEditModal(o)}>Edit Order</Menu.Item>
                        <Menu.Item color="red" onClick={() => setDeleteTarget(o)}>
                          Delete Order
                        </Menu.Item>
                        <Menu.Item onClick={() => setLogsTarget(o)}>Logs</Menu.Item>
                      </TableSplitButton>
                    ) : isHsg && !isDelivered && !refGdn && !refGrtn ? (
                      <TableSplitButton
                        label="Logs"
                        onClick={() => setLogsTarget(o)}
                      >
                        <Menu.Item color="orange" onClick={() => setRevokeDoTarget(o)}>
                          Revoke DO
                        </Menu.Item>
                      </TableSplitButton>
                    ) : isDelivered || Boolean(refGdn || refGrtn) ? (
                      <TableSplitButton
                        label="Logs"
                        onClick={() => setLogsTarget(o)}
                      >
                        <Menu.Item onClick={() => setInspectInvTarget(o)}>
                          Inspect Inventory
                        </Menu.Item>
                        <Menu.Item
                          onClick={() => {
                            setAddNoteText("");
                            setAddNoteTarget(o);
                          }}
                        >
                          Add Note
                        </Menu.Item>
                        <Menu.Item onClick={() => setViewNoteTarget(o)}>View Note</Menu.Item>
                        {refProofs.length > 0 && (
                          <Menu.Item onClick={() => setProofTarget(o)}>View Proof</Menu.Item>
                        )}
                        {!isHsg && (
                          <Menu.Item color="orange" onClick={() => setRevokeTarget(o)}>
                            {isReturn ? "Revoke GRTN" : "Revoke GDN"}
                          </Menu.Item>
                        )}
                      </TableSplitButton>
                    ) : (
                      <TableSplitButton
                        label="Logs"
                        onClick={() => setLogsTarget(o)}
                      >
                        <Menu.Item onClick={() => void openOrderPdf(o)}>Print PDF</Menu.Item>
                      </TableSplitButton>
                    )}
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </DataTable>

          {/* Unified Create / Edit Consignment Delivery / Return Modal */}
          <UnifiedOrderFormModal
            opened={Boolean(createType)}
            onClose={() => {
              if (saveOrderMutation.isPending) return;
              setCreateType(null);
              setEditingOrder(null);
            }}
            title={
              editingOrder
                ? `Edit ${editingOrder.doc_number}`
                : createType === "COR"
                  ? "Create Return"
                  : "Create Consignment"
            }
            submitLabel={
              editingOrder
                ? "Save Changes"
                : createType === "COR"
                  ? "Create Return"
                  : "Create Consignment"
            }
            submitLoading={saveOrderMutation.isPending}
            hideBilling
            hideCustomAccount
            hidePricing
            onBeforeAddLine={(val) => {
              if (!formSupplierId && !val.buyer_id) {
                notifications.show({
                  color: "orange",
                  title: "Selection Required",
                  message: "Please select Supplier and Recipient first before adding items.",
                });
                return false;
              }
              if (!formSupplierId) {
                notifications.show({
                  color: "orange",
                  title: "Supplier Required",
                  message: "Please select a Supplier first before adding items.",
                });
                return false;
              }
              if (!val.buyer_id) {
                notifications.show({
                  color: "orange",
                  title: "Recipient Required",
                  message: "Please select a Recipient Account first before adding items.",
                });
                return false;
              }
              return true;
            }}
            headerNotice={
              <Select
                label="Supplier"
                size="xs"
                required
                searchable
                disabled={Boolean(editingOrder)}
                data={supplierOptions}
                value={formSupplierId}
                onChange={(v) => {
                  setFormSupplierId(v || "HSG");
                  setFormBuyerId(null);
                }}
              />
            }
            initialValue={coInitialValue}
            buyers={unifiedBuyers}
            catalogProducts={unifiedCatalogProducts}
            vendorGoods={unifiedVendorGoods}
            onBuyerChange={(buyerId) => setFormBuyerId(buyerId || null)}
            onSubmit={(val) => saveOrderMutation.mutate(val)}
          />

          {/* Logs Modal */}
          <Modal
            opened={Boolean(logsTarget)}
            onClose={() => setLogsTarget(null)}
            title={`Order Logs — ${logsTarget?.doc_number || ""}`}
            size="md"
            centered
          >
            {logsTarget && (
              <Stack gap="xs">
                {(logsTarget.logs || []).length === 0 ? (
                  <Text size="xs" c="dimmed">
                    No activity logs recorded yet.
                  </Text>
                ) : (
                  (logsTarget.logs || []).map((log, i) => (
                    <Stack key={i} gap={2} pb="xs" style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}>
                      <Group justify="space-between">
                        <Text size="xs" fw={600}>
                          {log.action}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {new Date(log.timestamp).toLocaleString()}
                        </Text>
                      </Group>
                      <Text size="xs" c="dimmed">
                        By: {log.actionBy}
                        {log.remark ? ` — ${log.remark}` : ""}
                      </Text>
                    </Stack>
                  ))
                )}
              </Stack>
            )}
          </Modal>

          {/* Generate GDN / GRTN Proof Upload Modal (Min 2, Max 8 Images) */}
          <Modal
            opened={Boolean(gdnTarget)}
            onClose={() => {
              setGdnTarget(null);
              setGdnProofImages([]);
            }}
            title={`${gdnTarget?.order_type === "COR" ? "Generate GRTN" : "Generate GDN"} — ${gdnTarget?.doc_number || ""}`}
            size="lg"
            centered
          >
            <Stack gap="sm">
              <Text size="xs" c="dimmed">
                Upload minimum 2 and maximum 8 proof photos to complete this consignment{" "}
                {gdnTarget?.order_type === "COR" ? "return" : "delivery"} and update Outlet Buyer Stock.
              </Text>
              <Group>
                <Button
                  component="label"
                  size="xs"
                  variant="default"
                  leftSection={<IconUpload size={14} />}
                  disabled={gdnProofImages.length >= 8}
                >
                  Select Proof Photos ({gdnProofImages.length}/8)
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={async (e) => {
                      const files = Array.from(e.currentTarget.files || []);
                      e.currentTarget.value = "";
                      if (files.length === 0) return;
                      const remaining = 8 - gdnProofImages.length;
                      const picked = files.slice(0, remaining);
                      const urls = await Promise.all(picked.map(fileToDataUrl));
                      setGdnProofImages((prev) => [...prev, ...urls].slice(0, 8));
                    }}
                  />
                </Button>
              </Group>

              {gdnProofImages.length > 0 && (
                <SimpleGrid cols={4} spacing="xs">
                  {gdnProofImages.map((src, idx) => (
                    <Stack key={idx} gap={4}>
                      <Image src={src} h={90} radius="sm" fit="cover" />
                      <Button
                        size="compact-xs"
                        variant="default"
                        color="red"
                        onClick={() =>
                          setGdnProofImages((p) => p.filter((_, i) => i !== idx))
                        }
                      >
                        Remove
                      </Button>
                    </Stack>
                  ))}
                </SimpleGrid>
              )}

              <Group justify="flex-end" mt="xs">
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => {
                    setGdnTarget(null);
                    setGdnProofImages([]);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="xs"
                  loading={generateGdnMutation.isPending}
                  disabled={gdnProofImages.length < 2 || gdnProofImages.length > 8}
                  onClick={() => generateGdnMutation.mutate()}
                >
                  {gdnTarget?.order_type === "COR" ? "Submit GRTN" : "Submit GDN"}
                </Button>
              </Group>
            </Stack>
          </Modal>

          {/* View Proof Images Modal */}
          <Modal
            opened={Boolean(proofTarget)}
            onClose={() => setProofTarget(null)}
            title={`Proof Images — ${proofTarget?.doc_number || ""}`}
            size="lg"
            centered
          >
            <SimpleGrid cols={3} spacing="sm">
              {((proofTarget?.ref_document?.proof_images as string[]) || []).map((src, idx) => (
                <Anchor key={idx} href={src} target="_blank" rel="noreferrer">
                  <Image src={src} h={140} radius="sm" fit="cover" />
                </Anchor>
              ))}
            </SimpleGrid>
          </Modal>

          <ConfirmModal
            opened={Boolean(revokeTarget)}
            onClose={() => setRevokeTarget(null)}
            title={revokeTarget?.order_type === "COR" ? "Revoke GRTN" : "Revoke GDN"}
            message={`Revoke ${revokeTarget?.order_type === "COR" ? "GRTN" : "GDN"} for ${revokeTarget?.doc_number || ""}? Status will revert to Pending and Outlet Buyer Stock will be reversed.`}
            confirmLabel="Revoke"
            confirmColor="orange"
            loading={revokeGdnMutation.isPending}
            onConfirm={() => revokeTarget && revokeGdnMutation.mutate(revokeTarget.id)}
          />

          <ConfirmModal
            opened={Boolean(revokeDoTarget)}
            onClose={() => setRevokeDoTarget(null)}
            title="Revoke DO"
            message={`Revoke DO for ${revokeDoTarget?.doc_number || ""}? Order will be removed from Manage Fulfillment and reverted to Pending.`}
            confirmLabel="Revoke DO"
            confirmColor="orange"
            loading={revokeDoMutation.isPending}
            onConfirm={() => revokeDoTarget && revokeDoMutation.mutate(revokeDoTarget.id)}
          />

          <Modal
            opened={Boolean(inspectInvTarget)}
            onClose={() => setInspectInvTarget(null)}
            title={`Store Inventory — ${inspectInvTarget?.chain_name || inspectInvTarget?.buyer_name || ""}${inspectInvTarget?.outlet_name ? ` - ${inspectInvTarget.outlet_name}` : ""}`}
            size="md"
            centered
          >
            {storeInventoryQuery.isLoading ? (
              <Center py="lg">
                <Loader size="sm" />
              </Center>
            ) : (
              (() => {
                const storeItems = (storeInventoryQuery.data?.inventory || []).filter(
                  (item) =>
                    !inspectInvTarget?.outlet_id || item.outlet_id === inspectInvTarget.outlet_id
                );
                if (storeItems.length === 0) {
                  return (
                    <Text size="xs" c="dimmed" ta="center" py="md">
                      No consignment stock in this store yet.
                    </Text>
                  );
                }
                return (
                  <Stack gap={6}>
                    {storeItems.map((item) => (
                      <Group
                        key={item.id}
                        justify="space-between"
                        align="center"
                        wrap="nowrap"
                        gap="xs"
                        py={6}
                        style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
                      >
                        <Box miw={0} flex={1}>
                          <Text size="xs" ff="monospace" fw={700} truncate>
                            {item.sku}
                          </Text>
                          <Text size="xs" c="dimmed" truncate>
                            {item.product_name}
                          </Text>
                        </Box>
                        <Text
                          size="xs"
                          fw={700}
                          style={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}
                        >
                          {item.balance_qty}
                        </Text>
                      </Group>
                    ))}
                  </Stack>
                );
              })()
            )}
          </Modal>

          <Modal
            opened={Boolean(addNoteTarget)}
            onClose={() => {
              setAddNoteTarget(null);
              setAddNoteText("");
            }}
            title={`Add Note — ${addNoteTarget?.doc_number || ""}`}
            size="sm"
            centered
          >
            <Stack gap="sm">
              <Textarea
                label="Note"
                placeholder="Enter note for this consignment order..."
                minRows={3}
                autosize
                value={addNoteText}
                onChange={(e) => setAddNoteText(e.currentTarget.value)}
              />
              <Group justify="flex-end" gap="xs">
                <Button
                  variant="default"
                  size="xs"
                  onClick={() => {
                    setAddNoteTarget(null);
                    setAddNoteText("");
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="xs"
                  disabled={!addNoteText.trim()}
                  loading={addNoteMutation.isPending}
                  onClick={() =>
                    addNoteTarget &&
                    addNoteMutation.mutate({
                      id: addNoteTarget.id,
                      note: addNoteText.trim(),
                    })
                  }
                >
                  Save Note
                </Button>
              </Group>
            </Stack>
          </Modal>

          <Modal
            opened={Boolean(viewNoteTarget)}
            onClose={() => setViewNoteTarget(null)}
            title={`Notes — ${viewNoteTarget?.doc_number || ""}`}
            size="sm"
            centered
          >
            <Stack gap="xs">
              {(Array.isArray(viewNoteTarget?.ref_document?.notes)
                ? viewNoteTarget.ref_document.notes
                : []
              ).length === 0 ? (
                <Text size="xs" c="dimmed" ta="center" py="md">
                  No notes added yet.
                </Text>
              ) : (
                (viewNoteTarget?.ref_document?.notes || []).map((n, idx) => (
                  <Box
                    key={idx}
                    p="xs"
                    style={{
                      border: "1px solid var(--mantine-color-default-border)",
                      borderRadius: "var(--mantine-radius-default)",
                    }}
                  >
                    <Text size="xs" fw={500}>
                      {n.text}
                    </Text>
                    <Text size="11px" c="dimmed" mt={2}>
                      {n.by} · {new Date(n.at).toLocaleString("en-SG", { timeZone: "Asia/Singapore" })}
                    </Text>
                  </Box>
                ))
              )}
              <Group justify="flex-end" pt="xs">
                <Button variant="default" size="xs" onClick={() => setViewNoteTarget(null)}>
                  Close
                </Button>
              </Group>
            </Stack>
          </Modal>

          <PdfModule
            opened={pdfModal.open}
            onClose={() => {
              if (pdfModal.url) URL.revokeObjectURL(pdfModal.url);
              setPdfModal({ open: false, title: "", url: null, loading: false });
            }}
            title={pdfModal.title}
            pdfUrl={pdfModal.url}
            loading={pdfModal.loading}
          />

          <ConfirmModal
            opened={Boolean(deleteTarget)}
            onClose={() => setDeleteTarget(null)}
            title="Delete Pending Order"
            message={`Delete pending order ${deleteTarget?.doc_number || ""}?`}
            confirmLabel="Delete"
            confirmColor="red"
            loading={deleteMutation.isPending}
            onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
          />
        </Stack>
      )}
    </PageContainer>
  );
}

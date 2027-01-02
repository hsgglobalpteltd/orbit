import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconAlertTriangle,
  IconArrowsExchange,
  IconBuildingWarehouse,
  IconCheck,
  IconEdit,
  IconFileTypePdf,
  IconFileUpload,
  IconFlag,
  IconLock,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { ConfirmModal } from "../../../../shared/components/ConfirmModal";
import { fileToBase64 } from "../../../../shared/lib/warehouseUtils";
import { apiFetch } from "@/lib/api";
import { notifyApiError } from "@/lib/notifyApiError";
import { getStoredUser } from "@/lib/session";
import {
  createSupplierPayment,
  createWarehouseLocation,
  deleteWarehouseTransaction,
  fetchSupplierOrders,
  fetchWarehouseInventory,
  fetchWarehouseLocations,
  fetchWarehouseSources,
  fetchWarehouseTransactions,
  formatCtnEa,
  formatEpochDate,
  postStartQuantity,
  resolveWarehouseTransactionFlag,
  sealWarehouseTransactions,
  updateWarehouseLocation,
  updateWarehouseTransaction,
  uploadSupplierDocument,
  type ExpiryBatchEntry,
  type SupplierOrderRecord,
  type WarehouseLocationRecord,
  type WarehouseTransactionItem,
  type WarehouseTransactionRecord,
} from "@/lib/warehouseApi";
import {
  buildGrnPdfBlobUrl,
  buildSupplierOrderPdfBlobUrl,
  buildWarehouseTxPdfBlobUrl,
  downloadWarehouseTxPdf,
} from "@/lib/warehousePdf";
import { CreateSupplierOrderModal } from "./CreateSupplierOrderModal";
import { CreateMovementModal, type MovementMode } from "./CreateMovementModal";
import {
  Anchor,
  Box,
  Button,
  Center,
  Checkbox,
  Divider,
  FileInput,
  Group,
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
  TextInput,
  Textarea,
  notifications,
} from "@/ui";

interface SupplierLite {
  id: string;
  supplier_name?: string;
  name?: string;
  company_name?: string;
}

interface SupplierAddressLite {
  id: string;
  supplier_id: string;
  address_type?: string;
  address?: string;
  postal_code?: string;
  country?: string;
}

const SELL_CHANNELS = ["B2B", "B2C", "TikTok", "Shopee"] as const;

export function WarehouseManageStockPage() {
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const roleLower = String(currentUser?.role || "").trim().toLowerCase();
  const canAdjust =
    roleLower === "manager" || roleLower === "director" || roleLower === "administrator";

  const [parentTab, setParentTab] = useState<"manage" | "supplier_orders">("manage");

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");
  const [soPage, setSoPage] = useState(1);
  const [soPageSize, setSoPageSize] = useState("15");

  // Warehouse Locations Modal
  const [locModalOpen, setLocModalOpen] = useState(false);
  const [editingLocId, setEditingLocId] = useState<string | null>(null);
  const [locName, setLocName] = useState("");
  const [locAddress, setLocAddress] = useState("");
  const [locChannels, setLocChannels] = useState<string[]>([]);

  // Start Qty Modal
  const [startQtyOpen, setStartQtyOpen] = useState(false);
  const [startWhId, setStartWhId] = useState<string | null>("WH-MAIN");
  const [startSku, setStartSku] = useState<string | null>(null);
  const [startQtyEa, setStartQtyEa] = useState<number>(0);
  const [startExpiryBatches, setStartExpiryBatches] = useState<ExpiryBatchEntry[]>([]);
  const [startPhotos, setStartPhotos] = useState<string[]>([]);
  const [startRemark, setStartRemark] = useState("");
  const [txFlagFilter, setTxFlagFilter] = useState<"ALL" | "FLAGGED">("ALL");

  // Create Stock Movement Modal
  const [createMoveOpen, setCreateMoveOpen] = useState(false);
  const [moveMode, setMoveMode] = useState<MovementMode>("IN_SO");

  // Supplier Order Create Modal
  const [createSoOpen, setCreateSoOpen] = useState(false);

  // Supplier Order Detail Modal
  const [activeSoId, setActiveSoId] = useState<string | null>(null);
  const [docType, setDocType] = useState<"INV" | "DN" | "CN">("INV");
  const [docNumber, setDocNumber] = useState("");
  const [docAmount, setDocAmount] = useState<number>(0);
  const [docFile, setDocFile] = useState<File | null>(null);
  const [docRemark, setDocRemark] = useState("");

  const [payAmount, setPayAmount] = useState<number>(0);
  const [payMethod, setPayMethod] = useState("Bank Transfer");
  const [payRef, setPayRef] = useState("");
  const [payFile, setPayFile] = useState<File | null>(null);
  const [payRemark, setPayRemark] = useState("");

  // Transaction View / Edit / Delete / Seal / PDF Preview / SI Batch Modals
  const [viewTx, setViewTx] = useState<WarehouseTransactionRecord | null>(null);
  const [editTx, setEditTx] = useState<WarehouseTransactionRecord | null>(null);
  const [editItems, setEditItems] = useState<WarehouseTransactionItem[]>([]);
  const [editRemark, setEditRemark] = useState("");
  const [editReason, setEditReason] = useState("");
  const [deleteTxTarget, setDeleteTxTarget] = useState<WarehouseTransactionRecord | null>(null);

  const [selectedTxIds, setSelectedTxIds] = useState<string[]>([]);
  const [sealModalOpen, setSealModalOpen] = useState(false);
  const [sealMillionRef, setSealMillionRef] = useState("");
  const [activeSiRef, setActiveSiRef] = useState<string | null>(null);

  const [pdfPreviewTx, setPdfPreviewTx] = useState<WarehouseTransactionRecord | null>(null);
  const [pdfPreviewTitle, setPdfPreviewTitle] = useState<string>("PDF Preview");
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfDirectUrl, setPdfDirectUrl] = useState<string | null>(null);
  const [pdfTabs, setPdfTabs] = useState<Array<{ value: string; label: string }>>([]);
  const [pdfActiveTab, setPdfActiveTab] = useState<string>("");
  const [pdfTabResolver, setPdfTabResolver] = useState<((tabVal: string) => Promise<void>) | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);

  // Queries
  const { data: locData, refetch: refetchLocs } = useQuery({
    queryKey: ["warehouse-locations"],
    queryFn: () => fetchWarehouseLocations(),
  });
  const locations = locData?.locations ?? [];

  const warehouseSelectData = useMemo(
    () =>
      locations
        .filter((l) => l.is_active !== false)
        .map((l) => ({
          value: l.id,
          label: `${l.name}${l.channels?.length ? ` (${l.channels.join(", ")})` : ""}`,
        })),
    [locations]
  );

  // Map each channel -> warehouse name that currently owns it (excluding currently edited location)
  const channelOwnerMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const loc of locations) {
      if (loc.is_active === false || loc.id === editingLocId) continue;
      for (const ch of loc.channels || []) {
        map.set(ch.toUpperCase(), loc.name);
      }
    }
    return map;
  }, [locations, editingLocId]);

  const { data: invData } = useQuery({
    queryKey: ["warehouse-inventory", "", "ALL"],
    queryFn: () => fetchWarehouseInventory(undefined, "ALL"),
  });
  const catalogItems = invData?.items ?? [];

  const {
    data: txData,
    isLoading: txLoading,
    refetch: refetchTx,
  } = useQuery({
    queryKey: ["warehouse-transactions"],
    queryFn: () => fetchWarehouseTransactions(),
  });

  const { data: sourcesData, refetch: refetchSources } = useQuery({
    queryKey: ["warehouse-sources"],
    queryFn: () => fetchWarehouseSources(),
  });

  const {
    data: soData,
    isLoading: soLoading,
    refetch: refetchSos,
  } = useQuery({
    queryKey: ["warehouse-supplier-orders"],
    queryFn: () => fetchSupplierOrders(),
  });

  const { data: suppliersList } = useQuery({
    queryKey: ["suppliers-lite"],
    queryFn: async () => {
      const res = await apiFetch<{ suppliers?: SupplierLite[] } | SupplierLite[]>("/api/suppliers");
      return Array.isArray(res) ? res : res?.suppliers || [];
    },
  });

  const { data: supplierAddressesList } = useQuery({
    queryKey: ["supplier-addresses-lite"],
    queryFn: async () => {
      const res = await apiFetch<{ addresses?: SupplierAddressLite[]; data?: SupplierAddressLite[] } | SupplierAddressLite[]>(
        "/api/suppliers/addresses?limit=500"
      );
      if (Array.isArray(res)) return res;
      return res?.addresses || res?.data || [];
    },
  });

  const supplierBillingMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const addr of supplierAddressesList || []) {
      if (!addr.supplier_id || !addr.address) continue;
      const isBilling = String(addr.address_type || "").toLowerCase().includes("billing");
      if (!map.has(addr.supplier_id) || isBilling) {
        const full = [addr.address, addr.country, addr.postal_code].filter(Boolean).join(", ");
        map.set(addr.supplier_id, full);
      }
    }
    return map;
  }, [supplierAddressesList]);

  const productSelectData = useMemo(
    () =>
      catalogItems.map((p) => ({
        value: p.sku,
        label: `${p.sku} — ${p.product_name} (${p.pack_qty} EA/CTN)`,
      })),
    [catalogItems]
  );

  const productMap = useMemo(() => {
    const m = new Map<string, (typeof catalogItems)[number]>();
    for (const p of catalogItems) m.set(p.sku, p);
    return m;
  }, [catalogItems]);

  const packMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of catalogItems) m.set(p.sku, p.pack_qty || 1);
    return m;
  }, [catalogItems]);

  const supplierOptions = useMemo(
    () =>
      (suppliersList || []).map((s) => {
        const name = s.supplier_name || s.company_name || s.name || s.id;
        return { value: s.id, label: name };
      }),
    [suppliersList]
  );

  const grtnOptions = useMemo(
    () =>
      (sourcesData?.grtns || []).map((g) => ({
        value: g.grtn_number,
        label: `${g.grtn_number} (${g.buyer_name || g.doc_number})`,
      })),
    [sourcesData]
  );

  const activeSo: SupplierOrderRecord | null = useMemo(
    () => (soData?.orders || []).find((o) => o.id === activeSoId) || null,
    [soData, activeSoId]
  );

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ["warehouse-inventory"] });
    queryClient.invalidateQueries({ queryKey: ["warehouse-locations"] });
    queryClient.invalidateQueries({ queryKey: ["warehouse-stock-card"] });
    refetchLocs();
    refetchTx();
    refetchSources();
    refetchSos();
  };

  const resetLocForm = () => {
    setEditingLocId(null);
    setLocName("");
    setLocAddress("");
    setLocChannels([]);
  };

  const openEditLocation = (loc: WarehouseLocationRecord) => {
    setEditingLocId(loc.id);
    setLocName(loc.name);
    setLocAddress(loc.address || "");
    setLocChannels(loc.channels || []);
  };

  // Mutations
  const saveLocMut = useMutation({
    mutationFn: async () => {
      if (!locName.trim()) throw new Error("Warehouse name is required.");
      if (editingLocId) {
        return updateWarehouseLocation(editingLocId, {
          name: locName.trim(),
          address: locAddress.trim(),
          channels: locChannels,
        });
      }
      return createWarehouseLocation({
        name: locName.trim(),
        address: locAddress.trim(),
        channels: locChannels,
      });
    },
    onSuccess: () => {
      notifications.show({
        title: editingLocId ? "Warehouse Updated" : "Warehouse Created",
        message: `${locName} saved.`,
        color: "green",
      });
      resetLocForm();
      refreshAll();
    },
    onError: (e: Error) => notifyApiError(e, "Update Transaction Failed"),
  });

  const startQtyMut = useMutation({
    mutationFn: async () => {
      if (!startSku) throw new Error("Select a product.");
      if (startPhotos.length < 1 || startPhotos.length > 8) {
        throw new Error("Attach between 1 and 8 photos.");
      }
      const p = productMap.get(startSku);
      const cleanBatches = startExpiryBatches.filter((b) => (Number(b.qty_ea) || 0) > 0);
      return postStartQuantity({
        warehouse_id: startWhId || "WH-MAIN",
        items: [
          {
            sku: startSku,
            product_id: p?.id,
            product_name: p?.product_name || startSku,
            qty_ea: startQtyEa,
            ...(cleanBatches.length > 0 ? { expiry_batches: cleanBatches } : {}),
          },
        ],
        photos: startPhotos,
        remark: startRemark,
      });
    },
    onSuccess: () => {
      notifications.show({ title: "Start Quantity Saved", message: "Stock snapshot updated.", color: "green" });
      setStartQtyOpen(false);
      setStartSku(null);
      setStartQtyEa(0);
      setStartExpiryBatches([]);
      setStartPhotos([]);
      setStartRemark("");
      refreshAll();
    },
    onError: (e: Error) => notifyApiError(e, "Update Transaction Failed"),
  });

  const uploadDocMut = useMutation({
    mutationFn: async () => {
      if (!activeSo) throw new Error("No active Supplier Order.");
      const fileBase64 = docFile ? await fileToBase64(docFile) : undefined;
      return uploadSupplierDocument(activeSo.id, {
        doc_type: docType,
        doc_number: docNumber,
        amount: docAmount,
        file_base64: fileBase64,
        remark: docRemark,
      });
    },
    onSuccess: (res) => {
      notifications.show({
        title: `${res.document.doc_label} Uploaded`,
        message: `Status: ${res.so_status}`,
        color: "green",
      });
      setDocNumber("");
      setDocAmount(0);
      setDocFile(null);
      setDocRemark("");
      refreshAll();
    },
    onError: (e: Error) => notifyApiError(e, "Update Transaction Failed"),
  });

  const payMut = useMutation({
    mutationFn: async () => {
      if (!activeSo) throw new Error("No active Supplier Order.");
      const fileBase64 = payFile ? await fileToBase64(payFile) : undefined;
      return createSupplierPayment(activeSo.id, {
        amount: payAmount,
        payment_method: payMethod,
        reference_no: payRef,
        file_base64: fileBase64,
        remark: payRemark,
      });
    },
    onSuccess: () => {
      notifications.show({ title: "Payment Recorded", message: "Supplier payment saved.", color: "green" });
      setPayAmount(0);
      setPayRef("");
      setPayFile(null);
      setPayRemark("");
      refreshAll();
    },
    onError: (e: Error) => notifyApiError(e, "Update Transaction Failed"),
  });

  const editTxMut = useMutation({
    mutationFn: async () => {
      if (!editTx) throw new Error("No transaction selected.");
      const valid = editItems.filter((it) => it.sku && (Number(it.qty_ea) || 0) >= 0);
      if (valid.length === 0) throw new Error("At least one item is required.");
      return updateWarehouseTransaction(editTx.id, {
        items: valid.map((it) => {
          const p = productMap.get(it.sku);
          return {
            ...it,
            product_id: p?.id || it.product_id,
            product_name: p?.product_name || it.product_name || it.sku,
            qty_ea: Number(it.qty_ea) || 0,
          };
        }),
        remark: editRemark,
        reason: editReason,
      });
    },
    onSuccess: () => {
      notifications.show({ title: "Transaction Updated", message: "Stock & ledger recalculated.", color: "green" });
      setEditTx(null);
      refreshAll();
    },
    onError: (e: Error) => notifyApiError(e, "Update Transaction Failed"),
  });

  const deleteTxMut = useMutation({
    mutationFn: (id: string) => deleteWarehouseTransaction(id),
    onSuccess: () => {
      notifications.show({ title: "Transaction Deleted", message: "Stock & ledger reversed.", color: "green" });
      setDeleteTxTarget(null);
      refreshAll();
    },
    onError: (e: Error) => notifyApiError(e, "Update Transaction Failed"),
  });

  const resolveFlagMut = useMutation({
    mutationFn: (id: string) => resolveWarehouseTransactionFlag(id),
    onSuccess: () => {
      notifications.show({ title: "Flag Resolved", message: "Movement flag marked resolved.", color: "green" });
      refreshAll();
    },
    onError: (e: Error) => notifyApiError(e, "Resolve Flag Failed"),
  });

  const sealMut = useMutation({
    mutationFn: () => sealWarehouseTransactions(selectedTxIds, sealMillionRef),
    onSuccess: (res) => {
      notifications.show({
        title: "Sealed Under Million Ref",
        message: `${res.sealed_count} SMV(s) sealed under ${res.million_ref}.`,
        color: "green",
      });
      setSealModalOpen(false);
      setSealMillionRef("");
      setSelectedTxIds([]);
      refreshAll();
    },
    onError: (e: Error) => notifyApiError(e, "Update Transaction Failed"),
  });

  const resetPdfModalState = () => {
    if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    setPdfBlobUrl(null);
    setPdfDirectUrl(null);
    setPdfTabs([]);
    setPdfActiveTab("");
    setPdfTabResolver(null);
    setPdfPreviewTx(null);
  };

  const handleOpenPdfPreview = async (tx: WarehouseTransactionRecord) => {
    resetPdfModalState();
    setPdfPreviewTx(tx);
    setPdfPreviewTitle(
      `SMV Preview — ${tx.doc_no}${tx.million_ref ? ` (SI: ${tx.million_ref})` : ""}`
    );
    setPdfLoading(true);
    try {
      const url = await buildWarehouseTxPdfBlobUrl(tx, packMap);
      setPdfBlobUrl(url);
    } catch (e) {
      notifications.show({
        title: "PDF Error",
        message: e instanceof Error ? e.message : "Failed to generate SMV PDF.",
        color: "red",
      });
    } finally {
      setPdfLoading(false);
    }
  };

  const handleOpenSoPdfPreview = async (so: SupplierOrderRecord) => {
    resetPdfModalState();
    setPdfPreviewTitle(`Purchase Order — ${so.so_number}`);
    setPdfLoading(true);
    try {
      const billingAddr = so.supplier_id ? supplierBillingMap.get(so.supplier_id) || "" : "";
      const url = await buildSupplierOrderPdfBlobUrl(so, billingAddr);
      setPdfBlobUrl(url);
    } catch (e) {
      notifications.show({
        title: "PDF Error",
        message: e instanceof Error ? e.message : "Failed to generate PO PDF.",
        color: "red",
      });
    } finally {
      setPdfLoading(false);
    }
  };

  const handleOpenGroupedDocsPreview = (
    so: SupplierOrderRecord,
    docType: "INV" | "DN" | "CN"
  ) => {
    const docs = (so.documents || []).filter((d) => d.doc_type === docType);
    if (docs.length === 0) return;
    resetPdfModalState();
    setPdfPreviewTitle(`${so.so_number} — ${docType} Documents`);
    const tabs = docs.map((d) => ({ value: d.id, label: d.doc_label }));
    setPdfTabs(tabs);
    setPdfActiveTab(docs[0].id);
    setPdfDirectUrl(docs[0].file_url || null);
    setPdfTabResolver(() => async (val: string) => {
      const found = docs.find((d) => d.id === val);
      setPdfDirectUrl(found?.file_url || null);
    });
  };

  const handleOpenGroupedGrnPreview = async (so: SupplierOrderRecord) => {
    const grns = so.grns || [];
    if (grns.length === 0) return;
    resetPdfModalState();
    setPdfPreviewTitle(`${so.so_number} — Goods Received Notes`);
    const tabs = grns.map((g) => ({
      value: g.id,
      label: `GRN ${g.grn_seq}${g.has_extra ? " (Extra)" : ""}`,
    }));
    setPdfTabs(tabs);
    setPdfActiveTab(grns[0].id);
    const loadGrn = async (val: string) => {
      const found = grns.find((g) => g.id === val);
      if (!found) return;
      setPdfLoading(true);
      try {
        const url = await buildGrnPdfBlobUrl(so, found);
        setPdfBlobUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      } finally {
        setPdfLoading(false);
      }
    };
    setPdfTabResolver(() => loadGrn);
    await loadGrn(grns[0].id);
  };

  const handleAddPhotos = async (
    files: File[],
    current: string[],
    setter: (next: string[]) => void
  ) => {
    if (!files || files.length === 0) return;
    const remaining = 8 - current.length;
    if (remaining <= 0) {
      notifications.show({ title: "Limit Reached", message: "Maximum 8 photos allowed.", color: "orange" });
      return;
    }
    const toRead = files.slice(0, remaining);
    const encoded = await Promise.all(toRead.map((f) => fileToBase64(f)));
    setter([...current, ...encoded]);
  };

  const rawTxRecords = txData?.records ?? [];
  const txRecords = useMemo(
    () =>
      txFlagFilter === "FLAGGED"
        ? rawTxRecords.filter((t) => Boolean(t.is_flagged))
        : rawTxRecords,
    [rawTxRecords, txFlagFilter]
  );
  const lockCutoffMs = txData?.lock_cutoff_ms ?? null;
  const pSize = Number(pageSize) || 15;
  const totalPages = Math.max(1, Math.ceil(txRecords.length / pSize));
  const pagedTx = txRecords.slice((page - 1) * pSize, page * pSize);

  const selectedTxRows = useMemo(
    () => txRecords.filter((t) => selectedTxIds.includes(t.id)),
    [txRecords, selectedTxIds]
  );

  const siGroupTxs = useMemo(
    () =>
      activeSiRef
        ? txRecords.filter((t) => t.is_sealed && t.million_ref === activeSiRef)
        : [],
    [txRecords, activeSiRef]
  );

  const toggleSelectTx = (tx: WarehouseTransactionRecord) => {
    if (tx.is_sealed) return;
    if (selectedTxIds.includes(tx.id)) {
      setSelectedTxIds(selectedTxIds.filter((id) => id !== tx.id));
      return;
    }
    if (selectedTxRows.length > 0) {
      const first = selectedTxRows[0];
      if (
        tx.tx_type !== first.tx_type ||
        tx.warehouse_id !== first.warehouse_id ||
        tx.to_warehouse_id !== first.to_warehouse_id
      ) {
        notifications.show({
          title: "Cannot Combine Different Types",
          message: "Select SMVs with the same movement type and warehouse.",
          color: "orange",
        });
        return;
      }
    }
    setSelectedTxIds([...selectedTxIds, tx.id]);
  };

  const openEditTxModal = (tx: WarehouseTransactionRecord) => {
    setEditTx(tx);
    setEditItems((tx.items || []).map((it) => ({ ...it })));
    setEditRemark(tx.remark || "");
    setEditReason(tx.reason || "");
  };

  const TX_TYPE_LABELS: Record<string, string> = {
    START_QTY: "Start Quantity",
    IN_SO: "Stock In (SO / GRN)",
    IN_GRTN: "Stock In (GRTN)",
    TRANSFER: "Transfer",
    OUT_NON_SALES: "Stock Out (Non-Sales)",
    OUT_WAREHOUSE: "Dispose (Warehouse)",
    OUT_QUARANTINE: "Dispose (Quarantine)",
    ADJUST_UP: "Adjustment (+)",
    ADJUST_DOWN: "Adjustment (-)",
  };

  const soRecords = soData?.orders ?? [];
  const soPSize = Number(soPageSize) || 15;
  const soTotalPages = Math.max(1, Math.ceil(soRecords.length / soPSize));
  const pagedSos = soRecords.slice((soPage - 1) * soPSize, soPage * soPSize);

  return (
    <PageContainer
      title={parentTab === "manage" ? "Manage Stock" : "Supplier Orders"}
      subtitle={
        parentTab === "manage"
          ? "Start quantity, Stock In (GRTN / SO), Dispose Out, Transfer & Adjustments (all in EA)"
          : "Purchase orders to suppliers, invoices (INV 1, INV 2, DN, CN), payments & GRNs"
      }
      headerRight={
        <Tabs
          value={parentTab}
          onChange={(v) => setParentTab((v as "manage" | "supplier_orders") || "manage")}
        >
          <Tabs.List>
            <Tabs.Tab value="manage">Manage Stock</Tabs.Tab>
            <Tabs.Tab value="supplier_orders">Supplier Orders</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      }
    >
      {parentTab === "manage" ? (
        <Stack gap="sm" flex={1} mih={0}>
          <Group justify="space-between" wrap="wrap">
            <Group gap="xs">
              <SplitActionButton
                label="Create Movement"
                leftSection={<IconPlus size={15} stroke={1.7} />}
                onClick={() => {
                  setMoveMode("IN_SO");
                  setCreateMoveOpen(true);
                }}
              >
                <Menu.Item onClick={() => setStartQtyOpen(true)}>
                  Set Start Quantity
                </Menu.Item>
              </SplitActionButton>
              <Button
                variant="default"
                size="xs"
                leftSection={<IconBuildingWarehouse size={15} stroke={1.7} />}
                onClick={() => {
                  resetLocForm();
                  setLocModalOpen(true);
                }}
              >
                Warehouse Locations
              </Button>
              <Button
                variant={txFlagFilter === "FLAGGED" ? "filled" : "default"}
                color={txFlagFilter === "FLAGGED" ? "orange" : undefined}
                size="xs"
                leftSection={<IconFlag size={14} stroke={1.7} />}
                onClick={() => {
                  setTxFlagFilter((prev) => (prev === "FLAGGED" ? "ALL" : "FLAGGED"));
                  setPage(1);
                }}
              >
                Flagged Only
              </Button>
              {selectedTxIds.length > 0 && (
                <Button
                  size="xs"
                  color="teal"
                  leftSection={<IconLock size={15} stroke={1.7} />}
                  onClick={() => {
                    setSealMillionRef("");
                    setSealModalOpen(true);
                  }}
                >
                  Seal with Million Ref ({selectedTxIds.length})
                </Button>
              )}
            </Group>
          </Group>

          <Paper
            withBorder
            radius="md"
            flex={1}
            mih={0}
            style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
          >
            <ScrollArea flex={1}>
              {txLoading ? (
                <Center h={220}>
                  <Loader size="sm" />
                </Center>
              ) : (
                <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
                  <Table.Thead bg="var(--mantine-color-body)">
                    <Table.Tr>
                      <Table.Th w={36} />
                      <Table.Th>Date</Table.Th>
                      <Table.Th>Movement Number</Table.Th>
                      <Table.Th>Type</Table.Th>
                      <Table.Th>Warehouse</Table.Th>
                      <Table.Th>By</Table.Th>
                      <Table.Th>Million Ref</Table.Th>
                      <Table.Th ta="center">Action</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {pagedTx.length === 0 ? (
                      <Table.Tr>
                        <Table.Td colSpan={8}>
                          <Text size="xs" c="dimmed" ta="center" py="lg">
                            No manual stock transactions recorded yet.
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ) : (
                      pagedTx.map((tx) => {
                        const isLocked = lockCutoffMs !== null && Number(tx.tx_date) < lockCutoffMs;
                        const cannotModify = Boolean(tx.is_sealed) || isLocked;
                        const whText =
                          tx.tx_type === "TRANSFER"
                            ? `${tx.warehouse_name || tx.warehouse_id} → ${tx.to_warehouse_name || tx.to_warehouse_id}`
                            : tx.warehouse_name || tx.warehouse_id || "Warehouse A";

                        return (
                          <Table.Tr key={tx.id}>
                            <Table.Td>
                              <Checkbox
                                size="xs"
                                disabled={Boolean(tx.is_sealed)}
                                checked={selectedTxIds.includes(tx.id)}
                                onChange={() => toggleSelectTx(tx)}
                                aria-label={`Select ${tx.doc_no}`}
                              />
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" c="dimmed">
                                {formatEpochDate(tx.tx_date, true)}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Anchor
                                size="xs"
                                fw={600}
                                underline="never"
                                onClick={() => void handleOpenPdfPreview(tx)}
                              >
                                {tx.doc_no}
                              </Anchor>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs">{TX_TYPE_LABELS[tx.tx_type] || tx.tx_type}</Text>
                              {tx.is_flagged && (
                                <Text
                                  size="11px"
                                  fw={600}
                                  c={tx.flag_resolved ? "teal" : "red"}
                                  lineClamp={1}
                                  title={tx.flag_remark || "Flagged"}
                                >
                                  {tx.flag_resolved ? "Flag Resolved" : "Flagged"}
                                  {tx.flag_remark ? `: ${tx.flag_remark}` : ""}
                                </Text>
                              )}
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" fw={500}>
                                {whText}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" c="dimmed">
                                {tx.created_by || "-"}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              {tx.is_sealed && tx.million_ref ? (
                                <Anchor
                                  size="xs"
                                  fw={600}
                                  onClick={() => setActiveSiRef(tx.million_ref)}
                                >
                                  {tx.million_ref}
                                </Anchor>
                              ) : isLocked ? (
                                <Group gap={4} wrap="nowrap">
                                  <IconLock size={13} color="var(--mantine-color-orange-6)" />
                                  <Text size="xs" c="orange" fw={500}>
                                    Locked
                                  </Text>
                                </Group>
                              ) : (
                                <Text size="xs" c="dimmed">
                                  Pending
                                </Text>
                              )}
                            </Table.Td>
                            <Table.Td ta="center">
                              <SplitActionButton label="View" onClick={() => setViewTx(tx)}>
                                <Menu.Item
                                  leftSection={<IconFileTypePdf size={14} />}
                                  onClick={() => void handleOpenPdfPreview(tx)}
                                >
                                  Preview PDF
                                </Menu.Item>
                                {!tx.is_sealed && (
                                  <Menu.Item
                                    leftSection={<IconLock size={14} />}
                                    onClick={() => {
                                      setSelectedTxIds([tx.id]);
                                      setSealMillionRef("");
                                      setSealModalOpen(true);
                                    }}
                                  >
                                    Seal (Million Ref)
                                  </Menu.Item>
                                )}
                                {tx.is_flagged && !tx.flag_resolved && canAdjust && (
                                  <Menu.Item
                                    color="teal"
                                    leftSection={<IconCheck size={14} />}
                                    onClick={() => resolveFlagMut.mutate(tx.id)}
                                  >
                                    Resolve Flag
                                  </Menu.Item>
                                )}
                                <Menu.Item
                                  leftSection={<IconEdit size={14} />}
                                  disabled={cannotModify}
                                  onClick={() => openEditTxModal(tx)}
                                >
                                  Edit
                                </Menu.Item>
                                <Menu.Item
                                  color="red"
                                  leftSection={<IconTrash size={14} />}
                                  disabled={cannotModify}
                                  onClick={() => setDeleteTxTarget(tx)}
                                >
                                  Delete
                                </Menu.Item>
                              </SplitActionButton>
                            </Table.Td>
                          </Table.Tr>
                        );
                      })
                    )}
                  </Table.Tbody>
                </Table>
              )}
            </ScrollArea>
            <TablePaginationFooter
              page={page}
              totalPages={totalPages}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={setPageSize}
              totalCount={txRecords.length}
              countLabel="transactions"
            />
          </Paper>
        </Stack>
      ) : (
        <Stack gap="sm" flex={1} mih={0}>
          <Group justify="space-between">
            <Button
              size="xs"
              leftSection={<IconPlus size={15} stroke={1.7} />}
              onClick={() => setCreateSoOpen(true)}
            >
              Create Supplier Order
            </Button>
            <Text size="xs" c="dimmed">
              Uploading first Invoice confirms the order. Additional INV / DN / CN never overwrite.
            </Text>
          </Group>

          <Paper
            withBorder
            radius="md"
            flex={1}
            mih={0}
            style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
          >
            <ScrollArea flex={1}>
              {soLoading ? (
                <Center h={220}>
                  <Loader size="sm" />
                </Center>
              ) : (
                <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
                  <Table.Thead bg="var(--mantine-color-body)">
                    <Table.Tr>
                      <Table.Th>SO Number</Table.Th>
                      <Table.Th>Supplier</Table.Th>
                      <Table.Th>Date</Table.Th>
                      <Table.Th>Status</Table.Th>
                      <Table.Th>Ref Documents</Table.Th>
                      <Table.Th ta="right">Total</Table.Th>
                      <Table.Th ta="center">Action</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {pagedSos.length === 0 ? (
                      <Table.Tr>
                        <Table.Td colSpan={7}>
                          <Text size="xs" c="dimmed" ta="center" py="lg">
                            No supplier orders created yet.
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ) : (
                      pagedSos.map((so) => {
                        const totalAmt = Number(so.total_amount || 0);
                        const paidSum = (so.payments || []).reduce(
                          (acc, p) => acc + (Number(p.amount) || 0),
                          0
                        );
                        const outstanding = Math.max(0, totalAmt - paidSum);
                        const invDocs = (so.documents || []).filter((d) => d.doc_type === "INV");
                        const dnDocs = (so.documents || []).filter((d) => d.doc_type === "DN");
                        const cnDocs = (so.documents || []).filter((d) => d.doc_type === "CN");
                        const grns = so.grns || [];
                        const hasExtra =
                          so.status === "Received with Extra" || grns.some((g) => g.has_extra);

                        return (
                          <Table.Tr key={so.id}>
                            <Table.Td>
                              <Anchor
                                size="xs"
                                fw={600}
                                underline="never"
                                onClick={() => void handleOpenSoPdfPreview(so)}
                              >
                                {so.so_number}
                              </Anchor>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs">{so.supplier_name}</Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" c="dimmed">
                                {formatEpochDate(so.order_date)}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text
                                size="xs"
                                fw={600}
                                c={
                                  hasExtra
                                    ? "orange"
                                    : so.status === "Received" || so.status === "Confirmed Order"
                                      ? "teal"
                                      : undefined
                                }
                              >
                                {so.status}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              {invDocs.length === 0 &&
                              grns.length === 0 &&
                              dnDocs.length === 0 &&
                              cnDocs.length === 0 ? (
                                <Text size="xs" c="dimmed">
                                  -
                                </Text>
                              ) : (
                                <Group gap="sm" wrap="wrap">
                                  {invDocs.length > 0 && (
                                    <Anchor
                                      size="xs"
                                      fw={600}
                                      underline="never"
                                      onClick={() => handleOpenGroupedDocsPreview(so, "INV")}
                                    >
                                      INV
                                      {invDocs.length > 1 && (
                                        <Text span size="10px" ml={2}>
                                          {invDocs.length}
                                        </Text>
                                      )}
                                    </Anchor>
                                  )}
                                  {grns.length > 0 && (
                                    <Anchor
                                      size="xs"
                                      fw={600}
                                      c={hasExtra ? "orange" : undefined}
                                      underline="never"
                                      onClick={() => void handleOpenGroupedGrnPreview(so)}
                                    >
                                      GRN
                                      {grns.length > 1 && (
                                        <Text span size="10px" ml={2}>
                                          {grns.length}
                                        </Text>
                                      )}
                                    </Anchor>
                                  )}
                                  {dnDocs.length > 0 && (
                                    <Anchor
                                      size="xs"
                                      fw={600}
                                      underline="never"
                                      onClick={() => handleOpenGroupedDocsPreview(so, "DN")}
                                    >
                                      DN
                                      {dnDocs.length > 1 && (
                                        <Text span size="10px" ml={2}>
                                          {dnDocs.length}
                                        </Text>
                                      )}
                                    </Anchor>
                                  )}
                                  {cnDocs.length > 0 && (
                                    <Anchor
                                      size="xs"
                                      fw={600}
                                      underline="never"
                                      onClick={() => handleOpenGroupedDocsPreview(so, "CN")}
                                    >
                                      CN
                                      {cnDocs.length > 1 && (
                                        <Text span size="10px" ml={2}>
                                          {cnDocs.length}
                                        </Text>
                                      )}
                                    </Anchor>
                                  )}
                                </Group>
                              )}
                            </Table.Td>
                            <Table.Td ta="right">
                              <Stack gap={0} align="flex-end">
                                <Text size="xs" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                                  ${totalAmt.toFixed(2)}
                                </Text>
                                <Text
                                  size="11px"
                                  c={outstanding > 0 ? "orange" : "teal"}
                                  style={{ fontVariantNumeric: "tabular-nums" }}
                                >
                                  {outstanding > 0 ? `Out: $${outstanding.toFixed(2)}` : "Settled"}
                                </Text>
                              </Stack>
                            </Table.Td>
                            <Table.Td ta="center">
                              <SplitActionButton label="View" onClick={() => setActiveSoId(so.id)}>
                                <Menu.Item
                                  leftSection={<IconFileTypePdf size={14} />}
                                  onClick={() => void handleOpenSoPdfPreview(so)}
                                >
                                  Preview PO PDF
                                </Menu.Item>
                                <Menu.Item
                                  leftSection={<IconFileUpload size={14} />}
                                  onClick={() => setActiveSoId(so.id)}
                                >
                                  Upload INV / DN / CN
                                </Menu.Item>
                              </SplitActionButton>
                            </Table.Td>
                          </Table.Tr>
                        );
                      })
                    )}
                  </Table.Tbody>
                </Table>
              )}
            </ScrollArea>
            <TablePaginationFooter
              page={soPage}
              totalPages={soTotalPages}
              pageSize={soPageSize}
              onPageChange={setSoPage}
              onPageSizeChange={setSoPageSize}
              totalCount={soRecords.length}
              countLabel="supplier orders"
            />
          </Paper>
        </Stack>
      )}

      {/* Modal: Warehouse Locations (Create / Edit with exclusive Sell Channels) */}
      <Modal
        opened={locModalOpen}
        onClose={() => setLocModalOpen(false)}
        title="Warehouse Locations & Output Channels"
        size="lg"
      >
        <Stack gap="md">
          {locations.length > 0 && (
            <Table withTableBorder verticalSpacing={6}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Warehouse Name</Table.Th>
                  <Table.Th>Address</Table.Th>
                  <Table.Th>Output Channels</Table.Th>
                  <Table.Th ta="right">Action</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {locations.map((loc) => (
                  <Table.Tr key={loc.id}>
                    <Table.Td>
                      <Text size="xs" fw={600}>
                        {loc.name}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {loc.address || "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={500}>
                        {(loc.channels || []).join(", ") || "None"}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Button
                        size="xs"
                        variant="default"
                        onClick={() => openEditLocation(loc)}
                      >
                        Edit
                      </Button>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          )}

          <Divider
            label={editingLocId ? "Edit Warehouse Location" : "Create New Warehouse Location"}
            labelPosition="left"
          />

          <TextInput
            label="Warehouse Name"
            placeholder="e.g. Warehouse B"
            value={locName}
            onChange={(e) => setLocName(e.currentTarget.value)}
            required
          />
          <Textarea
            label="Address"
            placeholder="Warehouse street & unit"
            minRows={2}
            value={locAddress}
            onChange={(e) => setLocAddress(e.currentTarget.value)}
          />
          <Box>
            <Text size="xs" fw={600} mb={6}>
              Output Sell Channels (Each channel can only belong to 1 warehouse)
            </Text>
            <Group gap="md">
              {SELL_CHANNELS.map((ch) => {
                const owner = channelOwnerMap.get(ch.toUpperCase());
                const checked = locChannels.some((c) => c.toUpperCase() === ch.toUpperCase());
                return (
                  <Checkbox
                    key={ch}
                    size="xs"
                    label={owner ? `${ch} (${owner})` : ch}
                    disabled={Boolean(owner)}
                    checked={checked}
                    onChange={(e) => {
                      if (e.currentTarget.checked) {
                        setLocChannels([...locChannels, ch]);
                      } else {
                        setLocChannels(locChannels.filter((c) => c.toUpperCase() !== ch.toUpperCase()));
                      }
                    }}
                  />
                );
              })}
            </Group>
          </Box>

          <Group justify="flex-end">
            {editingLocId && (
              <Button variant="default" size="xs" onClick={resetLocForm}>
                New Location
              </Button>
            )}
            <Button size="xs" loading={saveLocMut.isPending} onClick={() => saveLocMut.mutate()}>
              {editingLocId ? "Save Changes" : "Create Warehouse"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Modal: Set Start Quantity */}
      <Modal
        opened={startQtyOpen}
        onClose={() => setStartQtyOpen(false)}
        title="Set Start Quantity"
        size="md"
      >
        <Stack gap="sm">
          <Select
            label="Warehouse"
            data={warehouseSelectData}
            value={startWhId}
            onChange={setStartWhId}
          />
          <Select
            label="Product"
            placeholder="Select active catalog product"
            data={productSelectData}
            value={startSku}
            onChange={setStartSku}
            searchable
          />
          <NumberInput
            label="Start Quantity"
            min={0}
            value={startQtyEa}
            onChange={(v) => setStartQtyEa(Number(v) || 0)}
          />
          {startSku && productMap.get(startSku) && (
            <Text size="xs" c="dimmed">
              Carton equivalent: {formatCtnEa(startQtyEa, productMap.get(startSku)!.pack_qty)}
            </Text>
          )}
          <Stack gap={6}>
            <Group justify="space-between" align="center">
              <Text size="xs" fw={500}>
                Expiry Batches (Optional)
              </Text>
              <Button
                size="compact-xs"
                variant="subtle"
                leftSection={<IconPlus size={12} />}
                onClick={() => {
                  const used = startExpiryBatches.reduce((s, b) => s + (Number(b.qty_ea) || 0), 0);
                  const rem = Math.max(0, startQtyEa - used);
                  setStartExpiryBatches([...startExpiryBatches, { expiry_month: "", qty_ea: rem }]);
                }}
              >
                {startExpiryBatches.length === 0 ? "Add Expiry Date" : "Split Another Expiry"}
              </Button>
            </Group>
            {startExpiryBatches.map((b, bIdx) => (
              <Group key={bIdx} gap="xs" wrap="nowrap">
                <TextInput
                  type="month"
                  size="xs"
                  style={{ flex: 1 }}
                  value={b.expiry_month}
                  onChange={(e) => {
                    const next = [...startExpiryBatches];
                    next[bIdx] = { ...next[bIdx], expiry_month: e.currentTarget.value };
                    setStartExpiryBatches(next);
                  }}
                />
                <NumberInput
                  size="xs"
                  w={105}
                  min={0}
                  value={b.qty_ea}
                  onChange={(v) => {
                    const next = [...startExpiryBatches];
                    next[bIdx] = { ...next[bIdx], qty_ea: Number(v) || 0 };
                    const sumB = next.reduce((s, x) => s + (Number(x.qty_ea) || 0), 0);
                    setStartExpiryBatches(next);
                    if (sumB > 0) setStartQtyEa(sumB);
                  }}
                />
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="red"
                  onClick={() =>
                    setStartExpiryBatches(startExpiryBatches.filter((_, i) => i !== bIdx))
                  }
                >
                  Remove
                </Button>
              </Group>
            ))}
          </Stack>
          <FileInput
            label={`Movement Photos (${startPhotos.length}/8 — Min 1, Max 8)`}
            placeholder="Select 1 to 8 photos"
            multiple
            accept="image/*"
            size="xs"
            onChange={(files) => void handleAddPhotos(files, startPhotos, setStartPhotos)}
          />
          {startPhotos.length > 0 && (
            <Group gap="xs">
              {startPhotos.map((src, i) => (
                <Box key={i} style={{ position: "relative" }}>
                  <img
                    src={src}
                    alt={`Photo ${i + 1}`}
                    style={{ width: 52, height: 52, objectFit: "cover", borderRadius: 4 }}
                  />
                  <Button
                    size="compact-xs"
                    color="red"
                    variant="subtle"
                    onClick={() => setStartPhotos(startPhotos.filter((_, idx) => idx !== i))}
                  >
                    Remove
                  </Button>
                </Box>
              ))}
            </Group>
          )}
          <TextInput
            label="Remark"
            placeholder="Optional opening stock note"
            value={startRemark}
            onChange={(e) => setStartRemark(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setStartQtyOpen(false)}>
              Cancel
            </Button>
            <Button size="xs" loading={startQtyMut.isPending} onClick={() => startQtyMut.mutate()}>
              Save Start Quantity
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* 2-Column Create Stock Movement Modal (OrderFormModal) */}
      <CreateMovementModal
        opened={createMoveOpen}
        onClose={() => setCreateMoveOpen(false)}
        initialMode={moveMode}
        canAdjust={canAdjust}
        warehouseSelectData={warehouseSelectData}
        catalogItems={catalogItems}
        supplierOrders={sourcesData?.supplier_orders ?? []}
        grtnOptions={grtnOptions}
        onSubmitted={refreshAll}
      />

      {/* 2-Column Create Purchase Order Modal (OrderFormModal) */}
      <CreateSupplierOrderModal
        opened={createSoOpen}
        onClose={() => setCreateSoOpen(false)}
        warehouseSelectData={warehouseSelectData}
        supplierOptions={supplierOptions}
        onCreated={refreshAll}
      />

      {/* Modal: Supplier Order Details */}
      <Modal
        opened={Boolean(activeSo)}
        onClose={() => setActiveSoId(null)}
        title={activeSo ? `${activeSo.so_number} — ${activeSo.supplier_name} (${activeSo.status})` : ""}
        size="xl"
      >
        {activeSo && (
          <Stack gap="md">
            {activeSo.status === "Received with Extra" && (
              <Paper withBorder p="xs" style={{ borderColor: "var(--mantine-color-orange-5)" }}>
                <Group gap="xs">
                  <IconAlertTriangle size={16} color="orange" />
                  <Text size="xs" fw={600} c="orange">
                    Extra quantity received! Please upload a Second Invoice (INV) or Debit/Credit Note (DN/CN) below.
                  </Text>
                </Group>
              </Paper>
            )}

            <Box>
              <Group justify="space-between" align="center" mb={6}>
                <Text size="xs" fw={700}>
                  Order Items &amp; Receiving Progress
                </Text>
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<IconFileTypePdf size={14} />}
                  onClick={() => void handleOpenSoPdfPreview(activeSo)}
                >
                  Preview PO PDF
                </Button>
              </Group>
              <Table withTableBorder verticalSpacing={6}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>SKU</Table.Th>
                    <Table.Th>Product</Table.Th>
                    <Table.Th ta="right">Ordered</Table.Th>
                    <Table.Th ta="right">Received</Table.Th>
                    <Table.Th ta="right">Extra</Table.Th>
                    <Table.Th ta="right">Price / EA</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(activeSo.items || []).map((it) => {
                    const extra = Math.max(0, (it.received_qty_ea || 0) - (it.ordered_qty_ea || 0));
                    return (
                      <Table.Tr key={it.sku}>
                        <Table.Td>
                          <Text size="xs">{it.sku}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{it.product_name}</Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs">{it.ordered_qty_ea} EA</Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" fw={500}>
                            {it.received_qty_ea || 0} EA
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" fw={extra > 0 ? 700 : 400} c={extra > 0 ? "orange" : "dimmed"}>
                            {extra > 0 ? `+${extra} EA` : "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs">${Number(it.unit_price_ea || 0).toFixed(2)}</Text>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>

              {(activeSo.grns || []).length > 0 && (
                <Group gap="md" mt="xs">
                  {(activeSo.grns || []).map((g) => (
                    <Text
                      key={g.id}
                      size="11px"
                      fw={g.has_extra ? 700 : 500}
                      c={g.has_extra ? "orange" : "dimmed"}
                    >
                      GRN{g.grn_seq}: {g.grn_number} ({formatEpochDate(g.received_at, true)})
                      {g.has_extra ? " · EXTRA" : ""}
                    </Text>
                  ))}
                </Group>
              )}
            </Box>

            <Divider />

            <Box>
              <Text size="xs" fw={700} mb={6}>
                Supplier Documents (INV / DN / CN — Never Overwrites)
              </Text>
              {(activeSo.documents || []).length > 0 && (
                <Table withTableBorder verticalSpacing={6} mb="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Label</Table.Th>
                      <Table.Th>Doc No.</Table.Th>
                      <Table.Th ta="right">Amount</Table.Th>
                      <Table.Th>Uploaded</Table.Th>
                      <Table.Th>File</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {(activeSo.documents || []).map((d) => (
                      <Table.Tr key={d.id}>
                        <Table.Td>
                          <Text size="xs" fw={600}>
                            {d.doc_label}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{d.doc_number || "-"}</Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs">${Number(d.amount || 0).toFixed(2)}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" c="dimmed">
                            {formatEpochDate(d.uploaded_at, true)}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          {d.file_url ? (
                            <Anchor href={d.file_url} target="_blank" size="xs">
                              View File
                            </Anchor>
                          ) : (
                            <Text size="xs" c="dimmed">
                              -
                            </Text>
                          )}
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}

              <Group align="flex-end" gap="xs" wrap="wrap">
                <Select
                  label="Type"
                  size="xs"
                  w={100}
                  value={docType}
                  onChange={(v) => setDocType((v as "INV" | "DN" | "CN") || "INV")}
                  data={[
                    { value: "INV", label: "INV" },
                    { value: "DN", label: "DN" },
                    { value: "CN", label: "CN" },
                  ]}
                />
                <TextInput
                  label="Doc Number"
                  size="xs"
                  w={140}
                  value={docNumber}
                  onChange={(e) => setDocNumber(e.currentTarget.value)}
                />
                <NumberInput
                  label="Amount ($)"
                  size="xs"
                  w={110}
                  min={0}
                  decimalScale={2}
                  value={docAmount}
                  onChange={(v) => setDocAmount(Number(v) || 0)}
                />
                <FileInput
                  label="File (PDF/Image)"
                  size="xs"
                  w={180}
                  value={docFile}
                  onChange={setDocFile}
                  accept="application/pdf,image/*"
                />
                <Button
                  size="xs"
                  leftSection={<IconFileUpload size={14} />}
                  loading={uploadDocMut.isPending}
                  onClick={() => uploadDocMut.mutate()}
                >
                  Upload {docType}
                </Button>
              </Group>
            </Box>

            <Divider />

            <Box>
              <Text size="xs" fw={700} mb={6}>
                Payments (Us to Supplier)
              </Text>
              {(activeSo.payments || []).length > 0 && (
                <Table withTableBorder verticalSpacing={6} mb="xs">
                  <Table.Thead>
                    <Table.Tr>
                      <Table.Th>Date</Table.Th>
                      <Table.Th>Method</Table.Th>
                      <Table.Th>Reference</Table.Th>
                      <Table.Th ta="right">Amount</Table.Th>
                      <Table.Th>Proof</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {(activeSo.payments || []).map((p) => (
                      <Table.Tr key={p.id}>
                        <Table.Td>
                          <Text size="xs">{formatEpochDate(p.payment_date)}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{p.payment_method}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{p.reference_no || "-"}</Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" fw={600}>
                            ${Number(p.amount || 0).toFixed(2)}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          {p.file_url ? (
                            <Anchor href={p.file_url} target="_blank" size="xs">
                              View Proof
                            </Anchor>
                          ) : (
                            <Text size="xs" c="dimmed">
                              -
                            </Text>
                          )}
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              )}

              <Group align="flex-end" gap="xs" wrap="wrap">
                <NumberInput
                  label="Payment ($)"
                  size="xs"
                  w={110}
                  min={0}
                  decimalScale={2}
                  value={payAmount}
                  onChange={(v) => setPayAmount(Number(v) || 0)}
                />
                <Select
                  label="Method"
                  size="xs"
                  w={140}
                  data={["Bank Transfer", "PayNow", "Cheque", "Cash"]}
                  value={payMethod}
                  onChange={(v) => setPayMethod(v || "Bank Transfer")}
                />
                <TextInput
                  label="Reference No."
                  size="xs"
                  w={140}
                  value={payRef}
                  onChange={(e) => setPayRef(e.currentTarget.value)}
                />
                <FileInput
                  label="Payment Proof"
                  size="xs"
                  w={170}
                  value={payFile}
                  onChange={setPayFile}
                  accept="application/pdf,image/*"
                />
                <Button size="xs" loading={payMut.isPending} onClick={() => payMut.mutate()}>
                  Record Payment
                </Button>
              </Group>
            </Box>
          </Stack>
        )}
      </Modal>

      {/* Modal: View Transaction & DOC PDF */}
      <Modal
        opened={Boolean(viewTx)}
        onClose={() => setViewTx(null)}
        title={viewTx ? `${viewTx.doc_no} — ${TX_TYPE_LABELS[viewTx.tx_type] || viewTx.tx_type}` : ""}
        size="lg"
      >
        {viewTx && (
          <Stack gap="sm">
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                Date: {formatEpochDate(viewTx.tx_date, true)} · By: {viewTx.created_by || "Admin"}
              </Text>
              <Group gap="xs">
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<IconFileTypePdf size={14} />}
                  onClick={() => void handleOpenPdfPreview(viewTx)}
                >
                  Preview SMV PDF
                </Button>
                <Button
                  size="xs"
                  leftSection={<IconFileTypePdf size={14} />}
                  onClick={() => void downloadWarehouseTxPdf(viewTx, packMap)}
                >
                  Download PDF
                </Button>
              </Group>
            </Group>
            <Text size="xs">
              <strong>Warehouse:</strong>{" "}
              {viewTx.tx_type === "TRANSFER"
                ? `${viewTx.warehouse_name} → ${viewTx.to_warehouse_name}`
                : viewTx.warehouse_name}
            </Text>
            {viewTx.remark && (
              <Text size="xs" c="dimmed">
                Remark: {viewTx.remark}
              </Text>
            )}
            {viewTx.is_flagged && (
              <Paper
                withBorder
                p="xs"
                style={{
                  borderColor: viewTx.flag_resolved
                    ? "var(--mantine-color-teal-5)"
                    : "var(--mantine-color-red-5)",
                }}
              >
                <Group justify="space-between" align="flex-start" wrap="nowrap">
                  <Stack gap={2}>
                    <Text size="xs" fw={700} c={viewTx.flag_resolved ? "teal" : "red"}>
                      {viewTx.flag_resolved ? "Flag Resolved" : "Flagged by Staff"} —{" "}
                      {viewTx.flagged_by || "User"} ({formatEpochDate(viewTx.flagged_at, true)})
                    </Text>
                    <Text size="xs">{viewTx.flag_remark || "-"}</Text>
                  </Stack>
                  {!viewTx.flag_resolved && canAdjust && (
                    <Button
                      size="compact-xs"
                      color="teal"
                      loading={resolveFlagMut.isPending}
                      onClick={() => {
                        resolveFlagMut.mutate(viewTx.id);
                        setViewTx({ ...viewTx, flag_resolved: true });
                      }}
                    >
                      Mark Resolved
                    </Button>
                  )}
                </Group>
              </Paper>
            )}
            <Table withTableBorder verticalSpacing={6}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>SKU</Table.Th>
                  <Table.Th>Product Name</Table.Th>
                  <Table.Th ta="right">Qty</Table.Th>
                  <Table.Th ta="right">Carton Equiv.</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(viewTx.items || []).map((it, idx) => (
                  <Table.Tr key={`${it.sku}-${idx}`}>
                    <Table.Td>
                      <Text size="xs">{it.sku}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{it.product_name || it.sku}</Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Text size="xs" fw={600}>
                        {it.qty_ea} EA
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Text size="xs" c="dimmed">
                        {formatCtnEa(it.qty_ea, packMap.get(it.sku) || 1)}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Stack>
        )}
      </Modal>

      {/* Modal: Edit Transaction */}
      <Modal
        opened={Boolean(editTx)}
        onClose={() => setEditTx(null)}
        title={editTx ? `Edit ${editTx.doc_no}` : ""}
        size="lg"
      >
        {editTx && (
          <Stack gap="sm">
            <Stack gap="xs">
              {editItems.map((row, idx) => (
                <Group key={idx} align="flex-end" wrap="nowrap">
                  <Select
                    label={idx === 0 ? "Product" : undefined}
                    data={productSelectData}
                    value={row.sku || null}
                    onChange={(v) => {
                      const next = [...editItems];
                      next[idx] = { ...next[idx], sku: v || "" };
                      setEditItems(next);
                    }}
                    searchable
                    style={{ flex: 1 }}
                  />
                  <NumberInput
                    label={idx === 0 ? "Qty" : undefined}
                    min={0}
                    w={120}
                    value={row.qty_ea}
                    onChange={(v) => {
                      const next = [...editItems];
                      next[idx] = { ...next[idx], qty_ea: Number(v) || 0 };
                      setEditItems(next);
                    }}
                  />
                  {editItems.length > 1 && (
                    <Button
                      variant="default"
                      size="xs"
                      c="red"
                      onClick={() => setEditItems(editItems.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </Button>
                  )}
                </Group>
              ))}
              <Box>
                <Button
                  variant="default"
                  size="xs"
                  leftSection={<IconPlus size={14} />}
                  onClick={() => setEditItems([...editItems, { sku: "", qty_ea: 0 }])}
                >
                  Add Item
                </Button>
              </Box>
            </Stack>
            <TextInput
              label="Remark"
              value={editRemark}
              onChange={(e) => setEditRemark(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" size="xs" onClick={() => setEditTx(null)}>
                Cancel
              </Button>
              <Button size="xs" loading={editTxMut.isPending} onClick={() => editTxMut.mutate()}>
                Save Changes
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Shared PdfModule: SMV, PO, GRN & Supplier Docs PDF Preview */}
      <PdfModule
        opened={Boolean(pdfPreviewTx) || Boolean(pdfBlobUrl) || Boolean(pdfDirectUrl) || pdfTabs.length > 0 || pdfLoading}
        onClose={resetPdfModalState}
        blobUrl={pdfBlobUrl}
        pdfUrl={pdfDirectUrl}
        tabs={pdfTabs.length > 0 ? pdfTabs : undefined}
        activeTab={pdfActiveTab || undefined}
        onTabChange={(val) => {
          setPdfActiveTab(val);
          if (pdfTabResolver) void pdfTabResolver(val);
        }}
        loading={pdfLoading}
        loadingText="Generating PDF..."
        title={pdfPreviewTitle}
      />

      {/* Shared ConfirmModal: Delete SMV */}
      <ConfirmModal
        opened={Boolean(deleteTxTarget)}
        onClose={() => setDeleteTxTarget(null)}
        title="Delete Stock Movement?"
        message={
          deleteTxTarget
            ? `Delete ${deleteTxTarget.doc_no}? This will reverse its stock movement and recalculate the warehouse balance.`
            : ""
        }
        confirmLabel="Delete"
        confirmColor="red"
        loading={deleteTxMut.isPending}
        onConfirm={() => {
          if (deleteTxTarget) deleteTxMut.mutate(deleteTxTarget.id);
        }}
      />

      {/* Modal: Seal 1 or Many SMVs under 1 Million Ref (SI) */}
      <Modal
        opened={sealModalOpen}
        onClose={() => setSealModalOpen(false)}
        title={`Seal ${selectedTxIds.length} SMV(s) with Million Ref (SI)`}
        size="md"
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Original SMV documents remain intact so you can print each SMV PDF and attach them to this SI in Million.
          </Text>
          <TextInput
            label="Million Ref / SI Number"
            placeholder="e.g. SI-202612-001"
            value={sealMillionRef}
            onChange={(e) => setSealMillionRef(e.currentTarget.value)}
            required
          />
          <Group justify="flex-end">
            <Button variant="default" size="xs" onClick={() => setSealModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="xs"
              color="teal"
              loading={sealMut.isPending}
              onClick={() => sealMut.mutate()}
            >
              Seal Record(s)
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Modal: View all SMVs sealed under 1 SI / Million Ref */}
      <Modal
        opened={Boolean(activeSiRef)}
        onClose={() => setActiveSiRef(null)}
        title={activeSiRef ? `Million Ref / SI: ${activeSiRef}` : ""}
        size="lg"
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            {siGroupTxs.length} Stock Movement Voucher(s) sealed under {activeSiRef}:
          </Text>
          <Table withTableBorder verticalSpacing={6}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Movement Number</Table.Th>
                <Table.Th>Date</Table.Th>
                <Table.Th>Type</Table.Th>
                <Table.Th ta="right">Items</Table.Th>
                <Table.Th ta="right">Total</Table.Th>
                <Table.Th ta="right">SMV PDF</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {siGroupTxs.map((t) => (
                <Table.Tr key={t.id}>
                  <Table.Td>
                    <Text size="xs" fw={600}>
                      {t.doc_no}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" c="dimmed">
                      {formatEpochDate(t.tx_date, true)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs">{TX_TYPE_LABELS[t.tx_type] || t.tx_type}</Text>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Text size="xs">{(t.items || []).length} SKU(s)</Text>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Text size="xs" fw={600}>
                      {t.total_qty_ea} EA
                    </Text>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Button
                      size="xs"
                      variant="default"
                      leftSection={<IconFileTypePdf size={14} />}
                      onClick={() => void handleOpenPdfPreview(t)}
                    >
                      Preview SMV
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Stack>
      </Modal>
    </PageContainer>
  );
}

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconFileInvoice,
  IconPlus,
  IconSearch,
  IconUpload,
} from "@tabler/icons-react";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { DataTable } from "../../../../shared/components/DataTable";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import { ConfirmModal } from "../../../../shared/components/ConfirmModal";
import { PdfModule } from "../../../../shared/components/PdfModule";
import {
  createTradeCampaign,
  createTradeCampaignInvoice,
  deleteTradeCampaign,
  deleteTradeCampaignDocument,
  fetchBuyerChains,
  fetchBuyers,
  fetchDocumentPdfBlobUrl,
  fetchEligibleCampaignItems,
  fetchSuppliers,
  fetchTradeCampaigns,
  updateTradeCampaign,
  uploadTradeCampaignDocument,
  type EligibleCampaignItem,
  type TradeCampaignItem,
  type TradeCampaignRecord,
} from "@/lib/api";
import { getPagePermission, getStoredUser } from "@/lib/session";
import { notifyApiError } from "@/lib/notifyApiError";
import { generateTradeCampaignPdfUrl } from "@/lib/tradeCampaignPdf";
import {
  Box,
  Button,
  Divider,
  FileInput,
  Group,
  Menu,
  Modal,
  MultiSelect,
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

type StatusTab = "All" | "Active" | "Upcoming" | "Ended";
type DetailTab = "documents" | "invoices" | "logs";

const CAMPAIGN_TYPES = [
  "RSP Promo",
  "Chiller",
  "Gondola / Shelf Rental",
  "Display / End-Cap",
  "Other",
];

const FEE_TYPES = ["One-Time", "Recurring — Monthly/Range"];

const DOC_LABELS = [
  "Buyer Invoice",
  "Promo Agreement",
  "Gondola / Display Plan",
  "Supporting Document",
];

const TAX_TYPES = [
  { value: "SR9", label: "SR9 (9% GST Excl.)" },
  { value: "SR9i", label: "SR9i (9% GST Incl.)" },
  { value: "ZR", label: "ZR (0% Zero-Rated)" },
  { value: "OS", label: "OS (Out of Scope)" },
];

const PLACEMENT_SUGGESTIONS = ["Chiller", "Gondola", "Whole Shelf", "End-Cap", "Checkout", "Island Display"];

function getTodaySgYmd(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function getCampaignStatus(c: TradeCampaignRecord, todaySg: string): "Active" | "Upcoming" | "Ended" {
  if (c.end_date < todaySg) return "Ended";
  if (c.start_date > todaySg) return "Upcoming";
  return "Active";
}

function formatYmdShort(ymd?: string): string {
  if (!ymd || ymd.length < 10) return ymd || "-";
  const [y, m, d] = ymd.split("-");
  return `${d}/${m}/${y}`;
}

function formatCurrency(val?: number | null): string {
  if (val == null || !Number.isFinite(Number(val))) return "-";
  return `$${Number(val).toFixed(2)}`;
}

function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTimeSg(epochMs?: number): string {
  if (!epochMs) return "-";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Singapore",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(epochMs));
}

export function TradeCampaignPage() {
  const queryClient = useQueryClient();
  const user = getStoredUser();
  const canEdit = getPagePermission(user, "/trade/campaigns") !== "view";

  const [tab, setTab] = useState<StatusTab>("All");
  const [search, setSearch] = useState("");
  const [buyerFilter, setBuyerFilter] = useState<string | null>(null);
  const [supplierFilter, setSupplierFilter] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");

  // Create / Edit Modal state
  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingCampaign, setEditingCampaign] = useState<TradeCampaignRecord | null>(null);
  const [formName, setFormName] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formType, setFormType] = useState("RSP Promo");
  const [formBuyerIds, setFormBuyerIds] = useState<string[]>([]);
  const [formSupplierIds, setFormSupplierIds] = useState<string[]>([]);
  const [formStartDate, setFormStartDate] = useState(() => getTodaySgYmd());
  const [formEndDate, setFormEndDate] = useState(() => getTodaySgYmd());
  const [formFeeType, setFormFeeType] = useState("One-Time");
  const [formFeeAmount, setFormFeeAmount] = useState<number | string>(0);
  const [formItems, setFormItems] = useState<TradeCampaignItem[]>([]);
  const [pickerItemIds, setPickerItemIds] = useState<string[]>([]);

  // Detail Modal state
  const [detailCampaignId, setDetailCampaignId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("documents");
  const [deleteTarget, setDeleteTarget] = useState<TradeCampaignRecord | null>(null);

  // Document Upload state
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [uploadDocLabel, setUploadDocLabel] = useState("Buyer Invoice");
  const [uploadBuyerId, setUploadBuyerId] = useState<string | null>(null);
  const [uploadDesc, setUploadDesc] = useState("");
  const [uploadingDocs, setUploadingDocs] = useState(false);
  const [pdfViewer, setPdfViewer] = useState<{ title: string; url: string } | null>(null);

  // Invoice Generator state
  const [invRecipientType, setInvRecipientType] = useState<"Supplier" | "Buyer" | "Custom">("Supplier");
  const [invRecipientId, setInvRecipientId] = useState<string | null>(null);
  const [invCustomName, setInvCustomName] = useState("");
  const [invCustomCode, setInvCustomCode] = useState("");
  const [invAmount, setInvAmount] = useState<number | string>("");
  const [invTaxType, setInvTaxType] = useState("SR9");
  const [invDescription, setInvDescription] = useState("");

  useEffect(() => {
    return () => {
      if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
    };
  }, [pdfViewer]);

  const campaignsQuery = useQuery({
    queryKey: ["trade-campaigns"],
    queryFn: () => fetchTradeCampaigns(),
  });

  const buyersQuery = useQuery({
    queryKey: ["buyers"],
    queryFn: () => fetchBuyers(),
  });

  const suppliersQuery = useQuery({
    queryKey: ["suppliers"],
    queryFn: () => fetchSuppliers(),
  });

  const chainsQuery = useQuery({
    queryKey: ["buyer-chains", "all"],
    queryFn: () => fetchBuyerChains(),
  });

  const eligibleItemsQuery = useQuery({
    queryKey: ["trade-campaigns-eligible", formBuyerIds.join(","), formSupplierIds.join(",")],
    queryFn: () => fetchEligibleCampaignItems(formBuyerIds, formSupplierIds),
    enabled: formModalOpen && formBuyerIds.length > 0,
  });

  const todaySg = campaignsQuery.data?.today_sg || getTodaySgYmd();
  const campaigns = campaignsQuery.data?.campaigns || [];
  const buyers = buyersQuery.data?.buyers || [];
  const suppliers = suppliersQuery.data?.suppliers || [];

  const buyerMap = useMemo(() => {
    const m = new Map<string, { name: string; code: string; chains: string[] }>();
    const chainsByBuyer = new Map<string, string[]>();
    for (const ch of chainsQuery.data?.chains || []) {
      const list = chainsByBuyer.get(ch.buyer_id) || [];
      if (ch.chain_name && !list.includes(ch.chain_name)) list.push(ch.chain_name);
      chainsByBuyer.set(ch.buyer_id, list);
    }
    for (const b of buyers) {
      m.set(b.id, {
        name: b.buyer_name,
        code: b.company_code || "",
        chains: chainsByBuyer.get(b.id) || [],
      });
    }
    return m;
  }, [buyers, chainsQuery.data?.chains]);

  const getStoreLabels = (c: TradeCampaignRecord): string => {
    const sheetNames = Array.from(
      new Set(
        (c.items || [])
          .map((it) => String(it.sheet_name || "").trim())
          .filter(Boolean)
      )
    );
    if (sheetNames.length > 0) return sheetNames.join(", ");

    const names: string[] = [];
    for (const id of c.buyer_ids || []) {
      const info = buyerMap.get(id);
      if (info?.chains && info.chains.length > 0) {
        for (const ch of info.chains) {
          if (!names.includes(ch)) names.push(ch);
        }
      } else {
        const fallback = info?.name || id;
        if (fallback && !names.includes(fallback)) names.push(fallback);
      }
    }
    return names.join(", ") || "-";
  };

  const supplierMap = useMemo(() => {
    const m = new Map<string, { name: string; code: string }>();
    for (const s of suppliers) {
      m.set(s.id, { name: s.supplier_name, code: s.company_code || "" });
    }
    return m;
  }, [suppliers]);

  const buyerOptions = useMemo(
    () =>
      buyers.map((b) => ({
        value: b.id,
        label: b.company_code ? `${b.company_code} — ${b.buyer_name}` : b.buyer_name,
      })),
    [buyers]
  );

  const supplierOptions = useMemo(
    () =>
      suppliers.map((s) => ({
        value: s.id,
        label: s.company_code ? `${s.company_code} — ${s.supplier_name}` : s.supplier_name,
      })),
    [suppliers]
  );

  const detailCampaign = useMemo(
    () => campaigns.find((c) => c.id === detailCampaignId) || null,
    [campaigns, detailCampaignId]
  );

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: formName.trim(),
        description: formDescription.trim(),
        campaign_type: formType,
        buyer_ids: formBuyerIds,
        supplier_ids: formSupplierIds,
        start_date: formStartDate,
        end_date: formEndDate,
        fee_type: formFeeType,
        fee_amount: Number(formFeeAmount || 0) || 0,
        items: formItems,
      };
      if (editingCampaign) {
        return updateTradeCampaign(editingCampaign.id, payload);
      }
      return createTradeCampaign(payload);
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["trade-campaigns"] });
      setFormModalOpen(false);
      notifications.show({
        color: "green",
        title: editingCampaign ? "Campaign Updated" : "Campaign Created",
        message: `${res.campaign.name} saved successfully.`,
      });
      if (!editingCampaign && res.campaign?.id) {
        openDetailModal(res.campaign, "documents");
      }
    },
    onError: (err) => notifyApiError(err, "Save Campaign Failed"),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteTradeCampaign(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trade-campaigns"] });
      if (detailCampaignId && deleteTarget?.id === detailCampaignId) {
        setDetailCampaignId(null);
      }
      setDeleteTarget(null);
      notifications.show({
        color: "green",
        title: "Campaign Deleted",
        message: "Trade campaign has been removed.",
      });
    },
    onError: (err) => notifyApiError(err, "Delete Campaign Failed"),
  });

  const deleteDocMutation = useMutation({
    mutationFn: ({ campaignId, docId }: { campaignId: string; docId: string }) =>
      deleteTradeCampaignDocument(campaignId, docId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["trade-campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      notifications.show({
        color: "green",
        title: "Document Removed",
        message: "Supporting document removed from campaign.",
      });
    },
    onError: (err) => notifyApiError(err, "Remove Document Failed"),
  });

  const createInvoiceMutation = useMutation({
    mutationFn: async () => {
      if (!detailCampaign) throw new Error("No campaign selected.");
      const amt = Number(invAmount || 0);
      if (!Number.isFinite(amt) || amt <= 0) {
        throw new Error("Invoice amount must be greater than 0.");
      }
      return createTradeCampaignInvoice(detailCampaign.id, {
        recipient_type: invRecipientType,
        recipient_id: invRecipientType === "Custom" ? "" : invRecipientId || "",
        company_code: invRecipientType === "Custom" ? invCustomCode.trim() : undefined,
        bill_to: invRecipientType === "Custom" ? invCustomName.trim() : undefined,
        amount: amt,
        tax_type: invTaxType,
        description: invDescription.trim() || undefined,
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["trade-campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["tax-invoices"] });
      setInvRecipientId(null);
      setInvCustomName("");
      setInvCustomCode("");
      setInvAmount("");
      setInvDescription("");
      notifications.show({
        color: "green",
        title: "Invoice Generated",
        message: `${res.invoice.inv_number} created and listed in Tax Invoice (Pending Million Invoice).`,
      });
    },
    onError: (err) => notifyApiError(err, "Generate Invoice Failed"),
  });

  const openCreateModal = () => {
    setEditingCampaign(null);
    setFormName("");
    setFormDescription("");
    setFormType("RSP Promo");
    setFormBuyerIds([]);
    setFormSupplierIds([]);
    const today = getTodaySgYmd();
    setFormStartDate(today);
    setFormEndDate(today);
    setFormFeeType("One-Time");
    setFormFeeAmount(0);
    setFormItems([]);
    setPickerItemIds([]);
    setFormModalOpen(true);
  };

  const openEditModal = (c: TradeCampaignRecord) => {
    setEditingCampaign(c);
    setFormName(c.name || "");
    setFormDescription(c.description || "");
    setFormType(c.campaign_type || "RSP Promo");
    setFormBuyerIds(Array.isArray(c.buyer_ids) ? c.buyer_ids : []);
    setFormSupplierIds(Array.isArray(c.supplier_ids) ? c.supplier_ids : []);
    setFormStartDate(c.start_date || getTodaySgYmd());
    setFormEndDate(c.end_date || getTodaySgYmd());
    setFormFeeType(c.fee_type || "One-Time");
    setFormFeeAmount(c.fee_amount ?? 0);
    setFormItems(Array.isArray(c.items) ? c.items : []);
    setPickerItemIds([]);
    setFormModalOpen(true);
  };

  const openDetailModal = (c: TradeCampaignRecord, initialTab: DetailTab = "documents") => {
    setDetailCampaignId(c.id);
    setDetailTab(initialTab);
    setUploadFiles([]);
    setUploadDocLabel("Buyer Invoice");
    setUploadBuyerId(c.buyer_ids?.[0] || null);
    setUploadDesc("");
    setInvRecipientType(c.supplier_ids?.length ? "Supplier" : "Buyer");
    setInvRecipientId(c.supplier_ids?.[0] || c.buyer_ids?.[0] || null);
    setInvCustomName("");
    setInvCustomCode("");
    setInvAmount("");
    setInvTaxType("SR9");
    setInvDescription("");
  };

  useEffect(() => {
    if (campaigns.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const targetId = params.get("id")?.trim();
    if (!targetId) return;
    const match = campaigns.find((c) => c.id === targetId);
    if (match) {
      openDetailModal(match, "invoices");
      params.delete("id");
      const nextSearch = params.toString();
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}`
      );
    }
  }, [campaigns]);

  const handleAddSelectedItems = () => {
    if (pickerItemIds.length === 0) return;
    const eligible = eligibleItemsQuery.data?.items || [];
    const eligibleMap = new Map<string, EligibleCampaignItem>();
    for (const it of eligible) {
      eligibleMap.set(it.buyer_sheet_item_id, it);
    }
    const existingIds = new Set(formItems.map((i) => i.buyer_sheet_item_id));
    const additions: TradeCampaignItem[] = [];
    for (const itemId of pickerItemIds) {
      if (existingIds.has(itemId)) continue;
      const src = eligibleMap.get(itemId);
      if (!src) continue;
      additions.push({
        buyer_sheet_item_id: src.buyer_sheet_item_id,
        sheet_id: src.sheet_id,
        sheet_name: src.sheet_name,
        buyer_id: src.buyer_id,
        buyer_sku: src.buyer_sku,
        product_sku: src.product_sku,
        product_name: src.product_name,
        normal_rsp: src.normal_rsp,
        promo_rsp: null,
        placement: formType === "Chiller" ? "Chiller" : formType === "Gondola / Shelf Rental" ? "Gondola" : "",
        notes: "",
      });
    }
    if (additions.length > 0) {
      setFormItems((prev) => [...prev, ...additions]);
    }
    setPickerItemIds([]);
  };

  const handleUploadDocuments = async () => {
    if (!detailCampaign || uploadFiles.length === 0) return;
    setUploadingDocs(true);
    let successCount = 0;
    try {
      for (const file of uploadFiles) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("file_name", file.name);
        fd.append("doc_label", uploadDocLabel);
        fd.append("description", uploadDesc.trim());
        if (uploadBuyerId) fd.append("buyer_id", uploadBuyerId);
        await uploadTradeCampaignDocument(detailCampaign.id, fd);
        successCount += 1;
      }
      queryClient.invalidateQueries({ queryKey: ["trade-campaigns"] });
      queryClient.invalidateQueries({ queryKey: ["documents"] });
      setUploadFiles([]);
      setUploadDesc("");
      notifications.show({
        color: "green",
        title: "Documents Uploaded",
        message: `${successCount} document${successCount > 1 ? "s" : ""} saved to Buyer Documents.`,
      });
    } catch (err) {
      notifyApiError(err, "Document Upload Failed");
    } finally {
      setUploadingDocs(false);
    }
  };

  const handleOpenDocument = async (docId: string, fileName: string) => {
    try {
      const url = await fetchDocumentPdfBlobUrl(docId);
      const lower = (fileName || "").toLowerCase();
      const canInline =
        lower.endsWith(".pdf") ||
        lower.endsWith(".png") ||
        lower.endsWith(".jpg") ||
        lower.endsWith(".jpeg") ||
        lower.endsWith(".webp") ||
        lower.endsWith(".txt");
      if (!canInline) {
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName || "document";
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        return;
      }
      if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
      setPdfViewer({ title: fileName, url });
    } catch (err) {
      notifyApiError(err, "Cannot Open Document");
    }
  };

  const eligibleSelectOptions = useMemo(() => {
    const existing = new Set(formItems.map((i) => i.buyer_sheet_item_id));
    return (eligibleItemsQuery.data?.items || [])
      .filter((it) => !existing.has(it.buyer_sheet_item_id))
      .map((it) => {
        const skuTag = it.buyer_sku ? `[${it.buyer_sku}]` : `[${it.product_sku}]`;
        const rspTag = it.normal_rsp != null ? ` · RSP $${Number(it.normal_rsp).toFixed(2)}` : "";
        const sheetTag = it.sheet_name ? ` — ${it.sheet_name}` : "";
        return {
          value: it.buyer_sheet_item_id,
          label: `${skuTag} ${it.product_name}${sheetTag}${rspTag}`,
        };
      });
  }, [eligibleItemsQuery.data?.items, formItems]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return campaigns.filter((c) => {
      const st = getCampaignStatus(c, todaySg);
      if (tab !== "All" && st !== tab) return false;
      if (buyerFilter && !(c.buyer_ids || []).includes(buyerFilter)) return false;
      if (supplierFilter && !(c.supplier_ids || []).includes(supplierFilter)) return false;
      if (typeFilter && c.campaign_type !== typeFilter) return false;
      if (!q) return true;
      const buyerText = (c.buyer_ids || [])
        .map((id) => buyerMap.get(id)?.name || id)
        .join(" ")
        .toLowerCase();
      const supplierText = (c.supplier_ids || [])
        .map((id) => supplierMap.get(id)?.name || id)
        .join(" ")
        .toLowerCase();
      const skuText = (c.items || [])
        .map((i) => `${i.buyer_sku} ${i.product_sku} ${i.product_name} ${i.placement}`)
        .join(" ")
        .toLowerCase();
      return (
        c.id.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        (c.description || "").toLowerCase().includes(q) ||
        buyerText.includes(q) ||
        supplierText.includes(q) ||
        skuText.includes(q)
      );
    });
  }, [campaigns, todaySg, tab, buyerFilter, supplierFilter, typeFilter, search, buyerMap, supplierMap]);

  const perPage = Math.max(1, Number(pageSize) || 15);
  const totalPages = Math.max(1, Math.ceil(filtered.length / perPage));
  const safePage = Math.min(page, totalPages);
  const paginated = useMemo(
    () => filtered.slice((safePage - 1) * perPage, safePage * perPage),
    [filtered, safePage, perPage]
  );

  const detailTotalBilled = useMemo(() => {
    if (!detailCampaign) return 0;
    return (detailCampaign.invoices || []).reduce(
      (sum, inv) => sum + Number(inv.grand_total || inv.amount || 0),
      0
    );
  }, [detailCampaign]);

  return (
    <PageContainer
      title="Trade Campaign"
      subtitle="Manage retail RSP promos, chiller & gondola display campaigns, buyer documents, and cost-sharing invoices."
      headerRight={
        <Tabs
          value={tab}
          onChange={(v) => {
            setTab((v as StatusTab) || "All");
            setPage(1);
          }}
        >
          <Tabs.List>
            <Tabs.Tab value="All">All</Tabs.Tab>
            <Tabs.Tab value="Active">Active</Tabs.Tab>
            <Tabs.Tab value="Upcoming">Upcoming</Tabs.Tab>
            <Tabs.Tab value="Ended">Ended</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      }
    >
      <Group justify="space-between" mb="sm" gap="sm" wrap="wrap">
        <Group gap="xs" wrap="wrap">
          <TextInput
            placeholder="Search ID, campaign, buyer, supplier, SKU..."
            leftSection={<IconSearch size={14} stroke={1.6} />}
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setPage(1);
            }}
            w={260}
            size="xs"
          />
          <Select
            placeholder="All Buyers"
            data={buyerOptions}
            value={buyerFilter}
            onChange={(v) => {
              setBuyerFilter(v);
              setPage(1);
            }}
            clearable
            searchable
            w={180}
            size="xs"
          />
          <Select
            placeholder="All Suppliers"
            data={supplierOptions}
            value={supplierFilter}
            onChange={(v) => {
              setSupplierFilter(v);
              setPage(1);
            }}
            clearable
            searchable
            w={180}
            size="xs"
          />
          <Select
            placeholder="All Types"
            data={CAMPAIGN_TYPES}
            value={typeFilter}
            onChange={(v) => {
              setTypeFilter(v);
              setPage(1);
            }}
            clearable
            w={165}
            size="xs"
          />
        </Group>

        {canEdit && (
          <Button
            size="xs"
            leftSection={<IconPlus size={14} stroke={1.6} />}
            onClick={openCreateModal}
          >
            Add Campaign
          </Button>
        )}
      </Group>

      <DataTable
        loading={campaignsQuery.isLoading}
        empty={!campaignsQuery.isLoading && paginated.length === 0}
        emptyText="No trade campaigns found."
        minWidth={820}
        pagination={{
          page: safePage,
          totalPages,
          pageSize,
          onPageChange: setPage,
          onPageSizeChange: (v: string) => {
            setPageSize(v);
            setPage(1);
          },
          totalCount: filtered.length,
          countLabel: "campaigns",
        }}
        header={
          <Table.Tr>
            <Table.Th>Store</Table.Th>
            <Table.Th w={150}>Type</Table.Th>
            <Table.Th w={175}>Date Range</Table.Th>
            <Table.Th>Campaign</Table.Th>
            <Table.Th w={155}>Fee</Table.Th>
            <Table.Th w={150} ta="right">
              Action
            </Table.Th>
          </Table.Tr>
        }
      >
        {paginated.map((c) => {
          const st = getCampaignStatus(c, todaySg);
          const storeLabels = getStoreLabels(c);
          const supplierLabels = (c.supplier_ids || [])
            .map((id) => supplierMap.get(id)?.name || id)
            .join(", ");
          const feeShortLabel = c.fee_type?.toLowerCase().startsWith("rec")
            ? "Recurring"
            : "One-Time";
          const startParts = (c.start_date || "").slice(0, 10).split("-");
          const endParts = (c.end_date || "").slice(0, 10).split("-");
          const rangeText =
            startParts.length === 3 && endParts.length === 3
              ? startParts[0] === endParts[0]
                ? `${startParts[2]}/${startParts[1]} - ${endParts[2]}/${endParts[1]}/${endParts[0]}`
                : `${startParts[2]}/${startParts[1]}/${startParts[0]} - ${endParts[2]}/${endParts[1]}/${endParts[0]}`
              : `${formatYmdShort(c.start_date)} - ${formatYmdShort(c.end_date)}`;

          const openCampaignPdf = () => {
            const url = generateTradeCampaignPdfUrl({
              campaign: c,
              buyerNames: storeLabels,
              supplierNames: supplierLabels || "All Suppliers",
              statusLabel: st,
            });
            setPdfViewer({
              title: `${c.id} — ${c.name}`,
              url,
            });
          };

          return (
            <Table.Tr key={c.id}>
              <Table.Td>
                <Text size="xs" fw={500} lineClamp={1}>
                  {storeLabels}
                </Text>
                <Text size="xs" c="dimmed" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {c.id}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs">{c.campaign_type}</Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {rangeText}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" fw={500}>
                  {c.name}
                </Text>
                {c.description && (
                  <Text size="xs" c="dimmed" lineClamp={1}>
                    {c.description}
                  </Text>
                )}
              </Table.Td>
              <Table.Td>
                <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatCurrency(c.fee_amount)} {feeShortLabel}
                </Text>
              </Table.Td>
              <Table.Td ta="right">
                <TableSplitButton label="View Details" onClick={openCampaignPdf}>
                  {canEdit && (
                    <Menu.Item onClick={() => openEditModal(c)}>Edit</Menu.Item>
                  )}
                  <Menu.Item onClick={() => openDetailModal(c, "logs")}>
                    Logs
                  </Menu.Item>
                  <Menu.Item onClick={() => openDetailModal(c, "invoices")}>
                    Invoice Register
                  </Menu.Item>
                  <Menu.Item onClick={() => openDetailModal(c, "documents")}>
                    Document Register
                  </Menu.Item>
                  {canEdit && (
                    <>
                      <Menu.Divider />
                      <Menu.Item color="red" onClick={() => setDeleteTarget(c)}>
                        Delete
                      </Menu.Item>
                    </>
                  )}
                </TableSplitButton>
              </Table.Td>
            </Table.Tr>
          );
        })}
      </DataTable>

      {/* Create / Edit Campaign Modal */}
      <Modal
        opened={formModalOpen}
        onClose={() => setFormModalOpen(false)}
        title={editingCampaign ? `Edit Campaign — ${editingCampaign.id}` : "New Trade Campaign"}
        size="xl"
        centered
      >
        <Stack gap="sm">
          <SimpleGrid cols={2} spacing="sm">
            <TextInput
              label="Campaign Name"
              placeholder="e.g. Q2 Chiller Placement / Hari Raya RSP Promo"
              required
              size="xs"
              value={formName}
              onChange={(e) => setFormName(e.currentTarget.value)}
            />
            <Select
              label="Campaign Type"
              data={CAMPAIGN_TYPES}
              size="xs"
              value={formType}
              onChange={(v) => setFormType(v || "RSP Promo")}
            />
          </SimpleGrid>

          <Textarea
            label="Short Description"
            placeholder="Describe promo mechanics, shelf placement, gondola terms, or remarks..."
            minRows={2}
            size="xs"
            value={formDescription}
            onChange={(e) => setFormDescription(e.currentTarget.value)}
          />

          <SimpleGrid cols={2} spacing="sm">
            <MultiSelect
              label="Involved Buyers"
              placeholder="Select one or more buyers..."
              data={buyerOptions}
              value={formBuyerIds}
              onChange={(vals) => {
                setFormBuyerIds(vals);
                setPickerItemIds([]);
              }}
              searchable
              clearable
              required
              size="xs"
            />
            <MultiSelect
              label="Involved Suppliers (Optional SKU Filter)"
              placeholder="Filter SKUs by supplier goods..."
              data={supplierOptions}
              value={formSupplierIds}
              onChange={(vals) => {
                setFormSupplierIds(vals);
                setPickerItemIds([]);
              }}
              searchable
              clearable
              size="xs"
            />
          </SimpleGrid>

          <SimpleGrid cols={4} spacing="sm">
            <TextInput
              label="Start Date"
              type="date"
              required
              size="xs"
              value={formStartDate}
              onChange={(e) => setFormStartDate(e.currentTarget.value)}
            />
            <TextInput
              label="End Date"
              type="date"
              required
              size="xs"
              value={formEndDate}
              onChange={(e) => setFormEndDate(e.currentTarget.value)}
            />
            <Select
              label="Fee Type"
              data={FEE_TYPES}
              size="xs"
              value={formFeeType}
              onChange={(v) => setFormFeeType(v || "One-Time")}
            />
            <NumberInput
              label="Fee Amount ($)"
              min={0}
              decimalScale={2}
              fixedDecimalScale
              hideControls
              size="xs"
              value={formFeeAmount}
              onChange={(v) => setFormFeeAmount(v)}
            />
          </SimpleGrid>

          <Divider label="Involved Items (From Selected Buyer Listing)" labelPosition="left" my={4} />

          {formBuyerIds.length === 0 ? (
            <Text size="xs" c="dimmed">
              Select at least one Buyer above to pick SKUs from their Buyer Listing.
            </Text>
          ) : (
            <Stack gap="xs">
              <Group align="flex-end" gap="xs">
                <MultiSelect
                  style={{ flex: 1 }}
                  label={
                    formSupplierIds.length > 0
                      ? "Add Buyer Listing SKUs (Filtered by Selected Buyers & Suppliers)"
                      : "Add Buyer Listing SKUs (Displayed by Buyer SKU)"
                  }
                  placeholder={
                    eligibleItemsQuery.isLoading
                      ? "Loading buyer listing items..."
                      : eligibleSelectOptions.length === 0
                        ? "No matching buyer listing items found"
                        : "Search by Buyer SKU or product name..."
                  }
                  data={eligibleSelectOptions}
                  value={pickerItemIds}
                  onChange={setPickerItemIds}
                  searchable
                  clearable
                  size="xs"
                  disabled={eligibleItemsQuery.isLoading}
                />
                <Button
                  size="xs"
                  variant="default"
                  onClick={handleAddSelectedItems}
                  disabled={pickerItemIds.length === 0}
                >
                  Add Selected
                </Button>
              </Group>

              {formItems.length > 0 && (
                <ScrollArea.Autosize mah={260}>
                  <Table striped highlightOnHover verticalSpacing="xs">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th w={110}>Buyer SKU</Table.Th>
                        <Table.Th>Product</Table.Th>
                        <Table.Th w={85} ta="right">
                          Normal RSP
                        </Table.Th>
                        <Table.Th w={115}>Promo RSP ($)</Table.Th>
                        <Table.Th w={155}>Placement / Display</Table.Th>
                        <Table.Th w={75} ta="right">
                          Action
                        </Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {formItems.map((it, idx) => (
                        <Table.Tr key={`${it.buyer_sheet_item_id}-${idx}`}>
                          <Table.Td>
                            <Text size="xs" fw={500}>
                              {it.buyer_sku || "-"}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{it.product_name}</Text>
                            <Text size="xs" c="dimmed">
                              {it.product_sku}
                              {it.sheet_name ? ` · ${it.sheet_name}` : ""}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                              {formatCurrency(it.normal_rsp)}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              placeholder="Normal"
                              min={0}
                              decimalScale={2}
                              hideControls
                              value={it.promo_rsp ?? ""}
                              onChange={(v) =>
                                setFormItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx
                                      ? { ...row, promo_rsp: v === "" ? null : Number(v) }
                                      : row
                                  )
                                )
                              }
                            />
                          </Table.Td>
                          <Table.Td>
                            <TextInput
                              size="xs"
                              placeholder="e.g. Chiller / Gondola"
                              list="tc-placement-options"
                              value={it.placement || ""}
                              onChange={(e) => {
                                const val = e.currentTarget.value;
                                setFormItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, placement: val } : row
                                  )
                                );
                              }}
                            />
                          </Table.Td>
                          <Table.Td ta="right">
                            <Button
                              size="xs"
                              variant="subtle"
                              color="red"
                              onClick={() =>
                                setFormItems((prev) => prev.filter((_, i) => i !== idx))
                              }
                            >
                              Remove
                            </Button>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea.Autosize>
              )}
              <datalist id="tc-placement-options">
                {PLACEMENT_SUGGESTIONS.map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </Stack>
          )}

          <Group justify="flex-end" mt="xs">
            <Button size="xs" variant="default" onClick={() => setFormModalOpen(false)}>
              Cancel
            </Button>
            <Button
              size="xs"
              loading={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
              disabled={!formName.trim() || formBuyerIds.length === 0 || !formStartDate || !formEndDate}
            >
              {editingCampaign ? "Save Changes" : "Create Campaign"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Campaign Detail Modal */}
      <Modal
        opened={Boolean(detailCampaign)}
        onClose={() => setDetailCampaignId(null)}
        title={detailCampaign ? `${detailCampaign.id} — ${detailCampaign.name}` : "Campaign Detail"}
        size="xl"
        centered
      >
        {detailCampaign && (
          <Stack gap="sm">
            <SimpleGrid cols={4} spacing="xs">
              <Box>
                <Text size="xs" c="dimmed">
                  Status & Type
                </Text>
                <Text
                  size="xs"
                  fw={600}
                  c={
                    getCampaignStatus(detailCampaign, todaySg) === "Active"
                      ? "green"
                      : getCampaignStatus(detailCampaign, todaySg) === "Upcoming"
                        ? "blue"
                        : "dimmed"
                  }
                >
                  {getCampaignStatus(detailCampaign, todaySg)} · {detailCampaign.campaign_type}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Date Range
                </Text>
                <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatYmdShort(detailCampaign.start_date)} – {formatYmdShort(detailCampaign.end_date)}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Campaign Fee ({detailCampaign.fee_type})
                </Text>
                <Text size="xs" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatCurrency(detailCampaign.fee_amount)}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Total Billed / Net Cost
                </Text>
                <Text size="xs" fw={600} c="teal" style={{ fontVariantNumeric: "tabular-nums" }}>
                  {formatCurrency(detailTotalBilled)} /{" "}
                  {formatCurrency((detailCampaign.fee_amount || 0) - detailTotalBilled)}
                </Text>
              </Box>
            </SimpleGrid>

            <SimpleGrid cols={2} spacing="xs">
              <Box>
                <Text size="xs" c="dimmed">
                  Buyers
                </Text>
                <Text size="xs">
                  {(detailCampaign.buyer_ids || [])
                    .map((id) => buyerMap.get(id)?.name || id)
                    .join(", ") || "-"}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Suppliers
                </Text>
                <Text size="xs">
                  {(detailCampaign.supplier_ids || [])
                    .map((id) => supplierMap.get(id)?.name || id)
                    .join(", ") || "All Suppliers"}
                </Text>
              </Box>
            </SimpleGrid>

            {detailCampaign.description && (
              <Text size="xs" c="dimmed">
                {detailCampaign.description}
              </Text>
            )}

            <Tabs
              value={detailTab}
              onChange={(v) => setDetailTab((v as DetailTab) || "documents")}
            >
              <Tabs.List>
                <Tabs.Tab value="documents">Document Register</Tabs.Tab>
                <Tabs.Tab value="invoices">Invoice Register</Tabs.Tab>
                <Tabs.Tab value="logs">Logs</Tabs.Tab>
              </Tabs.List>

              <Tabs.Panel value="logs" pt="sm">
                {(detailCampaign.logs || []).length === 0 ? (
                  <Text size="xs" c="dimmed">
                    No activity logs recorded yet.
                  </Text>
                ) : (
                  <ScrollArea.Autosize mah={320}>
                    <Table striped highlightOnHover verticalSpacing="xs">
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th w={145}>Date &amp; Time</Table.Th>
                          <Table.Th w={150}>Action</Table.Th>
                          <Table.Th w={130}>By</Table.Th>
                          <Table.Th>Details</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {[...(detailCampaign.logs || [])]
                          .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0))
                          .map((log, idx) => (
                            <Table.Tr key={`${log.timestamp}-${idx}`}>
                              <Table.Td>
                                <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                                  {formatDateTimeSg(log.timestamp)}
                                </Text>
                              </Table.Td>
                              <Table.Td>
                                <Text size="xs" fw={500}>
                                  {log.action}
                                </Text>
                              </Table.Td>
                              <Table.Td>
                                <Text size="xs">{log.actor || "-"}</Text>
                              </Table.Td>
                              <Table.Td>
                                <Text size="xs" c="dimmed">
                                  {log.detail || "-"}
                                </Text>
                              </Table.Td>
                            </Table.Tr>
                          ))}
                      </Table.Tbody>
                    </Table>
                  </ScrollArea.Autosize>
                )}
              </Tabs.Panel>

              <Tabs.Panel value="documents" pt="sm">
                <Stack gap="sm">
                  {canEdit && (
                    <Stack gap="xs">
                      <SimpleGrid cols={3} spacing="xs">
                        <Select
                          label="Document Type"
                          data={DOC_LABELS}
                          size="xs"
                          value={uploadDocLabel}
                          onChange={(v) => setUploadDocLabel(v || "Supporting Document")}
                        />
                        <Select
                          label="Buyer Folder (Buyer Documents)"
                          data={buyerOptions.filter((b) =>
                            (detailCampaign.buyer_ids || []).includes(b.value)
                          )}
                          size="xs"
                          value={uploadBuyerId}
                          onChange={setUploadBuyerId}
                          placeholder="Select buyer"
                        />
                        <TextInput
                          label="Note (Optional)"
                          placeholder="e.g. Retailer invoice #1234"
                          size="xs"
                          value={uploadDesc}
                          onChange={(e) => setUploadDesc(e.currentTarget.value)}
                        />
                      </SimpleGrid>
                      <Group align="flex-end" gap="xs">
                        <FileInput
                          style={{ flex: 1 }}
                          label="Select Files (Multiple Allowed)"
                          placeholder="Choose PDF, images, Excel, or Word files..."
                          multiple
                          clearable
                          size="xs"
                          value={uploadFiles}
                          onChange={setUploadFiles}
                        />
                        <Button
                          size="xs"
                          leftSection={<IconUpload size={14} stroke={1.6} />}
                          loading={uploadingDocs}
                          disabled={uploadFiles.length === 0}
                          onClick={handleUploadDocuments}
                        >
                          Upload to Buyer Documents
                        </Button>
                      </Group>
                    </Stack>
                  )}

                  <Divider />

                  {(detailCampaign.documents || []).length === 0 ? (
                    <Text size="xs" c="dimmed">
                      No supporting documents uploaded yet. Uploaded files are automatically saved in Buyer Documents.
                    </Text>
                  ) : (
                    <Table striped highlightOnHover verticalSpacing="xs">
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th>File Name</Table.Th>
                          <Table.Th w={140}>Label</Table.Th>
                          <Table.Th w={80} ta="right">
                            Size
                          </Table.Th>
                          <Table.Th w={135}>Uploaded</Table.Th>
                          <Table.Th w={130} ta="right">
                            Actions
                          </Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {(detailCampaign.documents || []).map((doc) => (
                          <Table.Tr key={doc.document_id}>
                            <Table.Td>
                              <Text size="xs" fw={500}>
                                {doc.file_name}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs">{doc.doc_label}</Text>
                            </Table.Td>
                            <Table.Td ta="right">
                              <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                                {formatFileSize(doc.file_size)}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" c="dimmed">
                                {formatDateTimeSg(doc.uploaded_at)}
                              </Text>
                            </Table.Td>
                            <Table.Td ta="right">
                              <Group gap="xs" justify="flex-end" wrap="nowrap">
                                <Button
                                  size="xs"
                                  variant="default"
                                  onClick={() => handleOpenDocument(doc.document_id, doc.file_name)}
                                >
                                  View
                                </Button>
                                {canEdit && (
                                  <Button
                                    size="xs"
                                    variant="subtle"
                                    color="red"
                                    loading={deleteDocMutation.isPending}
                                    onClick={() =>
                                      deleteDocMutation.mutate({
                                        campaignId: detailCampaign.id,
                                        docId: doc.document_id,
                                      })
                                    }
                                  >
                                    Remove
                                  </Button>
                                )}
                              </Group>
                            </Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  )}
                </Stack>
              </Tabs.Panel>

              <Tabs.Panel value="invoices" pt="sm">
                <Stack gap="sm">
                  {canEdit && (
                    <Stack gap="xs">
                      <SimpleGrid cols={3} spacing="xs">
                        <Select
                          label="Recipient Type"
                          data={["Supplier", "Buyer", "Custom"]}
                          size="xs"
                          value={invRecipientType}
                          onChange={(v) => {
                            const next = (v as "Supplier" | "Buyer" | "Custom") || "Supplier";
                            setInvRecipientType(next);
                            setInvRecipientId(null);
                          }}
                        />
                        {invRecipientType === "Supplier" && (
                          <Select
                            label="Select Supplier"
                            placeholder="Search supplier by code or name..."
                            data={supplierOptions}
                            searchable
                            size="xs"
                            value={invRecipientId}
                            onChange={setInvRecipientId}
                          />
                        )}
                        {invRecipientType === "Buyer" && (
                          <Select
                            label="Select Buyer"
                            placeholder="Search buyer by code or name..."
                            data={buyerOptions}
                            searchable
                            size="xs"
                            value={invRecipientId}
                            onChange={setInvRecipientId}
                          />
                        )}
                        {invRecipientType === "Custom" && (
                          <TextInput
                            label="Custom Recipient Name"
                            placeholder="Company or payer name"
                            size="xs"
                            value={invCustomName}
                            onChange={(e) => setInvCustomName(e.currentTarget.value)}
                          />
                        )}
                        <NumberInput
                          label="Invoice Base Amount ($)"
                          placeholder="0.00"
                          min={0}
                          decimalScale={2}
                          fixedDecimalScale
                          hideControls
                          size="xs"
                          value={invAmount}
                          onChange={setInvAmount}
                        />
                      </SimpleGrid>

                      <SimpleGrid cols={invRecipientType === "Custom" ? 3 : 2} spacing="xs">
                        {invRecipientType === "Custom" && (
                          <TextInput
                            label="Company Code (Optional)"
                            placeholder="CUSTOM"
                            size="xs"
                            value={invCustomCode}
                            onChange={(e) => setInvCustomCode(e.currentTarget.value)}
                          />
                        )}
                        <Select
                          label="Tax Type"
                          data={TAX_TYPES}
                          size="xs"
                          value={invTaxType}
                          onChange={(v) => setInvTaxType(v || "SR9")}
                        />
                        <TextInput
                          label="Description (Optional)"
                          placeholder={`Trade Campaign: ${detailCampaign.name}`}
                          size="xs"
                          value={invDescription}
                          onChange={(e) => setInvDescription(e.currentTarget.value)}
                        />
                      </SimpleGrid>

                      <Group justify="flex-end">
                        <Button
                          size="xs"
                          leftSection={<IconFileInvoice size={14} stroke={1.6} />}
                          loading={createInvoiceMutation.isPending}
                          onClick={() => createInvoiceMutation.mutate()}
                          disabled={
                            !invAmount ||
                            Number(invAmount) <= 0 ||
                            (invRecipientType === "Custom"
                              ? !invCustomName.trim()
                              : !invRecipientId)
                          }
                        >
                          Generate Cost-Sharing Invoice
                        </Button>
                      </Group>
                    </Stack>
                  )}

                  <Divider />

                  {(detailCampaign.invoices || []).length === 0 ? (
                    <Text size="xs" c="dimmed">
                      No cost-sharing invoices generated yet. Generated invoices appear in Documents → Tax Invoice with Pending Million Invoice status.
                    </Text>
                  ) : (
                    <Table striped highlightOnHover verticalSpacing="xs">
                      <Table.Thead>
                        <Table.Tr>
                          <Table.Th w={110}>Invoice #</Table.Th>
                          <Table.Th>Recipient</Table.Th>
                          <Table.Th w={100}>Code</Table.Th>
                          <Table.Th w={90} ta="right">
                            Base ($)
                          </Table.Th>
                          <Table.Th w={95} ta="right">
                            Total ($)
                          </Table.Th>
                          <Table.Th w={145}>Tax Invoice Status</Table.Th>
                        </Table.Tr>
                      </Table.Thead>
                      <Table.Tbody>
                        {(detailCampaign.invoices || []).map((inv) => (
                          <Table.Tr key={inv.invoice_id}>
                            <Table.Td>
                              <Text size="xs" fw={600}>
                                {inv.inv_number}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs">{inv.bill_to}</Text>
                              <Text size="xs" c="dimmed">
                                {inv.recipient_type} · {inv.description}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs">{inv.company_code}</Text>
                            </Table.Td>
                            <Table.Td ta="right">
                              <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                                {formatCurrency(inv.amount)}
                              </Text>
                            </Table.Td>
                            <Table.Td ta="right">
                              <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                                {formatCurrency(inv.grand_total)}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              {inv.million_inv_number ? (
                                <Text
                                  size="xs"
                                  fw={500}
                                  c={inv.invoice_status === "Paid" ? "green" : "teal"}
                                >
                                  {inv.million_inv_number}
                                  {inv.invoice_status ? ` · ${inv.invoice_status}` : ""}
                                </Text>
                              ) : (
                                <Text size="xs" c="orange">
                                  Pending Million Invoice
                                </Text>
                              )}
                            </Table.Td>
                          </Table.Tr>
                        ))}
                      </Table.Tbody>
                    </Table>
                  )}
                </Stack>
              </Tabs.Panel>
            </Tabs>

            <Group justify="space-between" mt="xs">
              {canEdit ? (
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => {
                    const target = detailCampaign;
                    setDetailCampaignId(null);
                    openEditModal(target);
                  }}
                >
                  Edit Campaign
                </Button>
              ) : (
                <Box />
              )}
              <Button size="xs" variant="default" onClick={() => setDetailCampaignId(null)}>
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <ConfirmModal
        opened={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
        title="Delete Trade Campaign"
        message={`Are you sure you want to delete "${deleteTarget?.name || ""}"? Existing Tax Invoices and Buyer Documents will remain intact.`}
        confirmLabel="Delete"
        confirmColor="red"
        loading={deleteMutation.isPending}
      />

      <PdfModule
        opened={Boolean(pdfViewer)}
        onClose={() => {
          if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
          setPdfViewer(null);
        }}
        title={pdfViewer?.title || "Document Preview"}
        pdfUrl={pdfViewer?.url || null}
      />
    </PageContainer>
  );
}

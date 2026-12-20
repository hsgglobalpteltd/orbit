import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconFileTypeXml,
  IconLock,
  IconLockOpen,
  IconRefresh,
  IconSearch,
} from "@tabler/icons-react";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { DataTable } from "../../../../shared/components/DataTable";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import {
  buildArchiveAccountingPdfBlobUrl,
  buildTiktokOutputInvoicePdfBlobUrl,
  buildTiktokOutputPdfBlobUrl,
  generateB2BPdfBlobUrl,
  generateReturnPdfBlobUrl,
  type B2BDocType,
  type ReturnDocType,
} from "../../../../shared/lib/pdfGenerator";
import {
  fetchBuyers,
  fetchCatalogProducts,
  type OrderRecord,
  type ReturnOrderRecord,
} from "@/lib/api";
import { getStoredUser } from "@/lib/session";
import { notifyApiError } from "@/lib/notifyApiError";
import {
  fetchCreditNotes,
  fetchTaxInvoices,
  formatEpochDate,
  parseMillionXmlRecords,
  resetAccountingArchive,
  resetAccountingMonth,
  toggleAccountingLock,
  updateAccountingArchive,
  verifyAccountingXml,
  type AccountingArchiveItem,
  type AccountingLogEntry,
  type UnifiedCreditNoteRow,
  type UnifiedTaxInvoiceRow,
} from "@/lib/warehouseApi";
import {
  Anchor,
  Box,
  Button,
  Center,
  Checkbox,
  FileInput,
  Group,
  Menu,
  Modal,
  MultiSelect,
  NumberInput,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Tooltip,
  notifications,
} from "@/ui";

type RowAny = UnifiedTaxInvoiceRow & Partial<UnifiedCreditNoteRow>;

function getSgCurrentMonth(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date())
    .slice(0, 7);
}

function shiftMonth(ym: string, delta: number): string {
  const m = ym.match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function buildPastMonthOptions(count = 24): Array<{ value: string; label: string }> {
  const cur = getSgCurrentMonth();
  const out: Array<{ value: string; label: string }> = [];
  for (let i = 1; i <= count; i++) {
    const ym = shiftMonth(cur, -i);
    out.push({ value: ym, label: ym });
  }
  return out;
}

function formatPaymentDueTooltip(dateMs?: number, termPay?: string): string {
  const term = String(termPay || "").trim();
  if (!dateMs) return term && term.toUpperCase() !== "COD" ? `${term} terms` : "No invoice date";
  const lower = term.toLowerCase();
  const isZeroDays = lower === "cash" || lower === "cod" || lower === "0 days" || lower === "0";
  const m = term.match(/(\d+)/);
  const days = isZeroDays ? 0 : m ? Number(m[1]) : 0;
  const dueMs = Number(dateMs) + (Number.isFinite(days) ? days : 0) * 24 * 60 * 60 * 1000;
  const monthYear = new Intl.DateTimeFormat("en-SG", {
    timeZone: "Asia/Singapore",
    month: "long",
    year: "numeric",
  }).format(new Date(dueMs));

  const isPast = dueMs < Date.now();
  const prefix = isPast ? "Payment made in" : "Payment will be made in";
  if (isZeroDays || !term || term === "-") {
    return `${prefix} ${monthYear}`;
  }
  return `${prefix} ${monthYear}, ${term} terms`;
}

function buildAllMonthOptions(count = 36): Array<{ value: string; label: string }> {
  const cur = getSgCurrentMonth();
  const out: Array<{ value: string; label: string }> = [];
  for (let i = 0; i < count; i++) {
    const ym = shiftMonth(cur, -i);
    out.push({ value: ym, label: ym });
  }
  return out;
}

export function AccountingDocsPanel({ kind }: { kind: "invoice" | "cn" }) {
  const isCn = kind === "cn";
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const actorName = currentUser?.name || currentUser?.email || "Operator";
  const curMonth = getSgCurrentMonth();

  const [activeTab, setActiveTab] = useState<"all" | "inspect">("all");
  const [fromMonth, setFromMonth] = useState<string>(() => shiftMonth(curMonth, -1));
  const [toMonth, setToMonth] = useState<string>(() => curMonth);
  const [filterSource, setFilterSource] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");
  const pageSizeNum = Number(pageSize) || 15;

  const [pdfModal, setPdfModal] = useState<{
    open: boolean;
    title: string;
    url: string | null;
    loading: boolean;
  }>({ open: false, title: "", url: null, loading: false });

  const [logsModalRow, setLogsModalRow] = useState<RowAny | null>(null);

  // Verify XML Modal
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [verifyMonths, setVerifyMonths] = useState<string[]>([shiftMonth(curMonth, -1)]);
  const [verifyFile, setVerifyFile] = useState<File | null>(null);

  // Reset Month Import Modal
  const [resetMonthOpen, setResetMonthOpen] = useState(false);
  const [resetMonthVal, setResetMonthVal] = useState<string | null>(shiftMonth(curMonth, -1));

  // Edit Imported Archive Modal
  const [editRow, setEditRow] = useState<RowAny | null>(null);
  const [editIsCashSales, setEditIsCashSales] = useState(false);
  const [editBuyerId, setEditBuyerId] = useState<string | null>(null);
  const [editItems, setEditItems] = useState<AccountingArchiveItem[]>([]);

  const allMonthOptions = useMemo(() => buildAllMonthOptions(36), []);
  const pastMonthOptions = useMemo(() => buildPastMonthOptions(36), []);

  const handleFromMonthChange = (val: string | null) => {
    if (!val) return;
    let nextFrom = val;
    let nextTo = toMonth;
    if (nextFrom > nextTo) nextTo = nextFrom;
    const [fy, fm] = nextFrom.split("-").map(Number);
    const [ty, tm] = nextTo.split("-").map(Number);
    if ((ty - fy) * 12 + (tm - fm) + 1 > 12) {
      nextTo = shiftMonth(nextFrom, 11);
      if (nextTo > curMonth) nextTo = curMonth;
    }
    setFromMonth(nextFrom);
    setToMonth(nextTo);
    setPage(1);
  };

  const handleToMonthChange = (val: string | null) => {
    if (!val) return;
    let nextTo = val;
    let nextFrom = fromMonth;
    if (nextTo < nextFrom) nextFrom = nextTo;
    const [fy, fm] = nextFrom.split("-").map(Number);
    const [ty, tm] = nextTo.split("-").map(Number);
    if ((ty - fy) * 12 + (tm - fm) + 1 > 12) {
      nextFrom = shiftMonth(nextTo, -11);
    }
    setFromMonth(nextFrom);
    setToMonth(nextTo);
    setPage(1);
  };

  const query = useQuery({
    queryKey: ["accounting-docs", kind, activeTab, fromMonth, toMonth],
    queryFn: async () => {
      if (isCn) {
        const res = await fetchCreditNotes({ from_month: fromMonth, to_month: toMonth, tab: activeTab });
        return res.records as unknown as RowAny[];
      }
      const res = await fetchTaxInvoices({ from_month: fromMonth, to_month: toMonth, tab: activeTab });
      return res.records as unknown as RowAny[];
    },
  });

  const buyersQuery = useQuery({
    queryKey: ["buyers-all-for-accounting"],
    queryFn: fetchBuyers,
    enabled: Boolean(editRow),
    staleTime: 5 * 60_000,
  });

  const catalogQuery = useQuery({
    queryKey: ["catalog-products-accounting"],
    queryFn: fetchCatalogProducts,
    enabled: Boolean(editRow),
    staleTime: 10 * 60_000,
  });

  const registeredSkusSet = useMemo(() => {
    const set = new Set<string>();
    for (const p of catalogQuery.data?.products || []) {
      const s = String(p.sku || "").trim().toUpperCase();
      if (s) set.add(s);
    }
    return set;
  }, [catalogQuery.data]);

  const allRecords = query.data || [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRecords.filter((r) => {
      if (filterSource && r.source !== filterSource) return false;
      if (q) {
        const refNo = isCn ? r.cn_number : r.invoice_number;
        const hay = `${r.doc_number} ${refNo || ""} ${r.bill_to} ${r.source} ${r.ref_document}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRecords, filterSource, search, isCn]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSizeNum));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * pageSizeNum, safePage * pageSizeNum);

  const openPdfUrl = async (title: string, loader: () => Promise<string>) => {
    setPdfModal({ open: true, title, url: null, loading: true });
    try {
      const url = await loader();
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

  const handleOpenMainPdf = (r: RowAny) => {
    const refNo = (isCn ? r.cn_number : r.invoice_number) || "";
    if (r.record_origin === "import" || (r.is_locked && !r.b2b_order && !r.tiktok_record && !r.return_order)) {
      void openPdfUrl(
        `${isCn ? "Credit Note" : "Tax Invoice"} (${refNo || r.doc_number}) — ${r.bill_to}`,
        () =>
          buildArchiveAccountingPdfBlobUrl({
            kind,
            ref_number: refNo || r.doc_number,
            doc_date: Number(isCn ? r.cn_date : r.invoice_date) || 0,
            bill_to: r.bill_to,
            billing_address: r.billing_address,
            term_pay: r.term_pay,
            total: Number(r.total || 0),
            items: r.snapshot_payload?.items || [],
          })
      );
      return;
    }

    if (!isCn && r.source === "TikTok" && r.tiktok_record) {
      const rec = r.tiktok_record;
      void openPdfUrl(`Tax Invoice (${refNo || "INV"}) — ${r.bill_to}`, () =>
        buildTiktokOutputInvoicePdfBlobUrl(rec)
      );
      return;
    }
    if (!isCn && (r.source === "B2B" || r.source === "Cash Sales") && r.b2b_order) {
      const ord = r.b2b_order as unknown as OrderRecord;
      void openPdfUrl(`Tax Invoice (${refNo || r.doc_number}) — ${r.bill_to}`, () =>
        generateB2BPdfBlobUrl(ord, "INV")
      );
      return;
    }
    if (isCn && r.source === "B2B Return" && r.return_order) {
      const ret = r.return_order as unknown as ReturnOrderRecord;
      void openPdfUrl(`Credit Note (${refNo || r.doc_number}) — ${r.bill_to}`, () =>
        generateReturnPdfBlobUrl(ret, "CN")
      );
      return;
    }

    notifications.show({
      color: "blue",
      title: `${isCn ? "CN" : "Invoice"} ${refNo || "Pending Million"}`,
      message: `${r.source} · ${r.bill_to} · Total $${Number(r.total || 0).toFixed(2)}`,
    });
  };

  const handleOpenRefDocPdf = (
    r: RowAny,
    rd: { doc_type: string; label: string; doc_number: string }
  ) => {
    if (!isCn && r.source === "TikTok" && r.tiktok_record && rd.doc_type === "TO") {
      const rec = r.tiktok_record;
      void openPdfUrl(`TikTok Output (${rec.output_month}) — ${rec.shop_name}`, () =>
        buildTiktokOutputPdfBlobUrl(rec)
      );
      return;
    }
    if (
      !isCn &&
      (r.source === "B2B" || r.source === "Cash Sales") &&
      r.b2b_order &&
      (rd.doc_type === "PO" || rd.doc_type === "DO" || rd.doc_type === "GDN" || rd.doc_type === "INV")
    ) {
      const ord = r.b2b_order as unknown as OrderRecord;
      void openPdfUrl(`${rd.label} (${rd.doc_number}) — ${r.bill_to}`, () =>
        generateB2BPdfBlobUrl(ord, rd.doc_type as B2BDocType)
      );
      return;
    }
    if (
      isCn &&
      r.source === "B2B Return" &&
      r.return_order &&
      (rd.doc_type === "RTV" || rd.doc_type === "GRTN" || rd.doc_type === "CN")
    ) {
      const ret = r.return_order as unknown as ReturnOrderRecord;
      void openPdfUrl(`${rd.label} (${rd.doc_number}) — ${r.bill_to}`, () =>
        generateReturnPdfBlobUrl(ret, rd.doc_type as ReturnDocType)
      );
      return;
    }
    notifications.show({
      color: "blue",
      title: `${rd.label} ${rd.doc_number}`,
      message: `${r.source} · ${r.bill_to}`,
    });
  };

  const toggleLockMutation = useMutation({
    mutationFn: (r: RowAny) =>
      toggleAccountingLock({
        kind,
        id: r.id,
        ref_number: String((isCn ? r.cn_number : r.invoice_number) || ""),
        actor: actorName,
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["accounting-docs", kind] });
      notifications.show({
        color: "green",
        title: res.is_locked ? "Locked" : "Unlocked",
        message: res.is_locked
          ? "Archive record locked."
          : "Archive record unlocked for editing.",
      });
    },
    onError: (err) => notifyApiError(err, "Cannot Unlock"),
  });

  const verifyXmlMutation = useMutation({
    mutationFn: async () => {
      if (!verifyFile) throw new Error("Select a Million XML file first.");
      if (verifyMonths.length === 0) throw new Error("Select at least one past month.");
      const text = await verifyFile.text();
      const parsed = parseMillionXmlRecords(text);
      if (parsed.length === 0) throw new Error("No invoice/CN records found in XML.");
      return verifyAccountingXml({
        kind,
        selected_months: verifyMonths,
        actor: actorName,
        records: parsed,
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["accounting-docs", kind] });
      setVerifyOpen(false);
      setVerifyFile(null);
      notifications.show({
        color: res.mismatches > 0 ? "orange" : "green",
        title: isCn ? "CN Verification Complete" : "Invoice Verification Complete",
        message: `${res.verified_locked} Verified & Locked · ${res.imported_archive} Imported Archive · ${res.mismatches} Mismatches`,
      });
    },
    onError: (err) => notifyApiError(err, "Verification Failed"),
  });

  const resetMonthMutation = useMutation({
    mutationFn: () => {
      if (!resetMonthVal) throw new Error("Select a past month to reset.");
      return resetAccountingMonth({ kind, month: resetMonthVal });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["accounting-docs", kind] });
      setResetMonthOpen(false);
      notifications.show({
        color: "green",
        title: "Month Reset",
        message: `Cleared imported archive records for ${res.month}. You can re-upload now.`,
      });
    },
    onError: (err) => notifyApiError(err, "Reset Failed"),
  });

  const saveEditMutation = useMutation({
    mutationFn: () => {
      if (!editRow) throw new Error("No record selected.");
      return updateAccountingArchive(editRow.id, {
        kind,
        buyer_id: editIsCashSales ? undefined : editBuyerId || undefined,
        is_cash_sales: editIsCashSales,
        items: editItems,
        actor: actorName,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accounting-docs", kind] });
      setEditRow(null);
      notifications.show({
        color: "green",
        title: "Saved",
        message: "Imported record updated.",
      });
    },
    onError: (err) => notifyApiError(err, "Save Failed"),
  });

  const resetOriginalMutation = useMutation({
    mutationFn: (id: string) => resetAccountingArchive(id, { kind, actor: actorName }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["accounting-docs", kind] });
      setEditRow(null);
      notifications.show({
        color: "green",
        title: "Reset to Original",
        message: "Restored original raw XML data.",
      });
    },
    onError: (err) => notifyApiError(err, "Reset Failed"),
  });

  const openEditModal = (r: RowAny) => {
    setEditRow(r);
    setEditIsCashSales(r.term_pay === "Cash" && !r.buyer_id);
    setEditBuyerId(r.buyer_id || null);
    setEditItems(
      Array.isArray(r.snapshot_payload?.items) && r.snapshot_payload.items.length > 0
        ? r.snapshot_payload.items.map((it) => ({
            sku: String(it.sku || ""),
            product_name: String(it.product_name || ""),
            qty: Number(it.qty || 1),
            unit_price: Number(it.unit_price || 0),
            tax_type: it.tax_type === "ZR" ? "ZR" : "SR9",
            approved: Boolean(it.approved),
          }))
        : []
    );
  };

  const editCalcTotal = useMemo(() => {
    let sum = 0;
    for (const it of editItems) {
      const line = Number(it.qty || 0) * Number(it.unit_price || 0);
      sum += it.tax_type === "ZR" ? line : line * 1.09;
    }
    return Math.round(sum * 100) / 100;
  }, [editItems]);

  const sourceOptions = isCn
    ? ["B2B Return", "Consignment Return", "Archive", "Mismatch"]
    : ["B2B", "Cash Sales", "TikTok", "Consignment", "Archive", "Mismatch"];

  return (
    <PageContainer
      title={isCn ? "Credit Notes" : "Tax Invoices"}
      subtitle={
        isCn
          ? "Unified Million Credit Notes, XML verification snapshots, and archive imports."
          : "Unified Million Tax Invoices, XML verification snapshots, and archive imports."
      }
      headerRight={
        <Tabs
          value={activeTab}
          onChange={(v) => {
            setActiveTab(v === "inspect" ? "inspect" : "all");
            setPage(1);
          }}
        >
          <Tabs.List>
            <Tabs.Tab value="all">{isCn ? "Credit Notes" : "Tax Invoices"}</Tabs.Tab>
            <Tabs.Tab value="inspect">To Be Inspect</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      }
    >
      <Stack gap="sm" flex={1} mih={0}>
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs" wrap="wrap">
            {activeTab === "all" && (
              <>
                <Select
                  size="sm"
                  w={125}
                  data={allMonthOptions}
                  value={fromMonth}
                  onChange={handleFromMonthChange}
                />
                <Text size="xs" c="dimmed">
                  to
                </Text>
                <Select
                  size="sm"
                  w={125}
                  data={allMonthOptions}
                  value={toMonth}
                  onChange={handleToMonthChange}
                />
              </>
            )}
            <Select
              size="sm"
              w={150}
              clearable
              placeholder="All Sources"
              data={sourceOptions}
              value={filterSource}
              onChange={(val) => {
                setFilterSource(val);
                setPage(1);
              }}
            />
            <TextInput
              size="sm"
              w={220}
              placeholder={isCn ? "Search Doc, CN, Bill To..." : "Search Doc, Invoice, Bill To..."}
              leftSection={<IconSearch size={15} stroke={1.6} />}
              value={search}
              onChange={(e) => {
                setSearch(e.currentTarget.value);
                setPage(1);
              }}
            />
          </Group>

          <Group gap="xs" wrap="nowrap">
            <Button
              size="sm"
              variant="default"
              leftSection={<IconRefresh size={15} stroke={1.6} />}
              onClick={() => setResetMonthOpen(true)}
            >
              Reset Month Import
            </Button>
            <Button
              size="sm"
              leftSection={<IconFileTypeXml size={15} stroke={1.6} />}
              onClick={() => setVerifyOpen(true)}
            >
              {isCn ? "Verify CN" : "Verify Invoice"}
            </Button>
          </Group>
        </Group>

        <DataTable
          loading={query.isLoading}
          empty={filtered.length === 0}
          emptyText={
            activeTab === "inspect"
              ? "Nothing to inspect."
              : isCn
              ? "No Credit Notes found."
              : "No Tax Invoices found."
          }
          pagination={{
            page: safePage,
            totalPages,
            pageSize,
            onPageChange: setPage,
            onPageSizeChange: setPageSize,
            totalCount: filtered.length,
            countLabel: isCn ? "Credit Notes" : "Invoices",
          }}
          header={
            <Table.Tr>
              <Table.Th w={44} ta="center"></Table.Th>
              <Table.Th w={135}>Doc Number</Table.Th>
              <Table.Th w={145}>{isCn ? "CN Number" : "Invoice Number"}</Table.Th>
              <Table.Th w={105}>{isCn ? "CN Date" : "Invoice Date"}</Table.Th>
              <Table.Th w={110}>Source</Table.Th>
              <Table.Th>Bill To</Table.Th>
              <Table.Th w={140}>Ref Document</Table.Th>
              <Table.Th w={110} ta="right">
                Total
              </Table.Th>
              <Table.Th w={140}>Action</Table.Th>
            </Table.Tr>
          }
        >
          {paged.map((r) => {
            const refNo = isCn ? r.cn_number : r.invoice_number;
            const dateVal = isCn ? r.cn_date : r.invoice_date;
            const isImport = r.record_origin === "import";
            const isLocked = Boolean(r.is_locked);
            const canEdit = isImport && !isLocked;

            return (
              <Table.Tr
                key={r.id}
                style={
                  r.is_mismatch
                    ? { backgroundColor: "rgba(239, 68, 68, 0.08)" }
                    : undefined
                }
              >
                <Table.Td ta="center">
                  <button
                    type="button"
                    onClick={() => {
                      if (isLocked || isImport) toggleLockMutation.mutate(r);
                    }}
                    disabled={!isLocked && !isImport}
                    title={
                      isLocked
                        ? "Locked (click to check/unlock)"
                        : isImport
                        ? "Unlocked (click to lock)"
                        : "Only verified via Million XML"
                    }
                    style={{
                      background: "transparent",
                      border: "none",
                      padding: 2,
                      cursor: isLocked || isImport ? "pointer" : "default",
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: isLocked ? "var(--mantine-color-text)" : "var(--mantine-color-dimmed)",
                    }}
                  >
                    {isLocked ? (
                      <IconLock size={15} stroke={1.6} />
                    ) : (
                      <IconLockOpen size={15} stroke={1.6} />
                    )}
                  </button>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" ff="monospace" fw={500}>
                    {r.doc_number}
                  </Text>
                </Table.Td>
                <Table.Td>
                  {r.pending_million || !refNo ? (
                    <Text size="xs" fw={600} c="red.6">
                      Pending Million
                    </Text>
                  ) : (
                    <Anchor
                      component="button"
                      type="button"
                      size="xs"
                      fw={700}
                      c={r.is_mismatch ? "red.6" : "var(--mantine-color-text)"}
                      onClick={() => handleOpenMainPdf(r)}
                    >
                      {refNo}
                    </Anchor>
                  )}
                </Table.Td>
                <Table.Td>
                  <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                    {formatEpochDate(dateVal)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c={r.is_mismatch ? "red.6" : undefined} fw={r.is_mismatch ? 600 : 400}>
                    {r.source}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" fw={500}>
                    {r.bill_to}
                  </Text>
                  {r.mismatch_reason && (
                    <Text size="xs" c="red.6">
                      {r.mismatch_reason}
                    </Text>
                  )}
                </Table.Td>
                <Table.Td>
                  {Array.isArray(r.ref_docs) && r.ref_docs.length > 0 ? (
                    <Group gap={10} wrap="nowrap">
                      {r.ref_docs.map((rd) => (
                        <Anchor
                          key={`${rd.doc_type}-${rd.doc_number}`}
                          component="button"
                          type="button"
                          size="xs"
                          fw={700}
                          c="var(--mantine-color-text)"
                          title={`${rd.label}: ${rd.doc_number}`}
                          onClick={() => handleOpenRefDocPdf(r, rd)}
                        >
                          {rd.label}
                        </Anchor>
                      ))}
                    </Group>
                  ) : (
                    <Text size="xs" c="dimmed">
                      -
                    </Text>
                  )}
                </Table.Td>
                <Table.Td ta="right">
                  <Tooltip label={formatPaymentDueTooltip(dateVal, r.term_pay)} withArrow>
                    <Text
                      size="xs"
                      fw={500}
                      style={{ fontVariantNumeric: "tabular-nums", cursor: "help" }}
                    >
                      ${Number(r.total || 0).toFixed(2)}
                    </Text>
                  </Tooltip>
                </Table.Td>
                <Table.Td>
                  <TableSplitButton
                    label={canEdit ? "Edit" : "View"}
                    onClick={() => (canEdit ? openEditModal(r) : handleOpenMainPdf(r))}
                  >
                    {canEdit && (
                      <Menu.Item onClick={() => handleOpenMainPdf(r)}>View</Menu.Item>
                    )}
                    <Menu.Item onClick={() => setLogsModalRow(r)}>Logs</Menu.Item>
                    {canEdit && r.edited_data && (
                      <Menu.Item
                        color="orange"
                        onClick={() => resetOriginalMutation.mutate(r.id)}
                      >
                        Reset to Original
                      </Menu.Item>
                    )}
                  </TableSplitButton>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </DataTable>
      </Stack>

      {/* Verify Invoice / CN XML Modal */}
      <Modal
        opened={verifyOpen}
        onClose={() => {
          if (!verifyXmlMutation.isPending) setVerifyOpen(false);
        }}
        title={isCn ? "Verify CN (Million XML)" : "Verify Invoice (Million XML)"}
        size="md"
        centered
      >
        <Stack gap="md">
          <Text size="xs" c="dimmed">
            Select past month(s) and upload Million XML. Matching records lock & snapshot automatically; unmatched past records are archived without affecting orders or stock.
          </Text>
          <MultiSelect
            label="Months to Verify / Import (Current month disabled)"
            placeholder="Select past month(s)..."
            searchable
            data={pastMonthOptions}
            value={verifyMonths}
            onChange={setVerifyMonths}
          />
          <FileInput
            label="Million XML File (.xml)"
            placeholder="Choose .xml file..."
            accept=".xml,text/xml,application/xml"
            value={verifyFile}
            onChange={setVerifyFile}
          />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setVerifyOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={verifyXmlMutation.isPending}
              disabled={!verifyFile || verifyMonths.length === 0}
              onClick={() => verifyXmlMutation.mutate()}
            >
              {isCn ? "Verify & Import CN" : "Verify & Import Invoice"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Reset Month Import Modal */}
      <Modal
        opened={resetMonthOpen}
        onClose={() => {
          if (!resetMonthMutation.isPending) setResetMonthOpen(false);
        }}
        title="Reset Month Import"
        size="sm"
        centered
      >
        <Stack gap="md">
          <Text size="xs" c="dimmed">
            Clears all imported archive & mismatch records for the selected past month so you can re-upload the XML. Verified live records and stock are not touched.
          </Text>
          <Select
            label="Select Past Month"
            data={pastMonthOptions}
            value={resetMonthVal}
            onChange={setResetMonthVal}
            searchable
          />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setResetMonthOpen(false)}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={resetMonthMutation.isPending}
              disabled={!resetMonthVal}
              onClick={() => resetMonthMutation.mutate()}
            >
              Reset Month
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Edit Imported Record Modal */}
      <Modal
        opened={Boolean(editRow)}
        onClose={() => {
          if (!saveEditMutation.isPending) setEditRow(null);
        }}
        title={`Edit Imported ${isCn ? "CN" : "Invoice"} — ${
          (editRow && (isCn ? editRow.cn_number : editRow.invoice_number)) || ""
        }`}
        size="xl"
        centered
      >
        {editRow && (
          <Stack gap="md">
            <Group justify="space-between" align="flex-end" wrap="wrap">
              <Checkbox
                label="Assign to Cash Sales"
                checked={editIsCashSales}
                onChange={(e) => {
                  const checked = e.currentTarget.checked;
                  setEditIsCashSales(checked);
                  if (checked) setEditBuyerId(null);
                }}
              />
              {!editIsCashSales && (
                <Select
                  label="Assign Buyer (from Buyer Registry)"
                  placeholder="Select buyer..."
                  w={360}
                  searchable
                  clearable
                  data={(buyersQuery.data?.buyers || []).map((b) => ({
                    value: b.id,
                    label: b.company_details?.company_name
                      ? `${b.company_details.company_name} (${b.buyer_name})`
                      : b.buyer_name,
                  }))}
                  value={editBuyerId}
                  onChange={setEditBuyerId}
                />
              )}
            </Group>

            <Group justify="space-between" align="center">
              <Text size="xs" fw={600}>
                Line Items (Total must match original: ${Number(editRow.total || 0).toFixed(2)})
              </Text>
              <Button
                size="xs"
                variant="default"
                onClick={() =>
                  setEditItems((prev) => [
                    ...prev,
                    { sku: "", product_name: "", qty: 1, unit_price: 0, tax_type: "SR9" },
                  ])
                }
              >
                Add Item
              </Button>
            </Group>

            <ScrollArea mah={320} style={{ border: "1px solid var(--mantine-color-default-border)", borderRadius: "var(--mantine-radius-default)" }}>
              <Table striped verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th w={210}>SKU</Table.Th>
                    <Table.Th>Description</Table.Th>
                    <Table.Th w={75}>Qty</Table.Th>
                    <Table.Th w={95}>Unit Price</Table.Th>
                    <Table.Th w={75}>Tax</Table.Th>
                    <Table.Th w={95}>Approve</Table.Th>
                    <Table.Th w={75}>Action</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {editItems.map((it, idx) => {
                    const isRegistered =
                      Boolean(it.sku?.trim()) &&
                      registeredSkusSet.has(it.sku.trim().toUpperCase());
                    return (
                    <Table.Tr key={idx}>
                      <Table.Td>
                        <Select
                          size="xs"
                          searchable
                          clearable
                          placeholder="Assign SKU..."
                          data={(catalogQuery.data?.products || []).map((p) => ({
                            value: p.sku,
                            label: `${p.sku} — ${p.product_name}`,
                          }))}
                          value={it.sku || null}
                          onChange={(v) => {
                            const prod = (catalogQuery.data?.products || []).find((p) => p.sku === v);
                            setEditItems((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? {
                                      ...row,
                                      sku: v || "",
                                      product_name: prod?.product_name || row.product_name,
                                    }
                                  : row
                              )
                            );
                          }}
                        />
                      </Table.Td>
                      <Table.Td>
                        <TextInput
                          size="xs"
                          value={it.product_name}
                          onChange={(e) => {
                            const val = e.currentTarget.value;
                            setEditItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, product_name: val } : row))
                            );
                          }}
                        />
                      </Table.Td>
                      <Table.Td>
                        <NumberInput
                          size="xs"
                          min={0}
                          value={it.qty}
                          onChange={(v) =>
                            setEditItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, qty: Number(v || 0) } : row))
                            )
                          }
                        />
                      </Table.Td>
                      <Table.Td>
                        <NumberInput
                          size="xs"
                          min={0}
                          decimalScale={2}
                          value={it.unit_price}
                          onChange={(v) =>
                            setEditItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, unit_price: Number(v || 0) } : row
                              )
                            )
                          }
                        />
                      </Table.Td>
                      <Table.Td>
                        <Select
                          size="xs"
                          data={["SR9", "ZR"]}
                          value={it.tax_type || "SR9"}
                          onChange={(v) =>
                            setEditItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, tax_type: v === "ZR" ? "ZR" : "SR9" } : row
                              )
                            )
                          }
                        />
                      </Table.Td>
                      <Table.Td>
                        {isRegistered ? (
                          <Text size="xs" c="green.7" fw={500}>
                            Registered
                          </Text>
                        ) : (
                          <Button
                            size="compact-xs"
                            variant={it.approved ? "filled" : "default"}
                            color={it.approved ? "green" : undefined}
                            onClick={() =>
                              setEditItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, approved: !row.approved } : row
                                )
                              )
                            }
                          >
                            {it.approved ? "Approved" : "Approve"}
                          </Button>
                        )}
                      </Table.Td>
                      <Table.Td>
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          color="red"
                          onClick={() => setEditItems((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          Remove
                        </Button>
                      </Table.Td>
                    </Table.Tr>
                    );
                  })}
                  {editItems.length === 0 && (
                    <Table.Tr>
                      <Table.Td colSpan={7}>
                        <Center py="md">
                          <Text size="xs" c="dimmed">
                            No items in XML. Click Add Item if you want to assign SKUs.
                          </Text>
                        </Center>
                      </Table.Td>
                    </Table.Tr>
                  )}
                </Table.Tbody>
              </Table>
            </ScrollArea>

            <Group justify="space-between" align="center">
              <Group gap="xs">
                {editRow.edited_data && (
                  <Button
                    size="xs"
                    variant="default"
                    color="orange"
                    loading={resetOriginalMutation.isPending}
                    onClick={() => resetOriginalMutation.mutate(editRow.id)}
                  >
                    Reset to Original
                  </Button>
                )}
              </Group>
              <Group gap="md" align="center">
                {editItems.length > 0 && (
                  <Text
                    size="xs"
                    fw={600}
                    c={
                      Math.abs(editCalcTotal - Number(editRow.total || 0)) > 0.05
                        ? "red.6"
                        : "green.7"
                    }
                  >
                    Items Total: ${editCalcTotal.toFixed(2)} / Original: $
                    {Number(editRow.total || 0).toFixed(2)}
                  </Text>
                )}
                <Button variant="default" onClick={() => setEditRow(null)}>
                  Cancel
                </Button>
                <Button loading={saveEditMutation.isPending} onClick={() => saveEditMutation.mutate()}>
                  Save Changes
                </Button>
              </Group>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Logs Modal */}
      <Modal
        opened={Boolean(logsModalRow)}
        onClose={() => setLogsModalRow(null)}
        title={`Logs — ${
          (logsModalRow && (isCn ? logsModalRow.cn_number : logsModalRow.invoice_number)) ||
          logsModalRow?.doc_number ||
          ""
        }`}
        size="md"
        centered
      >
        {logsModalRow && (
          <ScrollArea mah={400}>
            <Stack gap="sm">
              {((logsModalRow.logs || []) as AccountingLogEntry[]).length === 0 ? (
                <Center py="md">
                  <Text size="xs" c="dimmed">
                    No logs recorded yet.
                  </Text>
                </Center>
              ) : (
                (logsModalRow.logs || [])
                  .slice()
                  .reverse()
                  .map((entry, idx) => (
                    <Box
                      key={`${entry.timestamp}-${idx}`}
                      pb="xs"
                      style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
                    >
                      <Group justify="space-between" gap="xs">
                        <Text size="sm" fw={600}>
                          {entry.action}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {new Date(entry.timestamp).toLocaleString("en-SG")}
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
                  ))
              )}
            </Stack>
          </ScrollArea>
        )}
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
    </PageContainer>
  );
}

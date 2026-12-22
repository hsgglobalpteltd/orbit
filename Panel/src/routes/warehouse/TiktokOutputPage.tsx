import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconCheck,
  IconCurrencyDollar,
  IconFileInvoice,
  IconPackage,
  IconPlus,
  IconRefresh,
  IconSpeakerphone,
  IconTrendingDown,
  IconTrendingUp,
  IconTruck,
  IconTruckDelivery,
  IconUsers,
} from "@tabler/icons-react";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { DataTable } from "../../../../shared/components/DataTable";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import {
  buildTiktokOutputInvoicePdfBlobUrl,
  buildTiktokOutputPdfBlobUrl,
} from "../../../../shared/lib/pdfGenerator";
import { fetchCatalogProducts, fetchTiktokShops } from "@/lib/api";
import {
  confirmTiktokOutput,
  fetchTiktokOutputs,
  formatEpochDate,
  previewTiktokOutput,
  refetchTiktokOutput,
  saveTiktokOutput,
  saveTiktokOutputAds,
  uploadTiktokOutputInvoice,
  type TiktokOutputPreview,
  type TiktokOutputRecord,
} from "@/lib/warehouseApi";
import { Alert } from "@mantine/core";
import {
  Anchor,
  Box,
  Button,
  Divider,
  FileInput,
  Group,
  Menu,
  Modal,
  NumberInput,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  notifications,
} from "@/ui";

function getSgDateParts(): { year: number; month: number; day: number } {
  const iso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const [y, m, d] = iso.split("-").map(Number);
  return { year: y, month: m, day: d };
}

function buildMonthOptions(existingMonthsForShop: Set<string>) {
  const options: Array<{ value: string; label: string; disabled?: boolean }> = [];
  const { year: sgYear, month: sgMonth, day: sgDay } = getSgDateParts();
  for (let i = 0; i < 14; i++) {
    const d = new Date(sgYear, sgMonth - 1 - i, 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const val = `${yyyy}-${mm}`;
    const labelBase = d.toLocaleDateString("en-SG", { month: "short", year: "numeric" });
    const exists = existingMonthsForShop.has(val);
    const isCurrentMonth = i === 0;
    const isPrevMonthLocked = i === 1 && sgDay <= 7;
    const disabled = isCurrentMonth || isPrevMonthLocked || exists;
    let suffix = "";
    if (isCurrentMonth) suffix = " — Current Month";
    else if (isPrevMonthLocked) suffix = " — Available after 7th";
    else if (exists) suffix = " — Already Created";
    options.push({
      value: val,
      label: `${labelBase} (${val})${suffix}`,
      disabled,
    });
  }
  return options;
}

export function TiktokOutputContent({
  selectedShopName,
  hideShopFilter = false,
  createModalSignal = 0,
}: {
  selectedShopName?: string | null;
  hideShopFilter?: boolean;
  createModalSignal?: number;
} = {}) {
  const queryClient = useQueryClient();
  const [filterShop, setFilterShop] = useState<string | null>(null);
  const effectiveShopFilter = selectedShopName !== undefined ? selectedShopName : filterShop;
  const [filterYear, setFilterYear] = useState<string | null>(null);
  const [filterQuarter, setFilterQuarter] = useState<string | null>(null);
  const [filterMonth, setFilterMonth] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");

  // Create Summary Output Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedShopId, setSelectedShopId] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<TiktokOutputPreview | null>(null);

  // DO Modal (Input Million DO Number only)
  const [doTarget, setDoTarget] = useState<TiktokOutputRecord | null>(null);
  const [doNumberInput, setDoNumberInput] = useState("");

  // Invoice Modal (Input Million INV Number & Amount)
  const [invTarget, setInvTarget] = useState<TiktokOutputRecord | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceAmount, setInvoiceAmount] = useState<number>(0);
  const [existingProofFiles, setExistingProofFiles] = useState<
    Array<{ name: string; url: string; uploaded_at?: number }>
  >([]);
  const [pendingProofFiles, setPendingProofFiles] = useState<File[]>([]);

  // Ads Record Modal
  const [adsTarget, setAdsTarget] = useState<TiktokOutputRecord | null>(null);
  const [adsRows, setAdsRows] = useState<
    Array<{
      id: string;
      date: string;
      amount: number;
      image_url: string;
      image_name: string;
      file: File | null;
    }>
  >([]);

  // Ref Document / Items Viewers
  const [viewDoc, setViewDoc] = useState<{
    type: "DO" | "INV";
    record: TiktokOutputRecord;
  } | null>(null);
  const [viewItemsRecord, setViewItemsRecord] = useState<TiktokOutputRecord | null>(null);
  const [toPdfModal, setToPdfModal] = useState<{
    open: boolean;
    title: string;
    url: string | null;
    loading: boolean;
  }>({ open: false, title: "", url: null, loading: false });

  const openToPdf = async (r: TiktokOutputRecord) => {
    setToPdfModal({
      open: true,
      title: `TikTok Output — ${r.shop_name} (${r.output_month})`,
      url: null,
      loading: true,
    });
    try {
      const catData = await queryClient.ensureQueryData({
        queryKey: ["catalog-products", "all"],
        queryFn: fetchCatalogProducts,
      });
      const packSizeBySku: Record<string, number> = {};
      for (const p of catData?.products || []) {
        const skuUpper = String(p.sku || "").trim().toUpperCase();
        const ps = Number(p.pack_size) || 0;
        if (skuUpper && ps > 0) packSizeBySku[skuUpper] = ps;
      }
      const url = await buildTiktokOutputPdfBlobUrl(r, packSizeBySku);
      setToPdfModal((p) => ({ ...p, url, loading: false }));
    } catch (err) {
      setToPdfModal({ open: false, title: "", url: null, loading: false });
      notifications.show({
        color: "red",
        title: "PDF Failed",
        message: err instanceof Error ? err.message : "Could not generate TikTok Output PDF.",
      });
    }
  };

  const openInvPdf = async (r: TiktokOutputRecord) => {
    setToPdfModal({
      open: true,
      title: `Tax Invoice (${r.invoice_number || "INV"}) — ${r.shop_name} (${r.output_month})`,
      url: null,
      loading: true,
    });
    try {
      const url = await buildTiktokOutputInvoicePdfBlobUrl(r);
      setToPdfModal((p) => ({ ...p, url, loading: false }));
    } catch (err) {
      setToPdfModal({ open: false, title: "", url: null, loading: false });
      notifications.show({
        color: "red",
        title: "PDF Failed",
        message: err instanceof Error ? err.message : "Could not generate Invoice PDF.",
      });
    }
  };

  const outputsQuery = useQuery({
    queryKey: ["tiktok-outputs"],
    queryFn: () => fetchTiktokOutputs(),
  });

  const shopsQuery = useQuery({
    queryKey: ["tiktok", "shops"],
    queryFn: fetchTiktokShops,
  });

  const shops = shopsQuery.data?.shops || [];
  const selectedShopObj = shops.find((s) => s.id === selectedShopId) || null;

  const existingMonthsForSelectedShop = useMemo(() => {
    const set = new Set<string>();
    if (!selectedShopObj) return set;
    for (const r of outputsQuery.data?.records || []) {
      if (r.shop_name === selectedShopObj.name) {
        set.add(r.output_month);
      }
    }
    return set;
  }, [outputsQuery.data, selectedShopObj]);

  const monthOptions = useMemo(
    () => buildMonthOptions(existingMonthsForSelectedShop),
    [existingMonthsForSelectedShop]
  );

  const allRecords = outputsQuery.data?.records || [];

  const shopFilterOptions = useMemo(() => {
    const names = new Set<string>();
    for (const s of shops) {
      if (s.name?.trim()) names.add(s.name.trim());
    }
    for (const r of allRecords) {
      if (r.shop_name?.trim()) names.add(r.shop_name.trim());
    }
    return Array.from(names)
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ value: name, label: name }));
  }, [shops, allRecords]);

  const yearFilterOptions = useMemo(() => {
    const yrs = new Set<string>([String(getSgDateParts().year)]);
    for (const r of allRecords) {
      const y = String(r.output_month || "").split("-")[0];
      if (/^\d{4}$/.test(y)) yrs.add(y);
    }
    return Array.from(yrs)
      .sort((a, b) => b.localeCompare(a))
      .map((y) => ({ value: y, label: y }));
  }, [allRecords]);

  const monthFilterOptions = useMemo(() => {
    const allMonths = [
      { value: "01", label: "Jan (01)", q: "Q1" },
      { value: "02", label: "Feb (02)", q: "Q1" },
      { value: "03", label: "Mar (03)", q: "Q1" },
      { value: "04", label: "Apr (04)", q: "Q2" },
      { value: "05", label: "May (05)", q: "Q2" },
      { value: "06", label: "Jun (06)", q: "Q2" },
      { value: "07", label: "Jul (07)", q: "Q3" },
      { value: "08", label: "Aug (08)", q: "Q3" },
      { value: "09", label: "Sep (09)", q: "Q3" },
      { value: "10", label: "Oct (10)", q: "Q4" },
      { value: "11", label: "Nov (11)", q: "Q4" },
      { value: "12", label: "Dec (12)", q: "Q4" },
    ];
    return filterQuarter
      ? allMonths.filter((m) => m.q === filterQuarter)
      : allMonths;
  }, [filterQuarter]);

  useEffect(() => {
    if (createModalSignal > 0) {
      setSelectedShopId(shops[0]?.id || null);
      setSelectedMonth(null);
      setPreviewData(null);
      setCreateOpen(true);
    }
  }, [createModalSignal, shops]);

  const records = useMemo(() => {
    const filtered = allRecords.filter((r) => {
      if (effectiveShopFilter && r.shop_name !== effectiveShopFilter) return false;
      const [yr, mo] = String(r.output_month || "").split("-");
      if (filterYear && yr !== filterYear) return false;
      if (filterQuarter && mo) {
        const mNum = Number(mo);
        const q = mNum <= 3 ? "Q1" : mNum <= 6 ? "Q2" : mNum <= 9 ? "Q3" : "Q4";
        if (q !== filterQuarter) return false;
      }
      if (filterMonth && mo !== filterMonth) return false;
      return true;
    });
    return [...filtered].sort((a, b) => {
      const monthCmp = (b.output_month || "").localeCompare(a.output_month || "");
      if (monthCmp !== 0) return monthCmp;
      return (a.shop_name || "").localeCompare(b.shop_name || "");
    });
  }, [allRecords, effectiveShopFilter, filterYear, filterQuarter, filterMonth]);

  const prevSalesById = useMemo(() => {
    const byShop = new Map<string, TiktokOutputRecord[]>();
    for (const r of allRecords) {
      const arr = byShop.get(r.shop_name) || [];
      arr.push(r);
      byShop.set(r.shop_name, arr);
    }
    const map = new Map<string, number>();
    for (const arr of byShop.values()) {
      arr.sort((a, b) => (a.output_month || "").localeCompare(b.output_month || ""));
      for (let i = 1; i < arr.length; i++) {
        map.set(arr[i].id, Number(arr[i - 1].customer_paid_amount) || 0);
      }
    }
    return map;
  }, [allRecords]);

  const limitNum = Number(pageSize) || 15;
  const totalPages = Math.max(1, Math.ceil(records.length / limitNum));
  const pagedRecords = useMemo(
    () => records.slice((page - 1) * limitNum, page * limitNum),
    [records, page, limitNum]
  );

  const fetchPreviewMut = useMutation({
    mutationFn: () => {
      if (!selectedShopObj || !selectedMonth) {
        throw new Error("Please select both Shop and Month.");
      }
      return previewTiktokOutput({
        shop_id: selectedShopObj.id,
        shop_name: selectedShopObj.name,
        month: selectedMonth,
      });
    },
    onSuccess: (data) => {
      setPreviewData(data);
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Fetch Failed", message: err.message });
    },
  });

  const saveSummaryMut = useMutation({
    mutationFn: () => {
      if (!previewData) throw new Error("Please click Fetch Data first.");
      return saveTiktokOutput({
        month: previewData.month,
        shop_id: previewData.shop_id,
        shop_name: previewData.shop_name,
        customer_count: previewData.customer_count,
        customer_paid_amount: previewData.customer_paid_amount,
        order_count: previewData.order_count,
        total_qty: previewData.total_qty,
        total_amount: previewData.total_amount,
        items: previewData.items,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tiktok-outputs"] });
      setCreateOpen(false);
      setPreviewData(null);
      notifications.show({
        color: "green",
        title: "Summary Output Saved",
        message: "Monthly TikTok Output summary created.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const saveDoMut = useMutation({
    mutationFn: () => {
      if (!doTarget) throw new Error("No output record selected.");
      if (!doNumberInput.trim()) throw new Error("Million DO Number is required.");
      return confirmTiktokOutput(doTarget.id, doNumberInput.trim());
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tiktok-outputs"] });
      setDoTarget(null);
      notifications.show({
        color: "green",
        title: "DO Saved",
        message: "Million DO Number recorded.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save DO Failed", message: err.message });
    },
  });

  const saveInvoiceMut = useMutation({
    mutationFn: async () => {
      if (!invTarget) throw new Error("No output record selected.");
      if (!invoiceNumber.trim()) throw new Error("Invoice Number is required.");
      const proofFilesPayload: Array<{ name: string; base64: string }> = [];
      for (const file of pendingProofFiles) {
        const b64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error(`Failed to read ${file.name}.`));
          reader.readAsDataURL(file);
        });
        proofFilesPayload.push({ name: file.name, base64: b64 });
      }
      return uploadTiktokOutputInvoice(invTarget.id, {
        invoice_number: invoiceNumber.trim(),
        invoice_amount: Number(invoiceAmount) || 0,
        proof_files: proofFilesPayload,
        existing_proof_urls: existingProofFiles,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tiktok-outputs"] });
      setInvTarget(null);
      notifications.show({
        color: "green",
        title: "Invoice Saved",
        message: "Invoice number & payment amount updated.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Invoice Failed", message: err.message });
    },
  });

  const refetchMut = useMutation({
    mutationFn: (id: string) => refetchTiktokOutput(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tiktok-outputs"] });
      notifications.show({
        color: "green",
        title: "Re-Fetched",
        message: "TikTok Output totals recalculated from orders.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Re-Fetch Failed", message: err.message });
    },
  });

  const saveAdsMut = useMutation({
    mutationFn: async () => {
      if (!adsTarget) throw new Error("No output record selected.");
      const payload: Array<{
        id?: string;
        date: string;
        amount: number;
        image_url?: string;
        image_name?: string;
        image_base64?: string;
      }> = [];
      for (const row of adsRows) {
        let imageBase64: string | undefined;
        let imageName = row.image_name;
        if (row.file) {
          imageName = row.file.name;
          imageBase64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error(`Failed to read ${row.file?.name || "file"}.`));
            reader.readAsDataURL(row.file!);
          });
        }
        payload.push({
          id: row.id,
          date: row.date,
          amount: Number(row.amount) || 0,
          image_url: row.image_url,
          image_name: imageName,
          image_base64: imageBase64,
        });
      }
      return saveTiktokOutputAds(adsTarget.id, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tiktok-outputs"] });
      setAdsTarget(null);
      notifications.show({
        color: "green",
        title: "Ads Record Saved",
        message: "Spend Ads records updated.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Ads Failed", message: err.message });
    },
  });

  return (
    <>
      <Stack gap="sm" flex={1} mih={0}>
        <Group justify="space-between" wrap="wrap">
          {!hideShopFilter ? (
            <Select
              size="xs"
              w={220}
              clearable
              searchable
              placeholder="All Shops"
              data={shopFilterOptions}
              value={filterShop}
              onChange={(val) => {
                setFilterShop(val);
                setPage(1);
              }}
            />
          ) : (
            <Box />
          )}

          <Group gap="xs" wrap="wrap">
            <Select
              size="xs"
              w={120}
              clearable
              placeholder="All Years"
              data={yearFilterOptions}
              value={filterYear}
              onChange={(val) => {
                setFilterYear(val);
                setPage(1);
              }}
            />
            <Select
              size="xs"
              w={140}
              clearable
              placeholder="All Quarters"
              data={[
                { value: "Q1", label: "Q1 (Jan–Mar)" },
                { value: "Q2", label: "Q2 (Apr–Jun)" },
                { value: "Q3", label: "Q3 (Jul–Sep)" },
                { value: "Q4", label: "Q4 (Oct–Dec)" },
              ]}
              value={filterQuarter}
              onChange={(val) => {
                setFilterQuarter(val);
                setFilterMonth(null);
                setPage(1);
              }}
            />
            <Select
              size="xs"
              w={130}
              clearable
              placeholder="All Months"
              data={monthFilterOptions}
              value={filterMonth}
              onChange={(val) => {
                setFilterMonth(val);
                setPage(1);
              }}
            />
            {!hideShopFilter && (
              <Button
                size="xs"
                leftSection={<IconPlus size={14} />}
                onClick={() => {
                  setSelectedShopId(shops[0]?.id || null);
                  setSelectedMonth(null);
                  setPreviewData(null);
                  setCreateOpen(true);
                }}
              >
                Create Summary Output
              </Button>
            )}
          </Group>
        </Group>

        <DataTable
          loading={outputsQuery.isLoading}
          empty={records.length === 0}
          emptyText='No TikTok Output records yet. Click "Create Summary Output" to start.'
          minWidth={1380}
          pagination={{
            page,
            totalPages,
            pageSize,
            onPageChange: setPage,
            onPageSizeChange: setPageSize,
            totalCount: records.length,
            countLabel: "Records",
          }}
          header={
            <Table.Tr>
              <Table.Th
                w={110}
                style={{
                  position: "sticky",
                  left: 0,
                  zIndex: 4,
                  backgroundColor: "var(--mantine-color-body)",
                  whiteSpace: "nowrap",
                }}
              >
                Ref Document
              </Table.Th>
              <Table.Th
                w={95}
                style={{
                  position: "sticky",
                  left: 110,
                  zIndex: 4,
                  backgroundColor: "var(--mantine-color-body)",
                  borderRight: "1px solid var(--mantine-color-default-border)",
                  whiteSpace: "nowrap",
                }}
              >
                Month
              </Table.Th>
              <Table.Th w={230} style={{ whiteSpace: "nowrap" }}>
                Shop
              </Table.Th>
              <Table.Th w={335} style={{ whiteSpace: "nowrap" }}>
                Customer Spend
              </Table.Th>
              <Table.Th w={135} ta="right" style={{ whiteSpace: "nowrap" }}>
                Amount Received
              </Table.Th>
              <Table.Th w={110} ta="right" style={{ whiteSpace: "nowrap" }}>
                Cost Goods
              </Table.Th>
              <Table.Th w={105} ta="right" style={{ whiteSpace: "nowrap" }}>
                Spend Ads
              </Table.Th>
              <Table.Th w={115} ta="right" style={{ whiteSpace: "nowrap" }}>
                Gross Profit
              </Table.Th>
              <Table.Th
                w={130}
                ta="right"
                style={{
                  position: "sticky",
                  right: 0,
                  zIndex: 4,
                  backgroundColor: "var(--mantine-color-body)",
                  borderLeft: "1px solid var(--mantine-color-default-border)",
                  whiteSpace: "nowrap",
                }}
              >
                Action
              </Table.Th>
            </Table.Tr>
          }
        >
          {pagedRecords.map((r) => {
            const doNo = (r.do_number || r.million_ref || "").trim();
            const hasDo = Boolean(doNo);
            const hasInv = Boolean(r.invoice_number?.trim()) && Number(r.invoice_amount) > 0;
            const custPaidAmt = Number(r.customer_paid_amount) || 0;
            const totalAmt = Number(r.total_amount) || 0;
            const recvAmt = Number(r.invoice_amount) || 0;
            const spendAdsAmt = Array.isArray(r.ads_records)
              ? r.ads_records.reduce((s, a) => s + (Number(a.amount) || 0), 0)
              : 0;
            const grossProfit = recvAmt - totalAmt;
            const prevSales = prevSalesById.get(r.id);
            const salesTrend =
              prevSales === undefined
                ? null
                : custPaidAmt > prevSales
                  ? "up"
                  : custPaidAmt < prevSales
                    ? "down"
                    : null;

            return (
              <Table.Tr key={r.id}>
                <Table.Td
                  style={{
                    position: "sticky",
                    left: 0,
                    zIndex: 1,
                    backgroundColor: "var(--mantine-color-body)",
                  }}
                >
                  <Group gap="xs" wrap="nowrap">
                    <Anchor
                      component="button"
                      type="button"
                      size="xs"
                      fw={700}
                      c="var(--mantine-color-text)"
                      onClick={() => void openToPdf(r)}
                    >
                      TO
                    </Anchor>
                    {hasInv && (
                      <Anchor
                        component="button"
                        type="button"
                        size="xs"
                        fw={700}
                        c="var(--mantine-color-text)"
                        onClick={() => void openInvPdf(r)}
                      >
                        INV
                      </Anchor>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td
                  style={{
                    position: "sticky",
                    left: 110,
                    zIndex: 1,
                    backgroundColor: "var(--mantine-color-body)",
                    borderRight: "1px solid var(--mantine-color-default-border)",
                  }}
                >
                  <Text size="xs" fw={500} style={{ whiteSpace: "nowrap" }}>
                    {r.output_month}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" fw={500} style={{ whiteSpace: "nowrap" }}>
                    {r.shop_name}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Box
                    style={{
                      display: "grid",
                      gridTemplateColumns: "56px 56px 64px 92px 20px",
                      alignItems: "center",
                      columnGap: 8,
                    }}
                  >
                    <Group gap={4} wrap="nowrap" title="Total Customer">
                      <IconUsers size={13} stroke={1.7} />
                      <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                        {Number(r.customer_count || 0)}
                      </Text>
                    </Group>
                    <Group gap={4} wrap="nowrap" title="Total Orders">
                      <IconTruck size={13} stroke={1.7} />
                      <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                        {Number(r.order_count || 0)}
                      </Text>
                    </Group>
                    <Group gap={4} wrap="nowrap" title="Total Items">
                      <IconPackage size={13} stroke={1.7} />
                      <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                        {Number(r.total_qty_ea || 0)}
                      </Text>
                    </Group>
                    <Group gap={2} wrap="nowrap" title="Total Sales">
                      <IconCurrencyDollar size={13} stroke={1.7} />
                      <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                        {custPaidAmt.toFixed(2)}
                      </Text>
                    </Group>
                    <Box style={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
                      {salesTrend === "up" && (
                        <IconTrendingUp size={14} stroke={2} color="#16a34a" title="Higher than previous month" />
                      )}
                      {salesTrend === "down" && (
                        <IconTrendingDown size={14} stroke={2} color="#dc2626" title="Lower than previous month" />
                      )}
                    </Box>
                  </Box>
                </Table.Td>
                <Table.Td ta="right">
                  <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                    ${recvAmt.toFixed(2)}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                    ${totalAmt.toFixed(2)}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                    ${spendAdsAmt.toFixed(2)}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text
                    size="xs"
                    fw={500}
                    c={hasInv && grossProfit < 0 ? "red.6" : undefined}
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {hasInv
                      ? grossProfit < 0
                        ? `-$${Math.abs(grossProfit).toFixed(2)}`
                        : `$${grossProfit.toFixed(2)}`
                      : ""}
                  </Text>
                </Table.Td>
                <Table.Td
                  style={{
                    position: "sticky",
                    right: 0,
                    zIndex: 1,
                    backgroundColor: "var(--mantine-color-body)",
                    borderLeft: "1px solid var(--mantine-color-default-border)",
                  }}
                >
                  <Group justify="flex-end" wrap="nowrap">
                    <TableSplitButton
                      label="View"
                      onClick={() => setViewItemsRecord(r)}
                    >
                      <Menu.Item
                        leftSection={<IconTruckDelivery size={14} />}
                        disabled={hasDo}
                        onClick={() => {
                          setDoTarget(r);
                          setDoNumberInput(doNo);
                        }}
                      >
                        Input DO Number
                      </Menu.Item>
                      <Menu.Item
                        leftSection={<IconFileInvoice size={14} />}
                        onClick={() => {
                          setInvTarget(r);
                          setInvoiceNumber(r.invoice_number || "");
                          setInvoiceAmount(Number(r.invoice_amount) || 0);
                          setExistingProofFiles(
                            Array.isArray(r.payment_proof_urls) && r.payment_proof_urls.length > 0
                              ? r.payment_proof_urls
                              : r.invoice_file_url
                                ? [{ name: "Invoice Attachment", url: r.invoice_file_url }]
                                : []
                          );
                          setPendingProofFiles([]);
                        }}
                      >
                        Input Invoice Number
                      </Menu.Item>
                      <Menu.Item
                        leftSection={<IconSpeakerphone size={14} />}
                        onClick={() => {
                          setAdsTarget(r);
                          const existingAds = Array.isArray(r.ads_records) ? r.ads_records : [];
                          setAdsRows(
                            existingAds.length > 0
                              ? existingAds.map((a) => ({
                                  id: a.id,
                                  date: a.date || "",
                                  amount: Number(a.amount) || 0,
                                  image_url: a.image_url || "",
                                  image_name: a.image_name || "",
                                  file: null,
                                }))
                              : [
                                  {
                                    id: `AD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
                                    date: "",
                                    amount: 0,
                                    image_url: "",
                                    image_name: "",
                                    file: null,
                                  },
                                ]
                          );
                        }}
                      >
                        Ads Record
                      </Menu.Item>
                      {!hasDo && !(r.invoice_number || "").trim() && (
                        <Menu.Item
                          leftSection={<IconRefresh size={14} />}
                          disabled={refetchMut.isPending}
                          onClick={() => refetchMut.mutate(r.id)}
                        >
                          Re-Fetch
                        </Menu.Item>
                      )}
                    </TableSplitButton>
                  </Group>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </DataTable>
      </Stack>

      {/* Create Summary Output Modal */}
      <Modal
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Summary Output"
        size="xl"
        centered
      >
        <Stack gap="sm">
          <Group grow align="flex-end">
            <Select
              label="Select Shop"
              placeholder="Choose TikTok Shop"
              data={shops.map((s) => ({ value: s.id, label: s.name }))}
              value={selectedShopId}
              onChange={(v) => {
                setSelectedShopId(v);
                setSelectedMonth(null);
                setPreviewData(null);
              }}
            />
            <Select
              label="Select Month"
              placeholder="Choose Month"
              data={monthOptions}
              value={selectedMonth}
              disabled={!selectedShopId}
              onChange={(v) => {
                setSelectedMonth(v);
                setPreviewData(null);
              }}
            />
            <Button
              leftSection={<IconRefresh size={14} />}
              disabled={!selectedShopId || !selectedMonth}
              loading={fetchPreviewMut.isPending}
              onClick={() => fetchPreviewMut.mutate()}
            >
              Fetch Data
            </Button>
          </Group>

          {previewData && (
            <>
              {previewData.unmapped_skus.length > 0 && (
                <Alert color="orange" title="Unmapped / N/A Seller SKUs Found">
                  <Stack gap="xs">
                    <Text size="xs">
                      Fix all unmapped SKUs below before saving:{" "}
                      <strong>{previewData.unmapped_skus.join(", ")}</strong>
                    </Text>
                    {previewData.unmapped_orders && previewData.unmapped_orders.length > 0 && (
                      <ScrollArea mah={180}>
                        <Table verticalSpacing={4} striped>
                          <Table.Thead bg="var(--mantine-color-body)">
                            <Table.Tr>
                              <Table.Th w={165}>Order ID</Table.Th>
                              <Table.Th>Product</Table.Th>
                              <Table.Th w={120}>Current SKU</Table.Th>
                            </Table.Tr>
                          </Table.Thead>
                          <Table.Tbody>
                            {previewData.unmapped_orders.map((u) => {
                              const key = `${u.order_id}__${u.item_index}`;
                              return (
                                <Table.Tr key={key}>
                                  <Table.Td>
                                    <Text size="xs" ff="monospace">
                                      {u.order_id}
                                    </Text>
                                  </Table.Td>
                                  <Table.Td>
                                    <Text size="xs" lineClamp={1}>
                                      {u.product_name}
                                    </Text>
                                    <Text size="xs" c="dimmed">
                                      Qty: {u.quantity}
                                    </Text>
                                  </Table.Td>
                                  <Table.Td>
                                    <Text size="xs" ff="monospace" fw={600}>
                                      {u.seller_sku}
                                    </Text>
                                  </Table.Td>
                                </Table.Tr>
                              );
                            })}
                          </Table.Tbody>
                        </Table>
                      </ScrollArea>
                    )}
                  </Stack>
                </Alert>
              )}

              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  {previewData.shop_name} · {previewData.month} · {previewData.order_count} Orders ·{" "}
                  {previewData.total_qty} Qty
                </Text>
                <Text size="sm" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                  Total Sales: ${Number(previewData.customer_paid_amount || 0).toFixed(2)} · Total Cost: ${previewData.total_amount.toFixed(2)}
                </Text>
              </Group>

              <ScrollArea h={300}>
                <Table striped verticalSpacing="xs">
                  <Table.Thead bg="var(--mantine-color-body)">
                    <Table.Tr>
                      <Table.Th w={130}>SKU</Table.Th>
                      <Table.Th>Product Name</Table.Th>
                      <Table.Th w={90} ta="right">
                        Qty
                      </Table.Th>
                      <Table.Th w={110} ta="right">
                        Recovery Out
                      </Table.Th>
                      <Table.Th w={110} ta="right">
                        Land Price
                      </Table.Th>
                      <Table.Th w={110} ta="right">
                        Total
                      </Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {previewData.items.length === 0 ? (
                      <Table.Tr>
                        <Table.Td colSpan={6}>
                          <Text size="xs" c="dimmed" ta="center" py="md">
                            No mapped items found for this shop and month.
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ) : (
                      previewData.items.map((it) => (
                        <Table.Tr key={it.sku}>
                          <Table.Td>
                            <Text size="xs" ff="monospace">
                              {it.sku}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{it.product_name}</Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                              {it.qty_ea}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text
                              size="xs"
                              c={(it.recovery_qty_ea || 0) > 0 ? "orange" : "dimmed"}
                              fw={(it.recovery_qty_ea || 0) > 0 ? 600 : 400}
                              style={{ fontVariantNumeric: "tabular-nums" }}
                            >
                              {it.recovery_qty_ea || 0}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                              ${Number(it.land_price || 0).toFixed(2)}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                              ${Number(it.line_total || 0).toFixed(2)}
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      ))
                    )}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            </>
          )}

          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconCheck size={14} />}
              disabled={
                !previewData ||
                previewData.items.length === 0 ||
                previewData.unmapped_skus.length > 0
              }
              loading={saveSummaryMut.isPending}
              onClick={() => saveSummaryMut.mutate()}
            >
              Save
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Input Million DO Modal */}
      <Modal
        opened={Boolean(doTarget)}
        onClose={() => setDoTarget(null)}
        title={`Input Million DO — ${doTarget?.shop_name || ""} (${doTarget?.output_month || ""})`}
        size="sm"
        centered
      >
        <Stack gap="sm">
          <TextInput
            label="Million DO Number"
            required
            placeholder="e.g. DO26120001"
            value={doNumberInput}
            onChange={(e) => setDoNumberInput(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setDoTarget(null)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconCheck size={14} />}
              loading={saveDoMut.isPending}
              onClick={() => saveDoMut.mutate()}
            >
              Save DO
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Input Invoice & Amount Modal */}
      <Modal
        opened={Boolean(invTarget)}
        onClose={() => setInvTarget(null)}
        title={`Input Invoice & Amount — ${invTarget?.shop_name || ""} (${invTarget?.output_month || ""})`}
        size="md"
        centered
      >
        <Stack gap="sm">
          <Group grow>
            <TextInput
              label="Million Invoice Number"
              required
              placeholder="e.g. INV26120001"
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.currentTarget.value)}
            />
            <NumberInput
              label="Tiktok Paid ($)"
              required
              min={0}
              decimalScale={2}
              value={invoiceAmount}
              onChange={(v) => setInvoiceAmount(Number(v) || 0)}
            />
          </Group>
          <FileInput
            multiple
            label="Payment Proof Receipts (Add Multiple)"
            placeholder="Upload payout images or PDFs..."
            accept=".pdf,image/*"
            value={[]}
            onChange={(files) => {
              if (Array.isArray(files) && files.length > 0) {
                setPendingProofFiles((prev) => [...prev, ...files]);
              }
            }}
          />
          {(existingProofFiles.length > 0 || pendingProofFiles.length > 0) && (
            <Stack gap={6}>
              {existingProofFiles.map((pf, idx) => (
                <Group key={`${pf.url}-${idx}`} justify="space-between" wrap="nowrap">
                  <Anchor
                    href={pf.url}
                    target="_blank"
                    size="xs"
                    fw={500}
                    c="var(--mantine-color-text)"
                    truncate="end"
                  >
                    {pf.name || `Receipt ${idx + 1}`}
                  </Anchor>
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() =>
                      setExistingProofFiles((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    Remove
                  </Button>
                </Group>
              ))}
              {pendingProofFiles.map((f, idx) => (
                <Group key={`${f.name}-${idx}`} justify="space-between" wrap="nowrap">
                  <Text size="xs" c="dimmed" truncate="end">
                    New: {f.name}
                  </Text>
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() =>
                      setPendingProofFiles((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    Remove
                  </Button>
                </Group>
              ))}
            </Stack>
          )}
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setInvTarget(null)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconCheck size={14} />}
              loading={saveInvoiceMut.isPending}
              onClick={() => saveInvoiceMut.mutate()}
            >
              Save Invoice
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Ads Record Modal */}
      <Modal
        opened={Boolean(adsTarget)}
        onClose={() => setAdsTarget(null)}
        title={`Ads Record — ${adsTarget?.shop_name || ""} (${adsTarget?.output_month || ""})`}
        size="lg"
        centered
      >
        <Stack gap="sm">
          <ScrollArea mah={360}>
            <Stack gap="xs">
              {adsRows.map((row, idx) => (
                <Group key={row.id || idx} align="flex-end" gap="xs" wrap="nowrap">
                  <TextInput
                    label={idx === 0 ? "Date" : undefined}
                    type="date"
                    size="xs"
                    w={145}
                    value={row.date}
                    onChange={(e) => {
                      const val = e.currentTarget.value;
                      setAdsRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, date: val } : x))
                      );
                    }}
                  />
                  <FileInput
                    label={idx === 0 ? "Receipt Image" : undefined}
                    size="xs"
                    flex={1}
                    placeholder={row.image_name || (row.image_url ? "Uploaded" : "Upload image...")}
                    accept="image/*,.pdf"
                    value={row.file}
                    onChange={(file) => {
                      setAdsRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, file } : x))
                      );
                    }}
                  />
                  {row.image_url && !row.file && (
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => window.open(row.image_url, "_blank")}
                    >
                      View
                    </Button>
                  )}
                  <NumberInput
                    label={idx === 0 ? "Amount Paid ($)" : undefined}
                    size="xs"
                    w={125}
                    min={0}
                    decimalScale={2}
                    value={row.amount}
                    onChange={(val) => {
                      const num = Number(val) || 0;
                      setAdsRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, amount: num } : x))
                      );
                    }}
                  />
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() =>
                      setAdsRows((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    Remove
                  </Button>
                </Group>
              ))}
            </Stack>
          </ScrollArea>

          <Group justify="space-between" mt="xs">
            <Button
              size="xs"
              variant="default"
              leftSection={<IconPlus size={14} />}
              onClick={() =>
                setAdsRows((prev) => [
                  ...prev,
                  {
                    id: `AD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
                    date: "",
                    amount: 0,
                    image_url: "",
                    image_name: "",
                    file: null,
                  },
                ])
              }
            >
              Add Ads Record
            </Button>
            <Text size="sm" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
              Total Spend Ads: $
              {adsRows.reduce((s, r) => s + (Number(r.amount) || 0), 0).toFixed(2)}
            </Text>
          </Group>

          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setAdsTarget(null)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconCheck size={14} />}
              loading={saveAdsMut.isPending}
              onClick={() => saveAdsMut.mutate()}
            >
              Save Ads Record
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Ref Document Viewer Modal (DO / INV) */}
      <Modal
        opened={Boolean(viewDoc)}
        onClose={() => setViewDoc(null)}
        title={
          viewDoc
            ? `${viewDoc.type === "DO" ? "Delivery Order (DO)" : "Invoice (INV)"} — ${viewDoc.record.shop_name} (${viewDoc.record.output_month})`
            : "Ref Document"
        }
        size="md"
        centered
      >
        {viewDoc && (
          <Stack gap="sm">
            {viewDoc.type === "DO" ? (
              <>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Million DO Number
                  </Text>
                  <Text size="sm" fw={600}>
                    {viewDoc.record.do_number || viewDoc.record.million_ref}
                  </Text>
                </Group>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Confirmed Date
                  </Text>
                  <Text size="sm">{formatEpochDate(viewDoc.record.stock_out_at)}</Text>
                </Group>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Total Qty
                  </Text>
                  <Text size="sm">{viewDoc.record.total_qty_ea} Qty</Text>
                </Group>
              </>
            ) : (
              <>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Million Invoice Number
                  </Text>
                  <Text size="sm" fw={600}>
                    {viewDoc.record.invoice_number}
                  </Text>
                </Group>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Tiktok Paid
                  </Text>
                  <Text size="sm" fw={600}>
                    ${Number(viewDoc.record.invoice_amount || 0).toFixed(2)}
                  </Text>
                </Group>
                {((viewDoc.record.payment_proof_urls && viewDoc.record.payment_proof_urls.length > 0) ||
                  viewDoc.record.invoice_file_url) && (
                  <Stack gap={6}>
                    <Text size="xs" c="dimmed">
                      Payment Proof Receipts
                    </Text>
                    {(viewDoc.record.payment_proof_urls &&
                    viewDoc.record.payment_proof_urls.length > 0
                      ? viewDoc.record.payment_proof_urls
                      : [{ name: "Open Invoice Attachment", url: viewDoc.record.invoice_file_url }]
                    ).map((pf, idx) => (
                      <Button
                        key={`${pf.url}-${idx}`}
                        variant="default"
                        size="xs"
                        onClick={() => window.open(pf.url, "_blank")}
                      >
                        {pf.name || `Receipt ${idx + 1}`}
                      </Button>
                    ))}
                  </Stack>
                )}
              </>
            )}
            <Divider />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setViewDoc(null)}>
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* View Items Modal */}
      <Modal
        opened={Boolean(viewItemsRecord)}
        onClose={() => setViewItemsRecord(null)}
        title={`Summary Items — ${viewItemsRecord?.shop_name || ""} (${viewItemsRecord?.output_month || ""})`}
        size="lg"
        centered
      >
        {viewItemsRecord && (
          <Stack gap="sm">
            <ScrollArea h={320} offsetScrollbars>
              <Table striped verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th w={130}>SKU</Table.Th>
                    <Table.Th>Product Name</Table.Th>
                    <Table.Th w={95} ta="right">
                      Qty
                    </Table.Th>
                    <Table.Th w={110} ta="right" pr="md">
                      Recovery Out
                    </Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(viewItemsRecord.items || []).map((it) => (
                    <Table.Tr key={it.sku}>
                      <Table.Td>
                        <Text size="xs" ff="monospace">
                          {it.sku}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{it.product_name}</Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                          {it.qty_ea}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right" pr="md">
                        <Text
                          size="xs"
                          c={(it.recovery_qty_ea || 0) > 0 ? "orange" : "dimmed"}
                          fw={(it.recovery_qty_ea || 0) > 0 ? 600 : 400}
                          style={{ fontVariantNumeric: "tabular-nums" }}
                        >
                          {it.recovery_qty_ea || 0}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setViewItemsRecord(null)}>
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <PdfModule
        opened={toPdfModal.open}
        onClose={() => {
          if (toPdfModal.url) URL.revokeObjectURL(toPdfModal.url);
          setToPdfModal({ open: false, title: "", url: null, loading: false });
        }}
        title={toPdfModal.title}
        pdfUrl={toPdfModal.url}
        loading={toPdfModal.loading}
      />
    </>
  );
}

export function TiktokOutputPage() {
  return (
    <PageContainer
      title="TikTok Monthly Output"
      subtitle="Create monthly shop summary outputs via TikTok Product mappings, then record Million DO & Invoice."
    >
      <TiktokOutputContent />
    </PageContainer>
  );
}

export const WarehouseTiktokOutputPage = TiktokOutputPage;

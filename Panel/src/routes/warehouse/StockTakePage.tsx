import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconCheck,
  IconFileTypePdf,
  IconPlus,
  IconPrinter,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { ConfirmModal } from "../../../../shared/components/ConfirmModal";
import {
  computeDiscrepancy,
  formatExpiryMonth,
} from "../../../../shared/lib/warehouseUtils";
import { notifyApiError } from "@/lib/notifyApiError";
import { getStoredUser } from "@/lib/session";
import {
  approveStockTake,
  createStockTake,
  deleteStockTake,
  fetchStockTakeDetail,
  fetchStockTakes,
  fetchWarehouseLocations,
  formatEpochDate,
  submitStockTake,
  updateStockTake,
  type ExpiryBatchEntry,
  type StockTakeItemRecord,
  type WarehouseStockTakeRecord,
} from "@/lib/warehouseApi";
import { buildStockTakePdfBlobUrl } from "@/lib/warehousePdf";
import {
  Anchor,
  Box,
  Button,
  Center,
  Divider,
  Group,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  notifications,
} from "@/ui";

export function WarehouseStockTakePage() {
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const roleLower = String(currentUser?.role || "").trim().toLowerCase();
  const canApprove =
    roleLower === "manager" || roleLower === "director" || roleLower === "administrator";

  const [statusTab, setStatusTab] = useState<string>("ALL");
  const [warehouseFilter, setWarehouseFilter] = useState<string>("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newWhId, setNewWhId] = useState<string>("WH-MAIN");
  const [newScope, setNewScope] = useState<"FULL" | "PARTIAL">("FULL");
  const [newRemark, setNewRemark] = useState("");

  // Active review modal
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draftItems, setDraftItems] = useState<StockTakeItemRecord[]>([]);
  const [draftRemark, setDraftRemark] = useState("");
  const [itemFilter, setItemFilter] = useState<"COUNTED" | "DISCREPANCY" | "ALL">("COUNTED");
  const [itemSearch, setItemSearch] = useState("");
  const [editingBatchSku, setEditingBatchSku] = useState<string | null>(null);
  const [batchDraft, setBatchDraft] = useState<ExpiryBatchEntry[]>([]);

  // Delete & Approve confirm
  const [deleteTarget, setDeleteTarget] = useState<WarehouseStockTakeRecord | null>(null);
  const [approveConfirmOpen, setApproveConfirmOpen] = useState(false);

  // PDF preview (shared PdfModule with company letterhead)
  const [pdfOpen, setPdfOpen] = useState(false);
  const [pdfTitle, setPdfTitle] = useState("Stock Take Report");
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);

  const { data: locData } = useQuery({
    queryKey: ["warehouse-locations"],
    queryFn: () => fetchWarehouseLocations(),
  });
  const locations = locData?.locations ?? [];
  const warehouseOptions = useMemo(
    () => [
      { value: "ALL", label: "All Warehouses" },
      ...locations
        .filter((l) => l.is_active !== false)
        .map((l) => ({ value: l.id, label: l.name })),
    ],
    [locations]
  );
  const createWarehouseOptions = useMemo(
    () =>
      locations
        .filter((l) => l.is_active !== false)
        .map((l) => ({ value: l.id, label: l.name })),
    [locations]
  );

  const { data, isLoading } = useQuery({
    queryKey: ["warehouse-stock-takes", warehouseFilter, statusTab],
    queryFn: () =>
      fetchStockTakes({
        warehouse_id: warehouseFilter,
        status: statusTab,
      }),
  });

  const detailQuery = useQuery({
    queryKey: ["warehouse-stock-take-detail", activeId],
    queryFn: () => fetchStockTakeDetail(activeId!),
    enabled: Boolean(activeId),
  });

  const activeRecord = detailQuery.data?.record || null;

  useEffect(() => {
    if (activeRecord) {
      setDraftItems(activeRecord.items || []);
      setDraftRemark(activeRecord.remark || "");
      const hasCounted = (activeRecord.items || []).some((it) => it.counted_qty_ea !== null);
      setItemFilter(hasCounted ? "COUNTED" : "ALL");
    }
  }, [activeRecord]);

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ["warehouse-stock-takes"] });
    queryClient.invalidateQueries({ queryKey: ["warehouse-stock-take-detail"] });
    queryClient.invalidateQueries({ queryKey: ["warehouse-inventory"] });
    queryClient.invalidateQueries({ queryKey: ["warehouse-fifo"] });
    queryClient.invalidateQueries({ queryKey: ["warehouse-stock-card"] });
  };

  const createMut = useMutation({
    mutationFn: () =>
      createStockTake({
        warehouse_id: newWhId || locations[0]?.id || "WH-MAIN",
        scope: newScope,
        remark: newRemark,
        status: "Draft",
      }),
    onSuccess: (res) => {
      notifications.show({
        title: "Stock Take Created",
        message: `${res.record.doc_no} opened for ${res.record.warehouse_name}.`,
        color: "green",
      });
      setCreateOpen(false);
      setNewRemark("");
      refreshAll();
      setActiveId(res.record.id);
    },
    onError: (e: Error) => notifyApiError(e, "Create Stock Take Failed"),
  });

  const saveMut = useMutation({
    mutationFn: async () => {
      if (!activeRecord) throw new Error("No Stock Take selected.");
      return updateStockTake(activeRecord.id, {
        remark: draftRemark,
        items: draftItems.map((it) => ({
          sku: it.sku,
          counted_qty_ea: it.counted_qty_ea,
          counted_batches: it.counted_batches,
          reason: it.reason,
          next_plan: it.next_plan,
        })),
      });
    },
    onSuccess: () => {
      notifications.show({ title: "Saved", message: "Stock Take changes saved.", color: "green" });
      refreshAll();
    },
    onError: (e: Error) => notifyApiError(e, "Save Failed"),
  });

  const submitMut = useMutation({
    mutationFn: async () => {
      if (!activeRecord) throw new Error("No Stock Take selected.");
      await updateStockTake(activeRecord.id, {
        remark: draftRemark,
        items: draftItems.map((it) => ({
          sku: it.sku,
          counted_qty_ea: it.counted_qty_ea,
          counted_batches: it.counted_batches,
          reason: it.reason,
          next_plan: it.next_plan,
        })),
      });
      return submitStockTake(activeRecord.id);
    },
    onSuccess: () => {
      notifications.show({
        title: "Stock Take Submitted",
        message: "Submitted for Manager review and approval.",
        color: "green",
      });
      refreshAll();
    },
    onError: (e: Error) => notifyApiError(e, "Submit Failed"),
  });

  const approveMut = useMutation({
    mutationFn: async () => {
      if (!activeRecord) throw new Error("No Stock Take selected.");
      await updateStockTake(activeRecord.id, {
        remark: draftRemark,
        items: draftItems.map((it) => ({
          sku: it.sku,
          counted_qty_ea: it.counted_qty_ea,
          counted_batches: it.counted_batches,
          reason: it.reason,
          next_plan: it.next_plan,
        })),
      });
      return approveStockTake(activeRecord.id);
    },
    onSuccess: (res) => {
      notifications.show({
        title: "Stock Take Approved",
        message: `Rebalanced ${res.rebalanced_skus} SKU batch(es) and posted ${res.adjusted_skus} quantity adjustment(s).`,
        color: "teal",
      });
      setApproveConfirmOpen(false);
      refreshAll();
    },
    onError: (e: Error) => {
      setApproveConfirmOpen(false);
      notifyApiError(e, "Approval Blocked");
    },
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteStockTake(id),
    onSuccess: () => {
      notifications.show({ title: "Deleted", message: "Stock Take removed.", color: "green" });
      setDeleteTarget(null);
      if (activeId && deleteTarget?.id === activeId) setActiveId(null);
      refreshAll();
    },
    onError: (e: Error) => notifyApiError(e, "Delete Failed"),
  });

  const handleOpenPrintPdf = async (rec: WarehouseStockTakeRecord) => {
    if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    setPdfBlobUrl(null);
    setPdfTitle(`Stock Take Report — ${rec.doc_no}`);
    setPdfOpen(true);
    setPdfLoading(true);
    try {
      const url = await buildStockTakePdfBlobUrl(rec);
      setPdfBlobUrl(url);
    } catch (e) {
      notifications.show({
        title: "PDF Error",
        message: e instanceof Error ? e.message : "Failed to generate Stock Take Report PDF.",
        color: "red",
      });
    } finally {
      setPdfLoading(false);
    }
  };

  const closePdfModal = () => {
    if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    setPdfBlobUrl(null);
    setPdfOpen(false);
  };

  const records = data?.records ?? [];
  const pSize = Number(pageSize) || 15;
  const totalPages = Math.max(1, Math.ceil(records.length / pSize));
  const paged = records.slice((page - 1) * pSize, page * pSize);

  const visibleDraftItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return draftItems.filter((it) => {
      if (itemFilter === "COUNTED" && it.counted_qty_ea === null) return false;
      if (itemFilter === "DISCREPANCY" && (it.counted_qty_ea === null || it.discrepancy_ea === 0)) {
        return false;
      }
      if (q) {
        const hay = `${it.sku} ${it.product_name} ${it.brand}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [draftItems, itemFilter, itemSearch]);

  const activeSummary = useMemo(() => {
    const counted = draftItems.filter((it) => it.counted_qty_ea !== null);
    const totalSys = counted.reduce((s, it) => s + (Number(it.system_qty_ea) || 0), 0);
    const totalCnt = counted.reduce((s, it) => s + (Number(it.counted_qty_ea) || 0), 0);
    const totalAbsDiff = counted.reduce(
      (s, it) => s + Math.abs((Number(it.counted_qty_ea) || 0) - (Number(it.system_qty_ea) || 0)),
      0
    );
    const overallPct =
      totalSys > 0
        ? Math.round((totalAbsDiff / totalSys) * 10000) / 100
        : totalAbsDiff > 0
          ? 100
          : 0;
    const missingOver3 = counted.filter((it) => {
      const d = computeDiscrepancy(it.system_qty_ea, it.counted_qty_ea);
      return d.requires_reason && (!it.reason.trim() || !it.next_plan.trim());
    });
    return {
      countedCount: counted.length,
      totalSys,
      totalCnt,
      overallPct,
      missingOver3,
    };
  }, [draftItems]);

  const updateDraftItem = (sku: string, patch: Partial<StockTakeItemRecord>) => {
    setDraftItems((prev) =>
      prev.map((it) => {
        if (it.sku !== sku) return it;
        const next = { ...it, ...patch };
        const disc = computeDiscrepancy(next.system_qty_ea, next.counted_qty_ea);
        next.discrepancy_ea = disc.discrepancy_ea;
        next.discrepancy_pct = disc.discrepancy_pct;
        return next;
      })
    );
  };

  const openBatchEditor = (it: StockTakeItemRecord) => {
    setEditingBatchSku(it.sku);
    const existing =
      Array.isArray(it.counted_batches) && it.counted_batches.length > 0
        ? it.counted_batches.map((b) => ({ ...b }))
        : it.counted_qty_ea !== null && it.counted_qty_ea > 0
          ? [{ expiry_month: "", qty_ea: it.counted_qty_ea }]
          : [{ expiry_month: "", qty_ea: 0 }];
    setBatchDraft(existing);
  };

  const saveBatchEditor = () => {
    if (!editingBatchSku) return;
    const clean = batchDraft.filter((b) => (Number(b.qty_ea) || 0) > 0);
    const total = clean.reduce((s, b) => s + (Number(b.qty_ea) || 0), 0);
    updateDraftItem(editingBatchSku, {
      counted_batches: clean,
      counted_qty_ea: total,
    });
    setEditingBatchSku(null);
  };

  const isReadOnly = activeRecord?.status === "Approved";

  return (
    <PageContainer
      title="Stock Take"
      subtitle="Full & Partial Stock Take audits from Orbit App and Orbit Panel, >3% discrepancy review, batch rebalancing & official reports"
      headerRight={
        <Tabs
          value={statusTab}
          onChange={(v) => {
            setStatusTab(v || "ALL");
            setPage(1);
          }}
        >
          <Tabs.List>
            <Tabs.Tab value="ALL">All</Tabs.Tab>
            <Tabs.Tab value="Counting">Counting</Tabs.Tab>
            <Tabs.Tab value="Submitted">Submitted</Tabs.Tab>
            <Tabs.Tab value="Approved">Approved</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      }
    >
      <Stack gap="sm" flex={1} mih={0}>
        <Group justify="space-between" wrap="wrap">
          <Group gap="xs">
            <Button
              size="xs"
              leftSection={<IconPlus size={15} stroke={1.7} />}
              onClick={() => {
                setNewWhId(locations[0]?.id || "WH-MAIN");
                setNewScope("FULL");
                setNewRemark("");
                setCreateOpen(true);
              }}
            >
              New Stock Take
            </Button>
            <Select
              size="xs"
              w={210}
              data={warehouseOptions}
              value={warehouseFilter}
              onChange={(v) => {
                setWarehouseFilter(v || "ALL");
                setPage(1);
              }}
            />
          </Group>
          <Text size="xs" c="dimmed">
            Items exceeding 3% discrepancy require Reason and Next Plan before Manager approval.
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
            {isLoading ? (
              <Center h={220}>
                <Loader size="sm" />
              </Center>
            ) : (
              <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>Date</Table.Th>
                    <Table.Th>Doc No.</Table.Th>
                    <Table.Th>Warehouse</Table.Th>
                    <Table.Th>Scope</Table.Th>
                    <Table.Th>Host &amp; Counters</Table.Th>
                    <Table.Th ta="right">% Not Tally</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th ta="center">Action</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {paged.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={8}>
                        <Text size="xs" c="dimmed" ta="center" py="lg">
                          No Stock Take sessions recorded yet.
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    paged.map((rec) => {
                      const counted = (rec.items || []).filter((it) => it.counted_qty_ea !== null);
                      const sumSys = counted.reduce((s, it) => s + (Number(it.system_qty_ea) || 0), 0);
                      const sumAbsDiff = counted.reduce(
                        (s, it) => s + Math.abs(Number(it.discrepancy_ea) || 0),
                        0
                      );
                      const pctNotTally =
                        sumSys > 0
                          ? Math.round((sumAbsDiff / sumSys) * 10000) / 100
                          : sumAbsDiff > 0
                            ? 100
                            : 0;
                      const participantsStr = (rec.participants || [])
                        .map((p) => p.name)
                        .filter(Boolean)
                        .join(", ");

                      return (
                        <Table.Tr key={rec.id}>
                          <Table.Td>
                            <Text size="xs" c="dimmed">
                              {formatEpochDate(rec.created_at, true)}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Anchor
                              size="xs"
                              fw={600}
                              underline="never"
                              onClick={() => setActiveId(rec.id)}
                            >
                              {rec.doc_no}
                            </Anchor>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" fw={500}>
                              {rec.warehouse_name || rec.warehouse_id}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{rec.scope === "PARTIAL" ? "Partial" : "Full"}</Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" fw={500}>
                              {rec.host_user_name || rec.created_by || "-"}
                            </Text>
                            {participantsStr && participantsStr !== rec.host_user_name && (
                              <Text size="11px" c="dimmed" lineClamp={1}>
                                Team: {participantsStr}
                              </Text>
                            )}
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text
                              size="xs"
                              fw={600}
                              c={pctNotTally > 3 ? "red" : pctNotTally > 0 ? "orange" : "teal"}
                              style={{ fontVariantNumeric: "tabular-nums" }}
                            >
                              {pctNotTally.toFixed(2)}%
                            </Text>
                            <Text size="11px" c="dimmed">
                              {counted.length} SKU(s) counted
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text
                              size="xs"
                              fw={600}
                              c={
                                rec.status === "Approved"
                                  ? "teal"
                                  : rec.status === "Submitted"
                                    ? "orange"
                                    : "blue"
                              }
                            >
                              {rec.status}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="center">
                            <SplitActionButton label="Review" onClick={() => setActiveId(rec.id)}>
                              <Menu.Item
                                leftSection={<IconPrinter size={14} />}
                                onClick={() => void handleOpenPrintPdf(rec)}
                              >
                                Print Report (PDF)
                              </Menu.Item>
                              {rec.status !== "Approved" && (
                                <Menu.Item
                                  color="red"
                                  leftSection={<IconTrash size={14} />}
                                  onClick={() => setDeleteTarget(rec)}
                                >
                                  Delete
                                </Menu.Item>
                              )}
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
            totalCount={records.length}
            countLabel="stock takes"
          />
        </Paper>
      </Stack>

      {/* Modal: New Stock Take */}
      <Modal
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Stock Take"
        size="md"
      >
        <Stack gap="sm">
          <Select
            label="Warehouse"
            size="xs"
            data={createWarehouseOptions}
            value={newWhId}
            onChange={(v) => setNewWhId(v || "WH-MAIN")}
          />
          <Box>
            <Text size="xs" fw={500} mb={4}>
              Scope
            </Text>
            <SegmentedControl
              fullWidth
              size="xs"
              value={newScope}
              onChange={(v) => setNewScope((v as "FULL" | "PARTIAL") || "FULL")}
              data={[
                { value: "FULL", label: "Full Stock Take" },
                { value: "PARTIAL", label: "Partial Stock Take" },
              ]}
            />
          </Box>
          <TextInput
            label="Remark (Optional)"
            size="xs"
            placeholder="e.g. Monthly cycle count"
            value={newRemark}
            onChange={(e) => setNewRemark(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button size="xs" loading={createMut.isPending} onClick={() => createMut.mutate()}>
              Start Stock Take
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Modal: Review / Edit / Approve Stock Take */}
      <Modal
        opened={Boolean(activeId)}
        onClose={() => setActiveId(null)}
        title={
          activeRecord
            ? `${activeRecord.doc_no} — ${activeRecord.warehouse_name} (${activeRecord.scope} · ${activeRecord.status})`
            : "Stock Take Review"
        }
        size="90%"
        centered
      >
        {detailQuery.isLoading || !activeRecord ? (
          <Center h={260}>
            <Loader size="sm" />
          </Center>
        ) : (
          <Stack gap="sm">
            <Group justify="space-between" wrap="wrap" gap="xs">
              <Group gap="lg" wrap="wrap">
                <Text size="xs">
                  <strong>Host:</strong> {activeRecord.host_user_name || activeRecord.created_by}
                </Text>
                <Text size="xs">
                  <strong>Counters:</strong>{" "}
                  {(activeRecord.participants || []).map((p) => p.name).join(", ") || "-"}
                </Text>
                <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                  <strong>Counted SKUs:</strong> {activeSummary.countedCount} ·{" "}
                  <strong>System:</strong> {activeSummary.totalSys} EA ·{" "}
                  <strong>Counted:</strong> {activeSummary.totalCnt} EA ·{" "}
                  <Text
                    span
                    fw={700}
                    c={
                      activeSummary.overallPct > 3
                        ? "red"
                        : activeSummary.overallPct > 0
                          ? "orange"
                          : "teal"
                    }
                  >
                    Overall % Not Tally: {activeSummary.overallPct.toFixed(2)}%
                  </Text>
                </Text>
              </Group>

              <Group gap="xs">
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<IconFileTypePdf size={14} />}
                  onClick={() =>
                    void handleOpenPrintPdf({
                      ...activeRecord,
                      items: draftItems,
                      remark: draftRemark,
                    })
                  }
                >
                  Print Report
                </Button>
                {!isReadOnly && (
                  <Button
                    size="xs"
                    variant="default"
                    loading={saveMut.isPending}
                    onClick={() => saveMut.mutate()}
                  >
                    Save Changes
                  </Button>
                )}
                {activeRecord.status === "Draft" && (
                  <Button
                    size="xs"
                    loading={submitMut.isPending}
                    onClick={() => submitMut.mutate()}
                  >
                    Submit
                  </Button>
                )}
                {!isReadOnly && canApprove && (
                  <Button
                    size="xs"
                    color="teal"
                    leftSection={<IconCheck size={14} />}
                    loading={approveMut.isPending}
                    onClick={() => {
                      if (activeSummary.missingOver3.length > 0) {
                        notifications.show({
                          title: "Reason & Next Plan Required",
                          message: `${activeSummary.missingOver3.length} SKU(s) exceed 3% discrepancy and require both Reason and Next Plan before approval.`,
                          color: "red",
                        });
                        setItemFilter("DISCREPANCY");
                        return;
                      }
                      setApproveConfirmOpen(true);
                    }}
                  >
                    Approve &amp; Rebalance
                  </Button>
                )}
              </Group>
            </Group>

            {activeSummary.missingOver3.length > 0 && !isReadOnly && (
              <Text size="xs" c="red" fw={600}>
                {activeSummary.missingOver3.length} item(s) exceed 3% discrepancy and are missing Reason or Next Plan:{" "}
                {activeSummary.missingOver3.map((i) => i.sku).join(", ")}
              </Text>
            )}

            <Group gap="sm" align="flex-end" wrap="wrap">
              <SegmentedControl
                size="xs"
                value={itemFilter}
                onChange={(v) => setItemFilter((v as "COUNTED" | "DISCREPANCY" | "ALL") || "COUNTED")}
                data={[
                  { value: "COUNTED", label: "Counted SKUs" },
                  { value: "DISCREPANCY", label: "Discrepancies Only" },
                  { value: "ALL", label: "All Catalog SKUs" },
                ]}
              />
              <TextInput
                placeholder="Search SKU or product..."
                size="xs"
                w={240}
                leftSection={<IconSearch size={14} />}
                value={itemSearch}
                onChange={(e) => setItemSearch(e.currentTarget.value)}
              />
              <TextInput
                placeholder="Session Remark"
                size="xs"
                style={{ flex: 1, minWidth: 200 }}
                disabled={isReadOnly}
                value={draftRemark}
                onChange={(e) => setDraftRemark(e.currentTarget.value)}
              />
            </Group>

            <Divider />

            <ScrollArea h={420}>
              <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>SKU / Product</Table.Th>
                    <Table.Th ta="right">System</Table.Th>
                    <Table.Th ta="right">Counted &amp; Expiry</Table.Th>
                    <Table.Th ta="right">Diff</Table.Th>
                    <Table.Th ta="right">% Not Tally</Table.Th>
                    <Table.Th>Reason</Table.Th>
                    <Table.Th>Next Plan</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {visibleDraftItems.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={7}>
                        <Text size="xs" c="dimmed" ta="center" py="lg">
                          No matching items.
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    visibleDraftItems.map((it) => {
                      const disc = computeDiscrepancy(it.system_qty_ea, it.counted_qty_ea);
                      const needsExp = disc.requires_reason;
                      const missingReason = needsExp && !it.reason.trim();
                      const missingPlan = needsExp && !it.next_plan.trim();
                      const diffText =
                        it.counted_qty_ea === null
                          ? "-"
                          : disc.discrepancy_ea > 0
                            ? `+${disc.discrepancy_ea}`
                            : String(disc.discrepancy_ea);

                      return (
                        <Table.Tr key={it.sku}>
                          <Table.Td maw={210}>
                            <Text size="xs" fw={600}>
                              {it.sku}
                            </Text>
                            <Text size="11px" c="dimmed" lineClamp={1} title={it.product_name}>
                              {it.product_name}
                            </Text>
                            {it.counted_by && (
                              <Text size="10px" c="dimmed">
                                Counted by {it.counted_by}
                              </Text>
                            )}
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                              {it.system_qty_ea} EA
                            </Text>
                            {(it.system_batches || []).length > 0 && (
                              <Text size="10px" c="dimmed">
                                {(it.system_batches || [])
                                  .map((b) => `${formatExpiryMonth(b.expiry_month, true)}: ${b.qty_ea}`)
                                  .join(", ")}
                              </Text>
                            )}
                          </Table.Td>
                          <Table.Td ta="right">
                            <Stack gap={2} align="flex-end">
                              {isReadOnly ? (
                                <Text size="xs" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                                  {it.counted_qty_ea === null ? "Uncounted" : `${it.counted_qty_ea} EA`}
                                </Text>
                              ) : (
                                <Group gap={4} justify="flex-end" wrap="nowrap">
                                  <NumberInput
                                    size="xs"
                                    w={88}
                                    min={0}
                                    placeholder="-"
                                    value={it.counted_qty_ea ?? ""}
                                    onChange={(v) => {
                                      const n = v === "" ? null : Math.max(0, Number(v) || 0);
                                      updateDraftItem(it.sku, {
                                        counted_qty_ea: n,
                                        counted_batches:
                                          n !== null && n > 0
                                            ? [{ expiry_month: "", qty_ea: n }]
                                            : [],
                                      });
                                    }}
                                  />
                                  <Button
                                    size="compact-xs"
                                    variant="default"
                                    onClick={() => openBatchEditor(it)}
                                  >
                                    Batches
                                  </Button>
                                </Group>
                              )}
                              {(it.counted_batches || []).length > 0 && (
                                <Text size="10px" c="dimmed">
                                  {(it.counted_batches || [])
                                    .map((b) => `${formatExpiryMonth(b.expiry_month, true)}: ${b.qty_ea}`)
                                    .join(" | ")}
                                </Text>
                              )}
                            </Stack>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text
                              size="xs"
                              fw={600}
                              c={
                                it.counted_qty_ea === null
                                  ? "dimmed"
                                  : disc.discrepancy_ea === 0
                                    ? "teal"
                                    : disc.discrepancy_ea < 0
                                      ? "red"
                                      : "blue"
                              }
                              style={{ fontVariantNumeric: "tabular-nums" }}
                            >
                              {diffText}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text
                              size="xs"
                              fw={needsExp ? 700 : 500}
                              c={needsExp ? "red" : disc.discrepancy_pct > 0 ? "orange" : "teal"}
                              style={{ fontVariantNumeric: "tabular-nums" }}
                            >
                              {it.counted_qty_ea === null ? "-" : `${disc.discrepancy_pct.toFixed(2)}%`}
                            </Text>
                          </Table.Td>
                          <Table.Td miw={165}>
                            <TextInput
                              size="xs"
                              disabled={isReadOnly}
                              placeholder={needsExp ? "Required (>3%)" : "Optional"}
                              error={missingReason ? "Required (>3%)" : undefined}
                              value={it.reason || ""}
                              onChange={(e) =>
                                updateDraftItem(it.sku, { reason: e.currentTarget.value })
                              }
                            />
                          </Table.Td>
                          <Table.Td miw={165}>
                            <TextInput
                              size="xs"
                              disabled={isReadOnly}
                              placeholder={needsExp ? "Required (>3%)" : "Optional"}
                              error={missingPlan ? "Required (>3%)" : undefined}
                              value={it.next_plan || ""}
                              onChange={(e) =>
                                updateDraftItem(it.sku, { next_plan: e.currentTarget.value })
                              }
                            />
                          </Table.Td>
                        </Table.Tr>
                      );
                    })
                  )}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          </Stack>
        )}
      </Modal>

      {/* Modal: Edit Multiple Expiry Batches for a SKU */}
      <Modal
        opened={Boolean(editingBatchSku)}
        onClose={() => setEditingBatchSku(null)}
        title={`Expiry Batches — ${editingBatchSku || ""}`}
        size="md"
        centered
      >
        <Stack gap="sm">
          {batchDraft.map((b, idx) => (
            <Group key={idx} gap="xs" wrap="nowrap">
              <TextInput
                type="month"
                size="xs"
                label={idx === 0 ? "Expiry Month (Optional)" : undefined}
                style={{ flex: 1 }}
                value={b.expiry_month}
                onChange={(e) => {
                  const next = [...batchDraft];
                  next[idx] = { ...next[idx], expiry_month: e.currentTarget.value };
                  setBatchDraft(next);
                }}
              />
              <NumberInput
                size="xs"
                label={idx === 0 ? "Qty" : undefined}
                w={110}
                min={0}
                value={b.qty_ea}
                onChange={(v) => {
                  const next = [...batchDraft];
                  next[idx] = { ...next[idx], qty_ea: Number(v) || 0 };
                  setBatchDraft(next);
                }}
              />
              {batchDraft.length > 1 && (
                <Button
                  size="xs"
                  variant="default"
                  color="red"
                  mt={idx === 0 ? 20 : 0}
                  onClick={() => setBatchDraft(batchDraft.filter((_, i) => i !== idx))}
                >
                  Remove
                </Button>
              )}
            </Group>
          ))}
          <Box>
            <Button
              size="xs"
              variant="default"
              leftSection={<IconPlus size={14} />}
              onClick={() => setBatchDraft([...batchDraft, { expiry_month: "", qty_ea: 0 }])}
            >
              Add Another Expiry Date
            </Button>
          </Box>
          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setEditingBatchSku(null)}>
              Cancel
            </Button>
            <Button size="xs" onClick={saveBatchEditor}>
              Apply Batches ({batchDraft.reduce((s, b) => s + (Number(b.qty_ea) || 0), 0)} EA)
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Shared PdfModule with official HSG Global company letterhead */}
      <PdfModule
        opened={pdfOpen}
        onClose={closePdfModal}
        blobUrl={pdfBlobUrl}
        loading={pdfLoading}
        loadingText="Generating Stock Take Report PDF..."
        title={pdfTitle}
        showPrintButton
      />

      {/* Confirm Approval */}
      <ConfirmModal
        opened={approveConfirmOpen}
        onClose={() => setApproveConfirmOpen(false)}
        title="Approve Stock Take & Rebalance Batches?"
        message={
          activeRecord
            ? `Approve ${activeRecord.doc_no}? Active expiry batches will be re-synced to the physical counted batches for all counted SKUs, and ADJUST_UP / ADJUST_DOWN ledger movements will be posted only where total SKU quantities changed.`
            : ""
        }
        confirmLabel="Approve & Rebalance"
        confirmColor="teal"
        loading={approveMut.isPending}
        onConfirm={() => approveMut.mutate()}
      />

      {/* Confirm Delete */}
      <ConfirmModal
        opened={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Stock Take?"
        message={deleteTarget ? `Delete ${deleteTarget.doc_no}? This cannot be undone.` : ""}
        confirmLabel="Delete"
        confirmColor="red"
        loading={deleteMut.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteMut.mutate(deleteTarget.id);
        }}
      />
    </PageContainer>
  );
}

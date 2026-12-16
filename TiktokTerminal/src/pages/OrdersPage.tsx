import { useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { notifications } from "@mantine/notifications";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Divider,
  Group,
  Image,
  Loader,
  Menu,
  Modal,
  Progress,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Tooltip,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconCheck,
  IconDownload,
  IconEye,
  IconHistory,
  IconRefresh,
  IconSearch,
  IconTruckDelivery,
} from "@tabler/icons-react";
import { PageBody, PageHeader } from "../../../shared/components/PageContainer";
import { TablePaginationFooter } from "../../../shared/components/DataTable";
import { TableSplitButton } from "../../../shared/components/TableSplitButton";
import { readLocalCache, writeLocalCache } from "../../../shared/lib/local-cache";
import { createIbAwb } from "../lib/ibApi";
import {
  fetchOrbitAwbBlobUrl,
  fetchOrbitTiktokOrders,
  fetchOrbitTiktokShops,
  generateOrbitOrderDo,
  ORBIT_WORKER_URL,
  reportOrbitOrderProblem,
  type OrbitTiktokOrderRecord,
} from "../lib/orbitOrdersApi";
import { useTerminalSession } from "../components/TerminalAuthGate";

type OrderTab = "pending" | "awaiting_collection" | "in_transit" | "complete" | "cancel" | "all";

const THREE_MONTHS_MS = 92 * 24 * 60 * 60 * 1000;

function toInputDate(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function parseInputDateStart(val: string): number {
  if (!val) return NaN;
  const [y, m, d] = val.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0).getTime();
}

function parseInputDateEnd(val: string): number {
  if (!val) return NaN;
  const [y, m, d] = val.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999).getTime();
}

function formatDateTimeDMY(ts?: number) {
  if (!ts) return "-";
  const ms = ts < 1_000_000_000_000 ? ts * 1000 : ts;
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function formatStatusLabel(status: string) {
  switch ((status || "").toUpperCase()) {
    case "AWAITING_SHIPMENT":
      return "Awaiting Shipment";
    case "AWAITING_COLLECTION":
      return "Awaiting Collection";
    case "IN_TRANSIT":
    case "SHIPPED":
    case "PICK_UP":
      return "In Transit";
    case "DELIVERED":
    case "COMPLETED":
      return "Delivered";
    case "CANCELLED":
    case "CANCELED":
      return "Cancelled";
    default:
      return (status || "-").toLowerCase().replace(/_/g, " ");
  }
}

export function OrdersPage() {
  const queryClient = useQueryClient();
  const { terminalName } = useTerminalSession();

  const [activeTab, setActiveTab] = useState<OrderTab>("pending");
  const [selectedShop, setSelectedShop] = useState<string>("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");

  const isDateRangeTab =
    activeTab === "complete" || activeTab === "cancel" || activeTab === "all";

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

  const [detailOrder, setDetailOrder] = useState<OrbitTiktokOrderRecord | null>(null);
  const [logsOrder, setLogsOrder] = useState<OrbitTiktokOrderRecord | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [problemOrder, setProblemOrder] = useState<OrbitTiktokOrderRecord | null>(null);
  const [problemReason, setProblemReason] = useState("Missing Item");
  const [problemRemark, setProblemRemark] = useState("");
  const [doOrder, setDoOrder] = useState<OrbitTiktokOrderRecord | null>(null);
  const [doRecipient, setDoRecipient] = useState("");
  const [doNote, setDoNote] = useState("");

  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState(0);
  const [syncMessage, setSyncMessage] = useState("");

  const shopsQuery = useQuery({
    queryKey: ["orbit-tiktok-shops"],
    initialData: () =>
      readLocalCache<{ shops: Array<{ id: string; name: string }> }>("ott_tiktok_shops") ??
      undefined,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const res = await fetchOrbitTiktokShops();
      writeLocalCache("ott_tiktok_shops", res);
      return res;
    },
  });

  const pageLimit = Math.max(1, Number(pageSize) || 15);
  const ordersCacheKey = `ott_tiktok_orders:${activeTab}:${selectedShop}:${appliedSearch}:${page}:${pageLimit}:${isDateRangeTab ? `${appliedFrom}_${appliedTo}` : ""}`;

  const ordersQuery = useQuery({
    queryKey: [
      "orbit-tiktok-orders",
      activeTab,
      selectedShop,
      appliedSearch,
      page,
      pageLimit,
      isDateRangeTab ? appliedFrom : "",
      isDateRangeTab ? appliedTo : "",
    ],
    placeholderData: keepPreviousData,
    initialData: () =>
      readLocalCache<Awaited<ReturnType<typeof fetchOrbitTiktokOrders>>>(ordersCacheKey) ??
      undefined,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const res = await fetchOrbitTiktokOrders({
        tab: activeTab,
        shop_id: selectedShop,
        search: appliedSearch,
        page,
        limit: pageLimit,
        ...(isDateRangeTab ? { range_start: rangeStart, range_end: rangeEnd } : {}),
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

  const handleStartLiveSync = () => {
    if (syncing) return;
    setSyncing(true);
    setSyncProgress(5);
    setSyncMessage("Connecting to TikTok...");

    const es = new EventSource(
      `${ORBIT_WORKER_URL}/api/tiktok/sync-stream?shop=${encodeURIComponent(selectedShop)}&days=15`
    );

    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as {
          stage?: string;
          progress?: number;
          message?: string;
        };
        if (typeof data.progress === "number") setSyncProgress(data.progress);
        if (data.message) setSyncMessage(data.message);

        if (data.stage === "done") {
          es.close();
          setSyncing(false);
          setSyncProgress(100);
          void queryClient.invalidateQueries({ queryKey: ["orbit-tiktok-orders"] });
          notifications.show({
            color: "teal",
            title: "Re-Sync Complete",
            message: data.message || "TikTok orders updated.",
          });
        } else if (data.stage === "error") {
          es.close();
          setSyncing(false);
          notifications.show({
            color: "red",
            title: "Re-Sync Failed",
            message: data.message || "Could not sync orders.",
          });
        }
      } catch {
        // ignore parse error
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

  const handleDownloadAwb = async (ord: OrbitTiktokOrderRecord) => {
    setDownloadingId(ord.id);
    try {
      const blobUrl = await fetchOrbitAwbBlobUrl(ord.id);
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = `AWB-${ord.tracking_number || ord.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 10_000);
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Download AWB Failed",
        message: err instanceof Error ? err.message : "Could not download AWB PDF.",
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const generateAwbMutation = useMutation({
    mutationFn: (ord: OrbitTiktokOrderRecord) => createIbAwb(ord.id, ord.shop_id),
    onSuccess: () => {
      notifications.show({
        color: "teal",
        title: "AWB Generated",
        message: "Shipping label arranged. Run Re-Sync to pull the updated tracking number.",
      });
      void queryClient.invalidateQueries({ queryKey: ["orbit-tiktok-orders"] });
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Generate AWB Failed",
        message: err instanceof Error ? err.message : "Unable to generate AWB.",
      });
    },
  });

  const reportProblemMutation = useMutation({
    mutationFn: () => {
      if (!problemOrder) throw new Error("No order selected.");
      return reportOrbitOrderProblem(problemOrder.id, {
        reason: problemReason,
        remark: problemRemark.trim(),
        reported_by: terminalName || "Terminal",
      });
    },
    onSuccess: () => {
      notifications.show({
        color: "teal",
        title: "Problem Reported",
        message: "Order flagged for follow-up.",
      });
      setProblemOrder(null);
      void queryClient.invalidateQueries({ queryKey: ["orbit-tiktok-orders"] });
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Report Problem Failed",
        message: err instanceof Error ? err.message : "Unable to report problem.",
      });
    },
  });

  const generateDoMutation = useMutation({
    mutationFn: () => {
      if (!doOrder) throw new Error("No order selected.");
      return generateOrbitOrderDo(doOrder.id, {
        recipient_name: doRecipient.trim() || doOrder.recipient_name || "Customer",
        note: doNote.trim(),
        created_by: terminalName || "Terminal",
      });
    },
    onSuccess: () => {
      notifications.show({
        color: "teal",
        title: "Delivery Order Generated",
        message: "Non-Sales DO created.",
      });
      setDoOrder(null);
      void queryClient.invalidateQueries({ queryKey: ["orbit-tiktok-orders"] });
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Generate DO Failed",
        message: err instanceof Error ? err.message : "Unable to generate DO.",
      });
    },
  });

  const orders = ordersQuery.data?.orders || [];
  const totalCount = ordersQuery.data?.total || 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageLimit));
  const safePage = Math.min(page, totalPages);

  const shopOptions = useMemo(() => {
    const base = [{ value: "all", label: "All TikTok Shops" }];
    const list = (shopsQuery.data?.shops || []).map((s) => ({
      value: s.id,
      label: s.name,
    }));
    return [...base, ...list];
  }, [shopsQuery.data]);

  return (
    <Box
      h="100%"
      bg="var(--mantine-color-body)"
      style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
    >
      <PageHeader
        title="TikTok Orders"
        subtitle="Live TikTok fulfillment orders"
        right={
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
              <Tabs.Tab value="complete">Complete</Tabs.Tab>
              <Tabs.Tab value="cancel">Cancel</Tabs.Tab>
              <Tabs.Tab value="all">All</Tabs.Tab>
            </Tabs.List>
          </Tabs>
        }
      />
      <PageBody>
      <Stack gap="xs" flex={1} mih={0}>
        {/* Toolbar */}
        <Group justify="space-between" gap="xs" wrap="wrap">
          <Group gap="xs" wrap="wrap">
            <Select
              aria-label="Filter by TikTok Shop"
              size="xs"
              w={210}
              data={shopOptions}
              value={selectedShop}
              onChange={(val) => {
                setSelectedShop(val || "all");
                setPage(1);
              }}
            />

            {isDateRangeTab && (
              <Group gap="xs" wrap="nowrap">
                <TextInput
                  type="date"
                  aria-label="From Date"
                  size="xs"
                  value={fromDateInput}
                  onChange={(e) => setFromDateInput(e.currentTarget.value)}
                />
                <Text size="xs" c="dimmed">
                  to
                </Text>
                <TextInput
                  type="date"
                  aria-label="To Date"
                  size="xs"
                  value={toDateInput}
                  onChange={(e) => setToDateInput(e.currentTarget.value)}
                />
              </Group>
            )}

            <TextInput
              size="xs"
              w={220}
              placeholder="Search"
              leftSection={<IconSearch size={14} />}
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

            {isDateRangeTab && (
              <Button
                size="xs"
                leftSection={<IconSearch size={14} />}
                onClick={handleApplyFilterSearch}
              >
                Search
              </Button>
            )}
          </Group>

          <Button
            size="xs"
            variant="default"
            leftSection={<IconRefresh size={14} />}
            loading={syncing}
            onClick={handleStartLiveSync}
          >
            Re-Sync
          </Button>
        </Group>

        {syncing && (
          <Stack gap={4}>
            <Progress value={syncProgress} size="xs" animated />
            <Text size="xs" c="dimmed">
              {syncMessage}
            </Text>
          </Stack>
        )}

        {/* Table Container */}
        <Box
          flex={1}
          mih={0}
          style={{
            border: "1px solid var(--mantine-color-default-border)",
            borderRadius: "var(--mantine-radius-default)",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            backgroundColor: "var(--mantine-color-body)",
          }}
        >
          <ScrollArea flex={1}>
            {ordersQuery.isLoading && orders.length === 0 ? (
              <Center py="xl">
                <Loader size="sm" />
              </Center>
            ) : orders.length === 0 ? (
              <Center py="xl">
                <Text size="xs" c="dimmed">
                  No orders found.
                </Text>
              </Center>
            ) : (
              <Table striped highlightOnHover stickyHeader verticalSpacing="xs" horizontalSpacing="sm">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>Order / Date</Table.Th>
                    <Table.Th>Shop</Table.Th>
                    <Table.Th>Courier / Tracking</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th w={105} ta="right">Amount</Table.Th>
                    <Table.Th ta="right">Action</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {orders.map((ord) => {
                    const stUpper = String(ord.actual_status || "").toUpperCase();
                    const isCancelled =
                      ord.tab === "cancel" ||
                      stUpper === "CANCELLED" ||
                      stUpper === "CANCELED";
                    const hasAwb =
                      Boolean(ord.tracking_number) &&
                      ord.tracking_number !== "N/A" &&
                      stUpper !== "AWAITING_SHIPMENT";
                    const hasReportedProblem = Boolean(
                      ord.problem_report?.reported_at || (ord.issues?.length || 0) > 0
                    );
                    const hasDo = Boolean(ord.problem_report?.do_number);

                    return (
                      <Table.Tr key={ord.id}>
                        <Table.Td>
                          <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                            {ord.id}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {formatDateTimeDMY(ord.create_time)}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">
                            {ord.shop_name || ord.shop_id || "-"}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {ord.recipient_name || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{ord.shipping_provider || "-"}</Text>
                          <Group gap={6} wrap="nowrap">
                            <Text size="xs" c="dimmed">
                              {ord.tracking_number || "-"}
                            </Text>
                            {hasAwb && (
                              <Tooltip label="Download AWB">
                                <ActionIcon
                                  size="xs"
                                  variant="subtle"
                                  color="gray"
                                  loading={downloadingId === ord.id}
                                  aria-label="Download AWB"
                                  onClick={() => void handleDownloadAwb(ord)}
                                >
                                  <IconDownload size={13} />
                                </ActionIcon>
                              </Tooltip>
                            )}
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" fw={500}>
                            {formatStatusLabel(ord.actual_status)}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {ord.packed_by
                              ? `Packed: ${ord.packed_by}`
                              : ord.system_status || "Unpacked"}
                          </Text>
                          {hasReportedProblem && !hasDo && (
                            <Text size="xs" c="orange" fw={500}>
                              Problem Reported
                            </Text>
                          )}
                          {hasDo && (
                            <Text size="xs" c="teal" fw={500}>
                              DO: {ord.problem_report?.do_number}
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <Group justify="flex-end" gap={4} wrap="nowrap">
                            <Text size="xs" c="dimmed">
                              {ord.currency || "SGD"}$
                            </Text>
                            <Text
                              size="xs"
                              fw={500}
                              w={46}
                              ta="right"
                              style={{ fontVariantNumeric: "tabular-nums" }}
                            >
                              {Number(ord.total_amount || 0).toFixed(2)}
                            </Text>
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <Group justify="flex-end" wrap="nowrap">
                            {isCancelled ? (
                              <TableSplitButton
                                label="View"
                                leftSection={<IconEye size={13} />}
                                onClick={() => setDetailOrder(ord)}
                              >
                                <Menu.Item
                                  leftSection={<IconHistory size={13} />}
                                  onClick={() => setLogsOrder(ord)}
                                >
                                  Logs
                                </Menu.Item>
                              </TableSplitButton>
                            ) : hasAwb ? (
                              <TableSplitButton
                                label="Logs"
                                leftSection={<IconHistory size={13} />}
                                onClick={() => setLogsOrder(ord)}
                              >
                                <Menu.Item
                                  leftSection={<IconEye size={13} />}
                                  onClick={() => setDetailOrder(ord)}
                                >
                                  View Details
                                </Menu.Item>
                                {activeTab === "complete" && (
                                  <>
                                    <Menu.Item
                                      color="orange"
                                      leftSection={<IconAlertTriangle size={13} />}
                                      onClick={() => {
                                        setProblemReason("Missing Item");
                                        setProblemRemark("");
                                        setProblemOrder(ord);
                                      }}
                                    >
                                      Report Problem
                                    </Menu.Item>
                                    {hasReportedProblem && !hasDo && (
                                      <Menu.Item
                                        color="teal"
                                        leftSection={<IconTruckDelivery size={13} />}
                                        onClick={() => {
                                          setDoRecipient(ord.recipient_name || "");
                                          setDoNote("");
                                          setDoOrder(ord);
                                        }}
                                      >
                                        Generate Delivery Order
                                      </Menu.Item>
                                    )}
                                  </>
                                )}
                              </TableSplitButton>
                            ) : (
                              <TableSplitButton
                                label="Generate AWB"
                                leftSection={<IconCheck size={13} />}
                                loading={generateAwbMutation.isPending}
                                onClick={() => generateAwbMutation.mutate(ord)}
                              >
                                <Menu.Item
                                  leftSection={<IconHistory size={13} />}
                                  onClick={() => setLogsOrder(ord)}
                                >
                                  Logs
                                </Menu.Item>
                                <Menu.Item
                                  leftSection={<IconEye size={13} />}
                                  onClick={() => setDetailOrder(ord)}
                                >
                                  View Details
                                </Menu.Item>
                              </TableSplitButton>
                            )}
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
            page={safePage}
            totalPages={totalPages}
            pageSize={pageSize}
            totalCount={totalCount}
            countLabel="orders"
            onPageChange={setPage}
            onPageSizeChange={(next) => {
              setPageSize(next);
              setPage(1);
            }}
          />
        </Box>
      </Stack>

      {/* Order Details Modal */}
      <Modal
        opened={Boolean(detailOrder)}
        onClose={() => setDetailOrder(null)}
        title={`Order ${detailOrder?.id || ""}`}
        size="md"
        centered
      >
        {detailOrder && (
          <Stack gap="sm">
            <Group grow>
              <Box>
                <Text size="xs" c="dimmed">
                  Shop
                </Text>
                <Text size="xs" fw={600}>
                  {detailOrder.shop_name}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Status
                </Text>
                <Text size="xs" fw={600}>
                  {formatStatusLabel(detailOrder.actual_status)}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Tracking
                </Text>
                <Text size="xs" ff="monospace" fw={600}>
                  {detailOrder.tracking_number || "-"}
                </Text>
              </Box>
            </Group>
            <Divider />
            <Stack gap="xs">
              {(detailOrder.items || []).map((it, idx) => (
                <Group key={idx} justify="space-between" wrap="nowrap">
                  <Box miw={0} flex={1}>
                    <Text size="xs" fw={500} truncate>
                      {it.product_name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      SKU: {it.seller_sku || "N/A"}
                    </Text>
                  </Box>
                  <Text size="xs" fw={700}>
                    × {it.quantity}
                  </Text>
                </Group>
              ))}
            </Stack>
          </Stack>
        )}
      </Modal>

      {/* Logs & Proof Modal */}
      <Modal
        opened={Boolean(logsOrder)}
        onClose={() => setLogsOrder(null)}
        title={`Order Logs — ${logsOrder?.id || ""}`}
        size="lg"
        centered
        styles={{
          body: {
            maxHeight: "75vh",
            overflowY: "auto",
          },
        }}
      >
        {logsOrder && (
          <Stack gap="sm">
            {(logsOrder.before_pack_photo || logsOrder.proof_photo) && (
              <Group grow align="flex-start" gap="sm">
                <Box>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>
                    Before Pack
                  </Text>
                  {logsOrder.before_pack_photo ? (
                    <Image
                      src={logsOrder.before_pack_photo}
                      radius="sm"
                      maw={220}
                      style={{ aspectRatio: "1 / 1", cursor: "pointer" }}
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
                    After Pack
                  </Text>
                  {logsOrder.proof_photo ? (
                    <Image
                      src={logsOrder.proof_photo}
                      radius="sm"
                      maw={220}
                      style={{ aspectRatio: "1 / 1", cursor: "pointer" }}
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
                No logs recorded.
              </Text>
            ) : (
              <Stack gap="xs">
                {[...(logsOrder.logs || [])].reverse().map((l, idx) => (
                  <Box
                    key={idx}
                    pb={6}
                    style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
                  >
                    <Group justify="space-between">
                      <Text size="xs" fw={600}>
                        {l.action || "Event"}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {l.timestamp ? new Date(l.timestamp).toLocaleString() : ""}
                      </Text>
                    </Group>
                    <Text size="xs" c="dimmed">
                      By: {l.actionBy || "System"}
                      {l.remark ? ` · ${l.remark}` : ""}
                    </Text>
                  </Box>
                ))}
              </Stack>
            )}
          </Stack>
        )}
      </Modal>
      {/* Report Problem Modal */}
      <Modal
        opened={Boolean(problemOrder)}
        onClose={() => setProblemOrder(null)}
        title={`Report Problem — ${problemOrder?.id || ""}`}
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Select
            label="Reason"
            size="xs"
            data={[
              "Missing Item",
              "Damaged Item",
              "Wrong Item",
              "Returned / Rejected",
              "Other",
            ]}
            value={problemReason}
            onChange={(val) => setProblemReason(val || "Missing Item")}
          />
          <Textarea
            label="Remark"
            size="xs"
            minRows={3}
            placeholder="Describe the issue..."
            value={problemRemark}
            onChange={(e) => setProblemRemark(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" size="xs" onClick={() => setProblemOrder(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              color="orange"
              loading={reportProblemMutation.isPending}
              onClick={() => reportProblemMutation.mutate()}
            >
              Submit Report
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Generate Delivery Order Modal */}
      <Modal
        opened={Boolean(doOrder)}
        onClose={() => setDoOrder(null)}
        title={`Generate Delivery Order — ${doOrder?.id || ""}`}
        size="sm"
        centered
      >
        <Stack gap="sm">
          <TextInput
            label="Recipient Name"
            size="xs"
            value={doRecipient}
            onChange={(e) => setDoRecipient(e.currentTarget.value)}
          />
          <Textarea
            label="Note"
            size="xs"
            minRows={2}
            placeholder="Optional DO note..."
            value={doNote}
            onChange={(e) => setDoNote(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" size="xs" onClick={() => setDoOrder(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              color="teal"
              loading={generateDoMutation.isPending}
              onClick={() => generateDoMutation.mutate()}
            >
              Generate DO
            </Button>
          </Group>
        </Stack>
      </Modal>
      </PageBody>
    </Box>
  );
}

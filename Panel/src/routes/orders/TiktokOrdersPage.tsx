import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActionIcon, Alert, Checkbox, Progress } from "@mantine/core";
import {
  Box,
  Button,
  Divider,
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
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  notifications,
} from "@/ui";
import {
  IconAlertTriangle,
  IconChevronDown,
  IconEdit,
  IconFileTypePdf,
  IconHistory,
  IconRefresh,
  IconSearch,
  IconTrash,
  IconTruckDelivery,
} from "@tabler/icons-react";
import { TiktokOutputContent } from "../warehouse/TiktokOutputPage";
import {
  editTiktokOrderSellerSku,
  fetchCatalogProducts,
  fetchTiktokAwbBlobUrl,
  fetchTiktokOrders,
  fetchTiktokShops,
  generateTiktokDeliveryOrder,
  reportTiktokOrderProblem,
  type TiktokOrderRecord,
} from "@/lib/api";
import { getPagePermission, getStoredUser } from "@/lib/session";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import { readLocalCache, writeLocalCache } from "../../../../shared/lib/local-cache";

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
  const [y, m, d] = val.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0).getTime();
}

function parseInputDateEnd(val: string): number {
  const [y, m, d] = val.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999).getTime();
}

function formatDateTimeDMY(ts?: number | null): string {
  if (!ts) return "-";
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "-";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function formatStatusText(status: string): string {
  const s = String(status || "").toUpperCase();
  if (s === "AWAITING_SHIPMENT") return "Awaiting Shipment";
  if (s === "AWAITING_COLLECTION") return "Awaiting Collection";
  if (s === "IN_TRANSIT" || s === "SHIPPED" || s === "PICK_UP") return "In Transit";
  if (s === "DELIVERED" || s === "COMPLETED") return "Delivered";
  if (s === "CANCELLED" || s === "CANCELED") return "Cancelled";
  return status || "-";
}

export function TiktokOrdersPage() {
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const canEdit = getPagePermission(currentUser, "/orders/tiktok") === "edit";

  const [parentTab, setParentTab] = useState<"orders" | "output">("orders");
  const [activeTab, setActiveTab] = useState<OrderTab>("pending");
  const [selectedShop, setSelectedShop] = useState<string>("all");
  const [searchInput, setSearchInput] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<string>("50");

  const isDateRangeTab =
    activeTab === "complete" || activeTab === "cancel" || activeTab === "all";

  // Date-to-date filter (default past 31 days, max 3 months) for Complete, Cancel, All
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

  // Edit Seller SKU modal
  const [editSkuOrder, setEditSkuOrder] = useState<TiktokOrderRecord | null>(null);
  const [skuEdits, setSkuEdits] = useState<
    Array<{
      index: number;
      product_name: string;
      sku_name: string;
      original_sku: string;
      seller_sku: string;
    }>
  >([]);
  const [applySameProduct, setApplySameProduct] = useState(false);
  const [detailOrder, setDetailOrder] = useState<TiktokOrderRecord | null>(null);
  const [logsOrder, setLogsOrder] = useState<TiktokOrderRecord | null>(null);
  const [awbModalOrder, setAwbModalOrder] = useState<TiktokOrderRecord | null>(null);
  const [awbBlobUrl, setAwbBlobUrl] = useState<string | null>(null);
  const [awbLoading, setAwbLoading] = useState(false);

  // Live SSE sync progress
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState(0);
  const [syncMessage, setSyncMessage] = useState("");
  const [syncStats, setSyncStats] = useState<{
    new_count?: number;
    updated_count?: number;
    total?: number;
  } | null>(null);

  const [problemOrder, setProblemOrder] = useState<TiktokOrderRecord | null>(null);
  const [reason, setReason] = useState<string>("Missing Item");
  const [problemRemark, setProblemRemark] = useState<string>("");

  const [doOrder, setDoOrder] = useState<TiktokOrderRecord | null>(null);
  const [recipientName, setRecipientName] = useState<string>("");
  const [recipientPhone, setRecipientPhone] = useState<string>("");
  const [deliveryAddress, setDeliveryAddress] = useState<string>("");
  const [postalCode, setPostalCode] = useState<string>("");
  const [doRemark, setDoRemark] = useState<string>("");
  const [skuSearch, setSkuSearch] = useState<string>("");
  const [customItems, setCustomItems] = useState<
    Array<{ sku: string; product_name: string; qty: number; uom: string }>
  >([]);

  const shopsQuery = useQuery({
    queryKey: ["tiktok", "shops"],
    initialData: () =>
      readLocalCache<Awaited<ReturnType<typeof fetchTiktokShops>>>("tiktok_shops") ?? undefined,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const res = await fetchTiktokShops();
      writeLocalCache("tiktok_shops", res);
      return res;
    },
  });

  const catalogQuery = useQuery({
    queryKey: ["catalog-products", "all"],
    queryFn: fetchCatalogProducts,
    enabled: Boolean(doOrder),
  });

  const pageLimit = Math.min(300, Math.max(50, Number(pageSize) || 50));
  const ordersCacheKey = `tiktok_orders_${activeTab}_${selectedShop}_${appliedSearch}_${page}_${pageLimit}_${isDateRangeTab ? appliedFrom : ""}_${isDateRangeTab ? appliedTo : ""}`;

  const ordersQuery = useQuery({
    queryKey: [
      "tiktok",
      "orders",
      activeTab,
      selectedShop,
      appliedSearch,
      page,
      pageLimit,
      isDateRangeTab ? appliedFrom : "",
      isDateRangeTab ? appliedTo : "",
    ],
    initialData: () =>
      readLocalCache<Awaited<ReturnType<typeof fetchTiktokOrders>>>(ordersCacheKey) ?? undefined,
    initialDataUpdatedAt: 0,
    queryFn: async () => {
      const res = await fetchTiktokOrders({
        tab: activeTab,
        shop_id: selectedShop,
        search: appliedSearch,
        page,
        limit: pageLimit,
        ...(isDateRangeTab
          ? { range_start: rangeStart, range_end: rangeEnd }
          : {}),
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

  const shopOptions = useMemo(() => {
    const base = [{ value: "all", label: "All TikTok Shops" }];
    const list = (shopsQuery.data?.shops || []).map((s) => ({
      value: s.id,
      label: s.name,
    }));
    return [...base, ...list];
  }, [shopsQuery.data]);

  const catalogSearchOptions = useMemo(() => {
    const products = catalogQuery.data?.products || [];
    const q = skuSearch.trim().toLowerCase();
    const filtered = q
      ? products.filter(
          (p) =>
            String(p.sku || "").toLowerCase().includes(q) ||
            String(p.product_name || "").toLowerCase().includes(q)
        )
      : products;
    return filtered.slice(0, 40).map((p) => ({
      value: p.sku,
      label: `${p.sku} — ${p.product_name}`,
    }));
  }, [catalogQuery.data, skuSearch]);

  const handleStartLiveSync = () => {
    if (syncing) return;
    setSyncing(true);
    setSyncProgress(5);
    setSyncMessage("Starting live TikTok sync...");
    setSyncStats(null);

    const url = `https://orbit.hsgglobalpteltd.workers.dev/api/tiktok/sync-stream?shop_id=${encodeURIComponent(selectedShop)}&days=15`;
    const es = new EventSource(url);

    es.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data) as {
          stage?: string;
          progress?: number;
          message?: string;
          new_count?: number;
          updated_count?: number;
          total?: number;
        };
        if (typeof data.progress === "number") setSyncProgress(data.progress);
        if (data.message) setSyncMessage(data.message);
        if (data.new_count !== undefined || data.updated_count !== undefined) {
          setSyncStats({
            new_count: data.new_count,
            updated_count: data.updated_count,
            total: data.total,
          });
        }
        if (data.stage === "done") {
          es.close();
          setSyncing(false);
          queryClient.invalidateQueries({ queryKey: ["tiktok", "orders"] });
          queryClient.invalidateQueries({ queryKey: ["tiktok", "sku-mappings"] });
          notifications.show({
            color: "teal",
            title: "Live Sync Complete",
            message: data.message || "TikTok orders updated.",
          });
        } else if (data.stage === "error") {
          es.close();
          setSyncing(false);
          notifications.show({
            color: "red",
            title: "Live Sync Failed",
            message: data.message || "Could not sync from TikTok.",
          });
        }
      } catch {
        // Ignore parse error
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

  const openEditSkuModal = (order: TiktokOrderRecord) => {
    if (!canEdit) {
      notifications.show({
        color: "orange",
        title: "Read-Only Access",
        message: "You do not have permission to edit Seller SKU.",
      });
      return;
    }
    setEditSkuOrder(order);
    setApplySameProduct(false);
    setSkuEdits(
      (order.items || []).map((it, idx) => ({
        index: idx,
        product_name: String(it.product_name || "Item"),
        sku_name: String(it.sku_name || ""),
        original_sku: String(it.seller_sku || "N/A"),
        seller_sku:
          String(it.seller_sku || "").toUpperCase() === "N/A"
            ? ""
            : String(it.seller_sku || ""),
      }))
    );
  };

  const editSkuMutation = useMutation({
    mutationFn: () => {
      if (!editSkuOrder) throw new Error("No order selected.");
      const edits = skuEdits
        .filter((e) => e.seller_sku.trim())
        .map((e) => ({ index: e.index, seller_sku: e.seller_sku.trim() }));
      return editTiktokOrderSellerSku(editSkuOrder.id, {
        edits,
        apply_same_product: applySameProduct,
        updated_by: currentUser?.name || "Admin",
      });
    },
    onSuccess: (res) => {
      notifications.show({
        color: "teal",
        title: "Seller SKU Updated",
        message:
          res.bulk_updated_count > 0
            ? `Updated this order + ${res.bulk_updated_count} matching order(s).`
            : "Seller SKU override saved (original raw data preserved).",
      });
      setEditSkuOrder(null);
      queryClient.invalidateQueries({ queryKey: ["tiktok", "orders"] });
      queryClient.invalidateQueries({ queryKey: ["tiktok", "sku-mappings"] });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Failed to Update Seller SKU",
        message: err.message,
      });
    },
  });

  const openReportProblemModal = (order: TiktokOrderRecord) => {
    setProblemOrder(order);
    setReason("Missing Item");
    setProblemRemark("");
  };

  const handleOpenAwb = async (order: TiktokOrderRecord) => {
    setAwbModalOrder(order);
    setAwbLoading(true);
    if (awbBlobUrl) {
      URL.revokeObjectURL(awbBlobUrl);
      setAwbBlobUrl(null);
    }
    try {
      const blobUrl = await fetchTiktokAwbBlobUrl(order.id);
      setAwbBlobUrl(blobUrl);
    } catch (err) {
      setAwbModalOrder(null);
      notifications.show({
        color: "red",
        title: "Failed to Open AWB",
        message: err instanceof Error ? err.message : "Could not load AWB PDF.",
      });
    } finally {
      setAwbLoading(false);
    }
  };

  const closeAwbModal = () => {
    setAwbModalOrder(null);
    if (awbBlobUrl) {
      URL.revokeObjectURL(awbBlobUrl);
      setAwbBlobUrl(null);
    }
  };

  const openGenerateDoModal = (order: TiktokOrderRecord) => {
    setDoOrder(order);
    setRecipientName(order.recipient_name || "");
    setRecipientPhone("");
    setDeliveryAddress("");
    setPostalCode("");
    setDoRemark(order.problem_report?.remark || "");
    setSkuSearch("");
    setCustomItems([]);
  };

  const addCatalogSku = (sku: string | null) => {
    if (!sku) return;
    const prod = (catalogQuery.data?.products || []).find((p) => p.sku === sku);
    if (!prod) return;
    setCustomItems((prev) => {
      const idx = prev.findIndex((r) => r.sku === prod.sku);
      if (idx >= 0) {
        return prev.map((r, i) => (i === idx ? { ...r, qty: r.qty + 1 } : r));
      }
      return [
        ...prev,
        {
          sku: prod.sku,
          product_name: prod.product_name,
          qty: 1,
          uom: "EA",
        },
      ];
    });
    setSkuSearch("");
  };

  const reportMutation = useMutation({
    mutationFn: () => {
      if (!problemOrder) throw new Error("No order selected.");
      return reportTiktokOrderProblem(problemOrder.id, {
        reason,
        remark: problemRemark.trim(),
        reported_by: currentUser?.name || "Admin",
      });
    },
    onSuccess: () => {
      notifications.show({
        title: "Problem Reported",
        message: "Remark logged on TikTok order. You can now generate a Delivery Order.",
        color: "teal",
      });
      setProblemOrder(null);
      queryClient.invalidateQueries({ queryKey: ["tiktok", "orders"] });
    },
    onError: (err: Error) => {
      notifications.show({
        title: "Failed to Report Problem",
        message: err.message,
        color: "red",
      });
    },
  });

  const generateDoMutation = useMutation({
    mutationFn: () => {
      if (!doOrder) throw new Error("No order selected.");
      return generateTiktokDeliveryOrder(doOrder.id, {
        remark: doRemark.trim(),
        recipient_name: recipientName.trim(),
        recipient_phone: recipientPhone.trim(),
        delivery_address: deliveryAddress.trim(),
        postal_code: postalCode.trim(),
        created_by: currentUser?.name || "Admin",
        items: customItems,
      });
    },
    onSuccess: (res) => {
      notifications.show({
        title: "Delivery Order Generated",
        message: `Created Non-Sales Order ${res.do_number} for Driver delivery.`,
        color: "green",
      });
      setDoOrder(null);
      queryClient.invalidateQueries({ queryKey: ["tiktok", "orders"] });
      queryClient.invalidateQueries({ queryKey: ["orders-non-sales"] });
    },
    onError: (err: Error) => {
      notifications.show({
        title: "Failed to Generate Delivery Order",
        message: err.message,
        color: "red",
      });
    },
  });

  const orders = ordersQuery.data?.orders || [];
  const total = ordersQuery.data?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / pageLimit));

  return (
    <Paper withBorder h="100%" style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* Top Header Bar (matches B2B Orders) */}
      <Group
        px="md"
        py="sm"
        justify="space-between"
        style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
      >
        <Box>
          <Text size="md" fw={700}>
            {parentTab === "orders" ? "TikTok Orders" : "TikTok Output"}
          </Text>
          <Text size="xs" c="dimmed">
            {parentTab === "orders"
              ? "Review TikTok shop orders, track fulfillment status, and manage problem replacements."
              : "Monthly output summary per TikTok shop, Million Ref stock-out & single monthly invoice/payment."}
          </Text>
        </Box>

        <Group gap="sm" wrap="nowrap">
          <Tabs
            value={parentTab}
            onChange={(v) => setParentTab((v as "orders" | "output") || "orders")}
          >
            <Tabs.List>
              <Tabs.Tab value="orders">TikTok Orders</Tabs.Tab>
              <Tabs.Tab value="output">TikTok Output</Tabs.Tab>
            </Tabs.List>
          </Tabs>
          <Button
            size="xs"
            leftSection={<IconRefresh size={14} />}
            loading={syncing}
            onClick={handleStartLiveSync}
          >
            Re-Sync
          </Button>
        </Group>
      </Group>

      {parentTab === "output" ? (
        <Box flex={1} mih={0} p="md" style={{ display: "flex", flexDirection: "column" }}>
          <TiktokOutputContent />
        </Box>
      ) : (
        <>

      {(syncing || syncMessage) && (
        <Box
          px="md"
          py="xs"
          style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
        >
          <Group justify="space-between" mb={4}>
            <Text size="xs" fw={600}>
              {syncMessage}
            </Text>
            <Group gap="sm">
              {syncStats && (
                <Text size="xs" c="dimmed">
                  New: <strong>{syncStats.new_count ?? 0}</strong> · Updated:{" "}
                  <strong>{syncStats.updated_count ?? 0}</strong>
                </Text>
              )}
              {!syncing && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => setSyncMessage("")}
                >
                  Dismiss
                </Button>
              )}
            </Group>
          </Group>
          <Progress value={syncProgress} size="sm" animated={syncing} />
        </Box>
      )}

      {/* Body (matches B2B Orders) */}
      <Stack flex={1} mih={0} p="md" gap="md">
        <Group justify="space-between" align="center" wrap="wrap">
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

          <Group gap="xs" wrap="wrap">
            <Select
              aria-label="Filter by TikTok Shop"
              placeholder="All TikTok Shops"
              data={shopOptions}
              value={selectedShop}
              onChange={(val) => {
                setSelectedShop(val || "all");
                setPage(1);
              }}
              w={210}
              size="xs"
            />
            {isDateRangeTab && (
              <Group gap="xs" wrap="nowrap">
                <TextInput
                  type="date"
                  aria-label="From Date"
                  value={fromDateInput}
                  onChange={(e) => setFromDateInput(e.currentTarget.value)}
                  size="xs"
                  h={36}
                  styles={{ input: { height: 36 } }}
                />
                <Text size="xs" c="dimmed">
                  to
                </Text>
                <TextInput
                  type="date"
                  aria-label="To Date"
                  value={toDateInput}
                  onChange={(e) => setToDateInput(e.currentTarget.value)}
                  size="xs"
                  h={36}
                  styles={{ input: { height: 36 } }}
                />
              </Group>
            )}
            <TextInput
              placeholder="Search"
              leftSection={<IconSearch size={16} stroke={1.6} />}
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
              w={220}
            />
            {isDateRangeTab && (
              <Button
                size="xs"
                h={36}
                leftSection={<IconSearch size={14} />}
                onClick={handleApplyFilterSearch}
              >
                Search
              </Button>
            )}
          </Group>
        </Group>

        {/* Table Container (matches B2B Orders) */}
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
          <ScrollArea flex={1}>
            {ordersQuery.isLoading ? (
              <Group justify="center" py="xl">
                <Loader size="sm" />
                <Text size="xs" c="dimmed">
                  Loading TikTok orders...
                </Text>
              </Group>
            ) : ordersQuery.isError ? (
              <Box p="md">
                <Alert color="red" title="Failed to load TikTok orders">
                  {(ordersQuery.error as Error)?.message || "Unknown error"}
                </Alert>
              </Box>
            ) : orders.length === 0 ? (
              <Text size="sm" c="dimmed" ta="center" py="xl">
                No TikTok orders found in this view.
              </Text>
            ) : (
              <Table striped highlightOnHover stickyHeader verticalSpacing="xs" horizontalSpacing="sm">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>Order / Date</Table.Th>
                    <Table.Th>Shop</Table.Th>
                    <Table.Th>Items</Table.Th>
                    <Table.Th>Courier / Tracking</Table.Th>
                    <Table.Th>Status</Table.Th>
                    <Table.Th w={105} ta="right">Amount</Table.Th>
                    <Table.Th ta="right">Action</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {orders.map((order) => {
                    const firstItem = order.items?.[0];
                    const extraCount = Math.max(0, (order.items?.length || 0) - 1);
                    const hasReportedProblem = Boolean(
                      order.problem_report?.reported_at || (order.issues?.length || 0) > 0
                    );
                    const hasDo = Boolean(order.problem_report?.do_number);

                    return (
                      <Table.Tr key={order.id}>
                        <Table.Td>
                          <Text size="xs" fw={500}>
                            {order.id}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {formatDateTimeDMY(order.create_time)}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">
                            {order.shop_name || order.shop_id || "-"}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {order.recipient_name || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td maw={260}>
                          {firstItem ? (
                            <Group gap="xs" wrap="nowrap">
                              {firstItem.sku_image && (
                                <Image
                                  src={firstItem.sku_image}
                                  w={32}
                                  h={32}
                                  radius="sm"
                                  fit="cover"
                                />
                              )}
                              <Box style={{ minWidth: 0 }}>
                                <Text size="xs" truncate>
                                  {firstItem.product_name || firstItem.seller_sku}
                                </Text>
                                <Text size="xs" c="dimmed">
                                  {firstItem.seller_sku} × {firstItem.quantity || 1}
                                  {extraCount > 0 ? ` (+${extraCount} more)` : ""}
                                </Text>
                              </Box>
                            </Group>
                          ) : (
                            <Text size="xs" c="dimmed">
                              -
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">
                            {order.shipping_provider || "-"}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {order.tracking_number || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" fw={500}>
                            {formatStatusText(order.actual_status)}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {order.packed_by
                              ? `Packed: ${order.packed_by}`
                              : order.system_status || "Unpacked"}
                          </Text>
                          {hasReportedProblem && !hasDo && (
                            <Text size="xs" c="orange" fw={500}>
                              Problem Reported
                            </Text>
                          )}
                          {hasDo && (
                            <Text size="xs" c="teal" fw={500}>
                              DO: {order.problem_report?.do_number}
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <Group justify="flex-end" gap={4} wrap="nowrap">
                            <Text size="xs" c="dimmed">
                              {order.currency || "SGD"}$
                            </Text>
                            <Text
                              size="xs"
                              fw={500}
                              w={46}
                              ta="right"
                              style={{ fontVariantNumeric: "tabular-nums" }}
                            >
                              {Number(order.total_amount || 0).toFixed(2)}
                            </Text>
                          </Group>
                        </Table.Td>
                        <Table.Td>
                          <Group justify="flex-end" wrap="nowrap">
                            <SplitActionButton
                              label="View"
                              onClick={() => setDetailOrder(order)}
                            >
                              <Menu.Item
                                leftSection={<IconFileTypePdf size={14} />}
                                onClick={() => void handleOpenAwb(order)}
                              >
                                Open AWB
                              </Menu.Item>
                              {activeTab === "all" && (
                                <Menu.Item
                                  leftSection={<IconEdit size={14} />}
                                  style={!canEdit ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                                  onClick={() => openEditSkuModal(order)}
                                >
                                  Edit Seller SKU
                                </Menu.Item>
                              )}
                              <Menu.Item
                                leftSection={<IconHistory size={14} />}
                                onClick={() => setLogsOrder(order)}
                              >
                                Logs
                              </Menu.Item>
                              {activeTab === "complete" && (
                                <>
                                  <Menu.Item
                                    color="orange"
                                    leftSection={<IconAlertTriangle size={14} />}
                                    onClick={() => openReportProblemModal(order)}
                                  >
                                    Report Problem
                                  </Menu.Item>
                                  {hasReportedProblem && !hasDo && (
                                    <Menu.Item
                                      color="teal"
                                      leftSection={<IconTruckDelivery size={14} />}
                                      onClick={() => openGenerateDoModal(order)}
                                    >
                                      Generate Delivery Order
                                    </Menu.Item>
                                  )}
                                </>
                              )}
                            </SplitActionButton>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            )}
          </ScrollArea>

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
                  { value: "50", label: "50 / page" },
                  { value: "100", label: "100 / page" },
                  { value: "300", label: "300 / page" },
                ]}
                value={pageSize}
                onChange={(val) => {
                  setPageSize(val || "50");
                  setPage(1);
                }}
                w={120}
                size="xs"
              />
            </Group>
            <Text size="xs" c="dimmed" ta="center">
              {total} Orders
            </Text>
            <Group justify="flex-end">
              {totalPages > 1 && (
                <Pagination value={page} onChange={setPage} total={totalPages} size="xs" />
              )}
            </Group>
          </Box>
        </Box>
      </Stack>

      {/* View Order Modal */}
      <Modal
        opened={Boolean(detailOrder)}
        onClose={() => setDetailOrder(null)}
        title={`TikTok Order ${detailOrder?.id || ""}`}
        size="lg"
        centered
      >
        {detailOrder && (
          <Stack gap="sm">
            <Group justify="space-between">
              <Box>
                <Text size="xs" c="dimmed">
                  Shop
                </Text>
                <Text size="sm" fw={500}>
                  {detailOrder.shop_name}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Status
                </Text>
                <Text size="sm" fw={500}>
                  {formatStatusText(detailOrder.actual_status)}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Tracking
                </Text>
                <Text size="sm" fw={500}>
                  {detailOrder.tracking_number || "-"}
                </Text>
              </Box>
            </Group>

            <Divider />

            <Text size="xs" fw={600}>
              Order Items
            </Text>
            <Stack gap="xs">
              {(detailOrder.items || []).map((it, idx) => (
                <Group key={idx} justify="space-between" wrap="nowrap" gap="sm">
                  <Group gap="xs" wrap="nowrap" miw={0} flex={1}>
                    {it.sku_image && (
                      <Image
                        src={it.sku_image}
                        w={36}
                        h={36}
                        radius="sm"
                        fit="cover"
                        style={{ flexShrink: 0 }}
                      />
                    )}
                    <Box miw={0} flex={1}>
                      <Text size="xs" fw={500}>
                        {it.product_name}
                      </Text>
                      <Text size="xs" c="dimmed">
                        SKU: {it.seller_sku}
                      </Text>
                    </Box>
                  </Group>
                  <Text size="xs" fw={500} style={{ whiteSpace: "nowrap", flexShrink: 0 }}>
                    × {it.quantity || 1}
                  </Text>
                </Group>
              ))}
            </Stack>

            {(detailOrder.issues?.length || 0) > 0 && (
              <>
                <Divider />
                <Text size="xs" fw={600}>
                  Problem Remarks
                </Text>
                <Stack gap="xs">
                  {detailOrder.issues.map((iss, i) => (
                    <Alert key={i} color="orange" title={iss.title || "Problem"}>
                      <Text size="xs">{iss.note}</Text>
                    </Alert>
                  ))}
                </Stack>
              </>
            )}

            {detailOrder.problem_report?.do_number && (
              <Alert color="teal" title="Replacement Delivery Order">
                <Text size="xs">
                  Non-Sales DO: <strong>{detailOrder.problem_report.do_number}</strong>
                </Text>
              </Alert>
            )}
          </Stack>
        )}
      </Modal>

      {/* Logs Modal */}
      <Modal
        opened={Boolean(logsOrder)}
        onClose={() => setLogsOrder(null)}
        title={`Order Logs — ${logsOrder?.id || ""}`}
        size="lg"
        centered
      >
        {logsOrder && (
          <Stack gap="sm">
            {(logsOrder.before_pack_photo || logsOrder.proof_photo) && (
              <Group grow align="flex-start" gap="sm">
                <Box>
                  <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={4}>
                    Before Pack (Picking)
                  </Text>
                  {logsOrder.before_pack_photo ? (
                    <Image
                      src={logsOrder.before_pack_photo}
                      radius="sm"
                      fit="cover"
                      bg="#F8FAFC"
                      style={{ width: "100%", maxWidth: 220, aspectRatio: "1 / 1", cursor: "pointer" }}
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
                    After Pack (Parcel)
                  </Text>
                  {logsOrder.proof_photo ? (
                    <Image
                      src={logsOrder.proof_photo}
                      radius="sm"
                      fit="cover"
                      bg="#F8FAFC"
                      style={{ width: "100%", maxWidth: 220, aspectRatio: "1 / 1", cursor: "pointer" }}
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
                No logs recorded for this order.
              </Text>
            ) : (
              [...(logsOrder.logs || [])].reverse().map((log, idx) => (
                <Paper key={idx} withBorder p="xs" radius="sm">
                  <Group justify="space-between">
                    <Text size="xs" fw={700}>
                      {log.action || "Activity"}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {formatDateTimeDMY(log.timestamp)}
                    </Text>
                  </Group>
                  <Text size="xs" c="dimmed">
                    By: {log.actionBy || "-"}
                  </Text>
                  {log.remark && <Text size="xs" mt={4}>{log.remark}</Text>}
                  {log.photoUrl && (
                    <Image
                      src={log.photoUrl}
                      w={120}
                      h={120}
                      radius="sm"
                      fit="cover"
                      mt={6}
                      style={{ cursor: "pointer" }}
                      onClick={() => window.open(log.photoUrl, "_blank")}
                    />
                  )}
                </Paper>
              ))
            )}
          </Stack>
        )}
      </Modal>

      {/* Edit Seller SKU Modal */}
      <Modal
        opened={Boolean(editSkuOrder)}
        onClose={() => setEditSkuOrder(null)}
        title={`Edit Seller SKU — ${editSkuOrder?.id || ""}`}
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Overrides are saved separately without altering the original TikTok raw order data.
          </Text>

          {skuEdits.map((row, i) => (
            <Paper key={row.index} withBorder p="xs" radius="sm">
              <Stack gap="xs">
                <Box>
                  <Text size="xs" fw={600}>
                    {row.product_name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {row.sku_name ? `Variation: ${row.sku_name} · ` : ""}
                    Current: {row.original_sku}
                  </Text>
                </Box>
                <TextInput
                  label="Seller SKU"
                  placeholder="Enter Seller SKU (e.g. BESR-400G)"
                  size="xs"
                  value={row.seller_sku}
                  onChange={(e) => {
                    const val = e.currentTarget.value;
                    setSkuEdits((prev) =>
                      prev.map((item, idx) =>
                        idx === i ? { ...item, seller_sku: val } : item
                      )
                    );
                  }}
                />
              </Stack>
            </Paper>
          ))}

          <Checkbox
            label="Apply to other orders with the same Shop + Product Name + Variation (where Seller SKU is N/A)"
            size="xs"
            checked={applySameProduct}
            onChange={(e) => setApplySameProduct(e.currentTarget.checked)}
          />

          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setEditSkuOrder(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              loading={editSkuMutation.isPending}
              disabled={skuEdits.every((e) => !e.seller_sku.trim())}
              onClick={() => editSkuMutation.mutate()}
            >
              Save Seller SKU
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Open AWB PDF Blob Modal */}
      <PdfModule
        opened={Boolean(awbModalOrder)}
        onClose={closeAwbModal}
        title={`AWB PDF — ${awbModalOrder?.id || ""}`}
        pdfUrl={awbBlobUrl}
        loading={awbLoading}
        loadingText="Loading AWB PDF..."
      />

      {/* Report Problem Modal (Remarks only) */}
      <Modal
        opened={Boolean(problemOrder)}
        onClose={() => setProblemOrder(null)}
        title={`Report Problem — ${problemOrder?.id || ""}`}
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Select
            label="Problem Type"
            data={["Missing Item", "Damaged", "Wrong Item", "Other"]}
            value={reason}
            onChange={(val) => setReason(val || "Missing Item")}
            size="xs"
            required
          />
          <Textarea
            label="Remark"
            placeholder="Describe the issue (missing/damaged details, customer request, etc.)"
            value={problemRemark}
            onChange={(e) => setProblemRemark(e.currentTarget.value)}
            size="xs"
            rows={3}
            required
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setProblemOrder(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              color="orange"
              loading={reportMutation.isPending}
              disabled={!problemRemark.trim()}
              onClick={() => reportMutation.mutate()}
            >
              Save Problem Remark
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Generate Delivery Order Modal (Custom Catalog SKUs) */}
      <Modal
        opened={Boolean(doOrder)}
        onClose={() => setDoOrder(null)}
        title={`Generate Delivery Order — ${doOrder?.id || ""}`}
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Search and add custom items from the Catalog to generate a{" "}
            <strong>Non-Sales Delivery Order</strong> for your Driver.
          </Text>

          <Group grow>
            <TextInput
              label="Recipient Name"
              placeholder="Customer name"
              value={recipientName}
              onChange={(e) => setRecipientName(e.currentTarget.value)}
              size="xs"
              required
            />
            <TextInput
              label="Recipient Phone"
              placeholder="Phone number"
              value={recipientPhone}
              onChange={(e) => setRecipientPhone(e.currentTarget.value)}
              size="xs"
            />
          </Group>

          <Group grow>
            <TextInput
              label="Delivery Address"
              placeholder="Full delivery address for Driver"
              value={deliveryAddress}
              onChange={(e) => setDeliveryAddress(e.currentTarget.value)}
              size="xs"
              required
            />
            <TextInput
              label="Postal Code"
              placeholder="e.g. 123456"
              value={postalCode}
              onChange={(e) => setPostalCode(e.currentTarget.value)}
              size="xs"
              maw={140}
            />
          </Group>

          <Divider label="Catalog Items to Send" labelPosition="left" />

          <Select
            label="Search & Add Catalog SKU"
            placeholder="Type SKU or product name..."
            searchable
            clearable
            searchValue={skuSearch}
            onSearchChange={setSkuSearch}
            data={catalogSearchOptions}
            value={null}
            onChange={(val) => addCatalogSku(val)}
            size="xs"
            nothingFoundMessage={
              catalogQuery.isLoading ? "Loading catalog..." : "No matching catalog SKU"
            }
          />

          {customItems.length === 0 ? (
            <Text size="xs" c="dimmed">
              No catalog items added yet. Search and select a SKU above.
            </Text>
          ) : (
            <Stack gap="xs">
              {customItems.map((it, idx) => (
                <Group key={it.sku} justify="space-between" wrap="nowrap">
                  <Box style={{ minWidth: 0, flex: 1 }}>
                    <Text size="xs" fw={600} truncate>
                      {it.product_name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      SKU: {it.sku} ({it.uom})
                    </Text>
                  </Box>
                  <Group gap="xs" wrap="nowrap">
                    <NumberInput
                      value={it.qty}
                      min={1}
                      max={9999}
                      w={80}
                      size="xs"
                      onChange={(val) => {
                        const qty = Math.max(1, Number(val || 1));
                        setCustomItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, qty } : row))
                        );
                      }}
                    />
                    <Select
                      data={["EA", "CTN"]}
                      value={it.uom || "EA"}
                      w={80}
                      size="xs"
                      onChange={(val) => {
                        setCustomItems((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, uom: val || "EA" } : row
                          )
                        );
                      }}
                    />
                    <Button
                      size="xs"
                      variant="subtle"
                      color="red"
                      leftSection={<IconTrash size={14} />}
                      onClick={() =>
                        setCustomItems((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      Remove
                    </Button>
                  </Group>
                </Group>
              ))}
            </Stack>
          )}

          <Textarea
            label="Delivery Remark"
            placeholder="Notes for picker / driver"
            value={doRemark}
            onChange={(e) => setDoRemark(e.currentTarget.value)}
            size="xs"
            rows={2}
          />

          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setDoOrder(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              color="teal"
              loading={generateDoMutation.isPending}
              disabled={
                !recipientName.trim() ||
                !deliveryAddress.trim() ||
                customItems.length === 0
              }
              onClick={() => generateDoMutation.mutate()}
            >
              Generate Delivery Order
            </Button>
          </Group>
        </Stack>
      </Modal>
        </>
      )}
    </Paper>
  );
}

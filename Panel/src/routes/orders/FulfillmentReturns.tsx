import { useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebouncedValue } from "@mantine/hooks";
import { TablePaginationFooter } from "@/components/TablePaginationFooter";
import { IconAlertTriangle, IconChevronDown, IconMapPin, IconSearch } from "@tabler/icons-react";
import { lookupSingaporePin } from "../../lib/geocode";
import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Center,
  Checkbox,
  Group,
  Loader,
  Menu,
  Modal,
  Pagination,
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
import {
  fetchBuyerLocations,
  fetchBuyers,
  fetchReturnOrders,
  updateReturnFulfillment,
  type ReturnOrderRecord,
} from "@/lib/api";
import { getStoredUser } from "@/lib/session";

type CollectTab = "Pending" | "Collected";
type CollectStage = "Ready to Collect" | "Paper Taken" | "Out for Collection" | "Collected";
type CollectOrderType = "Normal" | "Urgent" | "Appointment";
type DeliverMethodType = "Company Delivery" | "Self Pickup" | "Outsource Delivery";

const COLLECT_STAGES: CollectStage[] = [
  "Ready to Collect",
  "Paper Taken",
  "Out for Collection",
  "Collected",
];
const ORDER_TYPES: CollectOrderType[] = ["Normal", "Urgent", "Appointment"];
const DELIVER_METHODS: DeliverMethodType[] = [
  "Company Delivery",
  "Self Pickup",
  "Outsource Delivery",
];

export function indexToReturnMark(index: number): string {
  let n = index;
  let result = "";
  while (n >= 0) {
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26) - 1;
  }
  return `R${result}`;
}

function returnMarkToIndex(mark: string): number {
  const upper = mark.trim().toUpperCase();
  if (!upper.startsWith("R") || upper.length < 2) return -1;
  const rest = upper.slice(1);
  let idx = 0;
  for (let i = 0; i < rest.length; i++) {
    const pos = rest.charCodeAt(i) - 65;
    if (pos < 0 || pos >= 26) return -1;
    idx = idx * 26 + (pos + 1);
  }
  return idx - 1;
}

function formatDateDMY(ms?: number | null): string {
  if (!ms) return "-";
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatDateTimeDMY(ms?: number | null): string {
  if (!ms) return "-";
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

export function CollectFulfillmentPanel() {
  const currentUser = getStoredUser();
  const actorName = currentUser?.name || currentUser?.email || "Operator";
  const queryClient = useQueryClient();
  const [pageSizeStr, setPageSizeStr] = useState<string>("15");
  const pageSize = Number(pageSizeStr) || 15;

  const [activeTab, setActiveTab] = useState<CollectTab>("Pending");
  const [search, setSearch] = useState("");
  const [debouncedSearch] = useDebouncedValue(search, 250);
  const [page, setPage] = useState(1);

  const [previewOrder, setPreviewOrder] = useState<ReturnOrderRecord | null>(null);
  const [logsOrder, setLogsOrder] = useState<ReturnOrderRecord | null>(null);
  const [overwriteOrder, setOverwriteOrder] = useState<ReturnOrderRecord | null>(null);
  const [overwriteStage, setOverwriteStage] = useState<CollectStage>("Ready to Collect");
  const [overwriteHandler, setOverwriteHandler] = useState("");
  const [appointmentOrder, setAppointmentOrder] = useState<ReturnOrderRecord | null>(null);
  const [appointmentDate, setAppointmentDate] = useState("");
  const [appointmentTime, setAppointmentTime] = useState("10:00");
  const [readdressOrder, setReaddressOrder] = useState<ReturnOrderRecord | null>(null);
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

  const markMatch =
    activeTab === "Pending" ? debouncedSearch.trim().match(/^([a-zA-Z]+)\.$/) : null;
  const markTargetIndex = markMatch ? returnMarkToIndex(markMatch[1]) : null;

  const collectQuery = useQuery({
    queryKey: ["collect-fulfillment", activeTab, debouncedSearch, page, pageSize],
    queryFn: async () => {
      if (markMatch) {
        if (markTargetIndex === null || markTargetIndex < 0) {
          return { return_orders: [], total: 0, page: 1, limit: 1, total_pages: 1 };
        }
        const res = await fetchReturnOrders({
          fulfillment_tab: "Pending",
          page: markTargetIndex + 1,
          limit: 1,
        });
        return {
          ...res,
          total: res.return_orders.length,
          page: 1,
          total_pages: 1,
        };
      }
      return fetchReturnOrders({
        fulfillment_tab: activeTab,
        search: debouncedSearch || undefined,
        page,
        limit: pageSize,
      });
    },
    placeholderData: keepPreviousData,
  });

  const updateMutation = useMutation({
    mutationFn: (vars: {
      docNumber: string;
      fulfillment_status?: CollectStage;
      fulfillment_type?: CollectOrderType;
      appointment_at?: number;
      deliver_method?: DeliverMethodType;
      last_handled_by?: string;
      buyer_details?: ReturnOrderRecord["buyer_details"];
      lat_lng?: string;
      sync_to_buyer_registry?: boolean;
    }) =>
      updateReturnFulfillment(vars.docNumber, {
        fulfillment_status: vars.fulfillment_status,
        fulfillment_type: vars.fulfillment_type,
        appointment_at: vars.appointment_at,
        deliver_method: vars.deliver_method,
        last_handled_by: vars.last_handled_by,
        buyer_details: vars.buyer_details,
        lat_lng: vars.lat_lng,
        sync_to_buyer_registry: vars.sync_to_buyer_registry,
        action_by: actorName,
      }),
    onMutate: async (vars) => {
      await queryClient.cancelQueries({ queryKey: ["collect-fulfillment"] });
      const prev = queryClient.getQueriesData<{ return_orders: ReturnOrderRecord[] }>({
        queryKey: ["collect-fulfillment"],
      });
      queryClient.setQueriesData<{ return_orders: ReturnOrderRecord[] }>(
        { queryKey: ["collect-fulfillment"] },
        (old) =>
          old && Array.isArray(old.return_orders)
            ? {
                ...old,
                return_orders: old.return_orders.map((o) =>
                  o.doc_number === vars.docNumber
                    ? {
                        ...o,
                        ...(vars.fulfillment_status ? { fulfillment_status: vars.fulfillment_status } : {}),
                        ...(vars.fulfillment_type ? { fulfillment_type: vars.fulfillment_type } : {}),
                        ...(vars.last_handled_by !== undefined ? { last_handled_by: vars.last_handled_by } : {}),
                        ...(vars.buyer_details ? { buyer_details: vars.buyer_details } : {}),
                        ref_document: {
                          ...(o.ref_document || {}),
                          ...(vars.deliver_method ? { deliver_method: vars.deliver_method } : {}),
                          ...(vars.appointment_at !== undefined
                            ? { appointment_at: vars.appointment_at }
                            : {}),
                        },
                      }
                    : o
                ),
              }
            : old
      );
      setOverwriteOrder(null);
      setAppointmentOrder(null);
      setReaddressOrder(null);
      return { prev };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["collect-fulfillment"] });
      queryClient.invalidateQueries({ queryKey: ["return-orders"] });
      notifications.show({
        color: "green",
        title: "Updated",
        message: "Collection fulfillment updated.",
      });
    },
    onError: (err, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Update Failed",
        message: err instanceof Error ? err.message : "Failed to update collection",
      });
    },
  });

  const openAppointmentModal = (order: ReturnOrderRecord) => {
    const existingMs = order.ref_document?.appointment_at;
    const base = existingMs ? new Date(existingMs) : new Date(order.pickup_date || Date.now());
    const pad = (n: number) => String(n).padStart(2, "0");
    setAppointmentDate(
      `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`
    );
    setAppointmentTime(
      existingMs ? `${pad(base.getHours())}:${pad(base.getMinutes())}` : "10:00"
    );
    setAppointmentOrder(order);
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

  const openOverwriteModal = (order: ReturnOrderRecord) => {
    const curr = (order.fulfillment_status || "Ready to Collect") as CollectStage;
    setOverwriteStage(COLLECT_STAGES.includes(curr) ? curr : "Ready to Collect");
    setOverwriteHandler(order.last_handled_by || actorName);
    setOverwriteOrder(order);
  };

  const openReaddressModal = async (order: ReturnOrderRecord) => {
    setReaddressAddressId(order.buyer_details?.address_id || "");
    setReaddressChainName(order.buyer_details?.chain_name || "");
    setReaddressLocationName(order.buyer_details?.location_name || "");
    setReaddressDeliveryAddress(order.buyer_details?.delivery_address || "");
    setReaddressPostalCode(order.buyer_details?.postal_code || "");
    setReaddressLatLng(order.lat_lng || "");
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
        setReaddressSavedOptions(
          (locRes.addresses || []).map((a) => {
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
          })
        );
      }
    } catch {
      // Allow manual entry if buyer address lookup fails
    } finally {
      setReaddressLoadingOptions(false);
    }
  };

  const orders = collectQuery.data?.return_orders || [];
  const totalPages = collectQuery.data?.total_pages || 1;

  return (
    <>
      <Stack gap="md" p="md" flex={1} mih={0} style={{ overflow: "hidden" }}>
        <Group justify="space-between" align="center" wrap="nowrap">
          <Tabs
            value={activeTab}
            onChange={(val) => {
              setActiveTab(val === "Collected" ? "Collected" : "Pending");
              setPage(1);
            }}
          >
            <Tabs.List>
              <Tabs.Tab value="Pending">Pending</Tabs.Tab>
              <Tabs.Tab value="Collected">Collected</Tabs.Tab>
            </Tabs.List>
          </Tabs>

          <TextInput
            placeholder="Search"
            leftSection={<IconSearch size={16} stroke={1.6} />}
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setPage(1);
            }}
            w={260}
          />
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
          {collectQuery.isLoading ? (
            <Center flex={1}>
              <Loader size="sm" />
            </Center>
          ) : orders.length === 0 ? (
            <Center flex={1}>
              <Text size="sm" c="dimmed">
                {activeTab === "Pending"
                  ? "No pending return collections found."
                  : "No collected return orders found."}
              </Text>
            </Center>
          ) : (
            <ScrollArea h="100%">
              <Table stickyHeader highlightOnHover verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    {activeTab === "Pending" ? (
                      <>
                        <Table.Th w={65} ta="center">
                          Mark
                        </Table.Th>
                        <Table.Th w={145}>Type / Deliver By</Table.Th>
                        <Table.Th w={165}>Order Reference</Table.Th>
                        <Table.Th>Collect From</Table.Th>
                        <Table.Th w={135} style={{ whiteSpace: "nowrap" }}>
                          Collection Date
                        </Table.Th>
                        <Table.Th w={150}>Status</Table.Th>
                        <Table.Th w={150}>Last Handled By</Table.Th>
                        <Table.Th w={175}>Action</Table.Th>
                      </>
                    ) : (
                      <>
                        <Table.Th w={165} style={{ whiteSpace: "nowrap" }}>
                          Return Order Number
                        </Table.Th>
                        <Table.Th w={210}>Ref Document</Table.Th>
                        <Table.Th w={190}>Return By</Table.Th>
                        <Table.Th>Collect From</Table.Th>
                        <Table.Th w={225}>Action</Table.Th>
                      </>
                    )}
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {orders.map((order, idx) => {
                    const mark =
                      markTargetIndex !== null && markTargetIndex >= 0
                        ? indexToReturnMark(markTargetIndex)
                        : indexToReturnMark((page - 1) * pageSize + idx);
                    const stage = (order.fulfillment_status || "Ready to Collect") as CollectStage;
                    const orderType = (order.fulfillment_type || "Normal") as CollectOrderType;
                    const collectFromOneLine =
                      [order.buyer_details?.chain_name, order.buyer_details?.location_name]
                        .filter(Boolean)
                        .join(" - ") ||
                      order.buyer_details?.buyer_name ||
                      "-";

                    return (
                      <Table.Tr key={order.doc_number}>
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
                                          updateMutation.mutate({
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
                                {orderType === "Appointment" && (
                                  <Button
                                    size="compact-xs"
                                    variant="subtle"
                                    color="blue"
                                    h={18}
                                    px={4}
                                    fz={10}
                                    styles={{ inner: { justifyContent: "flex-start" } }}
                                    onClick={() => openAppointmentModal(order)}
                                  >
                                    {order.ref_document?.appointment_at
                                      ? `${formatDateDMY(order.ref_document.appointment_at)} ${new Date(
                                          order.ref_document.appointment_at
                                        ).toLocaleTimeString("en-GB", {
                                          hour: "2-digit",
                                          minute: "2-digit",
                                          hour12: false,
                                        })}`
                                      : "Set Date & Time"}
                                  </Button>
                                )}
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
                                          updateMutation.mutate({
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
                                <Text size="xs" fw={600} ff="monospace" truncate>
                                  RTV: {order.rtv_number}
                                </Text>
                                <Text size="xs" c="dimmed" ff="monospace" truncate>
                                  GRTN: {order.ref_document?.grtn_number || "-"}
                                </Text>
                              </Stack>
                            </Table.Td>
                            <Table.Td>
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
                                <Text size="xs" fw={500} truncate title={collectFromOneLine}>
                                  {collectFromOneLine}
                                </Text>
                              </Group>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs">{formatDateDMY(order.pickup_date)}</Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" fw={600}>
                                {stage}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" truncate>
                                {order.last_handled_by || "-"}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Group gap={0} wrap="nowrap">
                                <Button
                                  size="xs"
                                  variant="default"
                                  style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
                                  onClick={() => setPreviewOrder(order)}
                                >
                                  Preview
                                </Button>
                                <Menu position="bottom-end" withinPortal>
                                  <Menu.Target>
                                    <ActionIcon
                                      size={30}
                                      variant="default"
                                      aria-label="Collect actions"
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
                                    <Menu.Item onClick={() => void openReaddressModal(order)}>
                                      Re-Address
                                    </Menu.Item>
                                    <Menu.Item onClick={() => openOverwriteModal(order)}>
                                      Overwrite Status
                                    </Menu.Item>
                                    <Menu.Item onClick={() => setLogsOrder(order)}>
                                      View Logs
                                    </Menu.Item>
                                  </Menu.Dropdown>
                                </Menu>
                              </Group>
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
                                onClick={() => setPreviewOrder(order)}
                              >
                                {order.rtv_number}
                              </Anchor>
                            </Table.Td>
                            <Table.Td>
                              {order.ref_document?.grtn_number || order.ref_document?.cn_number ? (
                                <Group gap="sm">
                                  {Boolean(order.ref_document?.grtn_number) && (
                                    <Anchor
                                      component="button"
                                      type="button"
                                      underline="never"
                                      size="xs"
                                      fw={700}
                                      c="var(--mantine-color-text)"
                                      onClick={() => setPreviewOrder(order)}
                                    >
                                      GRTN
                                    </Anchor>
                                  )}
                                  {Boolean(order.ref_document?.cn_number) && (
                                    <Anchor
                                      component="button"
                                      type="button"
                                      underline="never"
                                      size="xs"
                                      fw={700}
                                      c="var(--mantine-color-text)"
                                      onClick={() => setPreviewOrder(order)}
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
                            <Table.Td>
                              <Text size="xs" truncate>
                                {order.buyer_details?.buyer_name || "-"}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" truncate>
                                {collectFromOneLine}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Group gap={0} wrap="nowrap">
                                <Button
                                  size="xs"
                                  variant="default"
                                  style={{ borderTopRightRadius: 0, borderBottomRightRadius: 0 }}
                                  onClick={() => setPreviewOrder(order)}
                                >
                                  Preview
                                </Button>
                                <Menu position="bottom-end" withinPortal>
                                  <Menu.Target>
                                    <ActionIcon
                                      size={30}
                                      variant="default"
                                      aria-label="Collected actions"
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
                                    <Menu.Item onClick={() => setLogsOrder(order)}>
                                      View Logs
                                    </Menu.Item>
                                    <Menu.Item onClick={() => openOverwriteModal(order)}>
                                      Overwrite Status
                                    </Menu.Item>
                                  </Menu.Dropdown>
                                </Menu>
                              </Group>
                            </Table.Td>
                          </>
                        )}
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
            onPageSizeChange={setPageSizeStr}
            totalCount={collectQuery.data?.total || 0}
            countLabel="Return Orders"
          />
        </Box>
      </Stack>

      {/* Preview Return Order Modal */}
      <Modal
        opened={Boolean(previewOrder)}
        onClose={() => setPreviewOrder(null)}
        title={`Return Order — ${previewOrder?.rtv_number || ""}`}
        size="lg"
      >
        {previewOrder && (
          <Stack gap="sm">
            <Group justify="space-between">
              <Box>
                <Text size="sm" fw={600}>
                  {previewOrder.buyer_details?.buyer_name || "-"}
                </Text>
                <Text size="xs" c="dimmed">
                  {previewOrder.buyer_details?.location_name ||
                    previewOrder.buyer_details?.delivery_address ||
                    "-"}
                </Text>
              </Box>
              <Text size="xs" c="dimmed">
                GRTN: {previewOrder.ref_document?.grtn_number || "-"} • CN:{" "}
                {previewOrder.ref_document?.cn_number || "-"}
              </Text>
            </Group>
            <ScrollArea mah={280}>
              <Table withTableBorder>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th w={110}>SKU</Table.Th>
                    <Table.Th>Product Name</Table.Th>
                    <Table.Th w={80} ta="right">
                      Qty
                    </Table.Th>
                    <Table.Th w={75}>UOM</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(previewOrder.return_items?.grtn_items?.length > 0
                    ? previewOrder.return_items.grtn_items
                    : previewOrder.return_items?.rtv_items || []
                  ).map((it, idx) => (
                    <Table.Tr key={idx}>
                      <Table.Td>
                        <Text size="xs" ff="monospace">
                          {it.sku || "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{it.product_name}</Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="xs">{it.qty}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{it.uom}</Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          </Stack>
        )}
      </Modal>

      {/* Appointment Date & Time Modal */}
      <Modal
        opened={Boolean(appointmentOrder)}
        onClose={() => setAppointmentOrder(null)}
        title={`Collection Appointment — ${appointmentOrder?.rtv_number || ""}`}
        size="sm"
      >
        <Stack gap="sm">
          <TextInput
            label="Appointment Date"
            type="date"
            value={appointmentDate}
            onChange={(e) => setAppointmentDate(e.currentTarget.value)}
          />
          <TextInput
            label="Appointment Time"
            type="time"
            value={appointmentTime}
            onChange={(e) => setAppointmentTime(e.currentTarget.value)}
          />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setAppointmentOrder(null)}>
              Cancel
            </Button>
            <Button
              loading={updateMutation.isPending}
              onClick={() => {
                if (!appointmentOrder || !appointmentDate) return;
                const ms = Date.parse(`${appointmentDate}T${appointmentTime || "10:00"}:00+08:00`);
                if (Number.isNaN(ms)) return;
                updateMutation.mutate({
                  docNumber: appointmentOrder.doc_number,
                  fulfillment_type: "Appointment",
                  appointment_at: ms,
                });
              }}
            >
              Save
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Overwrite Status Modal */}
      <Modal
        opened={Boolean(overwriteOrder)}
        onClose={() => setOverwriteOrder(null)}
        title={`Overwrite Status — ${overwriteOrder?.rtv_number || ""}`}
        size="sm"
      >
        <Stack gap="sm">
          <Select
            label="Collection Stage"
            data={COLLECT_STAGES}
            value={overwriteStage}
            onChange={(val) => setOverwriteStage((val as CollectStage) || "Ready to Collect")}
          />
          <TextInput
            label="Handled By"
            value={overwriteHandler}
            onChange={(e) => setOverwriteHandler(e.currentTarget.value)}
          />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setOverwriteOrder(null)}>
              Cancel
            </Button>
            <Button
              loading={updateMutation.isPending}
              onClick={() => {
                if (!overwriteOrder) return;
                updateMutation.mutate({
                  docNumber: overwriteOrder.doc_number,
                  fulfillment_status: overwriteStage,
                  last_handled_by: overwriteHandler.trim() || actorName,
                });
              }}
            >
              Save
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Logs Modal */}
      <Modal
        opened={Boolean(logsOrder)}
        onClose={() => setLogsOrder(null)}
        title={`Activity Logs — ${logsOrder?.rtv_number || ""}`}
        size="md"
      >
        <ScrollArea mah={320}>
          <Stack gap="xs">
            {(logsOrder?.logs || []).map((log, i) => (
              <Box
                key={i}
                p="xs"
                style={{
                  borderBottom: "1px solid var(--mantine-color-default-border)",
                }}
              >
                <Group justify="space-between">
                  <Text size="xs" fw={600}>
                    {log.action}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {formatDateTimeDMY(log.timestamp)}
                  </Text>
                </Group>
                <Text size="xs" c="dimmed">
                  By: {log.actionBy}
                  {log.remark ? ` • ${log.remark}` : ""}
                </Text>
              </Box>
            ))}
          </Stack>
        </ScrollArea>
      </Modal>

      {/* Re-Address Modal */}
      <Modal
        opened={Boolean(readdressOrder)}
        onClose={() => setReaddressOrder(null)}
        title={`Re-Address — ${readdressOrder?.rtv_number || ""}`}
        size="md"
      >
        {readdressOrder && (
          <Stack gap="sm">
            <Select
              label="Quick Select Saved Outlet"
              placeholder={readdressLoadingOptions ? "Loading outlets..." : "Select saved outlet..."}
              searchable
              clearable
              data={readdressSavedOptions}
              disabled={readdressLoadingOptions}
              onChange={(val) => {
                const picked = readdressSavedOptions.find((o) => o.value === val);
                if (!picked) return;
                setReaddressAddressId(picked.value);
                setReaddressChainName(picked.chain_name);
                setReaddressLocationName(picked.location_name);
                setReaddressDeliveryAddress(picked.address);
                setReaddressPostalCode(picked.postal_code);
                if (picked.lat_lng) setReaddressLatLng(picked.lat_lng);
              }}
            />
            <TextInput
              label="Chain Name"
              value={readdressChainName}
              onChange={(e) => setReaddressChainName(e.currentTarget.value)}
            />
            <TextInput
              label="Location Name"
              value={readdressLocationName}
              onChange={(e) => setReaddressLocationName(e.currentTarget.value)}
              required
            />
            <TextInput
              label="Collection Address"
              value={readdressDeliveryAddress}
              onChange={(e) => setReaddressDeliveryAddress(e.currentTarget.value)}
              required
            />
            <TextInput
              label="Postal Code"
              value={readdressPostalCode}
              onChange={(e) => setReaddressPostalCode(e.currentTarget.value)}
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
                placeholder="e.g. 1.3268, 103.6791"
                value={readdressLatLng}
                onChange={(e) => setReaddressLatLng(e.currentTarget.value)}
              />
            </Box>
            <Checkbox
              size="xs"
              label="Also save coordinate to Buyer Registry"
              checked={syncLatLngToRegistry}
              onChange={(e) => setSyncLatLngToRegistry(e.currentTarget.checked)}
            />
            <Group justify="flex-end" gap="xs">
              <Button variant="default" onClick={() => setReaddressOrder(null)}>
                Cancel
              </Button>
              <Button
                loading={updateMutation.isPending}
                disabled={!readdressLocationName.trim() || !readdressDeliveryAddress.trim()}
                onClick={() => {
                  updateMutation.mutate({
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
    </>
  );
}

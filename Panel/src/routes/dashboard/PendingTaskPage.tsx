import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconMaximize, IconMinimize, IconSearch } from "@tabler/icons-react";
import {
  Box,
  Button,
  Center,
  Group,
  Loader,
  ScrollArea,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  notifications,
  useMantineColorScheme,
} from "@/ui";
import {
  fetchOrders,
  fetchOrdersSetting,
  fetchReturnOrders,
  fetchTiktokAwbBlobUrl,
  fetchTiktokOrders,
  generateTiktokOrderAwb,
  type OrderRecord,
  type ReturnOrderRecord,
  type TiktokOrderRecord,
} from "@/lib/api";
import { generateFulfillmentPrintDocument } from "@/lib/fulfillmentPrint";
import { getStoredUser } from "@/lib/session";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { Footer } from "../../../../shared/components/shell/Footer";
import { useOrbitAppVersions } from "../../../../shared/lib/useAppVersions";
import { generateReturnPdfBlobUrl } from "../../../../shared/lib/pdfGenerator";

const PRINTED_STORAGE_KEY = "orbit_pending_task_printed_v1";
const DISPATCH_ALPHA = "ABCDEFGHIJKLMNOPQSTUVWXYZ";

function indexToAlphaMark(index: number): string {
  const safe = Math.max(0, index);
  const repeat = Math.floor(safe / DISPATCH_ALPHA.length) + 1;
  return DISPATCH_ALPHA[safe % DISPATCH_ALPHA.length].repeat(repeat);
}

function indexToReturnMark(index: number): string {
  return `R${indexToAlphaMark(index)}`;
}

type PrintedEntry = number | { at: number; by: string };

function readPrintedMap(): Record<string, PrintedEntry> {
  try {
    const raw = localStorage.getItem(PRINTED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, PrintedEntry>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function savePrintedMap(map: Record<string, PrintedEntry>): void {
  try {
    localStorage.setItem(PRINTED_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage errors
  }
}

export function PendingTaskPage() {
  const queryClient = useQueryClient();
  const [tiktokSearch, setTiktokSearch] = useState("");
  const [deliverySearch, setDeliverySearch] = useState("");
  const [collectSearch, setCollectSearch] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const { colorScheme } = useMantineColorScheme();
  const appVersions = useOrbitAppVersions();

  const enterFullscreen = () => setIsFullscreen(true);
  const exitFullscreen = () => setIsFullscreen(false);
  const [printedMap, setPrintedMap] = useState<Record<string, PrintedEntry>>(() => readPrintedMap());
  const [generatingAwbId, setGeneratingAwbId] = useState<string | null>(null);
  const [viewer, setViewer] = useState<{
    title: string;
    blobUrl: string | null;
    loading?: boolean;
    printKey?: string;
  } | null>(null);

  const closeViewer = () => {
    if (viewer?.blobUrl) URL.revokeObjectURL(viewer.blobUrl);
    setViewer(null);
  };

  const markAsPrinted = (key: string) => {
    if (!key) return;
    const actor = getStoredUser()?.name || getStoredUser()?.email || "";
    setPrintedMap((prev) => {
      const next: Record<string, PrintedEntry> = {
        ...prev,
        [key]: { at: Date.now(), by: actor },
      };
      savePrintedMap(next);
      return next;
    });
  };

  const tiktokQuery = useQuery({
    queryKey: ["pending-task", "tiktok"],
    queryFn: () => fetchTiktokOrders({ tab: "pending", shop_id: "all", limit: 300 }),
    staleTime: 20_000,
  });

  const deliveryQuery = useQuery({
    queryKey: ["pending-task", "delivery"],
    queryFn: () =>
      fetchOrders({
        channel: "B2B,B2C" as "B2B",
        fulfillment_tab: "Pending",
        page: 1,
        limit: 300,
      }),
    staleTime: 20_000,
  });

  const collectQuery = useQuery({
    queryKey: ["pending-task", "collect"],
    queryFn: () =>
      fetchReturnOrders({
        fulfillment_tab: "Pending",
        page: 1,
        limit: 300,
      }),
    staleTime: 20_000,
  });

  const ordersSettingQuery = useQuery({
    queryKey: ["orders-setting"],
    queryFn: fetchOrdersSetting,
    staleTime: 5 * 60_000,
  });

  const generateAwbMutation = useMutation({
    mutationFn: (orderId: string) => generateTiktokOrderAwb(orderId),
    onMutate: (orderId) => setGeneratingAwbId(orderId),
    onSuccess: (res, orderId) => {
      queryClient.setQueryData<{ orders?: TiktokOrderRecord[]; total?: number }>(
        ["pending-task", "tiktok"],
        (old) =>
          old && Array.isArray(old.orders)
            ? {
                ...old,
                orders: old.orders.map((o) =>
                  o.id === orderId
                    ? { ...o, ...(res.order || {}), tracking_number: res.tracking_number }
                    : o
                ),
              }
            : old
      );
      void queryClient.invalidateQueries({ queryKey: ["pending-task", "tiktok"] });
      void queryClient.invalidateQueries({ queryKey: ["tiktok-orders"] });
      notifications.show({
        color: "green",
        title: "AWB Generated",
        message: `Tracking ${res.tracking_number} is ready.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Generate AWB Failed",
        message: err.message || "Could not generate TikTok AWB.",
      });
    },
    onSettled: () => setGeneratingAwbId(null),
  });

  const tiktokOrders = tiktokQuery.data?.orders || [];
  const deliveryOrders = deliveryQuery.data?.orders || [];
  const collectOrders = collectQuery.data?.return_orders || [];

  const filteredTiktok = useMemo(() => {
    const q = tiktokSearch.trim().toLowerCase();
    if (!q) return tiktokOrders;
    return tiktokOrders.filter(
      (o) =>
        o.id.toLowerCase().includes(q) ||
        String(o.tracking_number || "")
          .toLowerCase()
          .includes(q)
    );
  }, [tiktokOrders, tiktokSearch]);

  const fulfillmentPriority = (t?: string): number =>
    t === "Urgent" ? 0 : t === "Appointment" ? 1 : 2;

  const groupSameLocation = <T,>(
    items: T[],
    getPriority: (item: T) => number,
    getLocKey: (item: T) => string
  ): T[] => {
    const sorted = [...items].sort((a, b) => getPriority(a) - getPriority(b));
    const buckets = new Map<string, T[]>();
    for (const item of sorted) {
      const key = `${getPriority(item)}::${getLocKey(item)}`;
      const list = buckets.get(key);
      if (list) list.push(item);
      else buckets.set(key, [item]);
    }
    return Array.from(buckets.values()).flat();
  };

  const filteredDelivery = useMemo(() => {
    const raw = deliverySearch.trim();
    const base = deliveryOrders.map((order, idx) => ({
      order,
      mark: order.mark_group?.trim() || indexToAlphaMark(idx),
    }));
    const mapped = groupSameLocation(
      base,
      (x) => fulfillmentPriority(x.order.fulfillment_type),
      ({ order }) => {
        const buyer = String(order.buyer_details?.chain_name || order.buyer_details?.buyer_name || "")
          .trim()
          .toUpperCase();
        const loc = String(
          order.buyer_details?.location_name || order.buyer_details?.delivery_address || ""
        )
          .trim()
          .toUpperCase();
        const pc = String(order.buyer_details?.postal_code || "").trim().toUpperCase();
        return loc || pc ? `${buyer}__${loc}__${pc}` : order.doc_number;
      }
    );
    if (!raw) return mapped;
    const isMarkOnly = raw.endsWith(".");
    const q = (isMarkOnly ? raw.slice(0, -1) : raw).trim().toUpperCase();
    return mapped.filter(({ order, mark }) => {
      if (isMarkOnly) return mark.toUpperCase() === q;
      const ql = raw.toLowerCase();
      return (
        mark.toLowerCase().includes(ql) ||
        String(order.po_number || "").toLowerCase().includes(ql) ||
        String(order.ref_document?.do_number || "").toLowerCase().includes(ql) ||
        String(order.buyer_details?.buyer_name || "").toLowerCase().includes(ql) ||
        String(order.buyer_details?.chain_name || "").toLowerCase().includes(ql) ||
        String(order.buyer_details?.location_name || "").toLowerCase().includes(ql)
      );
    });
  }, [deliveryOrders, deliverySearch]);

  const filteredCollect = useMemo(() => {
    const raw = collectSearch.trim();
    const mapped = collectOrders
      .map((ro, idx) => ({
        ro,
        mark:
          (ro as ReturnOrderRecord & { mark_group?: string }).mark_group?.trim() ||
          indexToReturnMark(idx),
      }))
      .sort(
        (a, b) =>
          fulfillmentPriority(a.ro.fulfillment_type) -
          fulfillmentPriority(b.ro.fulfillment_type)
      );
    if (!raw) return mapped;
    const isMarkOnly = raw.endsWith(".");
    const q = (isMarkOnly ? raw.slice(0, -1) : raw).trim().toUpperCase();
    return mapped.filter(({ ro, mark }) => {
      if (isMarkOnly) return mark.toUpperCase() === q;
      const ql = raw.toLowerCase();
      return (
        mark.toLowerCase().includes(ql) ||
        String(ro.rtv_number || "").toLowerCase().includes(ql) ||
        String(ro.doc_number || "").toLowerCase().includes(ql) ||
        String(ro.ref_document?.grtn_number || "").toLowerCase().includes(ql) ||
        String(ro.buyer_details?.buyer_name || "").toLowerCase().includes(ql) ||
        String(ro.buyer_details?.chain_name || "").toLowerCase().includes(ql) ||
        String(ro.buyer_details?.location_name || "").toLowerCase().includes(ql)
      );
    });
  }, [collectOrders, collectSearch]);

  const handleViewAwb = async (ord: TiktokOrderRecord) => {
    try {
      if (viewer?.blobUrl) URL.revokeObjectURL(viewer.blobUrl);
      setViewer({ title: `AWB — ${ord.id}`, blobUrl: null, loading: true, printKey: ord.id });
      const blobUrl = await fetchTiktokAwbBlobUrl(ord.id);
      setViewer({ title: `AWB — ${ord.id}`, blobUrl, loading: false, printKey: ord.id });
    } catch (err) {
      setViewer(null);
      notifications.show({
        color: "red",
        title: "AWB Preview Failed",
        message: err instanceof Error ? err.message : "Could not load AWB PDF.",
      });
    }
  };

  const handlePrintDelivery = async (order: OrderRecord, mark: string) => {
    try {
      if (viewer?.blobUrl) URL.revokeObjectURL(viewer.blobUrl);
      setViewer({
        title: `Print Document — ${order.po_number || order.doc_number}`,
        blobUrl: null,
        loading: true,
        printKey: order.doc_number,
      });
      const printCfg = ordersSettingQuery.data?.setting?.b2b_print_config;
      const result = await generateFulfillmentPrintDocument(order, mark, printCfg);
      setViewer({
        title: result.title,
        blobUrl: result.blobUrl,
        loading: false,
        printKey: order.doc_number,
      });
    } catch (err) {
      setViewer(null);
      notifications.show({
        color: "red",
        title: "Document Error",
        message: err instanceof Error ? err.message : "Failed to generate PDF.",
      });
    }
  };

  const handlePrintCollect = async (ro: ReturnOrderRecord, mark: string) => {
    try {
      if (viewer?.blobUrl) URL.revokeObjectURL(viewer.blobUrl);
      setViewer({
        title: `Print Document — ${ro.rtv_number || ro.doc_number}`,
        blobUrl: null,
        loading: true,
        printKey: ro.doc_number,
      });
      const blobUrl = await generateReturnPdfBlobUrl(ro, "RTV");
      setViewer({
        title: `Return Order (${mark}) — ${ro.rtv_number || ro.doc_number}`,
        blobUrl,
        loading: false,
        printKey: ro.doc_number,
      });
    } catch (err) {
      setViewer(null);
      notifications.show({
        color: "red",
        title: "Document Error",
        message: err instanceof Error ? err.message : "Failed to generate Return PDF.",
      });
    }
  };

  const gridContent = (
    <Box
      flex={1}
      w="100%"
      maw={1320}
      mx="auto"
      px="xl"
      py="lg"
      style={{ minHeight: 0, display: "flex", flexDirection: "column" }}
    >
      <SimpleGrid
        cols={3}
        spacing="lg"
        h="100%"
        flex={1}
        style={{ minHeight: 0, gridTemplateRows: "minmax(0, 1fr)" }}
      >
        {/* Left: TikTok Task */}
        <Box
          style={{
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            border: "1px solid var(--mantine-color-default-border)",
            borderTop: "3px solid var(--mantine-color-cyan-6)",
            borderRadius: "var(--mantine-radius-default)",
            backgroundColor: "rgba(6, 182, 212, 0.03)",
            overflow: "hidden",
          }}
        >
          <Stack
            gap="xs"
            p="sm"
            style={{
              borderBottom: "1px solid var(--mantine-color-default-border)",
              backgroundColor: "rgba(6, 182, 212, 0.09)",
            }}
          >
            <Group justify="space-between" align="baseline">
              <Text size="sm" fw={700} c="cyan.7">
                TikTok Task
              </Text>
              <Text fz={28} fw={700} lh={1} c="cyan.7" style={{ fontVariantNumeric: "tabular-nums" }}>
                {tiktokOrders.length}
              </Text>
            </Group>
            <TextInput
              size="xs"
              placeholder="Search Order ID or Tracking ID..."
              leftSection={<IconSearch size={14} stroke={1.6} />}
              value={tiktokSearch}
              onChange={(e) => setTiktokSearch(e.currentTarget.value)}
            />
          </Stack>

          <ScrollArea flex={1} mih={0}>
            {tiktokQuery.isLoading ? (
              <Center py="xl">
                <Loader size="sm" />
              </Center>
            ) : filteredTiktok.length === 0 ? (
              <Center py="xl">
                <Text size="xs" c="dimmed">
                  No pending TikTok tasks
                </Text>
              </Center>
            ) : (
              <Stack gap={0}>
                {filteredTiktok.map((ord) => {
                  const tracking = String(ord.tracking_number || "").trim();
                  const hasTracking = Boolean(
                    tracking &&
                      tracking.toUpperCase() !== "N/A" &&
                      tracking !== "-" &&
                      tracking.toLowerCase() !== "null" &&
                      tracking.toLowerCase() !== "undefined"
                  );
                  return (
                    <Group
                      key={ord.id}
                      justify="space-between"
                      wrap="nowrap"
                      gap="xs"
                      px="sm"
                      py="xs"
                      style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
                    >
                      <Box miw={0} flex={1}>
                        <Text size="xs" fw={600} truncate>
                          {ord.id}
                        </Text>
                        <Text size="xs" c={hasTracking ? "dimmed" : "orange"} truncate>
                          {hasTracking ? ord.tracking_number : "AWB not generated"}
                        </Text>
                      </Box>
                      {hasTracking ? (
                        <Button
                          size="compact-xs"
                          variant="default"
                          onClick={() => void handleViewAwb(ord)}
                        >
                          View AWB
                        </Button>
                      ) : (
                        <Button
                          size="compact-xs"
                          loading={generatingAwbId === ord.id}
                          onClick={() => generateAwbMutation.mutate(ord.id)}
                        >
                          Generate AWB
                        </Button>
                      )}
                    </Group>
                  );
                })}
              </Stack>
            )}
          </ScrollArea>
        </Box>

        {/* Center: Delivery Task */}
        <Box
          style={{
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            border: "1px solid var(--mantine-color-default-border)",
            borderTop: "3px solid var(--mantine-color-teal-6)",
            borderRadius: "var(--mantine-radius-default)",
            backgroundColor: "rgba(16, 185, 129, 0.03)",
            overflow: "hidden",
          }}
        >
          <Stack
            gap="xs"
            p="sm"
            style={{
              borderBottom: "1px solid var(--mantine-color-default-border)",
              backgroundColor: "rgba(16, 185, 129, 0.09)",
            }}
          >
            <Group justify="space-between" align="baseline">
              <Text size="sm" fw={700} c="teal.7">
                Delivery Task
              </Text>
              <Text fz={28} fw={700} lh={1} c="teal.7" style={{ fontVariantNumeric: "tabular-nums" }}>
                {deliveryOrders.length}
              </Text>
            </Group>
            <TextInput
              size="xs"
              placeholder="Search PO, DO, Name, or A. for Mark..."
              leftSection={<IconSearch size={14} stroke={1.6} />}
              value={deliverySearch}
              onChange={(e) => setDeliverySearch(e.currentTarget.value)}
            />
          </Stack>

          <ScrollArea flex={1} mih={0}>
            {deliveryQuery.isLoading ? (
              <Center py="xl">
                <Loader size="sm" />
              </Center>
            ) : filteredDelivery.length === 0 ? (
              <Center py="xl">
                <Text size="xs" c="dimmed">
                  No pending delivery tasks
                </Text>
              </Center>
            ) : (
              <Stack gap={0}>
                {filteredDelivery.map(({ order, mark }) => {
                  const isPrinted = Boolean(printedMap[order.doc_number]);
                  const titleName =
                    order.buyer_details?.chain_name?.trim() ||
                    order.buyer_details?.buyer_name?.trim() ||
                    "-";
                  const locName = order.buyer_details?.location_name?.trim() || "";
                  const fType = order.fulfillment_type || "Normal";
                  return (
                    <Group
                      key={order.doc_number}
                      justify="space-between"
                      align="center"
                      wrap="nowrap"
                      gap="xs"
                      px="sm"
                      py="xs"
                      style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
                    >
                      <Stack gap={0} align="center" w={44} style={{ flexShrink: 0 }}>
                        <Text size="sm" fw={700} ta="center">
                          {mark}
                        </Text>
                        {fType === "Urgent" && (
                          <Text size="10px" fw={700} c="red.7" lh={1}>
                            Urgent
                          </Text>
                        )}
                        {fType === "Appointment" && (
                          <Text size="10px" fw={700} c="blue.7" lh={1}>
                            Appt
                          </Text>
                        )}
                      </Stack>
                      <Box miw={0} flex={1}>
                        <Text size="xs" fw={600} truncate>
                          {titleName}
                        </Text>
                        {locName && (
                          <Text size="xs" c="dimmed" truncate>
                            {locName}
                          </Text>
                        )}
                      </Box>
                      <Stack gap={2} align="flex-end" style={{ flexShrink: 0 }}>
                        <Box pos="relative" style={{ display: "inline-flex" }}>
                          <Button
                            size="compact-xs"
                            variant="default"
                            onClick={() => void handlePrintDelivery(order, mark)}
                          >
                            Print Document
                          </Button>
                          {!isPrinted && (
                            <Box
                              aria-hidden="true"
                              style={{
                                position: "absolute",
                                top: -4,
                                right: 8,
                                width: 9,
                                height: 9,
                                borderRadius: "50%",
                                backgroundColor: "#e03131",
                                border: "1.5px solid var(--mantine-color-body)",
                                pointerEvents: "none",
                              }}
                            />
                          )}
                        </Box>
                        {(order.po_number || order.doc_number) && (
                          <Text fz={10.5} ff="monospace" c="dimmed" lh={1.1} ta="right">
                            {order.po_number || order.doc_number}
                          </Text>
                        )}
                      </Stack>
                    </Group>
                  );
                })}
              </Stack>
            )}
          </ScrollArea>
        </Box>

        {/* Right: Collect Task */}
        <Box
          style={{
            display: "flex",
            flexDirection: "column",
            minHeight: 0,
            border: "1px solid var(--mantine-color-default-border)",
            borderTop: "3px solid var(--mantine-color-orange-6)",
            borderRadius: "var(--mantine-radius-default)",
            backgroundColor: "rgba(245, 158, 11, 0.03)",
            overflow: "hidden",
          }}
        >
          <Stack
            gap="xs"
            p="sm"
            style={{
              borderBottom: "1px solid var(--mantine-color-default-border)",
              backgroundColor: "rgba(245, 158, 11, 0.09)",
            }}
          >
            <Group justify="space-between" align="baseline">
              <Text size="sm" fw={700} c="orange.7">
                Collect Task
              </Text>
              <Text fz={28} fw={700} lh={1} c="orange.7" style={{ fontVariantNumeric: "tabular-nums" }}>
                {collectOrders.length}
              </Text>
            </Group>
            <TextInput
              size="xs"
              placeholder="Search RTV, Name, or RA. for Mark..."
              leftSection={<IconSearch size={14} stroke={1.6} />}
              value={collectSearch}
              onChange={(e) => setCollectSearch(e.currentTarget.value)}
            />
          </Stack>

          <ScrollArea flex={1} mih={0}>
            {collectQuery.isLoading ? (
              <Center py="xl">
                <Loader size="sm" />
              </Center>
            ) : filteredCollect.length === 0 ? (
              <Center py="xl">
                <Text size="xs" c="dimmed">
                  No pending collect tasks
                </Text>
              </Center>
            ) : (
              <Stack gap={0}>
                {filteredCollect.map(({ ro, mark }) => {
                  const isPrinted = Boolean(printedMap[ro.doc_number]);
                  const titleName =
                    ro.buyer_details?.chain_name?.trim() ||
                    ro.buyer_details?.buyer_name?.trim() ||
                    "-";
                  const locName = ro.buyer_details?.location_name?.trim() || "";
                  const fType = ro.fulfillment_type || "Normal";
                  return (
                    <Group
                      key={ro.doc_number}
                      justify="space-between"
                      align="center"
                      wrap="nowrap"
                      gap="xs"
                      px="sm"
                      py="xs"
                      style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
                    >
                      <Stack gap={0} align="center" w={44} style={{ flexShrink: 0 }}>
                        <Text size="sm" fw={700} ta="center">
                          {mark}
                        </Text>
                        {fType === "Urgent" && (
                          <Text size="10px" fw={700} c="red.7" lh={1}>
                            Urgent
                          </Text>
                        )}
                        {fType === "Appointment" && (
                          <Text size="10px" fw={700} c="blue.7" lh={1}>
                            Appt
                          </Text>
                        )}
                      </Stack>
                      <Box miw={0} flex={1}>
                        <Text size="xs" fw={600} truncate>
                          {titleName}
                        </Text>
                        {locName && (
                          <Text size="xs" c="dimmed" truncate>
                            {locName}
                          </Text>
                        )}
                        {(ro.po_number || ro.doc_number) && (
                          <Text size="11px" ff="monospace" c="dimmed" truncate>
                            {ro.po_number || ro.doc_number}
                          </Text>
                        )}
                      </Box>
                      <Stack gap={2} align="flex-end" style={{ flexShrink: 0 }}>
                        <Button
                          size="compact-xs"
                          variant="default"
                          onClick={() => void handlePrintCollect(ro, mark)}
                        >
                          Print Document
                        </Button>
                        {isPrinted && (
                          <Text size="10px" fw={600} c="teal">
                            Printed
                          </Text>
                        )}
                      </Stack>
                    </Group>
                  );
                })}
              </Stack>
            )}
          </ScrollArea>
        </Box>
      </SimpleGrid>
    </Box>
  );

  const pdfViewerModal = (
      <PdfModule
        opened={Boolean(viewer)}
        onClose={closeViewer}
        title={viewer?.title || "Document Preview"}
        blobUrl={viewer?.blobUrl}
        loading={Boolean(viewer?.loading)}
        iframeTitle={viewer?.title}
        hideToolbar
        showPrintButton
        onPrint={() => {
          if (viewer?.printKey) {
            markAsPrinted(viewer.printKey);
          }
        }}
      />
  );

  if (isFullscreen) {
    return (
      <Box
        pos="fixed"
        top={0}
        left={0}
        right={0}
        bottom={0}
        px="xl"
        py="lg"
        style={{
          zIndex: 180,
          backgroundColor: "var(--mantine-color-body)",
          display: "flex",
          flexDirection: "column",
          gap: "var(--mantine-spacing-sm)",
          overflow: "hidden",
        }}
      >
        <Group
          justify="space-between"
          align="center"
          w="100%"
          maw={1320}
          mx="auto"
          px="xl"
          style={{ flexShrink: 0 }}
        >
          <Box>
            <Text size="md" fw={700}>
              Pending Task
            </Text>
            <Text size="xs" c="dimmed">
              Pending TikTok to pack and Delivery Job or collection.
            </Text>
          </Box>
          <Button
            size="xs"
            variant="default"
            leftSection={<IconMinimize size={14} stroke={1.6} />}
            onClick={exitFullscreen}
          >
            Exit Fullscreen
          </Button>
        </Group>
        {gridContent}
        <Box w="100%" maw={1320} mx="auto" px="xl" style={{ flexShrink: 0 }}>
          <Footer
            versionLabel={appVersions.op_version}
            colorScheme={colorScheme === "dark" ? "dark" : "light"}
          />
        </Box>
        {pdfViewerModal}
      </Box>
    );
  }

  return (
    <PageContainer
      title="Pending Task"
      subtitle="Pending TikTok to pack and Delivery Job or collection."
      headerRight={
        <Button
          size="xs"
          variant="default"
          leftSection={<IconMaximize size={14} stroke={1.6} />}
          onClick={enterFullscreen}
        >
          Fullscreen
        </Button>
      }
    >
      {gridContent}
      {pdfViewerModal}
    </PageContainer>
  );
}

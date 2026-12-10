import { useEffect, useMemo, useState } from "react";
import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Center,
  Group,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Pagination,
  Paper,
  ScrollArea,
  Stack,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import {
  IconChevronDown,
  IconClipboardCheck,
  IconFileText,
  IconPhotoPlus,
  IconPrinter,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react";
import {
  BuyerGrnItem,
  PortalDocumentRecord,
  PortalOrderRecord,
  PortalPriceItem,
  PortalProduct,
  VerifiedBuyerSession,
  fetchPortalDocumentBlobUrl,
  fetchPortalDocuments,
  fetchPortalOrdersHistory,
  getPortalOrderLineItems,
  submitBuyerGrn,
} from "../api";
import {
  buildPortalOrderDocumentBlobUrl,
  buildPriceListingPdfBlobUrl,
  buildProductSpecPdfBlobUrl,
  downloadPortalOrderDocument,
} from "../pdf";
import { PageShell } from "./PageShell";

function formatDmy(value?: number | string | null): string {
  if (value === null || value === undefined || value === "") return "-";
  const s = String(value).trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s;
  const num = Number(s);
  const d =
    /^\d{10,13}$/.test(s) && Number.isFinite(num)
      ? new Date(s.length === 10 ? num * 1000 : num)
      : new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  return `${String(d.getDate()).padStart(2, "0")}/${String(
    d.getMonth() + 1
  ).padStart(2, "0")}/${d.getFullYear()}`;
}

function parsePackQty(packSize?: string): number {
  if (!packSize) return 1;
  const match = String(packSize).match(/(\d+(?:\.\d+)?)/);
  const n = match ? Number(match[1]) : 1;
  return Number.isFinite(n) && n > 0 ? n : 1;
}

async function compressImageUnder100Kb(file: File): Promise<string> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Invalid image file."));
    image.src = dataUrl;
  });

  const maxBytes = 100 * 1024;
  const dimensions = [1280, 960, 760];

  for (const maxDim of dimensions) {
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is not supported in this browser.");
    ctx.drawImage(img, 0, 0, width, height);

    for (let quality = 0.8; quality >= 0.35; quality -= 0.1) {
      const encoded = canvas.toDataURL("image/jpeg", Number(quality.toFixed(2)));
      const base64Part = encoded.split(",")[1] || "";
      const approxBytes = Math.ceil((base64Part.length * 3) / 4);
      if (approxBytes <= maxBytes) {
        return encoded;
      }
    }
  }

  // Final aggressive fallback at 640px width
  const fallbackScale = Math.min(1, 640 / Math.max(img.width, img.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * fallbackScale));
  canvas.height = Math.max(1, Math.round(img.height * fallbackScale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not supported.");
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.35);
}

export function OrderHistoryPage({
  session,
  isMobile,
}: {
  session: VerifiedBuyerSession;
  isMobile: boolean;
}) {
  const [orders, setOrders] = useState<PortalOrderRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<"pending" | "complete" | "all">(
    "pending"
  );
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 12;
  const [printingDoc, setPrintingDoc] = useState<string | null>(null);

  // PDF Blob Popup Viewer state (100% mirror of OrbitPanel)
  const [viewer, setViewer] = useState<{
    order: PortalOrderRecord;
    docType: "PO" | "GDN" | "INV";
    blobUrl: string | null;
  } | null>(null);
  const [viewerLoading, setViewerLoading] = useState(false);

  // Issue GRN Modal State
  const [grnOrder, setGrnOrder] = useState<PortalOrderRecord | null>(null);
  const [grnItems, setGrnItems] = useState<BuyerGrnItem[]>([]);
  const [grnRemark, setGrnRemark] = useState("");
  const [grnImages, setGrnImages] = useState<string[]>([]);
  const [grnSubmitting, setGrnSubmitting] = useState(false);
  const [grnError, setGrnError] = useState<string | null>(null);
  const [compressingImages, setCompressingImages] = useState(false);

  const closeViewer = () => {
    if (viewer?.blobUrl) {
      URL.revokeObjectURL(viewer.blobUrl);
    }
    setViewer(null);
  };

  const openDocument = async (
    order: PortalOrderRecord,
    docType: "PO" | "GDN" | "INV"
  ) => {
    if (viewer?.blobUrl) {
      URL.revokeObjectURL(viewer.blobUrl);
    }
    const hasGdn = Boolean(
      order.ref_document?.gdn_number || order.final_invoice?.gdn_number
    );
    const hasInv = Boolean(
      order.ref_document?.inv_number ||
        order.final_invoice?.inv_number ||
        (order.final_invoice?.items && order.final_invoice.items.length > 0)
    );
    if ((docType === "GDN" && !hasGdn) || (docType === "INV" && !hasInv)) {
      setViewer({ order, docType, blobUrl: null });
      return;
    }
    setViewer({ order, docType, blobUrl: null });
    setViewerLoading(true);
    try {
      const blobUrl = await buildPortalOrderDocumentBlobUrl(order, docType);
      setViewer({ order, docType, blobUrl });
    } finally {
      setViewerLoading(false);
    }
  };

  const loadOrders = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchPortalOrdersHistory(
        session.buyer.id,
        session.contact.id
      );
      setOrders(list);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load order history."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadOrders();
    const onGlobalRefresh = () => {
      void loadOrders();
    };
    window.addEventListener("db-refresh", onGlobalRefresh);
    return () => window.removeEventListener("db-refresh", onGlobalRefresh);
  }, [session.buyer.id, session.contact.id]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((order) => {
      const isComplete =
        (order.fulfillment_status || "").toLowerCase() === "delivered";
      if (activeTab === "pending" && isComplete) return false;
      if (activeTab === "complete" && !isComplete) return false;
      if (!q) return true;
      const loc = String(order.buyer_details?.location_name || "").toLowerCase();
      const addr = String(order.buyer_details?.address || "").toLowerCase();
      return (
        (order.po_number || "").toLowerCase().includes(q) ||
        (order.doc_number || "").toLowerCase().includes(q) ||
        loc.includes(q) ||
        addr.includes(q)
      );
    });
  }, [orders, activeTab, search]);

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / pageSize));
  const paginatedOrders = useMemo(
    () => filteredOrders.slice((page - 1) * pageSize, page * pageSize),
    [filteredOrders, page]
  );

  useEffect(() => {
    setPage(1);
  }, [activeTab, search]);

  const openIssueGrn = (order: PortalOrderRecord) => {
    const existingGrn = order.pod_details?.buyer_grn;
    const sourceItems = getPortalOrderLineItems(order, "GDN");

    if (existingGrn) {
      setGrnItems(existingGrn.items || []);
      setGrnRemark(existingGrn.remark || "");
      setGrnImages(existingGrn.images || []);
    } else {
      setGrnItems(
        (sourceItems || []).map((it) => ({
          sku: it.sku,
          product_name: it.product_name,
          uom: it.uom || "CTN",
          gdn_qty: Number(it.qty || 0),
          buyer_received_qty: Number(it.qty || 0),
          remark: "",
        }))
      );
      setGrnRemark("");
      setGrnImages([]);
    }
    setGrnError(null);
    setGrnOrder(order);
  };

  const handleGrnImagesSelected = async (
    files: FileList | null
  ): Promise<void> => {
    if (!files || files.length === 0) return;
    setGrnError(null);
    const remaining = 10 - grnImages.length;
    if (remaining <= 0) {
      setGrnError("Maximum 10 images allowed.");
      return;
    }
    const picked = Array.from(files).slice(0, remaining);
    setCompressingImages(true);
    try {
      const compressed: string[] = [];
      for (const file of picked) {
        compressed.push(await compressImageUnder100Kb(file));
      }
      setGrnImages((prev) => [...prev, ...compressed].slice(0, 10));
    } catch (err) {
      setGrnError(
        err instanceof Error ? err.message : "Failed to compress image."
      );
    } finally {
      setCompressingImages(false);
    }
  };

  const handleSubmitGrn = async () => {
    if (!grnOrder) return;
    if (grnImages.length < 2) {
      setGrnError("Please upload at least 2 photos as receiving evidence.");
      return;
    }
    if (grnImages.length > 10) {
      setGrnError("Maximum 10 photos allowed.");
      return;
    }
    setGrnError(null);
    setGrnSubmitting(true);
    try {
      const { order: updatedOrder } = await submitBuyerGrn(grnOrder.doc_number, {
        buyer_id: session.buyer.id,
        contact_id: session.contact.id,
        items: grnItems,
        remark: grnRemark.trim(),
        images: grnImages,
      });
      setOrders((prev) =>
        prev.map((o) =>
          o.doc_number === updatedOrder.doc_number ? updatedOrder : o
        )
      );
      setGrnOrder(null);
    } catch (err) {
      setGrnError(
        err instanceof Error ? err.message : "Failed to submit Buyer GRN."
      );
    } finally {
      setGrnSubmitting(false);
    }
  };

  const handlePrintAll = async (order: PortalOrderRecord) => {
    setPrintingDoc(order.doc_number);
    try {
      await downloadPortalOrderDocument(order, "ALL");
    } finally {
      setPrintingDoc(null);
    }
  };

  return (
    <>
    <Paper
      withBorder
      h="100%"
      className="p11-page-shell"
      style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
    >
      {/* Top Header Bar (100% mirror of Project12 b2b.tsx) */}
      <Group
        px="md"
        py="sm"
        justify="space-between"
        style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
      >
        <Box>
          <Text size="md" fw={700}>
            Order History
          </Text>
          <Text size="xs" c="dimmed">
            {session.scoped_address_id
              ? "Showing orders for your assigned outlet"
              : `${session.buyer.buyer_name} — All Company Orders`}
          </Text>
        </Box>
      </Group>

      <Stack flex={1} mih={0} p="md" gap="md">
        <Group justify="space-between" align="center" wrap="wrap">
          <Tabs
            value={activeTab}
            onChange={(v) =>
              setActiveTab((v as "pending" | "complete" | "all") || "pending")
            }
          >
            <Tabs.List>
              <Tabs.Tab value="pending">Pending</Tabs.Tab>
              <Tabs.Tab value="complete">Complete</Tabs.Tab>
              <Tabs.Tab value="all">All</Tabs.Tab>
            </Tabs.List>
          </Tabs>

          <TextInput
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            placeholder="Search"
            leftSection={<IconSearch size={16} stroke={1.6} />}
            w={isMobile ? "100%" : 240}
          />
        </Group>

        {error && (
          <Text size="sm" c="red.7" fw={500}>
            {error}
          </Text>
        )}

        {loading ? (
          <Paper withBorder radius="md" flex={1} mih={240}>
            <Center h="100%">
              <Loader size="sm" />
            </Center>
          </Paper>
        ) : filteredOrders.length === 0 ? (
          <Paper withBorder radius="md" flex={1} mih={240}>
            <Center h="100%">
              <Text size="sm" c="dimmed">
                No Order Found
              </Text>
            </Center>
          </Paper>
        ) : isMobile ? (
          <div className="divide-y divide-slate-200">
            {paginatedOrders.map((order) => {
              const hasGdn = Boolean(
                order.ref_document?.gdn_number || order.final_invoice?.gdn_number
              );
              const hasInv = Boolean(
                order.ref_document?.inv_number ||
                  order.final_invoice?.inv_number ||
                  (order.final_invoice?.items &&
                    order.final_invoice.items.length > 0)
              );
              const hasBuyerGrn = Boolean(order.pod_details?.buyer_grn);
              const deliverTo =
                order.buyer_details?.location_name ||
                order.buyer_details?.address ||
                "-";

              return (
                <div key={order.doc_number} className="py-3 flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Anchor
                        component="button"
                        type="button"
                        underline="never"
                        size="sm"
                        fw={700}
                        onClick={() => void openDocument(order, "PO")}
                      >
                        {order.po_number || order.doc_number}
                      </Anchor>
                      <Text size="xs" c="dimmed">
                        Date: {formatDmy(order.create_date)} | Delivery:{" "}
                        {formatDmy(
                          order.pod_details?.delivered_at || order.delivery_date
                        )}
                      </Text>
                    </div>
                    <div className="text-right">
                      <Text fw={600} size="xs">
                        {order.status || "Pending"}
                      </Text>
                      <Text size="11px" c="dimmed">
                        {order.fulfillment_status || "Pending Fulfillment"}
                      </Text>
                    </div>
                  </div>

                  <Text size="xs" c="dimmed">
                    Deliver To: {deliverTo}
                  </Text>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <Group gap="sm">
                      <Anchor
                        component="button"
                        type="button"
                        underline="never"
                        size="xs"
                        fw={700}
                        c="var(--mantine-color-text)"
                        onClick={() => void openDocument(order, "PO")}
                      >
                        PO
                      </Anchor>
                      {hasGdn && (
                        <Anchor
                          component="button"
                          type="button"
                          underline="never"
                          size="xs"
                          fw={700}
                          c="var(--mantine-color-text)"
                          onClick={() => void openDocument(order, "GDN")}
                        >
                          GDN
                        </Anchor>
                      )}
                      {hasInv && (
                        <Anchor
                          component="button"
                          type="button"
                          underline="never"
                          size="xs"
                          fw={700}
                          c="var(--mantine-color-text)"
                          onClick={() => void openDocument(order, "INV")}
                        >
                          INV
                        </Anchor>
                      )}
                    </Group>

                    <Group gap={0} wrap="nowrap">
                      <Button
                        size="compact-xs"
                        variant="default"
                        leftSection={<IconPrinter size={12} />}
                        loading={printingDoc === order.doc_number}
                        onClick={() => void handlePrintAll(order)}
                        style={{
                          borderTopRightRadius: 0,
                          borderBottomRightRadius: 0,
                        }}
                      >
                        Print Document
                      </Button>
                      <Menu position="bottom-end" withinPortal>
                        <Menu.Target>
                          <Button
                            size="compact-xs"
                            variant="default"
                            px={6}
                            style={{
                              borderTopLeftRadius: 0,
                              borderBottomLeftRadius: 0,
                              borderLeft: 0,
                            }}
                          >
                            <IconChevronDown size={12} />
                          </Button>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Item
                            leftSection={<IconClipboardCheck size={14} />}
                            onClick={() => openIssueGrn(order)}
                          >
                            {hasBuyerGrn
                              ? "View / Update Issue GRN"
                              : "Issue GRN"}
                          </Menu.Item>
                        </Menu.Dropdown>
                      </Menu>
                    </Group>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <Paper
            withBorder
            radius="md"
            flex={1}
            mih={0}
            style={{
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <Table style={{ tableLayout: "fixed", width: "100%" }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={160}>Purchase Order</Table.Th>
                  <Table.Th w={115}>Date</Table.Th>
                  <Table.Th>Deliver To</Table.Th>
                  <Table.Th w={125}>Delivery Date</Table.Th>
                  <Table.Th w={150}>Ref Document</Table.Th>
                  <Table.Th w={150}>Status</Table.Th>
                  <Table.Th w={175} ta="right">
                    Action
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
            </Table>

            <ScrollArea flex={1}>
              <Table
                striped
                highlightOnHover
                style={{ tableLayout: "fixed", width: "100%" }}
              >
                <Table.Tbody>
                  {paginatedOrders.map((order) => {
                    const hasGdn = Boolean(
                      order.ref_document?.gdn_number ||
                        order.final_invoice?.gdn_number
                    );
                    const hasInv = Boolean(
                      order.ref_document?.inv_number ||
                        order.final_invoice?.inv_number ||
                        (order.final_invoice?.items &&
                          order.final_invoice.items.length > 0)
                    );
                    const hasBuyerGrn = Boolean(order.pod_details?.buyer_grn);
                    const deliverTo =
                      order.buyer_details?.location_name ||
                      order.buyer_details?.address ||
                      "-";

                    return (
                      <Table.Tr key={order.doc_number}>
                        <Table.Td w={160}>
                          <Anchor
                            component="button"
                            type="button"
                            underline="never"
                            size="xs"
                            fw={700}
                            onClick={() => void openDocument(order, "PO")}
                          >
                            {order.po_number || order.doc_number}
                          </Anchor>
                          {hasBuyerGrn && (
                            <Text size="11px" c="orange.7" fw={600}>
                              GRN Logged
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td w={115}>
                          <Text size="xs">{formatDmy(order.create_date)}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" truncate>
                            {deliverTo}
                          </Text>
                        </Table.Td>
                        <Table.Td w={125}>
                          <Text
                            size="xs"
                            fw={order.pod_details?.delivered_at ? 600 : undefined}
                            c={order.pod_details?.delivered_at ? "teal" : undefined}
                          >
                            {formatDmy(
                              order.pod_details?.delivered_at ||
                                order.delivery_date
                            )}
                          </Text>
                        </Table.Td>
                        <Table.Td w={150}>
                          <Group gap="sm">
                            <Anchor
                              component="button"
                              type="button"
                              underline="never"
                              size="xs"
                              fw={700}
                              c="var(--mantine-color-text)"
                              onClick={() => void openDocument(order, "PO")}
                            >
                              PO
                            </Anchor>
                            {hasGdn && (
                              <Anchor
                                component="button"
                                type="button"
                                underline="never"
                                size="xs"
                                fw={700}
                                c="var(--mantine-color-text)"
                                onClick={() => void openDocument(order, "GDN")}
                              >
                                GDN
                              </Anchor>
                            )}
                            {hasInv && (
                              <Anchor
                                component="button"
                                type="button"
                                underline="never"
                                size="xs"
                                fw={700}
                                c="var(--mantine-color-text)"
                                onClick={() => void openDocument(order, "INV")}
                              >
                                INV
                              </Anchor>
                            )}
                          </Group>
                        </Table.Td>
                        <Table.Td w={150}>
                          <Text fw={600} size="xs">
                            {order.status || "Pending"}
                          </Text>
                          <Text size="11px" c="dimmed">
                            {order.fulfillment_status || "Pending Fulfillment"}
                          </Text>
                        </Table.Td>
                        <Table.Td w={175}>
                          <Group gap={0} wrap="nowrap">
                            <Button
                              size="xs"
                              variant="default"
                              loading={printingDoc === order.doc_number}
                              onClick={() => void handlePrintAll(order)}
                              style={{
                                borderTopRightRadius: 0,
                                borderBottomRightRadius: 0,
                              }}
                            >
                              Print Document
                            </Button>
                            <Menu position="bottom-end" withinPortal>
                              <Menu.Target>
                                <ActionIcon
                                  size={30}
                                  variant="default"
                                  aria-label="Order actions"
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
                                <Menu.Item
                                  leftSection={<IconClipboardCheck size={14} />}
                                  onClick={() => openIssueGrn(order)}
                                >
                                  {hasBuyerGrn
                                    ? "View / Update Issue GRN"
                                    : "Issue GRN"}
                                </Menu.Item>
                              </Menu.Dropdown>
                            </Menu>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          </Paper>
        )}

        {!loading && (
          <Group justify="space-between" align="center" pt={2}>
            <Text size="xs" c="dimmed">
              Display {paginatedOrders.length} of {filteredOrders.length} Orders{" "}
              {activeTab === "pending"
                ? "Pending"
                : activeTab === "complete"
                ? "Complete"
                : ""}
            </Text>
            <Pagination
              size="sm"
              total={totalPages}
              value={page}
              onChange={setPage}
            />
          </Group>
        )}
      </Stack>
    </Paper>

      {/* PDF Blob Popup Modal (100% mirror of OrbitPanel) */}
      <Modal
        opened={Boolean(viewer)}
        onClose={closeViewer}
        size="xl"
        centered
        padding={0}
        fullScreen={isMobile}
        title={
          viewer ? (
            <Tabs
              value={viewer.docType}
              onChange={(val) => {
                if (val && val !== viewer.docType) {
                  void openDocument(viewer.order, val as "PO" | "GDN" | "INV");
                }
              }}
            >
              <Tabs.List style={{ borderBottom: "none" }}>
                <Tabs.Tab value="PO">Purchase Order</Tabs.Tab>
                <Tabs.Tab value="GDN">Goods Delivery Note</Tabs.Tab>
                <Tabs.Tab value="INV">Tax Invoice</Tabs.Tab>
              </Tabs.List>
            </Tabs>
          ) : null
        }
        styles={{
          content: { overflow: "hidden" },
          header: {
            borderBottom: "1px solid var(--mantine-color-default-border)",
            padding: "8px 16px 0 16px",
          },
          body: {
            padding: 0,
            height: isMobile ? "calc(100vh - 54px)" : "80vh",
            overflow: "hidden",
          },
        }}
      >
        {viewer && (
          <Box w="100%" h="100%" style={{ overflow: "hidden" }}>
            {viewerLoading ? (
              <Center h="100%">
                <Loader size="sm" />
              </Center>
            ) : viewer.blobUrl ? (
              <iframe
                src={viewer.blobUrl}
                title={`${viewer.order.po_number} ${viewer.docType}`}
                style={{
                  width: "100%",
                  height: "100%",
                  border: 0,
                  display: "block",
                }}
              />
            ) : (
              <Center h="100%" p="xl">
                <Stack gap="xs" align="center" maw={360}>
                  <Text size="sm" fw={600}>
                    {viewer.docType === "GDN"
                      ? "Goods Delivery Note Pending Delivery"
                      : "Invoice Not Generated Yet"}
                  </Text>
                  <Text size="xs" c="dimmed" ta="center">
                    {viewer.docType === "GDN"
                      ? "The Goods Delivery Note will be available once delivery is completed."
                      : "The Invoice will be available once billing is completed."}
                  </Text>
                </Stack>
              </Center>
            )}
          </Box>
        )}
      </Modal>

      {/* Issue GRN Modal */}
      <Modal
        opened={Boolean(grnOrder)}
        onClose={() => {
          if (!grnSubmitting) setGrnOrder(null);
        }}
        title={`Issue GRN — ${grnOrder?.po_number || grnOrder?.doc_number || ""}`}
        size="lg"
        fullScreen={isMobile}
      >
        <Stack gap="md">
          <Text size="xs" c="dimmed">
            Report any receiving quantity discrepancy against the HSG Delivery
            Note (GDN). Your reported quantities, remarks, and photos are
            recorded separately for HSG Admin counter-checking and do not alter
            the invoice directly.
          </Text>

          <ScrollArea>
            <Table verticalSpacing="xs" horizontalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>SKU</Table.Th>
                  <Table.Th>Product</Table.Th>
                  <Table.Th ta="right">GDN Qty</Table.Th>
                  <Table.Th w={110}>Received Qty</Table.Th>
                  <Table.Th>Item Remark</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {grnItems.map((item, idx) => (
                  <Table.Tr key={`${item.sku}-${idx}`}>
                    <Table.Td>
                      <Text size="xs" fw={600}>
                        {item.sku}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{item.product_name}</Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Text size="xs" fw={600}>
                        {item.gdn_qty} {item.uom}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <NumberInput
                        size="xs"
                        min={0}
                        value={item.buyer_received_qty}
                        onChange={(val) => {
                          const next = Number(val ?? 0);
                          setGrnItems((prev) =>
                            prev.map((row, i) =>
                              i === idx
                                ? { ...row, buyer_received_qty: next }
                                : row
                            )
                          );
                        }}
                      />
                    </Table.Td>
                    <Table.Td>
                      <TextInput
                        size="xs"
                        placeholder="Short / damaged..."
                        value={item.remark || ""}
                        onChange={(e) => {
                          const val = e.currentTarget.value;
                          setGrnItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, remark: val } : row
                            )
                          );
                        }}
                      />
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>

          <Textarea
            label="Overall Receiving Remark"
            placeholder="Describe what was missing, damaged, or different from the GDN..."
            value={grnRemark}
            onChange={(e) => setGrnRemark(e.currentTarget.value)}
            minRows={2}
          />

          <div className="flex flex-col gap-2">
            <Group justify="space-between" align="center">
              <Text size="sm" fw={600}>
                Receiving Photos (Min 2, Max 10 — compressed ≤ 100 KB)
              </Text>
              <label
                className="inline-flex cursor-pointer items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold"
                style={{ borderColor: "var(--mantine-color-default-border)" }}
              >
                <IconPhotoPlus size={14} />
                {compressingImages ? "Compressing..." : "Add Photos"}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={compressingImages || grnImages.length >= 10}
                  onChange={(e) => {
                    void handleGrnImagesSelected(e.currentTarget.files);
                    e.currentTarget.value = "";
                  }}
                  className="hidden"
                />
              </label>
            </Group>

            <Text size="xs" c="dimmed">
              {grnImages.length} / 10 photos attached
            </Text>

            {grnImages.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {grnImages.map((src, idx) => (
                  <div
                    key={idx}
                    className="relative overflow-hidden border border-slate-200 rounded"
                  >
                    <img
                      src={src}
                      alt={`GRN evidence ${idx + 1}`}
                      className="h-24 w-full object-cover"
                    />
                    <ActionIcon
                      size="xs"
                      color="red"
                      variant="filled"
                      onClick={() =>
                        setGrnImages((prev) => prev.filter((_, i) => i !== idx))
                      }
                      style={{ position: "absolute", top: 4, right: 4 }}
                      aria-label="Remove photo"
                    >
                      <IconTrash size={12} />
                    </ActionIcon>
                  </div>
                ))}
              </div>
            )}
          </div>

          {grnError && (
            <Text size="xs" c="red.7" fw={600}>
              {grnError}
            </Text>
          )}

          <Group justify="flex-end">
            <Button
              variant="subtle"
              color="gray"
              disabled={grnSubmitting}
              onClick={() => setGrnOrder(null)}
            >
              Cancel
            </Button>
            <Button
              color="dark"
              loading={grnSubmitting}
              disabled={compressingImages}
              onClick={() => void handleSubmitGrn()}
            >
              Submit GRN
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

function formatPacking(packSize?: string, uom?: string): string {
  const rawPack = String(packSize || "").trim();
  const cleanUom = String(uom || "CTN").trim().toUpperCase() || "CTN";
  if (!rawPack) return cleanUom;
  if (/ea\s*\/\s*ctn/i.test(rawPack)) return rawPack.toUpperCase().replace(/\s+/g, "");
  const numMatch = rawPack.match(/^(\d+(?:\.\d+)?)$/);
  if (numMatch) {
    return `${numMatch[1]}EA/${cleanUom}`;
  }
  return rawPack;
}

function computeBuyerMargin(
  rsp: number | null | undefined,
  buyerPrice: number | null | undefined
): { text: string; positive: boolean | null } {
  const r = rsp != null ? Number(rsp) : 0;
  const bp = buyerPrice != null ? Number(buyerPrice) : 0;
  if (r <= 0 || bp <= 0) return { text: "-", positive: null };
  const gain = r - bp;
  const pct = Math.round(((r - bp) / r) * 100);
  return {
    text: `${gain >= 0 ? "+" : "-"}$${Math.abs(gain).toFixed(2)} (${pct}%)`,
    positive: gain >= 0,
  };
}

export function ListingPricePage({
  session,
  products,
  isMobile,
}: {
  session: VerifiedBuyerSession;
  products: PortalProduct[];
  isMobile: boolean;
}) {
  const [search, setSearch] = useState("");
  const [pdfViewer, setPdfViewer] = useState<{
    title: string;
    url: string;
  } | null>(null);
  const [printingPdf, setPrintingPdf] = useState(false);

  const items = session.price_items || [];
  const productBySku = useMemo(() => {
    const map = new Map<string, PortalProduct>();
    for (const p of products) {
      map.set(p.sku.trim().toUpperCase(), p);
    }
    return map;
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        (i.sku || "").toLowerCase().includes(q) ||
        (i.buyer_sku || "").toLowerCase().includes(q) ||
        (i.product_name || "").toLowerCase().includes(q)
    );
  }, [items, search]);

  const closePdfViewer = () => {
    if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
    setPdfViewer(null);
  };

  const handlePrintPriceListing = async () => {
    setPrintingPdf(true);
    try {
      if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
      const url = await buildPriceListingPdfBlobUrl({
        sheetName: session.buyer.buyer_name,
        items: filtered,
      });
      setPdfViewer({
        title: search.trim()
          ? `Price Listing — "${search.trim()}"`
          : `Price Listing — ${session.buyer.buyer_name}`,
        url,
      });
    } finally {
      setPrintingPdf(false);
    }
  };

  const handleOpenProductSpec = async (item: PortalPriceItem) => {
    const matched = productBySku.get(item.sku.trim().toUpperCase());
    const product: PortalProduct = matched || {
      id: item.sku,
      sku: item.sku,
      product_name: item.product_name,
      brand: "-",
      category: "-",
      uom: item.uom || "CTN",
      pack_size: item.pack_size || "",
      single_barcode: "-",
      carton_barcode: "-",
      image_url: "",
      description: "",
      shelf_life: "",
      storage_condition: "",
    };
    if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
    const url = await buildProductSpecPdfBlobUrl(product);
    setPdfViewer({
      title: `Product Spec — ${product.product_name || product.sku}`,
      url,
    });
  };

  return (
    <>
    <Paper
      withBorder
      h="100%"
      className="p11-page-shell"
      style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
    >
      <Group
        px="md"
        py="sm"
        justify="space-between"
        wrap="wrap"
        gap="sm"
        style={{
          borderBottom: "1px solid var(--mantine-color-default-border)",
        }}
      >
        <Box>
          <Text size="md" fw={700}>
            Listing Price
          </Text>
          <Text size="xs" c="dimmed">
            {`${session.buyer.buyer_name} — Contract Price Sheet`}
          </Text>
        </Box>

        <Group gap="xs" wrap="wrap" w={isMobile ? "100%" : "auto"}>
          <TextInput
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            placeholder="Search SKU, Stock Code, or product..."
            leftSection={<IconSearch size={16} stroke={1.6} />}
            flex={isMobile ? 1 : undefined}
            w={isMobile ? undefined : 260}
          />
          <Button
            variant="default"
            leftSection={<IconPrinter size={15} stroke={1.6} />}
            loading={printingPdf}
            disabled={filtered.length === 0}
            onClick={() => void handlePrintPriceListing()}
          >
            Print Price Listing
          </Button>
        </Group>
      </Group>

      <Stack flex={1} mih={0} p="md" gap="md">
        {filtered.length === 0 ? (
          <Paper withBorder radius="md" flex={1} mih={220}>
            <Center h="100%">
              <Text size="sm" c="dimmed">
                No contracted listing prices available for this account.
              </Text>
            </Center>
          </Paper>
        ) : isMobile ? (
          <ScrollArea flex={1}>
            <div className="divide-y divide-slate-200">
              {filtered.map((item) => {
                const eaPrice = item.promo_price ?? item.buyer_price;
                const margin = computeBuyerMargin(item.market_price, eaPrice);
                return (
                  <div key={item.sku} className="py-2.5 flex flex-col gap-1">
                    <Text size="sm" fw={600}>
                      {(item.product_name || "-").toUpperCase()}
                    </Text>
                    <Text size="xs" c="dimmed">
                      SKU: {item.sku}
                      {item.buyer_sku ? ` | Stock Code: ${item.buyer_sku}` : ""}{" "}
                      | {formatPacking(item.pack_size, item.uom)}
                    </Text>
                    <Group justify="space-between" align="center">
                      <Group gap="md">
                        <Text size="xs" fw={600}>
                          {eaPrice != null ? `$${Number(eaPrice).toFixed(2)}` : "-"}
                          {eaPrice != null && (
                            <Text span size="11px" c="dimmed" fw={400}>
                              EA
                            </Text>
                          )}
                        </Text>
                        <Text
                          size="xs"
                          c={
                            margin.positive === true
                              ? "teal"
                              : margin.positive === false
                              ? "red"
                              : "dimmed"
                          }
                        >
                          {margin.text}
                        </Text>
                        <Text size="xs" fw={600}>
                          RSP:{" "}
                          {item.market_price != null
                            ? `$${Number(item.market_price).toFixed(2)}`
                            : "-"}
                        </Text>
                      </Group>
                      <Button
                        size="compact-xs"
                        variant="default"
                        onClick={() => void handleOpenProductSpec(item)}
                      >
                        Details
                      </Button>
                    </Group>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        ) : (
          <Paper
            withBorder
            radius="md"
            flex={1}
            mih={0}
            style={{
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <Table style={{ tableLayout: "fixed", width: "100%" }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={115}>SKU</Table.Th>
                  <Table.Th w={115}>Stock Code</Table.Th>
                  <Table.Th>Product Name</Table.Th>
                  <Table.Th w={115}>Packing</Table.Th>
                  <Table.Th w={105} ta="right">
                    Price
                  </Table.Th>
                  <Table.Th w={135} ta="right">
                    Margin
                  </Table.Th>
                  <Table.Th w={95} ta="right">
                    RSP
                  </Table.Th>
                  <Table.Th w={110} ta="right" pr={20}>
                    Action
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
            </Table>

            <ScrollArea flex={1}>
              <Table
                striped
                highlightOnHover
                style={{ tableLayout: "fixed", width: "100%" }}
              >
                <Table.Tbody>
                  {filtered.map((item) => {
                    const activeEa = item.promo_price ?? item.buyer_price;
                    const margin = computeBuyerMargin(
                      item.market_price,
                      activeEa
                    );
                    return (
                      <Table.Tr key={item.sku}>
                        <Table.Td w={115}>
                          <Text size="xs" fw={600} truncate>
                            {item.sku}
                          </Text>
                        </Table.Td>
                        <Table.Td w={115}>
                          <Text size="xs" c="dimmed" truncate>
                            {item.buyer_sku || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" truncate>
                            {(item.product_name || "-").toUpperCase()}
                          </Text>
                        </Table.Td>
                        <Table.Td w={115}>
                          <Text size="xs">
                            {formatPacking(item.pack_size, item.uom)}
                          </Text>
                        </Table.Td>
                        <Table.Td w={105} ta="right">
                          <Text size="xs" fw={600}>
                            {activeEa != null
                              ? `$${Number(activeEa).toFixed(2)}`
                              : "-"}
                            {activeEa != null && (
                              <Text span size="11px" c="dimmed" fw={400}>
                                EA
                              </Text>
                            )}
                          </Text>
                        </Table.Td>
                        <Table.Td w={135} ta="right">
                          <Text
                            size="xs"
                            fw={600}
                            c={
                              margin.positive === true
                                ? "teal"
                                : margin.positive === false
                                ? "red"
                                : "dimmed"
                            }
                          >
                            {margin.text}
                          </Text>
                        </Table.Td>
                        <Table.Td w={95} ta="right">
                          <Text size="xs" fw={600}>
                            {item.market_price != null
                              ? `$${Number(item.market_price).toFixed(2)}`
                              : "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td w={110} ta="right" pr={20}>
                          <Button
                            size="xs"
                            variant="default"
                            onClick={() => void handleOpenProductSpec(item)}
                          >
                            Details
                          </Button>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          </Paper>
        )}
      </Stack>
    </Paper>

    <Modal
      opened={Boolean(pdfViewer)}
      onClose={closePdfViewer}
      title={pdfViewer?.title || "Document"}
      size="xl"
      centered
      padding={0}
      fullScreen={isMobile}
      styles={{
        content: { overflow: "hidden" },
        header: {
          borderBottom: "1px solid var(--mantine-color-default-border)",
          padding: "10px 16px",
        },
        body: {
          padding: 0,
          height: isMobile ? "calc(100vh - 54px)" : "80vh",
          overflow: "hidden",
        },
      }}
    >
      {pdfViewer && (
        <iframe
          src={pdfViewer.url}
          title={pdfViewer.title}
          style={{
            width: "100%",
            height: "100%",
            border: 0,
            display: "block",
          }}
        />
      )}
    </Modal>
    </>
  );
}

export function DocumentsPage({
  session,
  isMobile,
}: {
  session: VerifiedBuyerSession;
  isMobile: boolean;
}) {
  const [docs, setDocs] = useState<PortalDocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [pdfViewer, setPdfViewer] = useState<{
    title: string;
    url: string;
  } | null>(null);

  const loadDocs = async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await fetchPortalDocuments(
        session.buyer.id,
        session.contact.id
      );
      setDocs(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load documents.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDocs();
    const onGlobalRefresh = () => void loadDocs();
    window.addEventListener("db-refresh", onGlobalRefresh);
    return () => window.removeEventListener("db-refresh", onGlobalRefresh);
  }, [session.buyer.id, session.contact.id]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(
      (d) =>
        d.file_name.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q)
    );
  }, [docs, search]);

  const handleOpenDoc = async (doc: PortalDocumentRecord) => {
    setOpeningId(doc.id);
    try {
      if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
      const url = await fetchPortalDocumentBlobUrl(
        doc.id,
        session.buyer.id,
        session.contact.id
      );
      setPdfViewer({ title: doc.file_name, url });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to open PDF.");
    } finally {
      setOpeningId(null);
    }
  };

  return (
    <>
      <Paper
        withBorder
        h="100%"
        className="p11-page-shell"
        style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
      >
        <Group
          px="md"
          py="sm"
          justify="space-between"
          wrap="wrap"
          gap="sm"
          style={{
            borderBottom: "1px solid var(--mantine-color-default-border)",
          }}
        >
          <Box>
            <Text size="md" fw={700}>
              Documents
            </Text>
            <Text size="xs" c="dimmed">
              {`${session.buyer.buyer_name} — Account Documents & Receipts`}
            </Text>
          </Box>

          <TextInput
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            placeholder="Search documents..."
            leftSection={<IconSearch size={16} stroke={1.6} />}
            w={isMobile ? "100%" : 260}
          />
        </Group>

        <Stack flex={1} mih={0} p="md" gap="md">
          {error && (
            <Text size="xs" c="red.7" fw={600}>
              {error}
            </Text>
          )}

          {loading ? (
            <Paper withBorder radius="md" flex={1} mih={220}>
              <Center h="100%">
                <Loader size="sm" />
              </Center>
            </Paper>
          ) : filtered.length === 0 ? (
            <Paper withBorder radius="md" flex={1} mih={220}>
              <Center h="100%">
                <Stack gap="xs" align="center">
                  <IconFileText size={32} stroke={1.5} style={{ opacity: 0.55 }} />
                  <Text size="sm" c="dimmed">
                    No Documents Found
                  </Text>
                </Stack>
              </Center>
            </Paper>
          ) : (
            <Paper
              withBorder
              radius="md"
              flex={1}
              mih={0}
              style={{
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
              }}
            >
              <Table style={{ tableLayout: "fixed", width: "100%" }}>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th w={240}>File Name</Table.Th>
                    <Table.Th>Description</Table.Th>
                    <Table.Th w={140}>Upload Date</Table.Th>
                    <Table.Th w={110} ta="right" pr={20}>
                      Action
                    </Table.Th>
                  </Table.Tr>
                </Table.Thead>
              </Table>

              <ScrollArea flex={1}>
                <Table
                  striped
                  highlightOnHover
                  style={{ tableLayout: "fixed", width: "100%" }}
                >
                  <Table.Tbody>
                    {filtered.map((doc) => (
                      <Table.Tr key={doc.id}>
                        <Table.Td w={240}>
                          <Text size="xs" fw={600} truncate>
                            {doc.file_name}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" c="dimmed" truncate>
                            {doc.description || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td w={140}>
                          <Text size="xs">{formatDmy(doc.created_at)}</Text>
                        </Table.Td>
                        <Table.Td w={110} ta="right" pr={20}>
                          <Button
                            size="xs"
                            variant="default"
                            loading={openingId === doc.id}
                            onClick={() => void handleOpenDoc(doc)}
                          >
                            Open
                          </Button>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            </Paper>
          )}
        </Stack>
      </Paper>

      <Modal
        opened={Boolean(pdfViewer)}
        onClose={() => {
          if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
          setPdfViewer(null);
        }}
        title={pdfViewer?.title || "Document"}
        size="xl"
        centered
        padding={0}
        fullScreen={isMobile}
        styles={{
          content: { overflow: "hidden" },
          header: {
            borderBottom: "1px solid var(--mantine-color-default-border)",
            padding: "10px 16px",
          },
          body: {
            padding: 0,
            height: isMobile ? "calc(100vh - 54px)" : "80vh",
            overflow: "hidden",
          },
        }}
      >
        {pdfViewer && (
          <iframe
            src={pdfViewer.url}
            title={pdfViewer.title}
            style={{
              width: "100%",
              height: "100%",
              border: 0,
              display: "block",
            }}
          />
        )}
      </Modal>
    </>
  );
}

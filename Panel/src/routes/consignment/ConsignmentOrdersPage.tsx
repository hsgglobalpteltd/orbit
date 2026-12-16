import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconPlus, IconSearch, IconTrash, IconUpload } from "@tabler/icons-react";
import {
  ActionIcon,
  Anchor,
  Button,
  Group,
  Image,
  Menu,
  Modal,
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
import { PageContainer } from "../../../../shared/components/PageContainer";
import { DataTable } from "../../../../shared/components/DataTable";
import { ConfirmModal } from "../../../../shared/components/ConfirmModal";
import { OrderFormModal } from "../../../../shared/components/OrderFormModal";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import { ConsignmentScanSalesPanel } from "./ConsignmentScanSalesPage";
import { buildConsignmentOrderPdfBlobUrl } from "../../../../shared/lib/pdfGenerator";
import {
  createConsignmentOrder,
  deleteConsignmentOrder,
  fetchBuyerLocations,
  fetchBuyers,
  fetchConsignmentGoods,
  fetchConsignmentOrders,
  fetchSuppliers,
  generateConsignmentGdn,
  revokeConsignmentGdn,
  sendConsignmentOrderToMf,
  updateConsignmentOrder,
  type ConsignmentOrderRecord,
} from "@/lib/api";

function formatOrderDateDdMmYyyy(raw: string | undefined, fallbackTs: number): string {
  if (raw && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    const [y, m, d] = raw.trim().split("-");
    return `${d}/${m}/${y}`;
  }
  const num = Number(raw);
  const dt = new Date(Number.isFinite(num) && num > 1000000000 ? num : fallbackTs);
  if (Number.isNaN(dt.getTime())) return "-";
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  return `${dd}/${mm}/${dt.getFullYear()}`;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read image file."));
    reader.readAsDataURL(file);
  });
}

interface DraftOrderItem {
  sku: string;
  barcode?: string;
  product_name: string;
  uom: string;
  qty: number;
  packing: number;
  remark: string;
  unit_price?: number;
}

const EMPTY_ORDER_ITEM = (): DraftOrderItem => ({
  sku: "",
  barcode: "",
  product_name: "",
  uom: "EA",
  qty: 1,
  packing: 1,
  remark: "",
  unit_price: 0,
});

export function ConsignmentOrdersPage() {
  const queryClient = useQueryClient();
  const [parentTab, setParentTab] = useState<"orders" | "scan-sales">("orders");
  const [statusTab, setStatusTab] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const [createType, setCreateType] = useState<"CO" | "COR" | null>(null);
  const [editingOrder, setEditingOrder] = useState<ConsignmentOrderRecord | null>(null);
  const [formSupplierId, setFormSupplierId] = useState<string>("HSG");
  const [formBuyerId, setFormBuyerId] = useState<string | null>(null);
  const [formOutletId, setFormOutletId] = useState<string | null>(null);
  const [formDate, setFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formRemark, setFormRemark] = useState("");
  const [formItems, setFormItems] = useState<DraftOrderItem[]>([EMPTY_ORDER_ITEM()]);

  const [logsTarget, setLogsTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [proofTarget, setProofTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [gdnTarget, setGdnTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [gdnProofImages, setGdnProofImages] = useState<string[]>([]);
  const [revokeTarget, setRevokeTarget] = useState<ConsignmentOrderRecord | null>(null);
  const [pdfModal, setPdfModal] = useState<{
    open: boolean;
    title: string;
    url: string | null;
    loading: boolean;
  }>({ open: false, title: "", url: null, loading: false });
  const [deleteTarget, setDeleteTarget] = useState<ConsignmentOrderRecord | null>(null);

  const ordersQuery = useQuery({
    queryKey: ["consignment-orders"],
    queryFn: () => fetchConsignmentOrders(),
  });

  // Lazy-load modal reference data only when Create Delivery/Return modal is open
  const goodsQuery = useQuery({
    queryKey: ["consignment-goods"],
    queryFn: () => fetchConsignmentGoods(),
    enabled: Boolean(createType),
    staleTime: 5 * 60_000,
  });
  const suppliersQuery = useQuery({
    queryKey: ["suppliers-all"],
    queryFn: fetchSuppliers,
    enabled: Boolean(createType),
    staleTime: 5 * 60_000,
  });
  const buyersQuery = useQuery({
    queryKey: ["buyers"],
    queryFn: fetchBuyers,
    enabled: Boolean(createType),
    staleTime: 5 * 60_000,
  });
  const buyerLocationsQuery = useQuery({
    queryKey: ["buyer-locations", formBuyerId],
    queryFn: () => fetchBuyerLocations(formBuyerId!),
    enabled: Boolean(createType && formBuyerId),
    staleTime: 5 * 60_000,
  });

  const supplierOptions = useMemo(
    () => [
      { value: "HSG", label: "HSG Global Pte Ltd" },
      ...(suppliersQuery.data?.suppliers || [])
        .filter((s) => s.on_consignment)
        .map((s) => ({ value: s.id, label: s.supplier_name })),
    ],
    [suppliersQuery.data]
  );

  const availableGoods = useMemo(
    () =>
      (goodsQuery.data?.goods || []).filter(
        (g) => g.supplier_id === formSupplierId && (!formBuyerId || g.buyer_id === formBuyerId)
      ),
    [goodsQuery.data, formSupplierId, formBuyerId]
  );

  const buyerOptions = useMemo(() => {
    const buyerIds = new Set(
      (goodsQuery.data?.goods || [])
        .filter((g) => g.supplier_id === formSupplierId)
        .map((g) => g.buyer_id)
    );
    const buyers = (buyersQuery.data?.buyers || []).filter((b) =>
      Boolean(b.vendor_code_consignment?.trim())
    );
    const matched = buyers.filter((b) => buyerIds.has(b.id));
    return (matched.length > 0 ? matched : buyers).map((b) => ({
      value: b.id,
      label: b.buyer_name,
    }));
  }, [goodsQuery.data, buyersQuery.data, formSupplierId]);

  const buyerAddresses = buyerLocationsQuery.data?.addresses || [];
  const outletOptions = useMemo(
    () =>
      buyerAddresses.map((a) => ({
        value: a.id,
        label: `${a.location_name}${a.postal_code ? ` (${a.postal_code})` : ""}`,
      })),
    [buyerAddresses]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (ordersQuery.data?.orders || []).filter((o) => {
      if (statusTab === "Pending" && o.status !== "Pending") return false;
      if (statusTab === "CO" && o.order_type !== "CO") return false;
      if (statusTab === "COR" && o.order_type !== "COR") return false;
      if (q) {
        const hay = `${o.doc_number} ${o.supplier_name || ""} ${o.buyer_name} ${o.outlet_name} ${o.status}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [ordersQuery.data, statusTab, search]);

  const paginated = useMemo(
    () => filtered.slice((page - 1) * pageSize, page * pageSize),
    [filtered, page, pageSize]
  );

  const openCreateModal = (type: "CO" | "COR") => {
    setEditingOrder(null);
    setCreateType(type);
    setFormSupplierId("HSG");
    setFormBuyerId(null);
    setFormOutletId(null);
    setFormDate(new Date().toISOString().slice(0, 10));
    setFormRemark("");
    setFormItems([EMPTY_ORDER_ITEM()]);
  };

  const openEditModal = (order: ConsignmentOrderRecord) => {
    setEditingOrder(order);
    setCreateType(order.order_type);
    setFormSupplierId(order.supplier_id || "HSG");
    setFormBuyerId(order.buyer_id);
    setFormOutletId(order.outlet_id || null);
    setFormDate(
      order.delivery_date && /^\d{4}-\d{2}-\d{2}$/.test(order.delivery_date)
        ? order.delivery_date
        : new Date().toISOString().slice(0, 10)
    );
    setFormRemark(order.remark || "");
    setFormItems(
      (order.items || []).length > 0
        ? order.items.map((it) => ({
            sku: it.sku,
            barcode: it.barcode || "",
            product_name: it.product_name,
            uom: it.uom || "EA",
            qty: Number(it.qty) || 1,
            packing: Number(it.packing) || 1,
            remark: it.remark || "",
            unit_price: Number(it.unit_price) || 0,
          }))
        : [EMPTY_ORDER_ITEM()]
    );
  };

  const openOrderPdf = async (order: ConsignmentOrderRecord) => {
    setPdfModal({
      open: true,
      title: `${order.order_type === "COR" ? "Consignment Return" : "Consignment DO"} — ${order.doc_number}`,
      url: null,
      loading: true,
    });
    try {
      const url = await buildConsignmentOrderPdfBlobUrl(order);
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

  const saveOrderMutation = useMutation({
    mutationFn: () => {
      if (!createType || !formBuyerId) throw new Error("Select Buyer.");
      const clean = formItems.filter((i) => i.sku.trim() && i.qty > 0);
      if (clean.length === 0) throw new Error("Add at least one item with qty > 0.");
      const outletObj = buyerAddresses.find((a) => a.id === formOutletId);
      if (editingOrder) {
        return updateConsignmentOrder(editingOrder.id, {
          buyer_id: formBuyerId,
          outlet_id: formOutletId,
          outlet_name: outletObj?.location_name || editingOrder.outlet_name || "",
          delivery_address: outletObj?.address || editingOrder.delivery_address || "",
          delivery_date: formDate,
          remark: formRemark,
          edit_source: "OP",
          items: clean,
        });
      }
      return createConsignmentOrder({
        order_type: createType,
        source: "OP",
        supplier_id: formSupplierId,
        buyer_id: formBuyerId,
        outlet_id: formOutletId,
        outlet_name: outletObj?.location_name || "",
        delivery_address: outletObj?.address || "",
        delivery_date: formDate,
        remark: formRemark,
        items: clean,
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      setCreateType(null);
      setEditingOrder(null);
      notifications.show({
        color: "green",
        title: editingOrder ? "Order Updated" : "Order Created",
        message: `${res.order.doc_number} (${res.order.status}) saved.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Failed", message: err.message });
    },
  });

  const sendToMfMutation = useMutation({
    mutationFn: (id: string) => sendConsignmentOrderToMf(id),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      notifications.show({
        color: "green",
        title: "Sent to Fulfillment",
        message: `${res.order.doc_number} sent to Manage Fulfillment (${String(res.order.ref_document?.do_number || "")}).`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Failed", message: err.message });
    },
  });

  const generateGdnMutation = useMutation({
    mutationFn: () => {
      if (!gdnTarget) throw new Error("No order selected.");
      if (gdnProofImages.length < 2 || gdnProofImages.length > 8) {
        throw new Error("Attach between 2 and 8 proof images.");
      }
      return generateConsignmentGdn(gdnTarget.id, {
        proof_images: gdnProofImages,
        source: "OP",
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-inventory"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-ledger"] });
      setGdnTarget(null);
      setGdnProofImages([]);
      notifications.show({
        color: "green",
        title: res.order.order_type === "COR" ? "GRTN Generated" : "GDN Generated",
        message: `${res.order.doc_number} marked as ${res.order.status} and outlet stock updated.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Failed", message: err.message });
    },
  });

  const revokeGdnMutation = useMutation({
    mutationFn: (id: string) => revokeConsignmentGdn(id),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-inventory"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-ledger"] });
      setRevokeTarget(null);
      notifications.show({
        color: "orange",
        title: "Revoked",
        message: `${res.order.doc_number} reverted to Pending and outlet stock reversed.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Revoke Failed", message: err.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteConsignmentOrder(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["consignment-orders"] });
      setDeleteTarget(null);
      notifications.show({ color: "green", title: "Deleted", message: "Pending order deleted." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  return (
    <PageContainer
      title="Consignment Orders"
      subtitle="Manage Consignment Delivery, Return, and Buyer Scan Sales."
      headerRight={
        <Tabs
          value={parentTab}
          onChange={(v) => setParentTab((v as "orders" | "scan-sales") || "orders")}
        >
          <Tabs.List>
            <Tabs.Tab value="orders">Orders</Tabs.Tab>
            <Tabs.Tab value="scan-sales">Scan Sales</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      }
    >
      {parentTab === "scan-sales" ? (
        <ConsignmentScanSalesPanel />
      ) : (
        <>
          <Group justify="space-between" align="center" mb="sm">
            <Tabs
              value={statusTab}
              onChange={(v) => {
                setStatusTab(v || "ALL");
                setPage(1);
              }}
            >
              <Tabs.List>
                <Tabs.Tab value="ALL">All</Tabs.Tab>
                <Tabs.Tab value="Pending">Pending</Tabs.Tab>
                <Tabs.Tab value="CO">Delivery</Tabs.Tab>
                <Tabs.Tab value="COR">Return</Tabs.Tab>
              </Tabs.List>
            </Tabs>

            <Group gap="xs">
              <TextInput
                w={260}
                placeholder="Search doc number, supplier, buyer, outlet..."
                leftSection={<IconSearch size={15} />}
                value={search}
                onChange={(e) => {
                  setSearch(e.currentTarget.value);
                  setPage(1);
                }}
              />
              <SplitActionButton
                size="sm"
                label="Create Delivery"
                onClick={() => openCreateModal("CO")}
              >
                <Menu.Item onClick={() => openCreateModal("COR")}>
                  Create Return
                </Menu.Item>
              </SplitActionButton>
            </Group>
          </Group>

          <DataTable
            loading={ordersQuery.isLoading}
            empty={paginated.length === 0}
            emptyText="No consignment orders found."
            pagination={{
              page,
              totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)),
              pageSize: String(pageSize),
              onPageChange: setPage,
              onPageSizeChange: (v) => {
                setPageSize(Number(v) || 15);
                setPage(1);
              },
              totalCount: filtered.length,
              countLabel: "orders",
            }}
            header={
              <Table.Tr>
                <Table.Th w={145}>Doc Number</Table.Th>
                <Table.Th w={105}>Date</Table.Th>
                <Table.Th w={175}>Supplier</Table.Th>
                <Table.Th>Location Store</Table.Th>
                <Table.Th w={170}>Ref Document</Table.Th>
                <Table.Th w={175}>Action</Table.Th>
              </Table.Tr>
            }
          >
            {paginated.map((o) => {
              const isHsg = (o.supplier_id || "HSG") === "HSG";
              const isReturn = o.order_type === "COR";
              const refDo = String(o.ref_document?.do_number || "");
              const refGdn = String(o.ref_document?.gdn_number || o.gdn_number || "");
              const refGrtn = String(o.ref_document?.grtn_number || o.grtn_number || "");
              const refProofs = Array.isArray(o.ref_document?.proof_images)
                ? (o.ref_document?.proof_images as string[])
                : [];
              const refDocs = [refDo, refGdn, refGrtn].filter(Boolean);
              const locationStore = `${o.chain_name || o.buyer_name}${o.outlet_name ? ` - ${o.outlet_name}` : ""}`;

              return (
                <Table.Tr key={o.id}>
                  <Table.Td>
                    <Stack gap={0}>
                      <Anchor
                        component="button"
                        type="button"
                        underline="never"
                        size="xs"
                        ff="monospace"
                        fw={700}
                        ta="left"
                        onClick={() => void openOrderPdf(o)}
                      >
                        {o.doc_number}
                      </Anchor>
                      <Text size="10px" c="dimmed" lh={1.1}>
                        {isReturn ? "Return" : "Delivery"}
                      </Text>
                    </Stack>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs">
                      {formatOrderDateDdMmYyyy(o.delivery_date, o.created_at)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" truncate>
                      {o.supplier_name || "HSG Global Pte Ltd"}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" truncate>
                      {locationStore || "-"}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" ff="monospace" c={refDocs.length > 0 ? undefined : "dimmed"}>
                      {refDocs.length > 0 ? refDocs.join(" / ") : "-"}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {o.status === "Pending" && isHsg ? (
                      <TableSplitButton
                        label="Send to Fulfillment"
                        onClick={() => sendToMfMutation.mutate(o.id)}
                      >
                        <Menu.Item onClick={() => setLogsTarget(o)}>Logs</Menu.Item>
                        <Menu.Item onClick={() => void openOrderPdf(o)}>Print PDF</Menu.Item>
                        <Menu.Item onClick={() => openEditModal(o)}>Edit</Menu.Item>
                        <Menu.Item
                          color="red"
                          leftSection={<IconTrash size={14} />}
                          onClick={() => setDeleteTarget(o)}
                        >
                          Delete
                        </Menu.Item>
                      </TableSplitButton>
                    ) : o.status === "Pending" && !isHsg ? (
                      <TableSplitButton
                        label={isReturn ? "Generate GRTN" : "Generate GDN"}
                        onClick={() => {
                          setGdnTarget(o);
                          setGdnProofImages([]);
                        }}
                      >
                        <Menu.Item onClick={() => setLogsTarget(o)}>Logs</Menu.Item>
                        <Menu.Item onClick={() => void openOrderPdf(o)}>Print PDF</Menu.Item>
                        <Menu.Item onClick={() => openEditModal(o)}>Edit</Menu.Item>
                        <Menu.Item
                          color="red"
                          leftSection={<IconTrash size={14} />}
                          onClick={() => setDeleteTarget(o)}
                        >
                          Delete
                        </Menu.Item>
                      </TableSplitButton>
                    ) : !isHsg && (o.status === "Delivered" || o.status === "Collected") ? (
                      <TableSplitButton
                        label={refProofs.length > 0 ? "View Proof" : "Print PDF"}
                        onClick={() =>
                          refProofs.length > 0
                            ? setProofTarget(o)
                            : void openOrderPdf(o)
                        }
                      >
                        <Menu.Item onClick={() => setLogsTarget(o)}>Logs</Menu.Item>
                        <Menu.Item onClick={() => void openOrderPdf(o)}>Print PDF</Menu.Item>
                        <Menu.Item
                          color="orange"
                          onClick={() => setRevokeTarget(o)}
                        >
                          {isReturn ? "Revoke GRTN" : "Revoke GDN"}
                        </Menu.Item>
                      </TableSplitButton>
                    ) : (
                      <TableSplitButton
                        label="Print PDF"
                        onClick={() => void openOrderPdf(o)}
                      >
                        <Menu.Item onClick={() => setLogsTarget(o)}>Logs</Menu.Item>
                        {refProofs.length > 0 && (
                          <Menu.Item onClick={() => setProofTarget(o)}>
                            View Proof
                          </Menu.Item>
                        )}
                      </TableSplitButton>
                    )}
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </DataTable>

          {/* Create / Edit Consignment Delivery / Return Modal (Shared 2-Column OrderFormModal) */}
          <OrderFormModal
            opened={Boolean(createType)}
            onClose={() => {
              setCreateType(null);
              setEditingOrder(null);
            }}
            title={
              editingOrder
                ? `Edit ${editingOrder.doc_number}`
                : createType === "COR"
                  ? "Create Return"
                  : "Create Consignment"
            }
            leftTitle="Order Details"
            rightTitle={`Order Items (${formItems.length})`}
            submitLabel={
              editingOrder
                ? "Save Changes"
                : createType === "COR"
                  ? "Create Return"
                  : "Create Consignment"
            }
            submitLoading={saveOrderMutation.isPending}
            submitDisabled={
              !formBuyerId || formItems.every((i) => !i.sku.trim() || i.qty <= 0)
            }
            onSubmit={() => saveOrderMutation.mutate()}
            leftContent={
              <Stack gap="sm">
                <Select
                  label="Supplier"
                  required
                  searchable
                  disabled={Boolean(editingOrder)}
                  data={supplierOptions}
                  value={formSupplierId}
                  onChange={(v) => {
                    setFormSupplierId(v || "HSG");
                    setFormBuyerId(null);
                    setFormOutletId(null);
                    setFormItems([EMPTY_ORDER_ITEM()]);
                  }}
                />
                <Select
                  label="Buyer"
                  required
                  searchable
                  placeholder="Select Buyer"
                  data={buyerOptions}
                  value={formBuyerId}
                  onChange={(v) => {
                    setFormBuyerId(v);
                    setFormOutletId(null);
                  }}
                />
                <Select
                  label="Outlet / Store"
                  searchable
                  clearable
                  disabled={!formBuyerId}
                  placeholder="Select Store / Outlet"
                  data={outletOptions}
                  value={formOutletId}
                  onChange={setFormOutletId}
                />
                <TextInput
                  label="Date"
                  type="date"
                  value={formDate}
                  onChange={(e) => setFormDate(e.currentTarget.value)}
                />
                <Textarea
                  label="Remark"
                  rows={2}
                  value={formRemark}
                  onChange={(e) => setFormRemark(e.currentTarget.value)}
                />
              </Stack>
            }
            rightContent={
              <Stack flex={1} mih={0} gap="xs" style={{ overflow: "hidden" }}>
                <Group justify="flex-end">
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconPlus size={14} />}
                    onClick={() => setFormItems((p) => [...p, EMPTY_ORDER_ITEM()])}
                  >
                    Add Item
                  </Button>
                </Group>
                <ScrollArea
                  flex={1}
                  mih={0}
                  style={{
                    border: "1px solid var(--mantine-color-default-border)",
                    borderRadius: "var(--mantine-radius-default)",
                  }}
                >
                  <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
                    <Table.Thead bg="var(--mantine-color-body)">
                      <Table.Tr>
                        <Table.Th w={125}>SKU</Table.Th>
                        <Table.Th>Product Name</Table.Th>
                        <Table.Th w={95}>Qty</Table.Th>
                        <Table.Th w={75}>Packing</Table.Th>
                        <Table.Th w={155}>Remark</Table.Th>
                        <Table.Th w={40} />
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {formItems.map((it, idx) => (
                        <Table.Tr key={idx}>
                          <Table.Td>
                            <Select
                              size="xs"
                              searchable
                              placeholder="Select SKU"
                              data={availableGoods.map((g) => ({
                                value: g.sku,
                                label: g.sku,
                              }))}
                              value={it.sku || null}
                              onChange={(sku) => {
                                const g = availableGoods.find((x) => x.sku === sku);
                                setFormItems((p) =>
                                  p.map((r, i) =>
                                    i === idx
                                      ? {
                                          ...r,
                                          sku: sku || "",
                                          product_name: g?.product_name || r.product_name,
                                          barcode: g?.barcode || r.barcode,
                                          packing: g?.packing || r.packing || 1,
                                          unit_price: g?.unit_price ?? r.unit_price,
                                        }
                                      : r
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
                                const val = e.currentTarget.value.toUpperCase();
                                setFormItems((p) =>
                                  p.map((r, i) =>
                                    i === idx ? { ...r, product_name: val } : r
                                  )
                                );
                              }}
                            />
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={0}
                              hideControls
                              rightSection={
                                <Text size="xs" c="dimmed">
                                  EA
                                </Text>
                              }
                              rightSectionWidth={26}
                              rightSectionPointerEvents="none"
                              value={it.qty}
                              onChange={(v) =>
                                setFormItems((p) =>
                                  p.map((r, i) =>
                                    i === idx ? { ...r, qty: Number(v) || 0 } : r
                                  )
                                )
                              }
                            />
                          </Table.Td>
                          <Table.Td>
                            <NumberInput
                              size="xs"
                              min={1}
                              hideControls
                              value={it.packing}
                              onChange={(v) =>
                                setFormItems((p) =>
                                  p.map((r, i) =>
                                    i === idx
                                      ? { ...r, packing: Math.max(1, Number(v) || 1) }
                                      : r
                                  )
                                )
                              }
                            />
                          </Table.Td>
                          <Table.Td>
                            <TextInput
                              size="xs"
                              placeholder="Line remark"
                              value={it.remark}
                              onChange={(e) => {
                                const val = e.currentTarget.value;
                                setFormItems((p) =>
                                  p.map((r, i) =>
                                    i === idx ? { ...r, remark: val } : r
                                  )
                                );
                              }}
                            />
                          </Table.Td>
                          <Table.Td>
                            <ActionIcon
                              size="sm"
                              variant="subtle"
                              color="gray"
                              aria-label="Delete line"
                              disabled={formItems.length <= 1}
                              onClick={() =>
                                setFormItems((p) => p.filter((_, i) => i !== idx))
                              }
                            >
                              <IconTrash size={15} stroke={1.6} />
                            </ActionIcon>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              </Stack>
            }
          />

          {/* Logs Modal */}
          <Modal
            opened={Boolean(logsTarget)}
            onClose={() => setLogsTarget(null)}
            title={`Order Logs — ${logsTarget?.doc_number || ""}`}
            size="md"
            centered
          >
            {logsTarget && (
              <Stack gap="xs">
                {(logsTarget.logs || []).length === 0 ? (
                  <Text size="xs" c="dimmed">
                    No activity logs recorded yet.
                  </Text>
                ) : (
                  (logsTarget.logs || []).map((log, i) => (
                    <Stack key={i} gap={2} pb="xs" style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}>
                      <Group justify="space-between">
                        <Text size="xs" fw={600}>
                          {log.action}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {new Date(log.timestamp).toLocaleString()}
                        </Text>
                      </Group>
                      <Text size="xs" c="dimmed">
                        By: {log.actionBy}
                        {log.remark ? ` — ${log.remark}` : ""}
                      </Text>
                    </Stack>
                  ))
                )}
              </Stack>
            )}
          </Modal>

          {/* Generate GDN / GRTN Proof Upload Modal (Min 2, Max 8 Images) */}
          <Modal
            opened={Boolean(gdnTarget)}
            onClose={() => {
              setGdnTarget(null);
              setGdnProofImages([]);
            }}
            title={`${gdnTarget?.order_type === "COR" ? "Generate GRTN" : "Generate GDN"} — ${gdnTarget?.doc_number || ""}`}
            size="lg"
            centered
          >
            <Stack gap="sm">
              <Text size="xs" c="dimmed">
                Upload minimum 2 and maximum 8 proof photos to complete this consignment{" "}
                {gdnTarget?.order_type === "COR" ? "return" : "delivery"} and update Outlet Buyer Stock.
              </Text>
              <Group>
                <Button
                  component="label"
                  size="xs"
                  variant="default"
                  leftSection={<IconUpload size={14} />}
                  disabled={gdnProofImages.length >= 8}
                >
                  Select Proof Photos ({gdnProofImages.length}/8)
                  <input
                    type="file"
                    accept="image/*"
                    multiple
                    hidden
                    onChange={async (e) => {
                      const files = Array.from(e.currentTarget.files || []);
                      e.currentTarget.value = "";
                      if (files.length === 0) return;
                      const remaining = 8 - gdnProofImages.length;
                      const picked = files.slice(0, remaining);
                      const urls = await Promise.all(picked.map(fileToDataUrl));
                      setGdnProofImages((prev) => [...prev, ...urls].slice(0, 8));
                    }}
                  />
                </Button>
              </Group>

              {gdnProofImages.length > 0 && (
                <SimpleGrid cols={4} spacing="xs">
                  {gdnProofImages.map((src, idx) => (
                    <Stack key={idx} gap={4}>
                      <Image src={src} h={90} radius="sm" fit="cover" />
                      <Button
                        size="compact-xs"
                        variant="default"
                        color="red"
                        onClick={() =>
                          setGdnProofImages((p) => p.filter((_, i) => i !== idx))
                        }
                      >
                        Remove
                      </Button>
                    </Stack>
                  ))}
                </SimpleGrid>
              )}

              <Group justify="flex-end" mt="xs">
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => {
                    setGdnTarget(null);
                    setGdnProofImages([]);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  size="xs"
                  loading={generateGdnMutation.isPending}
                  disabled={gdnProofImages.length < 2 || gdnProofImages.length > 8}
                  onClick={() => generateGdnMutation.mutate()}
                >
                  {gdnTarget?.order_type === "COR" ? "Submit GRTN" : "Submit GDN"}
                </Button>
              </Group>
            </Stack>
          </Modal>

          {/* View Proof Images Modal */}
          <Modal
            opened={Boolean(proofTarget)}
            onClose={() => setProofTarget(null)}
            title={`Proof Images — ${proofTarget?.doc_number || ""}`}
            size="lg"
            centered
          >
            <SimpleGrid cols={3} spacing="sm">
              {((proofTarget?.ref_document?.proof_images as string[]) || []).map((src, idx) => (
                <Anchor key={idx} href={src} target="_blank" rel="noreferrer">
                  <Image src={src} h={140} radius="sm" fit="cover" />
                </Anchor>
              ))}
            </SimpleGrid>
          </Modal>

          <ConfirmModal
            opened={Boolean(revokeTarget)}
            onClose={() => setRevokeTarget(null)}
            title={revokeTarget?.order_type === "COR" ? "Revoke GRTN" : "Revoke GDN"}
            message={`Revoke ${revokeTarget?.order_type === "COR" ? "GRTN" : "GDN"} for ${revokeTarget?.doc_number || ""}? Status will revert to Pending and Outlet Buyer Stock will be reversed.`}
            confirmLabel="Revoke"
            confirmColor="orange"
            loading={revokeGdnMutation.isPending}
            onConfirm={() => revokeTarget && revokeGdnMutation.mutate(revokeTarget.id)}
          />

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

          <ConfirmModal
            opened={Boolean(deleteTarget)}
            onClose={() => setDeleteTarget(null)}
            title="Delete Pending Order"
            message={`Delete pending order ${deleteTarget?.doc_number || ""}?`}
            confirmLabel="Delete"
            confirmColor="red"
            loading={deleteMutation.isPending}
            onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
          />
        </>
      )}
    </PageContainer>
  );
}

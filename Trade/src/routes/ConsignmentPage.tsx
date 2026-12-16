import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconEdit,
  IconHistory,
  IconPlus,
  IconSearch,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import {
  Anchor,
  Box,
  Button,
  Flex,
  Group,
  Image,
  Menu,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { PageContainer } from "../../../shared/components/PageContainer";
import { DataTable } from "../../../shared/components/DataTable";
import { ConfirmModal } from "../../../shared/components/ConfirmModal";
import { PdfModule } from "../../../shared/components/PdfModule";
import { SplitActionButton } from "../../../shared/components/SplitActionButton";
import { TableSplitButton } from "../../../shared/components/TableSplitButton";
import { buildConsignmentOrderPdfBlobUrl } from "../../../shared/lib/pdfGenerator";
import {
  deleteSupplierConsignmentOrder,
  fetchSupplierConsignmentContext,
  generateSupplierConsignmentGdn,
  submitSupplierConsignmentOrder,
  updateSupplierConsignmentGood,
  updateSupplierConsignmentOrder,
  type SupplierConsignmentGood,
  type SupplierConsignmentOrder,
  type SupplierConsignmentScanSale,
  type VerifiedSupplierSession,
} from "../api";

export type OtConsignmentTab = "goods" | "orders" | "stock" | "scan-sales";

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

export function ConsignmentPage({
  supplier,
  tab,
}: {
  supplier: VerifiedSupplierSession["supplier"];
  tab: OtConsignmentTab;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const [selectedSheetId, setSelectedSheetId] = useState<string | null>(null);
  const [editGood, setEditGood] = useState<SupplierConsignmentGood | null>(null);
  const [editName, setEditName] = useState("");
  const [editPrice, setEditPrice] = useState<number>(0);
  const [editBarcode, setEditBarcode] = useState("");
  const [editImageUrl, setEditImageUrl] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [logsGood, setLogsGood] = useState<SupplierConsignmentGood | null>(null);

  const [orderStatusTab, setOrderStatusTab] = useState<string>("ALL");
  const [orderModalType, setOrderModalType] = useState<"CO" | "COR" | null>(null);
  const [editingOrder, setEditingOrder] = useState<SupplierConsignmentOrder | null>(null);
  const [logsOrder, setLogsOrder] = useState<SupplierConsignmentOrder | null>(null);
  const [gdnOrder, setGdnOrder] = useState<SupplierConsignmentOrder | null>(null);
  const [gdnProofImages, setGdnProofImages] = useState<string[]>([]);
  const [proofOrder, setProofOrder] = useState<SupplierConsignmentOrder | null>(null);
  const [deleteOrderTarget, setDeleteOrderTarget] = useState<SupplierConsignmentOrder | null>(null);
  const [pdfModal, setPdfModal] = useState<{
    open: boolean;
    title: string;
    url: string | null;
    loading: boolean;
  }>({ open: false, title: "", url: null, loading: false });
  const [formBuyerId, setFormBuyerId] = useState<string | null>(null);
  const [formOutletId, setFormOutletId] = useState<string | null>(null);
  const [formDate, setFormDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [formRemark, setFormRemark] = useState("");
  const [formItems, setFormItems] = useState<
    Array<{ sku: string; barcode?: string; product_name: string; uom: string; qty: number }>
  >([]);

  const [viewSs, setViewSs] = useState<SupplierConsignmentScanSale | null>(null);

  const ctxQuery = useQuery({
    queryKey: ["supplier-consignment-context", supplier.id],
    queryFn: () => fetchSupplierConsignmentContext(supplier.id),
  });

  const ctx = ctxQuery.data;
  const assignedBuyers = ctx?.assigned_buyers || [];

  const outletOptions = useMemo(() => {
    const b = assignedBuyers.find((x) => x.id === formBuyerId);
    if (!b) return [];
    return b.outlets.map((o) => ({
      value: o.id,
      label: `${o.location_name}${o.postal_code ? ` (${o.postal_code})` : ""}`,
    }));
  }, [assignedBuyers, formBuyerId]);

  const updateGoodMutation = useMutation({
    mutationFn: () => {
      if (!editGood) throw new Error("No product selected.");
      if (!editName.trim()) throw new Error("Product Description is required.");
      return updateSupplierConsignmentGood(editGood.id, {
        product_name: editName.trim().toUpperCase(),
        description: editDesc.trim(),
        unit_price: editPrice,
        barcode: editBarcode.trim(),
        image_url: editImageUrl.trim(),
        updated_by: supplier.supplier_name || "Supplier",
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["supplier-consignment-context", supplier.id] });
      setEditGood(null);
      notifications.show({
        color: "green",
        title: "Product Updated",
        message: "Consignment product details updated.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Update Failed", message: err.message });
    },
  });

  const submitOrderMutation = useMutation({
    mutationFn: () => {
      if (!orderModalType || !formBuyerId) throw new Error("Select Buyer.");
      const valid = formItems.filter((i) => i.sku.trim() && i.qty > 0);
      if (valid.length === 0) throw new Error("Enter qty > 0 for at least one item.");
      const buyer = assignedBuyers.find((b) => b.id === formBuyerId);
      const outlet = buyer?.outlets.find((o) => o.id === formOutletId);
      const actor = supplier.contact_person || supplier.supplier_name;
      if (editingOrder) {
        return updateSupplierConsignmentOrder(editingOrder.id, {
          buyer_id: formBuyerId,
          outlet_id: formOutletId,
          outlet_name: outlet?.location_name || editingOrder.outlet_name || "",
          delivery_address: outlet?.address || editingOrder.delivery_address || "",
          delivery_date: formDate,
          remark: formRemark,
          updated_by: actor,
          items: valid,
        });
      }
      return submitSupplierConsignmentOrder({
        order_type: orderModalType,
        supplier_id: supplier.id,
        supplier_name: supplier.supplier_name,
        buyer_id: formBuyerId,
        outlet_id: formOutletId,
        outlet_name: outlet?.location_name || "",
        delivery_address: outlet?.address || "",
        delivery_date: formDate,
        remark: formRemark,
        created_by: actor,
        items: valid,
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["supplier-consignment-context", supplier.id] });
      setOrderModalType(null);
      setEditingOrder(null);
      notifications.show({
        color: "green",
        title: editingOrder ? "Order Updated" : "Submitted (Pending)",
        message: `${res.order.doc_number} saved (${res.order.status}).`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Submit Failed", message: err.message });
    },
  });

  const generateGdnMutation = useMutation({
    mutationFn: () => {
      if (!gdnOrder) throw new Error("No order selected.");
      if (gdnProofImages.length < 2 || gdnProofImages.length > 8) {
        throw new Error("Attach between 2 and 8 proof images.");
      }
      return generateSupplierConsignmentGdn(gdnOrder.id, {
        proof_images: gdnProofImages,
        actor_name: supplier.contact_person || supplier.supplier_name,
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["supplier-consignment-context", supplier.id] });
      setGdnOrder(null);
      setGdnProofImages([]);
      notifications.show({
        color: "green",
        title: res.order.order_type === "COR" ? "GRTN Generated" : "GDN Generated",
        message: `${res.order.doc_number} marked as ${res.order.status}.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Failed", message: err.message });
    },
  });

  const deleteOrderMutation = useMutation({
    mutationFn: (id: string) => deleteSupplierConsignmentOrder(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["supplier-consignment-context", supplier.id] });
      setDeleteOrderTarget(null);
      notifications.show({ color: "green", title: "Deleted", message: "Pending order deleted." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const openOrderModal = (type: "CO" | "COR") => {
    setEditingOrder(null);
    setOrderModalType(type);
    setFormBuyerId(null);
    setFormOutletId(null);
    setFormRemark("");
    setFormItems([]);
  };

  const openEditOrderModal = (order: SupplierConsignmentOrder) => {
    setEditingOrder(order);
    setOrderModalType(order.order_type);
    setFormBuyerId(order.buyer_id);
    setFormOutletId(order.outlet_id || null);
    setFormRemark(order.remark || "");
    setFormItems(
      (order.items || []).map((it) => ({
        sku: it.sku,
        barcode: it.barcode || "",
        product_name: it.product_name,
        uom: it.uom || "EA",
        qty: Number(it.qty) || 0,
      }))
    );
  };

  const openOrderPdf = async (order: SupplierConsignmentOrder) => {
    setPdfModal({
      open: true,
      title: `${order.order_type === "COR" ? "Consignment Return" : "Consignment DO"} — ${order.doc_number}`,
      url: null,
      loading: true,
    });
    try {
      const url = await buildConsignmentOrderPdfBlobUrl({
        ...order,
        supplier_name: order.supplier_name || supplier.supplier_name,
        created_by: order.created_by || supplier.supplier_name,
        updated_at: order.created_at,
      });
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

  const q = search.trim().toLowerCase();

  const sheetsList = ctx?.sheets || [];
  const activeSheet =
    sheetsList.find((s) => s.id === selectedSheetId) || sheetsList[0] || null;

  const goodsRows = useMemo(
    () =>
      (ctx?.goods || [])
        .filter((g) => (activeSheet ? !g.sheet_id || g.sheet_id === activeSheet.id : true))
        .filter((g) =>
          !q
            ? true
            : `${g.sku} ${g.barcode} ${g.product_name} ${g.buyer_name} ${g.assigned_sku || ""}`
                .toLowerCase()
                .includes(q)
        ),
    [ctx?.goods, activeSheet, q]
  );

  const orderRows = useMemo(
    () =>
      (ctx?.orders || [])
        .filter((o) => {
          if (orderStatusTab === "Pending" && o.status !== "Pending") return false;
          if (orderStatusTab === "CO" && o.order_type !== "CO") return false;
          if (orderStatusTab === "COR" && o.order_type !== "COR") return false;
          return true;
        })
        .filter((o) =>
          !q
            ? true
            : `${o.doc_number} ${o.supplier_name || ""} ${o.buyer_name} ${o.outlet_name} ${o.status}`
                .toLowerCase()
                .includes(q)
        ),
    [ctx?.orders, orderStatusTab, q]
  );

  const stockRows = useMemo(
    () =>
      (ctx?.inventory || []).filter((r) =>
        !q
          ? true
          : `${r.outlet_name} ${r.buyer_name} ${r.sku} ${r.product_name}`.toLowerCase().includes(q)
      ),
    [ctx?.inventory, q]
  );

  const scanSalesRows = useMemo(
    () =>
      (ctx?.scan_sales || []).filter((s) =>
        !q
          ? true
          : `${s.ss_number} ${s.buyer_name} ${s.outlet_name} ${s.inv_number}`.toLowerCase().includes(q)
      ),
    [ctx?.scan_sales, q]
  );

  const titles: Record<OtConsignmentTab, { title: string; desc: string }> = {
    goods: {
      title: "Consignment Goods",
      desc: "View your own consignment goods across assigned Buyer Listings. Update product description, RSP, barcode, and notes.",
    },
    orders: {
      title: "Orders Registry",
      desc: "Manage consignment deliveries and returns, generate GDN / GRTN with proof photos, and track status.",
    },
    stock: {
      title: "Stock Inventory",
      desc: "Live consignment stock balance by Buyer and Store / Outlet.",
    },
    "scan-sales": {
      title: "Consignment Scan Sales",
      desc: "Scan sales reports & deductions recorded by HSG.",
    },
  };

  const activeRowsCount =
    tab === "goods"
      ? goodsRows.length
      : tab === "orders"
        ? orderRows.length
        : tab === "stock"
          ? stockRows.length
          : scanSalesRows.length;

  return (
    <PageContainer
      title={titles[tab].title}
      subtitle={titles[tab].desc}
      headerRight={
        tab === "orders" ? (
          <SplitActionButton
            size="sm"
            label="Create Delivery"
            onClick={() => openOrderModal("CO")}
          >
            <Menu.Item onClick={() => openOrderModal("COR")}>
              Create Return
            </Menu.Item>
          </SplitActionButton>
        ) : undefined
      }
    >
      {tab === "orders" ? (
        <Group justify="space-between" align="center" mb="sm">
          <Tabs
            value={orderStatusTab}
            onChange={(v) => {
              setOrderStatusTab(v || "ALL");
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
          <TextInput
            w={260}
            placeholder="Search doc number, buyer, outlet..."
            leftSection={<IconSearch size={15} />}
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setPage(1);
            }}
          />
        </Group>
      ) : (
        tab !== "goods" && (
          <Group mb="sm">
            <TextInput
              w={320}
              placeholder="Search..."
              leftSection={<IconSearch size={15} />}
              value={search}
              onChange={(e) => {
                setSearch(e.currentTarget.value);
                setPage(1);
              }}
            />
          </Group>
        )
      )}

      {tab === "goods" && (
        <Flex
          flex={1}
          mih={0}
          gap={0}
          style={{
            border: "1px solid var(--mantine-color-default-border)",
            borderRadius: "var(--mantine-radius-default)",
            overflow: "hidden",
          }}
        >
          {/* LEFT PANEL: BUYER CONSIGNMENT LISTINGS (OWN GOODS ONLY) */}
          <Stack
            w={260}
            mih={0}
            gap={0}
            style={{
              flexShrink: 0,
              borderRight: "1px solid var(--mantine-color-default-border)",
            }}
          >
            <Group
              px="sm"
              py="xs"
              justify="space-between"
              style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
            >
              <Text size="xs" fw={700}>
                Buyer Listings
              </Text>
            </Group>
            <ScrollArea flex={1} p="xs">
              {ctxQuery.isLoading ? (
                <Text size="xs" c="dimmed" ta="center" py="md">
                  Loading...
                </Text>
              ) : sheetsList.length === 0 ? (
                <Text size="xs" c="dimmed" ta="center" py="md">
                  No consignment listings assigned yet.
                </Text>
              ) : (
                <Stack gap={4}>
                  {sheetsList.map((sh) => {
                    const isSelected = activeSheet?.id === sh.id;
                    return (
                      <Box
                        key={sh.id}
                        p="xs"
                        style={{
                          cursor: "pointer",
                          borderRadius: "var(--mantine-radius-sm)",
                          border: isSelected
                            ? "1px solid var(--mantine-primary-color-filled)"
                            : "1px solid var(--mantine-color-default-border)",
                          backgroundColor: isSelected
                            ? "var(--mantine-primary-color-light)"
                            : undefined,
                        }}
                        onClick={() => {
                          setSelectedSheetId(sh.id);
                          setPage(1);
                        }}
                      >
                        <Text size="xs" fw={600} truncate>
                          {sh.name}
                        </Text>
                        <Text size="11px" c="dimmed" truncate>
                          {sh.buyer_name}
                        </Text>
                      </Box>
                    );
                  })}
                </Stack>
              )}
            </ScrollArea>
          </Stack>

          {/* RIGHT PANEL: OWN GOODS TABLE (100% SAME AS OP) */}
          <Stack flex={1} mih={0} p="sm" gap="sm">
            <Group justify="space-between" wrap="nowrap">
              <TextInput
                w={300}
                size="xs"
                placeholder="Search stock no., description..."
                leftSection={<IconSearch size={14} />}
                value={search}
                onChange={(e) => {
                  setSearch(e.currentTarget.value);
                  setPage(1);
                }}
              />
            </Group>

            <Box flex={1} mih={0} style={{ display: "flex", flexDirection: "column" }}>
              <DataTable
                loading={ctxQuery.isLoading}
                empty={goodsRows.length === 0}
                emptyText="No consignment goods found."
                pagination={{
                  page,
                  totalPages: Math.max(1, Math.ceil(activeRowsCount / pageSize)),
                  pageSize: String(pageSize),
                  onPageChange: setPage,
                  onPageSizeChange: (v) => {
                    setPageSize(Number(v) || 15);
                    setPage(1);
                  },
                  totalCount: activeRowsCount,
                  countLabel: "goods",
                }}
                header={
                  <Table.Tr>
                    <Table.Th w={120}>Stock Number</Table.Th>
                    <Table.Th>Product Description</Table.Th>
                    <Table.Th w={175}>Product Own By</Table.Th>
                    <Table.Th w={155}>Product Assign</Table.Th>
                    <Table.Th w={95} ta="right">
                      RSP
                    </Table.Th>
                    <Table.Th w={120}>Action</Table.Th>
                  </Table.Tr>
                }
              >
                {goodsRows.slice((page - 1) * pageSize, page * pageSize).map((g) => (
                  <Table.Tr key={g.id}>
                    <Table.Td>
                      <Text size="xs" ff="monospace" fw={700}>
                        {g.sku}
                      </Text>
                      {g.barcode && (
                        <Text size="11px" ff="monospace" c="dimmed">
                          {g.barcode}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Group gap="xs" wrap="nowrap">
                        {g.image_url && (
                          <Image
                            src={g.image_url}
                            w={32}
                            h={32}
                            radius="sm"
                            fit="contain"
                            alt={g.product_name}
                          />
                        )}
                        <Stack gap={0} miw={0}>
                          <Text size="xs" fw={500} truncate>
                            {g.product_name}
                          </Text>
                          {g.description && (
                            <Text size="11px" c="dimmed" truncate>
                              {g.description}
                            </Text>
                          )}
                        </Stack>
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" truncate>
                        {g.supplier_name || supplier.supplier_name}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" ff="monospace" c="dimmed">
                        {g.assigned_sku || "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                        ${Number(g.unit_price || 0).toFixed(2)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <TableSplitButton
                        label="Edit"
                        onClick={() => {
                          setEditGood(g);
                          setEditName(g.product_name);
                          setEditPrice(Number(g.unit_price) || 0);
                          setEditBarcode(g.barcode || "");
                          setEditImageUrl(g.image_url || "");
                          setEditDesc(g.description || "");
                        }}
                      >
                        <Menu.Item
                          leftSection={<IconHistory size={14} />}
                          onClick={() => setLogsGood(g)}
                        >
                          Logs
                        </Menu.Item>
                      </TableSplitButton>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </DataTable>
            </Box>
          </Stack>
        </Flex>
      )}

      {tab === "orders" && (
        <DataTable
          loading={ctxQuery.isLoading}
          empty={orderRows.length === 0}
          emptyText="No consignment orders found."
          pagination={{
            page,
            totalPages: Math.max(1, Math.ceil(activeRowsCount / pageSize)),
            pageSize: String(pageSize),
            onPageChange: setPage,
            onPageSizeChange: (v) => {
              setPageSize(Number(v) || 15);
              setPage(1);
            },
            totalCount: activeRowsCount,
            countLabel: "orders",
          }}
          header={
            <Table.Tr>
              <Table.Th w={145}>Doc Number</Table.Th>
              <Table.Th w={105}>Date</Table.Th>
              <Table.Th w={175}>Supplier</Table.Th>
              <Table.Th>Location Store</Table.Th>
              <Table.Th w={165}>Ref Document</Table.Th>
              <Table.Th w={175}>Action</Table.Th>
            </Table.Tr>
          }
        >
          {orderRows
            .slice((page - 1) * pageSize, page * pageSize)
            .map((o) => {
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
                      {o.supplier_name || supplier.supplier_name}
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
                    {o.status === "Pending" ? (
                      <TableSplitButton
                        label={isReturn ? "Generate GRTN" : "Generate GDN"}
                        onClick={() => {
                          setGdnOrder(o);
                          setGdnProofImages([]);
                        }}
                      >
                        <Menu.Item onClick={() => setLogsOrder(o)}>Logs</Menu.Item>
                        <Menu.Item onClick={() => void openOrderPdf(o)}>Print PDF</Menu.Item>
                        <Menu.Item onClick={() => openEditOrderModal(o)}>Edit</Menu.Item>
                        <Menu.Item
                          color="red"
                          leftSection={<IconTrash size={14} />}
                          onClick={() => setDeleteOrderTarget(o)}
                        >
                          Delete
                        </Menu.Item>
                      </TableSplitButton>
                    ) : (
                      <TableSplitButton
                        label={refProofs.length > 0 ? "View Proof" : "Print PDF"}
                        onClick={() =>
                          refProofs.length > 0
                            ? setProofOrder(o)
                            : void openOrderPdf(o)
                        }
                      >
                        <Menu.Item onClick={() => setLogsOrder(o)}>Logs</Menu.Item>
                        <Menu.Item onClick={() => void openOrderPdf(o)}>Print PDF</Menu.Item>
                      </TableSplitButton>
                    )}
                  </Table.Td>
                </Table.Tr>
              );
            })}
        </DataTable>
      )}

      {tab === "stock" && (
        <DataTable
          loading={ctxQuery.isLoading}
          empty={stockRows.length === 0}
          emptyText="No store stock recorded yet."
          pagination={{
            page,
            totalPages: Math.max(1, Math.ceil(activeRowsCount / pageSize)),
            pageSize: String(pageSize),
            onPageChange: setPage,
            onPageSizeChange: (v) => {
              setPageSize(Number(v) || 15);
              setPage(1);
            },
            totalCount: activeRowsCount,
            countLabel: "items",
          }}
          header={
            <Table.Tr>
              <Table.Th w={190}>Store / Outlet</Table.Th>
              <Table.Th w={170}>Buyer</Table.Th>
              <Table.Th w={110}>SKU</Table.Th>
              <Table.Th>Product Name</Table.Th>
              <Table.Th w={85} ta="right">
                Delivered
              </Table.Th>
              <Table.Th w={85} ta="right">
                Returned
              </Table.Th>
              <Table.Th w={85} ta="right">
                Sold
              </Table.Th>
              <Table.Th w={85} ta="right">
                Balance
              </Table.Th>
            </Table.Tr>
          }
        >
          {stockRows.slice((page - 1) * pageSize, page * pageSize).map((r) => (
            <Table.Tr key={r.id}>
              <Table.Td>
                <Text size="xs" fw={600} truncate>
                  {r.outlet_name || "-"}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" truncate>
                  {r.buyer_name}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" ff="monospace" fw={700}>
                  {r.sku}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs">{r.product_name}</Text>
              </Table.Td>
              <Table.Td ta="right">
                <Text size="xs">{r.delivered_qty}</Text>
              </Table.Td>
              <Table.Td ta="right">
                <Text size="xs">{r.returned_qty}</Text>
              </Table.Td>
              <Table.Td ta="right">
                <Text size="xs">{r.sold_qty}</Text>
              </Table.Td>
              <Table.Td ta="right">
                <Text size="xs" fw={700}>
                  {r.balance_qty}
                </Text>
              </Table.Td>
            </Table.Tr>
          ))}
        </DataTable>
      )}

      {tab === "scan-sales" && (
        <DataTable
          loading={ctxQuery.isLoading}
          empty={scanSalesRows.length === 0}
          emptyText="No Scan Sales recorded yet."
          pagination={{
            page,
            totalPages: Math.max(1, Math.ceil(activeRowsCount / pageSize)),
            pageSize: String(pageSize),
            onPageChange: setPage,
            onPageSizeChange: (v) => {
              setPageSize(Number(v) || 15);
              setPage(1);
            },
            totalCount: activeRowsCount,
            countLabel: "records",
          }}
          header={
            <Table.Tr>
              <Table.Th w={135}>Doc Number</Table.Th>
              <Table.Th>Buyer</Table.Th>
              <Table.Th w={170}>Store / Outlet</Table.Th>
              <Table.Th w={190}>Period Date</Table.Th>
              <Table.Th w={130}>Ref Document</Table.Th>
              <Table.Th w={100} ta="right">
                Total
              </Table.Th>
              <Table.Th w={110}>Action</Table.Th>
            </Table.Tr>
          }
        >
          {scanSalesRows.slice((page - 1) * pageSize, page * pageSize).map((s) => (
            <Table.Tr key={s.id}>
              <Table.Td>
                <Text size="xs" ff="monospace" fw={700}>
                  {s.ss_number}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" truncate>
                  {s.buyer_name}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" truncate>
                  {s.outlet_name || "-"}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs">
                  {s.period_start && s.period_end ? `${s.period_start} — ${s.period_end}` : "-"}
                </Text>
              </Table.Td>
              <Table.Td>
                <Text size="xs" ff="monospace">
                  {s.inv_number || "-"}
                </Text>
              </Table.Td>
              <Table.Td ta="right">
                <Text size="xs" fw={600}>
                  ${Number(s.ss_total || 0).toFixed(2)}
                </Text>
              </Table.Td>
              <Table.Td>
                <Button size="xs" variant="default" onClick={() => setViewSs(s)}>
                  View
                </Button>
              </Table.Td>
            </Table.Tr>
          ))}
        </DataTable>
      )}

      {/* Edit Consignment Good Modal (100% same form as OP; SKU, Owner & Assigned SKU locked for OT) */}
      <Modal
        opened={Boolean(editGood)}
        onClose={() => setEditGood(null)}
        title={`Edit Consignment Good — ${editGood?.sku || ""}`}
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Group grow>
            <TextInput label="Stock Number (SKU)" value={editGood?.sku || ""} disabled />
            <TextInput
              label="Product Description"
              required
              value={editName}
              onChange={(e) => setEditName(e.currentTarget.value.toUpperCase())}
            />
          </Group>
          <Group grow>
            <TextInput
              label="Product Own By"
              value={editGood?.supplier_name || supplier.supplier_name}
              disabled
            />
            <TextInput
              label="Product Assign"
              value={editGood?.assigned_sku || "-"}
              disabled
            />
          </Group>
          <Group grow>
            <NumberInput
              label="RSP"
              min={0}
              decimalScale={2}
              prefix="$"
              value={editPrice}
              onChange={(v) => setEditPrice(Number(v) || 0)}
            />
            <TextInput
              label="Barcode"
              value={editBarcode}
              onChange={(e) => setEditBarcode(e.currentTarget.value)}
            />
          </Group>
          <TextInput
            label="Image URL"
            placeholder="https://..."
            value={editImageUrl}
            onChange={(e) => setEditImageUrl(e.currentTarget.value)}
          />
          <Textarea
            label="Product Details / Notes"
            rows={2}
            value={editDesc}
            onChange={(e) => setEditDesc(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setEditGood(null)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconEdit size={14} />}
              loading={updateGoodMutation.isPending}
              onClick={() => updateGoodMutation.mutate()}
            >
              Save Changes
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Logs Modal */}
      <Modal
        opened={Boolean(logsGood)}
        onClose={() => setLogsGood(null)}
        title={`Logs — ${logsGood?.sku || ""}`}
        size="md"
        centered
      >
        {logsGood && (
          <Stack gap="xs">
            <Text size="xs" c="dimmed">
              {logsGood.product_name}
            </Text>
            <ScrollArea mah={340}>
              <Stack gap="xs">
                {(logsGood.logs && logsGood.logs.length > 0
                  ? [...logsGood.logs].reverse()
                  : [
                      {
                        at: logsGood.created_at || Date.now(),
                        by: logsGood.created_by || "HSG Admin",
                        source: "OP" as const,
                        action: "Registered",
                        changes: [],
                      },
                    ]
                ).map((entry, idx) => {
                  const d = new Date(Number(entry.at) || Date.now());
                  const dd = String(d.getDate()).padStart(2, "0");
                  const mm = String(d.getMonth() + 1).padStart(2, "0");
                  const yyyy = d.getFullYear();
                  const hh = String(d.getHours()).padStart(2, "0");
                  const min = String(d.getMinutes()).padStart(2, "0");
                  return (
                    <Paper key={idx} withBorder p="xs" radius="sm">
                      <Group justify="space-between" mb={entry.changes?.length ? 4 : 0}>
                        <Text size="xs" fw={600}>
                          {entry.by || "System"} ({entry.source || "OP"}) · {entry.action}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {dd}/{mm}/{yyyy} {hh}:{min}
                        </Text>
                      </Group>
                      {entry.changes && entry.changes.length > 0 && (
                        <Stack gap={2}>
                          {entry.changes.map((ch, cIdx) => (
                            <Text key={cIdx} size="xs" c="dimmed">
                              • {ch}
                            </Text>
                          ))}
                        </Stack>
                      )}
                    </Paper>
                  );
                })}
              </Stack>
            </ScrollArea>
            <Group justify="flex-end" mt="xs">
              <Button variant="default" onClick={() => setLogsGood(null)}>
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Create / Edit Delivery / Return Modal (Starts as Pending) */}
      <Modal
        opened={Boolean(orderModalType)}
        onClose={() => {
          setOrderModalType(null);
          setEditingOrder(null);
        }}
        title={
          editingOrder
            ? `Edit ${editingOrder.doc_number}`
            : orderModalType === "COR"
              ? "Create Consignment Return (Pending)"
              : "Create Consignment Delivery (Pending)"
        }
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Group grow>
            <Select
              label="Buyer"
              required
              searchable
              data={assignedBuyers.map((b) => ({ value: b.id, label: b.buyer_name }))}
              value={formBuyerId}
              onChange={(v) => {
                setFormBuyerId(v);
                setFormOutletId(null);
                const goodsForBuyer = (ctx?.goods || []).filter((g) => g.buyer_id === v);
                setFormItems(
                  goodsForBuyer.map((g) => ({
                    sku: g.sku,
                    barcode: g.barcode,
                    product_name: g.product_name,
                    uom: g.uom || "EA",
                    qty: 0,
                  }))
                );
              }}
            />
            <Select
              label="Store / Outlet"
              searchable
              clearable
              data={outletOptions}
              value={formOutletId}
              onChange={setFormOutletId}
            />
          </Group>

          <TextInput
            label="Date"
            type="date"
            value={formDate}
            onChange={(e) => setFormDate(e.currentTarget.value)}
          />

          <Table striped verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={110}>SKU</Table.Th>
                <Table.Th>Product Name</Table.Th>
                <Table.Th w={100}>Qty</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {formItems.map((it, idx) => (
                <Table.Tr key={it.sku}>
                  <Table.Td>
                    <Text size="xs" ff="monospace" fw={600}>
                      {it.sku}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs">{it.product_name}</Text>
                  </Table.Td>
                  <Table.Td>
                    <NumberInput
                      size="xs"
                      min={0}
                      hideControls
                      value={it.qty}
                      onChange={(v) =>
                        setFormItems((p) =>
                          p.map((r, i) => (i === idx ? { ...r, qty: Number(v) || 0 } : r))
                        )
                      }
                    />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>

          <Textarea
            label="Remark"
            rows={2}
            value={formRemark}
            onChange={(e) => setFormRemark(e.currentTarget.value)}
          />

          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => {
                setOrderModalType(null);
                setEditingOrder(null);
              }}
            >
              Cancel
            </Button>
            <Button loading={submitOrderMutation.isPending} onClick={() => submitOrderMutation.mutate()}>
              {editingOrder
                ? "Save Changes"
                : orderModalType === "COR"
                  ? "Submit Return"
                  : "Submit Delivery"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* View Scan Sales Modal */}
      <Modal
        opened={Boolean(viewSs)}
        onClose={() => setViewSs(null)}
        title={`Scan Sales — ${viewSs?.ss_number || ""}`}
        size="lg"
        centered
      >
        {viewSs && (
          <Table striped verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>SKU</Table.Th>
                <Table.Th>Product Name</Table.Th>
                <Table.Th ta="right">Qty</Table.Th>
                <Table.Th ta="right">Amount</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(viewSs.items || []).map((it, i) => (
                <Table.Tr key={i}>
                  <Table.Td>
                    <Text size="xs" ff="monospace">
                      {it.sku}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs">{it.product_name}</Text>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Text size="xs">{it.qty}</Text>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Text size="xs">${Number(it.amount || 0).toFixed(2)}</Text>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Modal>
      {/* Order Logs Modal */}
      <Modal
        opened={Boolean(logsOrder)}
        onClose={() => setLogsOrder(null)}
        title={`Order Logs — ${logsOrder?.doc_number || ""}`}
        size="md"
        centered
      >
        {logsOrder && (
          <Stack gap="xs">
            {(logsOrder.logs || []).length === 0 ? (
              <Text size="xs" c="dimmed">
                No activity logs recorded yet.
              </Text>
            ) : (
              (logsOrder.logs || []).map((log, i) => (
                <Stack
                  key={i}
                  gap={2}
                  pb="xs"
                  style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
                >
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
        opened={Boolean(gdnOrder)}
        onClose={() => {
          setGdnOrder(null);
          setGdnProofImages([]);
        }}
        title={`${gdnOrder?.order_type === "COR" ? "Generate GRTN" : "Generate GDN"} — ${gdnOrder?.doc_number || ""}`}
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Upload minimum 2 and maximum 8 proof photos. Once submitted, this order is locked and cannot be edited, deleted, or revoked.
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
                setGdnOrder(null);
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
              {gdnOrder?.order_type === "COR" ? "Submit GRTN" : "Submit GDN"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* View Proof Images Modal */}
      <Modal
        opened={Boolean(proofOrder)}
        onClose={() => setProofOrder(null)}
        title={`Proof Images — ${proofOrder?.doc_number || ""}`}
        size="lg"
        centered
      >
        <SimpleGrid cols={3} spacing="sm">
          {((proofOrder?.ref_document?.proof_images as string[]) || []).map((src, idx) => (
            <Anchor key={idx} href={src} target="_blank" rel="noreferrer">
              <Image src={src} h={140} radius="sm" fit="cover" />
            </Anchor>
          ))}
        </SimpleGrid>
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

      <ConfirmModal
        opened={Boolean(deleteOrderTarget)}
        onClose={() => setDeleteOrderTarget(null)}
        title="Delete Pending Order"
        message={`Delete pending order ${deleteOrderTarget?.doc_number || ""}?`}
        confirmLabel="Delete"
        confirmColor="red"
        loading={deleteOrderMutation.isPending}
        onConfirm={() => deleteOrderTarget && deleteOrderMutation.mutate(deleteOrderTarget.id)}
      />
    </PageContainer>
  );
}

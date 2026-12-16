import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as XLSX from "xlsx";
import {
  IconDownload,
  IconEdit,
  IconHistory,
  IconPlus,
  IconSearch,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Box,
  Button,
  FileInput,
  Flex,
  Group,
  Image,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  notifications,
} from "@/ui";
import { Tabs, TagsInput } from "@mantine/core";
import { ConsignmentStockPanel } from "./ConsignmentStockPage";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { DataTable } from "../../../../shared/components/DataTable";
import { ConfirmModal } from "../../../../shared/components/ConfirmModal";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import {
  createConsignmentGoods,
  createConsignmentSheet,
  deleteConsignmentGoods,
  deleteConsignmentSheet,
  fetchBuyers,
  fetchCatalogProductList,
  fetchConsignmentGoods,
  fetchConsignmentSheets,
  fetchPagedBuyerAddresses,
  fetchSuppliers,
  updateConsignmentGoods,
  updateConsignmentSheet,
  type ConsignmentGoodsRecord,
  type ConsignmentSheetRecord,
} from "@/lib/api";

interface DraftGoodRow {
  sku: string;
  product_name: string;
  supplier_id: string;
  assigned_sku: string;
  unit_price: number;
  barcode: string;
  uom: string;
  packing: number;
  image_url: string;
  description: string;
}

const EMPTY_DRAFT_ROW = (): DraftGoodRow => ({
  sku: "",
  product_name: "",
  supplier_id: "HSG",
  assigned_sku: "",
  unit_price: 0,
  barcode: "",
  uom: "EA",
  packing: 1,
  image_url: "",
  description: "",
});

export function ConsignmentGoodsPage() {
  const queryClient = useQueryClient();
  const [parentTab, setParentTab] = useState<"products" | "stock">("products");
  const [selectedSheetId, setSelectedSheetId] = useState<string | null>(null);
  const [filterSupplierId, setFilterSupplierId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // Buyer Consignment Listing Sheet Modal
  const [sheetModal, setSheetModal] = useState<{
    open: boolean;
    editing: ConsignmentSheetRecord | null;
  }>({ open: false, editing: null });
  const [sheetName, setSheetName] = useState("");
  const [sheetBuyerId, setSheetBuyerId] = useState<string | null>(null);
  const [sheetOutlets, setSheetOutlets] = useState<string[]>([]);
  const [deleteSheetTarget, setDeleteSheetTarget] =
    useState<ConsignmentSheetRecord | null>(null);

  // Register / Edit Consignment Good Modal (unified single-item form)
  const [registerOpen, setRegisterOpen] = useState(false);

  // Import Excel Modal
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importRows, setImportRows] = useState<DraftGoodRow[]>([]);

  // Shared Good Form State (Register + Edit)
  const [editTarget, setEditTarget] = useState<ConsignmentGoodsRecord | null>(null);
  const [editSku, setEditSku] = useState("");
  const [editProductName, setEditProductName] = useState("");
  const [editSupplierId, setEditSupplierId] = useState("HSG");
  const [editAssignedSku, setEditAssignedSku] = useState("");
  const [editPrice, setEditPrice] = useState<number>(0);
  const [editBarcode, setEditBarcode] = useState("");
  const [editImageUrl, setEditImageUrl] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [logsTarget, setLogsTarget] = useState<ConsignmentGoodsRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ConsignmentGoodsRecord | null>(null);

  const sheetsQuery = useQuery({
    queryKey: ["consignment-sheets"],
    queryFn: fetchConsignmentSheets,
  });
  const goodsQuery = useQuery({
    queryKey: ["consignment-goods"],
    queryFn: () => fetchConsignmentGoods(),
  });
  const suppliersQuery = useQuery({
    queryKey: ["suppliers-all"],
    queryFn: fetchSuppliers,
  });
  const buyersQuery = useQuery({
    queryKey: ["buyers"],
    queryFn: fetchBuyers,
  });
  const addressesQuery = useQuery({
    queryKey: ["buyer-addresses-all"],
    queryFn: () => fetchPagedBuyerAddresses({ limit: 5000 }),
  });
  const catalogQuery = useQuery({
    queryKey: ["catalog-products-list"],
    queryFn: () => fetchCatalogProductList({ pageSize: 1000 }),
  });

  const sheets = sheetsQuery.data?.sheets || [];
  useEffect(() => {
    if (!selectedSheetId && sheets.length > 0) {
      setSelectedSheetId(sheets[0].id);
    }
  }, [sheets, selectedSheetId]);

  const activeSheet = useMemo(
    () => sheets.find((s) => s.id === selectedSheetId) || null,
    [sheets, selectedSheetId]
  );

  // Only Buyers that have Vendor Code Consignment configured
  const consignmentBuyers = useMemo(
    () =>
      (buyersQuery.data?.buyers || []).filter((b) =>
        Boolean(b.vendor_code_consignment?.trim())
      ),
    [buyersQuery.data]
  );

  const buyerOptions = useMemo(
    () =>
      consignmentBuyers.map((b) => ({
        value: b.id,
        label: `${b.buyer_name} (${b.vendor_code_consignment})`,
      })),
    [consignmentBuyers]
  );

  const outletSuggestionsForSheetBuyer = useMemo(() => {
    if (!sheetBuyerId) return [];
    return Array.from(
      new Set(
        (addressesQuery.data?.addresses || [])
          .filter((a) => a.buyer_id === sheetBuyerId)
          .map((a) => a.location_name)
          .filter(Boolean)
      )
    );
  }, [addressesQuery.data, sheetBuyerId]);

  const consignmentSuppliers = useMemo(
    () => (suppliersQuery.data?.suppliers || []).filter((s) => s.on_consignment),
    [suppliersQuery.data]
  );

  const ownerOptions = useMemo(
    () => [
      { value: "HSG", label: "HSG Global Pte Ltd" },
      ...consignmentSuppliers.map((s) => ({
        value: s.id,
        label: s.supplier_name,
      })),
    ],
    [consignmentSuppliers]
  );

  const catalogOptions = useMemo(
    () =>
      (catalogQuery.data?.products || []).map((p) => ({
        value: p.sku,
        label: `${p.sku} — ${p.product_name}`,
      })),
    [catalogQuery.data]
  );

  const filtered = useMemo(() => {
    if (!activeSheet) return [];
    const q = search.trim().toLowerCase();
    return (goodsQuery.data?.goods || []).filter((g) => {
      if (g.sheet_id) {
        if (g.sheet_id !== activeSheet.id) return false;
      } else if (g.buyer_id !== activeSheet.buyer_id) {
        return false;
      }
      if (filterSupplierId && g.supplier_id !== filterSupplierId) return false;
      if (q) {
        const hay = `${g.sku} ${g.barcode} ${g.product_name} ${g.supplier_name} ${g.assigned_sku || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [goodsQuery.data, activeSheet, filterSupplierId, search]);

  const paginated = useMemo(
    () => filtered.slice((page - 1) * pageSize, page * pageSize),
    [filtered, page, pageSize]
  );

  const saveSheetMutation = useMutation({
    mutationFn: () => {
      if (!sheetName.trim() || !sheetBuyerId) {
        throw new Error("Listing Name and Buyer are required.");
      }
      if (sheetModal.editing) {
        return updateConsignmentSheet(sheetModal.editing.id, {
          name: sheetName.trim(),
          buyer_id: sheetBuyerId,
          accepted_outlets: sheetOutlets,
        });
      }
      return createConsignmentSheet({
        name: sheetName.trim(),
        buyer_id: sheetBuyerId,
        accepted_outlets: sheetOutlets,
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-sheets"] });
      setSheetModal({ open: false, editing: null });
      if (res.sheet?.id) setSelectedSheetId(res.sheet.id);
      notifications.show({
        color: "green",
        title: "Listing Saved",
        message: `${res.sheet?.name || "Buyer Consignment Listing"} saved.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const deleteSheetMutation = useMutation({
    mutationFn: (id: string) => deleteConsignmentSheet(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["consignment-sheets"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-goods"] });
      setDeleteSheetTarget(null);
      setSelectedSheetId(null);
      notifications.show({ color: "green", title: "Deleted", message: "Listing deleted." });
    },
  });

  const handleDownloadTemplate = () => {
    const rows =
      filtered.length > 0
        ? filtered.map((g) => ({
            "Stock Number": g.sku,
            "Product Description": g.product_name,
            "Product Own By": g.supplier_name || "HSG Global Pte Ltd",
            "Product Assign":
              g.supplier_id === "HSG" || !g.supplier_id ? g.assigned_sku || "" : "",
            RSP: Number(g.unit_price || 0),
            Barcode: g.barcode || "",
            Packing: Number(g.packing || 1),
            "Image URL": g.image_url || "",
            Details: g.description || "",
          }))
        : [
            {
              "Stock Number": "123456",
              "Product Description": "SAMPLE PRODUCT NAME 200G",
              "Product Own By": "HSG Global Pte Ltd",
              "Product Assign": "",
              RSP: 4.5,
              Barcode: "8881234567890",
              Packing: 12,
              "Image URL": "",
              Details: "",
            },
          ];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Consignment Goods");
    const safeName = (activeSheet?.name || "consignment_goods")
      .replace(/[^a-zA-Z0-9_-]+/g, "_")
      .toLowerCase();
    XLSX.writeFile(wb, `${safeName}.xlsx`);
  };

  const handleParseImportFile = async (file: File | null) => {
    setImportFile(file);
    if (!file) {
      setImportRows([]);
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const firstSheet = wb.SheetNames[0];
      if (!firstSheet) throw new Error("Spreadsheet is empty.");
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[firstSheet]);
      const parsed: DraftGoodRow[] = rawRows
        .map((r) => {
          const sku = String(r["Stock Number"] ?? r["SKU"] ?? r["sku"] ?? "").trim().toUpperCase();
          const name = String(
            r["Product Description"] ?? r["Product Name"] ?? r["product_name"] ?? ""
          )
            .trim()
            .toUpperCase();
          const ownerRaw = String(r["Product Own By"] ?? r["Supplier"] ?? "").trim();
          const matchedSup = consignmentSuppliers.find(
            (s) =>
              s.supplier_name.trim().toLowerCase() === ownerRaw.toLowerCase() ||
              s.company_code.trim().toLowerCase() === ownerRaw.toLowerCase()
          );
          const supplierId = matchedSup ? matchedSup.id : "HSG";
          const assignedSku =
            supplierId === "HSG"
              ? String(r["Product Assign"] ?? r["Assigned SKU"] ?? "").trim().toUpperCase()
              : "";
          return {
            sku,
            product_name: name,
            supplier_id: supplierId,
            assigned_sku: assignedSku,
            unit_price:
              Number(r["RSP"] ?? r["Price Unit"] ?? r["Unit Price"] ?? r["unit_price"] ?? 0) || 0,
            barcode: String(r["Barcode"] ?? r["barcode"] ?? "").trim(),
            uom: "EA",
            packing: Math.max(1, Number(r["Packing"] ?? r["packing"] ?? 1) || 1),
            image_url: String(r["Image URL"] ?? r["image_url"] ?? "").trim(),
            description: String(r["Details"] ?? r["Description"] ?? "").trim(),
          };
        })
        .filter((r) => r.sku && r.product_name);

      setImportRows(parsed);
      notifications.show({
        color: "green",
        title: "Excel Parsed",
        message: `Loaded ${parsed.length} valid row(s).`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Import Error",
        message: err instanceof Error ? err.message : "Could not parse Excel file.",
      });
    }
  };

  const createMutation = useMutation({
    mutationFn: (rows: DraftGoodRow[]) => {
      if (!activeSheet) throw new Error("Select or create a Buyer Consignment Listing first.");
      const valid = rows.filter((r) => r.sku.trim() && r.product_name.trim());
      if (valid.length === 0) throw new Error("Enter at least one Stock Number and Product Description.");
      return createConsignmentGoods({
        sheet_id: activeSheet.id,
        buyer_id: activeSheet.buyer_id,
        accepted_outlet_ids: activeSheet.accepted_outlets || [],
        items: valid.map((r) => ({
          sheet_id: activeSheet.id,
          supplier_id: r.supplier_id || "HSG",
          sku: r.sku.trim().toUpperCase(),
          product_name: r.product_name.trim().toUpperCase(),
          assigned_sku: r.supplier_id === "HSG" ? r.assigned_sku.trim().toUpperCase() : "",
          unit_price: r.unit_price,
          barcode: r.barcode.trim(),
          uom: r.uom.trim() || "EA",
          packing: r.packing || 1,
          image_url: r.image_url.trim(),
          description: r.description.trim(),
        })),
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-goods"] });
      setRegisterOpen(false);
      setImportOpen(false);
      setImportRows([]);
      setImportFile(null);
      notifications.show({
        color: "green",
        title: "Consignment Goods Saved",
        message: `Registered ${res.goods.length} item(s).`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const updateMutation = useMutation({
    mutationFn: () => {
      if (!editTarget) throw new Error("No item selected.");
      if (!editSku.trim()) throw new Error("Stock Number (SKU) is required.");
      if (!editProductName.trim()) throw new Error("Product Description is required.");
      return updateConsignmentGoods(editTarget.id, {
        source: "OP",
        sku: editSku.trim().toUpperCase(),
        product_name: editProductName.trim().toUpperCase(),
        supplier_id: editSupplierId,
        assigned_sku: editSupplierId === "HSG" ? editAssignedSku.trim().toUpperCase() : "",
        unit_price: editPrice,
        barcode: editBarcode.trim(),
        image_url: editImageUrl.trim(),
        description: editDesc.trim(),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["consignment-goods"] });
      setEditTarget(null);
      notifications.show({ color: "green", title: "Updated", message: "Consignment item updated." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Update Failed", message: err.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteConsignmentGoods(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["consignment-goods"] });
      setDeleteTarget(null);
      notifications.show({ color: "green", title: "Deleted", message: "Consignment item removed." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const openNewSheetModal = () => {
    setSheetName("");
    setSheetBuyerId(null);
    setSheetOutlets([]);
    setSheetModal({ open: true, editing: null });
  };

  const openEditSheetModal = (sheet: ConsignmentSheetRecord) => {
    setSheetName(sheet.name);
    setSheetBuyerId(sheet.buyer_id);
    setSheetOutlets(Array.isArray(sheet.accepted_outlets) ? sheet.accepted_outlets : []);
    setSheetModal({ open: true, editing: sheet });
  };

  return (
    <PageContainer
      title="Consignment Products"
      subtitle="Manage Buyer Consignment Listings, Products Registry, and Store Stock Inventory."
      headerRight={
        <Tabs
          value={parentTab}
          onChange={(v) => setParentTab((v as "products" | "stock") || "products")}
        >
          <Tabs.List>
            <Tabs.Tab value="products">Products Registry</Tabs.Tab>
            <Tabs.Tab value="stock">Stock Inventory</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      }
    >
      {parentTab === "stock" ? (
        <ConsignmentStockPanel />
      ) : (
      <>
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
        {/* LEFT PANEL: BUYER CONSIGNMENT LISTINGS */}
        <Stack
          w={280}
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
            <Button
              size="compact-xs"
              leftSection={<IconPlus size={13} />}
              onClick={openNewSheetModal}
            >
              New Listing
            </Button>
          </Group>

          <ScrollArea flex={1} p="xs">
            {sheetsQuery.isLoading ? (
              <Group justify="center" py="lg">
                <Loader size="xs" />
              </Group>
            ) : sheets.length === 0 ? (
              <Text size="xs" c="dimmed" ta="center" py="lg">
                No Buyer Consignment Listings yet. Click &quot;New Listing&quot; first.
              </Text>
            ) : (
              <Stack gap={6}>
                {sheets.map((sheet) => {
                  const isActive = activeSheet?.id === sheet.id;
                  return (
                    <Paper
                      key={sheet.id}
                      withBorder
                      p="xs"
                      radius="sm"
                      style={{
                        cursor: "pointer",
                        borderColor: isActive
                          ? "var(--mantine-primary-color-filled)"
                          : undefined,
                        backgroundColor: isActive
                          ? "var(--mantine-primary-color-light)"
                          : undefined,
                      }}
                      onClick={() => {
                        setSelectedSheetId(sheet.id);
                        setPage(1);
                      }}
                    >
                      <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                        <Box miw={0} flex={1}>
                          <Text size="xs" fw={600} truncate>
                            {sheet.name}
                          </Text>
                          <Text size="xs" c="dimmed" truncate>
                            {sheet.buyer_name}
                          </Text>
                          <Text size="11px" c="dimmed" truncate>
                            {sheet.accepted_outlets?.length
                              ? `${sheet.accepted_outlets.length} store(s)`
                              : "All Outlets"}
                          </Text>
                        </Box>
                        <ActionIcon
                          size="xs"
                          variant="subtle"
                          aria-label="Edit listing"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditSheetModal(sheet);
                          }}
                        >
                          <IconEdit size={13} />
                        </ActionIcon>
                      </Group>
                    </Paper>
                  );
                })}
              </Stack>
            )}
          </ScrollArea>
        </Stack>

        {/* RIGHT PANEL: CONSIGNMENT GOODS TABLE */}
        <Stack flex={1} miw={0} mih={0} gap={0} style={{ overflow: "hidden" }}>
          {activeSheet ? (
            <>
              <Group
                px="md"
                py="xs"
                justify="space-between"
                style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
              >
                <Group gap="xs">
                  <TextInput
                    size="xs"
                    w={240}
                    placeholder="Search stock no., description..."
                    leftSection={<IconSearch size={14} />}
                    value={search}
                    onChange={(e) => {
                      setSearch(e.currentTarget.value);
                      setPage(1);
                    }}
                  />
                  <Select
                    size="xs"
                    w={210}
                    clearable
                    searchable
                    placeholder="Filter by Product Own By"
                    data={ownerOptions}
                    value={filterSupplierId}
                    onChange={(v) => {
                      setFilterSupplierId(v);
                      setPage(1);
                    }}
                  />
                </Group>

                <SplitActionButton
                  label="Register Goods"
                  leftSection={<IconPlus size={14} />}
                  onClick={() => {
                    setEditTarget(null);
                    setEditSku("");
                    setEditProductName("");
                    setEditSupplierId("HSG");
                    setEditAssignedSku("");
                    setEditPrice(0);
                    setEditBarcode("");
                    setEditImageUrl("");
                    setEditDesc("");
                    setRegisterOpen(true);
                  }}
                >
                  <Menu.Item
                    leftSection={<IconUpload size={14} />}
                    onClick={() => {
                      setImportFile(null);
                      setImportRows([]);
                      setImportOpen(true);
                    }}
                  >
                    Import Excel
                  </Menu.Item>
                  <Menu.Item
                    leftSection={<IconDownload size={14} />}
                    onClick={handleDownloadTemplate}
                  >
                    Download Template
                  </Menu.Item>
                </SplitActionButton>
              </Group>

              <Box flex={1} mih={0} p="xs" style={{ display: "flex", flexDirection: "column" }}>
                <DataTable
                  loading={goodsQuery.isLoading}
                  empty={paginated.length === 0}
                  emptyText="No consignment goods in this listing yet."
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
                  {paginated.map((g) => (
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
                          {g.supplier_name || "HSG Global Pte Ltd"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" ff="monospace" c="dimmed">
                          {g.supplier_id === "HSG" || !g.supplier_id
                            ? g.assigned_sku || "-"
                            : "-"}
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
                            setRegisterOpen(false);
                            setEditTarget(g);
                            setEditSku(g.sku || "");
                            setEditProductName(g.product_name);
                            setEditSupplierId(g.supplier_id || "HSG");
                            setEditAssignedSku(g.assigned_sku || "");
                            setEditPrice(Number(g.unit_price) || 0);
                            setEditBarcode(g.barcode || "");
                            setEditImageUrl(g.image_url || "");
                            setEditDesc(g.description || "");
                          }}
                        >
                          <Menu.Item
                            leftSection={<IconHistory size={14} />}
                            onClick={() => setLogsTarget(g)}
                          >
                            Logs
                          </Menu.Item>
                          <Menu.Item
                            color="red"
                            leftSection={<IconTrash size={14} />}
                            onClick={() => setDeleteTarget(g)}
                          >
                            Delete
                          </Menu.Item>
                        </TableSplitButton>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </DataTable>
              </Box>
            </>
          ) : (
            <Stack align="center" justify="center" flex={1}>
              <Text size="sm" c="dimmed">
                Select or create a Buyer Consignment Listing on the left to manage goods.
              </Text>
              <Button leftSection={<IconPlus size={15} />} onClick={openNewSheetModal}>
                New Listing
              </Button>
            </Stack>
          )}
        </Stack>
      </Flex>

      {/* Create / Edit Buyer Consignment Listing Modal */}
      <Modal
        opened={sheetModal.open}
        onClose={() => setSheetModal({ open: false, editing: null })}
        title={
          sheetModal.editing
            ? "Edit Buyer Consignment Listing"
            : "New Buyer Consignment Listing"
        }
        centered
      >
        <Stack gap="sm">
          <TextInput
            label="Listing Name"
            placeholder="e.g. NTUC CONSIGNMENT"
            required
            value={sheetName}
            onChange={(e) => setSheetName(e.currentTarget.value)}
          />
          <Select
            label="Buyer"
            required
            searchable
            placeholder="Select Buyer with Vendor Code Consignment"
            data={buyerOptions}
            value={sheetBuyerId}
            onChange={(v) => {
              setSheetBuyerId(v);
              setSheetOutlets([]);
            }}
          />
          <TagsInput
            label="Accepted Outlets / Stores"
            placeholder="Type store name and press Enter (empty = All Outlets)"
            data={outletSuggestionsForSheetBuyer}
            value={sheetOutlets}
            onChange={setSheetOutlets}
            clearable
          />
          <Group justify="space-between" mt="xs">
            {sheetModal.editing ? (
              <Button
                color="red"
                variant="subtle"
                onClick={() => {
                  const target = sheetModal.editing;
                  setSheetModal({ open: false, editing: null });
                  setDeleteSheetTarget(target);
                }}
              >
                Delete Listing
              </Button>
            ) : (
              <div />
            )}
            <Group gap="xs">
              <Button
                variant="default"
                onClick={() => setSheetModal({ open: false, editing: null })}
              >
                Cancel
              </Button>
              <Button
                loading={saveSheetMutation.isPending}
                onClick={() => saveSheetMutation.mutate()}
              >
                Save Listing
              </Button>
            </Group>
          </Group>
        </Stack>
      </Modal>

      {/* Import Excel Modal */}
      <Modal
        opened={importOpen}
        onClose={() => setImportOpen(false)}
        title={`Import Consignment Goods (Excel) — ${activeSheet?.name || ""}`}
        size="80%"
        centered
      >
        <Stack gap="sm">
          <Group align="flex-end">
            <FileInput
              flex={1}
              label="Excel / CSV File"
              placeholder="Select .xlsx, .xls, or .csv file..."
              accept=".xlsx,.xls,.csv"
              value={importFile}
              onChange={handleParseImportFile}
            />
            <Button
              variant="default"
              leftSection={<IconDownload size={14} />}
              onClick={handleDownloadTemplate}
            >
              Download Template
            </Button>
          </Group>

          {importRows.length > 0 && (
            <ScrollArea mah="42vh">
              <Table striped verticalSpacing="xs">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Stock Number</Table.Th>
                    <Table.Th>Product Description</Table.Th>
                    <Table.Th>Product Own By</Table.Th>
                    <Table.Th>Product Assign</Table.Th>
                    <Table.Th ta="right">RSP</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {importRows.map((r, i) => (
                    <Table.Tr key={i}>
                      <Table.Td>
                        <Text size="xs" ff="monospace" fw={600}>
                          {r.sku}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{r.product_name}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">
                          {ownerOptions.find((o) => o.value === r.supplier_id)?.label ||
                            "HSG Global Pte Ltd"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" ff="monospace">
                          {r.assigned_sku || "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="xs">${r.unit_price.toFixed(2)}</Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          )}

          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={importRows.length === 0}
              loading={createMutation.isPending}
              onClick={() => createMutation.mutate(importRows)}
            >
              Import {importRows.length} Item(s)
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Register / Edit Consignment Good Modal */}
      <Modal
        opened={registerOpen || Boolean(editTarget)}
        onClose={() => {
          setRegisterOpen(false);
          setEditTarget(null);
        }}
        title={
          editTarget
            ? `Edit Consignment Good — ${editTarget.sku}`
            : `Register Consignment Good — ${activeSheet?.name || ""}`
        }
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Group grow>
            <TextInput
              label="Stock Number (SKU)"
              required
              placeholder="e.g. 05049000001"
              value={editSku}
              onChange={(e) => setEditSku(e.currentTarget.value.toUpperCase())}
            />
            <TextInput
              label="Product Description"
              required
              placeholder="Product description"
              value={editProductName}
              onChange={(e) => setEditProductName(e.currentTarget.value.toUpperCase())}
            />
          </Group>
          <Group grow>
            <Select
              label="Product Own By"
              searchable
              allowDeselect={false}
              data={ownerOptions}
              value={editSupplierId}
              onChange={(v) => {
                const next = v || "HSG";
                setEditSupplierId(next);
                if (next !== "HSG") setEditAssignedSku("");
              }}
            />
            <Select
              label="Product Assign"
              searchable
              clearable
              placeholder={editSupplierId === "HSG" ? "Optional (Catalog SKU)" : "HSG Global only"}
              disabled={editSupplierId !== "HSG"}
              data={catalogOptions}
              value={editAssignedSku || null}
              onChange={(v) => {
                const sku = v || "";
                setEditAssignedSku(sku);
                if (sku) {
                  const matched = (catalogQuery.data?.products || []).find(
                    (p) => p.sku === sku
                  );
                  if (matched?.single_barcode) {
                    setEditBarcode(matched.single_barcode);
                  }
                }
              }}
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
            <Button
              variant="default"
              onClick={() => {
                setRegisterOpen(false);
                setEditTarget(null);
              }}
            >
              Cancel
            </Button>
            <Button
              leftSection={editTarget ? <IconEdit size={14} /> : <IconPlus size={14} />}
              loading={editTarget ? updateMutation.isPending : createMutation.isPending}
              onClick={() => {
                if (editTarget) {
                  updateMutation.mutate();
                } else {
                  createMutation.mutate([
                    {
                      sku: editSku,
                      product_name: editProductName,
                      supplier_id: editSupplierId,
                      assigned_sku: editAssignedSku,
                      unit_price: editPrice,
                      barcode: editBarcode,
                      uom: "EA",
                      packing: 1,
                      image_url: editImageUrl,
                      description: editDesc,
                    },
                  ]);
                }
              }}
            >
              {editTarget ? "Save Changes" : "Register Good"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={Boolean(logsTarget)}
        onClose={() => setLogsTarget(null)}
        title={`Logs — ${logsTarget?.sku || ""}`}
        size="md"
        centered
      >
        {logsTarget && (
          <Stack gap="xs">
            <Text size="xs" c="dimmed">
              {logsTarget.product_name}
            </Text>
            <ScrollArea mah={340}>
              <Stack gap="xs">
                {(logsTarget.logs && logsTarget.logs.length > 0
                  ? [...logsTarget.logs].reverse()
                  : [
                      {
                        at: logsTarget.created_at,
                        by: logsTarget.created_by || "Admin",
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
              <Button variant="default" onClick={() => setLogsTarget(null)}>
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <ConfirmModal
        opened={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Consignment Good"
        message={`Delete ${deleteTarget?.sku || ""} (${deleteTarget?.product_name || ""}) from Consignment Goods?`}
        confirmLabel="Delete"
        confirmColor="red"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />

      <Modal
        opened={Boolean(logsTarget)}
        onClose={() => setLogsTarget(null)}
        title={`Logs — ${logsTarget?.sku || ""}`}
        size="md"
        centered
      >
        {logsTarget && (
          <Stack gap="xs">
            <Text size="xs" c="dimmed">
              {logsTarget.product_name}
            </Text>
            <ScrollArea mah={340}>
              <Stack gap="xs">
                {(logsTarget.logs && logsTarget.logs.length > 0
                  ? [...logsTarget.logs].reverse()
                  : [
                      {
                        at: logsTarget.created_at,
                        by: logsTarget.created_by || "Admin",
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
              <Button variant="default" onClick={() => setLogsTarget(null)}>
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      <ConfirmModal
        opened={Boolean(deleteSheetTarget)}
        onClose={() => setDeleteSheetTarget(null)}
        title="Delete Buyer Consignment Listing"
        message={`Delete "${deleteSheetTarget?.name || ""}" and all its goods?`}
        confirmLabel="Delete"
        confirmColor="red"
        loading={deleteSheetMutation.isPending}
        onConfirm={() => deleteSheetTarget && deleteSheetMutation.mutate(deleteSheetTarget.id)}
      />
      </>
      )}
    </PageContainer>
  );
}

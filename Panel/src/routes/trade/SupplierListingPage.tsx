import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconCheck, IconEdit, IconPlus, IconSearch, IconTrash } from "@tabler/icons-react";
import {
  ActionIcon,
  Box,
  Button,
  Group,
  Menu,
  Modal,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Text,
  Textarea,
  TextInput,
  Tooltip,
  notifications,
} from "@/ui";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import {
  createSupplierPriceSheet,
  createSupplierPriceSheetItem,
  deleteSupplierPriceSheet,
  deleteSupplierPriceSheetItem,
  fetchCatalogProductList,
  fetchPagedSupplierAddresses,
  fetchSupplierBrands,
  fetchSupplierPriceSheetItems,
  fetchSupplierPriceSheets,
  fetchSuppliers,
  promoteSupplierItemToCatalog,
  updateSupplierPriceSheet,
  updateSupplierPriceSheetItem,
  type SupplierPriceSheetItemRecord,
  type SupplierPriceSheetRecord,
} from "@/lib/api";
import { getStoredUser } from "@/lib/session";

export function SupplierListingPage() {
  const queryClient = useQueryClient();
  const actorName = getStoredUser()?.name || getStoredUser()?.email || "Operator";

  const [selectedSupplierId, setSelectedSupplierId] = useState<string>("");
  const [selectedSheetId, setSelectedSheetId] = useState<string>("");
  const [linkFilter, setLinkFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  // Sheet modal
  const [sheetModalOpen, setSheetModalOpen] = useState(false);
  const [editingSheet, setEditingSheet] = useState<SupplierPriceSheetRecord | null>(null);
  const [sheetName, setSheetName] = useState("");
  const [sheetSupplierId, setSheetSupplierId] = useState("");
  const [sheetBrandId, setSheetBrandId] = useState<string | null>(null);
  const [sheetAddressId, setSheetAddressId] = useState<string | null>(null);
  const [sheetOrigin, setSheetOrigin] = useState("");
  const [sheetCurrency, setSheetCurrency] = useState("SGD");
  const [sheetDescription, setSheetDescription] = useState("");

  // Item modal
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<SupplierPriceSheetItemRecord | null>(null);
  const [itemSupplierSku, setItemSupplierSku] = useState("");
  const [itemSupplierName, setItemSupplierName] = useState("");
  const [itemProductSku, setItemProductSku] = useState<string | null>(null);
  const [itemCostPrice, setItemCostPrice] = useState<number | string>("");
  const [itemUom, setItemUom] = useState("CTN");
  const [itemPackSize, setItemPackSize] = useState("");
  const [itemMoq, setItemMoq] = useState<number | string>("");
  const [itemLeadDays, setItemLeadDays] = useState<number | string>("");
  const [itemStatus, setItemStatus] = useState("Active");

  // Promote to catalog modal
  const [promoteTarget, setPromoteTarget] = useState<SupplierPriceSheetItemRecord | null>(null);
  const [promoteSku, setPromoteSku] = useState("");
  const [promoteName, setPromoteName] = useState("");
  const [promoteBrand, setPromoteBrand] = useState("");
  const [promoteSalable, setPromoteSalable] = useState(true);

  const suppliersQuery = useQuery({
    queryKey: ["suppliers", "all"],
    queryFn: () => fetchSuppliers(),
  });

  const sheetsQuery = useQuery({
    queryKey: ["supplier-listing", "sheets"],
    queryFn: () => fetchSupplierPriceSheets(),
  });

  const brandsQuery = useQuery({
    queryKey: ["supplier-brands", "all"],
    queryFn: () => fetchSupplierBrands(),
  });

  const addressesQuery = useQuery({
    queryKey: ["supplier-addresses", "all"],
    queryFn: () => fetchPagedSupplierAddresses({ page: 1, limit: 500 }),
  });

  const catalogQuery = useQuery({
    queryKey: ["catalog-products", "all-for-select"],
    queryFn: () => fetchCatalogProductList({ page: 1, pageSize: 200 }),
  });

  const suppliers = suppliersQuery.data?.suppliers || [];
  const allSheets = sheetsQuery.data?.sheets || [];
  const allBrands = brandsQuery.data?.brands || [];
  const allAddresses = addressesQuery.data?.addresses || [];
  const catalogProducts = catalogQuery.data?.products || [];

  const filteredSheets = useMemo(() => {
    if (!selectedSupplierId) return allSheets;
    return allSheets.filter((s) => s.supplier_id === selectedSupplierId);
  }, [allSheets, selectedSupplierId]);

  useEffect(() => {
    if (filteredSheets.length === 0) {
      setSelectedSheetId("");
      return;
    }
    if (!selectedSheetId || !filteredSheets.some((s) => s.id === selectedSheetId)) {
      setSelectedSheetId(filteredSheets[0].id);
    }
  }, [filteredSheets, selectedSheetId]);

  const activeSheet = allSheets.find((s) => s.id === selectedSheetId) || null;

  const itemsQuery = useQuery({
    queryKey: ["supplier-listing", "items", selectedSheetId, linkFilter, search],
    enabled: Boolean(selectedSheetId),
    queryFn: () =>
      fetchSupplierPriceSheetItems({
        sheetId: selectedSheetId,
        linked: linkFilter,
        search: search.trim() || undefined,
      }),
  });

  const supplierMap = useMemo(() => new Map(suppliers.map((s) => [s.id, s])), [suppliers]);
  const brandMap = useMemo(() => new Map(allBrands.map((b) => [b.id, b])), [allBrands]);
  const addressMap = useMemo(() => new Map(allAddresses.map((a) => [a.id, a])), [allAddresses]);

  const sheetBrandOptions = useMemo(() => {
    return allBrands
      .filter((b) => !sheetSupplierId || b.supplier_id === sheetSupplierId)
      .map((b) => ({ value: b.id, label: b.brand_name }));
  }, [allBrands, sheetSupplierId]);

  const sheetAddressOptions = useMemo(() => {
    return allAddresses
      .filter((a) => !sheetSupplierId || a.supplier_id === sheetSupplierId)
      .map((a) => ({
        value: a.id,
        label: `${a.address_type}: ${a.location_name || a.address}${a.country ? ` (${a.country})` : ""}`,
      }));
  }, [allAddresses, sheetSupplierId]);

  const catalogOptions = useMemo(
    () =>
      catalogProducts.map((p) => ({
        value: p.sku,
        label: `${p.sku} — ${p.product_name}`,
      })),
    [catalogProducts]
  );

  const openNewSheet = () => {
    setEditingSheet(null);
    setSheetName("");
    setSheetSupplierId(selectedSupplierId || suppliers[0]?.id || "");
    setSheetBrandId(null);
    setSheetAddressId(null);
    setSheetOrigin("");
    setSheetCurrency("SGD");
    setSheetDescription("");
    setSheetModalOpen(true);
  };

  const openEditSheet = (s: SupplierPriceSheetRecord) => {
    setEditingSheet(s);
    setSheetName(s.name);
    setSheetSupplierId(s.supplier_id);
    setSheetBrandId(s.brand_id || null);
    setSheetAddressId(s.address_id || null);
    setSheetOrigin(s.origin || "");
    setSheetCurrency(s.currency || "SGD");
    setSheetDescription(s.description || "");
    setSheetModalOpen(true);
  };

  const saveSheetMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: sheetName.trim(),
        supplier_id: sheetSupplierId,
        brand_id: sheetBrandId,
        address_id: sheetAddressId,
        origin: sheetOrigin.trim(),
        currency: sheetCurrency.trim() || "SGD",
        description: sheetDescription.trim(),
      };
      if (editingSheet) {
        return updateSupplierPriceSheet(editingSheet.id, payload);
      }
      return createSupplierPriceSheet(payload);
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["supplier-listing", "sheets"] });
      setSheetModalOpen(false);
      if (res.sheet?.id) setSelectedSheetId(res.sheet.id);
      notifications.show({
        color: "green",
        title: editingSheet ? "Sheet Updated" : "Sheet Created",
        message: `${res.sheet.name} saved.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const deleteSheetMutation = useMutation({
    mutationFn: (id: string) => deleteSupplierPriceSheet(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["supplier-listing"] });
      notifications.show({ color: "green", title: "Deleted", message: "Supplier sheet deleted." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const openNewItem = () => {
    setEditingItem(null);
    setItemSupplierSku("");
    setItemSupplierName("");
    setItemProductSku(null);
    setItemCostPrice("");
    setItemUom("CTN");
    setItemPackSize("");
    setItemMoq("");
    setItemLeadDays("");
    setItemStatus("Active");
    setItemModalOpen(true);
  };

  const openEditItem = (it: SupplierPriceSheetItemRecord) => {
    setEditingItem(it);
    setItemSupplierSku(it.supplier_sku || "");
    setItemSupplierName(it.supplier_product_name || "");
    setItemProductSku(it.product_sku || null);
    setItemCostPrice(it.cost_price ?? "");
    setItemUom(it.uom || "CTN");
    setItemPackSize(it.pack_size || "");
    setItemMoq(it.moq ?? "");
    setItemLeadDays(it.lead_time_days ?? "");
    setItemStatus(it.status || "Active");
    setItemModalOpen(true);
  };

  const saveItemMutation = useMutation({
    mutationFn: () => {
      const payload = {
        supplier_sku: itemSupplierSku.trim(),
        supplier_product_name: itemSupplierName.trim(),
        product_sku: itemProductSku || null,
        cost_price: itemCostPrice === "" ? null : Number(itemCostPrice),
        uom: itemUom.trim() || "CTN",
        pack_size: itemPackSize.trim(),
        moq: itemMoq === "" ? null : Number(itemMoq),
        lead_time_days: itemLeadDays === "" ? null : Number(itemLeadDays),
        status: itemStatus,
        action_by: actorName,
      };
      if (editingItem) {
        return updateSupplierPriceSheetItem(editingItem.id, payload);
      }
      return createSupplierPriceSheetItem({
        sheet_id: selectedSheetId,
        ...payload,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["supplier-listing", "items"] });
      setItemModalOpen(false);
      notifications.show({
        color: "green",
        title: editingItem ? "Item Updated" : "Item Added",
        message: "Supplier listing item saved.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const promoteMutation = useMutation({
    mutationFn: () =>
      promoteSupplierItemToCatalog(promoteTarget!.id, {
        sku: promoteSku.trim().toUpperCase(),
        product_name: promoteName.trim(),
        brand: promoteBrand.trim(),
        is_salable: promoteSalable,
      }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["supplier-listing", "items"] });
      queryClient.invalidateQueries({ queryKey: ["catalog-products"] });
      setPromoteTarget(null);
      notifications.show({
        color: "green",
        title: "Added to Catalog Products",
        message: `${res.product.sku} is now active in Catalog Products and linked.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Add Failed", message: err.message });
    },
  });

  const deleteItemMutation = useMutation({
    mutationFn: (id: string) => deleteSupplierPriceSheetItem(id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries({ queryKey: ["supplier-listing", "items"] });
      const prevQueries = queryClient.getQueriesData({ queryKey: ["supplier-listing", "items"] });
      queryClient.setQueriesData({ queryKey: ["supplier-listing", "items"] }, (old: unknown) => {
        if (Array.isArray(old)) {
          const next = old.filter((item) => (item as { id?: unknown } | null)?.id !== id);
          return next.length === old.length ? old : next;
        }
        if (old && typeof old === "object") {
          const obj = old as Record<string, unknown>;
          let changed = false;
          const copy: Record<string, unknown> = { ...obj };
          for (const key of Object.keys(obj)) {
            const val = obj[key];
            if (Array.isArray(val)) {
              const next = val.filter((item) => (item as { id?: unknown } | null)?.id !== id);
              if (next.length !== val.length) {
                copy[key] = next;
                changed = true;
              }
            }
          }
          return changed ? copy : old;
        }
        return old;
      });
      return { prevQueries };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["supplier-listing", "items"] });
      notifications.show({ color: "green", title: "Deleted", message: "Item removed." });
    },
    onError: (err: Error, _id, context) => {
      if (context?.prevQueries) {
        for (const [key, data] of context.prevQueries) {
          queryClient.setQueryData(key, data);
        }
      }
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const items = itemsQuery.data?.items || [];

  return (
    <PageContainer
      title="Supplier Listing"
      subtitle="Supplier price sheets, origin for freight, supplier SKUs, and optional links to Catalog Products."
      headerRight={
        <Button size="xs" leftSection={<IconPlus size={14} />} onClick={openNewSheet}>
          New Supplier Sheet
        </Button>
      }
    >
      <Stack gap="sm" h="100%">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Group gap="xs">
            <Select
              size="xs"
              w={200}
              clearable
              searchable
              placeholder="All Suppliers"
              value={selectedSupplierId || null}
              onChange={(v) => setSelectedSupplierId(v || "")}
              data={suppliers.map((s) => ({ value: s.id, label: s.supplier_name }))}
            />
            <Select
              size="xs"
              w={240}
              searchable
              placeholder="Select Supplier Sheet"
              value={selectedSheetId || null}
              onChange={(v) => setSelectedSheetId(v || "")}
              data={filteredSheets.map((s) => ({ value: s.id, label: s.name }))}
            />
            {activeSheet && (
              <>
                <ActionIcon variant="default" size="sm" onClick={() => openEditSheet(activeSheet)}>
                  <IconEdit size={14} />
                </ActionIcon>
                <ActionIcon
                  variant="default"
                  color="red"
                  size="sm"
                  onClick={() => deleteSheetMutation.mutate(activeSheet.id)}
                >
                  <IconTrash size={14} />
                </ActionIcon>
              </>
            )}
          </Group>

          <Group gap="xs">
            <Select
              size="xs"
              w={150}
              value={linkFilter}
              onChange={(v) => setLinkFilter(v || "all")}
              data={[
                { value: "all", label: "All Items" },
                { value: "linked", label: "In Catalog" },
                { value: "unlinked", label: "Not in Catalog" },
              ]}
            />
            <TextInput
              size="xs"
              w={200}
              placeholder="Search"
              leftSection={<IconSearch size={14} />}
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
            />
            {activeSheet && (
              <Button size="xs" leftSection={<IconPlus size={14} />} onClick={openNewItem}>
                Add Item
              </Button>
            )}
          </Group>
        </Group>

        {activeSheet && (
          <Group gap="lg" px="xs">
            <Text size="xs" c="dimmed">
              <strong>Supplier:</strong>{" "}
              {supplierMap.get(activeSheet.supplier_id)?.supplier_name || activeSheet.supplier_id}
            </Text>
            <Text size="xs" c="dimmed">
              <strong>Brand:</strong>{" "}
              {activeSheet.brand_id ? brandMap.get(activeSheet.brand_id)?.brand_name || "-" : "-"}
            </Text>
            <Text size="xs" c="dimmed">
              <strong>Origin (Freight):</strong>{" "}
              {activeSheet.origin ||
                (activeSheet.address_id
                  ? addressMap.get(activeSheet.address_id)?.country ||
                    addressMap.get(activeSheet.address_id)?.location_name ||
                    "-"
                  : "-")}
            </Text>
            <Text size="xs" c="dimmed">
              <strong>Currency:</strong> {activeSheet.currency || "SGD"}
            </Text>
          </Group>
        )}

        <Box
          style={{
            flex: 1,
            minHeight: 0,
            border: "1px solid var(--mantine-color-default-border)",
            borderRadius: "var(--mantine-radius-default)",
            overflow: "auto",
          }}
        >
          <Table highlightOnHover stickyHeader>
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={140}>Supplier SKU</Table.Th>
                <Table.Th>Supplier Product Name</Table.Th>
                <Table.Th w={180}>Catalog Product Link</Table.Th>
                <Table.Th w={110}>Cost Price</Table.Th>
                <Table.Th w={100}>Pack / UOM</Table.Th>
                <Table.Th w={80}>MOQ</Table.Th>
                <Table.Th w={90}>Lead Days</Table.Th>
                <Table.Th w={90}>Status</Table.Th>
                <Table.Th w={90}>Action</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {!activeSheet ? (
                <Table.Tr>
                  <Table.Td colSpan={9}>
                    <Text size="sm" c="dimmed" ta="center" py="lg">
                      No supplier sheet selected. Click "New Supplier Sheet" to create one.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ) : itemsQuery.isLoading ? (
                <Table.Tr>
                  <Table.Td colSpan={9}>
                    <Text size="sm" c="dimmed" ta="center" py="lg">
                      Loading supplier items...
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ) : items.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={9}>
                    <Text size="sm" c="dimmed" ta="center" py="lg">
                      No items in this supplier sheet yet.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ) : (
                items.map((it) => (
                  <Table.Tr key={it.id}>
                    <Table.Td>
                      <Text size="xs" fw={600}>
                        {it.supplier_sku || "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{it.supplier_product_name}</Text>
                    </Table.Td>
                    <Table.Td>
                      {it.product_sku ? (
                        <Text size="xs" fw={600} c="blue">
                          {it.product_sku}
                        </Text>
                      ) : (
                        <Button
                          size="compact-xs"
                          variant="light"
                          onClick={() => {
                            setPromoteTarget(it);
                            setPromoteSku(it.supplier_sku || "");
                            setPromoteName(it.supplier_product_name || "");
                            setPromoteBrand(
                              activeSheet.brand_id
                                ? brandMap.get(activeSheet.brand_id)?.brand_name || ""
                                : ""
                            );
                            setPromoteSalable(true);
                          }}
                        >
                          Add to Catalog
                        </Button>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={600}>
                        {it.cost_price !== null && it.cost_price !== undefined
                          ? `${activeSheet.currency || "SGD"} ${Number(it.cost_price).toFixed(2)}`
                          : "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">
                        {it.pack_size ? `${it.pack_size} / ${it.uom}` : it.uom || "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{it.moq ?? "-"}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{it.lead_time_days ?? "-"}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Tooltip label={it.status || "Inactive"}>
                        <Box component="span" style={{ display: "inline-flex", alignItems: "center" }}>
                          <IconCheck
                            size={16}
                            stroke={2}
                            color={
                              it.status === "Active"
                                ? "var(--mantine-color-green-6)"
                                : "var(--mantine-color-gray-5)"
                            }
                          />
                        </Box>
                      </Tooltip>
                    </Table.Td>
                    <Table.Td>
                      <SplitActionButton label="Edit" onClick={() => openEditItem(it)}>
                        <Menu.Item
                          color="red"
                          leftSection={<IconTrash size={14} />}
                          onClick={() => deleteItemMutation.mutate(it.id)}
                        >
                          Delete
                        </Menu.Item>
                      </SplitActionButton>
                    </Table.Td>
                  </Table.Tr>
                ))
              )}
            </Table.Tbody>
          </Table>
        </Box>
      </Stack>

      {/* Supplier Sheet Modal */}
      <Modal
        opened={sheetModalOpen}
        onClose={() => setSheetModalOpen(false)}
        title={editingSheet ? "Edit Supplier Sheet" : "New Supplier Sheet"}
        size="md"
        centered
      >
        <Stack gap="sm">
          <TextInput
            label="Sheet Name"
            placeholder="e.g. Company A — 2026 Price List"
            required
            value={sheetName}
            onChange={(e) => setSheetName(e.currentTarget.value)}
          />
          <Select
            label="Supplier"
            required
            searchable
            value={sheetSupplierId || null}
            onChange={(v) => {
              setSheetSupplierId(v || "");
              setSheetBrandId(null);
              setSheetAddressId(null);
            }}
            data={suppliers.map((s) => ({ value: s.id, label: s.supplier_name }))}
          />
          <SimpleGrid cols={2} spacing="sm">
            <Select
              label="Supplier Brand"
              clearable
              searchable
              value={sheetBrandId}
              onChange={setSheetBrandId}
              data={sheetBrandOptions}
            />
            <Select
              label="Currency"
              value={sheetCurrency}
              onChange={(v) => setSheetCurrency(v || "SGD")}
              data={["SGD", "MYR", "USD", "EUR", "CNY"]}
            />
          </SimpleGrid>
          <Select
            label="Supplier Origin Address"
            placeholder="Select Manufacture / Warehouse address"
            clearable
            searchable
            value={sheetAddressId}
            onChange={(val) => {
              setSheetAddressId(val);
              const addr = allAddresses.find((a) => a.id === val);
              if (addr && !sheetOrigin.trim()) {
                setSheetOrigin([addr.country, addr.location_name].filter(Boolean).join(" — "));
              }
            }}
            data={sheetAddressOptions}
          />
          <TextInput
            label="Origin (for Freight Calculation)"
            placeholder="e.g. Malaysia — Johor Bahru"
            value={sheetOrigin}
            onChange={(e) => setSheetOrigin(e.currentTarget.value)}
          />
          <Textarea
            label="Description"
            rows={2}
            value={sheetDescription}
            onChange={(e) => setSheetDescription(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setSheetModalOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={saveSheetMutation.isPending}
              disabled={!sheetName.trim() || !sheetSupplierId}
              onClick={() => saveSheetMutation.mutate()}
            >
              {editingSheet ? "Save Sheet" : "Create Sheet"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Supplier Item Modal */}
      <Modal
        opened={itemModalOpen}
        onClose={() => setItemModalOpen(false)}
        title={editingItem ? "Edit Supplier Item" : "Add Supplier Item"}
        size="md"
        centered
      >
        <Stack gap="sm">
          <SimpleGrid cols={2} spacing="sm">
            <TextInput
              label="Supplier SKU"
              required
              value={itemSupplierSku}
              onChange={(e) => setItemSupplierSku(e.currentTarget.value)}
            />
            <Select
              label="Status"
              value={itemStatus}
              onChange={(v) => setItemStatus(v || "Active")}
              data={["Active", "Dormant", "Delist"]}
            />
          </SimpleGrid>
          <TextInput
            label="Supplier Product Name"
            required
            value={itemSupplierName}
            onChange={(e) => setItemSupplierName(e.currentTarget.value)}
          />
          <Select
            label="Link to Catalog Product (Optional)"
            placeholder="Leave blank if not carried in Catalog Products yet"
            clearable
            searchable
            value={itemProductSku}
            onChange={setItemProductSku}
            data={catalogOptions}
          />
          <SimpleGrid cols={3} spacing="sm">
            <NumberInput
              label="Cost Price"
              decimalScale={2}
              value={itemCostPrice}
              onChange={setItemCostPrice}
            />
            <TextInput label="UOM" value={itemUom} onChange={(e) => setItemUom(e.currentTarget.value)} />
            <TextInput
              label="Pack Size"
              value={itemPackSize}
              onChange={(e) => setItemPackSize(e.currentTarget.value)}
            />
          </SimpleGrid>
          <SimpleGrid cols={2} spacing="sm">
            <NumberInput label="MOQ" value={itemMoq} onChange={setItemMoq} />
            <NumberInput
              label="Lead Time (Days)"
              value={itemLeadDays}
              onChange={setItemLeadDays}
            />
          </SimpleGrid>
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setItemModalOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={saveItemMutation.isPending}
              disabled={!itemSupplierSku.trim() && !itemSupplierName.trim()}
              onClick={() => saveItemMutation.mutate()}
            >
              {editingItem ? "Save Item" : "Add Item"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Promote Supplier Item to Catalog Products Modal */}
      <Modal
        opened={Boolean(promoteTarget)}
        onClose={() => setPromoteTarget(null)}
        title="Add to Catalog Products"
        size="sm"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            This creates an active entry in Catalog Products and links it to this supplier item.
          </Text>
          <TextInput
            label="Internal SKU"
            required
            value={promoteSku}
            onChange={(e) => setPromoteSku(e.currentTarget.value)}
          />
          <TextInput
            label="Product Name"
            required
            value={promoteName}
            onChange={(e) => setPromoteName(e.currentTarget.value)}
          />
          <TextInput
            label="Brand"
            value={promoteBrand}
            onChange={(e) => setPromoteBrand(e.currentTarget.value)}
          />
          <Switch
            label="Salable"
            checked={promoteSalable}
            onChange={(e) => setPromoteSalable(e.currentTarget.checked)}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setPromoteTarget(null)}>
              Cancel
            </Button>
            <Button
              loading={promoteMutation.isPending}
              disabled={!promoteSku.trim() || !promoteName.trim()}
              onClick={() => promoteMutation.mutate()}
            >
              Add & Link
            </Button>
          </Group>
        </Stack>
      </Modal>
    </PageContainer>
  );
}

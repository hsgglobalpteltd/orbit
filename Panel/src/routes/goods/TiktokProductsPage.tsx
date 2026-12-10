import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ActionIcon, Alert } from "@mantine/core";
import {
  Box,
  Button,
  Divider,
  Group,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  notifications,
} from "@/ui";
import { IconChevronDown, IconSearch, IconTrash } from "@tabler/icons-react";
import {
  fetchCatalogProducts,
  fetchTiktokShops,
  fetchTiktokSkuMappings,
  saveTiktokSkuMapping,
  type TiktokSkuMappingItem,
  type TiktokSkuMappingRecord,
} from "@/lib/api";
import { getPagePermission, getStoredUser } from "@/lib/session";
import { TablePaginationFooter } from "@/components/TablePaginationFooter";

type MappingTab = "all" | "unmapped" | "mapped";

export function TiktokProductsPage() {
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const canEdit = getPagePermission(currentUser, "/goods/tiktok-products") === "edit";

  const [activeTab, setActiveTab] = useState<MappingTab>("all");
  const [selectedShop, setSelectedShop] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSizeStr, setPageSizeStr] = useState<string>("15");
  const pageSize = Number(pageSizeStr) || 15;

  // View modal (for Mapped items)
  const [viewRow, setViewRow] = useState<TiktokSkuMappingRecord | null>(null);

  // Assign / Re-Assign SKU modal
  const [editingRow, setEditingRow] = useState<TiktokSkuMappingRecord | null>(null);
  const [mappedItems, setMappedItems] = useState<TiktokSkuMappingItem[]>([]);
  const [skuSearch, setSkuSearch] = useState("");

  const shopsQuery = useQuery({
    queryKey: ["tiktok", "shops"],
    queryFn: fetchTiktokShops,
  });

  const mappingsQuery = useQuery({
    queryKey: ["tiktok", "sku-mappings"],
    queryFn: fetchTiktokSkuMappings,
  });

  const catalogQuery = useQuery({
    queryKey: ["catalog-products", "all"],
    queryFn: fetchCatalogProducts,
    enabled: Boolean(editingRow),
  });

  const shopOptions = useMemo(() => {
    const base = [{ value: "all", label: "All TikTok Shops" }];
    const list = (shopsQuery.data?.shops || []).map((s) => ({
      value: s.id,
      label: s.name,
    }));
    return [...base, ...list];
  }, [shopsQuery.data]);

  const filteredMappings = useMemo(() => {
    let list = mappingsQuery.data?.mappings || [];
    if (selectedShop !== "all") {
      list = list.filter((m) => m.shop_id === selectedShop);
    }
    if (activeTab === "mapped") {
      list = list.filter((m) => m.is_assigned);
    } else if (activeTab === "unmapped") {
      list = list.filter((m) => !m.is_assigned);
    }
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((m) => {
        if (m.seller_sku.toLowerCase().includes(q)) return true;
        if (m.tiktok_product_name.toLowerCase().includes(q)) return true;
        if (m.shop_name.toLowerCase().includes(q)) return true;
        return m.items.some(
          (it) =>
            it.sku.toLowerCase().includes(q) || it.name.toLowerCase().includes(q)
        );
      });
    }
    return list;
  }, [mappingsQuery.data, selectedShop, activeTab, search]);

  const totalPages = Math.max(1, Math.ceil(filteredMappings.length / pageSize));
  const paginatedMappings = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredMappings.slice(start, start + pageSize);
  }, [filteredMappings, page, pageSize]);

  const catalogOptions = useMemo(() => {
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

  const openMapModal = (row: TiktokSkuMappingRecord) => {
    if (!canEdit) {
      notifications.show({
        color: "orange",
        title: "Read-Only Access",
        message: "You do not have permission to edit TikTok Product mappings.",
      });
      return;
    }
    setEditingRow(row);
    setMappedItems(
      row.items
        ? row.items.filter((it) => it.sku !== "FREE_ITEM")
        : []
    );
    setSkuSearch("");
  };

  const addCatalogSku = (sku: string | null) => {
    if (!sku) return;
    const prod = (catalogQuery.data?.products || []).find((p) => p.sku === sku);
    if (!prod) return;
    setMappedItems((prev) => {
      const idx = prev.findIndex((r) => r.sku === prod.sku);
      if (idx >= 0) {
        return prev.map((r, i) => (i === idx ? { ...r, qty: r.qty + 1 } : r));
      }
      return [...prev, { sku: prod.sku, name: prod.product_name, qty: 1 }];
    });
    setSkuSearch("");
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!editingRow) throw new Error("No SKU selected.");
      return saveTiktokSkuMapping({
        seller_sku: editingRow.seller_sku,
        tiktok_product_name: editingRow.tiktok_product_name,
        shop_id: editingRow.shop_id,
        shop_name: editingRow.shop_name,
        items: mappedItems,
        updated_by: currentUser?.name || "Admin",
      });
    },
    onSuccess: () => {
      notifications.show({
        color: "teal",
        title: "Mapping Saved",
        message: `Updated Catalog mapping for ${editingRow?.seller_sku}.`,
      });
      setEditingRow(null);
      queryClient.invalidateQueries({ queryKey: ["tiktok", "sku-mappings"] });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Failed to Save Mapping",
        message: err.message,
      });
    },
  });

  const setFreeItemMutation = useMutation({
    mutationFn: (row: TiktokSkuMappingRecord) =>
      saveTiktokSkuMapping({
        seller_sku: row.seller_sku,
        tiktok_product_name: row.tiktok_product_name,
        shop_id: row.shop_id,
        shop_name: row.shop_name,
        items: [{ sku: "FREE_ITEM", name: "Free Item", qty: 1 }],
        updated_by: currentUser?.name || "Admin",
      }),
    onSuccess: (_res, row) => {
      notifications.show({
        color: "teal",
        title: "Marked as Free Item",
        message: `${row.seller_sku} set as Free Item.`,
      });
      queryClient.invalidateQueries({ queryKey: ["tiktok", "sku-mappings"] });
    },
    onError: (err: Error) => {
      notifications.show({
        color: "red",
        title: "Failed to Update",
        message: err.message,
      });
    },
  });

  return (
    <Paper withBorder h="100%" style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* Top Header Bar */}
      <Group
        px="md"
        py="sm"
        justify="space-between"
        style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
      >
        <Box>
          <Text size="md" fw={700}>
            TikTok Products
          </Text>
          <Text size="xs" c="dimmed">
            Map TikTok Seller SKUs to actual Catalog SKUs and quantities.
          </Text>
        </Box>

        <Select
          aria-label="Filter by TikTok Shop"
          placeholder="All TikTok Shops"
          data={shopOptions}
          value={selectedShop}
          onChange={(val) => setSelectedShop(val || "all")}
          w={240}
          size="xs"
        />
      </Group>

      {/* Body */}
      <Stack flex={1} mih={0} p="md" gap="md">
        <Group justify="space-between" align="center" wrap="wrap">
          <Tabs
            value={activeTab}
            onChange={(val) => setActiveTab((val as MappingTab) || "all")}
          >
            <Tabs.List>
              <Tabs.Tab value="all">All</Tabs.Tab>
              <Tabs.Tab value="unmapped">Unmapped</Tabs.Tab>
              <Tabs.Tab value="mapped">Mapped</Tabs.Tab>
            </Tabs.List>
          </Tabs>

          <TextInput
            placeholder="Search Seller SKU, Product, Catalog SKU"
            leftSection={<IconSearch size={16} stroke={1.6} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            w={280}
          />
        </Group>

        {/* Table Container */}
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
            {mappingsQuery.isLoading ? (
              <Group justify="center" py="xl">
                <Loader size="sm" />
                <Text size="xs" c="dimmed">
                  Loading TikTok SKU mappings...
                </Text>
              </Group>
            ) : mappingsQuery.isError ? (
              <Box p="md">
                <Alert color="red" title="Failed to load TikTok Products">
                  {(mappingsQuery.error as Error)?.message || "Unknown error"}
                </Alert>
              </Box>
            ) : filteredMappings.length === 0 ? (
              <Text size="sm" c="dimmed" ta="center" py="xl">
                No TikTok Seller SKUs found in this view.
              </Text>
            ) : (
              <Table striped highlightOnHover stickyHeader verticalSpacing="xs" horizontalSpacing="sm">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>TikTok Product</Table.Th>
                    <Table.Th>Shop</Table.Th>
                    <Table.Th>Assign SKU</Table.Th>
                    <Table.Th ta="right">Action</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {paginatedMappings.map((row) => {
                    const isMapped = row.is_assigned && row.items.length > 0;
                    return (
                      <Table.Tr key={row.id}>
                        <Table.Td maw={320}>
                          <Text size="xs" fw={600} truncate>
                            {row.tiktok_product_name || "-"}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {row.seller_sku}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
                            {row.shop_name || row.shop_id || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          {row.items.length === 0 ? (
                            <Text size="xs" c="dimmed">
                              -
                            </Text>
                          ) : (
                            <Group gap={6} wrap="nowrap">
                              {row.items.slice(0, 4).map((it) => (
                                <Box
                                  key={it.sku}
                                  px={6}
                                  py={2}
                                  style={{
                                    border: "1px solid var(--mantine-color-default-border)",
                                    borderRadius: "var(--mantine-radius-sm)",
                                    backgroundColor: "var(--mantine-color-default-hover)",
                                    whiteSpace: "nowrap",
                                  }}
                                >
                                  <Text span size="11px" fw={600}>
                                    {it.sku === "FREE_ITEM"
                                      ? "Free Item"
                                      : `${it.sku} × ${it.qty}`}
                                  </Text>
                                </Box>
                              ))}
                              {row.items.length > 4 && (
                                <Text
                                  span
                                  size="11px"
                                  c="dimmed"
                                  fw={600}
                                  style={{ whiteSpace: "nowrap" }}
                                >
                                  (more)
                                </Text>
                              )}
                            </Group>
                          )}
                        </Table.Td>
                        <Table.Td>
                          <Group justify="flex-end" wrap="nowrap">
                            <Group gap={0} wrap="nowrap">
                              <Button
                                size="xs"
                                variant="default"
                                style={{
                                  borderTopRightRadius: 0,
                                  borderBottomRightRadius: 0,
                                  ...(!isMapped && !canEdit
                                    ? { opacity: 0.5, cursor: "not-allowed" }
                                    : {}),
                                }}
                                onClick={() => {
                                  if (isMapped) {
                                    setViewRow(row);
                                  } else {
                                    openMapModal(row);
                                  }
                                }}
                              >
                                {isMapped ? "View" : "Assign SKU"}
                              </Button>
                              <Menu position="bottom-end" withinPortal>
                                <Menu.Target>
                                  <ActionIcon
                                    size={30}
                                    variant="default"
                                    aria-label="Product actions"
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
                                  {isMapped ? (
                                    <Menu.Item
                                      style={
                                        !canEdit
                                          ? { opacity: 0.5, cursor: "not-allowed" }
                                          : undefined
                                      }
                                      onClick={() => openMapModal(row)}
                                    >
                                      Re-Assign SKU
                                    </Menu.Item>
                                  ) : (
                                    <Menu.Item
                                      style={
                                        !canEdit
                                          ? { opacity: 0.5, cursor: "not-allowed" }
                                          : undefined
                                      }
                                      onClick={() => {
                                        if (!canEdit) {
                                          notifications.show({
                                            color: "orange",
                                            title: "Read-Only Access",
                                            message:
                                              "You do not have permission to edit TikTok Product mappings.",
                                          });
                                          return;
                                        }
                                        setFreeItemMutation.mutate(row);
                                      }}
                                    >
                                      Set as Free Items
                                    </Menu.Item>
                                  )}
                                </Menu.Dropdown>
                              </Menu>
                            </Group>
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
            page={page}
            totalPages={totalPages}
            pageSize={pageSizeStr}
            onPageChange={setPage}
            onPageSizeChange={setPageSizeStr}
            totalCount={filteredMappings.length}
            countLabel="TikTok Products"
          />
        </Box>
      </Stack>

      {/* View Mapping Modal */}
      <Modal
        opened={Boolean(viewRow)}
        onClose={() => setViewRow(null)}
        title={`TikTok Product — ${viewRow?.seller_sku || ""}`}
        size="md"
        centered
      >
        {viewRow && (
          <Stack gap="sm">
            <Box>
              <Text size="xs" c="dimmed">
                TikTok Product Name
              </Text>
              <Text size="sm" fw={600}>
                {viewRow.tiktok_product_name || "-"}
              </Text>
            </Box>
            <Box>
              <Text size="xs" c="dimmed">
                Shop
              </Text>
              <Text size="sm" fw={600}>
                {viewRow.shop_name || viewRow.shop_id || "-"}
              </Text>
            </Box>
            <Divider label="Assigned Catalog SKU(s)" labelPosition="left" />
            <Stack gap="xs">
              {viewRow.items.map((it) => (
                <Paper key={it.sku} withBorder p="xs" radius="sm">
                  <Group justify="space-between" wrap="nowrap">
                    <Box>
                      <Text size="xs" fw={700}>
                        {it.sku === "FREE_ITEM" ? "Free Item" : it.sku}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {it.name}
                      </Text>
                    </Box>
                    <Text size="xs" fw={700}>
                      × {it.qty}
                    </Text>
                  </Group>
                </Paper>
              ))}
            </Stack>
          </Stack>
        )}
      </Modal>

      {/* Assign / Re-Assign SKU Modal */}
      <Modal
        opened={Boolean(editingRow)}
        onClose={() => setEditingRow(null)}
        title={`Assign SKU — ${editingRow?.seller_sku || ""}`}
        size="lg"
        centered
      >
        {editingRow && (
          <Stack gap="sm">
            <Box>
              <Text size="xs" c="dimmed">
                {editingRow.shop_name} · {editingRow.tiktok_product_name}
              </Text>
            </Box>

            <Divider label="Catalog SKU Mapping" labelPosition="left" />

            <Select
              label="Search & Add Catalog SKU"
              placeholder="Type Catalog SKU or product name..."
              searchable
              clearable
              searchValue={skuSearch}
              onSearchChange={setSkuSearch}
              data={catalogOptions}
              value={null}
              onChange={(val) => addCatalogSku(val)}
              size="xs"
              nothingFoundMessage={
                catalogQuery.isLoading ? "Loading catalog..." : "No matching catalog SKU"
              }
            />

            {mappedItems.length === 0 ? (
              <Text size="xs" c="dimmed">
                No Catalog SKUs assigned yet. Search and select above.
              </Text>
            ) : (
              <Stack gap="xs">
                {mappedItems.map((it, idx) => (
                  <Group key={it.sku} justify="space-between" wrap="nowrap">
                    <Box style={{ minWidth: 0, flex: 1 }}>
                      <Text size="xs" fw={600} truncate>
                        {it.name}
                      </Text>
                      <Text size="xs" c="dimmed">
                        SKU: {it.sku}
                      </Text>
                    </Box>
                    <Group gap="xs" wrap="nowrap">
                      <NumberInput
                        value={it.qty}
                        min={1}
                        max={999}
                        w={80}
                        size="xs"
                        onChange={(val) => {
                          const qty = Math.max(1, Number(val || 1));
                          setMappedItems((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, qty } : row))
                          );
                        }}
                      />
                      <Button
                        size="xs"
                        variant="subtle"
                        color="red"
                        leftSection={<IconTrash size={14} />}
                        onClick={() =>
                          setMappedItems((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        Remove
                      </Button>
                    </Group>
                  </Group>
                ))}
              </Stack>
            )}

            <Group justify="flex-end" mt="xs">
              <Button variant="default" size="xs" onClick={() => setEditingRow(null)}>
                Cancel
              </Button>
              <Button
                size="xs"
                loading={saveMutation.isPending}
                onClick={() => saveMutation.mutate()}
              >
                Save Mapping
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Paper>
  );
}

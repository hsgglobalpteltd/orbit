import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { IconSearch } from "@tabler/icons-react";
import { PageContainer } from "../../../../shared/components/PageContainer";
import {
  EXPIRY_WINDOW_OPTIONS,
  formatExpiryMonth,
  getExpiryDaysLeft,
  matchesExpiryWindow,
  type ExpiryWindowFilter,
} from "../../../../shared/lib/warehouseUtils";
import {
  fetchWarehouseInventory,
  fetchWarehouseLocations,
  formatCtnEa,
  formatEpochDate,
  getSgTodayIso,
  type WarehouseInventoryItem,
} from "@/lib/warehouseApi";
import {
  Box,
  Center,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from "@/ui";

export function WarehouseInventoryPage() {
  const [selectedDate, setSelectedDate] = useState<string>(getSgTodayIso);
  const [warehouseId, setWarehouseId] = useState<string>("ALL");
  const [brandFilter, setBrandFilter] = useState<string>("ALL");
  const [qtyFilter, setQtyFilter] = useState<string>("ALL");
  const [expiryFilter, setExpiryFilter] = useState<ExpiryWindowFilter>("ALL");
  const [search, setSearch] = useState<string>("");

  const { data: locData } = useQuery({
    queryKey: ["warehouse-locations"],
    queryFn: () => fetchWarehouseLocations(),
  });

  const warehouseOptions = useMemo(
    () => [
      { value: "ALL", label: "All Warehouses" },
      ...(locData?.locations ?? [])
        .filter((l) => l.is_active !== false)
        .map((l) => ({
          value: l.id,
          label: `${l.name}${l.channels?.length ? ` (${l.channels.join(", ")})` : ""}`,
        })),
    ],
    [locData]
  );

  const { data, isLoading } = useQuery({
    queryKey: ["warehouse-inventory", selectedDate, warehouseId],
    queryFn: () => fetchWarehouseInventory(selectedDate, warehouseId),
  });

  const items = data?.items ?? [];

  const brandOptions = useMemo(() => {
    const set = new Set<string>();
    for (const item of items) {
      set.add(item.brand || "Unbranded");
    }
    return [
      { value: "ALL", label: "All Brands" },
      ...Array.from(set)
        .sort((a, b) => a.localeCompare(b))
        .map((b) => ({ value: b, label: b })),
    ];
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const threshold = qtyFilter === "ALL" ? null : Number(qtyFilter);

    return items.filter((item) => {
      if (brandFilter !== "ALL" && (item.brand || "Unbranded") !== brandFilter) {
        return false;
      }
      if (threshold !== null) {
        const ctn = item.available_qty_ea / Math.max(1, item.pack_qty || 1);
        if (ctn >= threshold) return false;
      }
      if (expiryFilter !== "ALL") {
        const batches = item.expiry_batches || [];
        const hasMatch = batches.some(
          (b) => b.qty_remaining_ea > 0 && matchesExpiryWindow(b.expiry_month, expiryFilter)
        );
        if (!hasMatch) return false;
      }
      if (q) {
        const hay = `${item.sku} ${item.product_name} ${item.brand} ${item.single_barcode} ${item.carton_barcode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, brandFilter, qtyFilter, expiryFilter, search]);

  const groupedByBrand = useMemo(() => {
    const map = new Map<string, WarehouseInventoryItem[]>();
    for (const item of filteredItems) {
      const b = item.brand || "Unbranded";
      const list = map.get(b) || [];
      list.push(item);
      map.set(b, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([brandName, brandItems]) => ({ brandName, items: brandItems }));
  }, [filteredItems]);

  const lastUpdatedText = data?.last_updated_at
    ? `Snapshot updated ${formatEpochDate(data.last_updated_at, true)}`
    : "Active catalog products (all quantities currently 0)";

  return (
    <PageContainer
      title="Inventory"
      subtitle={lastUpdatedText}
    >
      <Stack gap="sm" flex={1} mih={0}>
        <Group gap="sm" align="flex-end" wrap="wrap">
          <Select
            label="Warehouse"
            size="xs"
            w={220}
            data={warehouseOptions}
            value={warehouseId}
            onChange={(v) => setWarehouseId(v || "ALL")}
          />
          <TextInput
            label="Stock by Date"
            type="date"
            size="xs"
            w={160}
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.currentTarget.value || getSgTodayIso())}
          />
          <Select
            label="Brand"
            size="xs"
            w={200}
            data={brandOptions}
            value={brandFilter}
            onChange={(v) => setBrandFilter(v || "ALL")}
            searchable
          />
          <Select
            label="Low Stock Filter"
            size="xs"
            w={135}
            value={qtyFilter}
            onChange={(v) => setQtyFilter(v || "ALL")}
            data={[
              { label: "All", value: "ALL" },
              { label: "< 30 CTN", value: "30" },
              { label: "< 50 CTN", value: "50" },
              { label: "< 100 CTN", value: "100" },
            ]}
          />
          <Select
            label="Expiry Filter"
            size="xs"
            w={125}
            value={expiryFilter}
            onChange={(v) => setExpiryFilter((v as ExpiryWindowFilter) || "ALL")}
            data={EXPIRY_WINDOW_OPTIONS}
          />
          <TextInput
            label="Search Product"
            placeholder="SKU, product name, barcode..."
            size="xs"
            w={260}
            leftSection={<IconSearch size={14} stroke={1.7} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
        </Group>

        <ScrollArea flex={1} mih={0}>
          {isLoading ? (
            <Center h={260}>
              <Loader size="sm" />
            </Center>
          ) : groupedByBrand.length === 0 ? (
            <Center h={220}>
              <Text size="sm" c="dimmed">
                No matching active catalog products found.
              </Text>
            </Center>
          ) : (
            <SimpleGrid cols={{ base: 1, xl: 2 }} spacing="md" pb="md">
              {groupedByBrand.map(({ brandName, items: brandItems }) => (
                <Paper
                  key={brandName}
                  withBorder
                  radius="md"
                  p="sm"
                  style={{ display: "flex", flexDirection: "column", gap: 8 }}
                >
                  <Group
                    justify="space-between"
                    pb={6}
                    style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
                  >
                    <Text size="xs" fw={700} tt="uppercase">
                      {brandName}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {brandItems.length} {brandItems.length === 1 ? "Product" : "Products"}
                    </Text>
                  </Group>

                  <Table striped highlightOnHover verticalSpacing={6} horizontalSpacing="xs">
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th w={115}>
                          <Text size="xs" fw={600} c="dimmed">
                            SKU
                          </Text>
                        </Table.Th>
                        <Table.Th>
                          <Text size="xs" fw={600} c="dimmed">
                            Product Name
                          </Text>
                        </Table.Th>
                        <Table.Th ta="right">
                          <Text size="xs" fw={600} c="dimmed">
                            Available
                          </Text>
                        </Table.Th>
                        <Table.Th ta="right">
                          <Text size="xs" fw={600} c="dimmed">
                            Hold / Quar.
                          </Text>
                        </Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {brandItems.map((item) => {
                        const availText = formatCtnEa(item.available_qty_ea, item.pack_qty);
                        const holdText =
                          item.on_hold_qty_ea > 0
                            ? `H: ${formatCtnEa(item.on_hold_qty_ea, item.pack_qty)}`
                            : "";
                        const quarText =
                          item.quarantine_qty_ea > 0
                            ? `Q: ${formatCtnEa(item.quarantine_qty_ea, item.pack_qty)}`
                            : "";
                        const extraText = [holdText, quarText].filter(Boolean).join(" · ") || "-";
                        const visibleBatches = (item.expiry_batches || []).filter(
                          (b) =>
                            b.qty_remaining_ea > 0 &&
                            (expiryFilter === "ALL" ||
                              matchesExpiryWindow(b.expiry_month, expiryFilter))
                        );
                        const earliestDays = visibleBatches[0]
                          ? getExpiryDaysLeft(visibleBatches[0].expiry_month)
                          : null;
                        const expiryColor =
                          earliestDays !== null && earliestDays <= 31
                            ? "red"
                            : earliestDays !== null && earliestDays <= 92
                              ? "orange"
                              : "dimmed";

                        return (
                          <Table.Tr key={item.sku}>
                            <Table.Td w={115}>
                              <Text size="xs" c="dimmed" fw={500} truncate maw={110} title={item.sku}>
                                {item.sku}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" fw={500} lineClamp={1} title={item.product_name}>
                                {item.product_name}
                              </Text>
                              {visibleBatches.length > 0 && (
                                <Text size="11px" c={expiryColor} lineClamp={1}>
                                  {visibleBatches
                                    .slice(0, 3)
                                    .map(
                                      (b) =>
                                        `Exp ${formatExpiryMonth(b.expiry_month, true)} · ${b.qty_remaining_ea} EA`
                                    )
                                    .join("  |  ")}
                                  {visibleBatches.length > 3 ? ` +${visibleBatches.length - 3} more` : ""}
                                </Text>
                              )}
                            </Table.Td>
                            <Table.Td ta="right">
                              <Text
                                size="xs"
                                fw={item.available_qty_ea > 0 ? 600 : 400}
                                c={item.available_qty_ea > 0 ? undefined : "dimmed"}
                                style={{ fontVariantNumeric: "tabular-nums" }}
                              >
                                {availText}
                              </Text>
                            </Table.Td>
                            <Table.Td ta="right">
                              <Text
                                size="xs"
                                c="dimmed"
                                style={{ fontVariantNumeric: "tabular-nums" }}
                              >
                                {extraText}
                              </Text>
                            </Table.Td>
                          </Table.Tr>
                        );
                      })}
                    </Table.Tbody>
                  </Table>
                </Paper>
              ))}
            </SimpleGrid>
          )}
        </ScrollArea>
      </Stack>
    </PageContainer>
  );
}

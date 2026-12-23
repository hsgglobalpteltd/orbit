import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { IconSearch } from "@tabler/icons-react";
import {
  Box,
  Center,
  Group,
  Loader,
  Modal,
  Paper,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from "@/ui";
import { PageContainer } from "../../../../shared/components/PageContainer";
import {
  fetchConsignmentInventory,
  fetchConsignmentLedger,
  fetchSuppliers,
  type ConsignmentInventoryRecord,
} from "@/lib/api";

export function ConsignmentStockPanel() {
  const [search, setSearch] = useState("");
  const [filterSupplierId, setFilterSupplierId] = useState<string | null>(null);
  const [ledgerTarget, setLedgerTarget] = useState<ConsignmentInventoryRecord | null>(null);

  const inventoryQuery = useQuery({
    queryKey: ["consignment-inventory"],
    queryFn: () => fetchConsignmentInventory(),
  });
  const suppliersQuery = useQuery({
    queryKey: ["suppliers-all"],
    queryFn: fetchSuppliers,
  });
  const ledgerQuery = useQuery({
    queryKey: [
      "consignment-ledger",
      ledgerTarget?.buyer_id,
      ledgerTarget?.outlet_id,
      ledgerTarget?.sku,
    ],
    queryFn: () =>
      fetchConsignmentLedger({
        buyer_id: ledgerTarget?.buyer_id,
        outlet_id: ledgerTarget?.outlet_id,
        sku: ledgerTarget?.sku,
      }),
    enabled: Boolean(ledgerTarget),
  });

  const supplierOptions = useMemo(
    () => [
      { value: "HSG", label: "HSG GLOBAL" },
      ...(suppliersQuery.data?.suppliers || [])
        .filter((s) => s.on_consignment)
        .map((s) => ({ value: s.id, label: s.supplier_name })),
    ],
    [suppliersQuery.data]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (inventoryQuery.data?.inventory || []).filter((r) => {
      if (filterSupplierId && r.supplier_id !== filterSupplierId) return false;
      if (q) {
        const hay = `${r.outlet_name} ${r.delivery_address || ""} ${r.buyer_name} ${r.supplier_name || ""} ${r.sku} ${r.product_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [inventoryQuery.data, filterSupplierId, search]);

  const storeGroups = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        buyer_name: string;
        outlet_name: string;
        delivery_address: string;
        items: ConsignmentInventoryRecord[];
      }
    >();
    const sorted = [...filtered].sort((a, b) =>
      `${a.buyer_name}-${a.outlet_name}-${a.sku}`.localeCompare(
        `${b.buyer_name}-${b.outlet_name}-${b.sku}`
      )
    );
    for (const r of sorted) {
      const key = `${r.buyer_id}__${r.outlet_id || r.outlet_name || "DEFAULT"}`;
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          buyer_name: r.buyer_name || "",
          outlet_name: r.outlet_name || "-",
          delivery_address: r.delivery_address || "",
          items: [],
        };
        map.set(key, group);
      }
      group.items.push(r);
    }
    return Array.from(map.values());
  }, [filtered]);

  return (
    <>
      <Group gap="sm" mb="sm">
        <TextInput
          flex={1}
          placeholder="Search outlet, address, buyer, supplier, SKU..."
          leftSection={<IconSearch size={15} />}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
        />
        <Select
          w={240}
          clearable
          placeholder="Filter by Supplier"
          data={supplierOptions}
          value={filterSupplierId}
          onChange={(v) => setFilterSupplierId(v)}
        />
      </Group>

      <Box flex={1} mih={0} style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
        {inventoryQuery.isLoading ? (
          <Center flex={1}>
            <Loader size="sm" />
          </Center>
        ) : storeGroups.length === 0 ? (
          <Center flex={1}>
            <Text size="sm" c="dimmed">
              No consignment stock in any outlet yet.
            </Text>
          </Center>
        ) : (
          <ScrollArea flex={1} mih={0}>
            <SimpleGrid cols={{ base: 1, md: 2, lg: 3 }} spacing="sm">
              {storeGroups.map((store) => (
                <Paper
                  key={store.key}
                  withBorder
                  radius="md"
                  p="sm"
                  style={{ display: "flex", flexDirection: "column" }}
                >
                  <Box
                    pb="xs"
                    mb="xs"
                    style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
                  >
                    <Text size="sm" fw={700} truncate>
                      {store.outlet_name}
                    </Text>
                    <Text size="xs" c="dimmed" truncate>
                      {store.buyer_name}
                    </Text>
                  </Box>
                  <Stack gap={6}>
                    {store.items.map((r) => (
                      <Group
                        key={r.id}
                        justify="space-between"
                        align="center"
                        wrap="nowrap"
                        gap="xs"
                        py={4}
                        style={{
                          borderBottom: "1px solid var(--mantine-color-default-border)",
                          cursor: "pointer",
                        }}
                        onClick={() => setLedgerTarget(r)}
                      >
                        <Box miw={0} flex={1}>
                          <Text size="xs" ff="monospace" fw={700} truncate>
                            {r.sku}
                          </Text>
                          <Text size="xs" c="dimmed" truncate>
                            {r.product_name}
                          </Text>
                        </Box>
                        <Text
                          size="xs"
                          fw={700}
                          style={{ flexShrink: 0, fontVariantNumeric: "tabular-nums" }}
                        >
                          {r.balance_qty}
                        </Text>
                      </Group>
                    ))}
                  </Stack>
                </Paper>
              ))}
            </SimpleGrid>
          </ScrollArea>
        )}
      </Box>

      {/* Stock In / Out Ledger Modal */}
      <Modal
        opened={Boolean(ledgerTarget)}
        onClose={() => setLedgerTarget(null)}
        title={`Stock In / Out Ledger — ${ledgerTarget?.sku || ""} (${ledgerTarget?.outlet_name || ""})`}
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Table striped verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Type</Table.Th>
                <Table.Th>Ref Doc</Table.Th>
                <Table.Th ta="right">Qty Change</Table.Th>
                <Table.Th ta="right">Balance</Table.Th>
                <Table.Th>By</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(ledgerQuery.data?.ledger || []).map((l) => (
                <Table.Tr key={l.id}>
                  <Table.Td>
                    <Text size="xs" fw={600}>
                      {l.ref_type || l.doc_type}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" ff="monospace">
                      {l.ref_doc || l.doc_number}
                    </Text>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Text
                      size="xs"
                      fw={700}
                      c={l.qty_change >= 0 ? "green.7" : "red.7"}
                      style={{ fontVariantNumeric: "tabular-nums" }}
                    >
                      {l.qty_change >= 0 ? `+${l.qty_change}` : l.qty_change}
                    </Text>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Text size="xs" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                      {l.balance_after}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" c="dimmed">
                      {l.action_by || l.created_by || "-"}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Stack>
      </Modal>
    </>
  );
}

export function ConsignmentStockPage() {
  return (
    <PageContainer
      title="Stock In Outlet"
      subtitle="Consignment inventory grouped by Outlet / Address with Stock In / Out ledger."
    >
      <ConsignmentStockPanel />
    </PageContainer>
  );
}

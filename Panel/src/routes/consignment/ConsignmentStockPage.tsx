import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { IconSearch } from "@tabler/icons-react";
import { Button, Group, Modal, Select, Stack, Table, Text, TextInput } from "@/ui";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { DataTable } from "../../../../shared/components/DataTable";
import {
  fetchConsignmentInventory,
  fetchConsignmentLedger,
  fetchSuppliers,
  type ConsignmentInventoryRecord,
} from "@/lib/api";

export function ConsignmentStockPanel() {
  const [search, setSearch] = useState("");
  const [filterSupplierId, setFilterSupplierId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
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

  const sorted = useMemo(
    () =>
      [...filtered].sort((a, b) =>
        `${a.buyer_name}-${a.outlet_name}-${a.sku}`.localeCompare(
          `${b.buyer_name}-${b.outlet_name}-${b.sku}`
        )
      ),
    [filtered]
  );

  const paginated = useMemo(
    () => sorted.slice((page - 1) * pageSize, page * pageSize),
    [sorted, page, pageSize]
  );

  return (
    <>
      <Group gap="sm" mb="sm">
        <TextInput
          flex={1}
          placeholder="Search outlet, address, buyer, supplier, SKU..."
          leftSection={<IconSearch size={15} />}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            setPage(1);
          }}
        />
        <Select
          w={240}
          clearable
          placeholder="Filter by Supplier"
          data={supplierOptions}
          value={filterSupplierId}
          onChange={(v) => {
            setFilterSupplierId(v);
            setPage(1);
          }}
        />
      </Group>

      <DataTable
        loading={inventoryQuery.isLoading}
        empty={paginated.length === 0}
        emptyText="No consignment stock in any outlet yet."
        pagination={{
          page,
          totalPages: Math.max(1, Math.ceil(sorted.length / pageSize)),
          pageSize: String(pageSize),
          onPageChange: setPage,
          onPageSizeChange: (v) => {
            setPageSize(Number(v) || 15);
            setPage(1);
          },
          totalCount: sorted.length,
          countLabel: "items",
        }}
        header={
          <Table.Tr>
            <Table.Th w={180}>Outlet / Address</Table.Th>
            <Table.Th w={160}>Buyer</Table.Th>
            <Table.Th w={150}>Supplier</Table.Th>
            <Table.Th w={105}>SKU</Table.Th>
            <Table.Th>Product Name</Table.Th>
            <Table.Th w={85} ta="right">
              Delivered
            </Table.Th>
            <Table.Th w={85} ta="right">
              Returned
            </Table.Th>
            <Table.Th w={85} ta="right">
              Scan Sold
            </Table.Th>
            <Table.Th w={85} ta="right">
              Balance
            </Table.Th>
            <Table.Th w={95}>Action</Table.Th>
          </Table.Tr>
        }
      >
        {paginated.map((r) => (
          <Table.Tr key={r.id}>
            <Table.Td>
              <Text size="xs" fw={600} truncate>
                {r.outlet_name || "-"}
              </Text>
              {r.delivery_address && (
                <Text size="11px" c="dimmed" truncate>
                  {r.delivery_address}
                </Text>
              )}
            </Table.Td>
            <Table.Td>
              <Text size="xs" truncate>
                {r.buyer_name}
              </Text>
            </Table.Td>
            <Table.Td>
              <Text size="xs" truncate>
                {r.supplier_name || "HSG GLOBAL"}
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
              <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                {r.delivered_qty}
              </Text>
            </Table.Td>
            <Table.Td ta="right">
              <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                {r.returned_qty}
              </Text>
            </Table.Td>
            <Table.Td ta="right">
              <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                {r.sold_qty}
              </Text>
            </Table.Td>
            <Table.Td ta="right">
              <Text size="xs" fw={700} style={{ fontVariantNumeric: "tabular-nums" }}>
                {r.balance_qty}
              </Text>
            </Table.Td>
            <Table.Td>
              <Button size="xs" variant="default" onClick={() => setLedgerTarget(r)}>
                Ledger
              </Button>
            </Table.Td>
          </Table.Tr>
        ))}
      </DataTable>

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

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import {
  fetchDisposeRecords,
  fetchWarehouseInventory,
  fetchWarehouseLocations,
  formatCtnEa,
  formatEpochDate,
} from "@/lib/warehouseApi";
import {
  Center,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
} from "@/ui";

export function WarehouseDisposeRecordPage() {
  const [warehouseId, setWarehouseId] = useState<string>("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");

  const { data: locData } = useQuery({
    queryKey: ["warehouse-locations"],
    queryFn: () => fetchWarehouseLocations(),
  });

  const warehouseOptions = useMemo(
    () => [
      { value: "ALL", label: "All Warehouses" },
      ...(locData?.locations ?? []).map((l) => ({ value: l.id, label: l.name })),
    ],
    [locData]
  );

  const { data: invData } = useQuery({
    queryKey: ["warehouse-inventory", "", "ALL"],
    queryFn: () => fetchWarehouseInventory(undefined, "ALL"),
  });

  const { data, isLoading } = useQuery({
    queryKey: ["warehouse-dispose-records", warehouseId],
    queryFn: () => fetchDisposeRecords(warehouseId),
  });

  const catalogMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const item of invData?.items ?? []) {
      m.set(item.sku, item.pack_qty || 1);
    }
    return m;
  }, [invData]);

  const records = data?.records ?? [];
  const pSize = Number(pageSize) || 15;
  const totalPages = Math.max(1, Math.ceil(records.length / pSize));
  const paged = records.slice((page - 1) * pSize, page * pSize);

  return (
    <PageContainer
      title="Dispose Record"
      subtitle="Stock disposed from Available Warehouse Stock or GRTN Quarantine"
    >
      <Stack gap="sm" flex={1} mih={0}>
        <Group gap="sm">
          <Select
            label="Warehouse"
            size="xs"
            w={200}
            data={warehouseOptions}
            value={warehouseId}
            onChange={(v) => {
              setWarehouseId(v || "ALL");
              setPage(1);
            }}
          />
        </Group>
        <Paper
          withBorder
          radius="md"
          flex={1}
          mih={0}
          style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
        >
          <ScrollArea flex={1}>
            {isLoading ? (
              <Center h={220}>
                <Loader size="sm" />
              </Center>
            ) : (
              <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>Dispose No.</Table.Th>
                    <Table.Th>Date</Table.Th>
                    <Table.Th>Warehouse</Table.Th>
                    <Table.Th>Source</Table.Th>
                    <Table.Th>SKU</Table.Th>
                    <Table.Th>Product</Table.Th>
                    <Table.Th ta="right">Qty (EA)</Table.Th>
                    <Table.Th ta="right">Carton Equiv.</Table.Th>
                    <Table.Th>Reason</Table.Th>
                    <Table.Th>Remark</Table.Th>
                    <Table.Th>By</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {paged.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={11}>
                        <Text size="xs" c="dimmed" ta="center" py="lg">
                          No dispose records found.
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    paged.map((r) => {
                      const pack = catalogMap.get(r.sku) || 1;
                      const sourceLabel =
                        r.source_bucket === "QUARANTINE"
                          ? `GRTN Quarantine${r.source_doc_no ? ` (${r.source_doc_no})` : ""}`
                          : "Warehouse Stock";
                      return (
                        <Table.Tr key={r.id}>
                          <Table.Td>
                            <Text size="xs" fw={600}>
                              {r.dispose_no}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c="dimmed">
                              {formatEpochDate(r.disposed_at, true)}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" fw={500}>
                              {r.warehouse_name || r.warehouse_id || "Warehouse A"}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c={r.source_bucket === "QUARANTINE" ? "orange" : undefined}>
                              {sourceLabel}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{r.sku}</Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" lineClamp={1}>
                              {r.product_name || "-"}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                              {r.qty_ea} EA
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" c="dimmed" style={{ fontVariantNumeric: "tabular-nums" }}>
                              {formatCtnEa(r.qty_ea, pack)}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{r.reason}</Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c="dimmed" lineClamp={1}>
                              {r.remark || "-"}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c="dimmed">
                              {r.created_by || "-"}
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      );
                    })
                  )}
                </Table.Tbody>
              </Table>
            )}
          </ScrollArea>
          <TablePaginationFooter
            page={page}
            totalPages={totalPages}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={setPageSize}
            totalCount={records.length}
            countLabel="records"
          />
        </Paper>
      </Stack>
    </PageContainer>
  );
}

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { IconSearch } from "@tabler/icons-react";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import {
  EXPIRY_WINDOW_OPTIONS,
  formatExpiryMonth,
  type ExpiryWindowFilter,
} from "../../../../shared/lib/warehouseUtils";
import {
  fetchWarehouseFifo,
  fetchWarehouseLocations,
  formatCtnEa,
  formatEpochDate,
} from "@/lib/warehouseApi";
import {
  Box,
  Center,
  Group,
  Loader,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
} from "@/ui";

export function WarehouseFifoPage() {
  const [warehouseId, setWarehouseId] = useState<string>("ALL");
  const [expiryWindow, setExpiryWindow] = useState<ExpiryWindowFilter>("ALL");
  const [search, setSearch] = useState<string>("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("30");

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
    queryKey: ["warehouse-fifo", warehouseId, expiryWindow, search],
    queryFn: () =>
      fetchWarehouseFifo({
        warehouse_id: warehouseId,
        window: expiryWindow,
        search,
      }),
  });

  const records = data?.records ?? [];
  const pSize = Number(pageSize) || 30;
  const totalPages = Math.max(1, Math.ceil(records.length / pSize));
  const paged = records.slice((page - 1) * pSize, page * pSize);

  return (
    <PageContainer
      title="FIFO / Expiry Batches"
      subtitle="Active stock batches sorted earliest expiry first — outbound movements automatically deduct earliest expiry"
    >
      <Stack gap="sm" flex={1} mih={0}>
        <Group gap="sm" align="flex-end" wrap="wrap">
          <Select
            label="Warehouse"
            size="xs"
            w={220}
            data={warehouseOptions}
            value={warehouseId}
            onChange={(v) => {
              setWarehouseId(v || "ALL");
              setPage(1);
            }}
          />
          <Box>
            <Text size="xs" fw={500} mb={4}>
              Expiry Window
            </Text>
            <SegmentedControl
              size="xs"
              value={expiryWindow}
              onChange={(v) => {
                setExpiryWindow((v as ExpiryWindowFilter) || "ALL");
                setPage(1);
              }}
              data={EXPIRY_WINDOW_OPTIONS}
            />
          </Box>
          <TextInput
            label="Search Batch"
            placeholder="SKU, product, brand, source doc..."
            size="xs"
            w={260}
            leftSection={<IconSearch size={14} stroke={1.7} />}
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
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
              <Center h={240}>
                <Loader size="sm" />
              </Center>
            ) : (
              <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>Expiry (Days Left)</Table.Th>
                    <Table.Th>Warehouse</Table.Th>
                    <Table.Th>SKU</Table.Th>
                    <Table.Th>Product Name</Table.Th>
                    <Table.Th>Source Doc</Table.Th>
                    <Table.Th ta="right">In Qty</Table.Th>
                    <Table.Th ta="right">Remaining Balance</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {paged.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={7}>
                        <Text size="xs" c="dimmed" ta="center" py="lg">
                          No active expiry batches found for the selected filters.
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    paged.map((row) => {
                      const days = row.days_left;
                      const urgencyColor =
                        days === null
                          ? "dimmed"
                          : days <= 31
                            ? "red"
                            : days <= 92
                              ? "orange"
                              : days <= 184
                                ? "yellow.8"
                                : undefined;
                      const daysText =
                        days === null
                          ? "-"
                          : days < 0
                            ? `Expired (${Math.abs(days)}d ago)`
                            : `${days}d left`;

                      return (
                        <Table.Tr key={row.id}>
                          <Table.Td>
                            <Stack gap={0}>
                              <Text size="xs" fw={600} c={urgencyColor}>
                                {formatExpiryMonth(row.expiry_month)}
                              </Text>
                              <Text size="11px" c={urgencyColor || "dimmed"}>
                                {daysText}
                              </Text>
                            </Stack>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{row.warehouse_name || row.warehouse_id}</Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" fw={500} c="dimmed">
                              {row.sku}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" fw={500} lineClamp={1} title={row.product_name}>
                              {row.product_name}
                            </Text>
                            <Text size="11px" c="dimmed">
                              {row.brand}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Stack gap={0}>
                              <Text size="xs" fw={500}>
                                {row.source_doc_no || row.source_type}
                              </Text>
                              <Text size="11px" c="dimmed">
                                {row.source_type} · {formatEpochDate(row.received_at)}
                              </Text>
                            </Stack>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" c="dimmed" style={{ fontVariantNumeric: "tabular-nums" }}>
                              {row.qty_in_ea} EA
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Stack gap={0} align="flex-end">
                              <Text size="xs" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                                {row.qty_remaining_ea} EA
                              </Text>
                              <Text size="11px" c="dimmed" style={{ fontVariantNumeric: "tabular-nums" }}>
                                {formatCtnEa(row.qty_remaining_ea, row.pack_qty || 1)}
                              </Text>
                            </Stack>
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
            countLabel="batches"
          />
        </Paper>
      </Stack>
    </PageContainer>
  );
}

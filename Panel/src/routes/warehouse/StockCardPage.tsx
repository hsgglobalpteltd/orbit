import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import {
  fetchStockCard,
  fetchWarehouseInventory,
  fetchWarehouseLocations,
  formatEpochDate,
  getSgTodayIso,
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
  Tabs,
  Text,
  TextInput,
} from "@/ui";

function getMonthStartIso(): string {
  const today = getSgTodayIso();
  return `${today.slice(0, 7)}-01`;
}

export function WarehouseStockCardPage() {
  const [activeTab, setActiveTab] = useState<"summary" | "history">("summary");
  const [warehouseId, setWarehouseId] = useState<string>("ALL");
  const [selectedSku, setSelectedSku] = useState<string>("");
  const [docType, setDocType] = useState<string>("");
  const [fromDate, setFromDate] = useState<string>(getMonthStartIso);
  const [toDate, setToDate] = useState<string>(getSgTodayIso);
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
    queryKey: ["warehouse-stock-card", selectedSku, docType, warehouseId, fromDate, toDate],
    queryFn: () =>
      fetchStockCard({
        sku: selectedSku || undefined,
        doc_type: docType || undefined,
        warehouse_id: warehouseId,
        from: fromDate || undefined,
        to: toDate || undefined,
      }),
  });

  const skuOptions = useMemo(
    () => [
      { value: "", label: "All Registered Products" },
      ...(invData?.items ?? []).map((p) => ({
        value: p.sku,
        label: `${p.sku} — ${p.product_name}`,
      })),
    ],
    [invData]
  );

  const summaryRows = data?.summary ?? [];
  const historyRows = data?.records ?? [];
  const activeRows = activeTab === "summary" ? summaryRows : historyRows;

  const pSize = Number(pageSize) || 15;
  const totalPages = Math.max(1, Math.ceil(activeRows.length / pSize));
  const pagedSummary = summaryRows.slice((page - 1) * pSize, page * pSize);
  const pagedHistory = historyRows.slice((page - 1) * pSize, page * pSize);

  return (
    <PageContainer
      title="Stock Card"
      subtitle="Registered catalog products only — all quantities in EA"
      headerRight={
        <Tabs
          value={activeTab}
          onChange={(v) => {
            setActiveTab((v as "summary" | "history") || "summary");
            setPage(1);
          }}
        >
          <Tabs.List>
            <Tabs.Tab value="summary">Stock Summary</Tabs.Tab>
            <Tabs.Tab value="history">Movement History</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      }
    >
      <Stack gap="sm" flex={1} mih={0}>
        <Group gap="sm" align="flex-end" wrap="wrap">
          <TextInput
            label="From Date"
            type="date"
            size="xs"
            w={150}
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.currentTarget.value);
              setPage(1);
            }}
          />
          <TextInput
            label="To Date"
            type="date"
            size="xs"
            w={150}
            value={toDate}
            onChange={(e) => {
              setToDate(e.currentTarget.value);
              setPage(1);
            }}
          />
          <Select
            label="Warehouse"
            size="xs"
            w={180}
            data={warehouseOptions}
            value={warehouseId}
            onChange={(v) => {
              setWarehouseId(v || "ALL");
              setPage(1);
            }}
          />
          <Select
            label="Product"
            size="xs"
            w={300}
            data={skuOptions}
            value={selectedSku}
            onChange={(v) => {
              setSelectedSku(v || "");
              setPage(1);
            }}
            searchable
          />
          {activeTab === "history" && (
            <Select
              label="Document Type"
              size="xs"
              w={190}
              value={docType}
              onChange={(v) => {
                setDocType(v || "");
                setPage(1);
              }}
              data={[
                { value: "", label: "All Types" },
                { value: "START_QTY", label: "Start Quantity" },
                { value: "SO_GRN", label: "SO GRN (In)" },
                { value: "DO", label: "DO (On Hold)" },
                { value: "GDN", label: "GDN (Out from Hold)" },
                { value: "GRTN", label: "GRTN (Quarantine)" },
                { value: "GRTN_IN", label: "GRTN In (Available)" },
                { value: "DISPOSE", label: "Dispose" },
                { value: "ADJUST_UP", label: "Adjustment Up" },
                { value: "ADJUST_DOWN", label: "Adjustment Down" },
                { value: "NON_SALES", label: "Non-Sales Order" },
                { value: "TRANSFER_IN", label: "Transfer In" },
                { value: "TRANSFER_OUT", label: "Transfer Out" },
                { value: "TIKTOK_OUTPUT", label: "TikTok Monthly Output" },
              ]}
            />
          )}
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
            ) : activeTab === "summary" ? (
              <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>SKU</Table.Th>
                    <Table.Th>Product Name</Table.Th>
                    <Table.Th ta="right">Start Balance</Table.Th>
                    <Table.Th ta="right">In</Table.Th>
                    <Table.Th ta="right">Out</Table.Th>
                    <Table.Th ta="right">Net Movement</Table.Th>
                    <Table.Th ta="right">Balance</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {pagedSummary.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={7}>
                        <Text size="xs" c="dimmed" ta="center" py="lg">
                          No registered product movements found in this date range.
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    pagedSummary.map((s) => (
                      <Table.Tr key={s.sku}>
                        <Table.Td>
                          <Text size="xs" fw={500}>
                            {s.sku}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" lineClamp={1}>
                            {s.product_name}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {s.start_balance_ea} EA
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" c="teal" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {s.in_ea > 0 ? `+${s.in_ea}` : "0"} EA
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" c="orange" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {s.out_ea > 0 ? `-${s.out_ea}` : "0"} EA
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text
                            size="xs"
                            fw={500}
                            c={s.net_ea > 0 ? "teal" : s.net_ea < 0 ? "orange" : "dimmed"}
                            style={{ fontVariantNumeric: "tabular-nums" }}
                          >
                            {s.net_ea > 0 ? `+${s.net_ea}` : s.net_ea} EA
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                            {s.balance_ea} EA
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ))
                  )}
                </Table.Tbody>
              </Table>
            ) : (
              <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th>Date / Time</Table.Th>
                    <Table.Th>Warehouse</Table.Th>
                    <Table.Th>SKU</Table.Th>
                    <Table.Th>Product Name</Table.Th>
                    <Table.Th>Bucket</Table.Th>
                    <Table.Th>Doc Type / Ref</Table.Th>
                    <Table.Th ta="right">Dir</Table.Th>
                    <Table.Th ta="right">Qty (EA)</Table.Th>
                    <Table.Th ta="right">Balance (EA)</Table.Th>
                    <Table.Th>Remark</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {pagedHistory.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={10}>
                        <Text size="xs" c="dimmed" ta="center" py="lg">
                          No ledger entries found in this date range.
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    pagedHistory.map((r) => (
                      <Table.Tr key={r.id}>
                        <Table.Td>
                          <Text size="xs" c="dimmed">
                            {formatEpochDate(r.transacted_at, true)}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" fw={500}>
                            {r.warehouse_name || r.warehouse_id || "Warehouse A"}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{r.sku}</Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" lineClamp={1}>
                            {r.product_name}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" c="dimmed">
                            {r.bucket}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" fw={500}>
                            {r.doc_type} {r.doc_no ? `· ${r.doc_no}` : ""}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text
                            size="xs"
                            fw={600}
                            c={r.direction === "IN" ? "teal" : "orange"}
                          >
                            {r.direction}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {r.qty_ea} EA
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                            {r.balance_after_ea} EA
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" c="dimmed" lineClamp={1}>
                            {r.remark || "-"}
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ))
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
            totalCount={activeRows.length}
            countLabel={activeTab === "summary" ? "SKUs" : "transactions"}
          />
        </Paper>
      </Stack>
    </PageContainer>
  );
}

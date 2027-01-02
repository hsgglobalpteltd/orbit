import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import { PdfModule } from "../../../../shared/components/PdfModule";
import {
  fetchDisposeRecords,
  fetchWarehouseInventory,
  fetchWarehouseLocations,
  formatEpochDate,
  type DisposeRecord,
} from "@/lib/warehouseApi";
import { buildDisposeRecordPdfBlobUrl } from "@/lib/warehousePdf";
import {
  Anchor,
  Button,
  Center,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  notifications,
} from "@/ui";

export function WarehouseDisposeRecordPage() {
  const [warehouseId, setWarehouseId] = useState<string>("ALL");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");

  const [pdfOpen, setPdfOpen] = useState(false);
  const [pdfTitle, setPdfTitle] = useState("Dispose Record");
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);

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

  const packMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const item of invData?.items ?? []) {
      m.set(item.sku, item.pack_qty || 1);
    }
    return m;
  }, [invData]);

  const handleOpenPdf = async (record: DisposeRecord) => {
    if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    setPdfBlobUrl(null);
    setPdfTitle(`Dispose Record — ${record.dispose_no}`);
    setPdfOpen(true);
    setPdfLoading(true);
    try {
      const url = await buildDisposeRecordPdfBlobUrl(record, packMap);
      setPdfBlobUrl(url);
    } catch (err) {
      notifications.show({
        title: "PDF Error",
        message: err instanceof Error ? err.message : "Failed to generate Dispose PDF.",
        color: "red",
      });
      setPdfOpen(false);
    } finally {
      setPdfLoading(false);
    }
  };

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
                    <Table.Th>Date</Table.Th>
                    <Table.Th>Dispose No.</Table.Th>
                    <Table.Th>Warehouse</Table.Th>
                    <Table.Th>Source</Table.Th>
                    <Table.Th>Reason</Table.Th>
                    <Table.Th>By</Table.Th>
                    <Table.Th>Million Ref</Table.Th>
                    <Table.Th ta="center">Action</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {paged.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={8}>
                        <Text size="xs" c="dimmed" ta="center" py="lg">
                          No dispose records found.
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    paged.map((r) => {
                      const sourceLabel =
                        r.source_bucket === "QUARANTINE"
                          ? `GRTN Quarantine${r.source_doc_no ? ` (${r.source_doc_no})` : ""}`
                          : "Warehouse Stock";
                      const millionText =
                        r.is_sealed && r.million_ref ? r.million_ref : "Pending";
                      return (
                        <Table.Tr key={r.dispose_no}>
                          <Table.Td>
                            <Text size="xs" c="dimmed">
                              {formatEpochDate(r.disposed_at, true)}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Anchor size="xs" fw={600} onClick={() => void handleOpenPdf(r)}>
                              {r.dispose_no}
                            </Anchor>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" fw={500}>
                              {r.warehouse_name || r.warehouse_id || "Main"}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c={r.source_bucket === "QUARANTINE" ? "orange" : undefined}>
                              {sourceLabel}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{r.reason || "-"}</Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c="dimmed">
                              {r.created_by || "-"}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c={r.is_sealed && r.million_ref ? undefined : "dimmed"} fw={r.is_sealed && r.million_ref ? 600 : 400}>
                              {millionText}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="center">
                            <Button
                              size="xs"
                              variant="default"
                              onClick={() => void handleOpenPdf(r)}
                            >
                              View
                            </Button>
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
            onPageSizeChange={(v) => {
              setPageSize(v);
              setPage(1);
            }}
            totalCount={records.length}
            countLabel="dispose records"
          />
        </Paper>
      </Stack>

      <PdfModule
        opened={pdfOpen}
        onClose={() => {
          setPdfOpen(false);
          if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
          setPdfBlobUrl(null);
        }}
        title={pdfTitle}
        blobUrl={pdfBlobUrl}
        loading={pdfLoading}
      />
    </PageContainer>
  );
}

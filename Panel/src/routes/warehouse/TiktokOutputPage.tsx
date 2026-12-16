import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconCheck,
  IconEye,
  IconFileInvoice,
  IconPlus,
  IconRefresh,
  IconTruckDelivery,
} from "@tabler/icons-react";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { DataTable } from "../../../../shared/components/DataTable";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import { fetchTiktokShops } from "@/lib/api";
import {
  confirmTiktokOutput,
  fetchTiktokOutputs,
  formatEpochDate,
  previewTiktokOutput,
  saveTiktokOutput,
  uploadTiktokOutputInvoice,
  type TiktokOutputPreview,
  type TiktokOutputRecord,
} from "@/lib/warehouseApi";
import { Alert } from "@mantine/core";
import {
  Anchor,
  Box,
  Button,
  Divider,
  FileInput,
  Group,
  Menu,
  Modal,
  NumberInput,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  notifications,
} from "@/ui";

function buildMonthOptions(existingMonthsForShop: Set<string>) {
  const options: Array<{ value: string; label: string; disabled?: boolean }> = [];
  const now = new Date();
  for (let i = 0; i < 14; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const val = `${yyyy}-${mm}`;
    const labelBase = d.toLocaleDateString("en-SG", { month: "short", year: "numeric" });
    const exists = existingMonthsForShop.has(val);
    options.push({
      value: val,
      label: exists ? `${labelBase} (${val}) — Already Created` : `${labelBase} (${val})`,
      disabled: exists,
    });
  }
  return options;
}

export function TiktokOutputContent() {
  const queryClient = useQueryClient();
  const [filterMonth, setFilterMonth] = useState<string>("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");

  // Create Summary Output Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedShopId, setSelectedShopId] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [previewData, setPreviewData] = useState<TiktokOutputPreview | null>(null);

  // DO Modal (Input Million DO Number only)
  const [doTarget, setDoTarget] = useState<TiktokOutputRecord | null>(null);
  const [doNumberInput, setDoNumberInput] = useState("");

  // Invoice Modal (Input Million INV Number & Amount)
  const [invTarget, setInvTarget] = useState<TiktokOutputRecord | null>(null);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const [invoiceAmount, setInvoiceAmount] = useState<number>(0);
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null);
  const [paymentStatus, setPaymentStatus] = useState<"Unpaid" | "Paid">("Unpaid");
  const [paymentRef, setPaymentRef] = useState("");

  // Ref Document / Items Viewers
  const [viewDoc, setViewDoc] = useState<{
    type: "DO" | "INV";
    record: TiktokOutputRecord;
  } | null>(null);
  const [viewItemsRecord, setViewItemsRecord] = useState<TiktokOutputRecord | null>(null);

  const outputsQuery = useQuery({
    queryKey: ["tiktok-outputs", filterMonth],
    queryFn: () => fetchTiktokOutputs(filterMonth || undefined),
  });

  const allOutputsQuery = useQuery({
    queryKey: ["tiktok-outputs", "all"],
    queryFn: () => fetchTiktokOutputs(),
  });

  const shopsQuery = useQuery({
    queryKey: ["tiktok", "shops"],
    queryFn: fetchTiktokShops,
  });

  const shops = shopsQuery.data?.shops || [];
  const selectedShopObj = shops.find((s) => s.id === selectedShopId) || null;

  const existingMonthsForSelectedShop = useMemo(() => {
    const set = new Set<string>();
    if (!selectedShopObj) return set;
    for (const r of allOutputsQuery.data?.records || []) {
      if (r.shop_name === selectedShopObj.name) {
        set.add(r.output_month);
      }
    }
    return set;
  }, [allOutputsQuery.data, selectedShopObj]);

  const monthOptions = useMemo(
    () => buildMonthOptions(existingMonthsForSelectedShop),
    [existingMonthsForSelectedShop]
  );

  const records = outputsQuery.data?.records || [];
  const limitNum = Number(pageSize) || 15;
  const totalPages = Math.max(1, Math.ceil(records.length / limitNum));
  const pagedRecords = useMemo(
    () => records.slice((page - 1) * limitNum, page * limitNum),
    [records, page, limitNum]
  );

  const fetchPreviewMut = useMutation({
    mutationFn: () => {
      if (!selectedShopObj || !selectedMonth) {
        throw new Error("Please select both Shop and Month.");
      }
      return previewTiktokOutput({
        shop_id: selectedShopObj.id,
        shop_name: selectedShopObj.name,
        month: selectedMonth,
      });
    },
    onSuccess: (data) => {
      setPreviewData(data);
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Fetch Failed", message: err.message });
    },
  });

  const saveSummaryMut = useMutation({
    mutationFn: () => {
      if (!previewData) throw new Error("Please click Fetch Data first.");
      return saveTiktokOutput({
        month: previewData.month,
        shop_name: previewData.shop_name,
        order_count: previewData.order_count,
        total_qty: previewData.total_qty,
        total_amount: previewData.total_amount,
        items: previewData.items,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tiktok-outputs"] });
      setCreateOpen(false);
      setPreviewData(null);
      notifications.show({
        color: "green",
        title: "Summary Output Saved",
        message: "Monthly TikTok Output summary created.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const saveDoMut = useMutation({
    mutationFn: () => {
      if (!doTarget) throw new Error("No output record selected.");
      if (!doNumberInput.trim()) throw new Error("Million DO Number is required.");
      return confirmTiktokOutput(doTarget.id, doNumberInput.trim());
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tiktok-outputs"] });
      setDoTarget(null);
      notifications.show({
        color: "green",
        title: "DO Saved",
        message: "Million DO Number recorded.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save DO Failed", message: err.message });
    },
  });

  const saveInvoiceMut = useMutation({
    mutationFn: async () => {
      if (!invTarget) throw new Error("No output record selected.");
      if (!invoiceNumber.trim()) throw new Error("Invoice Number is required.");
      let fileBase64: string | undefined;
      if (invoiceFile) {
        fileBase64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Failed to read file."));
          reader.readAsDataURL(invoiceFile);
        });
      }
      return uploadTiktokOutputInvoice(invTarget.id, {
        invoice_number: invoiceNumber.trim(),
        invoice_amount: Number(invoiceAmount) || 0,
        file_base64: fileBase64,
        payment_status: paymentStatus,
        payment_ref: paymentRef.trim(),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["tiktok-outputs"] });
      setInvTarget(null);
      notifications.show({
        color: "green",
        title: "Invoice Saved",
        message: "Invoice number & payment amount updated.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Invoice Failed", message: err.message });
    },
  });

  return (
    <>
      <Stack gap="sm" flex={1} mih={0}>
        <Group justify="space-between" wrap="wrap">
          <Group gap="xs">
            <TextInput
              type="month"
              size="xs"
              placeholder="All Months"
              value={filterMonth}
              onChange={(e) => {
                setFilterMonth(e.currentTarget.value);
                setPage(1);
              }}
              w={170}
            />
            {filterMonth && (
              <Button
                size="xs"
                variant="default"
                onClick={() => {
                  setFilterMonth("");
                  setPage(1);
                }}
              >
                All Months
              </Button>
            )}
          </Group>

          <Button
            size="xs"
            leftSection={<IconPlus size={14} />}
            onClick={() => {
              setSelectedShopId(shops[0]?.id || null);
              setSelectedMonth(null);
              setPreviewData(null);
              setCreateOpen(true);
            }}
          >
            Create Summary Output
          </Button>
        </Group>

        <DataTable
          loading={outputsQuery.isLoading}
          empty={records.length === 0}
          emptyText='No TikTok Output records yet. Click "Create Summary Output" to start.'
          pagination={{
            page,
            totalPages,
            pageSize,
            onPageChange: setPage,
            onPageSizeChange: setPageSize,
            totalCount: records.length,
            countLabel: "Records",
          }}
          header={
            <Table.Tr>
              <Table.Th w={110}>Month</Table.Th>
              <Table.Th>Shop</Table.Th>
              <Table.Th w={140} ta="right">
                Total Amount
              </Table.Th>
              <Table.Th w={200} ta="right">
                Receive Payment from TikTok
              </Table.Th>
              <Table.Th w={140}>Ref Document</Table.Th>
              <Table.Th w={195} ta="right">
                Action
              </Table.Th>
            </Table.Tr>
          }
        >
          {pagedRecords.map((r) => {
            const doNo = (r.do_number || r.million_ref || "").trim();
            const hasDo = Boolean(doNo);
            const hasInv = Boolean(r.invoice_number?.trim()) && Number(r.invoice_amount) > 0;
            const totalAmt = Number(r.total_amount) || 0;
            const recvAmt = Number(r.invoice_amount) || 0;

            return (
              <Table.Tr key={r.id}>
                <Table.Td>
                  <Text size="xs" fw={500}>
                    {r.output_month}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" fw={500}>
                    {r.shop_name}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {r.order_count} Orders · {Number(r.total_qty_ea || 0)} Qty
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                    ${totalAmt.toFixed(2)}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text
                    size="xs"
                    fw={500}
                    c={hasInv ? "green.7" : "dimmed"}
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    ${recvAmt.toFixed(2)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    {hasDo && (
                      <Anchor
                        component="button"
                        type="button"
                        size="xs"
                        fw={600}
                        onClick={() => setViewDoc({ type: "DO", record: r })}
                      >
                        DO
                      </Anchor>
                    )}
                    {hasInv && (
                      <Anchor
                        component="button"
                        type="button"
                        size="xs"
                        fw={600}
                        onClick={() => setViewDoc({ type: "INV", record: r })}
                      >
                        INV
                      </Anchor>
                    )}
                    {!hasDo && !hasInv && (
                      <Text size="xs" c="dimmed">
                        -
                      </Text>
                    )}
                  </Group>
                </Table.Td>
                <Table.Td>
                  <Group justify="flex-end" wrap="nowrap">
                    <TableSplitButton
                      label={hasDo ? "Input Invoice" : "Input DO"}
                      onClick={() => {
                        if (hasDo) {
                          setInvTarget(r);
                          setInvoiceNumber(r.invoice_number || "");
                          setInvoiceAmount(Number(r.invoice_amount) || 0);
                          setPaymentStatus((r.payment_status as "Unpaid" | "Paid") || "Unpaid");
                          setPaymentRef(r.payment_ref || "");
                          setInvoiceFile(null);
                        } else {
                          setDoTarget(r);
                          setDoNumberInput(doNo);
                        }
                      }}
                    >
                      <Menu.Item
                        leftSection={<IconTruckDelivery size={14} />}
                        disabled={hasDo}
                        onClick={() => {
                          setDoTarget(r);
                          setDoNumberInput(doNo);
                        }}
                      >
                        Input DO
                      </Menu.Item>
                      <Menu.Item
                        leftSection={<IconFileInvoice size={14} />}
                        onClick={() => {
                          setInvTarget(r);
                          setInvoiceNumber(r.invoice_number || "");
                          setInvoiceAmount(Number(r.invoice_amount) || 0);
                          setPaymentStatus((r.payment_status as "Unpaid" | "Paid") || "Unpaid");
                          setPaymentRef(r.payment_ref || "");
                          setInvoiceFile(null);
                        }}
                      >
                        Input Invoice & Amount
                      </Menu.Item>
                      <Menu.Item
                        leftSection={<IconEye size={14} />}
                        onClick={() => setViewItemsRecord(r)}
                      >
                        View Items
                      </Menu.Item>
                    </TableSplitButton>
                  </Group>
                </Table.Td>
              </Table.Tr>
            );
          })}
        </DataTable>
      </Stack>

      {/* Create Summary Output Modal */}
      <Modal
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Summary Output"
        size="xl"
        centered
      >
        <Stack gap="sm">
          <Group grow align="flex-end">
            <Select
              label="Select Shop"
              placeholder="Choose TikTok Shop"
              data={shops.map((s) => ({ value: s.id, label: s.name }))}
              value={selectedShopId}
              onChange={(v) => {
                setSelectedShopId(v);
                setSelectedMonth(null);
                setPreviewData(null);
              }}
            />
            <Select
              label="Select Month"
              placeholder="Choose Month"
              data={monthOptions}
              value={selectedMonth}
              disabled={!selectedShopId}
              onChange={(v) => {
                setSelectedMonth(v);
                setPreviewData(null);
              }}
            />
            <Button
              leftSection={<IconRefresh size={14} />}
              disabled={!selectedShopId || !selectedMonth}
              loading={fetchPreviewMut.isPending}
              onClick={() => fetchPreviewMut.mutate()}
            >
              Fetch Data
            </Button>
          </Group>

          {previewData && (
            <>
              {previewData.unmapped_skus.length > 0 && (
                <Alert color="orange" title="Unmapped Seller SKUs Found">
                  <Text size="xs">
                    The following Seller SKUs are not mapped in TikTok Products and were excluded:{" "}
                    <strong>{previewData.unmapped_skus.join(", ")}</strong>
                  </Text>
                </Alert>
              )}

              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  {previewData.shop_name} · {previewData.month} · {previewData.order_count} Orders ·{" "}
                  {previewData.total_qty} Qty
                </Text>
                <Text size="sm" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                  Total Amount: ${previewData.total_amount.toFixed(2)}
                </Text>
              </Group>

              <ScrollArea h={300}>
                <Table striped verticalSpacing="xs">
                  <Table.Thead bg="var(--mantine-color-body)">
                    <Table.Tr>
                      <Table.Th w={130}>SKU</Table.Th>
                      <Table.Th>Product Name</Table.Th>
                      <Table.Th w={90} ta="right">
                        Qty
                      </Table.Th>
                      <Table.Th w={110} ta="right">
                        Land Price
                      </Table.Th>
                      <Table.Th w={110} ta="right">
                        Total
                      </Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {previewData.items.length === 0 ? (
                      <Table.Tr>
                        <Table.Td colSpan={5}>
                          <Text size="xs" c="dimmed" ta="center" py="md">
                            No mapped items found for this shop and month.
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ) : (
                      previewData.items.map((it) => (
                        <Table.Tr key={it.sku}>
                          <Table.Td>
                            <Text size="xs" ff="monospace">
                              {it.sku}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{it.product_name}</Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                              {it.qty_ea}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                              ${Number(it.land_price || 0).toFixed(2)}
                            </Text>
                          </Table.Td>
                          <Table.Td ta="right">
                            <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                              ${Number(it.line_total || 0).toFixed(2)}
                            </Text>
                          </Table.Td>
                        </Table.Tr>
                      ))
                    )}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            </>
          )}

          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconCheck size={14} />}
              disabled={!previewData || previewData.items.length === 0}
              loading={saveSummaryMut.isPending}
              onClick={() => saveSummaryMut.mutate()}
            >
              Save
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Input Million DO Modal */}
      <Modal
        opened={Boolean(doTarget)}
        onClose={() => setDoTarget(null)}
        title={`Input Million DO — ${doTarget?.shop_name || ""} (${doTarget?.output_month || ""})`}
        size="sm"
        centered
      >
        <Stack gap="sm">
          <TextInput
            label="Million DO Number"
            required
            placeholder="e.g. DO26120001"
            value={doNumberInput}
            onChange={(e) => setDoNumberInput(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setDoTarget(null)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconCheck size={14} />}
              loading={saveDoMut.isPending}
              onClick={() => saveDoMut.mutate()}
            >
              Save DO
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Input Invoice & Amount Modal */}
      <Modal
        opened={Boolean(invTarget)}
        onClose={() => setInvTarget(null)}
        title={`Input Invoice & Amount — ${invTarget?.shop_name || ""} (${invTarget?.output_month || ""})`}
        size="md"
        centered
      >
        <Stack gap="sm">
          <Group grow>
            <TextInput
              label="Million Invoice Number"
              required
              placeholder="e.g. INV26120001"
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.currentTarget.value)}
            />
            <NumberInput
              label="Receive Payment Amount ($)"
              required
              min={0}
              decimalScale={2}
              value={invoiceAmount}
              onChange={(v) => setInvoiceAmount(Number(v) || 0)}
            />
          </Group>
          <Group grow>
            <Select
              label="Payment Status"
              data={["Unpaid", "Paid"]}
              value={paymentStatus}
              onChange={(v) => setPaymentStatus((v as "Unpaid" | "Paid") || "Unpaid")}
            />
            <TextInput
              label="Payment Reference"
              placeholder="Bank ref / payout ID"
              value={paymentRef}
              onChange={(e) => setPaymentRef(e.currentTarget.value)}
            />
          </Group>
          <FileInput
            label="Invoice Attachment (Optional)"
            placeholder="Upload PDF or image..."
            accept=".pdf,image/*"
            value={invoiceFile}
            onChange={setInvoiceFile}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setInvTarget(null)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconCheck size={14} />}
              loading={saveInvoiceMut.isPending}
              onClick={() => saveInvoiceMut.mutate()}
            >
              Save Invoice
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Ref Document Viewer Modal (DO / INV) */}
      <Modal
        opened={Boolean(viewDoc)}
        onClose={() => setViewDoc(null)}
        title={
          viewDoc
            ? `${viewDoc.type === "DO" ? "Delivery Order (DO)" : "Invoice (INV)"} — ${viewDoc.record.shop_name} (${viewDoc.record.output_month})`
            : "Ref Document"
        }
        size="md"
        centered
      >
        {viewDoc && (
          <Stack gap="sm">
            {viewDoc.type === "DO" ? (
              <>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Million DO Number
                  </Text>
                  <Text size="sm" fw={600}>
                    {viewDoc.record.do_number || viewDoc.record.million_ref}
                  </Text>
                </Group>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Confirmed Date
                  </Text>
                  <Text size="sm">{formatEpochDate(viewDoc.record.stock_out_at)}</Text>
                </Group>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Total Qty
                  </Text>
                  <Text size="sm">{viewDoc.record.total_qty_ea} Qty</Text>
                </Group>
              </>
            ) : (
              <>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Million Invoice Number
                  </Text>
                  <Text size="sm" fw={600}>
                    {viewDoc.record.invoice_number}
                  </Text>
                </Group>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Receive Payment from TikTok
                  </Text>
                  <Text size="sm" fw={600} c="green.7">
                    ${Number(viewDoc.record.invoice_amount || 0).toFixed(2)}
                  </Text>
                </Group>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Payment Status
                  </Text>
                  <Text size="sm">{viewDoc.record.payment_status}</Text>
                </Group>
                {viewDoc.record.payment_ref && (
                  <Group justify="space-between">
                    <Text size="xs" c="dimmed">
                      Payment Reference
                    </Text>
                    <Text size="sm">{viewDoc.record.payment_ref}</Text>
                  </Group>
                )}
                {viewDoc.record.invoice_file_url && (
                  <Button
                    variant="default"
                    size="xs"
                    onClick={() => window.open(viewDoc.record.invoice_file_url, "_blank")}
                  >
                    Open Invoice Attachment
                  </Button>
                )}
              </>
            )}
            <Divider />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setViewDoc(null)}>
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* View Items Modal */}
      <Modal
        opened={Boolean(viewItemsRecord)}
        onClose={() => setViewItemsRecord(null)}
        title={`Summary Items — ${viewItemsRecord?.shop_name || ""} (${viewItemsRecord?.output_month || ""})`}
        size="lg"
        centered
      >
        {viewItemsRecord && (
          <Stack gap="sm">
            <ScrollArea h={320}>
              <Table striped verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th w={130}>SKU</Table.Th>
                    <Table.Th>Product Name</Table.Th>
                    <Table.Th w={85} ta="right">
                      Qty
                    </Table.Th>
                    <Table.Th w={105} ta="right">
                      Land Price
                    </Table.Th>
                    <Table.Th w={105} ta="right">
                      Total
                    </Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(viewItemsRecord.items || []).map((it) => (
                    <Table.Tr key={it.sku}>
                      <Table.Td>
                        <Text size="xs" ff="monospace">
                          {it.sku}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{it.product_name}</Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                          {it.qty_ea}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                          ${Number(it.land_price || 0).toFixed(2)}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                          ${Number(it.line_total || 0).toFixed(2)}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setViewItemsRecord(null)}>
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </>
  );
}

export function TiktokOutputPage() {
  return (
    <PageContainer
      title="TikTok Monthly Output"
      subtitle="Create monthly shop summary outputs via TikTok Product mappings, then record Million DO & Invoice."
    >
      <TiktokOutputContent />
    </PageContainer>
  );
}

export const WarehouseTiktokOutputPage = TiktokOutputPage;

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconPlus, IconSearch, IconTrash, IconUpload } from "@tabler/icons-react";
import {
  Anchor,
  Button,
  FileInput,
  Group,
  Menu,
  Modal,
  NumberInput,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  notifications,
} from "@/ui";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { DataTable } from "../../../../shared/components/DataTable";
import { ConfirmModal } from "../../../../shared/components/ConfirmModal";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import {
  createConsignmentScanSale,
  deleteConsignmentScanSale,
  fetchPagedBuyerAddresses,
  fetchConsignmentGoods,
  fetchConsignmentScanSales,
  invoiceConsignmentScanSale,
  ocrConsignmentScanSales,
  revokeConsignmentInvoice,
  type ConsignmentScanSaleItem,
  type ConsignmentScanSaleRecord,
} from "@/lib/api";

export function ConsignmentScanSalesPanel() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [formBuyerId, setFormBuyerId] = useState<string | null>(null);
  const [formOutletId, setFormOutletId] = useState<string | null>(null);
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [ocrFile, setOcrFile] = useState<File | null>(null);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [formItems, setFormItems] = useState<ConsignmentScanSaleItem[]>([]);

  const [viewTarget, setViewTarget] = useState<ConsignmentScanSaleRecord | null>(null);
  const [invTarget, setInvTarget] = useState<ConsignmentScanSaleRecord | null>(null);
  const [invNumberInput, setInvNumberInput] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ConsignmentScanSaleRecord | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ConsignmentScanSaleRecord | null>(null);

  const scanSalesQuery = useQuery({
    queryKey: ["consignment-scan-sales"],
    queryFn: fetchConsignmentScanSales,
  });
  const goodsQuery = useQuery({
    queryKey: ["consignment-goods"],
    queryFn: () => fetchConsignmentGoods(),
  });
  const addressesQuery = useQuery({
    queryKey: ["buyer-addresses-all"],
    queryFn: () => fetchPagedBuyerAddresses({ limit: 5000 }),
  });

  // Buyers available strictly from Consignment Goods
  const consignmentBuyerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const g of goodsQuery.data?.goods || []) {
      if (g.buyer_id && !map.has(g.buyer_id)) {
        map.set(g.buyer_id, g.buyer_name || g.buyer_id);
      }
    }
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [goodsQuery.data]);

  const goodsForBuyer = useMemo(
    () => (goodsQuery.data?.goods || []).filter((g) => g.buyer_id === formBuyerId),
    [goodsQuery.data, formBuyerId]
  );

  const outletOptions = useMemo(() => {
    if (!formBuyerId) return [];
    return (addressesQuery.data?.addresses || [])
      .filter((a) => a.buyer_id === formBuyerId)
      .map((a) => ({
        value: a.id,
        label: `${a.location_name}${a.postal_code ? ` (${a.postal_code})` : ""}`,
      }));
  }, [addressesQuery.data, formBuyerId]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (scanSalesQuery.data?.scan_sales || []).filter((s) => {
      if (!q) return true;
      return `${s.ss_number} ${s.buyer_name} ${s.supplier_name || ""} ${s.inv_number || ""} ${s.outlet_name || ""}`
        .toLowerCase()
        .includes(q);
    });
  }, [scanSalesQuery.data, search]);

  const paginated = useMemo(
    () => filtered.slice((page - 1) * pageSize, page * pageSize),
    [filtered, page, pageSize]
  );

  const handleRunOcr = async (file: File | null) => {
    setOcrFile(file);
    if (!file) return;
    if (!formBuyerId) {
      notifications.show({
        color: "yellow",
        title: "Select Buyer First",
        message: "Please select a Buyer before uploading Scan Sales image.",
      });
      return;
    }
    setOcrLoading(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || "");
          resolve(res.includes(",") ? res.split(",")[1] : res);
        };
        reader.onerror = () => reject(new Error("Failed to read file."));
        reader.readAsDataURL(file);
      });
      const res = await ocrConsignmentScanSales({
        image_base64: base64,
        mime_type: file.type || "image/jpeg",
        buyer_id: formBuyerId,
      });
      if (res.period_start) setPeriodStart(res.period_start);
      if (res.period_end) setPeriodEnd(res.period_end);
      setFormItems(res.items || []);
      notifications.show({
        color: "green",
        title: "OCR Complete",
        message: `Extracted ${(res.items || []).length} line item(s).`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "OCR Failed",
        message: err instanceof Error ? err.message : "Could not extract scan sales.",
      });
    } finally {
      setOcrLoading(false);
    }
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      if (!formBuyerId) throw new Error("Select a Buyer.");
      const clean = formItems.filter((i) => i.sku.trim() && i.qty > 0);
      if (clean.length === 0) throw new Error("Add at least one item with qty > 0.");
      const outletObj = (addressesQuery.data?.addresses || []).find(
        (a) => a.id === formOutletId
      );
      return createConsignmentScanSale({
        buyer_id: formBuyerId,
        outlet_id: formOutletId,
        outlet_name: outletObj?.location_name || "",
        period_start: periodStart,
        period_end: periodEnd,
        items: clean,
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["consignment-scan-sales"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-inventory"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-ledger"] });
      setUploadOpen(false);
      setFormItems([]);
      setOcrFile(null);
      notifications.show({
        color: "green",
        title: "Scan Sales Saved",
        message: `${res.scan_sale.ss_number} saved and deducted from Consignment Inventory.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const invoiceMutation = useMutation({
    mutationFn: () => {
      if (!invTarget) throw new Error("No Scan Sales selected.");
      return invoiceConsignmentScanSale(invTarget.id, {
        inv_number: invNumberInput.trim() || undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["consignment-scan-sales"] });
      setInvTarget(null);
      notifications.show({ color: "green", title: "Invoice Generated", message: "Invoice linked." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Invoice Failed", message: err.message });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokeConsignmentInvoice(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["consignment-scan-sales"] });
      setRevokeTarget(null);
      notifications.show({ color: "orange", title: "Invoice Revoked", message: "Scan Sales unlocked." });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteConsignmentScanSale(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["consignment-scan-sales"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-inventory"] });
      queryClient.invalidateQueries({ queryKey: ["consignment-ledger"] });
      setDeleteTarget(null);
      notifications.show({ color: "green", title: "Deleted", message: "Scan Sales deleted & stock restored." });
    },
  });

  return (
    <>
      <Group justify="space-between" mb="sm">
        <TextInput
          w={320}
          placeholder="Search SS number, buyer, supplier, INV..."
          leftSection={<IconSearch size={15} />}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            setPage(1);
          }}
        />
        <Button
          leftSection={<IconUpload size={15} />}
          onClick={() => {
            setFormBuyerId(null);
            setFormOutletId(null);
            setPeriodStart("");
            setPeriodEnd("");
            setFormItems([]);
            setOcrFile(null);
            setUploadOpen(true);
          }}
        >
          Upload Scan Sales
        </Button>
      </Group>

      <DataTable
        loading={scanSalesQuery.isLoading}
        empty={paginated.length === 0}
        emptyText="No Scan Sales records found."
        pagination={{
          page,
          totalPages: Math.max(1, Math.ceil(filtered.length / pageSize)),
          pageSize: String(pageSize),
          onPageChange: setPage,
          onPageSizeChange: (v) => {
            setPageSize(Number(v) || 15);
            setPage(1);
          },
          totalCount: filtered.length,
          countLabel: "records",
        }}
        header={
          <Table.Tr>
            <Table.Th w={140}>Doc Number</Table.Th>
            <Table.Th w={170}>Supplier</Table.Th>
            <Table.Th>Bill to Buyer</Table.Th>
            <Table.Th w={190}>Period Date</Table.Th>
            <Table.Th w={140}>Ref Document</Table.Th>
            <Table.Th w={110} ta="right">
              Total
            </Table.Th>
            <Table.Th w={170}>Action</Table.Th>
          </Table.Tr>
        }
      >
        {paginated.map((s) => (
          <Table.Tr key={s.id}>
            <Table.Td>
              <Anchor
                component="button"
                type="button"
                underline="never"
                size="xs"
                fw={700}
                onClick={() => setViewTarget(s)}
              >
                {s.ss_number}
              </Anchor>
            </Table.Td>
            <Table.Td>
              <Text size="xs" truncate>
                {s.supplier_name || "HSG GLOBAL"}
              </Text>
            </Table.Td>
            <Table.Td>
              <Text size="xs" truncate>
                {s.buyer_name}
              </Text>
            </Table.Td>
            <Table.Td>
              <Text size="xs">
                {s.period_start && s.period_end
                  ? `${s.period_start} — ${s.period_end}`
                  : s.sales_period || "-"}
              </Text>
            </Table.Td>
            <Table.Td>
              <Text size="xs" fw={600} ff="monospace">
                {s.inv_number || "-"}
              </Text>
            </Table.Td>
            <Table.Td ta="right">
              <Text size="xs" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                ${Number(s.ss_total || 0).toFixed(2)}
              </Text>
            </Table.Td>
            <Table.Td>
              {!s.inv_number ? (
                <TableSplitButton
                  label="View Scan Sales"
                  onClick={() => setViewTarget(s)}
                >
                  <Menu.Item
                    onClick={() => {
                      setInvNumberInput(`INV-${s.ss_number}`);
                      setInvTarget(s);
                    }}
                  >
                    Generate Invoice
                  </Menu.Item>
                  <Menu.Item
                    color="red"
                    leftSection={<IconTrash size={14} />}
                    onClick={() => setDeleteTarget(s)}
                  >
                    Delete
                  </Menu.Item>
                </TableSplitButton>
              ) : (
                <TableSplitButton
                  label="View Scan Sales"
                  onClick={() => setViewTarget(s)}
                >
                  <Menu.Item color="orange" onClick={() => setRevokeTarget(s)}>
                    Revoke INV
                  </Menu.Item>
                </TableSplitButton>
              )}
            </Table.Td>
          </Table.Tr>
        ))}
      </DataTable>

      {/* Upload / Create Scan Sales Modal */}
      <Modal
        opened={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload Scan Sales (Consignment)"
        size="80%"
        centered
      >
        <Stack gap="sm">
          <Group grow>
            <Select
              label="Buyer (from Consignment Goods)"
              required
              searchable
              placeholder="Select Buyer"
              data={consignmentBuyerOptions}
              value={formBuyerId}
              onChange={(v) => {
                setFormBuyerId(v);
                setFormOutletId(null);
              }}
            />
            <Select
              label="Outlet / Store (Optional)"
              searchable
              clearable
              placeholder="Select Outlet"
              data={outletOptions}
              value={formOutletId}
              onChange={setFormOutletId}
            />
          </Group>

          <Group grow>
            <TextInput
              label="Period Start"
              type="date"
              value={periodStart}
              onChange={(e) => setPeriodStart(e.currentTarget.value)}
            />
            <TextInput
              label="Period End"
              type="date"
              value={periodEnd}
              onChange={(e) => setPeriodEnd(e.currentTarget.value)}
            />
            <FileInput
              label="Upload Scan Sales Image (OCR)"
              placeholder="Choose image/PDF..."
              accept="image/*,application/pdf"
              disabled={!formBuyerId || ocrLoading}
              value={ocrFile}
              onChange={handleRunOcr}
            />
          </Group>

          <Group justify="space-between" align="center">
            <Text size="xs" fw={600}>
              Sold Items ({formItems.length})
            </Text>
            <Button
              size="xs"
              variant="default"
              leftSection={<IconPlus size={14} />}
              disabled={!formBuyerId}
              onClick={() =>
                setFormItems((p) => [
                  ...p,
                  { sku: "", product_name: "", qty: 1, unit_price: 0, amount: 0 },
                ])
              }
            >
              Add Item
            </Button>
          </Group>

          <Table striped verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={130}>SKU</Table.Th>
                <Table.Th>Product Name</Table.Th>
                <Table.Th w={90}>Qty Sold</Table.Th>
                <Table.Th w={110}>Amount ($)</Table.Th>
                <Table.Th w={90}>Action</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {formItems.map((it, idx) => (
                <Table.Tr key={idx}>
                  <Table.Td>
                    <Select
                      size="xs"
                      searchable
                      data={goodsForBuyer.map((g) => ({ value: g.sku, label: g.sku }))}
                      value={it.sku || null}
                      onChange={(sku) => {
                        const g = goodsForBuyer.find((x) => x.sku === sku);
                        setFormItems((p) =>
                          p.map((r, i) =>
                            i === idx
                              ? {
                                  ...r,
                                  sku: sku || "",
                                  product_name: g?.product_name || r.product_name,
                                  barcode: g?.barcode || r.barcode,
                                  unit_price: g?.unit_price ?? r.unit_price,
                                  amount: Number(((g?.unit_price ?? 0) * r.qty).toFixed(2)),
                                }
                              : r
                          )
                        );
                      }}
                    />
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs">{it.product_name || "-"}</Text>
                  </Table.Td>
                  <Table.Td>
                    <NumberInput
                      size="xs"
                      min={0}
                      hideControls
                      value={it.qty}
                      onChange={(v) => {
                        const q = Number(v) || 0;
                        setFormItems((p) =>
                          p.map((r, i) =>
                            i === idx
                              ? {
                                  ...r,
                                  qty: q,
                                  amount: r.unit_price
                                    ? Number((r.unit_price * q).toFixed(2))
                                    : r.amount,
                                }
                              : r
                          )
                        );
                      }}
                    />
                  </Table.Td>
                  <Table.Td>
                    <NumberInput
                      size="xs"
                      min={0}
                      decimalScale={2}
                      prefix="$"
                      hideControls
                      value={it.amount}
                      onChange={(v) =>
                        setFormItems((p) =>
                          p.map((r, i) => (i === idx ? { ...r, amount: Number(v) || 0 } : r))
                        )
                      }
                    />
                  </Table.Td>
                  <Table.Td>
                    <Button
                      size="compact-xs"
                      variant="default"
                      onClick={() => setFormItems((p) => p.filter((_, i) => i !== idx))}
                    >
                      Remove
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>

          <Group justify="flex-end">
            <Button variant="default" onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              Save Scan Sales
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* View Scan Sales Modal */}
      <Modal
        opened={Boolean(viewTarget)}
        onClose={() => setViewTarget(null)}
        title={`Scan Sales Details — ${viewTarget?.ss_number || ""}`}
        size="lg"
        centered
      >
        {viewTarget && (
          <Stack gap="sm">
            <Text size="xs">
              <strong>Buyer:</strong> {viewTarget.buyer_name} | <strong>Period:</strong>{" "}
              {viewTarget.period_start} — {viewTarget.period_end}
            </Text>
            <Table striped verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>SKU</Table.Th>
                  <Table.Th>Product Name</Table.Th>
                  <Table.Th ta="right">Qty</Table.Th>
                  <Table.Th ta="right">Amount</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {(viewTarget.items || []).map((it, i) => (
                  <Table.Tr key={i}>
                    <Table.Td>
                      <Text size="xs" ff="monospace">
                        {it.sku}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">{it.product_name}</Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Text size="xs">{it.qty}</Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Text size="xs">${Number(it.amount || 0).toFixed(2)}</Text>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Stack>
        )}
      </Modal>

      {/* Generate Invoice Modal */}
      <Modal
        opened={Boolean(invTarget)}
        onClose={() => setInvTarget(null)}
        title={`Generate Invoice — ${invTarget?.ss_number || ""}`}
        centered
      >
        <Stack gap="sm">
          <TextInput
            label="Invoice Number"
            value={invNumberInput}
            onChange={(e) => setInvNumberInput(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setInvTarget(null)}>
              Cancel
            </Button>
            <Button loading={invoiceMutation.isPending} onClick={() => invoiceMutation.mutate()}>
              Generate Invoice
            </Button>
          </Group>
        </Stack>
      </Modal>

      <ConfirmModal
        opened={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        title="Revoke Invoice"
        message={`Revoke ${revokeTarget?.inv_number || ""} from ${revokeTarget?.ss_number || ""}?`}
        confirmLabel="Revoke INV"
        confirmColor="orange"
        loading={revokeMutation.isPending}
        onConfirm={() => revokeTarget && revokeMutation.mutate(revokeTarget.id)}
      />

      <ConfirmModal
        opened={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Scan Sales"
        message={`Delete ${deleteTarget?.ss_number || ""} and restore Store Stock?`}
        confirmLabel="Delete"
        confirmColor="red"
        loading={deleteMutation.isPending}
        onConfirm={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
      />
    </>
  );
}

export function ConsignmentScanSalesPage() {
  return (
    <PageContainer
      title="Scan Sales"
      subtitle="Upload Buyer Scan Sales for registered Consignment Goods and deduct Store Stock."
    >
      <ConsignmentScanSalesPanel />
    </PageContainer>
  );
}

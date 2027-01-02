import { useEffect, useMemo, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { IconPlus, IconSearch, IconTrash } from "@tabler/icons-react";
import { OrderFormModal } from "../../../../shared/components/OrderFormModal";
import { fileToBase64 } from "../../../../shared/lib/warehouseUtils";
import {
  formatCtnEa,
  postStockMovement,
  type ExpiryBatchEntry,
  type SupplierOrderRecord,
  type WarehouseInventoryItem,
} from "@/lib/warehouseApi";
import {
  Box,
  Button,
  Divider,
  FileInput,
  Group,
  NumberInput,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Text,
  TextInput,
  notifications,
} from "@/ui";

export type MovementMode =
  | "IN_GRTN"
  | "IN_SO"
  | "OUT_WAREHOUSE"
  | "OUT_QUARANTINE"
  | "ADJUST_UP"
  | "ADJUST_DOWN"
  | "TRANSFER";

interface CreateMovementModalProps {
  opened: boolean;
  onClose: () => void;
  initialMode: MovementMode;
  canAdjust: boolean;
  warehouseSelectData: Array<{ value: string; label: string }>;
  catalogItems: WarehouseInventoryItem[];
  supplierOrders: SupplierOrderRecord[];
  grtnOptions: Array<{ value: string; label: string }>;
  onSubmitted: () => void;
}

export function CreateMovementModal({
  opened,
  onClose,
  initialMode,
  canAdjust,
  warehouseSelectData,
  catalogItems,
  supplierOrders,
  grtnOptions,
  onSubmitted,
}: CreateMovementModalProps) {
  const [moveMode, setMoveMode] = useState<MovementMode>(initialMode);

  useEffect(() => {
    if (opened) {
      setMoveMode(initialMode);
    }
  }, [opened, initialMode]);
  const [moveWhId, setMoveWhId] = useState<string | null>("WH-MAIN");
  const [fromWhId, setFromWhId] = useState<string | null>("WH-MAIN");
  const [toWhId, setToWhId] = useState<string | null>(null);
  const [selectedSoId, setSelectedSoId] = useState<string | null>(null);
  const [selectedGrtnNo, setSelectedGrtnNo] = useState<string | null>(null);
  const [moveReason, setMoveReason] = useState("Damaged");
  const [moveRemark, setMoveRemark] = useState("");
  const [movePhotos, setMovePhotos] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [moveItems, setMoveItems] = useState<
    Array<{ sku: string; qty_ea: number; expiry_batches?: ExpiryBatchEntry[] }>
  >([]);

  const productMap = useMemo(() => {
    const m = new Map<string, WarehouseInventoryItem>();
    for (const p of catalogItems) m.set(p.sku, p);
    return m;
  }, [catalogItems]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return catalogItems.slice(0, 60);
    return catalogItems
      .filter((p) => `${p.sku} ${p.product_name} ${p.brand}`.toLowerCase().includes(q))
      .slice(0, 60);
  }, [catalogItems, search]);

  const soOptions = useMemo(
    () =>
      supplierOrders.map((s) => ({
        value: s.id,
        label: `${s.so_number} — ${s.supplier_name} (${s.status})`,
      })),
    [supplierOrders]
  );

  const handleSelectSo = (soId: string | null) => {
    setSelectedSoId(soId);
    if (!soId) return;
    const so = supplierOrders.find((s) => s.id === soId);
    if (!so) return;
    if (so.warehouse_id) setMoveWhId(so.warehouse_id);
    const productItems = (so.items || []).filter((it) => it.line_type !== "fee");
    setMoveItems(
      productItems.map((it) => ({
        sku: it.sku,
        qty_ea: Math.max(0, (Number(it.ordered_qty_ea) || 0) - (Number(it.received_qty_ea) || 0)),
      }))
    );
  };

  const handleAddPhotos = async (files: File[]) => {
    if (!files || files.length === 0) return;
    const remaining = 8 - movePhotos.length;
    if (remaining <= 0) {
      notifications.show({ title: "Limit Reached", message: "Maximum 8 photos allowed.", color: "orange" });
      return;
    }
    const encoded = await Promise.all(files.slice(0, remaining).map((f) => fileToBase64(f)));
    setMovePhotos([...movePhotos, ...encoded]);
  };

  const addProduct = (sku: string) => {
    setMoveItems((prev) => {
      if (prev.some((x) => x.sku === sku)) return prev;
      return [...prev, { sku, qty_ea: 0 }];
    });
  };

  const submitMut = useMutation({
    mutationFn: async () => {
      const valid = moveItems.filter((it) => it.sku && it.qty_ea > 0);
      if (valid.length === 0) throw new Error("Add at least one item with Qty > 0.");
      if (movePhotos.length < 1 || movePhotos.length > 8) {
        throw new Error("Attach between 1 and 8 photos.");
      }

      const payloadItems = valid.map((it) => {
        const p = productMap.get(it.sku);
        const cleanBatches = (it.expiry_batches || []).filter((b) => (Number(b.qty_ea) || 0) > 0);
        return {
          sku: it.sku,
          product_id: p?.id,
          product_name: p?.product_name || it.sku,
          qty_ea: it.qty_ea,
          ...(cleanBatches.length > 0 ? { expiry_batches: cleanBatches } : {}),
        };
      });

      if (moveMode === "TRANSFER") {
        if (!fromWhId || !toWhId) throw new Error("Select both From and To warehouses.");
        return postStockMovement({
          movement_type: "TRANSFER",
          source: "TRANSFER",
          from_warehouse_id: fromWhId,
          to_warehouse_id: toWhId,
          photos: movePhotos,
          remark: moveRemark,
          items: payloadItems,
        });
      }
      if (moveMode === "IN_GRTN") {
        return postStockMovement({
          warehouse_id: moveWhId || "WH-MAIN",
          movement_type: "IN",
          source: "GRTN",
          grtn_number: selectedGrtnNo || undefined,
          photos: movePhotos,
          remark: moveRemark,
          items: payloadItems,
        });
      }
      if (moveMode === "IN_SO") {
        if (!selectedSoId) throw new Error("Select a Supplier Order (SO).");
        return postStockMovement({
          warehouse_id: moveWhId || "WH-MAIN",
          movement_type: "IN",
          source: "SO",
          so_id: selectedSoId,
          photos: movePhotos,
          remark: moveRemark,
          items: payloadItems,
        });
      }
      if (moveMode === "OUT_WAREHOUSE" || moveMode === "OUT_QUARANTINE") {
        return postStockMovement({
          warehouse_id: moveWhId || "WH-MAIN",
          movement_type: "OUT",
          source: moveMode === "OUT_QUARANTINE" ? "QUARANTINE" : "WAREHOUSE",
          grtn_number: moveMode === "OUT_QUARANTINE" ? selectedGrtnNo || undefined : undefined,
          reason: moveReason,
          photos: movePhotos,
          remark: moveRemark,
          items: payloadItems,
        });
      }
      return postStockMovement({
        warehouse_id: moveWhId || "WH-MAIN",
        movement_type: moveMode,
        source: "ADJUSTMENT",
        photos: movePhotos,
        remark: moveRemark,
        items: payloadItems,
      });
    },
    onSuccess: (res) => {
      const extraMsg = res.grn?.has_extra
        ? ` Created ${res.grn.grn_number} with EXTRA quantity.`
        : res.grn
          ? ` Created ${res.grn.grn_number}.`
          : res.doc_no
            ? ` Ref: ${res.doc_no}.`
            : "";
      notifications.show({
        title: "Stock Movement Recorded",
        message: `Ledger and snapshot updated.${extraMsg}`,
        color: res.grn?.has_extra ? "orange" : "green",
      });
      setMoveItems([]);
      setMovePhotos([]);
      setMoveRemark("");
      onSubmitted();
      onClose();
    },
    onError: (e: Error) => notifications.show({ title: "Error", message: e.message, color: "red" }),
  });

  const leftContent = (
    <Stack gap="sm">
      <Select
        label="Movement Type & Source"
        size="xs"
        value={moveMode}
        onChange={(v) => {
          setMoveMode((v as MovementMode) || "IN_SO");
          setMoveItems([]);
        }}
        data={[
          { value: "IN_SO", label: "Stock In — From Supplier Order (Creates GRN)" },
          { value: "IN_GRTN", label: "Stock In — From GRTN (Quarantine → Available)" },
          { value: "TRANSFER", label: "Transfer Stock Between Warehouses" },
          { value: "OUT_WAREHOUSE", label: "Stock Out (Dispose) — From Warehouse" },
          { value: "OUT_QUARANTINE", label: "Stock Out (Dispose) — From GRTN Quarantine" },
          ...(canAdjust
            ? [
                { value: "ADJUST_UP", label: "Adjustment — Up (+)" },
                { value: "ADJUST_DOWN", label: "Adjustment — Down (-)" },
              ]
            : []),
        ]}
      />

      {moveMode === "TRANSFER" ? (
        <Group grow>
          <Select
            label="From Warehouse"
            size="xs"
            data={warehouseSelectData}
            value={fromWhId}
            onChange={setFromWhId}
          />
          <Select
            label="To Warehouse"
            size="xs"
            data={warehouseSelectData.filter((w) => w.value !== fromWhId)}
            value={toWhId}
            onChange={setToWhId}
          />
        </Group>
      ) : (
        <Select
          label="Warehouse"
          size="xs"
          data={warehouseSelectData}
          value={moveWhId}
          onChange={setMoveWhId}
        />
      )}

      {moveMode === "IN_SO" && (
        <Select
          label="Supplier Order (SO)"
          placeholder="Select Supplier Order"
          size="xs"
          data={soOptions}
          value={selectedSoId}
          onChange={handleSelectSo}
          searchable
        />
      )}

      {(moveMode === "IN_GRTN" || moveMode === "OUT_QUARANTINE") && (
        <Select
          label="GRTN Reference (Optional)"
          placeholder="Select GRTN"
          size="xs"
          data={grtnOptions}
          value={selectedGrtnNo}
          onChange={setSelectedGrtnNo}
          searchable
          clearable
        />
      )}

      {(moveMode === "OUT_WAREHOUSE" || moveMode === "OUT_QUARANTINE") && (
        <Select
          label="Dispose Reason"
          size="xs"
          data={["Damaged", "Expired", "Rejected Return", "Contaminated", "Other"]}
          value={moveReason}
          onChange={(v) => setMoveReason(v || "Damaged")}
        />
      )}

      <FileInput
        label={`Movement Photos (${movePhotos.length}/8 — Min 1, Max 8)`}
        placeholder="Select 1 to 8 photos"
        multiple
        accept="image/*"
        size="xs"
        onChange={(files) => void handleAddPhotos(files)}
      />
      {movePhotos.length > 0 && (
        <Group gap="xs" wrap="wrap">
          {movePhotos.map((src, i) => (
            <Stack key={i} gap={2} align="center">
              <img
                src={src}
                alt={`Photo ${i + 1}`}
                style={{ width: 48, height: 48, objectFit: "cover", borderRadius: 4 }}
              />
              <Button
                size="compact-xs"
                color="red"
                variant="subtle"
                onClick={() => setMovePhotos(movePhotos.filter((_, idx) => idx !== i))}
              >
                Del
              </Button>
            </Stack>
          ))}
        </Group>
      )}

      <TextInput
        label="Remark"
        placeholder="Optional note"
        size="xs"
        value={moveRemark}
        onChange={(e) => setMoveRemark(e.currentTarget.value)}
      />
    </Stack>
  );

  const rightContent = (
    <Stack gap="sm" flex={1} mih={0}>
      <TextInput
        placeholder="Search catalog product to add..."
        size="xs"
        leftSection={<IconSearch size={14} />}
        value={search}
        onChange={(e) => setSearch(e.currentTarget.value)}
      />
      <ScrollArea h={170} style={{ border: "1px solid var(--mantine-color-default-border)", borderRadius: 6 }} p="xs">
        <Stack gap={4}>
          {filteredProducts.map((p) => (
            <Group key={p.sku} justify="space-between" wrap="nowrap">
              <Text size="xs" truncate>
                <strong>{p.sku}</strong> — {p.product_name} ({p.pack_qty} EA/CTN)
              </Text>
              <Button size="compact-xs" variant="default" onClick={() => addProduct(p.sku)}>
                Add
              </Button>
            </Group>
          ))}
        </Stack>
      </ScrollArea>

      <Divider label={`Selected Items (${moveItems.length})`} labelPosition="left" />

      <ScrollArea flex={1} mih={0}>
        {moveItems.length === 0 ? (
          <Text size="xs" c="dimmed" ta="center" py="lg">
            Click "Add" on products above (or select an SO on the left).
          </Text>
        ) : (
          <Stack gap="xs" pr="xs">
            {moveItems.map((row, idx) => {
              const p = productMap.get(row.sku);
              const showExpiry = moveMode === "IN_SO" || moveMode === "IN_GRTN";
              const batches = row.expiry_batches || [];
              return (
                <Paper key={`${row.sku}-${idx}`} withBorder p="xs" radius="sm">
                  <Stack gap={6}>
                    <Group align="center" justify="space-between" wrap="nowrap" gap="xs">
                      <Box style={{ flex: 1, minWidth: 0 }}>
                        <Text size="xs" fw={600} truncate>
                          {row.sku}
                        </Text>
                        <Text size="11px" c="dimmed" truncate>
                          {p?.product_name || row.sku}
                        </Text>
                      </Box>
                      <NumberInput
                        size="xs"
                        w={110}
                        min={0}
                        value={row.qty_ea}
                        onChange={(v) => {
                          const next = [...moveItems];
                          next[idx] = { ...next[idx], qty_ea: Number(v) || 0 };
                          setMoveItems(next);
                        }}
                      />
                      <Text size="xs" c="dimmed" w={95} ta="right">
                        {p ? formatCtnEa(row.qty_ea, p.pack_qty) : "-"}
                      </Text>
                      <Button
                        variant="default"
                        size="xs"
                        c="red"
                        onClick={() => setMoveItems(moveItems.filter((_, i) => i !== idx))}
                        leftSection={<IconTrash size={13} />}
                      >
                        Del
                      </Button>
                    </Group>

                    {showExpiry && (
                      <Stack gap={4} pl={4} style={{ borderLeft: "2px solid var(--mantine-color-default-border)" }}>
                        {batches.map((b, bIdx) => (
                          <Group key={bIdx} gap="xs" wrap="nowrap">
                            <TextInput
                              type="month"
                              size="xs"
                              w={145}
                              placeholder="Expiry Month"
                              value={b.expiry_month}
                              onChange={(e) => {
                                const next = [...moveItems];
                                const nextB = [...(next[idx].expiry_batches || [])];
                                nextB[bIdx] = { ...nextB[bIdx], expiry_month: e.currentTarget.value };
                                next[idx] = { ...next[idx], expiry_batches: nextB };
                                setMoveItems(next);
                              }}
                            />
                            <NumberInput
                              size="xs"
                              w={95}
                              min={0}
                              placeholder="Qty"
                              value={b.qty_ea}
                              onChange={(v) => {
                                const next = [...moveItems];
                                const nextB = [...(next[idx].expiry_batches || [])];
                                nextB[bIdx] = { ...nextB[bIdx], qty_ea: Number(v) || 0 };
                                const sumB = nextB.reduce((s, x) => s + (Number(x.qty_ea) || 0), 0);
                                next[idx] = {
                                  ...next[idx],
                                  expiry_batches: nextB,
                                  qty_ea: sumB > 0 ? sumB : next[idx].qty_ea,
                                };
                                setMoveItems(next);
                              }}
                            />
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              color="red"
                              onClick={() => {
                                const next = [...moveItems];
                                const nextB = (next[idx].expiry_batches || []).filter((_, i) => i !== bIdx);
                                next[idx] = { ...next[idx], expiry_batches: nextB };
                                setMoveItems(next);
                              }}
                            >
                              Remove
                            </Button>
                          </Group>
                        ))}
                        <Box>
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            leftSection={<IconPlus size={12} />}
                            onClick={() => {
                              const next = [...moveItems];
                              const curB = next[idx].expiry_batches || [];
                              const used = curB.reduce((s, x) => s + (Number(x.qty_ea) || 0), 0);
                              const rem = Math.max(0, (Number(next[idx].qty_ea) || 0) - used);
                              next[idx] = {
                                ...next[idx],
                                expiry_batches: [...curB, { expiry_month: "", qty_ea: rem }],
                              };
                              setMoveItems(next);
                            }}
                          >
                            {batches.length === 0 ? "Add Expiry Date (Optional)" : "Split Another Expiry"}
                          </Button>
                        </Box>
                      </Stack>
                    )}
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        )}
      </ScrollArea>
    </Stack>
  );

  return (
    <OrderFormModal
      opened={opened}
      onClose={onClose}
      title={moveMode === "TRANSFER" ? "Transfer Stock Between Warehouses" : "Create Stock In / Out"}
      leftTitle="Movement Details & Photos"
      rightTitle="Product Picker & Quantities"
      leftContent={leftContent}
      rightContent={rightContent}
      submitLabel="Submit Movement"
      submitLoading={submitMut.isPending}
      onSubmit={() => submitMut.mutate()}
    />
  );
}

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { IconPlus, IconSearch, IconTrash } from "@tabler/icons-react";
import { OrderFormModal } from "../../../../shared/components/OrderFormModal";
import {
  fetchSupplierPriceSheetItems,
  fetchSupplierPriceSheets,
} from "@/lib/api";
import { createSupplierOrder } from "@/lib/warehouseApi";
import {
  Anchor,
  Box,
  Button,
  Divider,
  Group,
  Loader,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Text,
  TextInput,
  Textarea,
  UnstyledButton,
  notifications,
} from "@/ui";

interface PoDraftLine {
  key: string;
  line_type: "product" | "fee";
  sku: string;
  product_name: string;
  uom: string;
  pack_size: string;
  packing: number;
  ordered_qty_ea: number;
  unit_price_ea: number;
  description: string;
  expanded: boolean;
}

interface CreateSupplierOrderModalProps {
  opened: boolean;
  onClose: () => void;
  warehouseSelectData: Array<{ value: string; label: string }>;
  supplierOptions: Array<{ value: string; label: string }>;
  onCreated: () => void;
}

function parsePackNum(packSize?: string): number {
  const m = String(packSize || "").match(/\d+/);
  const n = m ? Number(m[0]) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function CreateSupplierOrderModal({
  opened,
  onClose,
  warehouseSelectData,
  supplierOptions,
  onCreated,
}: CreateSupplierOrderModalProps) {
  const [whId, setWhId] = useState<string | null>("WH-MAIN");
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [sheetId, setSheetId] = useState<string | null>(null);
  const [itemSearch, setItemSearch] = useState("");
  const [displayUnit, setDisplayUnit] = useState<"EA" | "CTN">("EA");
  const [remark, setRemark] = useState("");
  const [lines, setLines] = useState<PoDraftLine[]>([]);

  const { data: sheetsData, isLoading: sheetsLoading } = useQuery({
    queryKey: ["supplier-listing-sheets-for-po", supplierId],
    queryFn: () => fetchSupplierPriceSheets(supplierId || undefined),
    enabled: Boolean(opened && supplierId),
  });
  const sheets = sheetsData?.sheets ?? [];

  // Auto-select sheet when supplier has exactly 1 sheet
  useEffect(() => {
    if (!supplierId) {
      setSheetId(null);
      return;
    }
    if (sheets.length === 1) {
      setSheetId(sheets[0].id);
    } else if (sheets.length > 1 && !sheets.some((s) => s.id === sheetId)) {
      setSheetId(null);
    } else if (sheets.length === 0) {
      setSheetId(null);
    }
  }, [supplierId, sheets, sheetId]);

  const { data: sheetItemsData, isLoading: itemsLoading } = useQuery({
    queryKey: ["supplier-listing-items-for-po", sheetId],
    queryFn: () => fetchSupplierPriceSheetItems({ sheetId: sheetId || undefined }),
    enabled: Boolean(opened && sheetId),
  });

  const activeSheetItems = useMemo(() => {
    const all = (sheetItemsData?.items ?? []).filter(
      (it) => String(it.status || "Active").toLowerCase() === "active"
    );
    const q = itemSearch.trim().toLowerCase();
    if (!q) return all;
    return all.filter((it) =>
      `${it.product_sku || ""} ${it.supplier_sku || ""} ${it.supplier_product_name || ""}`
        .toLowerCase()
        .includes(q)
    );
  }, [sheetItemsData, itemSearch]);

  const selectedSupplierName =
    supplierOptions.find((s) => s.value === supplierId)?.label || "";
  const selectedSheet = sheets.find((s) => s.id === sheetId) || null;

  const addProductFromSheet = (it: (typeof activeSheetItems)[number]) => {
    const sku = it.product_sku || it.supplier_sku || it.id;
    const name = it.supplier_product_name || sku;
    const pack = parsePackNum(it.pack_size);
    const priceEa = Number(it.cost_price) || 0;

    setLines((prev) => [
      ...prev,
      {
        key: `${sku}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        line_type: "product",
        sku,
        product_name: name,
        uom: it.uom || "EA",
        pack_size: it.pack_size || "",
        packing: pack,
        ordered_qty_ea: pack > 0 ? pack : 1,
        unit_price_ea: priceEa,
        description: "",
        expanded: false,
      },
    ]);
  };

  const addFeeLine = () => {
    setLines((prev) => [
      ...prev,
      {
        key: `FEE-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        line_type: "fee",
        sku: "FEE",
        product_name: "Freight / Handling Fee",
        uom: "EA",
        pack_size: "",
        packing: 0,
        ordered_qty_ea: 1,
        unit_price_ea: 0,
        description: "",
        expanded: true,
      },
    ]);
  };

  const grandTotal = useMemo(
    () => lines.reduce((sum, l) => sum + l.ordered_qty_ea * l.unit_price_ea, 0),
    [lines]
  );

  const createMut = useMutation({
    mutationFn: async () => {
      if (!supplierId || !selectedSupplierName) throw new Error("Select a Supplier.");
      if (sheets.length > 0 && !sheetId) {
        throw new Error("Select a Supplier Listing Sheet (cannot mix different origin/freight sheets).");
      }
      if (lines.length === 0) throw new Error("Add at least one item or fee line.");
      return createSupplierOrder({
        warehouse_id: whId || "WH-MAIN",
        sheet_id: sheetId || "",
        sheet_name: selectedSheet?.name || "",
        display_unit: displayUnit,
        supplier_id: supplierId,
        supplier_name: selectedSupplierName,
        remark,
        items: lines.map((l) => ({
          line_type: l.line_type,
          sku: l.sku,
          product_name: l.product_name,
          uom: l.uom,
          pack_size: l.pack_size,
          packing: l.packing,
          description: l.description,
          ordered_qty_ea: l.ordered_qty_ea,
          unit_price_ea: l.unit_price_ea,
        })),
      });
    },
    onSuccess: (res) => {
      notifications.show({
        title: "Supplier Order Created",
        message: `${res.order.so_number} created.`,
        color: "green",
      });
      setSupplierId(null);
      setSheetId(null);
      setLines([]);
      setRemark("");
      onCreated();
      onClose();
    },
    onError: (e: Error) => notifications.show({ title: "Error", message: e.message, color: "red" }),
  });

  const leftContent = (
    <Stack gap="sm">
      <Select
        label="Receiving Warehouse"
        size="xs"
        data={warehouseSelectData}
        value={whId}
        onChange={setWhId}
      />
      <Select
        label="Supplier"
        placeholder="Select registered supplier"
        size="xs"
        data={supplierOptions}
        value={supplierId}
        onChange={(v) => {
          setSupplierId(v);
          setSheetId(null);
          setLines([]);
        }}
        searchable
        required
      />
      {supplierId && (
        <Select
          label={`Supplier Listing Sheet ${sheets.length > 1 ? "(Required — 1 sheet per PO)" : ""}`}
          placeholder={sheetsLoading ? "Loading sheets..." : "Select origin / freight sheet"}
          size="xs"
          data={sheets.map((s) => ({
            value: s.id,
            label: `${s.name}${s.origin ? ` (${s.origin})` : ""}`,
          }))}
          value={sheetId}
          onChange={(v) => {
            setSheetId(v);
            setLines([]);
          }}
          disabled={sheetsLoading}
          required={sheets.length > 1}
        />
      )}

      <Divider label="Listed Products (Selected Sheet Only)" labelPosition="left" />

      {!supplierId ? (
        <Text size="xs" c="dimmed">
          Select a Supplier to load their listing sheets and products.
        </Text>
      ) : sheets.length > 1 && !sheetId ? (
        <Text size="xs" c="orange">
          This supplier has {sheets.length} sheets. Select a sheet above to view its products.
        </Text>
      ) : (
        <Stack gap="xs">
          <TextInput
            placeholder="Search supplier listing products..."
            size="xs"
            leftSection={<IconSearch size={14} />}
            value={itemSearch}
            onChange={(e) => setItemSearch(e.currentTarget.value)}
          />
          {itemsLoading ? (
            <Loader size="xs" />
          ) : activeSheetItems.length === 0 ? (
            <Text size="xs" c="dimmed">
              No active products found in this supplier sheet.
            </Text>
          ) : (
            <Stack gap={6}>
              {activeSheetItems.map((it) => {
                const sku = it.product_sku || it.supplier_sku || it.id;
                const name = it.supplier_product_name || sku;
                return (
                  <Paper key={it.id} withBorder p="xs" radius="sm">
                    <Group justify="space-between" wrap="nowrap" gap="xs">
                      <Box style={{ minWidth: 0 }}>
                        <Text size="xs" fw={600} truncate>
                          {sku} — {name}
                        </Text>
                        <Text size="11px" c="dimmed">
                          Cost: ${Number(it.cost_price || 0).toFixed(2)} / EA · Pack:{" "}
                          {it.pack_size || "N/A"}
                        </Text>
                      </Box>
                      <Button
                        size="compact-xs"
                        variant="default"
                        onClick={() => addProductFromSheet(it)}
                      >
                        Add
                      </Button>
                    </Group>
                  </Paper>
                );
              })}
            </Stack>
          )}
        </Stack>
      )}
    </Stack>
  );

  const rightContent = (
    <Stack gap="sm" flex={1} mih={0}>
      <Group justify="space-between" align="center" wrap="wrap">
        <Group gap="xs">
          <Text size="xs" fw={600}>
            Display Unit:
          </Text>
          <SegmentedControl
            size="xs"
            value={displayUnit}
            onChange={(v) => setDisplayUnit((v as "EA" | "CTN") || "EA")}
            data={[
              { label: "EA", value: "EA" },
              { label: "CTN", value: "CTN" },
            ]}
          />
        </Group>
        <Button
          size="xs"
          variant="default"
          leftSection={<IconPlus size={14} />}
          onClick={addFeeLine}
        >
          Add Fee / Other Line
        </Button>
      </Group>

      <ScrollArea flex={1} mih={0}>
        {lines.length === 0 ? (
          <Text size="xs" c="dimmed" ta="center" py="xl">
            Add products from the left panel or click "Add Fee / Other Line".
          </Text>
        ) : (
          <Stack gap={6} pr="xs">
            {/* Single Column Header */}
            <Group
              px="xs"
              py={6}
              gap="xs"
              wrap="nowrap"
              style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
            >
              <Text size="xs" fw={600} c="dimmed" style={{ flex: 1, minWidth: 160 }}>
                Item / Description
              </Text>
              <Text size="xs" fw={600} c="dimmed" w={85}>
                Packing
              </Text>
              <Text size="xs" fw={600} c="dimmed" w={95}>
                {displayUnit === "CTN" ? "Qty (CTN)" : "Qty (EA)"}
              </Text>
              <Text size="xs" fw={600} c="dimmed" w={95}>
                {displayUnit === "CTN" ? "Price / CTN" : "Price / EA"}
              </Text>
              <Text size="xs" fw={600} c="dimmed" w={75} ta="right">
                Total
              </Text>
              <Text size="xs" fw={600} c="dimmed" w={32} ta="center" />
            </Group>

            {lines.map((line, idx) => {
              const pack = line.packing > 0 ? line.packing : 0;
              const isCtnMode = displayUnit === "CTN" && pack > 0 && line.line_type === "product";
              const shownQty = isCtnMode ? line.ordered_qty_ea / pack : line.ordered_qty_ea;
              const shownPrice = isCtnMode ? line.unit_price_ea * pack : line.unit_price_ea;
              const lineTotal = line.ordered_qty_ea * line.unit_price_ea;

              return (
                <Paper key={line.key} withBorder p="xs" radius="sm">
                  <Stack gap="xs">
                    <Group align="center" gap="xs" wrap="nowrap">
                      <Box style={{ flex: 1, minWidth: 160 }}>
                        {line.line_type === "fee" ? (
                          <Group gap="xs" wrap="nowrap">
                            <TextInput
                              placeholder="Fee / Other Description"
                              size="xs"
                              style={{ flex: 1 }}
                              value={line.product_name}
                              onChange={(e) => {
                                const next = [...lines];
                                next[idx] = { ...next[idx], product_name: e.currentTarget.value };
                                setLines(next);
                              }}
                            />
                            <Anchor
                              size="11px"
                              style={{ whiteSpace: "nowrap" }}
                              onClick={() => {
                                const next = [...lines];
                                next[idx] = { ...next[idx], expanded: !next[idx].expanded };
                                setLines(next);
                              }}
                            >
                              {line.expanded ? "hide note" : "add note"}
                            </Anchor>
                          </Group>
                        ) : (
                          <Box>
                            <Group gap={8} wrap="nowrap">
                              <Text size="xs" fw={600} truncate>
                                {line.sku}
                              </Text>
                              <Anchor
                                size="11px"
                                style={{ whiteSpace: "nowrap" }}
                                onClick={() => {
                                  const next = [...lines];
                                  next[idx] = { ...next[idx], expanded: !next[idx].expanded };
                                  setLines(next);
                                }}
                              >
                                {line.expanded ? "hide note" : "add note"}
                              </Anchor>
                            </Group>
                            <Text size="11px" c="dimmed" truncate>
                              {line.product_name}
                            </Text>
                          </Box>
                        )}
                      </Box>

                      <NumberInput
                        aria-label="Packing"
                        size="xs"
                        w={85}
                        min={0}
                        value={line.packing}
                        placeholder="N/A"
                        onChange={(v) => {
                          const next = [...lines];
                          next[idx] = { ...next[idx], packing: Math.max(0, Number(v) || 0) };
                          setLines(next);
                        }}
                      />

                      <NumberInput
                        aria-label="Quantity"
                        size="xs"
                        w={95}
                        min={0}
                        decimalScale={isCtnMode ? 2 : 0}
                        value={Number(shownQty.toFixed(2))}
                        onChange={(v) => {
                          const val = Math.max(0, Number(v) || 0);
                          const next = [...lines];
                          next[idx] = {
                            ...next[idx],
                            ordered_qty_ea: isCtnMode ? Math.round(val * pack) : val,
                          };
                          setLines(next);
                        }}
                      />

                      <NumberInput
                        aria-label="Unit Price"
                        size="xs"
                        w={95}
                        min={0}
                        decimalScale={2}
                        value={Number(shownPrice.toFixed(2))}
                        onChange={(v) => {
                          const val = Math.max(0, Number(v) || 0);
                          const next = [...lines];
                          next[idx] = {
                            ...next[idx],
                            unit_price_ea: isCtnMode ? val / pack : val,
                          };
                          setLines(next);
                        }}
                      />

                      <Box w={75} ta="right">
                        <Text size="xs" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                          ${lineTotal.toFixed(2)}
                        </Text>
                      </Box>

                      <UnstyledButton
                        w={32}
                        aria-label="Delete line"
                        onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          color: "var(--mantine-color-red-6)",
                          cursor: "pointer",
                        }}
                      >
                        <IconTrash size={15} stroke={1.7} />
                      </UnstyledButton>
                    </Group>

                    {line.packing === 0 && (
                      <Text size="11px" c="dimmed">
                        Packing: N/A
                      </Text>
                    )}

                    {line.expanded && (
                      <Textarea
                        placeholder="Line description / remark..."
                        size="xs"
                        minRows={2}
                        value={line.description}
                        onChange={(e) => {
                          const next = [...lines];
                          next[idx] = { ...next[idx], description: e.currentTarget.value };
                          setLines(next);
                        }}
                      />
                    )}
                  </Stack>
                </Paper>
              );
            })}
          </Stack>
        )}
      </ScrollArea>

      <Divider />
      <Group align="flex-end" justify="space-between" gap="md">
        <Textarea
          label="PO Remark"
          placeholder="Optional supplier order remark"
          size="xs"
          minRows={1}
          style={{ flex: 1 }}
          value={remark}
          onChange={(e) => setRemark(e.currentTarget.value)}
        />
        <Box ta="right">
          <Text size="xs" c="dimmed">
            Grand Total ({lines.length} lines)
          </Text>
          <Text size="md" fw={700} style={{ fontVariantNumeric: "tabular-nums" }}>
            ${grandTotal.toFixed(2)}
          </Text>
        </Box>
      </Group>
    </Stack>
  );

  return (
    <OrderFormModal
      opened={opened}
      onClose={onClose}
      title="Create Purchase Order to Supplier"
      leftTitle="Supplier & Listing Sheet"
      rightTitle="Order Lines"
      leftContent={leftContent}
      rightContent={rightContent}
      submitLabel="Create Supplier Order"
      submitLoading={createMut.isPending}
      submitDisabled={lines.length === 0 || !supplierId}
      onSubmit={() => createMut.mutate()}
    />
  );
}

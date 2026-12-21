import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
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
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconAlertTriangle, IconChevronDown } from "@tabler/icons-react";
import {
  quickRegisterBuyerListingItem,
  type ParsedPoLineItem,
} from "@/lib/api";

export interface PoListingCatalogProduct {
  sku: string;
  product_name: string;
  uom: string;
  pack_size: string;
  cost_price?: number | null;
  market_price?: number | null;
}

export interface PoListingDraftPo {
  purchase_order_number: string;
  items: ParsedPoLineItem[];
}

interface RowEditState {
  sku: string;
  buyer_sku: string;
  uom: string;
  pack_size: string;
  listing_type: string;
  cost_price: number | "";
  buyer_price: number | "";
  market_price: number | "";
  saving: boolean;
}

export interface PoListingReviewModalProps {
  opened: boolean;
  buyerId: string | null;
  buyerName: string;
  hasListingSheet: boolean;
  isCreatingSheet: boolean;
  onCreateListingSheet: () => Promise<void>;
  draftPos: PoListingDraftPo[];
  catalogProducts: PoListingCatalogProduct[];
  actorName: string;
  onRegisterItemSuccess: (payload: {
    matchBuyerSku: string;
    matchDescription: string;
    sku: string;
    product_name: string;
    buyer_sku: string;
    buyer_price: number | null;
    uom: string;
    pack_size: string;
    created_sheet: boolean;
  }) => void;
  onSkipItemByKey: (matchBuyerSku: string, matchDescription: string) => void;
  onContinueToOrderForm: () => void;
  onCancel: () => void;
}

const CARTON_UOM_RE = /(?:\b(ctn|carton|case|cs|box|ct)\b|^\d+\s*[x×*])/i;

function parsePackCount(packSize?: string | null): number {
  const raw = String(packSize || "").trim();
  if (!raw) return 1;
  const xMatch = raw.match(/^(\d+)\s*[x×*]/i);
  if (xMatch) return Math.max(1, Number(xMatch[1]));
  const numMatch = raw.match(/(\d+)/);
  return numMatch ? Math.max(1, Number(numMatch[1])) : 1;
}

function computeUnitBuyerPrice(item: ParsedPoLineItem, packCount: number): number | "" {
  const isCarton = CARTON_UOM_RE.test(String(item.raw_uom || ""));
  if (isCarton && !item.is_carton_converted && packCount > 1) {
    const cartonPrice =
      item.total_amount > 0 && item.raw_qty > 0
        ? item.total_amount / item.raw_qty
        : Number(item.unit_price || 0);
    if (Number.isFinite(cartonPrice) && cartonPrice > 0) {
      return Number((cartonPrice / packCount).toFixed(4));
    }
  }
  return item.unit_price != null && Number.isFinite(Number(item.unit_price))
    ? Number(item.unit_price)
    : "";
}

function buildGroupKey(item: ParsedPoLineItem): string {
  const bSku = String(item.buyer_sku || "").trim().toUpperCase();
  if (bSku) return `BSKU:${bSku}`;
  const desc = String(item.description || item.product_name || "").trim().toUpperCase();
  return `DESC:${desc}`;
}

export const PoListingReviewModal: React.FC<PoListingReviewModalProps> = ({
  opened,
  buyerId,
  buyerName,
  hasListingSheet,
  isCreatingSheet,
  onCreateListingSheet,
  draftPos,
  catalogProducts,
  actorName,
  onRegisterItemSuccess,
  onSkipItemByKey,
  onContinueToOrderForm,
  onCancel,
}) => {
  const [rowEdits, setRowEdits] = useState<Record<string, RowEditState>>({});

  const catalogBySku = useMemo(() => {
    const map = new Map<string, PoListingCatalogProduct>();
    for (const p of catalogProducts) {
      map.set(p.sku.trim().toUpperCase(), p);
    }
    return map;
  }, [catalogProducts]);

  const catalogOptions = useMemo(
    () =>
      catalogProducts.map((p) => ({
        value: p.sku,
        label: `${p.sku} — ${p.product_name}`,
      })),
    [catalogProducts]
  );

  // Deduplicate unlisted items across all POs by Buyer SKU (or Description if Buyer SKU empty)
  const unlistedRows = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<{
      key: string;
      matchBuyerSku: string;
      matchDescription: string;
      item: ParsedPoLineItem;
    }> = [];
    for (const po of draftPos) {
      for (const item of po.items || []) {
        if (item.exclude_from_do || String(item.sku || "").trim()) continue;
        const key = buildGroupKey(item);
        if (seen.has(key)) continue;
        seen.add(key);
        list.push({
          key,
          matchBuyerSku: String(item.buyer_sku || "").trim(),
          matchDescription: String(item.description || item.product_name || "").trim(),
          item,
        });
      }
    }
    return list;
  }, [draftPos]);

  useEffect(() => {
    if (!opened) {
      setRowEdits({});
      return;
    }
    setRowEdits((prev) => {
      const next: Record<string, RowEditState> = {};
      for (const row of unlistedRows) {
        const it = row.item;
        const existing = prev[row.key];
        const rawBuyerPrice = computeUnitBuyerPrice(
          it,
          Math.max(1, Number(it.packing || 1))
        );
        next[row.key] = existing ?? {
          sku: "",
          buyer_sku: String(it.buyer_sku || "").trim(),
          uom: it.raw_uom || "CTN",
          pack_size: it.packing > 1 ? String(it.packing) : "",
          listing_type: "Standard",
          cost_price: "",
          buyer_price:
            typeof rawBuyerPrice === "number" && Number.isFinite(rawBuyerPrice)
              ? rawBuyerPrice
              : "",
          market_price: "",
          saving: false,
        };
      }
      return next;
    });
  }, [opened, unlistedRows]);

  const handleSelectSku = (key: string, nextSku: string | null, item: ParsedPoLineItem) => {
    const sku = (nextSku || "").trim();
    const cat = sku ? catalogBySku.get(sku.toUpperCase()) : undefined;
    const nextPackSize = cat?.pack_size || (item.packing > 1 ? String(item.packing) : "");
    const packCount = parsePackCount(nextPackSize);
    const computedBuyerPrice = computeUnitBuyerPrice(item, packCount);
    setRowEdits((prev) => {
      const cur = prev[key] || {
        sku: "",
        buyer_sku: "",
        uom: item.raw_uom || "CTN",
        pack_size: "",
        listing_type: "Standard",
        cost_price: "",
        buyer_price: "",
        market_price: "",
        saving: false,
      };
      return {
        ...prev,
        [key]: {
          ...cur,
          sku,
          uom: cat?.uom || cur.uom || "CTN",
          pack_size: nextPackSize || cur.pack_size,
          cost_price: cat?.cost_price != null ? Number(cat.cost_price) : "",
          buyer_price: computedBuyerPrice !== "" ? computedBuyerPrice : cur.buyer_price,
          market_price:
            cur.market_price !== ""
              ? cur.market_price
              : cat?.market_price != null
                ? Number(cat.market_price)
                : "",
        },
      };
    });
  };

  const handleSaveLine = async (row: {
    key: string;
    matchBuyerSku: string;
    matchDescription: string;
    item: ParsedPoLineItem;
  }) => {
    if (!buyerId) return;
    const edit = rowEdits[row.key];
    const sku = (edit?.sku || "").trim();
    const buyerSku = (edit?.buyer_sku || "").trim();

    if (!buyerSku) {
      notifications.show({
        color: "red",
        title: "Buyer SKU Required",
        message: "Buyer SKU is mandatory before saving to buyer listing.",
      });
      return;
    }
    if (!sku) {
      notifications.show({
        color: "yellow",
        title: "Assign SKU Required",
        message: "Please select an internal catalog SKU for this item.",
      });
      return;
    }

    const cat = catalogBySku.get(sku.toUpperCase());
    const buyerPrice =
      edit?.buyer_price !== "" && Number.isFinite(Number(edit?.buyer_price))
        ? Number(edit.buyer_price)
        : null;
    const costPrice =
      edit?.cost_price !== "" && Number.isFinite(Number(edit?.cost_price))
        ? Number(edit.cost_price)
        : cat?.cost_price ?? null;
    const marketPrice =
      edit?.market_price !== "" && Number.isFinite(Number(edit?.market_price))
        ? Number(edit.market_price)
        : null;
    const uom = (edit?.uom || cat?.uom || row.item.raw_uom || "CTN").trim();
    const packSize = (edit?.pack_size || cat?.pack_size || "").trim();
    const listingType = (edit?.listing_type || "Standard").trim();

    setRowEdits((prev) => ({
      ...prev,
      [row.key]: { ...prev[row.key], saving: true },
    }));

    try {
      const res = await quickRegisterBuyerListingItem({
        buyer_id: buyerId,
        buyer_name: buyerName,
        product_sku: sku,
        product_name: cat?.product_name || row.item.product_name || sku,
        buyer_sku: buyerSku,
        cost_price: costPrice,
        buyer_price: buyerPrice,
        market_price: marketPrice,
        uom,
        pack_size: packSize,
        listing_type: listingType,
        action_by: actorName,
      });

      onRegisterItemSuccess({
        matchBuyerSku: row.matchBuyerSku,
        matchDescription: row.matchDescription,
        sku,
        product_name: cat?.product_name || row.item.product_name || row.item.description || sku,
        buyer_sku: buyerSku,
        buyer_price: buyerPrice,
        uom,
        pack_size: packSize,
        created_sheet: res.created_sheet,
      });

      notifications.show({
        color: "green",
        title: res.created_sheet ? "Sheet Created & Item Listed" : "Item Listed",
        message: `${buyerSku} → ${sku} saved to ${res.sheet_name}.`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Register Failed",
        message: err instanceof Error ? err.message : "Could not save listing item.",
      });
    } finally {
      setRowEdits((prev) =>
        prev[row.key]
          ? { ...prev, [row.key]: { ...prev[row.key], saving: false } }
          : prev
      );
    }
  };

  return (
    <Modal
      opened={opened}
      onClose={onCancel}
      title={`Unlisted PO Items — ${buyerName || "Buyer"}`}
      size="96%"
      centered
      closeOnClickOutside={false}
    >
      <Stack gap="sm">
        {!hasListingSheet && (
          <Alert
            color="orange"
            variant="light"
            icon={<IconAlertTriangle size={16} />}
            title="Buyer Has No Listing Sheet"
          >
            <Group justify="space-between" align="center" wrap="wrap" gap="xs">
              <Text size="xs">
                &ldquo;{buyerName}&rdquo; does not have a listing sheet yet. Register a sheet now
                or save any item below to create it automatically.
              </Text>
              <Button
                size="xs"
                loading={isCreatingSheet}
                onClick={() => void onCreateListingSheet()}
              >
                Register Listing Sheet
              </Button>
            </Group>
          </Alert>
        )}

        <Box
          style={{
            border: "1px solid var(--mantine-color-default-border)",
            borderRadius: "var(--mantine-radius-default)",
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            height: "54vh",
            minHeight: 320,
          }}
        >
          <ScrollArea flex={1}>
            <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
              <Table.Thead bg="var(--mantine-color-body)">
                <Table.Tr>
                  <Table.Th style={{ minWidth: 120 }}>Buyer SKU *</Table.Th>
                  <Table.Th style={{ minWidth: 200 }}>Description</Table.Th>
                  <Table.Th style={{ minWidth: 210 }}>Assign SKU</Table.Th>
                  <Table.Th style={{ width: 84 }}>UOM</Table.Th>
                  <Table.Th style={{ width: 92 }}>Pack Size</Table.Th>
                  <Table.Th style={{ width: 96 }}>Land Cost</Table.Th>
                  <Table.Th style={{ width: 105 }}>Buyer Cost</Table.Th>
                  <Table.Th style={{ width: 96 }}>RSP</Table.Th>
                  <Table.Th style={{ width: 118 }}>Type</Table.Th>
                  <Table.Th style={{ width: 120 }} ta="right">
                    Action
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {unlistedRows.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={10}>
                      <Text size="xs" c="dimmed" ta="center" py="xl">
                        All unlisted items have been registered or skipped. Click Continue to Order
                        Form.
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  unlistedRows.map((row) => {
                    const { item } = row;
                    const edit = rowEdits[row.key] || {
                      sku: "",
                      buyer_sku: String(item.buyer_sku || "").trim(),
                      uom: item.raw_uom || "CTN",
                      pack_size: item.packing > 1 ? String(item.packing) : "",
                      listing_type: "Standard",
                      cost_price: "",
                      buyer_price: "",
                      market_price: "",
                      saving: false,
                    };

                    return (
                      <Table.Tr key={row.key}>
                        <Table.Td>
                          <TextInput
                            size="xs"
                            required
                            placeholder="Mandatory"
                            value={edit.buyer_sku}
                            error={!edit.buyer_sku.trim()}
                            onChange={(e) => {
                              const val = e.currentTarget.value;
                              setRowEdits((prev) => ({
                                ...prev,
                                [row.key]: { ...edit, buyer_sku: val },
                              }));
                            }}
                          />
                        </Table.Td>

                        <Table.Td>
                          <Text size="xs" fw={500} lineClamp={2}>
                            {item.description || item.product_name || "-"}
                          </Text>
                        </Table.Td>

                        <Table.Td>
                          <Select
                            size="xs"
                            searchable
                            clearable
                            placeholder="Search catalog SKU..."
                            data={catalogOptions}
                            value={edit.sku || null}
                            onChange={(val) => handleSelectSku(row.key, val, item)}
                          />
                        </Table.Td>

                        <Table.Td>
                          <Select
                            size="xs"
                            data={["CTN", "EA", "PACK", "BOX", "PCS"]}
                            value={edit.uom || "CTN"}
                            onChange={(val) =>
                              setRowEdits((prev) => ({
                                ...prev,
                                [row.key]: { ...edit, uom: val || "CTN" },
                              }))
                            }
                          />
                        </Table.Td>

                        <Table.Td>
                          <TextInput
                            size="xs"
                            placeholder="e.g. 12"
                            value={edit.pack_size}
                            onChange={(e) => {
                              const val = e.currentTarget.value;
                              const nextPack = parsePackCount(val);
                              const nextBuyerPrice = computeUnitBuyerPrice(item, nextPack);
                              setRowEdits((prev) => ({
                                ...prev,
                                [row.key]: {
                                  ...edit,
                                  pack_size: val,
                                  ...(nextBuyerPrice !== "" ? { buyer_price: nextBuyerPrice } : {}),
                                },
                              }));
                            }}
                          />
                        </Table.Td>

                        <Table.Td>
                          <NumberInput
                            size="xs"
                            readOnly
                            hideControls
                            decimalScale={2}
                            fixedDecimalScale
                            placeholder="-"
                            value={edit.cost_price}
                            styles={{ input: { fontVariantNumeric: "tabular-nums" } }}
                          />
                        </Table.Td>

                        <Table.Td>
                          <NumberInput
                            size="xs"
                            hideControls
                            min={0}
                            decimalScale={4}
                            placeholder="0.00"
                            value={edit.buyer_price}
                            styles={{ input: { fontVariantNumeric: "tabular-nums" } }}
                            onChange={(val) =>
                              setRowEdits((prev) => ({
                                ...prev,
                                [row.key]: {
                                  ...edit,
                                  buyer_price: val === "" ? "" : Number(val),
                                },
                              }))
                            }
                          />
                        </Table.Td>

                        <Table.Td>
                          <NumberInput
                            size="xs"
                            hideControls
                            min={0}
                            decimalScale={2}
                            fixedDecimalScale
                            placeholder="0.00"
                            value={edit.market_price}
                            styles={{ input: { fontVariantNumeric: "tabular-nums" } }}
                            onChange={(val) =>
                              setRowEdits((prev) => ({
                                ...prev,
                                [row.key]: {
                                  ...edit,
                                  market_price: val === "" ? "" : Number(val),
                                },
                              }))
                            }
                          />
                        </Table.Td>

                        <Table.Td>
                          <Select
                            size="xs"
                            data={["Standard", "Permanent", "Promotion", "Temporary"]}
                            value={edit.listing_type || "Standard"}
                            onChange={(val) =>
                              setRowEdits((prev) => ({
                                ...prev,
                                [row.key]: { ...edit, listing_type: val || "Standard" },
                              }))
                            }
                          />
                        </Table.Td>

                        <Table.Td ta="right">
                          <Button.Group style={{ justifyContent: "flex-end" }}>
                            <Button
                              size="xs"
                              variant="default"
                              loading={edit.saving}
                              onClick={() => void handleSaveLine(row)}
                            >
                              Save
                            </Button>
                            <Menu position="bottom-end" withinPortal>
                              <Menu.Target>
                                <Button
                                  size="xs"
                                  variant="default"
                                  px={6}
                                  disabled={edit.saving}
                                >
                                  <IconChevronDown size={12} />
                                </Button>
                              </Menu.Target>
                              <Menu.Dropdown>
                                <Menu.Item
                                  color="red"
                                  onClick={() =>
                                    onSkipItemByKey(row.matchBuyerSku, row.matchDescription)
                                  }
                                >
                                  Skip
                                </Menu.Item>
                              </Menu.Dropdown>
                            </Menu>
                          </Button.Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })
                )}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        </Box>

        <Group justify="space-between" align="center" pt="xs">
          <Text size="xs" c="dimmed">
            {unlistedRows.length} unlisted item{unlistedRows.length === 1 ? "" : "s"} remaining
          </Text>
          <Group gap="xs">
            <Button variant="default" size="xs" onClick={onCancel}>
              Cancel
            </Button>
            <Button size="xs" onClick={onContinueToOrderForm}>
              Continue to Order Form
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
};

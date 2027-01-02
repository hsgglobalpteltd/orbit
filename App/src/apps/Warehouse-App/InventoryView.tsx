import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Center,
  Group,
  Loader,
  Select,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconChevronLeft, IconQrcode, IconSearch } from '@tabler/icons-react';
import {
  formatCtnEa,
  formatExpiryMonth,
  formatGmt8Date,
  getSgTodayIso,
} from '../../../../shared/lib/warehouseUtils';
import {
  fetchInventory,
  fetchLocations,
  fetchSkuStockCard,
  type StockCardLedgerRow,
  type WarehouseInventoryItem,
  type WarehouseLocation,
} from './api';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { ProductThumb } from './ProductThumb';

export const InventoryView: React.FC<{ refreshSignal: number }> = ({ refreshSignal }) => {
  const [locations, setLocations] = useState<WarehouseLocation[]>([]);
  const [warehouseId, setWarehouseId] = useState<string>('ALL');
  const [selectedDate, setSelectedDate] = useState<string>(getSgTodayIso);
  const [brandFilter, setBrandFilter] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [items, setItems] = useState<WarehouseInventoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Detail view
  const [selectedItem, setSelectedItem] = useState<WarehouseInventoryItem | null>(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [ledgerRows, setLedgerRows] = useState<StockCardLedgerRow[]>([]);

  useEffect(() => {
    void fetchLocations()
      .then((res) => setLocations((res.locations || []).filter((l) => l.is_active !== false)))
      .catch(() => {});
  }, []);

  const loadInventory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchInventory(selectedDate, warehouseId);
      setItems(res.items || []);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Inventory Error',
        message: err instanceof Error ? err.message : 'Failed to load inventory.',
      });
    } finally {
      setLoading(false);
    }
  }, [selectedDate, warehouseId]);

  useEffect(() => {
    void loadInventory();
  }, [loadInventory, refreshSignal]);

  const openDetail = async (item: WarehouseInventoryItem) => {
    setSelectedItem(item);
    setLedgerLoading(true);
    try {
      const res = await fetchSkuStockCard(item.sku, warehouseId);
      setLedgerRows((res.records || []).slice(0, 30));
    } catch {
      setLedgerRows([]);
    } finally {
      setLedgerLoading(false);
    }
  };

  const warehouseOptions = useMemo(
    () => [
      { value: 'ALL', label: 'All Warehouses' },
      ...locations.map((l) => ({ value: l.id, label: l.name })),
    ],
    [locations]
  );

  const brandOptions = useMemo(() => {
    const set = new Set<string>();
    for (const it of items) set.add(it.brand || 'Unbranded');
    return [
      { value: 'ALL', label: 'All Brands' },
      ...Array.from(set)
        .sort((a, b) => a.localeCompare(b))
        .map((b) => ({ value: b, label: b })),
    ];
  }, [items]);

  const filteredItems = useMemo(() => {
    const tokens = search
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    return items.filter((it) => {
      if (brandFilter !== 'ALL' && (it.brand || 'Unbranded') !== brandFilter) return false;
      if (tokens.length > 0) {
        const hay = `${it.sku} ${it.product_name} ${it.brand} ${it.single_barcode} ${it.carton_barcode}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) return false;
      }
      return true;
    });
  }, [items, brandFilter, search]);

  if (selectedItem) {
    return (
      <Box flex={1} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }} bg="white">
        <Group
          px="md"
          py="xs"
          justify="space-between"
          style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}
        >
          <Button
            size="compact-xs"
            variant="subtle"
            color="dark"
            leftSection={<IconChevronLeft size={15} />}
            onClick={() => setSelectedItem(null)}
          >
            Back to Inventory
          </Button>
          <Text size="xs" fw={700} c="#166534">
            {selectedItem.sku}
          </Text>
        </Group>

        <Box flex={1} style={{ overflowY: 'auto' }}>
          <Box px="md" py="sm" style={{ borderBottom: '1px solid #F1F5F9' }}>
            <Group wrap="nowrap" gap="sm" align="flex-start">
              <ProductThumb
                src={selectedItem.image_url}
                alt={selectedItem.product_name}
                size={64}
              />
              <Box miw={0} flex={1}>
                <Text size="md" fw={700} c="dark">
                  {selectedItem.product_name}
                </Text>
                <Text size="xs" c="dimmed" mt={2}>
                  {selectedItem.brand} · Pack: {selectedItem.pack_qty} EA / CTN
                </Text>
              </Box>
            </Group>
            <Group gap="md" mt="xs" wrap="wrap">
              <Text size="xs" c="dimmed">
                Single Barcode: <strong>{selectedItem.single_barcode || '-'}</strong>
              </Text>
              <Text size="xs" c="dimmed">
                Carton Barcode: <strong>{selectedItem.carton_barcode || '-'}</strong>
              </Text>
            </Group>
          </Box>

          <Box px="md" py="sm" style={{ borderBottom: '1px solid #F1F5F9' }}>
            <Text size="xs" fw={700} c="dimmed" mb={6}>
              STOCK BALANCES
            </Text>
            <Stack gap={4}>
              <Group justify="space-between">
                <Text size="xs">Available</Text>
                <Text size="xs" fw={700} c="#166534" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {selectedItem.available_qty_ea} EA ({formatCtnEa(selectedItem.available_qty_ea, selectedItem.pack_qty)})
                </Text>
              </Group>
              <Group justify="space-between">
                <Text size="xs">On Hold</Text>
                <Text size="xs" fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {selectedItem.on_hold_qty_ea} EA ({formatCtnEa(selectedItem.on_hold_qty_ea, selectedItem.pack_qty)})
                </Text>
              </Group>
              <Group justify="space-between">
                <Text size="xs">Quarantine</Text>
                <Text size="xs" fw={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {selectedItem.quarantine_qty_ea} EA ({formatCtnEa(selectedItem.quarantine_qty_ea, selectedItem.pack_qty)})
                </Text>
              </Group>
              <Group justify="space-between">
                <Text size="xs">Start Qty</Text>
                <Text size="xs" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {selectedItem.start_qty_ea} EA ({formatCtnEa(selectedItem.start_qty_ea, selectedItem.pack_qty)})
                </Text>
              </Group>
            </Stack>
          </Box>

          {(selectedItem.expiry_batches || []).length > 0 && (
            <Box px="md" py="sm" style={{ borderBottom: '1px solid #F1F5F9' }}>
              <Text size="xs" fw={700} c="dimmed" mb={6}>
                EXPIRY BATCHES (EARLIEST FIRST)
              </Text>
              <Stack gap={4}>
                {(selectedItem.expiry_batches || []).map((b) => (
                  <Group key={b.expiry_month} justify="space-between">
                    <Text size="xs" fw={600}>
                      {formatExpiryMonth(b.expiry_month)}
                    </Text>
                    <Text size="xs" fw={700} c="#166534" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {b.qty_remaining_ea} EA ({formatCtnEa(b.qty_remaining_ea, selectedItem.pack_qty)})
                    </Text>
                  </Group>
                ))}
              </Stack>
            </Box>
          )}

          <Box px="md" py="sm">
            <Text size="xs" fw={700} c="dimmed" mb={6}>
              RECENT STOCK CARD MOVEMENTS
            </Text>
            {ledgerLoading ? (
              <Center py="md">
                <Loader size="xs" />
              </Center>
            ) : ledgerRows.length === 0 ? (
              <Text size="xs" c="dimmed">
                No ledger movements recorded yet.
              </Text>
            ) : (
              <Stack gap={0}>
                {ledgerRows.map((row) => (
                  <Box
                    key={row.id}
                    py="xs"
                    style={{ borderBottom: '1px solid #F1F5F9' }}
                  >
                    <Group justify="space-between" wrap="nowrap">
                      <Box miw={0} flex={1}>
                        <Text size="xs" fw={600}>
                          {row.doc_type} · {row.doc_no || '-'}
                        </Text>
                        <Text size="11px" c="dimmed">
                          {formatGmt8Date(row.transacted_at, true)} · {row.warehouse_name} ·{' '}
                          {row.created_by || '-'}
                        </Text>
                        {row.remark && (
                          <Text size="11px" c="dimmed" lineClamp={1}>
                            {row.remark}
                          </Text>
                        )}
                      </Box>
                      <Box ta="right" style={{ flexShrink: 0 }}>
                        <Text
                          size="xs"
                          fw={700}
                          c={row.direction === 'IN' ? 'teal.7' : 'red.7'}
                          style={{ fontVariantNumeric: 'tabular-nums' }}
                        >
                          {row.direction === 'IN' ? '+' : '-'}
                          {row.qty_ea} EA
                        </Text>
                        <Text size="10px" c="dimmed">
                          Bal: {row.balance_after_ea} EA
                        </Text>
                      </Box>
                    </Group>
                  </Box>
                ))}
              </Stack>
            )}
          </Box>
        </Box>
      </Box>
    );
  }

  return (
    <Box flex={1} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }} bg="white">
      {/* Flat Filter Bar */}
      <Stack gap="xs" px="md" py="xs" style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
        <Group gap="xs" grow>
          <Select
            size="xs"
            data={warehouseOptions}
            value={warehouseId}
            onChange={(v) => setWarehouseId(v || 'ALL')}
          />
          <TextInput
            type="date"
            size="xs"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.currentTarget.value || getSgTodayIso())}
          />
        </Group>
        <Group gap="xs" wrap="nowrap">
          <Select
            size="xs"
            w={130}
            searchable
            data={brandOptions}
            value={brandFilter}
            onChange={(v) => setBrandFilter(v || 'ALL')}
          />
          <TextInput
            placeholder="SKU, name, barcode..."
            size="xs"
            flex={1}
            leftSection={<IconSearch size={14} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
          <Button
            size="xs"
            variant="default"
            leftSection={<IconQrcode size={14} />}
            onClick={() => setScannerOpen(true)}
          >
            Scan
          </Button>
        </Group>
      </Stack>

      <Box flex={1} style={{ overflowY: 'auto' }}>
        {loading ? (
          <Center py="xl">
            <Loader size="sm" />
          </Center>
        ) : filteredItems.length === 0 ? (
          <Center py="xl" px="md">
            <Text size="xs" c="dimmed">
              No matching inventory products found.
            </Text>
          </Center>
        ) : (
          filteredItems.map((item) => (
            <UnstyledButton
              key={item.sku}
              w="100%"
              px="md"
              py="sm"
              onClick={() => void openDetail(item)}
              style={{
                display: 'block',
                borderBottom: '1px solid #F1F5F9',
              }}
            >
              <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                <ProductThumb src={item.image_url} alt={item.product_name} size={52} />
                <Box miw={0} flex={1}>
                  <Text size="xs" fw={700} c="#166534">
                    {item.sku}
                  </Text>
                  <Text size="sm" fw={600} c="dark" lineClamp={1}>
                    {item.product_name}
                  </Text>
                  <Text size="11px" c="dimmed">
                    {item.brand} · Start {item.start_qty_ea} EA
                  </Text>
                  {(item.expiry_batches || []).length > 0 && (
                    <Text size="11px" c="orange.8" lineClamp={1} mt={2}>
                      {(item.expiry_batches || [])
                        .slice(0, 2)
                        .map(
                          (b) =>
                            `Exp ${formatExpiryMonth(b.expiry_month, true)} · ${b.qty_remaining_ea} EA`
                        )
                        .join(' | ')}
                    </Text>
                  )}
                </Box>
                <Box ta="right" style={{ flexShrink: 0 }}>
                  <Text
                    size="sm"
                    fw={700}
                    c={item.available_qty_ea > 0 ? '#166534' : 'dimmed'}
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {item.available_qty_ea} EA
                  </Text>
                  <Text size="11px" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {formatCtnEa(item.available_qty_ea, item.pack_qty)}
                  </Text>
                  {(item.on_hold_qty_ea > 0 || item.quarantine_qty_ea > 0) && (
                    <Text size="10px" c="dimmed" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {item.on_hold_qty_ea > 0 ? `Hold ${item.on_hold_qty_ea}` : ''}
                      {item.on_hold_qty_ea > 0 && item.quarantine_qty_ea > 0 ? ' · ' : ''}
                      {item.quarantine_qty_ea > 0 ? `Quar ${item.quarantine_qty_ea}` : ''}
                    </Text>
                  )}
                </Box>
              </Group>
            </UnstyledButton>
          ))
        )}
      </Box>

      <BarcodeScannerModal
        opened={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={(code) => {
          setSearch(code);
          const norm = code.trim().toLowerCase();
          const exact = items.find(
            (it) =>
              it.sku.toLowerCase() === norm ||
              it.single_barcode?.toLowerCase() === norm ||
              it.carton_barcode?.toLowerCase() === norm
          );
          if (exact) void openDetail(exact);
        }}
      />
    </Box>
  );
};

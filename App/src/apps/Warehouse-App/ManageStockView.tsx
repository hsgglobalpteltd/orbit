import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Button,
  Center,
  Group,
  Loader,
  Modal,
  NumberInput,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconBox,
  IconCalculator,
  IconCamera,
  IconCheck,
  IconChevronLeft,
  IconFlag,
  IconMinus,
  IconPlus,
  IconQrcode,
  IconSearch,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { SlideToConfirmButton } from '../../core/ui/SlideToConfirmButton';
import {
  compressImageFileToDataUrl,
  formatCtnEa,
  formatExpiryMonth,
  formatGmt8Date,
} from '../../../../shared/lib/warehouseUtils';
import {
  fetchInventory,
  fetchMyRecentTransactions,
  fetchSources,
  flagTransaction,
  submitStockMovement,
  type ExpiryBatchEntry,
  type WarehouseInventoryItem,
  type WarehouseLocation,
  type WarehouseSupplierOrder,
  type WarehouseTransaction,
} from './api';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { ProductThumb } from './ProductThumb';
import { QuickCalcModal } from './QuickCalcModal';

type SubMode = 'new' | 'recent';
type MoveCategory = 'TRANSFER' | 'IN' | 'OUT';
type InSource = 'SO' | 'GRTN';
type OutSource = 'NON_SALES' | 'DISPOSE';

const NSO_PURPOSES = [
  'Marketing',
  'Sample',
  'Event / Roadshow',
  'Sponsorship',
  'Replacement',
  'Internal Use',
];

const DISPOSE_REASONS = ['Damaged', 'Expired', 'Rejected Return', 'Contaminated', 'Other'];

const TX_TYPE_LABELS: Record<string, string> = {
  START_QTY: 'Start Quantity',
  IN_SO: 'Stock In (SO / GRN)',
  IN_GRTN: 'Stock In (GRTN)',
  TRANSFER: 'Transfer',
  OUT_NON_SALES: 'Stock Out (Non-Sales)',
  OUT_WAREHOUSE: 'Dispose (Available)',
  OUT_QUARANTINE: 'Dispose (Quarantine)',
  ADJUST_UP: 'Adjustment (+)',
  ADJUST_DOWN: 'Adjustment (-)',
};

interface SelectedLine {
  sku: string;
  product_id: string;
  product_name: string;
  brand: string;
  image_url: string;
  pack_qty: number;
  qty_ea: number;
  expiry_batches: ExpiryBatchEntry[];
}

export const ManageStockView: React.FC<{ refreshSignal: number }> = ({ refreshSignal }) => {
  const [subMode, setSubMode] = useState<SubMode>('new');
  const [step, setStep] = useState<1 | 2 | 3>(1);

  // Catalog & Sources
  const [loading, setLoading] = useState(true);
  const [locations, setLocations] = useState<WarehouseLocation[]>([]);
  const [catalog, setCatalog] = useState<WarehouseInventoryItem[]>([]);
  const [whInventory, setWhInventory] = useState<WarehouseInventoryItem[]>([]);
  const [supplierOrders, setSupplierOrders] = useState<WarehouseSupplierOrder[]>([]);
  const [grtns, setGrtns] = useState<Array<{ grtn_number: string; doc_number: string; buyer_name: string }>>([]);

  // Step 1: Search & Selection (default empty — user adds one or multiple items)
  const [search, setSearch] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [selectedLines, setSelectedLines] = useState<Record<string, SelectedLine>>({});
  const [scannerOpen, setScannerOpen] = useState(false);
  const [calcTargetSku, setCalcTargetSku] = useState<string | null>(null);

  // Step 2: Movement Type & Form Fields (NO Adjustment in OA)
  const [moveCategory, setMoveCategory] = useState<MoveCategory>('TRANSFER');
  const [inSource, setInSource] = useState<InSource>('SO');
  const [outSource, setOutSource] = useState<OutSource>('NON_SALES');
  const [warehouseId, setWarehouseId] = useState<string>('WH-MAIN');
  const [fromWhId, setFromWhId] = useState<string>('WH-MAIN');
  const [toWhId, setToWhId] = useState<string>('');
  const [selectedSoId, setSelectedSoId] = useState<string>('');
  const [selectedGrtnNo, setSelectedGrtnNo] = useState<string>('');
  const [disposeBucket, setDisposeBucket] = useState<'WAREHOUSE' | 'QUARANTINE'>('WAREHOUSE');
  const [disposeReason, setDisposeReason] = useState<string>('Damaged');
  const [remark, setRemark] = useState<string>('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [compressing, setCompressing] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Step 2: NSO fields (default Delivery Address = Warehouse Pickup)
  const [nsoPurpose, setNsoPurpose] = useState<string>('Marketing');
  const [nsoRecipientName, setNsoRecipientName] = useState<string>('');
  const [nsoRecipientPhone, setNsoRecipientPhone] = useState<string>('');
  const [nsoAddress, setNsoAddress] = useState<string>('Warehouse Pickup');
  const [nsoPostalCode, setNsoPostalCode] = useState<string>('');
  const [nsoInstruction, setNsoInstruction] = useState<string>('');
  const [nsoChargeable, setNsoChargeable] = useState<boolean>(false);
  const [nsoBillTo, setNsoBillTo] = useState<string>('');

  // Step 3: Submitting
  const [submitting, setSubmitting] = useState(false);

  // Recent Movements & Flagging
  const [recentLoading, setRecentLoading] = useState(false);
  const [recentTxs, setRecentTxs] = useState<WarehouseTransaction[]>([]);
  const [flagTarget, setFlagTarget] = useState<WarehouseTransaction | null>(null);
  const [flagRemark, setFlagRemark] = useState('');
  const [flagSubmitting, setFlagSubmitting] = useState(false);

  const loadBaseData = useCallback(async () => {
    setLoading(true);
    try {
      const [invRes, srcRes] = await Promise.all([fetchInventory(undefined, 'ALL'), fetchSources()]);
      const activeLocs = (srcRes.locations || []).filter((l) => l.is_active !== false);
      setLocations(activeLocs);
      setCatalog(invRes.items || []);
      setSupplierOrders(srcRes.supplier_orders || []);
      setGrtns(srcRes.grtns || []);
      if (activeLocs.length > 0) {
        setWarehouseId((prev) => (activeLocs.some((l) => l.id === prev) ? prev : activeLocs[0].id));
        setFromWhId((prev) => (activeLocs.some((l) => l.id === prev) ? prev : activeLocs[0].id));
        if (activeLocs.length > 1) {
          setToWhId((prev) => (prev && prev !== activeLocs[0].id ? prev : activeLocs[1].id));
        }
      }
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Load Failed',
        message: err instanceof Error ? err.message : 'Failed to load warehouse data.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRecent = useCallback(async () => {
    setRecentLoading(true);
    try {
      const res = await fetchMyRecentTransactions();
      setRecentTxs(res.records || []);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Load Recent Failed',
        message: err instanceof Error ? err.message : 'Could not fetch recent movements.',
      });
    } finally {
      setRecentLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBaseData();
    void loadRecent();
  }, [loadBaseData, loadRecent, refreshSignal]);

  // Live stock check for active source warehouse in Step 2
  const activeCheckWhId = moveCategory === 'TRANSFER' ? fromWhId : warehouseId;
  useEffect(() => {
    if (!activeCheckWhId) return;
    void fetchInventory(undefined, activeCheckWhId)
      .then((res) => setWhInventory(res.items || []))
      .catch(() => {});
  }, [activeCheckWhId, refreshSignal]);

  const whStockMap = useMemo(() => {
    const m = new Map<string, WarehouseInventoryItem>();
    for (const it of whInventory) m.set(it.sku, it);
    return m;
  }, [whInventory]);

  const catalogBySku = useMemo(() => {
    const m = new Map<string, WarehouseInventoryItem>();
    for (const p of catalog) m.set(p.sku, p);
    return m;
  }, [catalog]);

  // Multi-token keyword search (SKU, product name, brand, barcodes)
  const filterByTokens = useCallback(
    (query: string, limit = 60) => {
      const tokens = query
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      if (tokens.length === 0) return catalog.slice(0, limit);
      return catalog
        .filter((p) => {
          const hay = `${p.sku} ${p.product_name} ${p.brand} ${p.single_barcode} ${p.carton_barcode}`.toLowerCase();
          return tokens.every((t) => hay.includes(t));
        })
        .slice(0, limit);
    },
    [catalog]
  );

  const inlineSearchResults = useMemo(
    () => (search.trim() ? filterByTokens(search, 30) : []),
    [search, filterByTokens]
  );

  const pickerResults = useMemo(
    () => filterByTokens(pickerSearch, 80),
    [pickerSearch, filterByTokens]
  );

  const addedList = useMemo(() => Object.values(selectedLines), [selectedLines]);

  const selectedArray = useMemo(
    () => addedList.filter((l) => l.qty_ea > 0),
    [addedList]
  );

  const totalSelectedEa = useMemo(
    () => selectedArray.reduce((sum, l) => sum + l.qty_ea, 0),
    [selectedArray]
  );

  const setItemQty = (item: WarehouseInventoryItem, nextQty: number) => {
    const cleanQty = Math.max(0, Math.round(nextQty));
    setSelectedLines((prev) => {
      const existing = prev[item.sku];
      return {
        ...prev,
        [item.sku]: {
          sku: item.sku,
          product_id: item.id,
          product_name: item.product_name,
          brand: item.brand || 'Unbranded',
          image_url: item.image_url || '',
          pack_qty: item.pack_qty || 1,
          qty_ea: cleanQty,
          expiry_batches: existing?.expiry_batches || [],
        },
      };
    });
  };

  const addProductToList = (item: WarehouseInventoryItem, delta = 1) => {
    setSelectedLines((prev) => {
      const existing = prev[item.sku];
      const nextQty = existing ? existing.qty_ea + delta : Math.max(1, delta);
      return {
        ...prev,
        [item.sku]: {
          sku: item.sku,
          product_id: item.id,
          product_name: item.product_name,
          brand: item.brand || 'Unbranded',
          image_url: item.image_url || '',
          pack_qty: item.pack_qty || 1,
          qty_ea: nextQty,
          expiry_batches: existing?.expiry_batches || [],
        },
      };
    });
  };

  const removeItemFromList = (sku: string) => {
    setSelectedLines((prev) => {
      const copy = { ...prev };
      delete copy[sku];
      return copy;
    });
  };

  const handleBarcodeDetected = (code: string) => {
    const norm = code.trim().toLowerCase();
    const matched = catalog.find(
      (p) =>
        p.sku.toLowerCase() === norm ||
        (p.single_barcode && p.single_barcode.toLowerCase() === norm) ||
        (p.carton_barcode && p.carton_barcode.toLowerCase() === norm)
    );
    if (matched) {
      const isCarton = matched.carton_barcode?.toLowerCase() === norm;
      const addQty = isCarton ? matched.pack_qty || 1 : 1;
      addProductToList(matched, addQty);
      setSearch('');
      notifications.show({
        color: 'green',
        title: 'Added',
        message: `${matched.sku} (+${addQty} EA)`,
      });
    } else {
      setSearch(code.trim());
      notifications.show({
        color: 'orange',
        title: 'Barcode Not Matched',
        message: `Filtered search by "${code.trim()}".`,
      });
    }
  };

  const handleSelectSo = (soId: string) => {
    setSelectedSoId(soId);
    const so = supplierOrders.find((s) => s.id === soId);
    if (!so) return;
    if (so.warehouse_id) setWarehouseId(so.warehouse_id);
    const next: Record<string, SelectedLine> = {};
    for (const it of so.items || []) {
      if (it.line_type === 'fee') continue;
      const rem = Math.max(0, (Number(it.ordered_qty_ea) || 0) - (Number(it.received_qty_ea) || 0));
      const cat = catalogBySku.get(it.sku);
      if (rem > 0) {
        next[it.sku] = {
          sku: it.sku,
          product_id: cat?.id || '',
          product_name: cat?.product_name || it.product_name || it.sku,
          brand: cat?.brand || 'Unbranded',
          image_url: cat?.image_url || '',
          pack_qty: cat?.pack_qty || 1,
          qty_ea: rem,
          expiry_batches: [],
        };
      }
    }
    if (Object.keys(next).length > 0) {
      setSelectedLines(next);
    }
  };

  const isNonSalesOut = moveCategory === 'OUT' && outSource === 'NON_SALES';
  const minPhotos = isNonSalesOut ? 2 : 1;
  const maxPhotos = isNonSalesOut ? 4 : 8;

  const handlePhotoFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = maxPhotos - photos.length;
    if (remaining <= 0) {
      notifications.show({
        color: 'orange',
        title: 'Photo Limit Reached',
        message: `Maximum ${maxPhotos} photos allowed.`,
      });
      return;
    }
    setCompressing(true);
    try {
      const picked = Array.from(files).slice(0, remaining);
      const compressed = await Promise.all(
        picked.map((f) => compressImageFileToDataUrl(f, 1280, 0.78))
      );
      setPhotos((prev) => [...prev, ...compressed].slice(0, maxPhotos));
    } finally {
      setCompressing(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  // Validate live stock for outbound / transfer / GRTN
  const stockIssues = useMemo(() => {
    if (moveCategory === 'IN' && inSource === 'SO') return [];
    const checkQuarantine =
      (moveCategory === 'IN' && inSource === 'GRTN') ||
      (moveCategory === 'OUT' && outSource === 'DISPOSE' && disposeBucket === 'QUARANTINE');
    const issues: string[] = [];
    for (const line of selectedArray) {
      const snap = whStockMap.get(line.sku);
      const avail = checkQuarantine ? snap?.quarantine_qty_ea || 0 : snap?.available_qty_ea || 0;
      if (avail < line.qty_ea) {
        issues.push(
          `${line.sku}: need ${line.qty_ea} EA, ${checkQuarantine ? 'quarantine' : 'available'} ${avail} EA`
        );
      }
    }
    return issues;
  }, [moveCategory, inSource, outSource, disposeBucket, selectedArray, whStockMap]);

  const validateStep2 = (): string | null => {
    if (selectedArray.length === 0) return 'Select at least one product with Qty > 0.';
    if (moveCategory === 'TRANSFER') {
      if (!fromWhId || !toWhId) return 'Select both From and To warehouses.';
      if (fromWhId === toWhId) return 'From and To warehouses must be different.';
    }
    if (moveCategory === 'IN' && inSource === 'SO' && !selectedSoId) {
      return 'Select a Supplier Order (SO).';
    }
    if (isNonSalesOut && !nsoRecipientName.trim()) {
      return 'Recipient Name is required for Non-Sales Stock Out.';
    }
    if (photos.length < minPhotos || photos.length > maxPhotos) {
      return `Please attach between ${minPhotos} and ${maxPhotos} photos.`;
    }
    if (stockIssues.length > 0) {
      return `Insufficient stock: ${stockIssues[0]}`;
    }
    return null;
  };

  const handleFinalSubmit = async () => {
    const errMsg = validateStep2();
    if (errMsg) {
      notifications.show({ color: 'red', title: 'Validation Error', message: errMsg });
      return;
    }
    setSubmitting(true);
    try {
      const payloadItems = selectedArray.map((l) => {
        const cleanBatches = (l.expiry_batches || []).filter((b) => (Number(b.qty_ea) || 0) > 0);
        return {
          sku: l.sku,
          product_id: l.product_id,
          product_name: l.product_name,
          qty_ea: l.qty_ea,
          ...(cleanBatches.length > 0 ? { expiry_batches: cleanBatches } : {}),
        };
      });

      let res: { ok: boolean; doc_no?: string; gdn_no?: string; nso_doc_no?: string };
      if (moveCategory === 'TRANSFER') {
        res = await submitStockMovement({
          movement_type: 'TRANSFER',
          source: 'TRANSFER',
          from_warehouse_id: fromWhId,
          to_warehouse_id: toWhId,
          photos,
          remark,
          items: payloadItems,
        });
      } else if (moveCategory === 'IN') {
        res = await submitStockMovement({
          warehouse_id: warehouseId,
          movement_type: 'IN',
          source: inSource,
          so_id: inSource === 'SO' ? selectedSoId : undefined,
          grtn_number: inSource === 'GRTN' ? selectedGrtnNo || undefined : undefined,
          photos,
          remark,
          items: payloadItems,
        });
      } else if (outSource === 'NON_SALES') {
        res = await submitStockMovement({
          warehouse_id: warehouseId,
          movement_type: 'OUT',
          source: 'NON_SALES',
          reason: nsoPurpose,
          remark,
          photos,
          nso_details: {
            purpose: nsoPurpose,
            recipient_name: nsoRecipientName.trim(),
            recipient_phone: nsoRecipientPhone.trim(),
            delivery_address: nsoAddress.trim() || 'Warehouse Pickup',
            postal_code: nsoPostalCode.trim(),
            delivery_instruction: nsoInstruction.trim(),
            is_chargeable: nsoChargeable,
            bill_to: nsoChargeable ? nsoBillTo.trim() || nsoRecipientName.trim() : '',
          },
          items: payloadItems,
        });
      } else {
        res = await submitStockMovement({
          warehouse_id: warehouseId,
          movement_type: 'OUT',
          source: disposeBucket,
          grtn_number: disposeBucket === 'QUARANTINE' ? selectedGrtnNo || undefined : undefined,
          reason: disposeReason,
          remark,
          photos,
          items: payloadItems,
        });
      }

      notifications.show({
        color: 'green',
        title: 'Movement Submitted',
        message: res.nso_doc_no
          ? `Non-Sales Order ${res.nso_doc_no} created & Delivered (${res.gdn_no}).`
          : `Recorded ${res.doc_no || 'stock movement'}.`,
      });

      // Reset form & jump to My Recent so user can verify immediately
      setSelectedLines({});
      setPhotos([]);
      setRemark('');
      setNsoRecipientName('');
      setNsoRecipientPhone('');
      setNsoAddress('Warehouse Pickup');
      setNsoPostalCode('');
      setNsoInstruction('');
      setNsoChargeable(false);
      setNsoBillTo('');
      setStep(1);
      setSubMode('recent');
      void loadBaseData();
      void loadRecent();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Submit Failed',
        message: err instanceof Error ? err.message : 'Stock movement failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitFlag = async () => {
    if (!flagTarget || !flagRemark.trim()) return;
    setFlagSubmitting(true);
    try {
      await flagTransaction(flagTarget.id, flagRemark.trim());
      notifications.show({
        color: 'orange',
        title: 'Movement Flagged',
        message: `Admin/Manager can now review ${flagTarget.doc_no} in Orbit Panel.`,
      });
      setFlagTarget(null);
      setFlagRemark('');
      void loadRecent();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Flag Failed',
        message: err instanceof Error ? err.message : 'Failed to submit flag.',
      });
    } finally {
      setFlagSubmitting(false);
    }
  };

  const warehouseSelectData = locations.map((l) => ({ value: l.id, label: l.name }));
  const whNameOf = (id: string) => locations.find((l) => l.id === id)?.name || id;
  const calcProduct = calcTargetSku ? catalogBySku.get(calcTargetSku) : null;

  return (
    <Box flex={1} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      {/* Top Flat Tab Bar — STRICTLY NO COUNTS */}
      <Group
        gap={0}
        bg="white"
        style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}
      >
        {(
          [
            { id: 'new', label: 'New Movement' },
            { id: 'recent', label: 'My Recent' },
          ] as const
        ).map((tab) => {
          const active = subMode === tab.id;
          return (
            <UnstyledButton
              key={tab.id}
              flex={1}
              py={11}
              onClick={() => setSubMode(tab.id)}
              style={{
                textAlign: 'center',
                borderBottom: active ? '2px solid #166534' : '2px solid transparent',
              }}
            >
              <Text size="xs" fw={active ? 700 : 500} c={active ? '#166534' : 'dimmed'}>
                {tab.label}
              </Text>
            </UnstyledButton>
          );
        })}
      </Group>

      {subMode === 'recent' ? (
        <Box flex={1} style={{ overflowY: 'auto' }} bg="white">
          {recentLoading ? (
            <Center py="xl">
              <Loader size="sm" />
            </Center>
          ) : recentTxs.length === 0 ? (
            <Center py="xl" px="md">
              <Text size="xs" c="dimmed" ta="center">
                No recent movements submitted by you yet.
              </Text>
            </Center>
          ) : (
            <Stack gap={0}>
              {recentTxs.map((tx) => {
                const whLine =
                  tx.tx_type === 'TRANSFER'
                    ? `${tx.warehouse_name} → ${tx.to_warehouse_name}`
                    : tx.warehouse_name;
                return (
                  <Box
                    key={tx.id}
                    px="md"
                    py="sm"
                    style={{ borderBottom: '1px solid #F1F5F9' }}
                  >
                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                      <Box miw={0} flex={1}>
                        <Text size="sm" fw={700} c="dark">
                          {tx.doc_no}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {TX_TYPE_LABELS[tx.tx_type] || tx.tx_type} · {whLine}
                        </Text>
                        <Text size="11px" c="dimmed">
                          {formatGmt8Date(tx.tx_date, true)} · {tx.total_qty_ea} EA (
                          {(tx.items || []).length} SKU)
                        </Text>
                        {tx.remark && (
                          <Text size="11px" c="dimmed" mt={2} lineClamp={2}>
                            {tx.remark}
                          </Text>
                        )}
                        {tx.is_flagged && (
                          <Text
                            size="11px"
                            fw={600}
                            c={tx.flag_resolved ? 'teal.7' : 'red.7'}
                            mt={4}
                          >
                            {tx.flag_resolved ? 'Flag Resolved' : 'Flagged'}: {tx.flag_remark}
                          </Text>
                        )}
                      </Box>
                      <Button
                        size="compact-xs"
                        variant={tx.is_flagged ? 'light' : 'default'}
                        color={tx.is_flagged ? 'orange' : 'red'}
                        leftSection={<IconFlag size={13} />}
                        onClick={() => {
                          setFlagTarget(tx);
                          setFlagRemark(tx.flag_remark || '');
                        }}
                      >
                        {tx.is_flagged ? 'Edit Flag' : 'Flag'}
                      </Button>
                    </Group>
                  </Box>
                );
              })}
            </Stack>
          )}
        </Box>
      ) : loading ? (
        <Center flex={1}>
          <Loader size="sm" />
        </Center>
      ) : step === 1 ? (
        /* ==================== STEP 1: SELECT PRODUCTS & QUANTITIES (EMPTY BY DEFAULT) ==================== */
        <Box flex={1} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }} bg="white">
          <Box px="md" py="xs" style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
            <Text size="11px" fw={700} c="#166534" mb={6}>
              STEP 1 OF 3 — SELECT PRODUCTS &amp; QUANTITIES
            </Text>
            <Group gap="xs" wrap="nowrap">
              <TextInput
                placeholder="Search SKU, product name, brand..."
                size="sm"
                flex={1}
                leftSection={<IconSearch size={16} />}
                rightSection={
                  search ? (
                    <UnstyledButton onClick={() => setSearch('')} aria-label="Clear search">
                      <IconX size={15} color="#64748B" />
                    </UnstyledButton>
                  ) : null
                }
                value={search}
                onChange={(e) => setSearch(e.currentTarget.value)}
              />
              <Button
                size="sm"
                variant="default"
                leftSection={<IconQrcode size={16} />}
                onClick={() => setScannerOpen(true)}
              >
                Scan
              </Button>
              <Button
                size="sm"
                bg="#166534"
                leftSection={<IconPlus size={16} />}
                onClick={() => {
                  setPickerSearch('');
                  setPickerOpen(true);
                }}
              >
                Add
              </Button>
            </Group>
          </Box>

          <Box flex={1} style={{ overflowY: 'auto' }}>
            {search.trim() ? (
              /* Inline search results dropdown to tap & add products */
              inlineSearchResults.length === 0 ? (
                <Center py="xl" px="md">
                  <Text size="xs" c="dimmed" ta="center">
                    No catalog products matched "{search.trim()}".
                  </Text>
                </Center>
              ) : (
                <Stack gap={0}>
                  <Box px="md" py={6} bg="#F8FAFC" style={{ borderBottom: '1px solid #E2E8F0' }}>
                    <Text size="11px" fw={700} c="dimmed">
                      TAP A PRODUCT TO ADD TO LIST
                    </Text>
                  </Box>
                  {inlineSearchResults.map((p) => {
                    const alreadyAdded = Boolean(selectedLines[p.sku]);
                    const curQty = selectedLines[p.sku]?.qty_ea || 0;
                    return (
                      <UnstyledButton
                        key={p.sku}
                        w="100%"
                        px="md"
                        py="xs"
                        bg={alreadyAdded ? '#F0FDF4' : 'white'}
                        onClick={() => {
                          addProductToList(p, 1);
                          setSearch('');
                        }}
                        style={{ display: 'block', borderBottom: '1px solid #F1F5F9' }}
                      >
                        <Group wrap="nowrap" gap="sm" align="center">
                          <ProductThumb src={p.image_url} alt={p.product_name} size={48} />
                          <Box miw={0} flex={1}>
                            <Text size="xs" fw={700} c="#166534">
                              {p.sku}
                            </Text>
                            <Text size="sm" fw={600} c="dark" lineClamp={1}>
                              {p.product_name}
                            </Text>
                            <Text size="11px" c="dimmed">
                              {p.brand} · Pack {p.pack_qty} · Avail {p.available_qty_ea} EA
                            </Text>
                          </Box>
                          <Text size="xs" fw={700} c="#166534" style={{ flexShrink: 0 }}>
                            {alreadyAdded ? `+1 (${curQty})` : '+ Add'}
                          </Text>
                        </Group>
                      </UnstyledButton>
                    );
                  })}
                </Stack>
              )
            ) : addedList.length === 0 ? (
              /* Default Empty State (matching Project3/stock-flow/ Manage Stock) */
              <UnstyledButton
                w="100%"
                px="md"
                py={48}
                onClick={() => {
                  setPickerSearch('');
                  setPickerOpen(true);
                }}
                style={{ display: 'block' }}
              >
                <Stack align="center" gap={6} ta="center">
                  <IconBox size={38} stroke={1.4} color="#94A3B8" />
                  <Text size="sm" fw={700} c="dark">
                    No stock items added
                  </Text>
                  <Text size="xs" c="dimmed" maw={260}>
                    Tap here, tap Add, search above, or scan a barcode to add one or multiple products.
                  </Text>
                </Stack>
              </UnstyledButton>
            ) : (
              /* Active Added Items List */
              addedList.map((line) => {
                const cat = catalogBySku.get(line.sku);
                const availEa = cat?.available_qty_ea ?? 0;
                const itemObj: WarehouseInventoryItem = cat || {
                  id: line.product_id,
                  sku: line.sku,
                  product_name: line.product_name,
                  brand: line.brand,
                  category: '',
                  uom: 'EA',
                  pack_size: '',
                  pack_qty: line.pack_qty,
                  single_barcode: '',
                  carton_barcode: '',
                  image_url: line.image_url,
                  start_qty_ea: 0,
                  available_qty_ea: availEa,
                  on_hold_qty_ea: 0,
                  quarantine_qty_ea: 0,
                  last_updated_at: 0,
                };
                return (
                  <Box
                    key={line.sku}
                    px="md"
                    py="sm"
                    bg="white"
                    style={{ borderBottom: '1px solid #F1F5F9' }}
                  >
                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                      <ProductThumb
                        src={cat?.image_url || line.image_url}
                        alt={line.product_name}
                        size={52}
                      />
                      <Box miw={0} flex={1}>
                        <Text size="xs" fw={700} c="#166534">
                          {line.sku}
                        </Text>
                        <Text size="sm" fw={600} c="dark" lineClamp={2}>
                          {line.product_name}
                        </Text>
                        <Text size="11px" c="dimmed">
                          {line.brand} · Pack {line.pack_qty} · Avail {availEa} EA
                        </Text>
                      </Box>
                      <UnstyledButton
                        onClick={() => removeItemFromList(line.sku)}
                        aria-label={`Remove ${line.sku}`}
                        style={{ flexShrink: 0, padding: 4, display: 'flex', alignItems: 'center' }}
                      >
                        <IconTrash size={17} stroke={1.7} color="#DC2626" />
                      </UnstyledButton>
                    </Group>

                    <Group justify="space-between" align="center" mt="xs" wrap="nowrap">
                      <Text size="xs" fw={600} c={line.qty_ea > 0 ? '#166534' : 'red.6'}>
                        {line.qty_ea > 0 ? formatCtnEa(line.qty_ea, line.pack_qty) : '0 EA'}
                      </Text>
                      <Group gap={6} wrap="nowrap">
                        <UnstyledButton
                          onClick={() => setCalcTargetSku(line.sku)}
                          aria-label={`Calculator for ${line.sku}`}
                          style={{ padding: 4, display: 'flex', alignItems: 'center' }}
                        >
                          <IconCalculator size={19} stroke={1.7} color="#334155" />
                        </UnstyledButton>
                        <Button
                          size="compact-sm"
                          variant="default"
                          onClick={() => setItemQty(itemObj, Math.max(0, line.qty_ea - 1))}
                        >
                          <IconMinus size={14} />
                        </Button>
                        <NumberInput
                          size="xs"
                          w={78}
                          min={0}
                          hideControls
                          value={line.qty_ea}
                          onChange={(v) => setItemQty(itemObj, Number(v) || 0)}
                          styles={{ input: { textAlign: 'center', fontWeight: 700 } }}
                        />
                        <Button
                          size="compact-sm"
                          variant="default"
                          onClick={() => setItemQty(itemObj, line.qty_ea + 1)}
                        >
                          <IconPlus size={14} />
                        </Button>
                      </Group>
                    </Group>
                  </Box>
                );
              })
            )}
          </Box>

          {/* Bottom Sticky Bar */}
          <Box
            px="md"
            py="sm"
            bg="white"
            style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}
          >
            <Group justify="space-between" mb={6}>
              <Text size="xs" c="dimmed">
                Selected: <strong>{selectedArray.length}</strong> SKU(s)
              </Text>
              <Text size="xs" fw={700} c="#166534">
                Total: {totalSelectedEa} EA
              </Text>
            </Group>
            <Button
              fullWidth
              size="md"
              bg="#166534"
              disabled={selectedArray.length === 0}
              onClick={() => setStep(2)}
            >
              Next: Movement Details
            </Button>
          </Box>
        </Box>
      ) : step === 2 ? (
        /* ==================== STEP 2: MOVEMENT DETAILS & PHOTOS ==================== */
        <Box flex={1} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }} bg="white">
          <Group
            px="md"
            py="xs"
            justify="space-between"
            style={{ borderBottom: '1px solid #F1F5F9', flexShrink: 0 }}
          >
            <Button
              size="compact-xs"
              variant="subtle"
              color="dark"
              leftSection={<IconChevronLeft size={14} />}
              onClick={() => setStep(1)}
            >
              Step 1
            </Button>
            <Text size="11px" fw={700} c="#166534">
              STEP 2 OF 3 — MOVEMENT &amp; PHOTOS
            </Text>
          </Group>

          <Box flex={1} style={{ overflowY: 'auto' }} px="md" py="sm">
            <Stack gap="md">
              {/* Movement Category: Transfer / Stock In / Stock Out ONLY (NO Adjustment) */}
              <Box>
                <Text size="xs" fw={600} mb={6}>
                  Movement Type
                </Text>
                <Group gap="xs" grow>
                  {(
                    [
                      { id: 'TRANSFER', label: 'Transfer' },
                      { id: 'IN', label: 'Stock In' },
                      { id: 'OUT', label: 'Stock Out' },
                    ] as const
                  ).map((opt) => (
                    <Button
                      key={opt.id}
                      size="xs"
                      variant={moveCategory === opt.id ? 'filled' : 'default'}
                      color={moveCategory === opt.id ? 'green' : undefined}
                      onClick={() => setMoveCategory(opt.id)}
                    >
                      {opt.label}
                    </Button>
                  ))}
                </Group>
              </Box>

              {moveCategory === 'TRANSFER' && (
                <Stack gap="xs">
                  <Select
                    label="From Warehouse"
                    size="sm"
                    data={warehouseSelectData}
                    value={fromWhId}
                    onChange={(v) => setFromWhId(v || '')}
                  />
                  <Select
                    label="To Warehouse"
                    size="sm"
                    data={warehouseSelectData.filter((w) => w.value !== fromWhId)}
                    value={toWhId}
                    onChange={(v) => setToWhId(v || '')}
                  />
                </Stack>
              )}

              {moveCategory === 'IN' && (
                <Stack gap="xs">
                  <Group gap="xs" grow>
                    <Button
                      size="xs"
                      variant={inSource === 'SO' ? 'filled' : 'default'}
                      color={inSource === 'SO' ? 'green' : undefined}
                      onClick={() => setInSource('SO')}
                    >
                      From Supplier
                    </Button>
                    <Button
                      size="xs"
                      variant={inSource === 'GRTN' ? 'filled' : 'default'}
                      color={inSource === 'GRTN' ? 'green' : undefined}
                      onClick={() => setInSource('GRTN')}
                    >
                      GRTN Release
                    </Button>
                  </Group>

                  <Select
                    label="Warehouse"
                    size="sm"
                    data={warehouseSelectData}
                    value={warehouseId}
                    onChange={(v) => setWarehouseId(v || 'WH-MAIN')}
                  />

                  {inSource === 'SO' ? (
                    <Select
                      label="Supplier Order"
                      placeholder="Select Supplier Order"
                      size="sm"
                      searchable
                      data={supplierOrders.map((s) => ({
                        value: s.id,
                        label: `${s.so_number} — ${s.supplier_name} (${s.status})`,
                      }))}
                      value={selectedSoId}
                      onChange={(v) => handleSelectSo(v || '')}
                    />
                  ) : (
                    <Select
                      label="GRTN Reference (Optional)"
                      placeholder="Select GRTN"
                      size="sm"
                      searchable
                      clearable
                      data={grtns.map((g) => ({
                        value: g.grtn_number,
                        label: `${g.grtn_number} (${g.buyer_name || g.doc_number})`,
                      }))}
                      value={selectedGrtnNo}
                      onChange={(v) => setSelectedGrtnNo(v || '')}
                    />
                  )}

                  {/* Optional Expiry Month/Year per item for Stock In */}
                  <Box pt="xs" style={{ borderTop: '1px solid #F1F5F9' }}>
                    <Text size="xs" fw={600} mb={6}>
                      Expiry Date per Item (Optional)
                    </Text>
                    <Stack gap="xs">
                      {selectedArray.map((line) => (
                        <Box
                          key={line.sku}
                          pb="xs"
                          style={{ borderBottom: '1px solid #F1F5F9' }}
                        >
                          <Group justify="space-between" mb={4}>
                            <Text size="xs" fw={600}>
                              {line.sku} ({line.qty_ea} EA)
                            </Text>
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              leftSection={<IconPlus size={12} />}
                              onClick={() => {
                                setSelectedLines((prev) => {
                                  const cur = prev[line.sku];
                                  if (!cur) return prev;
                                  const used = cur.expiry_batches.reduce(
                                    (s, b) => s + (Number(b.qty_ea) || 0),
                                    0
                                  );
                                  const rem = Math.max(0, cur.qty_ea - used);
                                  return {
                                    ...prev,
                                    [line.sku]: {
                                      ...cur,
                                      expiry_batches: [
                                        ...cur.expiry_batches,
                                        { expiry_month: '', qty_ea: rem },
                                      ],
                                    },
                                  };
                                });
                              }}
                            >
                              {line.expiry_batches.length === 0 ? 'Add Expiry' : 'Split Expiry'}
                            </Button>
                          </Group>
                          {line.expiry_batches.map((b, bIdx) => (
                            <Group key={bIdx} gap={6} mb={4} wrap="nowrap">
                              <TextInput
                                type="month"
                                size="xs"
                                flex={1}
                                value={b.expiry_month}
                                onChange={(e) => {
                                  const val = e.currentTarget.value;
                                  setSelectedLines((prev) => {
                                    const cur = prev[line.sku];
                                    if (!cur) return prev;
                                    const nextB = [...cur.expiry_batches];
                                    nextB[bIdx] = { ...nextB[bIdx], expiry_month: val };
                                    return {
                                      ...prev,
                                      [line.sku]: { ...cur, expiry_batches: nextB },
                                    };
                                  });
                                }}
                              />
                              <NumberInput
                                size="xs"
                                w={78}
                                min={0}
                                value={b.qty_ea}
                                onChange={(v) => {
                                  const n = Math.max(0, Number(v) || 0);
                                  setSelectedLines((prev) => {
                                    const cur = prev[line.sku];
                                    if (!cur) return prev;
                                    const nextB = [...cur.expiry_batches];
                                    nextB[bIdx] = { ...nextB[bIdx], qty_ea: n };
                                    const sum = nextB.reduce((s, x) => s + (Number(x.qty_ea) || 0), 0);
                                    return {
                                      ...prev,
                                      [line.sku]: {
                                        ...cur,
                                        expiry_batches: nextB,
                                        qty_ea: sum > 0 ? sum : cur.qty_ea,
                                      },
                                    };
                                  });
                                }}
                              />
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                color="red"
                                onClick={() => {
                                  setSelectedLines((prev) => {
                                    const cur = prev[line.sku];
                                    if (!cur) return prev;
                                    return {
                                      ...prev,
                                      [line.sku]: {
                                        ...cur,
                                        expiry_batches: cur.expiry_batches.filter(
                                          (_, i) => i !== bIdx
                                        ),
                                      },
                                    };
                                  });
                                }}
                              >
                                <IconTrash size={13} />
                              </Button>
                            </Group>
                          ))}
                        </Box>
                      ))}
                    </Stack>
                  </Box>
                </Stack>
              )}

              {moveCategory === 'OUT' && (
                <Stack gap="xs">
                  <Group gap="xs" grow>
                    <Button
                      size="xs"
                      variant={outSource === 'NON_SALES' ? 'filled' : 'default'}
                      color={outSource === 'NON_SALES' ? 'green' : undefined}
                      onClick={() => {
                        setOutSource('NON_SALES');
                        if (photos.length > 4) setPhotos((prev) => prev.slice(0, 4));
                      }}
                    >
                      Marketing / Sample
                    </Button>
                    <Button
                      size="xs"
                      variant={outSource === 'DISPOSE' ? 'filled' : 'default'}
                      color={outSource === 'DISPOSE' ? 'red' : undefined}
                      onClick={() => setOutSource('DISPOSE')}
                    >
                      Dispose
                    </Button>
                  </Group>

                  <Select
                    label="Warehouse"
                    size="sm"
                    data={warehouseSelectData}
                    value={warehouseId}
                    onChange={(v) => setWarehouseId(v || 'WH-MAIN')}
                  />

                  {outSource === 'NON_SALES' ? (
                    <Stack gap="xs">
                      <Select
                        label="Purpose"
                        size="sm"
                        data={NSO_PURPOSES}
                        value={nsoPurpose}
                        onChange={(v) => setNsoPurpose(v || 'Marketing')}
                      />
                      <TextInput
                        label="Recipient Name"
                        placeholder="Person / Company collecting goods"
                        size="sm"
                        required
                        value={nsoRecipientName}
                        onChange={(e) => setNsoRecipientName(e.currentTarget.value)}
                      />
                    </Stack>
                  ) : (
                    <Stack gap="xs">
                      <Group gap="xs" grow>
                        <Button
                          size="xs"
                          variant={disposeBucket === 'WAREHOUSE' ? 'filled' : 'default'}
                          color={disposeBucket === 'WAREHOUSE' ? 'red' : undefined}
                          onClick={() => setDisposeBucket('WAREHOUSE')}
                        >
                          From Available
                        </Button>
                        <Button
                          size="xs"
                          variant={disposeBucket === 'QUARANTINE' ? 'filled' : 'default'}
                          color={disposeBucket === 'QUARANTINE' ? 'red' : undefined}
                          onClick={() => setDisposeBucket('QUARANTINE')}
                        >
                          From Quarantine
                        </Button>
                      </Group>
                      <Select
                        label="Dispose Reason"
                        size="sm"
                        data={DISPOSE_REASONS}
                        value={disposeReason}
                        onChange={(v) => setDisposeReason(v || 'Damaged')}
                      />
                      {disposeBucket === 'QUARANTINE' && (
                        <Select
                          label="GRTN Reference (Optional)"
                          size="sm"
                          searchable
                          clearable
                          data={grtns.map((g) => ({
                            value: g.grtn_number,
                            label: `${g.grtn_number} (${g.buyer_name || g.doc_number})`,
                          }))}
                          value={selectedGrtnNo}
                          onChange={(v) => setSelectedGrtnNo(v || '')}
                        />
                      )}
                    </Stack>
                  )}
                </Stack>
              )}

              {/* Live stock warnings */}
              {stockIssues.length > 0 && (
                <Box py="xs" style={{ borderTop: '1px solid #FECACA', borderBottom: '1px solid #FECACA' }}>
                  <Text size="xs" fw={700} c="red.7">
                    Insufficient Stock in {whNameOf(activeCheckWhId)}:
                  </Text>
                  {stockIssues.map((msg, i) => (
                    <Text key={i} size="xs" c="red.6">
                      • {msg}
                    </Text>
                  ))}
                </Box>
              )}

              {/* Photos */}
              <Box>
                <Group justify="space-between" mb={6}>
                  <Text size="xs" fw={600}>
                    Photos ({photos.length}/{maxPhotos} — Min {minPhotos}, Max {maxPhotos})
                  </Text>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    style={{ display: 'none' }}
                    onChange={(e) => void handlePhotoFiles(e.currentTarget.files)}
                  />
                  <Button
                    size="xs"
                    variant="default"
                    loading={compressing}
                    disabled={photos.length >= maxPhotos}
                    leftSection={<IconCamera size={14} />}
                    onClick={() => photoInputRef.current?.click()}
                  >
                    Add Photos
                  </Button>
                </Group>
                {photos.length > 0 && (
                  <Group gap="xs" wrap="wrap">
                    {photos.map((src, idx) => (
                      <Stack key={idx} gap={2} align="center">
                        <img
                          src={src}
                          alt={`Photo ${idx + 1}`}
                          style={{
                            width: 68,
                            height: 68,
                            objectFit: 'cover',
                            borderRadius: 6,
                            border: '1px solid #E2E8F0',
                          }}
                        />
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          color="red"
                          onClick={() => setPhotos(photos.filter((_, i) => i !== idx))}
                        >
                          Remove
                        </Button>
                      </Stack>
                    ))}
                  </Group>
                )}
              </Box>

              <Textarea
                label="Remark (Optional)"
                placeholder="Notes for this stock movement"
                size="sm"
                minRows={2}
                value={remark}
                onChange={(e) => setRemark(e.currentTarget.value)}
              />
            </Stack>
          </Box>

          <Box px="md" py="sm" style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}>
            <Button
              fullWidth
              size="md"
              bg="#166534"
              onClick={() => {
                const err = validateStep2();
                if (err) {
                  notifications.show({ color: 'red', title: 'Check Form', message: err });
                  return;
                }
                setStep(3);
              }}
            >
              Review Summary
            </Button>
          </Box>
        </Box>
      ) : (
        /* ==================== STEP 3: REVIEW & SLIDE-TO-SUBMIT ==================== */
        <Box flex={1} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }} bg="white">
          <Group
            px="md"
            py="xs"
            justify="space-between"
            style={{ borderBottom: '1px solid #F1F5F9', flexShrink: 0 }}
          >
            <Button
              size="compact-xs"
              variant="subtle"
              color="dark"
              leftSection={<IconChevronLeft size={14} />}
              onClick={() => setStep(2)}
            >
              Edit Details
            </Button>
            <Text size="11px" fw={700} c="#166534">
              STEP 3 OF 3 — REVIEW &amp; CONFIRM
            </Text>
          </Group>

          <Box flex={1} style={{ overflowY: 'auto' }} px="md" py="sm">
            <Stack gap="sm">
              <Box pb="xs" style={{ borderBottom: '1px solid #F1F5F9' }}>
                <Text size="xs" c="dimmed">
                  Movement Type
                </Text>
                <Text size="sm" fw={700}>
                  {moveCategory === 'TRANSFER'
                    ? `Transfer: ${whNameOf(fromWhId)} → ${whNameOf(toWhId)}`
                    : moveCategory === 'IN'
                      ? inSource === 'SO'
                        ? `Stock In (SO / GRN) — ${whNameOf(warehouseId)}`
                        : `Stock In (GRTN Release) — ${whNameOf(warehouseId)}`
                      : outSource === 'NON_SALES'
                        ? `Stock Out (Auto Non-Sales Order · ${nsoPurpose}) — ${whNameOf(warehouseId)}`
                        : `Dispose (${disposeBucket === 'QUARANTINE' ? 'Quarantine' : 'Available'} · ${disposeReason}) — ${whNameOf(warehouseId)}`}
                </Text>
                {isNonSalesOut && (
                  <Text size="xs" c="dimmed" mt={4}>
                    Recipient: <strong>{nsoRecipientName}</strong> · Address:{' '}
                    <strong>{nsoAddress || 'Warehouse Pickup'}</strong>
                  </Text>
                )}
                {remark && (
                  <Text size="xs" c="dimmed" mt={4}>
                    Remark: {remark}
                  </Text>
                )}
              </Box>

              <Box>
                <Text size="xs" fw={700} c="dimmed" mb={6}>
                  ITEMS ({selectedArray.length} SKU · {totalSelectedEa} EA)
                </Text>
                {selectedArray.map((line) => (
                  <Box
                    key={line.sku}
                    py="xs"
                    style={{ borderBottom: '1px solid #F1F5F9' }}
                  >
                    <Group justify="space-between" wrap="nowrap" gap="sm" align="center">
                      <ProductThumb
                        src={catalogBySku.get(line.sku)?.image_url || line.image_url}
                        alt={line.product_name}
                        size={44}
                      />
                      <Box miw={0} flex={1}>
                        <Text size="xs" fw={700}>
                          {line.sku}
                        </Text>
                        <Text size="xs" c="dimmed" lineClamp={1}>
                          {line.product_name}
                        </Text>
                      </Box>
                      <Box ta="right" style={{ flexShrink: 0 }}>
                        <Text size="sm" fw={700} c="#166534">
                          {line.qty_ea} EA
                        </Text>
                        <Text size="11px" c="dimmed">
                          {formatCtnEa(line.qty_ea, line.pack_qty)}
                        </Text>
                      </Box>
                    </Group>
                    {line.expiry_batches.length > 0 && (
                      <Text size="11px" c="dimmed" mt={2}>
                        Expiry:{' '}
                        {line.expiry_batches
                          .map((b) => `${formatExpiryMonth(b.expiry_month, true)} (${b.qty_ea} EA)`)
                          .join(', ')}
                      </Text>
                    )}
                  </Box>
                ))}
              </Box>

              <Box>
                <Text size="xs" fw={700} c="dimmed" mb={6}>
                  ATTACHED PHOTOS ({photos.length})
                </Text>
                <Group gap="xs" wrap="wrap">
                  {photos.map((src, i) => (
                    <img
                      key={i}
                      src={src}
                      alt={`Proof ${i + 1}`}
                      style={{
                        width: 60,
                        height: 60,
                        objectFit: 'cover',
                        borderRadius: 6,
                        border: '1px solid #E2E8F0',
                      }}
                    />
                  ))}
                </Group>
              </Box>
            </Stack>
          </Box>

          <Box px="md" py="sm" style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}>
            <SlideToConfirmButton
              label="Slide to Submit Movement"
              loading={submitting}
              onConfirm={() => void handleFinalSubmit()}
            />
          </Box>
        </Box>
      )}

      {/* Product Picker Modal (Multi-Add matching Project3/stock-flow/) */}
      <Modal
        opened={pickerOpen}
        onClose={() => setPickerOpen(false)}
        title="Select Products"
        centered
        size="md"
        zIndex={1800}
        styles={{ body: { padding: 0 } }}
      >
        <Box style={{ display: 'flex', flexDirection: 'column', height: '72vh' }}>
          <Box px="md" py="xs" style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
            <TextInput
              placeholder="Search SKU, product name, brand, barcode..."
              size="sm"
              leftSection={<IconSearch size={16} />}
              value={pickerSearch}
              onChange={(e) => setPickerSearch(e.currentTarget.value)}
            />
          </Box>
          <Box flex={1} style={{ overflowY: 'auto' }}>
            {pickerResults.length === 0 ? (
              <Center py="xl" px="md">
                <Text size="xs" c="dimmed">
                  No matching products found.
                </Text>
              </Center>
            ) : (
              pickerResults.map((p) => {
                const isAdded = Boolean(selectedLines[p.sku]);
                return (
                  <UnstyledButton
                    key={p.sku}
                    w="100%"
                    px="md"
                    py="xs"
                    bg={isAdded ? '#F0FDF4' : 'white'}
                    onClick={() => {
                      if (isAdded) {
                        removeItemFromList(p.sku);
                      } else {
                        addProductToList(p, 1);
                      }
                    }}
                    style={{ display: 'block', borderBottom: '1px solid #F1F5F9' }}
                  >
                    <Group wrap="nowrap" gap="sm" align="center">
                      <ProductThumb src={p.image_url} alt={p.product_name} size={48} />
                      <Box miw={0} flex={1}>
                        <Text size="xs" fw={700} c="#166534">
                          {p.sku}
                        </Text>
                        <Text size="sm" fw={600} c="dark" lineClamp={1}>
                          {p.product_name}
                        </Text>
                        <Text size="11px" c="dimmed">
                          {p.brand} · Pack {p.pack_qty} · Avail {p.available_qty_ea} EA
                        </Text>
                      </Box>
                      <Group gap={4} style={{ flexShrink: 0 }}>
                        {isAdded ? (
                          <>
                            <IconCheck size={15} color="#166534" />
                            <Text size="xs" fw={700} c="#166534">
                              Added
                            </Text>
                          </>
                        ) : (
                          <Text size="xs" fw={600} c="dimmed">
                            + Add
                          </Text>
                        )}
                      </Group>
                    </Group>
                  </UnstyledButton>
                );
              })
            )}
          </Box>
          <Box px="md" py="sm" style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}>
            <Button fullWidth size="sm" bg="#166534" onClick={() => setPickerOpen(false)}>
              Done Selecting ({addedList.length})
            </Button>
          </Box>
        </Box>
      </Modal>

      {/* Flag Remark Modal */}
      <Modal
        opened={Boolean(flagTarget)}
        onClose={() => setFlagTarget(null)}
        title={flagTarget ? `Flag Movement — ${flagTarget.doc_no}` : 'Flag Movement'}
        centered
        size="sm"
        zIndex={1800}
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Describe what looks wrong so Admin/Manager can review and correct it in Orbit Panel.
          </Text>
          <Textarea
            label="Flag Remark"
            placeholder="e.g. Wrong quantity entered, should be 12 EA instead of 21 EA"
            minRows={3}
            required
            value={flagRemark}
            onChange={(e) => setFlagRemark(e.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" size="xs" onClick={() => setFlagTarget(null)}>
              Cancel
            </Button>
            <Button
              size="xs"
              color="red"
              loading={flagSubmitting}
              disabled={!flagRemark.trim()}
              onClick={() => void handleSubmitFlag()}
            >
              Submit Flag
            </Button>
          </Group>
        </Stack>
      </Modal>

      <BarcodeScannerModal
        opened={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onDetected={handleBarcodeDetected}
      />

      <QuickCalcModal
        opened={Boolean(calcTargetSku)}
        onClose={() => setCalcTargetSku(null)}
        initialValue={calcTargetSku ? selectedLines[calcTargetSku]?.qty_ea || 0 : 0}
        packQty={calcProduct?.pack_qty || 1}
        label={calcProduct ? `Quick Calc — ${calcProduct.sku}` : 'Quick Calculator'}
        onApply={(ea) => {
          if (calcProduct) setItemQty(calcProduct, ea);
        }}
      />
    </Box>
  );
};

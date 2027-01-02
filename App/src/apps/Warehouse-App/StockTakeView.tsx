import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconCalculator,
  IconChevronLeft,
  IconPlus,
  IconQrcode,
  IconSearch,
  IconTrash,
  IconUsers,
} from '@tabler/icons-react';
import { useAuth } from '../../core/context/AuthContext';
import { SlideToConfirmButton } from '../../core/ui/SlideToConfirmButton';
import {
  formatCtnEa,
  formatExpiryMonth,
  formatGmt8Date,
} from '../../../../shared/lib/warehouseUtils';
import {
  fetchLocations,
  fetchStockTakeDetail,
  fetchStockTakes,
  joinStockTake,
  lockStockTakeSku,
  saveStockTakeItem,
  startStockTake,
  submitFinalStockTake,
  type ExpiryBatchEntry,
  type StockTakeItem,
  type StockTakeSession,
  type WarehouseLocation,
} from './api';
import { BarcodeScannerModal } from './BarcodeScannerModal';
import { ProductThumb } from './ProductThumb';
import { QuickCalcModal } from './QuickCalcModal';

export const StockTakeView: React.FC<{ refreshSignal: number }> = ({ refreshSignal }) => {
  const { currentUser } = useAuth();
  const currentUserId = String(currentUser?.id || currentUser?.name || '');
  const currentUserName = String(currentUser?.name || 'User');

  const [loading, setLoading] = useState(true);
  const [locations, setLocations] = useState<WarehouseLocation[]>([]);
  const [sessions, setSessions] = useState<StockTakeSession[]>([]);

  // Start Counting Modal
  const [startModalOpen, setStartModalOpen] = useState(false);
  const [startWhId, setStartWhId] = useState<string>('WH-MAIN');
  const [startScope, setStartScope] = useState<'FULL' | 'PARTIAL'>('FULL');
  const [startRemark, setStartRemark] = useState('');
  const [starting, setStarting] = useState(false);

  // Active Session State
  const [activeSession, setActiveSession] = useState<StockTakeSession | null>(null);
  const [search, setSearch] = useState('');
  const [scannerOpen, setScannerOpen] = useState(false);
  const [submittingFinal, setSubmittingFinal] = useState(false);

  // Dedicated Single-SKU Counting Page State
  const [countingSku, setCountingSku] = useState<string | null>(null);
  const [batchRows, setBatchRows] = useState<ExpiryBatchEntry[]>([{ expiry_month: '', qty_ea: 0 }]);
  const [savingSku, setSavingSku] = useState(false);
  const [calcBatchIdx, setCalcBatchIdx] = useState<number | null>(null);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const [locRes, stRes] = await Promise.all([fetchLocations(), fetchStockTakes()]);
      const activeLocs = (locRes.locations || []).filter((l) => l.is_active !== false);
      setLocations(activeLocs);
      if (activeLocs.length > 0) {
        setStartWhId((prev) => (activeLocs.some((l) => l.id === prev) ? prev : activeLocs[0].id));
      }
      setSessions(stRes.records || []);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Load Failed',
        message: err instanceof Error ? err.message : 'Could not load Stock Take sessions.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions, refreshSignal]);

  // Live polling every 4s while inside an active Counting session for live SKU locks & team updates
  useEffect(() => {
    if (!activeSession || activeSession.status !== 'Counting') return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetchStockTakeDetail(activeSession.id);
        if (!cancelled && res.record) {
          setActiveSession(res.record);
        }
      } catch {
        // Ignore transient poll errors
      }
    };
    const timer = window.setInterval(() => void poll(), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeSession?.id, activeSession?.status]);

  // Refresh active session on header refresh
  useEffect(() => {
    if (!activeSession) return;
    void fetchStockTakeDetail(activeSession.id)
      .then((res) => {
        if (res.record) setActiveSession(res.record);
      })
      .catch(() => {});
  }, [refreshSignal]);

  const handleStartSession = async () => {
    setStarting(true);
    try {
      const res = await startStockTake({
        warehouse_id: startWhId || locations[0]?.id || 'WH-MAIN',
        scope: startScope,
        remark: startRemark,
      });
      setStartModalOpen(false);
      setStartRemark('');
      setActiveSession(res.record);
      notifications.show({
        color: 'green',
        title: 'Stock Take Started',
        message: `You are the session host for ${res.record.doc_no}.`,
      });
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Start Failed',
        message: err instanceof Error ? err.message : 'Could not start Stock Take.',
      });
    } finally {
      setStarting(false);
    }
  };

  const handleJoinOrResume = async (sess: StockTakeSession) => {
    try {
      const res = await joinStockTake(sess.id);
      setActiveSession(res.record);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Join Failed',
        message: err instanceof Error ? err.message : 'Could not join session.',
      });
    }
  };

  const openSkuCounting = async (item: StockTakeItem) => {
    if (!activeSession) return;
    try {
      const lockRes = await lockStockTakeSku(activeSession.id, item.sku, 'lock');
      setActiveSession((prev) =>
        prev ? { ...prev, active_locks: lockRes.active_locks } : prev
      );
      if (lockRes.locked_by_other && lockRes.locked_by) {
        notifications.show({
          color: 'orange',
          title: 'SKU Currently Being Counted',
          message: `${lockRes.locked_by.user_name} is counting ${item.sku}.`,
        });
        return;
      }
    } catch {
      // Proceed even if lock check fails transiently
    }

    const initialBatches: ExpiryBatchEntry[] =
      Array.isArray(item.counted_batches) && item.counted_batches.length > 0
        ? item.counted_batches.map((b) => ({ ...b }))
        : item.counted_qty_ea !== null && item.counted_qty_ea > 0
          ? [{ expiry_month: '', qty_ea: item.counted_qty_ea }]
          : [{ expiry_month: '', qty_ea: 0 }];

    setBatchRows(initialBatches);
    setCountingSku(item.sku);
  };

  const closeSkuCounting = async () => {
    if (activeSession && countingSku) {
      try {
        const lockRes = await lockStockTakeSku(activeSession.id, countingSku, 'unlock');
        setActiveSession((prev) =>
          prev ? { ...prev, active_locks: lockRes.active_locks } : prev
        );
      } catch {
        // ignore
      }
    }
    setCountingSku(null);
  };

  const filteredSessionItems = useMemo(() => {
    if (!activeSession) return [];
    const tokens = search
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    return (activeSession.items || []).filter((it) => {
      if (tokens.length === 0) return true;
      const hay = `${it.sku} ${it.product_name} ${it.brand} ${it.single_barcode || ''} ${it.carton_barcode || ''}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [activeSession, search]);

  const currentCountingItem = useMemo(
    () => (activeSession?.items || []).find((it) => it.sku === countingSku) || null,
    [activeSession, countingSku]
  );

  const handleSaveSkuCount = async (goToNext: boolean) => {
    if (!activeSession || !currentCountingItem) return;
    setSavingSku(true);
    try {
      const cleanBatches = batchRows.filter((b) => (Number(b.qty_ea) || 0) > 0);
      const res = await saveStockTakeItem(activeSession.id, {
        sku: currentCountingItem.sku,
        counted_batches: cleanBatches,
        release_lock: true,
      });
      const updatedSession = res.record || activeSession;
      setActiveSession(updatedSession);
      notifications.show({
        color: 'green',
        title: 'Count Saved',
        message: `${currentCountingItem.sku}: ${res.item.counted_qty_ea ?? 0} EA`,
      });

      if (goToNext) {
        const list = filteredSessionItems;
        const curIdx = list.findIndex((x) => x.sku === currentCountingItem.sku);
        const nextItem = curIdx >= 0 && curIdx + 1 < list.length ? list[curIdx + 1] : null;
        if (nextItem) {
          setCountingSku(null);
          await openSkuCounting(nextItem);
          return;
        }
      }
      setCountingSku(null);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Save Failed',
        message: err instanceof Error ? err.message : 'Could not save SKU count.',
      });
    } finally {
      setSavingSku(false);
    }
  };

  const handleFinalSubmission = async () => {
    if (!activeSession) return;
    setSubmittingFinal(true);
    try {
      await submitFinalStockTake(activeSession.id);
      notifications.show({
        color: 'green',
        title: 'Stock Take Submitted',
        message: `${activeSession.doc_no} sent to Orbit Panel for Manager review & approval.`,
      });
      setActiveSession(null);
      setCountingSku(null);
      void loadSessions();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Submission Blocked',
        message: err instanceof Error ? err.message : 'Failed to submit Stock Take.',
      });
    } finally {
      setSubmittingFinal(false);
    }
  };

  const isHost =
    Boolean(activeSession) &&
    (activeSession!.host_user_id === currentUserId ||
      activeSession!.host_user_name.toLowerCase() === currentUserName.toLowerCase());

  /* ==================== VIEW 3: DEDICATED SINGLE-SKU COUNTING SCREEN ==================== */
  if (activeSession && currentCountingItem) {
    const totalEa = batchRows.reduce((sum, b) => sum + Math.max(0, Number(b.qty_ea) || 0), 0);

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
            onClick={() => void closeSkuCounting()}
          >
            Back to SKUs
          </Button>
          <Text size="xs" fw={700} c="#166534">
            COUNTING SKU
          </Text>
        </Group>

        <Box flex={1} style={{ overflowY: 'auto' }} px="md" py="sm">
          <Stack gap="md">
            <Box pb="sm" style={{ borderBottom: '1px solid #F1F5F9' }}>
              <Group wrap="nowrap" gap="sm" align="flex-start">
                <ProductThumb
                  src={currentCountingItem.image_url}
                  alt={currentCountingItem.product_name}
                  size={60}
                />
                <Box miw={0} flex={1}>
                  <Text size="xs" fw={700} c="#166534">
                    {currentCountingItem.sku}
                  </Text>
                  <Text size="md" fw={700} c="dark">
                    {currentCountingItem.product_name}
                  </Text>
                  <Text size="xs" c="dimmed" mt={2}>
                    {currentCountingItem.brand} · Pack: {currentCountingItem.pack_qty} EA / CTN
                  </Text>
                  {currentCountingItem.counted_by && (
                    <Text size="11px" c="dimmed" mt={2}>
                      Last counted by {currentCountingItem.counted_by}
                    </Text>
                  )}
                </Box>
              </Group>
            </Box>

            <Box>
              <Group justify="space-between" align="center" mb="xs">
                <Text size="xs" fw={700} c="dark">
                  Physical Count &amp; Expiry Batches
                </Text>
                <Button
                  size="compact-xs"
                  variant="default"
                  leftSection={<IconPlus size={13} />}
                  onClick={() =>
                    setBatchRows((prev) => [...prev, { expiry_month: '', qty_ea: 0 }])
                  }
                >
                  Add Expiry Date
                </Button>
              </Group>

              <Stack gap="sm">
                {batchRows.map((row, idx) => (
                  <Box
                    key={idx}
                    pb="sm"
                    style={{ borderBottom: '1px solid #F1F5F9' }}
                  >
                    <Group justify="space-between" mb={4}>
                      <Text size="xs" fw={600} c="dimmed">
                        Batch {idx + 1}
                      </Text>
                      {batchRows.length > 1 && (
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          color="red"
                          leftSection={<IconTrash size={12} />}
                          onClick={() =>
                            setBatchRows((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          Remove
                        </Button>
                      )}
                    </Group>

                    <Group gap="xs" align="flex-end" wrap="nowrap">
                      <NumberInput
                        label="Qty"
                        size="sm"
                        min={0}
                        flex={1}
                        value={row.qty_ea}
                        onChange={(v) => {
                          const next = [...batchRows];
                          next[idx] = { ...next[idx], qty_ea: Math.max(0, Number(v) || 0) };
                          setBatchRows(next);
                        }}
                      />
                      <Button
                        size="sm"
                        variant="default"
                        leftSection={<IconCalculator size={15} />}
                        onClick={() => setCalcBatchIdx(idx)}
                      >
                        Calc
                      </Button>
                    </Group>

                    <TextInput
                      label="Expiry Month & Year (Optional)"
                      type="month"
                      size="sm"
                      mt="xs"
                      value={row.expiry_month}
                      onChange={(e) => {
                        const val = e.currentTarget.value;
                        const next = [...batchRows];
                        next[idx] = { ...next[idx], expiry_month: val };
                        setBatchRows(next);
                      }}
                    />
                  </Box>
                ))}
              </Stack>
            </Box>

            <Box py="xs" style={{ borderTop: '1px solid #E2E8F0' }}>
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Total Counted for {currentCountingItem.sku}
                </Text>
                <Box ta="right">
                  <Text size="lg" fw={700} c="#166534" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {totalEa} EA
                  </Text>
                  <Text size="xs" c="dimmed">
                    {formatCtnEa(totalEa, currentCountingItem.pack_qty)}
                  </Text>
                </Box>
              </Group>
            </Box>
          </Stack>
        </Box>

        <Box px="md" py="sm" style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}>
          <Group gap="xs" grow>
            <Button
              size="md"
              variant="default"
              loading={savingSku}
              onClick={() => void handleSaveSkuCount(false)}
            >
              Save &amp; Back
            </Button>
            <Button
              size="md"
              bg="#166534"
              loading={savingSku}
              onClick={() => void handleSaveSkuCount(true)}
            >
              Save &amp; Next SKU
            </Button>
          </Group>
        </Box>

        <QuickCalcModal
          opened={calcBatchIdx !== null}
          onClose={() => setCalcBatchIdx(null)}
          initialValue={calcBatchIdx !== null ? batchRows[calcBatchIdx]?.qty_ea || 0 : 0}
          packQty={currentCountingItem.pack_qty}
          label={`Calculator — ${currentCountingItem.sku}`}
          onApply={(ea) => {
            if (calcBatchIdx === null) return;
            const next = [...batchRows];
            next[calcBatchIdx] = { ...next[calcBatchIdx], qty_ea: ea };
            setBatchRows(next);
          }}
        />
      </Box>
    );
  }

  /* ==================== VIEW 2: ACTIVE COLLABORATIVE SESSION OVERVIEW ==================== */
  if (activeSession) {
    const countedCount = (activeSession.items || []).filter(
      (it) => it.counted_qty_ea !== null
    ).length;
    const participantsNames = (activeSession.participants || [])
      .map((p) => p.name)
      .filter(Boolean)
      .join(', ');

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
            onClick={() => {
              setActiveSession(null);
              void loadSessions();
            }}
          >
            Sessions
          </Button>
          <Text size="xs" fw={700} c="#166534">
            {activeSession.doc_no}
          </Text>
        </Group>

        <Box px="md" py="xs" bg="#F8FAFC" style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
          <Text size="xs" fw={700} c="dark">
            {activeSession.warehouse_name} · {activeSession.scope} Stock Take
          </Text>
          <Text size="11px" c="dimmed">
            Host: <strong>{activeSession.host_user_name}</strong> · Team: {participantsNames || '-'}
          </Text>
          <Group gap="xs" mt="xs" wrap="nowrap">
            <TextInput
              placeholder="Search SKU, product, barcode..."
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
        </Box>

        <Box flex={1} style={{ overflowY: 'auto' }}>
          {filteredSessionItems.map((it) => {
            const lock = activeSession.active_locks?.[it.sku];
            const lockedByOther =
              Boolean(lock) &&
              lock.user_id !== currentUserId &&
              lock.user_name.toLowerCase() !== currentUserName.toLowerCase();
            const isCounted = it.counted_qty_ea !== null;

            return (
              <UnstyledButton
                key={it.sku}
                w="100%"
                px="md"
                py="sm"
                bg={lockedByOther ? '#FFF7ED' : isCounted ? '#F0FDF4' : 'white'}
                onClick={() => void openSkuCounting(it)}
                style={{
                  display: 'block',
                  borderBottom: '1px solid #F1F5F9',
                }}
              >
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                  <ProductThumb src={it.image_url} alt={it.product_name} size={48} />
                  <Box miw={0} flex={1}>
                    <Text size="xs" fw={700} c="#166534">
                      {it.sku}
                    </Text>
                    <Text size="sm" fw={600} c="dark" lineClamp={1}>
                      {it.product_name}
                    </Text>
                    {lockedByOther ? (
                      <Text size="xs" fw={700} c="orange.8" mt={2}>
                        {lock.user_name} is counting...
                      </Text>
                    ) : isCounted ? (
                      <Text size="11px" c="dimmed" mt={2}>
                        Counted by {it.counted_by || 'Staff'}
                        {(it.counted_batches || []).length > 0 &&
                          ` · ${(it.counted_batches || [])
                            .map((b) => `${formatExpiryMonth(b.expiry_month, true)}: ${b.qty_ea}`)
                            .join(', ')}`}
                      </Text>
                    ) : (
                      <Text size="11px" c="dimmed" mt={2}>
                        Tap to count
                      </Text>
                    )}
                  </Box>
                  <Box ta="right" style={{ flexShrink: 0 }}>
                    <Text
                      size="sm"
                      fw={700}
                      c={isCounted ? '#166534' : 'dimmed'}
                      style={{ fontVariantNumeric: 'tabular-nums' }}
                    >
                      {isCounted ? `${it.counted_qty_ea} EA` : 'Pending'}
                    </Text>
                    {isCounted && (
                      <Text size="11px" c="dimmed">
                        {formatCtnEa(it.counted_qty_ea || 0, it.pack_qty)}
                      </Text>
                    )}
                  </Box>
                </Group>
              </UnstyledButton>
            );
          })}
        </Box>

        {/* Bottom Host-Only Final Submission Bar */}
        <Box px="md" py="sm" style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}>
          {isHost ? (
            <SlideToConfirmButton
              label="Slide for Final Submission"
              disabled={countedCount === 0}
              loading={submittingFinal}
              onConfirm={() => void handleFinalSubmission()}
            />
          ) : (
            <Text size="xs" c="dimmed" ta="center" py={4}>
              Only host (<strong>{activeSession.host_user_name}</strong>) can perform Final Submission.
            </Text>
          )}
        </Box>

        <BarcodeScannerModal
          opened={scannerOpen}
          onClose={() => setScannerOpen(false)}
          onDetected={(code) => {
            const norm = code.trim().toLowerCase();
            const found = (activeSession.items || []).find(
              (it) =>
                it.sku.toLowerCase() === norm ||
                it.single_barcode?.toLowerCase() === norm ||
                it.carton_barcode?.toLowerCase() === norm
            );
            if (found) {
              void openSkuCounting(found);
            } else {
              setSearch(code.trim());
            }
          }}
        />
      </Box>
    );
  }

  /* ==================== VIEW 1: ACTIVE STOCK TAKE SESSIONS LIST ==================== */
  const openSessions = sessions.filter((s) => s.status === 'Counting' || s.status === 'Draft');
  const completedSessions = sessions.filter(
    (s) => s.status === 'Submitted' || s.status === 'Approved'
  );

  return (
    <Box flex={1} style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }} bg="white">
      <Box px="md" py="sm" style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
        <Button
          fullWidth
          size="md"
          bg="#166534"
          leftSection={<IconPlus size={18} />}
          onClick={() => setStartModalOpen(true)}
        >
          Start Counting
        </Button>
      </Box>

      <Box flex={1} style={{ overflowY: 'auto' }}>
        {loading ? (
          <Center py="xl">
            <Loader size="sm" />
          </Center>
        ) : (
          <Stack gap={0}>
            <Box px="md" py="xs" bg="#F8FAFC" style={{ borderBottom: '1px solid #E2E8F0' }}>
              <Text size="11px" fw={700} c="dimmed">
                ACTIVE COUNTING SESSIONS
              </Text>
            </Box>
            {openSessions.length === 0 ? (
              <Box px="md" py="lg" style={{ borderBottom: '1px solid #F1F5F9' }}>
                <Text size="xs" c="dimmed" ta="center">
                  No active Stock Take sessions. Tap "Start Counting" to open a new session.
                </Text>
              </Box>
            ) : (
              openSessions.map((sess) => {
                const amHost =
                  sess.host_user_id === currentUserId ||
                  sess.host_user_name.toLowerCase() === currentUserName.toLowerCase();
                const alreadyJoined = (sess.participants || []).some(
                  (p) =>
                    p.user_id === currentUserId ||
                    p.name.toLowerCase() === currentUserName.toLowerCase()
                );
                const counted = (sess.items || []).filter((it) => it.counted_qty_ea !== null).length;

                return (
                  <Box
                    key={sess.id}
                    px="md"
                    py="sm"
                    style={{ borderBottom: '1px solid #F1F5F9' }}
                  >
                    <Text size="sm" fw={700} c="dark">
                      {sess.doc_no} · {sess.warehouse_name}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {sess.scope} Stock Take · Host: <strong>{sess.host_user_name}</strong> ·{' '}
                      {counted} SKU(s) counted
                    </Text>
                    <Text size="11px" c="dimmed">
                      Started {formatGmt8Date(sess.created_at, true)}
                    </Text>
                    <Button
                      fullWidth
                      size="sm"
                      mt="xs"
                      variant={amHost || alreadyJoined ? 'filled' : 'light'}
                      color="green"
                      leftSection={<IconUsers size={15} />}
                      onClick={() => void handleJoinOrResume(sess)}
                    >
                      {amHost
                        ? 'Resume Hosting'
                        : alreadyJoined
                          ? `Continue Counting with ${sess.host_user_name}`
                          : `Count Together with ${sess.host_user_name}`}
                    </Button>
                  </Box>
                );
              })
            )}

            {completedSessions.length > 0 && (
              <>
                <Box px="md" py="xs" bg="#F8FAFC" style={{ borderBottom: '1px solid #E2E8F0' }}>
                  <Text size="11px" fw={700} c="dimmed">
                    RECENT SUBMITTED / APPROVED
                  </Text>
                </Box>
                {completedSessions.slice(0, 10).map((sess) => (
                  <Box
                    key={sess.id}
                    px="md"
                    py="sm"
                    style={{ borderBottom: '1px solid #F1F5F9' }}
                  >
                    <Group justify="space-between" wrap="nowrap">
                      <Box miw={0} flex={1}>
                        <Text size="xs" fw={700}>
                          {sess.doc_no} · {sess.warehouse_name}
                        </Text>
                        <Text size="11px" c="dimmed">
                          {sess.scope} · Host: {sess.host_user_name} ·{' '}
                          {formatGmt8Date(sess.submitted_at || sess.created_at, true)}
                        </Text>
                      </Box>
                      <Text
                        size="xs"
                        fw={700}
                        c={sess.status === 'Approved' ? 'teal.7' : 'orange.7'}
                      >
                        {sess.status}
                      </Text>
                    </Group>
                  </Box>
                ))}
              </>
            )}
          </Stack>
        )}
      </Box>

      {/* Modal: Start Counting */}
      <Modal
        opened={startModalOpen}
        onClose={() => setStartModalOpen(false)}
        title="Start Stock Take Session"
        centered
        size="sm"
        zIndex={1800}
      >
        <Stack gap="sm">
          <Select
            label="Warehouse"
            size="sm"
            data={locations.map((l) => ({ value: l.id, label: l.name }))}
            value={startWhId}
            onChange={(v) => setStartWhId(v || 'WH-MAIN')}
          />
          <Box>
            <Text size="xs" fw={600} mb={6}>
              Scope
            </Text>
            <Group gap="xs" grow>
              <Button
                size="xs"
                variant={startScope === 'FULL' ? 'filled' : 'default'}
                color={startScope === 'FULL' ? 'green' : undefined}
                onClick={() => setStartScope('FULL')}
              >
                Full Stock Take
              </Button>
              <Button
                size="xs"
                variant={startScope === 'PARTIAL' ? 'filled' : 'default'}
                color={startScope === 'PARTIAL' ? 'green' : undefined}
                onClick={() => setStartScope('PARTIAL')}
              >
                Partial Stock Take
              </Button>
            </Group>
          </Box>
          <TextInput
            label="Remark (Optional)"
            size="sm"
            placeholder="e.g. Monthly count"
            value={startRemark}
            onChange={(e) => setStartRemark(e.currentTarget.value)}
          />
          <Group justify="flex-end" mt="xs">
            <Button variant="default" size="xs" onClick={() => setStartModalOpen(false)}>
              Cancel
            </Button>
            <Button size="xs" bg="#166534" loading={starting} onClick={() => void handleStartSession()}>
              Start as Host
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Box>
  );
};

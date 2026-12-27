import React, { useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Divider,
  Group,
  Image,
  Loader,
  Modal,
  NumberInput,
  ScrollArea,
  Select,
  Stack,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowBackUp,
  IconCamera,
  IconNavigation,
  IconSearch,
  IconX,
} from '@tabler/icons-react';
import { Footer } from '../../core/ui/Footer';
import { Header } from '../../core/ui/Header';
import { OrderCard } from '../../core/ui/OrderCard';
import { SlideToConfirmButton } from '../../core/ui/SlideToConfirmButton';
import { ConfirmItemsSlidePage } from './ConfirmItemsSlidePage';
import { formatDMY, formatHM } from '../../core/utils/date';
import {
  completeDriverReturn,
  compressImageToDataUrl,
  releaseDriverReturn,
  takeDriverReturn,
  type DriverCatalogItem,
  type DriverReturnItem,
  type DriverReturnOrder,
  type DriverReturnsResponse,
} from './api';

type CollectFilter = 'My Jobs' | 'Pending' | 'All';
const COLLECT_FILTERS: CollectFilter[] = ['My Jobs', 'Pending', 'All'];

interface CollectReturnViewProps {
  returnsData: DriverReturnsResponse;
  loading: boolean;
  actorName: string;
  jobOn?: boolean;
  activeDocNumber: string | null;
  onOpenDetail: (docNumber: string) => void;
  onCloseDetail: () => void;
  onReload: () => Promise<void>;
}

export const CollectReturnView: React.FC<CollectReturnViewProps> = ({
  returnsData,
  loading,
  actorName,
  jobOn = false,
  activeDocNumber,
  onOpenDetail,
  onCloseDetail,
  onReload,
}) => {
  const [filter, setFilter] = useState<CollectFilter>('My Jobs');
  const [search, setSearch] = useState('');
  const [busyDoc, setBusyDoc] = useState<string | null>(null);
  const [confirmSlide, setConfirmSlide] = useState<{
    kind: 'take' | 'return';
    order: DriverReturnOrder;
  } | null>(null);

  // Active collection detail state
  const activeOrder = useMemo(() => {
    if (!activeDocNumber) return null;
    return (
      [...returnsData.in_progress, ...returnsData.pending, ...returnsData.complete].find(
        (r) => r.doc_number === activeDocNumber
      ) || null
    );
  }, [activeDocNumber, returnsData]);

  const [draftDoc, setDraftDoc] = useState<string | null>(null);
  const [itemsDraft, setItemsDraft] = useState<DriverReturnItem[]>([]);
  const [signedPaperImg, setSignedPaperImg] = useState<string>('');
  const [supportImgs, setSupportImgs] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Add Item modal state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [customItemName, setCustomItemName] = useState('');

  const signedInputRef = useRef<HTMLInputElement>(null);
  const supportInputRef = useRef<HTMLInputElement>(null);

  // Sync draft items when opening a different return order
  if (activeOrder && draftDoc !== activeOrder.doc_number) {
    setDraftDoc(activeOrder.doc_number);
    setItemsDraft((activeOrder.items || []).map((it) => ({ ...it })));
    setSignedPaperImg('');
    setSupportImgs([]);
  }

  const myInProgressReturns = useMemo(
    () =>
      returnsData.in_progress.filter(
        (r) => !r.last_handled_by || r.last_handled_by === actorName
      ),
    [returnsData.in_progress, actorName]
  );
  const otherDriversReturns = useMemo(
    () =>
      returnsData.in_progress.filter((r) =>
        Boolean(r.last_handled_by && r.last_handled_by !== actorName)
      ),
    [returnsData.in_progress, actorName]
  );

  const hasMyJobs = myInProgressReturns.length > 0;
  const effectiveFilter: CollectFilter =
    !hasMyJobs && filter === 'My Jobs' ? 'Pending' : filter;
  const filterOptions = useMemo(
    () =>
      (hasMyJobs ? COLLECT_FILTERS : (['Pending', 'All'] as CollectFilter[])).map((f) => ({
        value: f,
        label: f,
      })),
    [hasMyJobs]
  );

  const listOrders = useMemo(() => {
    const base =
      effectiveFilter === 'My Jobs'
        ? myInProgressReturns
        : effectiveFilter === 'Pending'
          ? [...returnsData.pending, ...otherDriversReturns]
          : [...returnsData.in_progress, ...returnsData.pending];
    const q = search.trim().toLowerCase();
    if (!q) return base;
    if (q.endsWith('.')) {
      const targetMark = q.slice(0, -1).toUpperCase();
      return base.filter((o) => o.mark.toUpperCase() === targetMark);
    }
    return base.filter(
      (o) =>
        o.rtv_number.toLowerCase().includes(q) ||
        o.mark.toLowerCase().includes(q) ||
        o.buyer_name.toLowerCase().includes(q) ||
        o.chain_name.toLowerCase().includes(q) ||
        o.location_name.toLowerCase().includes(q) ||
        o.delivery_address.toLowerCase().includes(q)
    );
  }, [effectiveFilter, returnsData, search]);

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    const list = returnsData.catalog || [];
    if (!q) return list.slice(0, 40);
    return list
      .filter(
        (p) =>
          p.sku.toLowerCase().includes(q) || p.product_name.toLowerCase().includes(q)
      )
      .slice(0, 40);
  }, [catalogSearch, returnsData.catalog]);

  const openNavigate = (order: DriverReturnOrder) => {
    const dest =
      order.lat && order.lng
        ? `${order.lat},${order.lng}`
        : encodeURIComponent(
            [order.location_name, order.delivery_address, order.postal_code]
              .filter(Boolean)
              .join(' ')
          );
    window.open(`https://www.google.com/maps/dir/?api=1&destination=${dest}`, '_blank');
  };

  const handleTakeRtv = async (order: DriverReturnOrder) => {
    setBusyDoc(order.doc_number);
    try {
      await takeDriverReturn(order.doc_number, actorName);
      notifications.show({
        color: 'green',
        title: 'RTV Taken',
        message: `${order.mark} (${order.rtv_number}) moved to My Jobs.`,
      });
      await onReload();
      setFilter('My Jobs');
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Take RTV Failed',
        message: err instanceof Error ? err.message : 'Failed to take RTV',
      });
    } finally {
      setBusyDoc(null);
    }
  };

  const handleReleaseRtv = async (order: DriverReturnOrder) => {
    setBusyDoc(order.doc_number);
    try {
      await releaseDriverReturn(order.doc_number, actorName);
      notifications.show({
        color: 'green',
        title: 'RTV Returned to Office',
        message: `${order.mark} (${order.rtv_number}) returned to Pending.`,
      });
      setConfirmSlide(null);
      await onReload();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Return RTV Failed',
        message: err instanceof Error ? err.message : 'Failed to return RTV paper',
      });
    } finally {
      setBusyDoc(null);
    }
  };

  const handleAddCatalogProduct = (p: DriverCatalogItem) => {
    setItemsDraft((prev) => {
      const existingIdx = prev.findIndex(
        (it) => it.sku.trim().toUpperCase() === p.sku.trim().toUpperCase()
      );
      if (existingIdx >= 0) {
        return prev.map((it, i) => (i === existingIdx ? { ...it, qty: it.qty + 1 } : it));
      }
      return [
        ...prev,
        {
          sku: p.sku,
          product_name: p.product_name,
          uom: p.uom || 'EA',
          qty: 1,
          unit_price: p.unit_price || 0,
          packing: 1,
          remark: '',
          image_url: p.image_url,
        },
      ];
    });
    setAddModalOpen(false);
    setCatalogSearch('');
  };

  const handleAddCustomProduct = () => {
    const name = customItemName.trim();
    if (!name) return;
    setItemsDraft((prev) => [
      ...prev,
      {
        sku: '',
        product_name: name,
        uom: 'EA',
        qty: 1,
        unit_price: 0,
        packing: 1,
        remark: '',
      },
    ]);
    setCustomItemName('');
    setAddModalOpen(false);
  };

  const handleCompleteCollection = async () => {
    if (!activeOrder) return;
    const validItems = itemsDraft.filter((it) => Number(it.qty) > 0);
    if (validItems.length === 0) {
      notifications.show({
        color: 'red',
        title: 'No Items Counted',
        message: 'Add or enter quantity for at least 1 returned item.',
      });
      return;
    }
    if (!signedPaperImg) {
      notifications.show({
        color: 'red',
        title: 'Signed RTV Paper Required',
        message: 'Take a photo of the signed RTV slip before completing.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await completeDriverReturn(activeOrder.doc_number, {
        action_by: actorName,
        signed_paper_base64: signedPaperImg,
        supporting_photos_base64: supportImgs,
        grtn_items: validItems,
      });
      notifications.show({
        color: 'green',
        title: 'Collection Completed',
        message: `GRTN ${res.grtn_number || ''} generated.`,
      });
      setDraftDoc(null);
      await onReload();
      onCloseDetail();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Submit Failed',
        message: err instanceof Error ? err.message : 'Failed to complete collection',
      });
    } finally {
      setSubmitting(false);
    }
  };

  // ── Detail / Collect Goods Screen ───────────────────────────────────────────
  if (activeDocNumber) {
    if (!activeOrder) {
      return (
        <Center flex={1} p="xl">
          <Stack align="center" gap="sm">
            <Text size="sm" c="dimmed">
              Return Order not found.
            </Text>
            <Button size="xs" variant="default" onClick={onCloseDetail}>
              Back to Collect List
            </Button>
          </Stack>
        </Center>
      );
    }

    return (
      <Box
        bg="#F8FAFC"
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 200,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <Header
          title={`Collect — ${activeOrder.rtv_number}`}
          showBack
          backLabel="Cancel"
          onBack={onCloseDetail}
          onRefresh={onReload}
        />

        <ScrollArea flex={1}>
          <Stack gap={0}>
            {/* Stop Header (Flat, edge-to-edge) */}
            <Box px="md" py="sm" bg="white" style={{ borderBottom: '1px solid #E2E8F0' }}>
              <Group justify="space-between" align="flex-start" wrap="nowrap">
                <Box style={{ minWidth: 0 }}>
                  <Group gap="xs" wrap="nowrap">
                    <Text size="sm" fw={800} ff="monospace" c="orange.8">
                      {activeOrder.mark || 'R'}
                    </Text>
                    <Text size="sm" fw={700} truncate>
                      {activeOrder.rtv_number}
                    </Text>
                  </Group>
                  <Text size="xs" fw={600} mt={2}>
                    {[activeOrder.chain_name, activeOrder.location_name]
                      .filter(Boolean)
                      .join(' - ') || activeOrder.buyer_name}
                  </Text>
                  <Text size="xs" c="dimmed" mt={2}>
                    {activeOrder.delivery_address || '-'}
                  </Text>
                </Box>
                <ActionIcon
                  variant="light"
                  color="hsgGreen"
                  size="md"
                  aria-label="Navigate"
                  onClick={() => openNavigate(activeOrder)}
                >
                  <IconNavigation size={16} />
                </ActionIcon>
              </Group>
            </Box>

            {/* Counted Items Header */}
            <Group
              px="md"
              py="xs"
              justify="space-between"
              bg="#F8FAFC"
              style={{ borderBottom: '1px solid #E2E8F0' }}
            >
              <Text size="xs" fw={700} c="dimmed" tt="uppercase">
                Returned Items (GRTN)
              </Text>
              <Button size="compact-xs" variant="filled" onClick={() => setAddModalOpen(true)}>
                + Add Item
              </Button>
            </Group>

            {/* Flat Item Rows */}
            {itemsDraft.length === 0 ? (
              <Box px="md" py="xl" bg="white" style={{ borderBottom: '1px solid #E2E8F0' }}>
                <Text size="xs" c="dimmed" ta="center">
                  No items listed on RTV. Tap &ldquo;+ Add Item&rdquo; to add returned goods.
                </Text>
              </Box>
            ) : (
              <Stack gap={0} bg="white">
                {itemsDraft.map((item, idx) => (
                  <Box
                    key={`${item.sku || 'custom'}-${idx}`}
                    px="md"
                    py="sm"
                    style={{ borderBottom: '1px solid #F1F5F9' }}
                  >
                    <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                      <Box flex={1} style={{ minWidth: 0 }}>
                        <Text size="xs" fw={700} lineClamp={2}>
                          {item.product_name || item.sku || 'Unnamed Item'}
                        </Text>
                        {item.sku && (
                          <Text fz={11} c="dimmed" ff="monospace">
                            {item.sku}
                          </Text>
                        )}
                      </Box>
                      <ActionIcon
                        size="sm"
                        variant="subtle"
                        color="red"
                        aria-label="Remove item"
                        onClick={() =>
                          setItemsDraft((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <IconX size={14} />
                      </ActionIcon>
                    </Group>

                    <Group mt="xs" justify="space-between" align="center" wrap="nowrap" gap="xs">
                      <Group gap={6} wrap="nowrap">
                        <Button
                          size="compact-xs"
                          variant="default"
                          w={30}
                          onClick={() =>
                            setItemsDraft((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, qty: Math.max(0, (Number(row.qty) || 0) - 1) } : row
                              )
                            )
                          }
                        >
                          -
                        </Button>
                        <NumberInput
                          size="xs"
                          min={0}
                          w={64}
                          hideControls
                          value={item.qty}
                          onChange={(val) =>
                            setItemsDraft((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, qty: Number(val) || 0 } : row
                              )
                            )
                          }
                          styles={{ input: { textAlign: 'center', fontWeight: 700 } }}
                        />
                        <Button
                          size="compact-xs"
                          variant="default"
                          w={30}
                          onClick={() =>
                            setItemsDraft((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, qty: (Number(row.qty) || 0) + 1 } : row
                              )
                            )
                          }
                        >
                          +
                        </Button>
                        <Button
                          size="compact-xs"
                          variant="subtle"
                          color="gray"
                          onClick={() =>
                            setItemsDraft((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, uom: row.uom === 'CTN' ? 'EA' : 'CTN' }
                                  : row
                              )
                            )
                          }
                        >
                          {item.uom || 'EA'}
                        </Button>
                      </Group>

                      <TextInput
                        size="xs"
                        placeholder="Remark..."
                        value={item.remark || ''}
                        onChange={(e) => {
                          const v = e.currentTarget.value;
                          setItemsDraft((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, remark: v } : row))
                          );
                        }}
                        w={120}
                      />
                    </Group>
                  </Box>
                ))}
              </Stack>
            )}

            {/* Photo Proof Section */}
            <Box px="md" py="sm" bg="white" mt="xs" style={{ borderTop: '1px solid #E2E8F0', borderBottom: '1px solid #E2E8F0' }}>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb="xs">
                Proof of Collection
              </Text>

              <input
                ref={signedInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (!file) return;
                  try {
                    const dataUrl = await compressImageToDataUrl(file);
                    setSignedPaperImg(dataUrl);
                  } catch {
                    notifications.show({
                      color: 'red',
                      title: 'Photo Error',
                      message: 'Failed to process photo.',
                    });
                  }
                }}
              />

              <input
                ref={supportInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const file = e.currentTarget.files?.[0];
                  e.currentTarget.value = '';
                  if (!file) return;
                  try {
                    const dataUrl = await compressImageToDataUrl(file);
                    setSupportImgs((prev) => [...prev.slice(0, 3), dataUrl]);
                  } catch {
                    notifications.show({
                      color: 'red',
                      title: 'Photo Error',
                      message: 'Failed to process photo.',
                    });
                  }
                }}
              />

              <Stack gap="xs">
                <Group justify="space-between" align="center">
                  <Text size="xs" fw={600}>
                    Signed RTV Paper *
                  </Text>
                  <Button
                    size="compact-xs"
                    variant="default"
                    leftSection={<IconCamera size={14} />}
                    onClick={() => signedInputRef.current?.click()}
                  >
                    {signedPaperImg ? 'Retake' : 'Take Photo'}
                  </Button>
                </Group>
                {signedPaperImg && (
                  <Image src={signedPaperImg} h={140} fit="contain" radius="sm" bg="#F8FAFC" />
                )}

                <Divider />

                <Group justify="space-between" align="center">
                  <Text size="xs" fw={600}>
                    Returned Goods Photos (Optional)
                  </Text>
                  <Button
                    size="compact-xs"
                    variant="default"
                    leftSection={<IconCamera size={14} />}
                    disabled={supportImgs.length >= 4}
                    onClick={() => supportInputRef.current?.click()}
                  >
                    Add Photo
                  </Button>
                </Group>
                {supportImgs.length > 0 && (
                  <Group gap="xs">
                    {supportImgs.map((src, i) => (
                      <Box key={i} pos="relative">
                        <Image src={src} w={64} h={64} fit="cover" radius="sm" />
                        <ActionIcon
                          size="xs"
                          color="red"
                          variant="filled"
                          pos="absolute"
                          top={2}
                          right={2}
                          onClick={() => setSupportImgs((prev) => prev.filter((_, idx) => idx !== i))}
                        >
                          <IconX size={10} />
                        </ActionIcon>
                      </Box>
                    ))}
                  </Group>
                )}
              </Stack>
            </Box>

            {/* Slide to Confirm + Cancel */}
            <Stack
              gap={6}
              px="md"
              py="sm"
              bg="white"
              style={{ borderTop: '1px solid #E2E8F0' }}
            >
              <SlideToConfirmButton
                label="Slide to Complete Collection"
                loading={submitting}
                disabled={submitting}
                onConfirm={() => void handleCompleteCollection()}
              />
              <Button
                fullWidth
                size="sm"
                variant="subtle"
                color="red"
                disabled={submitting}
                onClick={onCloseDetail}
              >
                Cancel Collection
              </Button>
            </Stack>
          </Stack>
        </ScrollArea>

        <Footer showWelcome={false} showLogout={false} compact />

        {/* Add Item Modal */}
        <Modal
          opened={addModalOpen}
          onClose={() => setAddModalOpen(false)}
          title="Add Returned Item"
          size="md"
          centered
        >
          <Stack gap="sm">
            <TextInput
              placeholder="Search SKU or product name..."
              leftSection={<IconSearch size={15} />}
              value={catalogSearch}
              onChange={(e) => setCatalogSearch(e.currentTarget.value)}
            />
            <ScrollArea h={240}>
              <Stack gap={0}>
                {filteredCatalog.map((p) => (
                  <UnstyledButton
                    key={p.sku}
                    py="xs"
                    px="xs"
                    style={{ borderBottom: '1px solid #F1F5F9', width: '100%' }}
                    onClick={() => handleAddCatalogProduct(p)}
                  >
                    <Text size="xs" fw={600} lineClamp={1}>
                      {p.product_name}
                    </Text>
                    <Text fz={11} c="dimmed" ff="monospace">
                      {p.sku} · {p.uom || 'EA'}
                    </Text>
                  </UnstyledButton>
                ))}
                {filteredCatalog.length === 0 && (
                  <Text size="xs" c="dimmed" ta="center" py="md">
                    No matching product in catalog.
                  </Text>
                )}
              </Stack>
            </ScrollArea>

            <Divider label="Or Add Unlisted Item" />
            <Group gap="xs" wrap="nowrap">
              <TextInput
                flex={1}
                size="xs"
                placeholder="Item description..."
                value={customItemName}
                onChange={(e) => setCustomItemName(e.currentTarget.value)}
              />
              <Button size="xs" onClick={handleAddCustomProduct} disabled={!customItemName.trim()}>
                Add
              </Button>
            </Group>
          </Stack>
        </Modal>
      </Box>
    );
  }

  // ── Collect Return List Screen (matches Delivery Order page layout) ─────────
  return (
    <>
      <Stack flex={1} gap={0} style={{ minHeight: 0, overflow: 'hidden' }}>
        {/* Subheader Filter — identical to Deliver Order */}
        <Box bg="white" px="sm" py="xs" style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
          <Group wrap="nowrap" gap="xs">
            <Select
              size="xs"
              radius="md"
              w={126}
              allowDeselect={false}
              value={effectiveFilter}
              onChange={(val) =>
                setFilter((val as CollectFilter) || (hasMyJobs ? 'My Jobs' : 'Pending'))
              }
              data={filterOptions}
              styles={{ input: { fontWeight: 600 } }}
            />
            <TextInput
              flex={1}
              miw={0}
              size="xs"
              radius="md"
              leftSection={<IconSearch size={14} />}
              rightSection={
                search ? (
                  <ActionIcon
                    size="xs"
                    variant="subtle"
                    color="gray"
                    onClick={() => setSearch('')}
                    aria-label="Clear search"
                  >
                    <IconX size={12} />
                  </ActionIcon>
                ) : null
              }
              value={search}
              onChange={(e) => setSearch(e.currentTarget.value)}
              placeholder="Search Order..."
            />
          </Group>
        </Box>
        {!loading && !hasMyJobs && (
          <Box px="sm" py={8} bg="#F8FAFC" style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
            <Text size="xs" c="dimmed" fw={500}>
              You don&apos;t have any jobs on you. Pick a job below.
            </Text>
          </Box>
        )}

        {/* Order list — identical to Deliver Order */}
        <ScrollArea flex={1}>
          {loading ? (
            <Center py="xl">
              <Loader size="sm" color="hsgGreen" />
            </Center>
          ) : listOrders.length === 0 ? (
            <Center py="xl" px="xl" mih={240}>
              <Stack align="center" gap={4} ta="center">
                <Text size="sm" fw={600} c="dark.6">
                  No Orders
                </Text>
                <Text size="xs" c="dimmed">
                  No orders match the current view.
                </Text>
              </Stack>
            </Center>
          ) : (
            <Stack gap="sm" p="sm">
              {listOrders.map((ro) => {
                const isInProgress =
                  ro.fulfillment_status === 'Paper Taken' ||
                  ro.fulfillment_status === 'Out for Collection';
                const isDispatched = ro.fulfillment_status === 'Out for Collection';
                const isMine = !ro.last_handled_by || ro.last_handled_by === actorName;
                const isBusy = busyDoc === ro.doc_number;
                return (
                  <OrderCard
                    key={ro.doc_number}
                    variant="full"
                    doNumber={ro.rtv_number}
                    poNumber={ro.doc_number}
                    chainName={ro.chain_name || ro.buyer_name}
                    locationName={ro.location_name || ro.delivery_address}
                    mark={ro.mark}
                    subMeta={`Collect ${formatDMY(ro.pickup_date)}`}
                    onClick={() => {
                      if (isDispatched && isMine) {
                        onOpenDetail(ro.doc_number);
                      }
                    }}
                    statusLines={
                      <>
                        {ro.fulfillment_type === 'Appointment' && ro.appointment_at && (
                          <Text size="11px" fw={600} c="#166534">
                            Appointment: {formatDMY(ro.appointment_at)}{' '}
                            {formatHM(ro.appointment_at)}
                          </Text>
                        )}
                        {ro.fulfillment_type === 'Urgent' && (
                          <Text size="11px" fw={600} c="red.7">
                            Urgent · Collect by Today
                          </Text>
                        )}
                        {isInProgress && (
                          <Text size="11px" fw={600} c={isMine ? '#166534' : 'orange.8'}>
                            {isMine
                              ? isDispatched
                                ? 'Out for Collection'
                                : 'Paper Taken · Ready for Collection'
                              : `Taken by ${ro.last_handled_by}`}
                          </Text>
                        )}
                      </>
                    }
                    footerActions={
                      <>
                        <Group gap="xs">
                          {isInProgress && !isDispatched && isMine && (
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              color="gray"
                              leftSection={<IconArrowBackUp size={13} />}
                              loading={isBusy}
                              onClick={() => setConfirmSlide({ kind: 'return', order: ro })}
                            >
                              Return RTV
                            </Button>
                          )}
                        </Group>
                        <Group gap="xs">
                          {isDispatched && (
                            <Button
                              size="compact-xs"
                              variant="light"
                              color="hsgGreen"
                              leftSection={<IconNavigation size={13} />}
                              onClick={() => openNavigate(ro)}
                            >
                              Navigate
                            </Button>
                          )}
                          {isDispatched ? (
                            <Button
                              size="compact-xs"
                              color="hsgGreen"
                              disabled={!isMine}
                              onClick={() => onOpenDetail(ro.doc_number)}
                            >
                              Collect Goods
                            </Button>
                          ) : !isInProgress && !jobOn ? (
                            <Button
                              size="compact-xs"
                              color="hsgGreen"
                              loading={isBusy}
                              onClick={() => setConfirmSlide({ kind: 'take', order: ro })}
                            >
                              Take RTV
                            </Button>
                          ) : null}
                        </Group>
                      </>
                    }
                  />
                );
              })}
            </Stack>
          )}
        </ScrollArea>
      </Stack>

      {/* Full-Page Take / Unpick Return Paper */}
      {confirmSlide && (
        <Box style={{ position: 'fixed', inset: 0, zIndex: 200 }}>
          <ConfirmItemsSlidePage
            headerTitle={confirmSlide.order.rtv_number}
            chainName={confirmSlide.order.chain_name || confirmSlide.order.buyer_name}
            locationName={confirmSlide.order.location_name || '-'}
            addressLine={`${confirmSlide.order.delivery_address} ${confirmSlide.order.postal_code} (${confirmSlide.order.zone})`.trim()}
            metaLine={`${confirmSlide.order.rtv_number} · Collect ${formatDMY(confirmSlide.order.pickup_date)}`}
            appointmentLine={
              confirmSlide.order.fulfillment_type === 'Appointment' &&
              confirmSlide.order.appointment_at
                ? `Appointment: ${formatDMY(confirmSlide.order.appointment_at)} ${formatHM(confirmSlide.order.appointment_at)}`
                : null
            }
            mark={confirmSlide.order.mark}
            items={confirmSlide.order.items}
            pickerImages={
              confirmSlide.kind === 'take' && confirmSlide.order.supporting_images
                ? confirmSlide.order.supporting_images
                : []
            }
            promptText={
              confirmSlide.kind === 'take'
                ? 'Please take the return paper from the office and confirm all items above before taking.'
                : 'Slide right-to-left to return the paper back to office Pending.'
            }
            slideLabel={
              confirmSlide.kind === 'take'
                ? 'Slide to Confirm Take Paper'
                : 'Slide to Unpick Paper'
            }
            direction={confirmSlide.kind === 'return' ? 'rtl' : 'ltr'}
            color={confirmSlide.kind === 'return' ? '#DC2626' : '#166534'}
            loading={busyDoc === confirmSlide.order.doc_number}
            onBack={() => setConfirmSlide(null)}
            onRefresh={() => void onReload()}
            onConfirm={async () => {
              if (confirmSlide.kind === 'take') {
                await handleTakeRtv(confirmSlide.order);
                setConfirmSlide(null);
              } else {
                await handleReleaseRtv(confirmSlide.order);
              }
            }}
          />
        </Box>
      )}
    </>
  );
};

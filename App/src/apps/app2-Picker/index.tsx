import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatDMY, formatHM } from '../../core/utils/date';
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Group,
  Loader,
  Modal,
  Paper,
  Select,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { notifications } from '@mantine/notifications';
import {
  IconArrowBackUp,
  IconBrandWhatsapp,
  IconCamera,
  IconChecklist,
  IconClock,
  IconHistory,
  IconMenu2,
  IconPhoto,
  IconSearch,
  IconTruck,
  IconX,
} from '@tabler/icons-react';
import { Header } from '../../core/ui/Header';
import { Footer } from '../../core/ui/Footer';
import { AppDrawer } from '../../core/ui/AppDrawer';
import { OrderCard } from '../../core/ui/OrderCard';
import { OrderItemCard } from '../../core/ui/OrderItemCard';
import { SlideToConfirmButton } from '../../core/ui/SlideToConfirmButton';
import { useAuth } from '../../core/context/AuthContext';
import {
  completeHandoverOrder,
  compressImageToDataUrl,
  fetchPickerOrders,
  revertPickerOrder,
  updatePickerOrderStatus,
  type PickerOrder,
  type PickerOrdersResponse,
} from './api';

type PickerRoute =
  | { view: 'pending' }
  | { view: 'goods-ready' }
  | { view: 'complete' }
  | { view: 'detail'; docNumber: string }
  | { view: 'handover'; docNumber: string };

const ZONES = ['All', 'North', 'North-East', 'East', 'West', 'Central', 'South'];
const READY_FILTERS = ['All', 'Ready to Delivery', 'Out for Delivery'];

function parsePickerPath(): PickerRoute {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path.startsWith('/picker/detail/')) {
    return { view: 'detail', docNumber: decodeURIComponent(path.replace('/picker/detail/', '')) };
  }
  if (path.startsWith('/picker/handover/')) {
    return {
      view: 'handover',
      docNumber: decodeURIComponent(path.replace('/picker/handover/', '')),
    };
  }
  if (path === '/picker/goods-ready') return { view: 'goods-ready' };
  if (path === '/picker/complete') return { view: 'complete' };
  return { view: 'pending' };
}

function getRelativeTime(ts: number | null | undefined): string {
  if (!ts) return '';
  const diffMs = Date.now() - Number(ts);
  if (Number.isNaN(diffMs) || diffMs < 0) return 'just now';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

export const App2Picker: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { currentUser } = useAuth();
  const actorName = currentUser?.name || 'Picker';

  const [route, setRoute] = useState<PickerRoute>(() => parsePickerPath());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [subTab, setSubTab] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [checkedSkus, setCheckedSkus] = useState<Record<string, boolean>>({});

  // Picking Proof Photos (Min 1, Max 4) keyed per doc_number
  const [pickProofByDoc, setPickProofByDoc] = useState<Record<string, string[]>>({});
  const [compressingCount, setCompressingCount] = useState(0);
  const [failedPhotoCount, setFailedPhotoCount] = useState(0);
  const pickFileRef = useRef<HTMLInputElement>(null);

  // Handover Full-Page State (Self Pickup / Outsource Delivery)
  const [handoverProofUrl, setHandoverProofUrl] = useState('');
  const [handoverSupportUrls, setHandoverSupportUrls] = useState<string[]>([]);
  const [handoverTicks, setHandoverTicks] = useState<Record<string, boolean>>({});
  const [handoverQtys, setHandoverQtys] = useState<Record<string, number>>({});
  const [handoverRemarks, setHandoverRemarks] = useState<Record<string, string>>({});
  const handoverFileRef = useRef<HTMLInputElement>(null);
  const handoverSupportFileRef = useRef<HTMLInputElement>(null);

  // Revert Confirmation, Cancel Picking Confirmation, Take Over Confirmation, WhatsApp Share Prep & Logs / Lightbox Modals
  const [revertOrderTarget, setRevertOrderTarget] = useState<PickerOrder | null>(null);
  const [cancelPickingTarget, setCancelPickingTarget] = useState<PickerOrder | null>(null);
  const [takeOverOrderTarget, setTakeOverOrderTarget] = useState<PickerOrder | null>(null);
  const [logsOrder, setLogsOrder] = useState<PickerOrder | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [lightboxMark, setLightboxMark] = useState<string | null>(null);
  const [waShareData, setWaShareData] = useState<{
    order: PickerOrder;
    photoUrls: string[];
    shareText: string;
    preparedFiles: File[];
    preparingFiles: boolean;
  } | null>(null);
  const [waSharing, setWaSharing] = useState(false);

  const [data, setData] = useState<PickerOrdersResponse>({
    pending: [],
    goods_ready: [],
    complete: [],
  });

  const navigate = useCallback((next: PickerRoute) => {
    const targetPath =
      next.view === 'detail'
        ? `/picker/detail/${encodeURIComponent(next.docNumber)}`
        : next.view === 'handover'
          ? `/picker/handover/${encodeURIComponent(next.docNumber)}`
          : next.view === 'goods-ready'
            ? '/picker/goods-ready'
            : next.view === 'complete'
              ? '/picker/complete'
              : '/picker/pending';
    if (window.location.pathname !== targetPath || window.location.hash) {
      window.history.pushState(null, '', targetPath);
    }
    setRoute(next);
  }, []);

  useEffect(() => {
    const onPopState = () => setRoute(parsePickerPath());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchPickerOrders();
      setData(res);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Load Failed',
        message: err instanceof Error ? err.message : 'Failed to load orders',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOrders();
    const onRefresh = () => void loadOrders();
    window.addEventListener('app-refresh', onRefresh);
    return () => window.removeEventListener('app-refresh', onRefresh);
  }, [loadOrders]);

  // If there are no pending orders after load, auto-switch from Pending to Goods Ready
  useEffect(() => {
    if (!loading && route.view === 'pending' && data.pending.length === 0) {
      setSubTab('All');
      navigate({ view: 'goods-ready' });
    }
  }, [loading, route.view, data.pending.length, navigate]);

  const allOrders = useMemo(
    () => [...data.pending, ...data.goods_ready, ...data.complete],
    [data]
  );

  const detailOrder: PickerOrder | undefined = useMemo(() => {
    if (route.view !== 'detail' && route.view !== 'handover') return undefined;
    return allOrders.find((o) => o.doc_number === route.docNumber);
  }, [route, allOrders]);

  const [doPaperPreview, setDoPaperPreview] = useState<{ url: string; title: string } | null>(null);

  const visibleList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const source =
      route.view === 'goods-ready'
        ? data.goods_ready
        : route.view === 'complete'
          ? data.complete
          : data.pending;

    return source.filter((ord) => {
      if (route.view === 'pending' && subTab !== 'All' && ord.zone !== subTab) {
        return false;
      }
      if (
        route.view === 'goods-ready' &&
        subTab !== 'All' &&
        ord.fulfillment_status !== subTab
      ) {
        return false;
      }
      if (!q) return true;
      return (
        ord.po_number.toLowerCase().includes(q) ||
        ord.do_number.toLowerCase().includes(q) ||
        ord.chain_name.toLowerCase().includes(q) ||
        ord.location_name.toLowerCase().includes(q) ||
        ord.mark.toLowerCase().includes(q)
      );
    });
  }, [route.view, data, subTab, searchQuery]);

  const completeGroups = useMemo(() => {
    if (route.view !== 'complete') return [];
    const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const groups = new Map<string, PickerOrder[]>();
    for (const o of visibleList) {
      const doneAt = Number(o.delivered_at || o.updated_at || 0);
      const createAt = Number(o.create_date || 0);
      if (createAt < cutoff && doneAt < cutoff) continue;
      const dateStr = formatDMY(doneAt || createAt);
      const list = groups.get(dateStr) || [];
      list.push(o);
      groups.set(dateStr, list);
    }
    return Array.from(groups.entries());
  }, [route.view, visibleList]);

  const openItemPreview = (url: string, mark: string) => {
    setLightboxMark(mark);
    setLightboxUrl(url);
  };

  const openProofPreview = (url: string) => {
    setLightboxMark(null);
    setLightboxUrl(url);
  };

  const handlePickPhotosSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0 || route.view !== 'detail') return;
    const targetDoc = route.docNumber;
    const currentUrls = pickProofByDoc[targetDoc] || [];
    const remaining = Math.max(0, 4 - currentUrls.length);
    if (remaining === 0) {
      notifications.show({
        color: 'orange',
        title: 'Maximum 4 Photos',
        message: 'You can upload up to 4 picking proof photos.',
      });
      return;
    }
    const batch = files.slice(0, remaining);
    setFailedPhotoCount(0);
    setCompressingCount(batch.length);
    const compressed: string[] = [];
    let failed = 0;
    for (const file of batch) {
      try {
        compressed.push(await compressImageToDataUrl(file));
      } catch {
        failed += 1;
      } finally {
        setCompressingCount((c) => Math.max(0, c - 1));
      }
    }
    if (compressed.length > 0) {
      setPickProofByDoc((prev) => ({
        ...prev,
        [targetDoc]: [...(prev[targetDoc] || []), ...compressed].slice(0, 4),
      }));
    }
    if (failed > 0) {
      setFailedPhotoCount(failed);
      notifications.show({
        color: 'red',
        title: 'Photo Error',
        message: `${failed} photo(s) failed to process.`,
      });
    }
  };

  const handleHandoverPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file);
      setHandoverProofUrl(compressed);
    } catch {
      notifications.show({
        color: 'red',
        title: 'Photo Error',
        message: 'Could not process selected photo.',
      });
    }
  };

  const handleHandoverSupportSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    const remaining = Math.max(0, 2 - handoverSupportUrls.length);
    if (remaining === 0) {
      notifications.show({
        color: 'orange',
        title: 'Maximum 2 Photos',
        message: 'You can upload up to 2 handover supporting photos.',
      });
      return;
    }
    try {
      const compressed: string[] = [];
      for (const file of files.slice(0, remaining)) {
        compressed.push(await compressImageToDataUrl(file));
      }
      setHandoverSupportUrls((prev) => [...prev, ...compressed].slice(0, 2));
    } catch {
      notifications.show({
        color: 'red',
        title: 'Photo Error',
        message: 'Could not process supporting photo(s).',
      });
    }
  };

  const handleStatusUpdate = async (
    order: PickerOrder,
    nextStatus: 'Ready to Pick' | 'Picking' | 'Ready to Delivery',
    takeOver?: boolean
  ) => {
    const currentPhotos = pickProofByDoc[order.doc_number] || [];
    setSubmitting(true);
    try {
      await updatePickerOrderStatus(
        order.doc_number,
        nextStatus,
        actorName,
        nextStatus === 'Ready to Delivery' ? currentPhotos : undefined,
        takeOver
      );
      notifications.show({
        color: nextStatus === 'Ready to Pick' ? 'gray' : 'green',
        title:
          nextStatus === 'Picking'
            ? takeOver
              ? 'Picking Taken Over'
              : 'Picking Started'
            : nextStatus === 'Ready to Pick'
              ? 'Picking Cancelled'
              : 'Goods Ready',
        message:
          nextStatus === 'Picking'
            ? takeOver
              ? `Took over picking ${order.do_number}`
              : `Started picking ${order.do_number}`
            : nextStatus === 'Ready to Pick'
              ? `Cancelled picking for ${order.do_number}`
              : `${order.do_number} marked Ready to Delivery`,
      });
      if (nextStatus === 'Ready to Pick') {
        setCheckedSkus((prev) => {
          const next: Record<string, boolean> = {};
          for (const [k, v] of Object.entries(prev)) {
            if (!k.startsWith(`${order.doc_number}:`)) next[k] = v;
          }
          return next;
        });
        setPickProofByDoc((prev) => {
          const { [order.doc_number]: _removed, ...rest } = prev;
          return rest;
        });
        setFailedPhotoCount(0);
      }
      const submittedPhotos = nextStatus === 'Ready to Delivery' ? [...currentPhotos] : [];
      await loadOrders();
      if (nextStatus === 'Ready to Delivery') {
        setPickProofByDoc((prev) => {
          const { [order.doc_number]: _removed, ...rest } = prev;
          return rest;
        });
        openWhatsAppPrep(order, submittedPhotos, 'Goods Ready');
        navigate({ view: 'pending' });
      }
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Update Failed',
        message: err instanceof Error ? err.message : 'Could not update status',
      });
      await loadOrders();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevertConfirm = async () => {
    if (!revertOrderTarget) return;
    const revertedDoc = revertOrderTarget.doc_number;
    setSubmitting(true);
    try {
      await revertPickerOrder(revertedDoc, actorName);
      setPickProofByDoc((prev) => {
        const { [revertedDoc]: _removed, ...rest } = prev;
        return rest;
      });
      setCheckedSkus((prev) => {
        const next: Record<string, boolean> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (!k.startsWith(`${revertedDoc}:`)) next[k] = v;
        }
        return next;
      });
      notifications.show({
        color: 'green',
        title: 'Order Reverted',
        message: `${revertOrderTarget.do_number} moved back to Pending.`,
      });
      setRevertOrderTarget(null);
      await loadOrders();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Revert Failed',
        message: err instanceof Error ? err.message : 'Could not revert order',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const openHandoverPage = (ord: PickerOrder) => {
    setHandoverProofUrl('');
    setHandoverSupportUrls([]);
    setHandoverTicks({});
    setHandoverRemarks({});
    const initialQtys: Record<string, number> = {};
    (ord.items || []).forEach((it, idx) => {
      initialQtys[`${ord.doc_number}:${idx}`] = Number(it.qty || 0);
    });
    setHandoverQtys(initialQtys);
    navigate({ view: 'handover', docNumber: ord.doc_number });
  };

  const handleHandoverConfirm = async (order: PickerOrder) => {
    const submittedPhoto = handoverProofUrl;
    const submittedSupport = [...handoverSupportUrls];
    const items = order.items || [];
    const itemDeliveries = items.map((it, idx) => {
      const k = `${order.doc_number}:${idx}`;
      const orderedQty = Number(it.qty || 0);
      const deliveredQty = handoverQtys[k] !== undefined ? handoverQtys[k] : orderedQty;
      return {
        sku: it.sku || 'NO SKU',
        ordered_qty: orderedQty,
        delivered_qty: deliveredQty,
        remark: deliveredQty < orderedQty ? (handoverRemarks[k] || '').trim() : '',
      };
    });

    setSubmitting(true);
    try {
      await completeHandoverOrder(
        order.doc_number,
        actorName,
        submittedPhoto,
        submittedSupport,
        itemDeliveries
      );
      notifications.show({
        color: 'green',
        title: 'Handover Completed',
        message: `${order.do_number} marked Delivered.`,
      });
      setHandoverProofUrl('');
      setHandoverSupportUrls([]);
      setHandoverTicks({});
      setHandoverQtys({});
      setHandoverRemarks({});
      await loadOrders();
      navigate({ view: 'goods-ready' });
      const sharePhotos = [submittedPhoto, ...submittedSupport].filter(Boolean);
      openWhatsAppPrep(
        {
          ...order,
          fulfillment_status: 'Delivered',
          delivered_at: Date.now(),
        },
        sharePhotos.length > 0 ? sharePhotos : undefined,
        'Handover Completed'
      );
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Handover Failed',
        message: err instanceof Error ? err.message : 'Could not complete handover',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const buildPickerShareText = (ord: PickerOrder, statusRemarkOverride?: string) => {
    const now = Date.now();
    const ts = ord.delivered_at || ord.updated_at || now;
    const formattedDT = `${formatDMY(ts)} ${formatHM(ts)}`;
    const isDelivered = ord.fulfillment_status === 'Delivered';
    const statusHeader = isDelivered ? 'Goods Delivered' : 'Goods Ready to Deliver';
    const statusRemark =
      statusRemarkOverride || (isDelivered ? 'Handover Completed' : 'Goods Ready');
    const markLabel = (ord.mark || 'A').trim();
    const deliverTo = `${ord.chain_name} - ${ord.location_name || '-'}`;
    const itemsListText =
      ord.items && ord.items.length > 0
        ? `\n\n*SKU*........*QTY*\n` +
          ord.items.map((it) => `${it.sku || 'NO SKU'}........${it.qty}`).join('\n')
        : '';
    return `\`${statusHeader}\`\n*${markLabel} - ${ord.do_number}*\n${deliverTo}\n${formattedDT}\n${statusRemark}${itemsListText}`;
  };

  const openWhatsAppPrep = (
    ord: PickerOrder,
    overridePhotos?: string[],
    statusRemarkOverride?: string
  ) => {
    const logPhotos = (ord.logs || []).map((l) => l.photoUrl).filter((u): u is string => Boolean(u));
    const photos =
      overridePhotos && overridePhotos.length > 0
        ? overridePhotos
        : ord.supporting_images && ord.supporting_images.length > 0
          ? ord.supporting_images
          : logPhotos;
    const uniquePhotos = Array.from(new Set(photos)).slice(0, 4);
    const shareText = buildPickerShareText(ord, statusRemarkOverride);
    const targetDoc = ord.do_number;

    setWaShareData({
      order: ord,
      photoUrls: uniquePhotos,
      shareText,
      preparedFiles: [],
      preparingFiles: uniquePhotos.length > 0,
    });

    if (uniquePhotos.length > 0) {
      void (async () => {
        const files: File[] = [];
        for (let i = 0; i < uniquePhotos.length; i++) {
          try {
            const res = await fetch(uniquePhotos[i]);
            if (res.ok) {
              const rawBlob = await res.blob();
              const mimeType =
                rawBlob.type && rawBlob.type.startsWith('image/') ? rawBlob.type : 'image/jpeg';
              const typedBlob =
                rawBlob.type === mimeType ? rawBlob : new Blob([rawBlob], { type: mimeType });
              files.push(
                new File([typedBlob], `${ord.do_number}_proof_${i + 1}.jpg`, {
                  type: mimeType,
                })
              );
            }
          } catch {
            // Skip photo if fetch fails
          }
        }
        setWaShareData((prev) =>
          prev && prev.order.do_number === targetDoc
            ? { ...prev, preparedFiles: files, preparingFiles: false }
            : prev
        );
      })();
    }
  };

  const executeWhatsAppShare = async () => {
    if (!waShareData || waShareData.preparingFiles) return;
    setWaSharing(true);
    try {
      const files = waShareData.preparedFiles;
      const title = `Goods Ready - ${waShareData.order.do_number}`;
      const text = waShareData.shareText;

      if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
        notifications.show({
          color: 'red',
          title: 'Share Failed',
          message: 'Phone native share is unavailable on this browser or connection (requires HTTPS).',
        });
        return;
      }

      if (waShareData.photoUrls.length > 0 && files.length === 0) {
        notifications.show({
          color: 'red',
          title: 'Share Failed',
          message: 'Failed to prepare proof photos for sharing.',
        });
        return;
      }

      try {
        if (files.length > 0) {
          if (navigator.canShare && !navigator.canShare({ files })) {
            notifications.show({
              color: 'red',
              title: 'Share Failed',
              message: 'This browser does not support sharing multiple image files.',
            });
            return;
          }
          await navigator.share({
            files,
            text,
            title,
          });
        } else {
          await navigator.share({ text, title });
        }
        setWaShareData(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        notifications.show({
          color: 'red',
          title: 'Share Failed',
          message: err instanceof Error ? err.message : 'Unable to share via phone share sheet.',
        });
      }
    } finally {
      setWaSharing(false);
    }
  };

  const lightboxModal = (
    <Modal
      opened={Boolean(lightboxUrl)}
      onClose={() => {
        setLightboxUrl(null);
        setLightboxMark(null);
      }}
      size="lg"
      centered
      padding="xs"
      zIndex={11000}
    >
      {lightboxUrl && (
        <Box style={{ position: 'relative', display: 'inline-block', width: '100%' }}>
          <img
            src={lightboxUrl}
            alt={lightboxMark ? `Item ${lightboxMark}` : 'Proof'}
            style={{
              width: '100%',
              maxHeight: '75vh',
              objectFit: 'contain',
              display: 'block',
              borderRadius: 8,
            }}
          />
          {lightboxMark && (
            <Box
              px={16}
              py={8}
              style={{
                position: 'absolute',
                right: 12,
                bottom: 12,
                backgroundColor: 'rgba(28, 40, 24, 0.9)',
                borderRadius: 8,
              }}
            >
              <Text fz={26} fw={900} c="white" lh={1}>
                {lightboxMark}
              </Text>
            </Box>
          )}
        </Box>
      )}
    </Modal>
  );

  // Detail Picking Route
  if (route.view === 'detail') {
    const items = detailOrder?.items || [];
    const currentPickProofUrls = detailOrder ? pickProofByDoc[detailOrder.doc_number] || [] : [];
    const checkedCount = detailOrder
      ? items.filter((_, idx) => Boolean(checkedSkus[`${detailOrder.doc_number}:${idx}`])).length
      : 0;
    const allChecked = items.length > 0 && checkedCount === items.length;
    const hasSignificantProgress =
      (items.length > 0 && checkedCount / items.length >= 0.2) || currentPickProofUrls.length > 0;
    const hasProofPhoto = currentPickProofUrls.length >= 1;
    const canSlideConfirm = allChecked && hasProofPhoto;
    const isPendingStage =
      detailOrder?.fulfillment_status === 'Ready to Pick' ||
      detailOrder?.fulfillment_status === 'Picking';
    const isBeingPicked = detailOrder?.fulfillment_status === 'Picking';
    const activePickerName = (detailOrder?.last_handled_by || '').trim();
    const isLockedByOther = Boolean(
      isBeingPicked && activePickerName && activePickerName !== actorName
    );
    const isPicking = Boolean(isBeingPicked && !isLockedByOther);

    const requestCancelPicking = (order: PickerOrder, navigateAfter?: boolean) => {
      if (hasSignificantProgress) {
        setCancelPickingTarget(order);
        return;
      }
      void handleStatusUpdate(order, 'Ready to Pick').then(() => {
        if (navigateAfter) navigate({ view: 'pending' });
      });
    };

    return (
      <Box h="100%" w="100%" bg="#F8FAFC" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <Header
          title={detailOrder ? detailOrder.do_number : 'Order Detail'}
          showBack
          backLabel={isPicking ? 'Cancel' : 'Back'}
          onBack={() => {
            if (isPicking && detailOrder && !submitting) {
              requestCancelPicking(detailOrder, true);
            } else {
              navigate({ view: 'pending' });
            }
          }}
          onRefresh={loadOrders}
        />

        {!detailOrder ? (
          <Center flex={1} p="xl">
            <Text size="xs" c="dimmed">
              Order not found. Tap refresh.
            </Text>
          </Center>
        ) : (
          <>
          <Box
            flex={1}
            mih={0}
            style={{
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {/* Order Summary Header */}
            <Box bg="white" px="md" py="sm" style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
              <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                <Stack gap={3} flex={1} miw={0} style={{ overflowWrap: 'anywhere' }}>
                  <Text size="sm" fw={700} c="dark">
                    {detailOrder.chain_name}
                  </Text>
                  <Text size="xs" fw={600} c="dark.6">
                    {detailOrder.location_name || '-'}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {detailOrder.delivery_address} {detailOrder.postal_code} ({detailOrder.zone})
                  </Text>
                  <Text size="xs" c="dark.5" mt={4}>
                    {detailOrder.po_number} · Delivery {formatDMY(detailOrder.delivery_date)} ·{' '}
                    {detailOrder.deliver_method}
                  </Text>
                  {detailOrder.fulfillment_type === 'Appointment' && detailOrder.appointment_at && (
                    <Text size="xs" fw={600} c="#166534">
                      Appointment: {formatDMY(detailOrder.appointment_at)}{' '}
                      {formatHM(detailOrder.appointment_at)}
                    </Text>
                  )}
                  {detailOrder.do_img_url && (
                    <Box mt={6}>
                      <Button
                        size="compact-xs"
                        variant="light"
                        color="hsgGreen"
                        onClick={() =>
                          setDoPaperPreview({
                            url: detailOrder.do_img_url!,
                            title: `DO Paper — ${detailOrder.do_number}`,
                          })
                        }
                      >
                        View DO Paper
                      </Button>
                    </Box>
                  )}
                </Stack>
                {detailOrder.mark && (
                  <Center
                    w={44}
                    h={44}
                    bg="#F0FDF4"
                    style={{
                      borderRadius: 10,
                      border: '1px solid #BBF7D0',
                      flexShrink: 0,
                    }}
                  >
                    <Text size="xl" fw={900} c="#1C2818" lh={1}>
                      {detailOrder.mark}
                    </Text>
                  </Center>
                )}
              </Group>
            </Box>

            {/* Checklist Items */}
            <Stack gap="xs" p="sm" flex={1}>
              {items.map((it, idx) => {
                const key = `${detailOrder.doc_number}:${idx}`;
                const checked = Boolean(checkedSkus[key]);
                const hasSku = Boolean(it.sku.trim());
                const pack = Number(it.packing || 0);
                const ctnText =
                  !hasSku && pack <= 0
                    ? ''
                    : `${
                        Number.isInteger(it.qty / (pack || 1))
                          ? it.qty / (pack || 1)
                          : (it.qty / (pack || 1)).toFixed(2)
                      } CTN`;

                const itemMark = `${detailOrder.mark || 'X'}${idx + 1}`;

                return (
                  <OrderItemCard
                    key={key}
                    mode="picking"
                    sku={it.sku}
                    productName={it.product_name}
                    imageUrl={it.image_url}
                    itemMark={itemMark}
                    remark={it.remark}
                    orderedQty={it.qty}
                    ctnText={ctnText}
                    checked={checked}
                    showCheckbox={isPicking}
                    onToggleCheck={() => setCheckedSkus((p) => ({ ...p, [key]: !p[key] }))}
                    onImageClick={openItemPreview}
                  />
                );
              })}

              {/* Picking Proof Photos Section (Min 1, Max 4) — visible only after Start Picking */}
              {isPicking && (
                <Paper withBorder radius="md" p="sm" bg="white">
                  <Group justify="space-between" align="center">
                    <Stack gap={2}>
                      <Text size="xs" fw={700} c="dark">
                        Picking Proof Photos ({currentPickProofUrls.length}/4)
                      </Text>
                      <Text size="11px" c="dimmed">
                        Minimum 1 photo, maximum 4 photos before confirming Goods Ready.
                      </Text>
                    </Stack>
                    {currentPickProofUrls.length < 4 && (
                      <Button
                        size="xs"
                        variant="light"
                        color="hsgGreen"
                        loading={compressingCount > 0}
                        leftSection={<IconCamera size={14} />}
                        onClick={() => pickFileRef.current?.click()}
                      >
                        Add Photo
                      </Button>
                    )}
                    <input
                      ref={pickFileRef}
                      type="file"
                      accept="image/*"
                      multiple
                      capture="environment"
                      style={{ display: 'none' }}
                      onChange={(e) => void handlePickPhotosSelect(e)}
                    />
                  </Group>
                  {(currentPickProofUrls.length > 0 || compressingCount > 0 || failedPhotoCount > 0) && (
                    <Group gap="xs" mt="xs" wrap="wrap">
                      {currentPickProofUrls.map((url, pIdx) => (
                        <Box key={pIdx} style={{ position: 'relative', display: 'inline-block' }}>
                          <img
                            src={url}
                            alt={`Picking proof ${pIdx + 1}`}
                            onClick={() => openProofPreview(url)}
                            style={{
                              width: 78,
                              height: 78,
                              objectFit: 'cover',
                              borderRadius: 8,
                              border: '1px solid #E2E8F0',
                              cursor: 'pointer',
                              display: 'block',
                            }}
                          />
                          <ActionIcon
                            size="xs"
                            radius="xl"
                            color="red"
                            variant="filled"
                            onClick={() =>
                              setPickProofByDoc((prev) => ({
                                ...prev,
                                [detailOrder.doc_number]: (prev[detailOrder.doc_number] || []).filter(
                                  (_, i) => i !== pIdx
                                ),
                              }))
                            }
                            aria-label="Remove photo"
                            style={{ position: 'absolute', top: -6, right: -6 }}
                          >
                            <IconX size={10} />
                          </ActionIcon>
                        </Box>
                      ))}
                      {Array.from({ length: compressingCount }).map((_, idx) => (
                        <Center
                          key={`loading-${idx}`}
                          w={78}
                          h={78}
                          bg="#F8FAFC"
                          style={{
                            borderRadius: 8,
                            border: '1px dashed #CBD5E1',
                          }}
                        >
                          <Loader size="xs" color="hsgGreen" />
                        </Center>
                      ))}
                      {failedPhotoCount > 0 && (
                        <Center
                          w={78}
                          h={78}
                          bg="#FEF2F2"
                          style={{
                            borderRadius: 8,
                            border: '1px solid #FCA5A5',
                          }}
                        >
                          <Text size="10px" fw={700} c="red" ta="center" px={4}>
                            Failed
                          </Text>
                        </Center>
                      )}
                    </Group>
                  )}
                </Paper>
              )}

              {/* Read-only Full-Width Picking Proof Photos on already-picked orders */}
              {(detailOrder.supporting_images || []).length > 0 && (
                <Stack gap="xs" mt={4}>
                  <Text size="xs" fw={700} c="dark.6">
                    Picking Proof Photos
                  </Text>
                  {(detailOrder.supporting_images || []).map((imgUrl, pIdx) => (
                    <img
                      key={`${imgUrl}-${pIdx}`}
                      src={imgUrl}
                      alt={`Picking proof ${pIdx + 1}`}
                      loading="lazy"
                      onClick={() => openProofPreview(imgUrl)}
                      style={{
                        width: '100%',
                        height: 'auto',
                        display: 'block',
                        borderRadius: 10,
                        border: '1px solid #E2E8F0',
                        backgroundColor: '#FFFFFF',
                        cursor: 'zoom-in',
                      }}
                    />
                  ))}
                </Stack>
              )}
            </Stack>
          </Box>

          {/* Pinned Bottom Action Bar (Upper Footer above universal footer) */}
          {isPendingStage && (
            <Stack
              gap="xs"
              px="md"
              py="sm"
              bg="white"
              style={{
                borderTop: '1px solid #E2E8F0',
                flexShrink: 0,
              }}
            >
              {isLockedByOther ? (
                <>
                  <Text size="xs" fw={600} c="orange.8" ta="center">
                    Locked · Picking by {activePickerName}
                  </Text>
                  <SlideToConfirmButton
                    disabled={submitting}
                    loading={submitting}
                    label="Slide to Take Over Picking"
                    onConfirm={() => setTakeOverOrderTarget(detailOrder)}
                  />
                </>
              ) : !isPicking ? (
                <Button
                  fullWidth
                  size="md"
                  color="hsgGreen"
                  loading={submitting}
                  onClick={() => void handleStatusUpdate(detailOrder, 'Picking')}
                >
                  Start Picking
                </Button>
              ) : (
                <>
                  {canSlideConfirm ? (
                    <SlideToConfirmButton
                      disabled={submitting}
                      loading={submitting}
                      label="Slide to Confirm Goods Ready"
                      onConfirm={() => void handleStatusUpdate(detailOrder, 'Ready to Delivery')}
                    />
                  ) : (
                    <Text size="xs" c="dimmed" ta="center" py={4}>
                      Tick all items &amp; add at least 1 picking proof photo to unlock Confirm Goods Ready
                    </Text>
                  )}
                  <Button
                    fullWidth
                    size="sm"
                    variant="subtle"
                    color="red"
                    loading={submitting}
                    onClick={() => requestCancelPicking(detailOrder)}
                  >
                    Cancel Picking
                  </Button>
                </>
              )}
            </Stack>
          )}
          </>
        )}
        <Footer showWelcome={false} showLogout={false} compact />
        <Modal
          opened={Boolean(cancelPickingTarget)}
          onClose={() => setCancelPickingTarget(null)}
          title={`Cancel Picking ${cancelPickingTarget?.do_number || ''}?`}
          size="sm"
          centered
        >
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              You have already ticked items or uploaded proof photos. Cancelling will discard your
              progress and reopen this order for other pickers.
            </Text>
            <Group justify="flex-end">
              <Button variant="default" size="xs" onClick={() => setCancelPickingTarget(null)}>
                Keep Picking
              </Button>
              <Button
                color="red"
                size="xs"
                loading={submitting}
                onClick={() => {
                  const target = cancelPickingTarget;
                  setCancelPickingTarget(null);
                  if (target) {
                    void handleStatusUpdate(target, 'Ready to Pick').then(() =>
                      navigate({ view: 'pending' })
                    );
                  }
                }}
              >
                Confirm Cancel
              </Button>
            </Group>
          </Stack>
        </Modal>
        <Modal
          opened={Boolean(takeOverOrderTarget)}
          onClose={() => setTakeOverOrderTarget(null)}
          title={`Take Over ${takeOverOrderTarget?.do_number || ''}?`}
          size="sm"
          centered
        >
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              This order is currently being picked by{' '}
              <Text span fw={700} c="dark">
                {takeOverOrderTarget?.last_handled_by || 'another picker'}
              </Text>
              . Confirm you have checked with them before taking over so items are not picked
              twice.
            </Text>
            <Group justify="flex-end">
              <Button variant="default" size="xs" onClick={() => setTakeOverOrderTarget(null)}>
                Cancel
              </Button>
              <Button
                color="hsgGreen"
                size="xs"
                loading={submitting}
                onClick={() => {
                  const target = takeOverOrderTarget;
                  setTakeOverOrderTarget(null);
                  if (target) {
                    void handleStatusUpdate(target, 'Picking', true);
                  }
                }}
              >
                Take Over Picking
              </Button>
            </Group>
          </Stack>
        </Modal>
        <Modal
          opened={Boolean(doPaperPreview)}
          onClose={() => setDoPaperPreview(null)}
          title={doPaperPreview?.title || 'DO Paper'}
          size="lg"
          centered
        >
          {doPaperPreview && (
            <Box style={{ maxHeight: '75vh', overflow: 'auto' }}>
              <img
                src={doPaperPreview.url}
                alt={doPaperPreview.title}
                style={{ width: '100%', height: 'auto', display: 'block' }}
              />
            </Box>
          )}
        </Modal>
        {lightboxModal}
      </Box>
    );
  }

  // Full-Page Handover Route (100% Parity with Driver App Deliver Goods)
  if (route.view === 'handover') {
    const items = detailOrder?.items || [];
    const allHandoverTicked =
      items.length > 0 &&
      items.every((_, idx) => Boolean(handoverTicks[`${route.docNumber}:${idx}`]));
    const hasMissingRemark =
      detailOrder !== undefined &&
      items.some((it, idx) => {
        const k = `${detailOrder.doc_number}:${idx}`;
        const orderedQty = Number(it.qty || 0);
        const currentQty = handoverQtys[k] !== undefined ? handoverQtys[k] : orderedQty;
        return currentQty < orderedQty && !(handoverRemarks[k] || '').trim();
      });
    const hasSignDo = Boolean(handoverProofUrl);
    const hasSupportPhoto = handoverSupportUrls.length >= 1;
    const canSlideHandover =
      allHandoverTicked && !hasMissingRemark && hasSignDo && hasSupportPhoto;

    return (
      <Box
        h="100%"
        w="100%"
        bg="#F8FAFC"
        style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        <Header
          title={detailOrder ? `Handover — ${detailOrder.do_number}` : 'Handover'}
          showBack
          backLabel="Back"
          onBack={() => navigate({ view: 'goods-ready' })}
          onRefresh={loadOrders}
        />

        {!detailOrder ? (
          <Center flex={1} p="xl">
            <Text size="xs" c="dimmed">
              Order not found. Tap refresh.
            </Text>
          </Center>
        ) : (
          <>
            <Box
              flex={1}
              mih={0}
              style={{
                overflowY: 'auto',
                WebkitOverflowScrolling: 'touch',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              {/* Order Summary Header */}
              <Box
                bg="white"
                px="md"
                py="sm"
                style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}
              >
                <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
                  <Stack gap={3} flex={1} miw={0} style={{ overflowWrap: 'anywhere' }}>
                    <Text size="sm" fw={700} c="dark">
                      {detailOrder.chain_name}
                    </Text>
                    <Text size="xs" fw={600} c="dark.6">
                      {detailOrder.location_name || '-'}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {detailOrder.delivery_address} {detailOrder.postal_code} ({detailOrder.zone})
                    </Text>
                    <Text size="xs" c="dark.5" mt={4}>
                      {detailOrder.po_number} · Delivery {formatDMY(detailOrder.delivery_date)} ·{' '}
                      {detailOrder.deliver_method}
                    </Text>
                  </Stack>
                  {detailOrder.mark && (
                    <Center
                      w={44}
                      h={44}
                      bg="#F0FDF4"
                      style={{
                        borderRadius: 10,
                        border: '1px solid #BBF7D0',
                        flexShrink: 0,
                      }}
                    >
                      <Text size="xl" fw={900} c="#1C2818" lh={1}>
                        {detailOrder.mark}
                      </Text>
                    </Center>
                  )}
                </Group>
              </Box>

              {/* Handover Checklist Items (- / Qty / + adjuster + Tick + Discrepancy Remark) */}
              <Stack gap="xs" p="sm" flex={1}>
                {items.map((it, idx) => {
                  const key = `${detailOrder.doc_number}:${idx}`;
                  const orderedQty = Number(it.qty || 0);
                  const currentQty =
                    handoverQtys[key] !== undefined ? handoverQtys[key] : orderedQty;
                  const isTicked = Boolean(handoverTicks[key]);
                  const remarkVal = handoverRemarks[key] || '';
                  const itemMark = `${detailOrder.mark || 'X'}${idx + 1}`;

                  return (
                    <OrderItemCard
                      key={key}
                      mode="deliver"
                      sku={it.sku}
                      productName={it.product_name}
                      imageUrl={it.image_url}
                      itemMark={itemMark}
                      orderedQty={orderedQty}
                      currentQty={currentQty}
                      checked={isTicked}
                      onImageClick={openItemPreview}
                      onToggleCheck={() =>
                        setHandoverTicks((p) => ({ ...p, [key]: !p[key] }))
                      }
                      onAdjustQty={(delta) => {
                        const nextVal = Math.max(0, Math.min(orderedQty, currentQty + delta));
                        setHandoverQtys((p) => ({ ...p, [key]: nextVal }));
                        if (nextVal >= orderedQty) {
                          setHandoverRemarks((r) => ({ ...r, [key]: '' }));
                        }
                      }}
                      discrepancyRemark={remarkVal}
                      onDiscrepancyRemarkChange={(val) =>
                        setHandoverRemarks((p) => ({ ...p, [key]: val }))
                      }
                    />
                  );
                })}

                {/* 1. Sign DO Paper Image (1 Photo) */}
                <Paper withBorder radius="md" p="sm" bg="white">
                  <Group justify="space-between" align="center">
                    <Stack gap={2}>
                      <Text size="xs" fw={700} c="dark">
                        Sign DO Paper Image ({handoverProofUrl ? 1 : 0}/1)
                      </Text>
                      <Text size="11px" c="dimmed">
                        Mandatory 1 signed DO paper photo.
                      </Text>
                    </Stack>
                    <Button
                      size="xs"
                      variant="light"
                      color="hsgGreen"
                      leftSection={<IconCamera size={14} />}
                      onClick={() => handoverFileRef.current?.click()}
                    >
                      {handoverProofUrl ? 'Retake' : 'Add Photo'}
                    </Button>
                    <input
                      ref={handoverFileRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      style={{ display: 'none' }}
                      onChange={(e) => void handleHandoverPhotoSelect(e)}
                    />
                  </Group>
                  {handoverProofUrl && (
                    <Box mt="xs" style={{ position: 'relative', display: 'inline-block', width: 78 }}>
                      <img
                        src={handoverProofUrl}
                        alt="Sign DO Paper"
                        onClick={() => openProofPreview(handoverProofUrl)}
                        style={{
                          width: 78,
                          height: 78,
                          objectFit: 'cover',
                          borderRadius: 8,
                          border: '1px solid #E2E8F0',
                          cursor: 'pointer',
                          display: 'block',
                        }}
                      />
                      <ActionIcon
                        size="xs"
                        radius="xl"
                        color="red"
                        variant="filled"
                        onClick={() => setHandoverProofUrl('')}
                        aria-label="Remove Sign DO Paper"
                        style={{ position: 'absolute', top: -6, right: -6 }}
                      >
                        <IconX size={10} />
                      </ActionIcon>
                    </Box>
                  )}
                </Paper>

                {/* 2. Handover Supporting Photos (Max 2 Photos) */}
                <Paper withBorder radius="md" p="sm" bg="white">
                  <Group justify="space-between" align="center">
                    <Stack gap={2}>
                      <Text size="xs" fw={700} c="dark">
                        Handover Supporting Photos ({handoverSupportUrls.length}/2)
                      </Text>
                      <Text size="11px" c="dimmed">
                        Minimum 1 photo, maximum 2 supporting photos.
                      </Text>
                    </Stack>
                    {handoverSupportUrls.length < 2 && (
                      <Button
                        size="xs"
                        variant="light"
                        color="hsgGreen"
                        leftSection={<IconCamera size={14} />}
                        onClick={() => handoverSupportFileRef.current?.click()}
                      >
                        Add Photo
                      </Button>
                    )}
                    <input
                      ref={handoverSupportFileRef}
                      type="file"
                      accept="image/*"
                      multiple
                      capture="environment"
                      style={{ display: 'none' }}
                      onChange={(e) => void handleHandoverSupportSelect(e)}
                    />
                  </Group>
                  {handoverSupportUrls.length > 0 && (
                    <Group gap="xs" mt="xs" wrap="wrap">
                      {handoverSupportUrls.map((url, idx) => (
                        <Box key={idx} style={{ position: 'relative', display: 'inline-block' }}>
                          <img
                            src={url}
                            alt={`Handover supporting ${idx + 1}`}
                            onClick={() => openProofPreview(url)}
                            style={{
                              width: 78,
                              height: 78,
                              objectFit: 'cover',
                              borderRadius: 8,
                              border: '1px solid #E2E8F0',
                              cursor: 'pointer',
                              display: 'block',
                            }}
                          />
                          <ActionIcon
                            size="xs"
                            radius="xl"
                            color="red"
                            variant="filled"
                            onClick={() =>
                              setHandoverSupportUrls((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label="Remove supporting photo"
                            style={{ position: 'absolute', top: -6, right: -6 }}
                          >
                            <IconX size={10} />
                          </ActionIcon>
                        </Box>
                      ))}
                    </Group>
                  )}
                </Paper>
              </Stack>
            </Box>

            {/* Pinned Upper-Footer Handover Action Bar */}
            <Stack
              gap="xs"
              px="md"
              py="sm"
              bg="white"
              style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}
            >
              {canSlideHandover ? (
                <SlideToConfirmButton
                  disabled={submitting}
                  loading={submitting}
                  label="Slide to Confirm Handover"
                  onConfirm={() => void handleHandoverConfirm(detailOrder)}
                />
              ) : (
                <Text size="xs" c="dimmed" ta="center" py={4}>
                  {!allHandoverTicked
                    ? 'Tick all items to continue'
                    : hasMissingRemark
                      ? 'Write discrepancy remark for shorted items'
                      : !hasSignDo
                        ? 'Add Sign DO Paper Image (1/1)'
                        : 'Add at least 1 Handover Supporting Photo'}
                </Text>
              )}
            </Stack>
          </>
        )}

        <Footer showWelcome={false} showLogout={false} compact />
        <Modal
          opened={Boolean(doPaperPreview)}
          onClose={() => setDoPaperPreview(null)}
          title={doPaperPreview?.title || 'DO Paper'}
          size="lg"
          centered
        >
          {doPaperPreview && (
            <Box style={{ maxHeight: '75vh', overflow: 'auto' }}>
              <img
                src={doPaperPreview.url}
                alt={doPaperPreview.title}
                style={{ width: '100%', height: 'auto', display: 'block' }}
              />
            </Box>
          )}
        </Modal>
        {lightboxModal}
      </Box>
    );
  }

  const subTabs =
    route.view === 'pending'
      ? ZONES
      : route.view === 'goods-ready'
        ? READY_FILTERS
        : [];

  return (
    <Box h="100%" w="100%" bg="#F8FAFC" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <Header
        title={
          <button
            type="button"
            onClick={() => {
              if (data.pending.length > 0) {
                setSubTab('All');
                navigate({ view: 'pending' });
              }
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              cursor: data.pending.length > 0 ? 'pointer' : 'default',
            }}
          >
            <span>Orbit Picker App</span>
            {data.pending.length > 0 && (
              <span
                style={{
                  marginLeft: 6,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 16,
                  height: 16,
                  borderRadius: '50%',
                  backgroundColor: '#DC2626',
                  color: '#FFFFFF',
                  fontSize: 10,
                  fontWeight: 700,
                  lineHeight: 1,
                }}
              >
                {data.pending.length}
              </span>
            )}
          </button>
        }
        showRefresh
        onRefresh={loadOrders}
        leftAction={
          <ActionIcon
            variant="transparent"
            color="white"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open Menu"
          >
            <IconMenu2 size={20} stroke={2} />
          </ActionIcon>
        }
      />

      {/* Subheader: Compact Filter Dropdown + Search Bar on one row */}
      {route.view !== 'complete' && (
        <Box bg="white" px="sm" py="xs" style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
          <Group wrap="nowrap" gap="xs">
            <Select
              size="xs"
              radius="md"
              w={126}
              allowDeselect={false}
              value={subTab}
              onChange={(val) => setSubTab(val || 'All')}
              data={subTabs.map((t) => ({
                value: t,
                label:
                  t === 'All'
                    ? route.view === 'pending'
                      ? 'Zone: All'
                      : 'Status: All'
                    : t,
              }))}
              styles={{
                input: { fontWeight: 600 },
              }}
            />
            <TextInput
              flex={1}
              miw={0}
              size="xs"
              radius="md"
              leftSection={<IconSearch size={14} />}
              rightSection={
                searchQuery ? (
                  <ActionIcon
                    size="xs"
                    variant="subtle"
                    color="gray"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                  >
                    <IconX size={12} />
                  </ActionIcon>
                ) : null
              }
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.currentTarget.value)}
              placeholder="Search Order..."
            />
          </Group>
        </Box>
      )}

      {/* Main Orders Area */}
      <Box flex={1} mih={0} style={{ overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}>
        {loading ? (
          <Center h="100%">
            <Loader size="sm" color="hsgGreen" />
          </Center>
        ) : visibleList.length === 0 ? (
          <Center h="100%" p="xl">
            <Stack align="center" gap={4} ta="center">
              <Text size="sm" fw={600} c="dark.6">
                No Orders
              </Text>
              <Text size="xs" c="dimmed">
                No orders match the current view.
              </Text>
            </Stack>
          </Center>
        ) : route.view === 'complete' ? (
          <Stack gap="sm" p="sm">
            {completeGroups.map(([dateStr, items]) => (
              <Stack key={dateStr} gap="xs">
                <Text size="11px" fw={700} c="dimmed" px={2}>
                  {dateStr}
                </Text>
                {items.map((ord) => (
                  <OrderCard
                    key={ord.doc_number}
                    variant="compact"
                    doNumber={ord.do_number}
                    poNumber={ord.po_number}
                    chainName={ord.chain_name}
                    locationName={ord.location_name}
                    onClick={() => navigate({ view: 'detail', docNumber: ord.doc_number })}
                    compactActions={
                      <>
                        {ord.deliver_method !== 'Company Delivery' && (
                          <ActionIcon
                            variant="subtle"
                            color="green"
                            onClick={(e) => {
                              e.stopPropagation();
                              openWhatsAppPrep(ord);
                            }}
                            aria-label="Share WhatsApp"
                          >
                            <IconBrandWhatsapp size={16} />
                          </ActionIcon>
                        )}
                        <ActionIcon
                          variant="subtle"
                          color="gray"
                          onClick={(e) => {
                            e.stopPropagation();
                            setLogsOrder(ord);
                          }}
                          aria-label="View Logs"
                        >
                          <IconHistory size={16} />
                        </ActionIcon>
                      </>
                    }
                  />
                ))}
              </Stack>
            ))}
          </Stack>
        ) : (
          <Stack gap="sm" p="sm">
            {visibleList.map((ord) => {
              const relTime = getRelativeTime(ord.create_date || ord.updated_at);
              const isHandoverMethod =
                ord.deliver_method === 'Self Pickup' ||
                ord.deliver_method === 'Outsource Delivery';
              const isDriverOut =
                ord.fulfillment_status === 'Loaded' ||
                ord.fulfillment_status === 'Out for Delivery';

              return (
                <OrderCard
                  key={ord.doc_number}
                  variant="full"
                  doNumber={ord.do_number}
                  poNumber={ord.po_number}
                  chainName={ord.chain_name}
                  locationName={ord.location_name}
                  mark={ord.mark}
                  rightMeta={relTime}
                  subMeta={`${ord.zone} · Delivery ${formatDMY(ord.delivery_date)}${
                    ord.deliver_method !== 'Company Delivery' ? ` · ${ord.deliver_method}` : ''
                  }`}
                  onClick={() => navigate({ view: 'detail', docNumber: ord.doc_number })}
                  statusLines={
                    <>
                      {ord.fulfillment_type === 'Appointment' && ord.appointment_at && (
                        <Text size="11px" fw={600} c="#166534">
                          Appointment: {formatDMY(ord.appointment_at)}{' '}
                          {formatHM(ord.appointment_at)}
                        </Text>
                      )}
                      {ord.fulfillment_type === 'Urgent' && (
                        <Text size="11px" fw={600} c="red.7">
                          Urgent · Delivery by Today
                        </Text>
                      )}
                      {route.view === 'pending' &&
                        ord.fulfillment_status === 'Picking' &&
                        ord.last_handled_by && (
                          <Text
                            size="11px"
                            fw={600}
                            c={ord.last_handled_by === actorName ? '#166534' : 'orange.8'}
                          >
                            {ord.last_handled_by === actorName
                              ? 'Picking by You'
                              : `Locked · Picking by ${ord.last_handled_by}`}
                          </Text>
                        )}
                      {route.view === 'goods-ready' && isDriverOut && (
                        <Text size="11px" fw={600} c="#166534">
                          Goods with {ord.last_handled_by || 'Driver'}
                        </Text>
                      )}
                    </>
                  }
                  footerActions={
                    route.view === 'goods-ready' ? (
                      <>
                        <Group gap="xs">
                          {!isDriverOut && (
                            <Button
                              size="compact-xs"
                              variant="subtle"
                              color="gray"
                              leftSection={<IconArrowBackUp size={13} />}
                              onClick={() => setRevertOrderTarget(ord)}
                            >
                              Revert
                            </Button>
                          )}
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            color="dark"
                            leftSection={<IconHistory size={13} />}
                            onClick={() => setLogsOrder(ord)}
                          >
                            Logs
                          </Button>
                        </Group>
                        <Group gap="xs">
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            color="green"
                            leftSection={<IconBrandWhatsapp size={14} />}
                            onClick={() => openWhatsAppPrep(ord)}
                          >
                            WhatsApp
                          </Button>
                          {isHandoverMethod && !isDriverOut && (
                            <Button
                              size="compact-xs"
                              color="hsgGreen"
                              onClick={() => openHandoverPage(ord)}
                            >
                              Handover
                            </Button>
                          )}
                        </Group>
                      </>
                    ) : undefined
                  }
                />
              );
            })}
          </Stack>
        )}
      </Box>

      <Footer showWelcome={false} showLogout={false} compact />

      {/* Dynamic Slide-Over Navigation Drawer */}
      <AppDrawer
        opened={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        exitLabel="Exit Picker App"
        onExit={() => {
          onBack();
        }}
        items={[
          {
            id: 'pending',
            label: 'Pending',
            hidden: data.pending.length === 0,
            active: route.view === 'pending',
            icon: <IconClock size={20} color={route.view === 'pending' ? '#166534' : '#475569'} />,
            onClick: () => {
              setSubTab('All');
              navigate({ view: 'pending' });
            },
          },
          {
            id: 'goods-ready',
            label: 'Goods Ready',
            active: route.view === 'goods-ready',
            icon: (
              <IconTruck size={20} color={route.view === 'goods-ready' ? '#166534' : '#475569'} />
            ),
            onClick: () => {
              setSubTab('All');
              navigate({ view: 'goods-ready' });
            },
          },
          {
            id: 'complete',
            label: 'Complete',
            active: route.view === 'complete',
            icon: (
              <IconChecklist
                size={20}
                color={route.view === 'complete' ? '#166534' : '#475569'}
              />
            ),
            onClick: () => {
              setSubTab('All');
              navigate({ view: 'complete' });
            },
          },
        ]}
      />

      {/* Revert Order Modal */}
      <Modal
        opened={Boolean(revertOrderTarget)}
        onClose={() => setRevertOrderTarget(null)}
        title={`Revert ${revertOrderTarget?.do_number || ''}?`}
        size="xs"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Move this order back to Pending for re-picking?
          </Text>
          <Group justify="flex-end">
            <Button variant="default" size="xs" onClick={() => setRevertOrderTarget(null)}>
              Cancel
            </Button>
            <Button
              color="red"
              size="xs"
              loading={submitting}
              onClick={() => void handleRevertConfirm()}
            >
              Revert to Pending
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Logs Modal */}
      <Modal
        opened={Boolean(logsOrder)}
        onClose={() => setLogsOrder(null)}
        title={`Logs — ${logsOrder?.do_number || ''}`}
        size="sm"
        centered
      >
        <Stack gap="xs">
          {(logsOrder?.logs || [])
            .slice()
            .reverse()
            .map((log, i) => (
              <Box
                key={i}
                pb="xs"
                style={{ borderBottom: '1px solid #F1F5F9' }}
              >
                <Group justify="space-between" wrap="nowrap">
                  <Text size="xs" fw={700} c="dark">
                    {log.action}
                  </Text>
                  <Text size="11px" c="dimmed">
                    {formatDMY(log.timestamp)} {formatHM(log.timestamp)}
                  </Text>
                </Group>
                <Text size="11px" c="dimmed">
                  By: {log.actionBy} {log.remark ? `· ${log.remark}` : ''}
                </Text>
                {log.photoUrl && (
                  <Button
                    size="compact-xs"
                    variant="subtle"
                    color="hsgGreen"
                    mt={4}
                    leftSection={<IconPhoto size={12} />}
                    onClick={() => openProofPreview(log.photoUrl!)}
                  >
                    View Photo
                  </Button>
                )}
              </Box>
            ))}
        </Stack>
      </Modal>

      {/* WhatsApp Collective Photo & Format Share Modal */}
      <Modal
        opened={Boolean(waShareData)}
        onClose={() => setWaShareData(null)}
        title={`Share to WhatsApp — ${waShareData?.order.do_number || ''}`}
        size="sm"
        centered
      >
        {waShareData && (
          <Stack gap="sm">
            {waShareData.photoUrls.length > 0 && (
              <Group gap="xs" wrap="wrap">
                {waShareData.photoUrls.map((url, idx) => (
                  <img
                    key={idx}
                    src={url}
                    alt={`Proof ${idx + 1}`}
                    onClick={() => openProofPreview(url)}
                    style={{
                      width: 64,
                      height: 64,
                      objectFit: 'cover',
                      borderRadius: 8,
                      border: '1px solid #E2E8F0',
                      cursor: 'pointer',
                    }}
                  />
                ))}
              </Group>
            )}
            <Box
              p="xs"
              bg="#F8FAFC"
              style={{
                border: '1px solid #E2E8F0',
                borderRadius: 8,
                whiteSpace: 'pre-wrap',
                fontFamily: 'monospace',
                fontSize: 11,
              }}
            >
              {waShareData.shareText}
            </Box>
            <Group justify="flex-end">
              <Button variant="default" size="xs" onClick={() => setWaShareData(null)}>
                Close
              </Button>
              <Button
                color="green"
                size="xs"
                loading={waSharing || waShareData.preparingFiles}
                disabled={waShareData.preparingFiles}
                leftSection={<IconBrandWhatsapp size={15} />}
                onClick={() => void executeWhatsAppShare()}
              >
                {waShareData.preparingFiles ? 'Preparing photos...' : 'Send to WhatsApp'}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {lightboxModal}
    </Box>
  );
};

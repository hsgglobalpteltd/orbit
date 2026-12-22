import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Group,
  Image,
  Loader,
  Modal,
  ScrollArea,
  Stack,
  Text,
  Textarea,
  TextInput,
} from '@mantine/core';
import {
  IconAlertCircle,
  IconAlertTriangle,
  IconBolt,
  IconBoltOff,
  IconCamera,
  IconCheck,
  IconListCheck,
  IconMenu2,
  IconPackage,
  IconQrcode,
  IconReportAnalytics,
  IconX,
} from '@tabler/icons-react';
import Quagga from '@ericblade/quagga2';
import { useAuth } from '../../core/context/AuthContext';
import { AppDrawer, type AppDrawerItem } from '../../core/ui/AppDrawer';
import { Footer } from '../../core/ui/Footer';
import { Header } from '../../core/ui/Header';
import { OrderItemCard } from '../../core/ui/OrderItemCard';
import { useToast } from '../../core/ui/Toast';
import { WORKER_URL } from '../../core/api/client';
import { cacheFirstFetch, writeLocalCache } from '../../../../shared/lib/local-cache';

interface CatalogExpandedItem {
  sku: string;
  name: string;
  qty: number;
  image_url?: string;
  unmapped?: boolean;
}

interface TiktokOaOrder {
  id: string;
  tracking_number: string;
  shop_id: string;
  shop_name: string;
  shipping_provider: string;
  actual_status: string;
  tab: 'pending' | 'awaiting_collection' | 'in_transit' | 'complete' | 'cancel';
  packed_by?: string;
  packed_at?: number;
  before_pack_at?: number;
  before_pack_photo?: string;
  proof_photo?: string;
  create_time?: number;
  catalog_items: CatalogExpandedItem[];
}

interface TiktokShopStat {
  id: string;
  name: string;
  pending: number;
  packed: number;
  cancelled: number;
}

function toAlphaMark(index: number): string {
  let n = index;
  let res = '';
  while (n >= 0) {
    res = String.fromCharCode(65 + (n % 26)) + res;
    n = Math.floor(n / 26) - 1;
  }
  return res;
}

interface SummaryPayload {
  shops: TiktokShopStat[];
  orders: TiktokOaOrder[];
}

type TiktokView = 'pack' | 'packed_list' | 'recovery' | 'summary';

interface TiktokRecoveryJobOa {
  id: string;
  order_id: string;
  shop_id?: string;
  shop_name?: string;
  status: string;
  recipient_name: string;
  recipient_phone?: string;
  delivery_address: string;
  postal_code?: string;
  client_availability?: string;
  remark?: string;
  issues?: Array<{ id?: string; title?: string; note?: string }>;
  deliver_items?: Array<{
    sku: string;
    product_name: string;
    qty: number;
    uom: string;
    deduct_stock?: boolean;
  }>;
  collect_items?: Array<{
    sku: string;
    product_name: string;
    qty: number;
    uom: string;
  }>;
  created_at?: number;
  completed_by?: string;
  completed_at?: number;
}
type ScanStage = 'before_pack' | 'after_pack';
type CameraStep = 'snap' | 'scan';

function playBeep(ok: boolean) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = ok ? 'sine' : 'sawtooth';
    osc.frequency.value = ok ? 880 : 220;
    gain.gain.value = 0.15;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (ok ? 0.12 : 0.35));
  } catch {
    // Ignore audio errors
  }
}

async function decodeBarcodeFromSource(
  source: HTMLCanvasElement | HTMLVideoElement,
  fallbackDataUrl?: string
): Promise<string> {
  try {
    const Detector = (
      window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => {
          detect: (src: HTMLCanvasElement | HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
        };
      }
    ).BarcodeDetector;
    if (Detector) {
      const detector = new Detector({
        formats: ['code_128', 'code_39', 'ean_13', 'upc_a', 'qr_code', 'itf', 'codabar'],
      });
      const codes = await detector.detect(source);
      const found = codes.find((c) => c.rawValue)?.rawValue?.trim() || '';
      if (found) return found;
    }

    let dataUrl = fallbackDataUrl || '';
    if (!dataUrl && source instanceof HTMLVideoElement) {
      const c = document.createElement('canvas');
      c.width = source.videoWidth || 640;
      c.height = source.videoHeight || 480;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.drawImage(source, 0, 0, c.width, c.height);
        dataUrl = c.toDataURL('image/jpeg', 0.8);
      }
    }
    if (!dataUrl) return '';

    return await new Promise<string>((resolve) => {
      Quagga.decodeSingle(
        {
          src: dataUrl,
          numOfWorkers: 0,
          inputStream: { size: 800 },
          decoder: {
            readers: ['code_128_reader', 'code_39_reader', 'ean_reader', 'upc_reader'],
          },
          locate: true,
        },
        (result) => {
          resolve(result?.codeResult?.code?.trim() || '');
        }
      );
    });
  } catch {
    return '';
  }
}

const REPACK_QUICK_REASONS = [
  'Wrong Pack',
  'Damaged Item',
  'Missing Item',
  'Wrong AWB Label',
  'Duplicate AWB',
];

export const TiktokApp: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { currentUser } = useAuth();
  const { showToast } = useToast();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [view, setView] = useState<TiktokView>('pack');

  const [loading, setLoading] = useState(true);
  const [shops, setShops] = useState<TiktokShopStat[]>([]);
  const [orders, setOrders] = useState<TiktokOaOrder[]>([]);

  // Always-on Live Camera state
  const [activeMode, setActiveMode] = useState<ScanStage | null>(null);
  const [cameraStep, setCameraStep] = useState<CameraStep>('snap');
  const [cameraTargetList, setCameraTargetList] = useState<'pending' | 'scanned' | null>(null);
  const [cameraError, setCameraError] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  // Photo + Scan state
  const [snappedPhoto, setSnappedPhoto] = useState<string>('');
  const [manualCode, setManualCode] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'ok' | 'error';
    text: string;
  } | null>(null);

  // Popups & Views
  const [verifyOrder, setVerifyOrder] = useState<TiktokOaOrder | null>(null);
  const [beforePackOrder, setBeforePackOrder] = useState<TiktokOaOrder | null>(null);
  const [cancelledOrder, setCancelledOrder] = useState<TiktokOaOrder | null>(null);
  const [missingBeforePackGate, setMissingBeforePackGate] = useState<{
    order: TiktokOaOrder;
    photo: string;
  } | null>(null);
  const [photoOrder, setPhotoOrder] = useState<TiktokOaOrder | null>(null);
  const [repackOrder, setRepackOrder] = useState<TiktokOaOrder | null>(null);
  const [repackReason, setRepackReason] = useState('');
  const [repackSubmitting, setRepackSubmitting] = useState(false);
  const [redoSubmittingId, setRedoSubmittingId] = useState<string | null>(null);
  const [selectedCourier, setSelectedCourier] = useState<string>('ALL');
  const [packedSearch, setPackedSearch] = useState('');
  const [recoveryJobs, setRecoveryJobs] = useState<TiktokRecoveryJobOa[]>([]);
  const [recoveryFilter, setRecoveryFilter] = useState<'Pending' | 'Completed'>('Pending');
  const [recoveryLoading, setRecoveryLoading] = useState(false);
  const [completingJobId, setCompletingJobId] = useState<string | null>(null);

  // Shop Summary AWB Check
  const [awbQuery, setAwbQuery] = useState('');
  const [awbSubmittedQuery, setAwbSubmittedQuery] = useState('');
  const [summaryScanOpen, setSummaryScanOpen] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const summaryVideoRef = useRef<HTMLVideoElement | null>(null);
  const summaryStreamRef = useRef<MediaStream | null>(null);
  const snappedPhotoRef = useRef<string>('');
  const scanLockRef = useRef<boolean>(false);

  const loadSummary = useCallback(async (forceNetwork = false) => {
    try {
      const fetcher = async (): Promise<SummaryPayload> => {
        const res = await fetch(`${WORKER_URL}/api/orders/retail-tiktok/summary?_t=${Date.now()}`, {
          cache: 'no-store',
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as SummaryPayload;
      };

      let data: SummaryPayload;
      if (forceNetwork) {
        data = await fetcher();
        writeLocalCache('oa_tiktok_summary', data);
      } else {
        data = await cacheFirstFetch<SummaryPayload>('oa_tiktok_summary', fetcher, (fresh) => {
          setShops(fresh.shops || []);
          setOrders(fresh.orders || []);
        });
      }

      setShops(data.shops || []);
      setOrders(data.orders || []);
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to load TikTok orders.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadRecoveryJobs = useCallback(async () => {
    setRecoveryLoading(true);
    try {
      const res = await fetch(`${WORKER_URL}/api/orders/retail-tiktok/recovery-jobs?_t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { jobs?: TiktokRecoveryJobOa[] };
      setRecoveryJobs(data.jobs || []);
    } catch {
      // Keep existing list on transient error
    } finally {
      setRecoveryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary(false);
    void loadRecoveryJobs();
  }, [loadSummary, loadRecoveryJobs]);

  const turnOffTorch = useCallback(() => {
    const tracks = streamRef.current?.getVideoTracks() || [];
    for (const track of tracks) {
      try {
        void track
          .applyConstraints({
            advanced: [{ torch: false }] as unknown as MediaTrackConstraintSet[],
          })
          .catch(() => {});
      } catch {
        // Ignore unsupported torch constraint
      }
    }
    setTorchOn(false);
  }, []);

  const stopLiveCamera = useCallback(() => {
    turnOffTorch();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setTorchSupported(false);
  }, [turnOffTorch]);

  useEffect(() => {
    if (cameraTargetList || verifyOrder || cancelledOrder || missingBeforePackGate) {
      turnOffTorch();
    }
  }, [cameraTargetList, verifyOrder, cancelledOrder, missingBeforePackGate, turnOffTorch]);

  useEffect(() => {
    const handleHide = () => {
      if (document.hidden) {
        turnOffTorch();
      }
    };
    const handlePageHide = () => stopLiveCamera();
    document.addEventListener('visibilitychange', handleHide);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleHide);
      window.removeEventListener('pagehide', handlePageHide);
      stopLiveCamera();
    };
  }, [stopLiveCamera, turnOffTorch]);

  useEffect(() => {
    if (!activeMode) {
      stopLiveCamera();
      return;
    }

    let cancelled = false;
    setCameraError('');

    const startStream = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        if (!cancelled) {
          setCameraError(
            'Camera requires HTTPS (or localhost on the same device). Open over HTTPS to use the live camera.'
          );
        }
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
        setTorchSupported(Boolean(caps?.torch));

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Permission denied or no camera found';
          setCameraError(`Camera unavailable (${msg}). You can still enter AWB manually below.`);
        }
      }
    };

    void startStream();

    return () => {
      cancelled = true;
      stopLiveCamera();
    };
  }, [activeMode, stopLiveCamera]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      const next = !torchOn;
      await track.applyConstraints({
        advanced: [{ torch: next }] as unknown as MediaTrackConstraintSet[],
      });
      setTorchOn(next);
    } catch {
      // Ignore unsupported torch runtime error
    }
  };

  const openCameraMode = (mode: ScanStage) => {
    snappedPhotoRef.current = '';
    setSnappedPhoto('');
    setManualCode('');
    setStatusBanner(null);
    setCameraTargetList(null);
    setVerifyOrder(null);
    setBeforePackOrder(null);
    setMissingBeforePackGate(null);
    setCameraStep(mode === 'before_pack' ? 'scan' : 'snap');
    setActiveMode(mode);
  };

  const closeCameraMode = () => {
    setActiveMode(null);
    setCameraTargetList(null);
    setVerifyOrder(null);
    setBeforePackOrder(null);
    setMissingBeforePackGate(null);
    snappedPhotoRef.current = '';
    setSnappedPhoto('');
    setManualCode('');
    setCameraStep('snap');
  };

  const resetToSnap = useCallback(() => {
    snappedPhotoRef.current = '';
    setSnappedPhoto('');
    setManualCode('');
    setCameraStep('snap');
  }, []);

  const orderLookup = useMemo(() => {
    const map = new Map<string, TiktokOaOrder>();
    for (const o of orders) {
      if (o.id) map.set(o.id.trim().toUpperCase(), o);
      if (o.tracking_number && o.tracking_number !== 'N/A') {
        map.set(o.tracking_number.trim().toUpperCase(), o);
      }
    }
    return map;
  }, [orders]);

  const submitBeforePack = useCallback(
    async (ord: TiktokOaOrder, photo: string) => {
      setSubmitting(true);
      try {
        const res = await fetch(`${WORKER_URL}/api/orders/retail-tiktok/pack`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tracking_or_order_id: ord.tracking_number || ord.id,
            stage: 'before_pack',
            operator: currentUser?.name || 'Staff',
            photo_base64: photo,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          error?: string;
          message?: string;
          packed_by?: string;
          photo_url?: string;
          order?: {
            before_pack_photo?: string;
            before_pack_at?: number;
            proof_photo?: string;
            packed_by?: string;
            packed_at?: number;
          };
        };
        if (!res.ok) {
          if (json.error === 'ORDER_CANCELLED') {
            setBeforePackOrder(null);
            setCancelledOrder(ord);
            setCameraStep('scan');
            return;
          }
          if (json.error === 'ALREADY_PACKED') {
            playBeep(false);
            setBeforePackOrder(null);
            showToast(
              `Order Already Packed (${json.packed_by || 'Staff'}) — Go to Packed List → RePack`,
              'warning',
              4500
            );
            setCameraStep('scan');
            return;
          }
          if (json.error === 'ALREADY_IN_TRANSIT') {
            playBeep(false);
            setBeforePackOrder(null);
            showToast('Order Already In Transit / Collected — Cannot pack!', 'error', 4500);
            setCameraStep('scan');
            return;
          }
          throw new Error(json.message || json.error || `HTTP ${res.status}`);
        }
        playBeep(true);
        navigator.vibrate?.(50);
        const nextBeforePhoto = json.photo_url || json.order?.before_pack_photo || photo;
        const nextBeforeAt = json.order?.before_pack_at || Date.now();
        setOrders((prev) => {
          const nextOrders = prev.map((item) =>
            item.id === ord.id
              ? { ...item, before_pack_photo: nextBeforePhoto, before_pack_at: nextBeforeAt }
              : item
          );
          writeLocalCache('oa_tiktok_summary', { shops, orders: nextOrders });
          return nextOrders;
        });
        setBeforePackOrder(null);
        snappedPhotoRef.current = '';
        setSnappedPhoto('');
        setManualCode('');
        showToast(`Verified: ${ord.tracking_number || ord.id}`, 'success', 2500);
        setStatusBanner({
          type: 'ok',
          text: `Verified: ${ord.tracking_number || ord.id}. Scan next AWB!`,
        });
        setCameraStep('scan');
        void loadSummary(true);
      } catch (err) {
        playBeep(false);
        setStatusBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to submit Before Pack.',
        });
      } finally {
        setSubmitting(false);
      }
    },
    [currentUser?.name, loadSummary, shops, showToast]
  );

  const snapFromLiveVideo = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setStatusBanner({ type: 'error', text: 'Camera not ready yet.' });
      return;
    }
    const side = Math.min(video.videoWidth, video.videoHeight);
    const sx = Math.round((video.videoWidth - side) / 2);
    const sy = Math.round((video.videoHeight - side) / 2);
    const outSize = Math.min(side, 1024);
    const canvas = document.createElement('canvas');
    canvas.width = outSize;
    canvas.height = outSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, sx, sy, side, side, 0, 0, outSize, outSize);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    if (activeMode === 'before_pack' && beforePackOrder) {
      void submitBeforePack(beforePackOrder, dataUrl);
      return;
    }
    snappedPhotoRef.current = dataUrl;
    setSnappedPhoto(dataUrl);
    setManualCode('');
    setStatusBanner(null);

    const detected = await decodeBarcodeFromSource(canvas, dataUrl);
    if (detected) {
      await handleScannedCode(detected);
      return;
    }
    setCameraStep('scan');
  };

  const submitAfterPack = useCallback(
    async (ord: TiktokOaOrder, photo: string, forceWithoutBeforePack = false) => {
      setSubmitting(true);
      try {
        const res = await fetch(`${WORKER_URL}/api/orders/retail-tiktok/pack`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tracking_or_order_id: ord.tracking_number || ord.id,
            stage: 'after_pack',
            operator: currentUser?.name || 'Staff',
            photo_base64: photo,
            ...(forceWithoutBeforePack ? { force_without_before_pack: true } : {}),
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          error?: string;
          message?: string;
          packed_by?: string;
          photo_url?: string;
          order?: {
            before_pack_photo?: string;
            before_pack_at?: number;
            proof_photo?: string;
            packed_by?: string;
            packed_at?: number;
          };
        };
        if (!res.ok) {
          if (json.error === 'BEFORE_PACK_REQUIRED') {
            playBeep(false);
            navigator.vibrate?.([120, 60, 120]);
            showToast(
              'Before Pack not recorded yet — please do Before Pack first!',
              'warning',
              4000
            );
            setMissingBeforePackGate({ order: ord, photo });
            return;
          }
          if (json.error === 'ORDER_CANCELLED') {
            playBeep(false);
            setCancelledOrder(ord);
            return;
          }
          if (json.error === 'ALREADY_PACKED') {
            playBeep(false);
            navigator.vibrate?.([120, 60, 120]);
            showToast(
              `Order Already Packed (${json.packed_by || ord.packed_by || 'Staff'}) — Go to Packed List → RePack`,
              'warning',
              4500
            );
            setStatusBanner({
              type: 'error',
              text: `Order Already Packed (${json.packed_by || ord.packed_by || 'Staff'}). Use Packed List → RePack.`,
            });
            resetToSnap();
            return;
          }
          if (json.error === 'ALREADY_IN_TRANSIT') {
            playBeep(false);
            navigator.vibrate?.([120, 60, 120]);
            showToast('Order Already In Transit / Collected — Cannot pack!', 'error', 4500);
            setStatusBanner({
              type: 'error',
              text: 'Order Already In Transit / Collected — Cannot pack!',
            });
            resetToSnap();
            return;
          }
          throw new Error(json.message || json.error || `HTTP ${res.status}`);
        }
        playBeep(true);
        navigator.vibrate?.(60);
        const nextProofPhoto = json.photo_url || json.order?.proof_photo || photo;
        const nextPackedAt = json.order?.packed_at || Date.now();
        const nextPackedBy = json.order?.packed_by || currentUser?.name || 'Staff';
        setOrders((prev) => {
          const nextOrders = prev.map((item) =>
            item.id === ord.id
              ? {
                  ...item,
                  tab: 'awaiting_collection' as const,
                  proof_photo: nextProofPhoto,
                  packed_at: nextPackedAt,
                  packed_by: nextPackedBy,
                }
              : item
          );
          writeLocalCache('oa_tiktok_summary', { shops, orders: nextOrders });
          return nextOrders;
        });
        showToast(`Packed: ${ord.tracking_number || ord.id}`, 'success', 2500);
        setStatusBanner({
          type: 'ok',
          text: `Packed: ${ord.tracking_number || ord.id}`,
        });
        resetToSnap();
        void loadSummary(true);
      } catch (err) {
        playBeep(false);
        setStatusBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to mark packed.',
        });
      } finally {
        setSubmitting(false);
      }
    },
    [currentUser?.name, loadSummary, resetToSnap, shops, showToast]
  );

  const handleScannedCode = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim().toUpperCase();
      if (!code || !activeMode) return;

      const matched = orderLookup.get(code);
      if (!matched) {
        playBeep(false);
        setStatusBanner({
          type: 'error',
          text: `Tracking / Order "${code}" not found in Orbit.`,
        });
        return;
      }

      if (matched.tab === 'cancel') {
        playBeep(false);
        navigator.vibrate?.([120, 60, 120]);
        setCancelledOrder(matched);
        return;
      }

      if (matched.tab === 'awaiting_collection') {
        playBeep(false);
        navigator.vibrate?.([120, 60, 120]);
        showToast(
          `Order Already Packed (${matched.packed_by || 'Staff'}) — Go to Packed List → RePack`,
          'warning',
          4500
        );
        setStatusBanner({
          type: 'error',
          text: `Order Already Packed (${matched.packed_by || 'Staff'}). Use Packed List → RePack.`,
        });
        return;
      }

      if (matched.tab === 'in_transit' || matched.tab === 'complete') {
        playBeep(false);
        navigator.vibrate?.([120, 60, 120]);
        showToast('Order Already In Transit / Collected — Cannot pack!', 'error', 4500);
        setStatusBanner({
          type: 'error',
          text: 'Order Already In Transit / Collected — Cannot pack!',
        });
        return;
      }

      if (activeMode === 'before_pack') {
        playBeep(true);
        navigator.vibrate?.(50);
        setManualCode('');
        setStatusBanner(null);
        setVerifyOrder(matched);
        return;
      }

      const photo = snappedPhotoRef.current || snappedPhoto;
      if (!photo) {
        playBeep(false);
        setStatusBanner({
          type: 'error',
          text: 'Snap photo of the sealed parcel first.',
        });
        setCameraStep('snap');
        return;
      }

      if (!matched.before_pack_photo && !matched.before_pack_at) {
        playBeep(false);
        navigator.vibrate?.([120, 60, 120]);
        showToast(
          'Before Pack not recorded yet — please do Before Pack first!',
          'warning',
          4000
        );
        setStatusBanner({
          type: 'error',
          text: 'Before Pack not recorded yet — please do Before Pack first!',
        });
        setMissingBeforePackGate({ order: matched, photo });
        return;
      }

      await submitAfterPack(matched, photo);
    },
    [activeMode, orderLookup, showToast, snappedPhoto, submitAfterPack]
  );

  // Continuous AWB Barcode Scanner while in cameraStep === 'scan'
  useEffect(() => {
    if (
      !activeMode ||
      cameraStep !== 'scan' ||
      verifyOrder ||
      cancelledOrder ||
      missingBeforePackGate ||
      submitting ||
      cameraTargetList
    ) {
      return;
    }

    let stopped = false;
    let timerId: number | null = null;

    const scanOnce = async () => {
      if (stopped) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || scanLockRef.current) {
        if (!stopped) timerId = window.setTimeout(scanOnce, 220);
        return;
      }

      const foundCode = await decodeBarcodeFromSource(video);

      if (foundCode && !stopped) {
        scanLockRef.current = true;
        await handleScannedCode(foundCode);
        window.setTimeout(() => {
          scanLockRef.current = false;
        }, 1200);
        return;
      }

      if (!stopped) {
        timerId = window.setTimeout(scanOnce, 250);
      }
    };

    timerId = window.setTimeout(scanOnce, 200);

    return () => {
      stopped = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [activeMode, cameraStep, verifyOrder, cancelledOrder, missingBeforePackGate, cameraTargetList, submitting, handleScannedCode]);

  // Continuous AWB Barcode Scanner effect ends above; Before Pack submits directly via submitBeforePack.

  const totalPendingPack = useMemo(
    () => shops.reduce((sum, s) => sum + (s.pending || 0), 0),
    [shops]
  );

  const totalPacked = useMemo(
    () => shops.reduce((sum, s) => sum + (s.packed || 0), 0),
    [shops]
  );

  const awbResults = useMemo(() => {
    const q = awbSubmittedQuery.trim().toUpperCase();
    if (!q) return [];
    return orders
      .filter(
        (o) =>
          (o.id && o.id.toUpperCase().includes(q)) ||
          (o.tracking_number &&
            o.tracking_number !== 'N/A' &&
            o.tracking_number.toUpperCase().includes(q))
      )
      .slice(0, 30);
  }, [orders, awbSubmittedQuery]);

  // Quick AWB Scanner for Shop Summary Check
  useEffect(() => {
    if (!summaryScanOpen) {
      if (summaryStreamRef.current) {
        summaryStreamRef.current.getTracks().forEach((t) => t.stop());
        summaryStreamRef.current = null;
      }
      return;
    }

    let stopped = false;
    let timerId: number | null = null;

    const runScanner = async () => {
      if (!navigator.mediaDevices?.getUserMedia) return;
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        summaryStreamRef.current = stream;
        if (summaryVideoRef.current) {
          summaryVideoRef.current.srcObject = stream;
          await summaryVideoRef.current.play().catch(() => {});
        }

        const Detector = (
          window as unknown as {
            BarcodeDetector?: new (opts?: { formats?: string[] }) => {
              detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>;
            };
          }
        ).BarcodeDetector;
        const nativeDetector = Detector
          ? new Detector({
              formats: ['code_128', 'code_39', 'ean_13', 'upc_a', 'qr_code', 'itf', 'codabar'],
            })
          : null;
        const scanCanvas = document.createElement('canvas');

        const scanOnce = async () => {
          if (stopped) return;
          const video = summaryVideoRef.current;
          if (!video || video.readyState < 2 || !video.videoWidth) {
            if (!stopped) timerId = window.setTimeout(scanOnce, 220);
            return;
          }
          let found = '';
          try {
            if (nativeDetector) {
              const codes = await nativeDetector.detect(video);
              found = codes.find((c) => c.rawValue)?.rawValue?.trim() || '';
            }
            if (!found) {
              scanCanvas.width = video.videoWidth || 640;
              scanCanvas.height = video.videoHeight || 480;
              const ctx = scanCanvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(video, 0, 0, scanCanvas.width, scanCanvas.height);
                const dataURL = scanCanvas.toDataURL('image/jpeg', 0.8);
                found = await new Promise<string>((resolve) => {
                  Quagga.decodeSingle(
                    {
                      src: dataURL,
                      numOfWorkers: 0,
                      inputStream: { size: 800 },
                      decoder: {
                        readers: ['code_128_reader', 'code_39_reader', 'ean_reader', 'upc_reader'],
                      },
                      locate: true,
                    },
                    (result) => resolve(result?.codeResult?.code?.trim() || '')
                  );
                });
              }
            }
          } catch {
            // Ignore frame errors
          }

          if (found && !stopped) {
            playBeep(true);
            navigator.vibrate?.(50);
            setAwbQuery(found);
            setAwbSubmittedQuery(found);
            setSummaryScanOpen(false);
            return;
          }
          if (!stopped) timerId = window.setTimeout(scanOnce, 250);
        };

        timerId = window.setTimeout(scanOnce, 200);
      } catch {
        // Ignore camera unavailable
      }
    };

    void runScanner();

    return () => {
      stopped = true;
      if (timerId !== null) window.clearTimeout(timerId);
      if (summaryStreamRef.current) {
        summaryStreamRef.current.getTracks().forEach((t) => t.stop());
        summaryStreamRef.current = null;
      }
    };
  }, [summaryScanOpen]);

  const packedOrders = useMemo(
    () => orders.filter((o) => o.tab === 'awaiting_collection'),
    [orders]
  );

  const couriers = useMemo(() => {
    const set = new Set<string>();
    for (const o of packedOrders) {
      if (o.shipping_provider && o.shipping_provider !== 'N/A') {
        set.add(o.shipping_provider);
      }
    }
    return ['ALL', ...Array.from(set)];
  }, [packedOrders]);

  const handleRedoBeforePack = async (ord: TiktokOaOrder) => {
    setRedoSubmittingId(ord.id);
    try {
      const res = await fetch(`${WORKER_URL}/api/orders/retail-tiktok/redo-before-pack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tracking_or_order_id: ord.tracking_number || ord.id,
          operator: currentUser?.name || 'Staff',
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        throw new Error(json.message || json.error || `HTTP ${res.status}`);
      }
      playBeep(true);
      setOrders((prev) =>
        prev.map((item) => (item.id === ord.id ? { ...item, before_pack_photo: '' } : item))
      );
      showToast(`Before Pack cleared: ${ord.tracking_number || ord.id}`, 'success', 3000);
      void loadSummary(true);
    } catch (err) {
      playBeep(false);
      showToast(err instanceof Error ? err.message : 'Failed to redo Before Pack.', 'error', 4000);
    } finally {
      setRedoSubmittingId(null);
    }
  };

  const submitRepack = async () => {
    if (!repackOrder) return;
    const reason = repackReason.trim();
    if (!reason) {
      showToast('Please select or enter a RePack reason.', 'warning', 3000);
      return;
    }
    setRepackSubmitting(true);
    try {
      const res = await fetch(`${WORKER_URL}/api/orders/retail-tiktok/repack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tracking_or_order_id: repackOrder.tracking_number || repackOrder.id,
          operator: currentUser?.name || 'Staff',
          reason,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        throw new Error(json.message || json.error || `HTTP ${res.status}`);
      }
      playBeep(true);
      const label = repackOrder.tracking_number || repackOrder.id;
      setRepackOrder(null);
      setRepackReason('');
      setView('pack');
      showToast(`RePack ready: ${label} moved back to Pending Pack`, 'success', 4000);
      void loadSummary(true);
    } catch (err) {
      playBeep(false);
      showToast(err instanceof Error ? err.message : 'Failed to reset order for RePack.', 'error', 4000);
    } finally {
      setRepackSubmitting(false);
    }
  };

  const cameraTargetGroups = useMemo(() => {
    if (!activeMode || !cameraTargetList) return [] as Array<{ courier: string; items: TiktokOaOrder[] }>;
    const list = orders.filter((o) => {
      if (activeMode === 'before_pack') {
        if (cameraTargetList === 'pending') {
          return o.tab === 'pending' && !o.before_pack_photo && !o.before_pack_at;
        }
        return (
          (o.tab === 'pending' || o.tab === 'awaiting_collection') &&
          Boolean(o.before_pack_photo || o.before_pack_at)
        );
      }
      if (cameraTargetList === 'pending') {
        return o.tab === 'pending';
      }
      return o.tab === 'awaiting_collection';
    });

    const grouped = new Map<string, TiktokOaOrder[]>();
    for (const o of list) {
      const courier = o.shipping_provider || 'Other';
      const arr = grouped.get(courier);
      if (arr) arr.push(o);
      else grouped.set(courier, [o]);
    }
    return Array.from(grouped.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([courier, items]) => ({ courier, items }));
  }, [activeMode, cameraTargetList, orders]);

  const filteredPacked = useMemo(() => {
    const q = packedSearch.trim().toUpperCase();
    return packedOrders.filter((o) => {
      if (selectedCourier !== 'ALL' && o.shipping_provider !== selectedCourier) return false;
      if (!q) return true;
      return (
        (o.id && o.id.toUpperCase().includes(q)) ||
        (o.tracking_number && o.tracking_number.toUpperCase().includes(q))
      );
    });
  }, [packedOrders, selectedCourier, packedSearch]);

  const drawerItems: AppDrawerItem[] = [
    {
      id: 'pack',
      label: 'Pick & Pack',
      icon: <IconPackage size={20} />,
      active: view === 'pack',
      onClick: () => setView('pack'),
    },
    {
      id: 'packed_list',
      label: 'Packed List',
      icon: <IconListCheck size={20} />,
      active: view === 'packed_list',
      onClick: () => setView('packed_list'),
    },
    {
      id: 'recovery',
      label: 'Recovery',
      icon: <IconAlertTriangle size={20} />,
      active: view === 'recovery',
      onClick: () => {
        setView('recovery');
        void loadRecoveryJobs();
      },
    },
    {
      id: 'summary',
      label: 'Shop Summary',
      icon: <IconReportAnalytics size={20} />,
      active: view === 'summary',
      onClick: () => setView('summary'),
    },
  ];

  if (repackOrder) {
    return (
      <Box
        bg="#F8FAFC"
        style={{
          height: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <Header
          title={`RePack — ${repackOrder.tracking_number || repackOrder.id}`}
          showBack
          backLabel="Back"
          onBack={() => setRepackOrder(null)}
          showRefresh={false}
        />

        <ScrollArea flex={1} p="md">
          <Stack gap="md">
            <Box pb="sm" style={{ borderBottom: '1px solid #E2E8F0' }}>
              <Text size="sm" fw={700} c="dark">
                {repackOrder.tracking_number || repackOrder.id}
              </Text>
              <Text size="xs" c="dimmed">
                {repackOrder.shop_name} · {repackOrder.shipping_provider}
              </Text>
              <Text size="xs" c="dimmed" mt={2}>
                Order ID: {repackOrder.id} · Packed by: {repackOrder.packed_by || 'Staff'}
              </Text>
            </Box>

            <Box>
              <Text size="xs" fw={700} c="dark" tt="uppercase" mb="xs">
                Quick Reason
              </Text>
              <Group gap="xs">
                {REPACK_QUICK_REASONS.map((r) => (
                  <Button
                    key={r}
                    size="sm"
                    variant={repackReason === r ? 'filled' : 'default'}
                    color={repackReason === r ? 'orange' : 'gray'}
                    onClick={() => setRepackReason(r)}
                  >
                    {r}
                  </Button>
                ))}
              </Group>
            </Box>

            <Textarea
              label="RePack Reason"
              placeholder="Select a quick reason above or type custom reason..."
              minRows={3}
              value={repackReason}
              onChange={(e) => setRepackReason(e.currentTarget.value)}
            />

            <Button
              fullWidth
              size="lg"
              h={56}
              color="orange"
              fw={800}
              loading={repackSubmitting}
              disabled={!repackReason.trim()}
              onClick={() => void submitRepack()}
            >
              Confirm RePack
            </Button>
          </Stack>
        </ScrollArea>

        <Footer showWelcome={false} showLogout={false} compact />
      </Box>
    );
  }

  if (photoOrder) {
    return (
      <Box
        bg="#F8FAFC"
        style={{
          height: '100dvh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <Header
          title={photoOrder.tracking_number || photoOrder.id}
          showBack
          backLabel="Back"
          onBack={() => setPhotoOrder(null)}
          showRefresh
          onRefresh={() => loadSummary(true)}
        />

        <ScrollArea flex={1} p="md">
          <Stack gap="lg">
            <Box>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={6}>
                Before Pack
              </Text>
              {photoOrder.before_pack_photo ? (
                <Image
                  src={photoOrder.before_pack_photo}
                  radius="sm"
                  fit="cover"
                  bg="#F8FAFC"
                  style={{ width: '100%', aspectRatio: '1 / 1' }}
                />
              ) : (
                <Center
                  bg="#F8FAFC"
                  style={{
                    width: '100%',
                    aspectRatio: '1 / 1',
                    borderRadius: 6,
                    border: '1px solid #E2E8F0',
                  }}
                >
                  <Text size="xs" c="dimmed">
                    No before-pack photo
                  </Text>
                </Center>
              )}
            </Box>

            <Box>
              <Text size="xs" fw={700} c="dimmed" tt="uppercase" mb={6}>
                After Pack
              </Text>
              {photoOrder.proof_photo ? (
                <Image
                  src={photoOrder.proof_photo}
                  radius="sm"
                  fit="cover"
                  bg="#F8FAFC"
                  style={{ width: '100%', aspectRatio: '1 / 1' }}
                />
              ) : (
                <Center
                  bg="#F8FAFC"
                  style={{
                    width: '100%',
                    aspectRatio: '1 / 1',
                    borderRadius: 6,
                    border: '1px solid #E2E8F0',
                  }}
                >
                  <Text size="xs" c="dimmed">
                    No after-pack photo
                  </Text>
                </Center>
              )}
            </Box>
          </Stack>
        </ScrollArea>

        <Footer showWelcome={false} showLogout={false} compact />
      </Box>
    );
  }

  return (
    <Box
      bg="#F8FAFC"
      style={{
        height: '100dvh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Universal Mobile Header */}
      <Header
        title="Orbit Tiktok App"
        showRefresh
        onRefresh={() => loadSummary(true)}
        leftAction={
          <ActionIcon
            variant="transparent"
            color="white"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open menu"
          >
            <IconMenu2 size={20} stroke={2} />
          </ActionIcon>
        }
      />

      <AppDrawer
        opened={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        items={drawerItems}
        exitLabel="Exit Tiktok App"
        onExit={onBack}
      />

      {/* Main Content */}
      <ScrollArea flex={1}>
        {loading ? (
          <Center py="xl">
            <Loader size="sm" />
          </Center>
        ) : view === 'pack' ? (
          <Stack gap={0}>
            {/* Two Big Action Buttons: Left Before Pack, Right After Pack */}
            <Group
              grow
              gap="sm"
              p="md"
              style={{ borderBottom: '1px solid #E2E8F0' }}
            >
              <Button
                size="lg"
                h={88}
                fz="lg"
                fw={800}
                color="green"
                onClick={() => openCameraMode('before_pack')}
              >
                Before Pack
              </Button>
              <Button
                size="lg"
                h={88}
                fz="lg"
                fw={800}
                color="dark"
                onClick={() => openCameraMode('after_pack')}
              >
                After Pack
              </Button>
            </Group>

            {/* Stacked Big Numbers: Top Pending Pack, Bottom Packed (sized for up to 999) */}
            <Box
              px="md"
              py="lg"
              ta="center"
              style={{ borderBottom: '1px solid #E2E8F0' }}
            >
              <Text size="sm" fw={700} c="dimmed" tt="uppercase" lts={0.8}>
                Total Pending Pack
              </Text>
              <Text
                fz="clamp(72px, 22vw, 112px)"
                fw={900}
                c="orange.7"
                lh={1}
                mt={6}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {totalPendingPack}
              </Text>
            </Box>

            <Box
              px="md"
              py="lg"
              ta="center"
              style={{ borderBottom: '1px solid #E2E8F0' }}
            >
              <Text size="sm" fw={700} c="dimmed" tt="uppercase" lts={0.8}>
                Total Packed
              </Text>
              <Text
                fz="clamp(72px, 22vw, 112px)"
                fw={900}
                c="#166534"
                lh={1}
                mt={6}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {totalPacked}
              </Text>
            </Box>
          </Stack>
        ) : view === 'recovery' ? (
          <Stack gap={0}>
            <Group
              px="sm"
              py="xs"
              gap="xs"
              grow
              style={{ borderBottom: '1px solid #E2E8F0' }}
            >
              {(['Pending', 'Completed'] as const).map((st) => (
                <Button
                  key={st}
                  size="xs"
                  variant={recoveryFilter === st ? 'filled' : 'default'}
                  color="green"
                  onClick={() => setRecoveryFilter(st)}
                >
                  {st}
                </Button>
              ))}
            </Group>

            {recoveryLoading && recoveryJobs.length === 0 ? (
              <Center py="xl">
                <Loader size="sm" color="green" />
              </Center>
            ) : (
              (() => {
                const filtered = recoveryJobs.filter((j) =>
                  recoveryFilter === 'Completed'
                    ? j.status === 'Completed'
                    : j.status !== 'Completed'
                );
                if (filtered.length === 0) {
                  return (
                    <Text size="xs" c="dimmed" ta="center" py="xl">
                      No {recoveryFilter.toLowerCase()} recovery jobs.
                    </Text>
                  );
                }
                return filtered.map((job) => (
                  <Box
                    key={`${job.order_id}-${job.id}`}
                    px="md"
                    py="sm"
                    style={{ borderBottom: '1px solid #E2E8F0' }}
                  >
                    <Group justify="space-between" wrap="nowrap" mb={4}>
                      <Text size="xs" fw={800} c="dark">
                        {job.id}
                      </Text>
                      <Text
                        size="xs"
                        fw={700}
                        c={job.status === 'Completed' ? '#166534' : '#C2410C'}
                      >
                        {job.status || 'Pending'}
                      </Text>
                    </Group>

                    <Text size="xs" c="dimmed">
                      {job.shop_name || '-'} · Order: {job.order_id}
                    </Text>

                    <Text size="xs" fw={700} mt={4}>
                      {job.recipient_name}
                      {job.recipient_phone ? ` (${job.recipient_phone})` : ''}
                    </Text>
                    <Text size="xs" c="dark">
                      {job.delivery_address}
                      {job.postal_code ? ` Singapore ${job.postal_code}` : ''}
                    </Text>

                    {job.client_availability && (
                      <Text size="xs" fw={600} c="#1D4ED8" mt={4}>
                        Time / Instruction: {job.client_availability}
                      </Text>
                    )}

                    {Array.isArray(job.deliver_items) && job.deliver_items.length > 0 && (
                      <Text size="xs" mt={4}>
                        <Text span fw={700}>
                          Deliver:
                        </Text>{' '}
                        {job.deliver_items
                          .map((it) => `${it.product_name || it.sku} × ${it.qty} ${it.uom}`)
                          .join(', ')}
                      </Text>
                    )}

                    {Array.isArray(job.collect_items) && job.collect_items.length > 0 && (
                      <Text size="xs" mt={2}>
                        <Text span fw={700}>
                          Collect:
                        </Text>{' '}
                        {job.collect_items
                          .map((it) => `${it.product_name || it.sku} × ${it.qty} ${it.uom}`)
                          .join(', ')}
                      </Text>
                    )}

                    {job.remark && (
                      <Text size="xs" c="dimmed" mt={4}>
                        Remark: {job.remark}
                      </Text>
                    )}

                    {job.status !== 'Completed' && (
                      <Group gap="xs" mt="xs">
                        <Button
                          size="xs"
                          color="green"
                          loading={completingJobId === job.id}
                          onClick={() => {
                            void (async () => {
                              setCompletingJobId(job.id);
                              try {
                                const res = await fetch(
                                  `${WORKER_URL}/api/orders/retail-tiktok/orders/${encodeURIComponent(
                                    job.order_id
                                  )}/recovery-jobs`,
                                  {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' },
                                    body: JSON.stringify({
                                      mode: 'complete',
                                      job_id: job.id,
                                      actor: currentUser?.name || 'Staff',
                                    }),
                                  }
                                );
                                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                                await loadRecoveryJobs();
                              } catch (err) {
                                setStatusBanner({
                                  type: 'error',
                                  text:
                                    err instanceof Error
                                      ? err.message
                                      : 'Failed to complete recovery job.',
                                });
                              } finally {
                                setCompletingJobId(null);
                              }
                            })();
                          }}
                        >
                          Mark Complete
                        </Button>
                      </Group>
                    )}
                  </Box>
                ));
              })()
            )}
          </Stack>
        ) : view === 'packed_list' ? (
          <Stack gap={0}>
            <Box px="sm" pt="sm" pb="xs" style={{ borderBottom: '1px solid #E2E8F0' }}>
              <TextInput
                size="md"
                placeholder="Search AWB or Order ID (e.g. last 5 digits)..."
                value={packedSearch}
                onChange={(e) => setPackedSearch(e.currentTarget.value)}
              />
            </Box>

            <ScrollArea
              type="never"
              px="sm"
              py="xs"
              style={{ borderBottom: '1px solid #E2E8F0' }}
            >
              <Group gap="xs" wrap="nowrap">
                {couriers.map((cName) => (
                  <Button
                    key={cName}
                    size="xs"
                    variant={selectedCourier === cName ? 'filled' : 'default'}
                    onClick={() => setSelectedCourier(cName)}
                    style={{ whiteSpace: 'nowrap' }}
                  >
                    {cName}
                  </Button>
                ))}
              </Group>
            </ScrollArea>

            {filteredPacked.length === 0 ? (
              <Text size="xs" c="dimmed" ta="center" py="xl">
                No packed orders awaiting collection.
              </Text>
            ) : (
              filteredPacked.map((ord) => (
                <Box
                  key={ord.id}
                  px="md"
                  py="sm"
                  style={{ borderBottom: '1px solid #E2E8F0' }}
                >
                  <Group justify="space-between" wrap="nowrap">
                    <Box miw={0} flex={1}>
                      <Text size="xs" fw={700} truncate>
                        {ord.tracking_number || ord.id}
                      </Text>
                      <Text size="xs" c="dimmed" truncate>
                        {ord.shop_name} · {ord.shipping_provider}
                      </Text>
                    </Box>
                    <Group gap="xs" wrap="nowrap" style={{ flexShrink: 0 }}>
                      <Text size="xs" c="#166534" fw={600}>
                        {ord.packed_by || 'Packed'}
                      </Text>
                      <ActionIcon
                        variant="transparent"
                        color="gray"
                        size="md"
                        onClick={() => setPhotoOrder(ord)}
                        aria-label="View pack photos"
                      >
                        <IconAlertCircle size={18} />
                      </ActionIcon>
                      <Button
                        size="xs"
                        variant="light"
                        color="orange"
                        onClick={() => {
                          setRepackReason('');
                          setRepackOrder(ord);
                        }}
                      >
                        RePack
                      </Button>
                    </Group>
                  </Group>
                </Box>
              ))
            )}
          </Stack>
        ) : (
          <Stack gap={0}>
            {shops.map((s) => (
              <Box
                key={s.id}
                px="md"
                py="md"
                style={{ borderBottom: '1px solid #E2E8F0' }}
              >
                <Text size="sm" fw={700} c="dark">
                  {s.name}
                </Text>
                <Group gap="lg" mt={6}>
                  <Text size="xs" c="orange" fw={600}>
                    Pending: {s.pending}
                  </Text>
                  <Text size="xs" c="#166534" fw={600}>
                    Packed: {s.packed}
                  </Text>
                </Group>
              </Box>
            ))}

            {/* Check AWB / Order Status */}
            <Box px="md" py="md" style={{ borderBottom: '1px solid #E2E8F0' }}>
              <Text size="xs" fw={700} c="dark" tt="uppercase" mb="xs">
                Check AWB / Order Status
              </Text>
              <Group gap="xs" wrap="nowrap">
                <TextInput
                  flex={1}
                  size="md"
                  placeholder="Last 5 digits or full AWB / Order ID..."
                  value={awbQuery}
                  onChange={(e) => setAwbQuery(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') setAwbSubmittedQuery(awbQuery.trim());
                  }}
                />
                <Button
                  size="md"
                  color="green"
                  onClick={() => setAwbSubmittedQuery(awbQuery.trim())}
                >
                  Search
                </Button>
                <ActionIcon
                  size={42}
                  variant="light"
                  color="dark"
                  onClick={() => setSummaryScanOpen(true)}
                  aria-label="Scan AWB barcode"
                >
                  <IconQrcode size={20} />
                </ActionIcon>
              </Group>
            </Box>

            {awbSubmittedQuery.trim() && (
              awbResults.length === 0 ? (
                <Text size="xs" c="dimmed" ta="center" py="lg">
                  No orders matching "{awbSubmittedQuery}".
                </Text>
              ) : (
                awbResults.map((ord) => {
                  const statusInfo =
                    ord.tab === 'cancel'
                      ? { label: 'CANCELLED', color: 'red' }
                      : ord.tab === 'pending'
                        ? { label: 'Pending Pack', color: 'orange' }
                        : ord.tab === 'awaiting_collection'
                          ? { label: 'Packed (Awaiting Collection)', color: '#166534' }
                          : ord.tab === 'in_transit'
                            ? { label: 'In Transit', color: 'blue' }
                            : { label: 'Completed', color: 'teal' };

                  return (
                    <Box
                      key={ord.id}
                      px="md"
                      py="sm"
                      style={{ borderBottom: '1px solid #E2E8F0' }}
                    >
                      <Group justify="space-between" wrap="nowrap" align="flex-start">
                        <Box miw={0} flex={1}>
                          <Text size="xs" fw={700} truncate>
                            {ord.tracking_number && ord.tracking_number !== 'N/A'
                              ? ord.tracking_number
                              : ord.id}
                          </Text>
                          <Text size="xs" c="dimmed" truncate>
                            {ord.shop_name} · {ord.shipping_provider}
                          </Text>
                          <Text size="11px" c="dimmed" truncate mt={2}>
                            {ord.id}
                          </Text>
                        </Box>
                        <Text size="xs" fw={700} c={statusInfo.color} ta="right">
                          {statusInfo.label}
                        </Text>
                      </Group>
                      {ord.catalog_items.length > 0 && (
                        <Stack gap={2} mt={6}>
                          {ord.catalog_items.map((it, idx) => (
                            <Text key={idx} size="11px" c="dark.6" truncate>
                              {it.sku} × {it.qty} — {it.name}
                            </Text>
                          ))}
                        </Stack>
                      )}
                    </Box>
                  );
                })
              )
            )}
          </Stack>
        )}
      </ScrollArea>

      <Footer showWelcome={false} showLogout={false} compact />

      {/* Full-Screen Always-On Live Camera Modal (Before Pack / After Pack) */}
      <Modal
        opened={Boolean(activeMode)}
        onClose={closeCameraMode}
        fullScreen
        withCloseButton={false}
        padding={0}
      >
        {activeMode && (
          <Stack h="100dvh" gap={0} bg="#000000" pos="relative">
            {/* Camera Top Bar */}
            <Group
              px="md"
              py="xs"
              justify="space-between"
              wrap="nowrap"
              bg="#1C2818"
              style={{ flexShrink: 0 }}
            >
              <Box miw={0} flex={1}>
                <Text size="sm" fw={700} c="white">
                  {activeMode === 'before_pack' ? 'Before Pack' : 'After Pack'}
                </Text>
                <Text size="xs" c="#A3B899" truncate>
                  {activeMode === 'before_pack'
                    ? cameraStep === 'scan'
                      ? 'Step 1: Scan AWB barcode'
                      : `Step 3: Snap picking goods${beforePackOrder ? ` · ${beforePackOrder.tracking_number || beforePackOrder.id}` : ''}`
                    : cameraStep === 'snap'
                      ? 'Step 1: Snap sealed parcel'
                      : 'Step 2: Scan AWB barcode'}
                </Text>
              </Box>

              <Group gap="xs" wrap="nowrap">
                {torchSupported && (
                  <ActionIcon
                    variant="transparent"
                    c={torchOn ? 'yellow.4' : 'white'}
                    size={44}
                    onClick={() => void toggleTorch()}
                    aria-label="Toggle flashlight"
                  >
                    {torchOn ? <IconBolt size={22} /> : <IconBoltOff size={22} />}
                  </ActionIcon>
                )}
                <ActionIcon
                  variant="transparent"
                  c="white"
                  size={44}
                  onClick={closeCameraMode}
                  aria-label="Close camera"
                >
                  <IconX size={24} />
                </ActionIcon>
              </Group>
            </Group>

            {/* Target List Trigger Bar under Header */}
            <Group
              px="md"
              pb="xs"
              pt={2}
              gap="xs"
              grow
              bg="#1C2818"
              style={{ flexShrink: 0, borderBottom: '1px solid #2D3F27' }}
            >
              <Button
                size="xs"
                variant="subtle"
                color="gray"
                bg="#253520"
                c="white"
                leftSection={<IconListCheck size={15} />}
                onClick={() => setCameraTargetList('pending')}
                style={{ border: '1px solid #354B2E' }}
              >
                Pending
              </Button>
              <Button
                size="xs"
                variant="subtle"
                color="gray"
                bg="#253520"
                c="white"
                leftSection={<IconCheck size={15} />}
                onClick={() => setCameraTargetList('scanned')}
                style={{ border: '1px solid #354B2E' }}
              >
                Scanned
              </Button>
            </Group>

            {/* Pending / Scanned Targets Overlay */}
            {cameraTargetList && (
              <Stack
                gap={0}
                bg="#141D11"
                style={{
                  position: 'absolute',
                  inset: 0,
                  zIndex: 30,
                }}
              >
                <Group
                  px="md"
                  py="sm"
                  justify="space-between"
                  align="center"
                  bg="#1C2818"
                  style={{ borderBottom: '1px solid #2D3F27', flexShrink: 0 }}
                >
                  <Text size="md" fw={700} c="white">
                    {cameraTargetList === 'pending' ? 'Pending Targets' : 'Scanned Targets'}
                  </Text>
                  <ActionIcon
                    variant="transparent"
                    c="white"
                    size={36}
                    onClick={() => setCameraTargetList(null)}
                    aria-label="Close target list"
                  >
                    <IconX size={20} />
                  </ActionIcon>
                </Group>

                <ScrollArea flex={1}>
                  {cameraTargetGroups.length === 0 ? (
                    <Center py="xl">
                      <Text size="sm" c="#A3B899">
                        {cameraTargetList === 'pending' ? 'No pending orders' : 'No scanned orders'}
                      </Text>
                    </Center>
                  ) : (
                    <Stack gap={0}>
                      {cameraTargetGroups.map((grp) => (
                        <Box key={grp.courier}>
                          <Box
                            px="md"
                            py={8}
                            bg="#1C2818"
                            style={{
                              borderLeft: `3px solid ${cameraTargetList === 'pending' ? '#F97316' : '#22C55E'}`,
                              borderBottom: '1px solid #2D3F27',
                            }}
                          >
                            <Text size="xs" fw={700} c="white">
                              {grp.courier}
                            </Text>
                          </Box>
                          {grp.items.map((ord) => (
                            <Group
                              key={ord.id}
                              px="md"
                              py="xs"
                              justify="space-between"
                              align="center"
                              wrap="nowrap"
                              gap="sm"
                              style={{ borderBottom: '1px solid #243220' }}
                            >
                              <Box miw={0} flex={1}>
                                <Text size="sm" fw={700} ff="monospace" c="white" truncate>
                                  {ord.tracking_number || ord.id}
                                </Text>
                                <Text size="xs" c="#A3B899" truncate>
                                  ID: {ord.id}
                                </Text>
                              </Box>
                              {activeMode === 'before_pack' &&
                                cameraTargetList === 'scanned' &&
                                ord.tab === 'pending' && (
                                  <Button
                                    size="xs"
                                    variant="light"
                                    color="orange"
                                    loading={redoSubmittingId === ord.id}
                                    onClick={() => void handleRedoBeforePack(ord)}
                                  >
                                    Redo
                                  </Button>
                                )}
                            </Group>
                          ))}
                        </Box>
                      ))}
                    </Stack>
                  )}
                </ScrollArea>
              </Stack>
            )}

            {/* Live Camera Viewfinder (1:1 Square) */}
            <Box
              pos="relative"
              flex={1}
              bg="#000"
              style={{ overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            >
              {cameraError ? (
                <Text size="sm" c="red.4" ta="center" px="lg">
                  {cameraError}
                </Text>
              ) : (
                <Box
                  style={{
                    width: 'min(100vw, 480px)',
                    maxHeight: '100%',
                    aspectRatio: '1 / 1',
                    position: 'relative',
                    overflow: 'hidden',
                    backgroundColor: '#000',
                  }}
                >
                  <video
                    ref={(el) => {
                      videoRef.current = el;
                      if (el && streamRef.current && el.srcObject !== streamRef.current) {
                        el.srcObject = streamRef.current;
                        void el.play().catch(() => {});
                      }
                    }}
                    autoPlay
                    playsInline
                    muted
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      display: 'block',
                    }}
                  />
                </Box>
              )}

              {/* Snapped Photo Thumbnail + Retake when in Step 2 (Scan) */}
              {cameraStep === 'scan' && snappedPhoto && (
                <Group
                  gap="xs"
                  p={6}
                  bg="rgba(15, 23, 42, 0.85)"
                  style={{
                    position: 'absolute',
                    top: 12,
                    left: 12,
                    borderRadius: 8,
                    border: '1px solid rgba(255,255,255,0.2)',
                  }}
                >
                  <Image
                    src={snappedPhoto}
                    w={44}
                    h={44}
                    radius="xs"
                    fit="cover"
                  />
                  <Button
                    size="md"
                    h={44}
                    px="md"
                    variant="white"
                    color="dark"
                    fw={700}
                    onClick={resetToSnap}
                  >
                    Retake
                  </Button>
                </Group>
              )}

              {/* Scan Reticle when in Step 2 */}
              {cameraStep === 'scan' && !cameraError && (
                <Box
                  style={{
                    position: 'absolute',
                    width: '78%',
                    maxWidth: 320,
                    height: 110,
                    border: '2px solid #22C55E',
                    borderRadius: 10,
                    boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.35)',
                    pointerEvents: 'none',
                  }}
                />
              )}

              {/* Status Banner Overlay */}
              {statusBanner && (
                <Box
                  px="md"
                  py="xs"
                  bg={statusBanner.type === 'ok' ? 'rgba(22, 101, 52, 0.94)' : 'rgba(185, 28, 28, 0.94)'}
                  style={{
                    position: 'absolute',
                    bottom: 12,
                    left: 12,
                    right: 12,
                    borderRadius: 8,
                  }}
                >
                  <Text size="xs" fw={700} c="white" ta="center">
                    {statusBanner.text}
                  </Text>
                </Box>
              )}
            </Box>

            {/* Bottom Controls */}
            <Box p="md" bg="#1C2818" style={{ flexShrink: 0 }}>
              {cameraStep === 'snap' ? (
                <Stack gap="xs">
                  {activeMode === 'before_pack' && beforePackOrder && (
                    <Group justify="space-between" align="center">
                      <Text size="xs" c="#CBD5E1" fw={600} truncate flex={1}>
                        {beforePackOrder.tracking_number || beforePackOrder.id}
                      </Text>
                      <Button
                        size="xs"
                        variant="default"
                        onClick={() => setVerifyOrder(beforePackOrder)}
                      >
                        Picking List
                      </Button>
                    </Group>
                  )}
                  <Button
                    fullWidth
                    size="lg"
                    h={64}
                    fz="lg"
                    fw={800}
                    color="green"
                    leftSection={<IconCamera size={24} />}
                    loading={submitting}
                    onClick={() => void snapFromLiveVideo()}
                  >
                    Snap Photo
                  </Button>
                </Stack>
              ) : (
                <Stack gap="xs">
                  <Group gap="xs" wrap="nowrap">
                    <TextInput
                      flex={1}
                      size="md"
                      placeholder="Manual AWB / Order ID..."
                      value={manualCode}
                      onChange={(e) => setManualCode(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleScannedCode(manualCode);
                      }}
                    />
                    <Button
                      size="md"
                      h={48}
                      px="lg"
                      fw={800}
                      color="green"
                      leftSection={<IconQrcode size={18} />}
                      onClick={() => void handleScannedCode(manualCode)}
                      loading={submitting}
                    >
                      Go
                    </Button>
                  </Group>
                </Stack>
              )}
            </Box>

            <Footer showWelcome={false} showLogout={false} compact variant="dark" />
          </Stack>
        )}
      </Modal>

      {/* Full-Screen Picking List Modal (Before Pack Step 2) */}
      <Modal
        opened={Boolean(verifyOrder)}
        onClose={() => setVerifyOrder(null)}
        fullScreen
        withCloseButton={false}
        padding={0}
      >
        {verifyOrder && (
          <Stack h="100dvh" gap={0}>
            <Box
              px="md"
              py="sm"
              style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}
            >
              <Text size="sm" fw={700}>
                Picking List
              </Text>
              <Text size="xs" c="dimmed">
                {verifyOrder.shop_name} · {verifyOrder.shipping_provider} · {verifyOrder.tracking_number || verifyOrder.id}
              </Text>
            </Box>

            <ScrollArea flex={1} p="md">
              <Stack gap="sm">
                {verifyOrder.catalog_items.map((it, idx) => (
                  <OrderItemCard
                    key={`${it.sku}-${idx}`}
                    sku={it.unmapped ? `UNMAPPED (${it.sku})` : it.sku}
                    productName={it.name}
                    imageUrl={it.image_url}
                    itemMark={toAlphaMark(idx)}
                    orderedQty={it.qty}
                    mode="picking"
                    checked={false}
                    showCheckbox={false}
                  />
                ))}
              </Stack>
            </ScrollArea>

            <Stack
              p="md"
              gap="xs"
              style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}
            >
              <Button
                fullWidth
                size="lg"
                h={58}
                fw={800}
                color="green"
                leftSection={<IconCamera size={20} />}
                onClick={() => {
                  setBeforePackOrder(verifyOrder);
                  setVerifyOrder(null);
                  setCameraStep('snap');
                }}
              >
                Next: Snap Photo
              </Button>
              <Button
                fullWidth
                size="md"
                h={48}
                fw={700}
                variant="default"
                onClick={() => {
                  setVerifyOrder(null);
                  setBeforePackOrder(null);
                  setCameraStep('scan');
                }}
              >
                Scan Another AWB
              </Button>
            </Stack>

            <Footer showWelcome={false} showLogout={false} compact />
          </Stack>
        )}
      </Modal>

      {/* Quick AWB Scan Modal for Shop Summary */}
      <Modal
        opened={summaryScanOpen}
        onClose={() => setSummaryScanOpen(false)}
        fullScreen
        withCloseButton={false}
        padding={0}
      >
        <Stack h="100dvh" gap={0} bg="#000000">
          <Group
            px="md"
            py="xs"
            justify="space-between"
            wrap="nowrap"
            bg="#1C2818"
            style={{ flexShrink: 0 }}
          >
            <Box>
              <Text size="sm" fw={700} c="white">
                Scan AWB to Check Status
              </Text>
              <Text size="xs" c="#A3B899">
                Point camera at barcode
              </Text>
            </Box>
            <ActionIcon
              variant="transparent"
              c="white"
              size={44}
              onClick={() => setSummaryScanOpen(false)}
              aria-label="Close scanner"
            >
              <IconX size={24} />
            </ActionIcon>
          </Group>

          <Box
            pos="relative"
            flex={1}
            bg="#000"
            style={{ overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <Box
              style={{
                width: 'min(100vw, 480px)',
                maxHeight: '100%',
                aspectRatio: '1 / 1',
                position: 'relative',
                overflow: 'hidden',
                backgroundColor: '#000',
              }}
            >
              <video
                ref={(el) => {
                  summaryVideoRef.current = el;
                  if (el && summaryStreamRef.current && el.srcObject !== summaryStreamRef.current) {
                    el.srcObject = summaryStreamRef.current;
                    void el.play().catch(() => {});
                  }
                }}
                autoPlay
                playsInline
                muted
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
              />
            </Box>
            <Box
              style={{
                position: 'absolute',
                width: '78%',
                maxWidth: 320,
                height: 110,
                border: '2px solid #22C55E',
                borderRadius: 10,
                boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.35)',
                pointerEvents: 'none',
              }}
            />
          </Box>

          <Footer showWelcome={false} showLogout={false} compact variant="dark" />
        </Stack>
      </Modal>

      {/* Full-Screen CANCELLED ORDER Alert Modal */}
      <Modal
        opened={Boolean(cancelledOrder)}
        onClose={() => setCancelledOrder(null)}
        fullScreen
        withCloseButton={false}
        styles={{
          content: { backgroundColor: '#991B1B', color: '#FFFFFF' },
          body: { height: '100dvh', display: 'flex', flexDirection: 'column', justifyContent: 'center' },
        }}
      >
        {cancelledOrder && (
          <Stack align="center" gap="md" p="lg" ta="center">
            <IconAlertTriangle size={64} color="#FEF08A" />
            <Text size="xl" fw={800} c="white">
              ORDER CANCELED
            </Text>
            <Text size="lg" fw={800} c="white">
              DO NOT PACK!
            </Text>
            <Text size="md" fw={600} c="white" mt="xs">
              {cancelledOrder.shop_name}
            </Text>
            {cancelledOrder.tracking_number && cancelledOrder.tracking_number !== 'N/A' && (
              <Text size="md" fw={700} ff="monospace" c="#FEF08A">
                {cancelledOrder.tracking_number}
              </Text>
            )}
            <Button
              size="lg"
              color="white"
              c="dark"
              mt="lg"
              fullWidth
              onClick={() => {
                setCancelledOrder(null);
                setManualCode('');
                setBeforePackOrder(null);
                if (activeMode === 'before_pack') {
                  setCameraStep('scan');
                } else {
                  resetToSnap();
                }
              }}
            >
              OK, Put AWB Aside
            </Button>
          </Stack>
        )}
      </Modal>

      {/* Full-Screen Warning Gate: Missing Before Pack */}
      <Modal
        opened={Boolean(missingBeforePackGate)}
        onClose={() => setMissingBeforePackGate(null)}
        fullScreen
        withCloseButton={false}
        styles={{
          content: { backgroundColor: '#C2410C', color: '#FFFFFF' },
          body: { height: '100dvh', display: 'flex', flexDirection: 'column', justifyContent: 'center' },
        }}
      >
        {missingBeforePackGate && (
          <Stack align="center" gap="md" p="lg" ta="center">
            <IconAlertTriangle size={64} color="#FEF08A" />
            <Text size="xl" fw={800} c="white">
              Before Pack Not Recorded
            </Text>
            <Text size="sm" fw={700} c="white">
              {missingBeforePackGate.order.shop_name} ·{' '}
              {missingBeforePackGate.order.tracking_number &&
              missingBeforePackGate.order.tracking_number !== 'N/A'
                ? missingBeforePackGate.order.tracking_number
                : missingBeforePackGate.order.id}
            </Text>
            <Text size="sm" c="#FFEDD5">
              Before Pack has not been submitted for this order. Packing without Before Pack means
              there is no picking proof photo.
            </Text>
            <Stack w="100%" gap="sm" mt="md">
              <Button
                size="lg"
                color="white"
                c="dark"
                fullWidth
                fw={800}
                onClick={() => {
                  setMissingBeforePackGate(null);
                  resetToSnap();
                }}
              >
                Cancel (Do Before Pack First)
              </Button>
              <Button
                size="md"
                variant="outline"
                color="white"
                c="white"
                fullWidth
                fw={700}
                loading={submitting}
                onClick={() => {
                  const gate = missingBeforePackGate;
                  setMissingBeforePackGate(null);
                  void submitAfterPack(gate.order, gate.photo, true);
                }}
              >
                I understand the effect, continue anyway
              </Button>
            </Stack>
          </Stack>
        )}
      </Modal>
    </Box>
  );
};

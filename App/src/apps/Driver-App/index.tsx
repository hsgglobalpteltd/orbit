import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatDMY, formatHM } from '../../core/utils/date';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Group,
  Loader,
  Modal,
  Paper,
  ScrollArea,
  SegmentedControl,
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
  IconArrowBackUp,
  IconBrandWhatsapp,
  IconCamera,
  IconChecklist,
  IconChevronDown,
  IconChevronUp,
  IconCurrentLocation,
  IconHistory,
  IconHome,
  IconMapPin,
  IconMaximize,
  IconMenu2,
  IconMinimize,
  IconNavigation,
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
  compressImageToDataUrl,
  deliverDriverOrder,
  fetchDriverJob,
  fetchDriverOrders,
  fetchDriverReturns,
  fetchDriverRoadRoutes,
  fetchPendingTiktokRecoveryJobs,
  releaseDriverReturn,
  setDriverJobActive,
  setDriverOrderPhase,
  startDriverOrder,
  takeDriverReturn,
  unloadDriverOrder,
  type DriverOrder,
  type DriverOrdersResponse,
  type DriverReturnOrder,
  type DriverReturnsResponse,
  type DriverRouteLeg,
  type DriverTiktokRecoveryJob,
} from './api';
import { CollectReturnView } from './CollectReturnView';
import { ConfirmItemsSlidePage } from './ConfirmItemsSlidePage';
import { PlanRouteView, getReadinessInfo } from './PlanRouteView';
import { DriverInspectOrderView } from './DriverInspectOrderView';

type DriverRoute =
  | { view: 'map' }
  | { view: 'deliver-order' }
  | { view: 'collect' }
  | { view: 'collect-detail'; docNumber: string }
  | { view: 'complete' }
  | { view: 'plan-route' }
  | { view: 'tiktok-recovery' }
  | { view: 'deliver'; docNumber: string };

const DELIVER_FILTERS = ['My Jobs', 'Pending', 'All'] as const;
const WAREHOUSE_COORDS: [number, number] = [1.3237245661879422, 103.89729355350018];

function parseDriverPath(): DriverRoute {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path.startsWith('/driver/deliver/')) {
    return {
      view: 'deliver',
      docNumber: decodeURIComponent(path.replace('/driver/deliver/', '')),
    };
  }
  if (path.startsWith('/driver/collect/')) {
    return {
      view: 'collect-detail',
      docNumber: decodeURIComponent(path.replace('/driver/collect/', '')),
    };
  }
  if (path === '/driver/collect') return { view: 'collect' };
  if (path === '/driver/deliver-order') return { view: 'deliver-order' };
  if (path === '/driver/complete') return { view: 'complete' };
  if (path === '/driver/plan-route') return { view: 'plan-route' };
  if (path === '/driver/tiktok-recovery') return { view: 'tiktok-recovery' };
  return { view: 'map' };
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
  return `${Math.floor(hrs / 24)}d ago`;
}

function calculateDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getCoordsForOrder(
  ord: DriverOrder,
  postalCache: Record<string, { lat: number; lng: number }>
): [number, number] {
  if (ord.lat !== null && ord.lng !== null) return [ord.lat, ord.lng];
  const cached = postalCache[(ord.postal_code || '').trim()];
  if (cached) return [cached.lat, cached.lng];
  return WAREHOUSE_COORDS;
}

function sortRouteNearestNeighbor(
  start: [number, number],
  orders: DriverOrder[],
  postalCache: Record<string, { lat: number; lng: number }>
): DriverOrder[] {
  const remaining = [...orders];
  const sorted: DriverOrder[] = [];
  let curr = start;
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const c = getCoordsForOrder(remaining[i], postalCache);
      const d = calculateDistanceKm(curr[0], curr[1], c[0], c[1]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    sorted.push(picked);
    curr = getCoordsForOrder(picked, postalCache);
  }
  return sorted;
}

function formatDriverCopyAddress(ord: DriverOrder): string {
  const parts: string[] = [];
  const addr = (ord.delivery_address || '').trim();
  if (addr) parts.push(addr);
  const postal = (ord.postal_code || '').trim();
  if (postal && !addr.includes(postal)) parts.push(postal);
  return parts.join(' ').trim();
}

function openGoogleMaps(ord: DriverOrder, _postalCache?: Record<string, { lat: number; lng: number }>) {
  const parts: string[] = [];
  const place = (ord.chain_name || ord.location_name || '').trim();
  if (place) parts.push(place);
  const loc = (ord.location_name || '').trim();
  if (loc && loc.toLowerCase() !== place.toLowerCase()) {
    parts.push(loc);
  }
  const addr = (ord.delivery_address || '').trim();
  if (addr) parts.push(addr);
  const postal = (ord.postal_code || '').trim();
  if (postal && !addr.includes(postal)) parts.push(postal);
  if (!addr.toLowerCase().includes('singapore')) parts.push('Singapore');
  const query = encodeURIComponent(parts.join(' ').trim());
  window.open(`https://www.google.com/maps/search/?api=1&query=${query}`, '_blank', 'noopener');
}

export const App3Driver: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const { currentUser } = useAuth();
  const actorName = currentUser?.name || 'Driver';

  const [route, setRoute] = useState<DriverRoute>(() => parseDriverPath());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [deliverFilter, setDeliverFilter] = useState<string>('My Jobs');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [pendingTiktokRecovery, setPendingTiktokRecovery] = useState<DriverTiktokRecoveryJob[]>([]);

  const [data, setData] = useState<DriverOrdersResponse>({
    pending: [],
    in_progress: [],
    complete: [],
  });
  const [returnsData, setReturnsData] = useState<DriverReturnsResponse>({
    pending: [],
    in_progress: [],
    complete: [],
    catalog: [],
  });

  // Route Map & Job Mode state (OFF = Load/Plan, ON = Route Timeline)
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const [postalCoords] = useState<Record<string, { lat: number; lng: number }>>({});
  const [selectedMapOrder, setSelectedMapOrder] = useState<DriverOrder | null>(null);
  const [inspectMapOrder, setInspectMapOrder] = useState<DriverOrder | null>(null);
  const [selectedMapReturn, setSelectedMapReturn] = useState<DriverReturnOrder | null>(null);
  const [confirmSlide, setConfirmSlide] = useState<
    | { kind: 'load'; order: DriverOrder }
    | { kind: 'unload'; order: DriverOrder }
    | { kind: 'inspect'; order: DriverOrder }
    | { kind: 'take-rtv'; returnOrder: DriverReturnOrder }
    | { kind: 'return-rtv'; returnOrder: DriverReturnOrder }
    | null
  >(null);
  const [mapSearch, setMapSearch] = useState('');
  const [isMapFullscreen, setIsMapFullscreen] = useState(false);
  const [isMapCollapsed, setIsMapCollapsed] = useState(false);
  const [jobOn, setJobOn] = useState<boolean>(false);
  const [startConfirmOpen, setStartConfirmOpen] = useState(false);
  const [timelineStart, setTimelineStart] = useState<'warehouse' | 'mylocation'>('warehouse');
  const [driverCoords, setDriverCoords] = useState<[number, number]>(WAREHOUSE_COORDS);
  const [routeLegs, setRouteLegs] = useState<Array<DriverRouteLeg | null>>([]);
  const [showRemainingLegs, setShowRemainingLegs] = useState(true);

  // Deliver Goods page state
  const [deliverTicks, setDeliverTicks] = useState<Record<string, boolean>>({});
  const [deliverQtys, setDeliverQtys] = useState<Record<string, number>>({});
  const [deliverRemarks, setDeliverRemarks] = useState<Record<string, string>>({});
  const [signedDoUrl, setSignedDoUrl] = useState('');
  const [supportUrls, setSupportUrls] = useState<string[]>([]);
  const [compressingCount, setCompressingCount] = useState(0);
  const signedFileRef = useRef<HTMLInputElement>(null);
  const supportFileRef = useRef<HTMLInputElement>(null);

  // Modals: Logs, Lightbox, WhatsApp Share
  const [logsOrder, setLogsOrder] = useState<DriverOrder | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [lightboxMark, setLightboxMark] = useState<string | null>(null);
  const [waShareData, setWaShareData] = useState<{
    order: DriverOrder;
    photoUrls: string[];
    shareText: string;
    preparedFiles: File[];
    preparingFiles: boolean;
  } | null>(null);
  const [waSharing, setWaSharing] = useState(false);
  const [cancelReasonModal, setCancelReasonModal] = useState<DriverOrder | null>(null);
  const [cancelReasonText, setCancelReasonText] = useState('');
  const [sortPinnedDoc, setSortPinnedDoc] = useState<string | null>(null);
  const phaseReorderTimerRef = useRef<number | null>(null);
  const cardElsRef = useRef<Record<string, HTMLDivElement | null>>({});
  const cardRectsBeforeFlipRef = useRef<Record<string, number> | null>(null);

  const CANCEL_DELIVERY_REASONS = [
    'Store closed / unable to deliver',
    'Storekeeper refused to receive',
    'Too many item discrepancies',
    'Postponed / reschedule delivery',
    'Wrong address / change location',
  ];

  const navigate = useCallback((next: DriverRoute) => {
    const targetPath =
      next.view === 'deliver'
        ? `/driver/deliver/${encodeURIComponent(next.docNumber)}`
        : next.view === 'collect-detail'
          ? `/driver/collect/${encodeURIComponent(next.docNumber)}`
          : next.view === 'collect'
            ? '/driver/collect'
            : next.view === 'deliver-order'
              ? '/driver/deliver-order'
              : next.view === 'complete'
                ? '/driver/complete'
                : next.view === 'plan-route'
                  ? '/driver/plan-route'
                  : next.view === 'tiktok-recovery'
                    ? '/driver/tiktok-recovery'
                    : '/driver/map';
    if (window.location.pathname !== targetPath || window.location.hash) {
      window.history.pushState(null, '', targetPath);
    }
    setRoute(next);
  }, []);

  useEffect(() => {
    const onPopState = () => setRoute(parseDriverPath());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const [ordersRes, returnsRes, jobRes, recoveryRes] = await Promise.all([
        fetchDriverOrders(),
        fetchDriverReturns().catch(() => ({
          pending: [],
          in_progress: [],
          complete: [],
          catalog: [],
        })),
        fetchDriverJob(actorName).catch(() => ({ active: false })),
        fetchPendingTiktokRecoveryJobs().catch(() => []),
      ]);
      setData(ordersRes);
      setReturnsData(returnsRes);
      setJobOn(Boolean(jobRes?.active));
      setPendingTiktokRecovery(recoveryRes);
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Load Failed',
        message: err instanceof Error ? err.message : 'Failed to load driver orders',
      });
    } finally {
      setLoading(false);
    }
  }, [actorName]);

  useEffect(() => {
    void loadOrders();
    const onRefresh = () => void loadOrders();
    window.addEventListener('app-refresh', onRefresh);
    return () => window.removeEventListener('app-refresh', onRefresh);
  }, [loadOrders]);

  // Orders loaded by the current driver
  const myLoadedOrders = useMemo(
    () =>
      data.in_progress.filter(
        (o) => !o.last_handled_by || o.last_handled_by === actorName
      ),
    [data.in_progress, actorName]
  );

  const timelineOrders = useMemo(() => {
    if (!jobOn) return [];
    const pinnedOrder = sortPinnedDoc
      ? myLoadedOrders.find((o) => o.doc_number === sortPinnedDoc) || null
      : null;
    if (pinnedOrder) {
      const remaining = myLoadedOrders.filter((o) => o.doc_number !== pinnedOrder.doc_number);
      const activeCoords = getCoordsForOrder(pinnedOrder, postalCoords);
      return [pinnedOrder, ...sortRouteNearestNeighbor(activeCoords, remaining, postalCoords)];
    }
    const start = timelineStart === 'warehouse' ? WAREHOUSE_COORDS : driverCoords;
    return sortRouteNearestNeighbor(start, myLoadedOrders, postalCoords);
  }, [jobOn, sortPinnedDoc, timelineStart, driverCoords, myLoadedOrders, postalCoords]);

  // Sync sortPinnedDoc when orders load (unless a button-slide -> FLIP reorder timer is active)
  useEffect(() => {
    if (phaseReorderTimerRef.current !== null) return;
    const active = myLoadedOrders.find(
      (o) => o.driver_phase === 'heading' || o.driver_phase === 'arrived'
    );
    setSortPinnedDoc(active ? active.doc_number : null);
  }, [myLoadedOrders]);

  // FLIP animation when timelineOrders reorders
  useLayoutEffect(() => {
    const prevRects = cardRectsBeforeFlipRef.current;
    if (!prevRects) return;
    cardRectsBeforeFlipRef.current = null;
    for (const ord of timelineOrders) {
      const el = cardElsRef.current[ord.doc_number];
      const prevTop = prevRects[ord.doc_number];
      if (!el || prevTop === undefined) continue;
      const nextTop = el.getBoundingClientRect().top;
      const deltaY = prevTop - nextTop;
      if (Math.abs(deltaY) < 1) continue;
      el.style.transition = 'none';
      el.style.transform = `translateY(${deltaY}px)`;
      el.style.zIndex = deltaY > 0 ? '5' : '1';
      el.getBoundingClientRect();
      el.style.transition = 'transform 380ms ease-in-out';
      el.style.transform = 'translateY(0)';
      window.setTimeout(() => {
        el.style.zIndex = '';
        el.style.transition = '';
      }, 400);
    }
  }, [timelineOrders]);

  // Fetch OneMap fastest driving route legs whenever active timeline stops or start point change
  useEffect(() => {
    if (!jobOn || timelineOrders.length === 0) {
      setRouteLegs([]);
      return;
    }
    let cancelled = false;
    const startPt = timelineStart === 'warehouse' ? WAREHOUSE_COORDS : driverCoords;
    let prev = startPt;
    const legsPayload: Array<{
      start: { lat: number; lng: number };
      end: { lat: number; lng: number };
    }> = [];
    for (const ord of timelineOrders) {
      const endPt = getCoordsForOrder(ord, postalCoords);
      legsPayload.push({
        start: { lat: prev[0], lng: prev[1] },
        end: { lat: endPt[0], lng: endPt[1] },
      });
      prev = endPt;
    }
    fetchDriverRoadRoutes(legsPayload)
      .then((res) => {
        if (!cancelled) setRouteLegs(res);
      })
      .catch(() => {
        if (!cancelled) setRouteLegs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [jobOn, timelineStart, driverCoords, timelineOrders, postalCoords]);

  // Sync selectedMapOrder with fresh data after load/unload
  useEffect(() => {
    if (!selectedMapOrder) return;
    const all = [...data.in_progress, ...data.pending, ...(data.not_ready || [])];
    const updated = all.find((o) => o.doc_number === selectedMapOrder.doc_number) || null;
    setSelectedMapOrder(updated);
  }, [data.in_progress, data.pending, data.not_ready, selectedMapOrder]);

  // Coordinates come directly from the order/return lat_lng snapshot column.

  // Get GPS location when Timeline uses My Location
  useEffect(() => {
    if (timelineStart !== 'mylocation' || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => setDriverCoords([pos.coords.latitude, pos.coords.longitude]),
      () => {
        notifications.show({
          color: 'orange',
          title: 'GPS Unavailable',
          message: 'Using Warehouse location as start point.',
        });
        setTimelineStart('warehouse');
      },
      { enableHighAccuracy: true, timeout: 6000 }
    );
  }, [timelineStart]);

  const openDeliverPage = useCallback(
    (ord: DriverOrder) => {
      setSignedDoUrl('');
      setSupportUrls([]);
      setDeliverTicks({});
      setDeliverRemarks({});
      const initialQtys: Record<string, number> = {};
      (ord.items || []).forEach((it, idx) => {
        initialQtys[`${ord.doc_number}:${idx}`] = Number(it.qty || 0);
      });
      setDeliverQtys(initialQtys);
      setSelectedMapOrder(null);
      navigate({ view: 'deliver', docNumber: ord.doc_number });
    },
    [navigate]
  );

  // Initialize & render Leaflet map with Google Maps street tiles (kept mounted in background)
  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (!leafletMapRef.current) {
      const map = L.map(mapContainerRef.current, {
        center: WAREHOUSE_COORDS,
        zoom: 11,
        zoomControl: false,
        attributionControl: false,
      });
      L.tileLayer('https://{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
        maxZoom: 20,
        subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
      }).addTo(map);
      markersLayerRef.current = L.featureGroup().addTo(map);
      leafletMapRef.current = map;
    }

    const layer = markersLayerRef.current;
    const map = leafletMapRef.current;
    if (!layer || !map) return;

    layer.clearLayers();

    // 1. Warehouse Home Pin (409461)
    const homeSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>`;
    const warehouseIcon = L.divIcon({
      html: `<div style="background-color:#64748B;border:1.5px solid #fff;border-radius:50%;width:22px;height:22px;display:flex;align-items:center;justify-content:center;color:#fff;box-shadow:0 1px 4px rgba(0,0,0,0.3);">${homeSvg}</div>`,
      className: '',
      iconSize: [22, 22],
      iconAnchor: [11, 11],
    });
    L.marker(WAREHOUSE_COORDS, { icon: warehouseIcon }).addTo(layer);

    // 2. Active orders (ON mode = sorted timelineOrders + route polyline; OFF mode = all loaded + pending)
    const ordersToPlot = jobOn
      ? timelineOrders
      : [...data.in_progress, ...data.pending, ...(data.not_ready || [])];
    const searchLower = mapSearch.trim().toLowerCase();
    const bounds: L.LatLngExpression[] = [WAREHOUSE_COORDS];

    if (jobOn) {
      const startCoord = timelineStart === 'warehouse' ? WAREHOUSE_COORDS : driverCoords;
      if (timelineStart === 'mylocation') {
        const myLocIcon = L.divIcon({
          html: `<div style="background:#2563EB;border:2px solid #fff;border-radius:50%;width:14px;height:14px;box-shadow:0 1px 4px rgba(0,0,0,0.35);"></div>`,
          className: '',
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });
        L.marker(driverCoords, { icon: myLocIcon }).addTo(layer);
        bounds.push(driverCoords);
      }

      let prevPt: [number, number] = startCoord;
      timelineOrders.forEach((ord, legIdx) => {
        const fallback = postalCoords[(ord.postal_code || '').trim()];
        const lat = ord.lat ?? fallback?.lat ?? null;
        const lng = ord.lng ?? fallback?.lng ?? null;
        if (lat === null || lng === null) return;
        const endPt: [number, number] = [lat, lng];
        const shouldDraw = legIdx === 0 || showRemainingLegs;
        if (shouldDraw) {
          const legRoute = routeLegs[legIdx];
          const positions: Array<[number, number]> =
            legRoute && legRoute.positions.length >= 2 ? legRoute.positions : [prevPt, endPt];
          const isPrimary = legIdx === 0;
          L.polyline(positions, {
            color: isPrimary ? '#166534' : '#22C55E',
            weight: isPrimary ? 4.5 : 3.5,
            opacity: isPrimary ? 0.95 : 0.65,
            ...(legRoute ? {} : { dashArray: '6, 6' }),
          }).addTo(layer);
        }
        prevPt = endPt;
      });
    }

    const keyGroups: Record<string, Array<{ ord: DriverOrder; lat: number; lng: number }>> = {};
    for (const ord of ordersToPlot) {
      if (
        searchLower &&
        !ord.mark.toLowerCase().includes(searchLower) &&
        !ord.do_number.toLowerCase().includes(searchLower)
      ) {
        continue;
      }
      const fallback = postalCoords[(ord.postal_code || '').trim()];
      const lat = ord.lat ?? fallback?.lat ?? null;
      const lng = ord.lng ?? fallback?.lng ?? null;
      if (lat === null || lng === null) continue;
      const k = `${lat.toFixed(4)}_${lng.toFixed(4)}`;
      if (!keyGroups[k]) keyGroups[k] = [];
      keyGroups[k].push({ ord, lat, lng });
    }

    Object.values(keyGroups).forEach((group) => {
      const n = group.length;
      group.forEach(({ ord, lat, lng }, i) => {
        const xShift = -(n - 1) * 13 + i * 26;
        const anchorX = 13 - xShift;
        const isLoadedOrOut =
          ord.fulfillment_status === 'Loaded' ||
          ord.fulfillment_status === 'Out for Delivery';
        const isReady = ord.fulfillment_status === 'Ready to Delivery';
        const isMine = !ord.last_handled_by || ord.last_handled_by === actorName;
        const isActivePhase = ord.driver_phase === 'heading' || ord.driver_phase === 'arrived';
        // Gray = not ready / held by other driver; Orange = ready to load; Teal/Green = active stop; Blue = loaded / out
        const pinColor = isLoadedOrOut
          ? isMine
            ? ord.driver_phase === 'arrived'
              ? '#0D9488'
              : ord.driver_phase === 'heading'
                ? '#166534'
                : '#2563EB'
            : '#64748B'
          : isReady
            ? '#E28B54'
            : '#64748B';
        const isSelected = selectedMapOrder?.doc_number === ord.doc_number;
        const border = isSelected
          ? '2.5px solid #1C2818'
          : isActivePhase
            ? '2.5px solid #FACC15'
            : '1.5px solid #FFFFFF';

        const stopNum = jobOn
          ? timelineOrders.findIndex((o) => o.doc_number === ord.doc_number) + 1
          : 0;
        const stopBadge =
          stopNum > 0
            ? `<span style="position:absolute;top:-6px;right:-7px;min-width:16px;height:16px;padding:0 3px;border-radius:999px;background:#1C2818;border:1.5px solid #FFFFFF;color:#FFFFFF;font-size:9px;font-weight:900;display:flex;align-items:center;justify-content:center;line-height:1;box-shadow:0 1px 3px rgba(0,0,0,0.3);">#${stopNum}</span>`
            : '';

        const subLabel =
          ord.fulfillment_type === 'Urgent'
            ? `<div style="margin-top:2px;font-size:9px;font-weight:800;line-height:1;color:#DC2626;white-space:nowrap;text-shadow:0 0 3px #fff,0 0 3px #fff,0 1px 2px #fff;">Urgent</div>`
            : ord.fulfillment_type === 'Appointment' || ord.appointment_at
              ? `<div style="margin-top:2px;font-size:9px;font-weight:800;line-height:1;color:#2563EB;white-space:nowrap;text-shadow:0 0 3px #fff,0 0 3px #fff,0 1px 2px #fff;">Appt</div>`
              : '';

        const icon = L.divIcon({
          html: `<div style="display:flex;flex-direction:column;align-items:center;width:26px;"><div style="position:relative;background:${pinColor};border:${border};border-radius:50%;width:26px;height:26px;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:900;color:#fff;box-shadow:0 2px 5px rgba(0,0,0,0.35);">${
            ord.mark || '•'
          }${stopBadge}</div>${subLabel}</div>`,
          className: '',
          iconSize: [26, 26],
          iconAnchor: [anchorX, 13],
        });
        const marker = L.marker([lat, lng], { icon });
        marker.on('click', () => {
          map.setView([lat, lng], Math.max(map.getZoom(), 15), { animate: true });
          if (!jobOn) {
            setSelectedMapReturn(null);
            setSelectedMapOrder(ord);
          }
        });
        marker.addTo(layer);
        bounds.push([lat, lng]);
      });
    });

    // 3. Return Collection pins (RA, RB, RC...)
    const myTakenReturns = returnsData.in_progress.filter(
      (r) => !r.last_handled_by || r.last_handled_by === actorName
    );
    const returnsToPlot = jobOn
      ? myTakenReturns
      : [...returnsData.in_progress, ...returnsData.pending];
    const retKeyGroups: Record<string, Array<{ ro: DriverReturnOrder; lat: number; lng: number }>> =
      {};
    for (const ro of returnsToPlot) {
      if (
        searchLower &&
        !ro.mark.toLowerCase().includes(searchLower) &&
        !ro.rtv_number.toLowerCase().includes(searchLower)
      ) {
        continue;
      }
      const fallback = postalCoords[(ro.postal_code || '').trim()];
      const lat = ro.lat ?? fallback?.lat ?? null;
      const lng = ro.lng ?? fallback?.lng ?? null;
      if (lat === null || lng === null) continue;
      const k = `${lat.toFixed(4)}_${lng.toFixed(4)}`;
      if (!retKeyGroups[k]) retKeyGroups[k] = [];
      retKeyGroups[k].push({ ro, lat, lng });
    }

    Object.values(retKeyGroups).forEach((group) => {
      const n = group.length;
      group.forEach(({ ro, lat, lng }, i) => {
        const xShift = -(n - 1) * 13 + i * 26;
        const anchorX = 13 - xShift;
        const isLoadedOrOut =
          ro.fulfillment_status === 'Paper Taken' ||
          ro.fulfillment_status === 'Out for Collection';
        const isOut = ro.fulfillment_status === 'Out for Collection';
        const isReady = ro.fulfillment_status === 'Ready to Collect';
        const isMine = !ro.last_handled_by || ro.last_handled_by === actorName;
        // Same 3-state color rule as Orders: Gray = not ready / others; Orange = ready; Blue = taken / out
        const pinColor = isLoadedOrOut
          ? isMine
            ? '#2563EB'
            : '#64748B'
          : isReady
            ? '#E28B54'
            : '#64748B';
        const isSelected = selectedMapReturn?.doc_number === ro.doc_number;
        const border = isSelected ? '2.5px solid #1C2818' : '1.5px solid #FFFFFF';

        const retSubLabel =
          ro.fulfillment_type === 'Urgent'
            ? `<div style="margin-top:2px;font-size:9px;font-weight:800;line-height:1;color:#DC2626;white-space:nowrap;text-shadow:0 0 3px #fff,0 0 3px #fff,0 1px 2px #fff;">Urgent</div>`
            : ro.fulfillment_type === 'Appointment' || ro.appointment_at
              ? `<div style="margin-top:2px;font-size:9px;font-weight:800;line-height:1;color:#2563EB;white-space:nowrap;text-shadow:0 0 3px #fff,0 0 3px #fff,0 1px 2px #fff;">Appt</div>`
              : '';

        const icon = L.divIcon({
          html: `<div style="display:flex;flex-direction:column;align-items:center;width:26px;"><div style="background:${pinColor};border:${border};border-radius:50%;width:26px;height:26px;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:900;color:#fff;box-shadow:0 2px 5px rgba(0,0,0,0.35);">${
            ro.mark || 'R'
          }</div>${retSubLabel}</div>`,
          className: '',
          iconSize: [26, 26],
          iconAnchor: [anchorX, 13],
        });
        const marker = L.marker([lat, lng], { icon });
        marker.on('click', () => {
          map.setView([lat, lng], Math.max(map.getZoom(), 15), { animate: true });
          if (jobOn && isOut && isMine) {
            navigate({ view: 'collect-detail', docNumber: ro.doc_number });
          } else {
            setSelectedMapOrder(null);
            setSelectedMapReturn(ro);
          }
        });
        marker.addTo(layer);
        bounds.push([lat, lng]);
      });
    });

    if (bounds.length > 1 && !selectedMapOrder && !selectedMapReturn) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [32, 32], maxZoom: 13 });
    }
    window.setTimeout(() => map.invalidateSize(), 150);
  }, [
    route.view,
    jobOn,
    timelineOrders,
    timelineStart,
    driverCoords,
    routeLegs,
    showRemainingLegs,
    myLoadedOrders,
    data.in_progress,
    data.pending,
    returnsData.in_progress,
    returnsData.pending,
    postalCoords,
    mapSearch,
    actorName,
    selectedMapOrder,
    selectedMapReturn,
    openDeliverPage,
    navigate,
    isMapFullscreen,
  ]);

  useEffect(() => {
    if (route.view === 'map' && !confirmSlide && leafletMapRef.current) {
      const id = window.setTimeout(() => {
        leafletMapRef.current?.invalidateSize();
      }, 240);
      return () => window.clearTimeout(id);
    }
  }, [route.view, confirmSlide, isMapFullscreen, isMapCollapsed]);

  useEffect(() => {
    return () => {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
        markersLayerRef.current = null;
      }
    };
  }, [route.view]);

  const allOrders = useMemo(
    () => [...data.in_progress, ...data.pending, ...data.complete],
    [data]
  );

  const deliverOrderTarget = useMemo(() => {
    if (route.view !== 'deliver') return null;
    return allOrders.find((o) => o.doc_number === route.docNumber) || null;
  }, [route, allOrders]);

  const myInProgressOrders = useMemo(
    () =>
      data.in_progress.filter((o) => !o.last_handled_by || o.last_handled_by === actorName),
    [data.in_progress, actorName]
  );
  const otherDriversOrders = useMemo(
    () =>
      data.in_progress.filter((o) => Boolean(o.last_handled_by && o.last_handled_by !== actorName)),
    [data.in_progress, actorName]
  );

  const hasMyDeliverJobs = myInProgressOrders.length > 0;
  const effectiveDeliverFilter =
    !hasMyDeliverJobs && deliverFilter === 'My Jobs' ? 'Pending' : deliverFilter;
  const deliverFilterOptions = useMemo(
    () =>
      (hasMyDeliverJobs ? DELIVER_FILTERS : (['Pending', 'All'] as const)).map((f) => ({
        value: f,
        label: f,
      })),
    [hasMyDeliverJobs]
  );

  const visibleDeliverList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const source =
      effectiveDeliverFilter === 'My Jobs'
        ? myInProgressOrders
        : effectiveDeliverFilter === 'Pending'
          ? [...data.pending, ...otherDriversOrders]
          : [...data.in_progress, ...data.pending];
    return source.filter((ord) => {
      if (!q) return true;
      return (
        ord.po_number.toLowerCase().includes(q) ||
        ord.do_number.toLowerCase().includes(q) ||
        ord.chain_name.toLowerCase().includes(q) ||
        ord.location_name.toLowerCase().includes(q) ||
        ord.mark.toLowerCase().includes(q)
      );
    });
  }, [
    effectiveDeliverFilter,
    myInProgressOrders,
    otherDriversOrders,
    data.in_progress,
    data.pending,
    searchQuery,
  ]);

  const completeGroups = useMemo(() => {
    if (route.view !== 'complete') return [];
    const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
    const groups = new Map<string, DriverOrder[]>();
    for (const o of data.complete) {
      const doneAt = Number(o.delivered_at || o.updated_at || 0);
      const createAt = Number(o.create_date || 0);
      if (createAt < cutoff && doneAt < cutoff) continue;
      const dateStr = formatDMY(doneAt || createAt);
      const list = groups.get(dateStr) || [];
      list.push(o);
      groups.set(dateStr, list);
    }
    return Array.from(groups.entries());
  }, [route.view, data.complete]);

  const openItemPreview = (url: string, mark: string) => {
    setLightboxMark(mark);
    setLightboxUrl(url);
  };

  const openProofPreview = (url: string) => {
    setLightboxMark(null);
    setLightboxUrl(url);
  };

  const handleLoadOrder = async (ord: DriverOrder) => {
    setSubmitting(true);
    try {
      const res = await startDriverOrder(ord.doc_number, actorName);
      notifications.show({
        color: res.queued ? 'orange' : 'green',
        title: res.queued ? 'Queued for Sync' : 'Goods Loaded',
        message: res.queued
          ? `${ord.do_number} saved offline — will sync automatically when signal returns.`
          : `${ord.do_number} loaded onto your vehicle.`,
      });
      await loadOrders();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Load Failed',
        message: err instanceof Error ? err.message : 'Could not load order',
      });
      await loadOrders();
    } finally {
      setSubmitting(false);
    }
  };

  const handleUnload = async (ord: DriverOrder) => {
    setSubmitting(true);
    try {
      const res = await unloadDriverOrder(ord.doc_number, actorName);
      notifications.show({
        color: res.queued ? 'orange' : 'gray',
        title: res.queued ? 'Queued for Sync' : 'Order Unloaded',
        message: res.queued
          ? `${ord.do_number} saved offline — will sync automatically when signal returns.`
          : `${ord.do_number} moved back to Pending.`,
      });
      await loadOrders();
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Unload Failed',
        message: err instanceof Error ? err.message : 'Could not unload order',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const snapshotCardRects = () => {
    const rects: Record<string, number> = {};
    for (const [docNum, el] of Object.entries(cardElsRef.current)) {
      if (el) rects[docNum] = el.getBoundingClientRect().top;
    }
    cardRectsBeforeFlipRef.current = rects;
  };

  const handleDriverPhase = async (
    ord: DriverOrder,
    nextPhase: 'heading' | 'arrived' | null,
    cancelReason?: string
  ) => {
    const prevData = data;
    const prevPinned = sortPinnedDoc;
    const now = Date.now();
    const shouldDelayReorder =
      nextPhase === 'heading' && ord.driver_phase !== 'arrived' && sortPinnedDoc !== ord.doc_number;

    if (phaseReorderTimerRef.current !== null) {
      window.clearTimeout(phaseReorderTimerRef.current);
      phaseReorderTimerRef.current = null;
    }

    setData((prev) => ({
      ...prev,
      in_progress: prev.in_progress.map((o) => {
        if (o.doc_number === ord.doc_number) {
          return {
            ...o,
            driver_phase: nextPhase,
            driver_phase_at: nextPhase ? now : null,
          };
        }
        if (
          (nextPhase === 'heading' || nextPhase === 'arrived') &&
          (!o.last_handled_by || o.last_handled_by === actorName) &&
          (o.driver_phase === 'heading' || o.driver_phase === 'arrived')
        ) {
          return { ...o, driver_phase: null, driver_phase_at: null };
        }
        return o;
      }),
    }));

    if (shouldDelayReorder) {
      phaseReorderTimerRef.current = window.setTimeout(() => {
        phaseReorderTimerRef.current = null;
        snapshotCardRects();
        setSortPinnedDoc(ord.doc_number);
      }, 290);
    } else if (nextPhase === null) {
      snapshotCardRects();
      setSortPinnedDoc(null);
    } else if (nextPhase === 'heading' || nextPhase === 'arrived') {
      if (sortPinnedDoc !== ord.doc_number) {
        snapshotCardRects();
        setSortPinnedDoc(ord.doc_number);
      }
    }

    try {
      await setDriverOrderPhase(ord.doc_number, nextPhase, actorName, cancelReason);
    } catch (err) {
      if (phaseReorderTimerRef.current !== null) {
        window.clearTimeout(phaseReorderTimerRef.current);
        phaseReorderTimerRef.current = null;
      }
      setData(prevData);
      setSortPinnedDoc(prevPinned);
      notifications.show({
        color: 'red',
        title: 'Status Update Failed',
        message: err instanceof Error ? err.message : 'Could not update stop status',
      });
    }
  };

  const handleSignedDoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCompressingCount((c) => c + 1);
    try {
      const compressed = await compressImageToDataUrl(file);
      setSignedDoUrl(compressed);
    } catch {
      notifications.show({
        color: 'red',
        title: 'Photo Error',
        message: 'Could not process Sign DO Paper photo.',
      });
    } finally {
      setCompressingCount((c) => Math.max(0, c - 1));
    }
  };

  const handleSupportPhotosSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    const remaining = Math.max(0, 3 - supportUrls.length);
    if (remaining === 0) {
      notifications.show({
        color: 'orange',
        title: 'Maximum 3 Photos',
        message: 'You can upload up to 3 delivery supporting photos.',
      });
      return;
    }
    const batch = files.slice(0, remaining);
    setCompressingCount((c) => c + batch.length);
    const compressed: string[] = [];
    for (const file of batch) {
      try {
        compressed.push(await compressImageToDataUrl(file));
      } catch {
        notifications.show({
          color: 'red',
          title: 'Photo Error',
          message: 'Failed to process supporting photo.',
        });
      } finally {
        setCompressingCount((c) => Math.max(0, c - 1));
      }
    }
    if (compressed.length > 0) {
      setSupportUrls((prev) => [...prev, ...compressed].slice(0, 3));
    }
  };

  const openWhatsAppPrep = (
    ord: DriverOrder,
    overridePhotos?: string[],
    customQtys?: Record<string, number>
  ) => {
    const logPhotos = (ord.logs || [])
      .map((l) => l.photoUrl)
      .filter((u): u is string => Boolean(u));
    const photos =
      overridePhotos && overridePhotos.length > 0
        ? overridePhotos
        : [ord.signed_paper_img || '', ...(ord.supporting_images || []), ...logPhotos].filter(Boolean);
    const uniquePhotos = Array.from(new Set(photos)).slice(0, 4);

    const ts = ord.delivered_at || Date.now();
    const formattedDT = `${formatDMY(ts)} ${formatHM(ts)}`;
    const markLabel = (ord.mark || 'A').trim();
    const deliverTo = `${ord.chain_name} - ${ord.location_name || '-'}`;
    const itemsListText =
      ord.items && ord.items.length > 0
        ? `\n\n*SKU*........*QTY*\n` +
          ord.items
            .map((it, idx) => {
              const k = `${ord.doc_number}:${idx}`;
              const qty = customQtys && customQtys[k] !== undefined ? customQtys[k] : it.qty;
              return `${it.sku || 'NO SKU'}........${qty}`;
            })
            .join('\n')
        : '';
    const shareText = `\`Goods Delivered\`\n*${markLabel} - ${ord.do_number}*\n${deliverTo}\n${formattedDT}\nDelivered by ${actorName}${itemsListText}`;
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
                new File([typedBlob], `${ord.do_number}_pod_${i + 1}.jpg`, {
                  type: mimeType,
                })
              );
            }
          } catch {
            // Skip failed photo fetch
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
      const title = `Goods Delivered - ${waShareData.order.do_number}`;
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
          await navigator.share({ files, text, title });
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

  const handleDeliverConfirm = async (order: DriverOrder) => {
    const items = order.items || [];
    const itemDeliveries = items.map((it, idx) => {
      const k = `${order.doc_number}:${idx}`;
      const orderedQty = Number(it.qty || 0);
      const deliveredQty = deliverQtys[k] !== undefined ? deliverQtys[k] : orderedQty;
      return {
        sku: it.sku || 'NO SKU',
        ordered_qty: orderedQty,
        delivered_qty: deliveredQty,
        remark: deliveredQty < orderedQty ? (deliverRemarks[k] || '').trim() : '',
      };
    });

    const submittedSignDo = signedDoUrl;
    const submittedSupport = [...supportUrls];
    const qtysSnapshot = { ...deliverQtys };

    setSubmitting(true);
    try {
      const res = await deliverDriverOrder(
        order.doc_number,
        actorName,
        submittedSignDo,
        submittedSupport,
        itemDeliveries
      );
      notifications.show({
        color: res.queued ? 'orange' : 'green',
        title: res.queued ? 'Queued for Sync' : 'Goods Delivered',
        message: res.queued
          ? `${order.do_number} POD saved offline — will sync automatically when signal returns.`
          : `${order.do_number} delivered & GDN generated.`,
      });
      setSignedDoUrl('');
      setSupportUrls([]);
      setDeliverTicks({});
      setDeliverRemarks({});
      await loadOrders();
      navigate({ view: jobOn ? 'map' : 'deliver-order' });
      const sharePhotos = [submittedSignDo, ...submittedSupport].filter(Boolean);
      openWhatsAppPrep(
        {
          ...order,
          fulfillment_status: 'Delivered',
          delivered_at: Date.now(),
        },
        sharePhotos,
        qtysSnapshot
      );
    } catch (err) {
      notifications.show({
        color: 'red',
        title: 'Delivery Failed',
        message: err instanceof Error ? err.message : 'Could not complete delivery',
      });
    } finally {
      setSubmitting(false);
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

  // Prepare Full-Page Load / Unload / Take RTV / Return RTV overlay
  const confirmSlideOverlay = (() => {
    if (!confirmSlide) return null;
    const isOrder =
      confirmSlide.kind === 'load' ||
      confirmSlide.kind === 'unload' ||
      confirmSlide.kind === 'inspect';
    const ord = isOrder ? confirmSlide.order : null;
    const ro = !isOrder ? confirmSlide.returnOrder : null;
    const isReverse = confirmSlide.kind === 'unload' || confirmSlide.kind === 'return-rtv';

    return (
      <Box style={{ position: 'fixed', inset: 0, zIndex: 200 }}>
        <ConfirmItemsSlidePage
          headerTitle={ord ? ord.do_number : ro ? ro.rtv_number : ''}
          chainName={ord ? ord.chain_name : ro ? ro.chain_name || ro.buyer_name : ''}
          locationName={ord ? ord.location_name || '-' : ro ? ro.location_name || '-' : '-'}
          addressLine={
            ord
              ? `${ord.delivery_address} ${ord.postal_code} (${ord.zone})`.trim()
              : ro
                ? `${ro.delivery_address} ${ro.postal_code} (${ro.zone})`.trim()
                : '-'
          }
          metaLine={
            ord
              ? `${ord.po_number} · Delivery ${formatDMY(ord.delivery_date)} · ${ord.deliver_method || 'Company Delivery'}`
              : ro
                ? `${ro.rtv_number} · Collect ${formatDMY(ro.pickup_date)}`
                : ''
          }
          appointmentLine={
            ord?.fulfillment_type === 'Appointment' && ord.appointment_at
              ? `Appointment: ${formatDMY(ord.appointment_at)} ${formatHM(ord.appointment_at)}`
              : ro?.fulfillment_type === 'Appointment' && ro.appointment_at
                ? `Appointment: ${formatDMY(ro.appointment_at)} ${formatHM(ro.appointment_at)}`
                : null
          }
          mark={ord ? ord.mark : ro ? ro.mark : ''}
          items={ord ? ord.items : ro ? ro.items : []}
          pickerImages={
            (confirmSlide.kind === 'load' || confirmSlide.kind === 'inspect') &&
            ord?.picking_photos
              ? ord.picking_photos
              : []
          }
          onImageClick={openItemPreview}
          promptText={
            confirmSlide.kind === 'load'
              ? 'Are you sure all items above are correct before loading?'
              : confirmSlide.kind === 'unload'
                ? 'Slide right-to-left to unload these items back to Pending.'
                : confirmSlide.kind === 'take-rtv'
                  ? 'Please take the return paper from the office and confirm all items above before taking.'
                  : 'Slide right-to-left to return the paper back to office Pending.'
          }
          slideLabel={
            confirmSlide.kind === 'load'
              ? 'Slide to Confirm Load'
              : confirmSlide.kind === 'unload'
                ? 'Slide to Unload'
                : confirmSlide.kind === 'take-rtv'
                  ? 'Slide to Confirm Take Paper'
                  : 'Slide to Unpick Paper'
          }
          direction={isReverse ? 'rtl' : 'ltr'}
          color={isReverse ? '#DC2626' : '#166534'}
          cancelLabel={
            confirmSlide.kind === 'inspect'
              ? 'Close Inspect'
              : confirmSlide.kind === 'load'
                ? 'Cancel Load'
                : confirmSlide.kind === 'unload'
                  ? 'Cancel Unload'
                  : 'Cancel'
          }
          hideSlide={confirmSlide.kind === 'inspect'}
          secondaryActionLabel={
            confirmSlide.kind === 'inspect' &&
            ord &&
            ord.fulfillment_status === 'Loaded' &&
            (!ord.last_handled_by || ord.last_handled_by === actorName)
              ? 'Unload Goods'
              : undefined
          }
          onSecondaryAction={
            confirmSlide.kind === 'inspect' &&
            ord &&
            ord.fulfillment_status === 'Loaded' &&
            (!ord.last_handled_by || ord.last_handled_by === actorName)
              ? () => setConfirmSlide({ kind: 'unload', order: ord })
              : undefined
          }
          loading={submitting}
          onBack={() => setConfirmSlide(null)}
          onRefresh={loadOrders}
          onConfirm={async () => {
            if (confirmSlide.kind === 'load') {
              await handleLoadOrder(confirmSlide.order);
              setConfirmSlide(null);
            } else if (confirmSlide.kind === 'unload') {
              await handleUnload(confirmSlide.order);
              setConfirmSlide(null);
            } else if (confirmSlide.kind === 'take-rtv') {
              setSubmitting(true);
              try {
                await takeDriverReturn(confirmSlide.returnOrder.doc_number, actorName);
                setSelectedMapReturn(null);
                setConfirmSlide(null);
                await loadOrders();
              } finally {
                setSubmitting(false);
              }
            } else if (confirmSlide.kind === 'return-rtv') {
              setSubmitting(true);
              try {
                await releaseDriverReturn(confirmSlide.returnOrder.doc_number, actorName);
                setSelectedMapReturn(null);
                setConfirmSlide(null);
                await loadOrders();
              } finally {
                setSubmitting(false);
              }
            }
          }}
        />
      </Box>
    );
  })();

  // Prepare Full-Page Deliver Goods overlay (keeps Route Map mounted underneath)
  const deliverPageOverlay = (() => {
    if (route.view !== 'deliver') return null;
    const items = deliverOrderTarget?.items || [];
    const allTicked =
      items.length > 0 &&
      items.every((_, idx) => Boolean(deliverTicks[`${route.docNumber}:${idx}`]));
    const hasMissingRemark =
      deliverOrderTarget !== null &&
      items.some((it, idx) => {
        const k = `${deliverOrderTarget.doc_number}:${idx}`;
        const orderedQty = Number(it.qty || 0);
        const currentQty = deliverQtys[k] !== undefined ? deliverQtys[k] : orderedQty;
        return currentQty < orderedQty && !(deliverRemarks[k] || '').trim();
      });
    const hasSignDo = Boolean(signedDoUrl);
    const hasSupportPhoto = supportUrls.length >= 1;
    const canSlideDeliver = allTicked && !hasMissingRemark && hasSignDo && hasSupportPhoto;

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
          title={deliverOrderTarget ? `Deliver — ${deliverOrderTarget.do_number}` : 'Deliver Goods'}
          showBack
          backLabel="Cancel"
          onBack={() => navigate({ view: jobOn ? 'map' : 'deliver-order' })}
          onRefresh={loadOrders}
        />

        {!deliverOrderTarget ? (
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
                      {deliverOrderTarget.chain_name}
                    </Text>
                    <Text size="xs" fw={600} c="dark.6">
                      {deliverOrderTarget.location_name || '-'}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {deliverOrderTarget.delivery_address} {deliverOrderTarget.postal_code} (
                      {deliverOrderTarget.zone})
                    </Text>
                    {deliverOrderTarget.delivery_instruction && (
                      <Text size="xs" fw={600} c="blue">
                        Instruction: {deliverOrderTarget.delivery_instruction}
                      </Text>
                    )}
                    <Group gap="xs" mt={4}>
                      <Text size="xs" c="dark.5">
                        {deliverOrderTarget.po_number} · Delivery{' '}
                        {formatDMY(deliverOrderTarget.delivery_date)}
                      </Text>
                      <Button
                        size="compact-xs"
                        variant="light"
                        color="hsgGreen"
                        leftSection={<IconNavigation size={12} />}
                        onClick={() => openGoogleMaps(deliverOrderTarget, postalCoords)}
                      >
                        Navigate
                      </Button>
                    </Group>
                  </Stack>
                  {deliverOrderTarget.mark && (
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
                        {deliverOrderTarget.mark}
                      </Text>
                    </Center>
                  )}
                </Group>
              </Box>

              {/* Items Checklist + Qty -/+ + Discrepancy Remark */}
              <Stack gap="xs" p="sm" flex={1}>
                {items.map((it, idx) => {
                  const key = `${deliverOrderTarget.doc_number}:${idx}`;
                  const orderedQty = Number(it.qty || 0);
                  const currentQty = deliverQtys[key] !== undefined ? deliverQtys[key] : orderedQty;
                  const isTicked = Boolean(deliverTicks[key]);
                  const remarkVal = deliverRemarks[key] || '';
                  const itemMark = `${deliverOrderTarget.mark || 'X'}${idx + 1}`;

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
                      onToggleCheck={() => setDeliverTicks((p) => ({ ...p, [key]: !p[key] }))}
                      onAdjustQty={(delta) => {
                        const nextVal = Math.max(0, Math.min(orderedQty, currentQty + delta));
                        setDeliverQtys((p) => ({ ...p, [key]: nextVal }));
                        if (nextVal >= orderedQty) {
                          setDeliverRemarks((r) => ({ ...r, [key]: '' }));
                        }
                      }}
                      discrepancyRemark={remarkVal}
                      onDiscrepancyRemarkChange={(val) =>
                        setDeliverRemarks((p) => ({ ...p, [key]: val }))
                      }
                    />
                  );
                })}

                {/* 1. Sign DO Paper Image (1 Photo) */}
                <Paper withBorder radius="md" p="sm" bg="white">
                  <Group justify="space-between" align="center">
                    <Stack gap={2}>
                      <Text size="xs" fw={700} c="dark">
                        Sign DO Paper Image ({signedDoUrl ? 1 : 0}/1)
                      </Text>
                      <Text size="11px" c="dimmed">
                        Mandatory 1 signed DO paper photo.
                      </Text>
                    </Stack>
                    <Button
                      size="xs"
                      variant="light"
                      color="hsgGreen"
                      loading={compressingCount > 0}
                      leftSection={<IconCamera size={14} />}
                      onClick={() => signedFileRef.current?.click()}
                    >
                      {signedDoUrl ? 'Retake' : 'Add Photo'}
                    </Button>
                    <input
                      ref={signedFileRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      style={{ display: 'none' }}
                      onChange={(e) => void handleSignedDoSelect(e)}
                    />
                  </Group>
                  {signedDoUrl && (
                    <Box mt="xs" style={{ position: 'relative', display: 'inline-block', width: 78 }}>
                      <img
                        src={signedDoUrl}
                        alt="Sign DO Paper"
                        onClick={() => openProofPreview(signedDoUrl)}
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
                        onClick={() => setSignedDoUrl('')}
                        aria-label="Remove Sign DO Paper"
                        style={{ position: 'absolute', top: -6, right: -6 }}
                      >
                        <IconX size={10} />
                      </ActionIcon>
                    </Box>
                  )}
                </Paper>

                {/* 2. Delivery Supporting Photos (Max 2 Photos) */}
                <Paper withBorder radius="md" p="sm" bg="white">
                  <Group justify="space-between" align="center">
                    <Stack gap={2}>
                      <Text size="xs" fw={700} c="dark">
                        Delivery Supporting Photos ({supportUrls.length}/3)
                      </Text>
                      <Text size="11px" c="dimmed">
                        Minimum 1 photo, maximum 3 supporting photos.
                      </Text>
                    </Stack>
                    {supportUrls.length < 3 && (
                      <Button
                        size="xs"
                        variant="light"
                        color="hsgGreen"
                        loading={compressingCount > 0}
                        leftSection={<IconCamera size={14} />}
                        onClick={() => supportFileRef.current?.click()}
                      >
                        Add Photo
                      </Button>
                    )}
                    <input
                      ref={supportFileRef}
                      type="file"
                      accept="image/*"
                      multiple
                      capture="environment"
                      style={{ display: 'none' }}
                      onChange={(e) => void handleSupportPhotosSelect(e)}
                    />
                  </Group>
                  {supportUrls.length > 0 && (
                    <Group gap="xs" mt="xs" wrap="wrap">
                      {supportUrls.map((url, idx) => (
                        <Box key={idx} style={{ position: 'relative', display: 'inline-block' }}>
                          <img
                            src={url}
                            alt={`Delivery supporting ${idx + 1}`}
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
                              setSupportUrls((prev) => prev.filter((_, i) => i !== idx))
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

            {/* Pinned Upper Footer Slider */}
            <Stack
              gap={6}
              px="md"
              py="sm"
              bg="white"
              style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}
            >
              {canSlideDeliver ? (
                <SlideToConfirmButton
                  disabled={submitting}
                  loading={submitting}
                  label="Slide to Deliver Goods"
                  onConfirm={() => void handleDeliverConfirm(deliverOrderTarget)}
                />
              ) : (
                <Text size="xs" c="dimmed" ta="center" py={4}>
                  {!allTicked
                    ? 'Tick all items to continue'
                    : hasMissingRemark
                      ? 'Write discrepancy remark for shorted items'
                      : !hasSignDo
                        ? 'Add Sign DO Paper Image (1/1)'
                        : 'Add at least 1 Supporting Photo'}
                </Text>
              )}
              <Button
                fullWidth
                size="sm"
                variant="subtle"
                color="red"
                disabled={submitting}
                onClick={() => navigate({ view: jobOn ? 'map' : 'deliver-order' })}
              >
                Cancel Delivery
              </Button>
            </Stack>
          </>
        )}

        <Footer showWelcome={false} showLogout={false} compact />
      </Box>
    );
  })();

  return (
    <Box
      h="100%"
      w="100%"
      bg="#F8FAFC"
      style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
    >
      <Header
        title={<span>Orbit Driver App</span>}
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

      {/* Route Map Subheader: Mark Search + Start Delivery (OFF / ON) Switch */}
      {route.view === 'map' && (
        <Group
          bg="white"
          px="sm"
          py={8}
          justify="space-between"
          wrap="nowrap"
          gap="xs"
          style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}
        >
          <TextInput
            flex={1}
            miw={0}
            size="xs"
            radius="md"
            leftSection={<IconSearch size={14} />}
            rightSection={
              mapSearch ? (
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  color="gray"
                  onClick={() => setMapSearch('')}
                  aria-label="Clear map search"
                >
                  <IconX size={12} />
                </ActionIcon>
              ) : null
            }
            value={mapSearch}
            onChange={(e) => setMapSearch(e.currentTarget.value)}
            placeholder="Search Mark (e.g. A, B)..."
          />
          <Switch
            size="md"
            color="hsgGreen"
            checked={jobOn}
            onLabel="ON"
            offLabel="OFF"
            onChange={async (e) => {
              const wantOn = e.currentTarget.checked;
              if (wantOn) {
                const myReturns = returnsData.in_progress.filter(
                  (r) => !r.last_handled_by || r.last_handled_by === actorName
                );
                if (myLoadedOrders.length === 0 && myReturns.length === 0) {
                  notifications.show({
                    color: 'orange',
                    title: 'No Loaded Jobs',
                    message: 'Load goods or take an RTV paper first before starting.',
                  });
                  return;
                }
                setStartConfirmOpen(true);
              } else {
                setJobOn(false);
                try {
                  await setDriverJobActive(actorName, false);
                  await loadOrders();
                } catch {
                  // Ignore background status pause error
                }
              }
            }}
          />
        </Group>
      )}

      {/* Subheader Filter for Deliver Order */}
      {route.view === 'deliver-order' && (
        <>
          <Box bg="white" px="sm" py="xs" style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
            <Group wrap="nowrap" gap="xs">
              <Select
                size="xs"
                radius="md"
                w={126}
                allowDeselect={false}
                value={effectiveDeliverFilter}
                onChange={(val) => setDeliverFilter(val || (hasMyDeliverJobs ? 'My Jobs' : 'Pending'))}
                data={deliverFilterOptions}
                styles={{ input: { fontWeight: 600 } }}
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
          {!loading && !hasMyDeliverJobs && (
            <Box px="sm" py={8} bg="#F8FAFC" style={{ borderBottom: '1px solid #E2E8F0', flexShrink: 0 }}>
              <Text size="xs" c="dimmed" fw={500}>
                You don&apos;t have any jobs on you. Pick a job below.
              </Text>
            </Box>
          )}
        </>
      )}

      {/* Main Content */}
      <Box
        flex={1}
        mih={0}
        style={{
          position: 'relative',
          overflowY:
            route.view === 'map' || route.view === 'deliver' || route.view === 'collect' || route.view === 'collect-detail'
              ? 'hidden'
              : 'auto',
          WebkitOverflowScrolling: 'touch',
          display:
            route.view === 'map' || route.view === 'deliver' || route.view === 'collect' || route.view === 'collect-detail'
              ? 'flex'
              : 'block',
          flexDirection: 'column',
        }}
      >
        {/* Keep Route Map always mounted in background so Cancel/tab switches never blank the map */}
        <Box
          style={{
            display: route.view === 'map' && !inspectMapOrder ? 'flex' : 'none',
            flexDirection: 'column',
            flex: 1,
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          <>
            {/* Top Half: Free-Slide Google Street Map */}
            <Box
              w="100%"
              h={isMapFullscreen ? '100%' : isMapCollapsed ? '10%' : '44%'}
              style={{
                position: 'relative',
                flexShrink: 0,
                isolation: 'isolate',
                zIndex: 1,
                borderBottom: isMapFullscreen ? 'none' : '1px solid #E2E8F0',
                transition: 'height 220ms ease',
              }}
            >
              <Box ref={mapContainerRef} w="100%" h="100%" />
              {jobOn && !isMapCollapsed && timelineOrders.length > 1 && (
                <Button
                  size="compact-xs"
                  radius="xl"
                  variant={showRemainingLegs ? 'default' : 'filled'}
                  color={showRemainingLegs ? undefined : 'hsgGreen'}
                  onClick={() => setShowRemainingLegs((v) => !v)}
                  style={{
                    position: 'absolute',
                    top: 10,
                    left: 10,
                    zIndex: 20,
                    boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
                  }}
                >
                  {showRemainingLegs ? 'Hide Next Legs' : 'Show All Legs'}
                </Button>
              )}
              <ActionIcon
                variant="default"
                size="md"
                radius="md"
                onClick={() => {
                  setIsMapFullscreen((v) => !v);
                  setIsMapCollapsed(false);
                }}
                aria-label="Toggle Fullscreen"
                style={{
                  position: 'absolute',
                  top: 10,
                  right: 10,
                  zIndex: 20,
                  boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
                }}
              >
                {isMapFullscreen ? <IconMinimize size={16} /> : <IconMaximize size={16} />}
              </ActionIcon>
              {!isMapFullscreen && (
                <Button
                  size="xs"
                  radius="xl"
                  variant="default"
                  leftSection={
                    isMapCollapsed ? <IconChevronDown size={14} /> : <IconChevronUp size={14} />
                  }
                  onClick={() => {
                    const nextCollapsed = !isMapCollapsed;
                    setIsMapCollapsed(nextCollapsed);
                    if (!nextCollapsed) {
                      window.setTimeout(() => {
                        const m = leafletMapRef.current;
                        if (!m) return;
                        m.invalidateSize();
                        m.fitBounds(
                          [
                            [1.22, 103.6],
                            [1.47, 104.04],
                          ],
                          { padding: [8, 8], animate: true }
                        );
                      }, 260);
                    }
                  }}
                  style={{
                    position: 'absolute',
                    bottom: 8,
                    left: '50%',
                    transform: 'translateX(-50%)',
                    zIndex: 20,
                    boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
                  }}
                >
                  {isMapCollapsed ? 'Open Map' : 'Close Map'}
                </Button>
              )}
            </Box>

            {/* Bottom Half: OFF Mode (Load / Details) OR ON Mode (Route Timeline) */}
            {!isMapFullscreen && (
              <Box
                flex={1}
                mih={0}
                p="sm"
                style={{ overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}
              >
                {jobOn ? (
                  /* ON MODE: Route Timeline */
                  <Stack gap="sm">
                    <SegmentedControl
                      size="xs"
                      fullWidth
                      value={timelineStart}
                      onChange={(val) => setTimelineStart(val as 'warehouse' | 'mylocation')}
                      data={[
                        {
                          value: 'warehouse',
                          label: (
                            <Center style={{ gap: 6 }}>
                              <IconHome size={13} />
                              <span>Warehouse</span>
                            </Center>
                          ),
                        },
                        {
                          value: 'mylocation',
                          label: (
                            <Center style={{ gap: 6 }}>
                              <IconCurrentLocation size={13} />
                              <span>My Location</span>
                            </Center>
                          ),
                        },
                      ]}
                    />

                    {timelineOrders.length === 0 ? (
                      <Center py="xl">
                        <Text size="xs" c="dimmed" ta="center">
                          All loaded stops delivered! Switch toggle OFF when done.
                        </Text>
                      </Center>
                    ) : (
                      <Stack gap={0}>
                        {/* Start Node */}
                        <Group gap="xs" px={6} py={4}>
                          <Center
                            w={22}
                            h={22}
                            bg="#166534"
                            style={{ borderRadius: '50%', color: 'white' }}
                          >
                            {timelineStart === 'warehouse' ? (
                              <IconHome size={12} />
                            ) : (
                              <IconCurrentLocation size={12} />
                            )}
                          </Center>
                          <Text size="xs" fw={700} c="dark">
                            Start: {timelineStart === 'warehouse' ? 'Warehouse (409461)' : 'My Location'}
                          </Text>
                        </Group>

                        {(() => {
                          let prevCoord =
                            timelineStart === 'warehouse' ? WAREHOUSE_COORDS : driverCoords;
                          const arrivedOrder =
                            timelineOrders.find((o) => o.driver_phase === 'arrived') || null;
                          const activeHeadingOrder =
                            timelineOrders.find((o) => o.driver_phase === 'heading') || null;
                          const displayOrders = arrivedOrder ? [arrivedOrder] : timelineOrders;

                          return displayOrders.map((ord, displayIdx) => {
                            const ordCoord = getCoordsForOrder(ord, postalCoords);
                            const distKm = calculateDistanceKm(
                              prevCoord[0],
                              prevCoord[1],
                              ordCoord[0],
                              ordCoord[1]
                            );
                            prevCoord = ordCoord;
                            const legInfo = !arrivedOrder ? routeLegs[displayIdx] : null;
                            const distanceLabel = legInfo
                              ? `${legInfo.distance_km.toFixed(1)} km · ~${legInfo.duration_min} min`
                              : `~${distKm.toFixed(1)} km`;

                            const isOtherDimmed = Boolean(
                              !arrivedOrder &&
                                activeHeadingOrder &&
                                activeHeadingOrder.doc_number !== ord.doc_number
                            );
                            const phaseIndex =
                              ord.driver_phase === 'arrived'
                                ? 2
                                : ord.driver_phase === 'heading'
                                  ? 1
                                  : 0;

                            return (
                              <React.Fragment key={ord.doc_number}>
                                <Group gap="xs" pl={16} py={4}>
                                  <Box
                                    w={2}
                                    h={18}
                                    style={{ borderLeft: '2px dashed #CBD5E1' }}
                                  />
                                  <Text size="10px" fw={700} c="dimmed">
                                    {distanceLabel}
                                  </Text>
                                </Group>
                                <Box
                                  ref={(el) => {
                                    cardElsRef.current[ord.doc_number] = el;
                                  }}
                                  style={
                                    isOtherDimmed
                                      ? {
                                          position: 'relative',
                                          opacity: 0.62,
                                          filter: 'grayscale(0.55)',
                                          transition: 'opacity 250ms ease-in-out, filter 250ms ease-in-out',
                                        }
                                      : {
                                          position: 'relative',
                                          transition: 'opacity 250ms ease-in-out, filter 250ms ease-in-out',
                                        }
                                  }
                                >
                                  <OrderCard
                                    variant="full"
                                    doNumber={ord.do_number}
                                    poNumber={ord.po_number}
                                    chainName={ord.chain_name}
                                    locationName={ord.location_name}
                                    mark={ord.mark}
                                    fullAddress
                                    copyAddressText={formatDriverCopyAddress(ord)}
                                    subMeta={`${ord.zone} · ${formatDriverCopyAddress(ord)}${ord.delivery_instruction ? ` · ${ord.delivery_instruction}` : ''}`}
                                    footerActions={
                                      <Stack gap="xs" w="100%">
                                        {ord.do_img_url && (
                                          <Button
                                            size="xs"
                                            variant="default"
                                            fullWidth
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              openItemPreview(
                                                ord.do_img_url!,
                                                `DO Paper — ${ord.do_number}`
                                              );
                                            }}
                                          >
                                            DO Paper
                                          </Button>
                                        )}
                                        <Box style={{ width: '100%', overflow: 'hidden' }}>
                                          <Box
                                            style={{
                                              display: 'flex',
                                              width: '100%',
                                              transform: `translateX(-${phaseIndex * 100}%)`,
                                              transition: 'transform 280ms ease-in-out',
                                            }}
                                          >
                                            {/* Phase 1: Full-width I'm Heading Here */}
                                            <Box style={{ flex: '0 0 100%', width: '100%' }}>
                                              <Button
                                                size="sm"
                                                fullWidth
                                                fz={13}
                                                color="hsgGreen"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  void handleDriverPhase(ord, 'heading');
                                                }}
                                              >
                                                I&apos;m Heading Here
                                              </Button>
                                            </Box>

                                            {/* Phase 2: Navigate (40%) | I'm Arrived (60%) */}
                                            <Box
                                              style={{
                                                flex: '0 0 100%',
                                                width: '100%',
                                                display: 'flex',
                                                gap: 8,
                                              }}
                                            >
                                              <Button
                                                size="sm"
                                                px={8}
                                                fz={12}
                                                variant="light"
                                                color="hsgGreen"
                                                leftSection={<IconNavigation size={15} />}
                                                style={{ flex: '0 0 40%' }}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  openGoogleMaps(ord, postalCoords);
                                                }}
                                              >
                                                Navigate
                                              </Button>
                                              <Button
                                                size="sm"
                                                px={8}
                                                fz={13}
                                                color="teal"
                                                style={{ flex: 1 }}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  void handleDriverPhase(ord, 'arrived');
                                                }}
                                              >
                                                I&apos;m Arrived
                                              </Button>
                                            </Box>

                                            {/* Phase 3: Full-width I'm Not Arrived Yet */}
                                            <Box style={{ flex: '0 0 100%', width: '100%' }}>
                                              <Button
                                                size="sm"
                                                fullWidth
                                                fz={13}
                                                variant="default"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  void handleDriverPhase(ord, 'heading');
                                                }}
                                              >
                                                I&apos;m Not Arrived Yet
                                              </Button>
                                            </Box>
                                          </Box>
                                        </Box>
                                      </Stack>
                                    }
                                  />
                                </Box>
                              </React.Fragment>
                            );
                          });
                        })()}
                      </Stack>
                    )}

                    {!timelineOrders.some((o) => o.driver_phase === 'arrived') && (
                      <Text
                        size="xs"
                        c="dimmed"
                        ta="center"
                        pt="sm"
                        mt="xs"
                        style={{ borderTop: '1px solid #E2E8F0', lineHeight: 1.45 }}
                      >
                        Done delivering? If you still have postponed or pending goods in your vehicle, switch the toggle OFF and Unload them back to Pending.
                      </Text>
                    )}
                  </Stack>
                ) : selectedMapOrder ? (
                  /* OFF MODE: Selected Pin Card + Load / Unload */
                  (() => {
                    const isOut =
                      selectedMapOrder.fulfillment_status === 'Loaded' ||
                      selectedMapOrder.fulfillment_status === 'Out for Delivery';
                    const isDispatched = selectedMapOrder.fulfillment_status === 'Out for Delivery';
                    const isReadyToLoad = selectedMapOrder.fulfillment_status === 'Ready to Delivery';
                    const isMine =
                      !selectedMapOrder.last_handled_by ||
                      selectedMapOrder.last_handled_by === actorName;
                    return (
                      <Stack gap="xs">
                        <OrderCard
                          variant="full"
                          doNumber={selectedMapOrder.do_number}
                          poNumber={selectedMapOrder.po_number}
                          chainName={selectedMapOrder.chain_name}
                          locationName={selectedMapOrder.location_name}
                          mark={selectedMapOrder.mark}
                          fullAddress
                          copyAddressText={formatDriverCopyAddress(selectedMapOrder)}
                          subMeta={`${selectedMapOrder.zone} · ${formatDriverCopyAddress(selectedMapOrder)}`}
                          statusLines={
                            <Text
                              size="11px"
                              fw={600}
                              c={isOut ? '#166534' : isReadyToLoad ? 'orange.8' : 'dimmed'}
                            >
                              {isOut
                                ? isMine
                                  ? isDispatched
                                    ? 'Out for Delivery'
                                    : 'Loaded · In Vehicle'
                                  : `Loaded by ${selectedMapOrder.last_handled_by}`
                                : isReadyToLoad
                                  ? 'Pending · Tap Load Goods to add to vehicle'
                                  : 'Pending Pick · Waiting for Picker'}
                            </Text>
                          }
                          footerActions={
                            <Group gap="xs" w="100%" wrap="nowrap">
                              <Button
                                size="sm"
                                variant="default"
                                style={{ flex: 1 }}
                                onClick={() => setSelectedMapOrder(null)}
                              >
                                Close
                              </Button>
                              {isOut ? (
                                <Button
                                  size="sm"
                                  color="hsgGreen"
                                  style={{ flex: 1 }}
                                  onClick={() =>
                                    setConfirmSlide({ kind: 'inspect', order: selectedMapOrder })
                                  }
                                >
                                  Inspect Goods
                                </Button>
                              ) : !jobOn && isReadyToLoad ? (
                                <Button
                                  size="sm"
                                  color="hsgGreen"
                                  style={{ flex: 1 }}
                                  loading={submitting}
                                  onClick={() =>
                                    setConfirmSlide({ kind: 'load', order: selectedMapOrder })
                                  }
                                >
                                  Load Goods
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  color="hsgGreen"
                                  style={{ flex: 1 }}
                                  onClick={() => setInspectMapOrder(selectedMapOrder)}
                                >
                                  Inspect
                                </Button>
                              )}
                            </Group>
                          }
                        />
                        {isOut && !isDispatched && isMine && (
                          <Button
                            fullWidth
                            size="sm"
                            variant="subtle"
                            color="red"
                            loading={submitting}
                            onClick={() =>
                              setConfirmSlide({ kind: 'unload', order: selectedMapOrder })
                            }
                          >
                            Unload Goods
                          </Button>
                        )}
                      </Stack>
                    );
                  })()
                ) : selectedMapReturn ? (
                  (() => {
                    const ro = selectedMapReturn;
                    const isOut =
                      ro.fulfillment_status === 'Paper Taken' ||
                      ro.fulfillment_status === 'Out for Collection';
                    const isDispatched = ro.fulfillment_status === 'Out for Collection';
                    const isMine = !ro.last_handled_by || ro.last_handled_by === actorName;
                    return (
                      <OrderCard
                        variant="full"
                        doNumber={ro.rtv_number}
                        poNumber={ro.grtn_number || 'Return Collection'}
                        chainName={ro.chain_name || ro.buyer_name}
                        locationName={ro.location_name}
                        mark={ro.mark}
                        subMeta={`${ro.zone} · ${ro.delivery_address}`}
                        statusLines={
                          <Text size="11px" fw={600} c={isOut ? 'blue.7' : 'grape.7'}>
                            {isOut
                              ? isMine
                                ? isDispatched
                                  ? 'Out for Collection'
                                  : 'Paper Taken · Ready for Collection'
                                : `Taken by ${ro.last_handled_by}`
                              : 'Pending Return · Tap Take RTV to claim'}
                          </Text>
                        }
                        footerActions={
                          <>
                            <Group gap="xs">
                              <Button
                                size="compact-xs"
                                variant="subtle"
                                color="gray"
                                onClick={() => setSelectedMapReturn(null)}
                              >
                                Close
                              </Button>
                              {isOut && !isDispatched && isMine && (
                                <Button
                                  size="compact-xs"
                                  variant="subtle"
                                  color="red"
                                  loading={submitting}
                                  onClick={() =>
                                    setConfirmSlide({ kind: 'return-rtv', returnOrder: ro })
                                  }
                                >
                                  Return RTV
                                </Button>
                              )}
                            </Group>
                            <Group gap="xs">
                              {isDispatched ? (
                                <Button
                                  size="compact-xs"
                                  color="hsgGreen"
                                  disabled={!isMine}
                                  onClick={() =>
                                    navigate({ view: 'collect-detail', docNumber: ro.doc_number })
                                  }
                                >
                                  Collect Goods
                                </Button>
                              ) : !isOut && !jobOn ? (
                                <Button
                                  size="compact-xs"
                                  color="hsgGreen"
                                  loading={submitting}
                                  onClick={() =>
                                    setConfirmSlide({ kind: 'take-rtv', returnOrder: ro })
                                  }
                                >
                                  Take RTV
                                </Button>
                              ) : null}
                            </Group>
                          </>
                        }
                      />
                    );
                  })()
                ) : (
                  (() => {
                    const myTakenReturns = returnsData.in_progress.filter(
                      (r) => !r.last_handled_by || r.last_handled_by === actorName
                    );
                    const hasInHand = myLoadedOrders.length > 0 || myTakenReturns.length > 0;
                    const unmappedDeliveries = [...data.in_progress, ...data.pending].filter(
                      (o) => !o.lat && !postalCoords[(o.postal_code || '').trim()]
                    );
                    const unmappedReturns = [
                      ...returnsData.in_progress,
                      ...returnsData.pending,
                    ].filter((r) => !r.lat && !postalCoords[(r.postal_code || '').trim()]);
                    const hasUnmapped =
                      unmappedDeliveries.length > 0 || unmappedReturns.length > 0;
                    return (
                      <Stack gap="xs" p="sm">
                        {!hasInHand ? (
                          <Text size="xs" fw={600} c="dimmed" ta="center">
                            Click a pin mark on the map to view details &amp; Load Goods.
                          </Text>
                        ) : (
                          <>
                            <Text size="xs" fw={700} c="#166534">
                              Jobs in your hand ({myLoadedOrders.length + myTakenReturns.length})
                            </Text>
                            <Stack gap={0} style={{ borderTop: '1px solid #E2E8F0' }}>
                              {myLoadedOrders.map((o) => (
                                <Group
                                  key={o.doc_number}
                                  py={6}
                                  gap="xs"
                                  justify="space-between"
                                  wrap="nowrap"
                                  style={{
                                    borderBottom: '1px solid #F1F5F9',
                                    width: '100%',
                                  }}
                                >
                                  <UnstyledButton
                                    style={{ flex: 1, minWidth: 0, textAlign: 'left' }}
                                    onClick={() => {
                                      setSelectedMapReturn(null);
                                      setSelectedMapOrder(o);
                                    }}
                                  >
                                    <Group gap="xs" wrap="nowrap" miw={0}>
                                      <Text size="xs" fw={800} ff="monospace" c="#166534">
                                        {o.mark}
                                      </Text>
                                      <Text size="xs" fw={600} truncate>
                                        {o.do_number} · {o.location_name || o.chain_name}
                                      </Text>
                                    </Group>
                                  </UnstyledButton>
                                  <Button
                                    size="compact-xs"
                                    variant="light"
                                    color="hsgGreen"
                                    style={{ flexShrink: 0 }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setConfirmSlide({ kind: 'inspect', order: o });
                                    }}
                                  >
                                    Inspect
                                  </Button>
                                </Group>
                              ))}
                              {myTakenReturns.map((r) => (
                                <UnstyledButton
                                  key={r.doc_number}
                                  py={7}
                                  style={{
                                    borderBottom: '1px solid #F1F5F9',
                                    width: '100%',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                  }}
                                  onClick={() => {
                                    setSelectedMapOrder(null);
                                    setSelectedMapReturn(r);
                                  }}
                                >
                                  <Group gap="xs" wrap="nowrap" miw={0}>
                                    <Text size="xs" fw={800} ff="monospace" c="grape.7">
                                      {r.mark}
                                    </Text>
                                    <Text size="xs" fw={600} truncate>
                                      {r.rtv_number} · {r.location_name || r.chain_name}
                                    </Text>
                                  </Group>
                                  <Text fz={11} c="dimmed" style={{ flexShrink: 0 }}>
                                    RTV Paper
                                  </Text>
                                </UnstyledButton>
                              ))}
                            </Stack>
                            <Text size="xs" fw={600} c="orange.8">
                              Don&apos;t forget to bring the paper DO and INV{myTakenReturns.length > 0 ? ' (and RTV)' : ''} before going out.
                            </Text>
                          </>
                        )}
                        {hasUnmapped && (
                          <Stack gap={0} mt="xs" style={{ borderTop: '1px solid #E2E8F0' }}>
                            <Text size="11px" fw={700} c="dimmed" py={6}>
                              Stops without map coordinates
                            </Text>
                            {unmappedDeliveries.map((o) => (
                              <UnstyledButton
                                key={o.doc_number}
                                py={8}
                                style={{
                                  borderBottom: '1px solid #F1F5F9',
                                  width: '100%',
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                }}
                                onClick={() => {
                                  setSelectedMapReturn(null);
                                  setSelectedMapOrder(o);
                                }}
                              >
                                <Group gap="xs" wrap="nowrap">
                                  <Text size="xs" fw={800} ff="monospace" c="orange.8">
                                    {o.mark}
                                  </Text>
                                  <Text size="xs" fw={600} truncate>
                                    {o.chain_name || o.buyer_name} — {o.location_name || o.do_number}
                                  </Text>
                                </Group>
                                <Text fz={11} c="dimmed">
                                  Delivery
                                </Text>
                              </UnstyledButton>
                            ))}
                            {unmappedReturns.map((r) => (
                              <UnstyledButton
                                key={r.doc_number}
                                py={8}
                                style={{
                                  borderBottom: '1px solid #F1F5F9',
                                  width: '100%',
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                }}
                                onClick={() => {
                                  setSelectedMapOrder(null);
                                  setSelectedMapReturn(r);
                                }}
                              >
                                <Group gap="xs" wrap="nowrap">
                                  <Text size="xs" fw={800} ff="monospace" c="grape.7">
                                    {r.mark}
                                  </Text>
                                  <Text size="xs" fw={600} truncate>
                                    {r.chain_name || r.buyer_name} — {r.location_name || r.rtv_number}
                                  </Text>
                                </Group>
                                <Text fz={11} c="dimmed">
                                  Return
                                </Text>
                              </UnstyledButton>
                            ))}
                          </Stack>
                        )}
                      </Stack>
                    );
                  })()
                )}
              </Box>
            )}
            {!isMapFullscreen &&
              !jobOn &&
              !selectedMapOrder &&
              !selectedMapReturn &&
              (myLoadedOrders.length > 0 ||
                returnsData.in_progress.some(
                  (r) => !r.last_handled_by || r.last_handled_by === actorName
                )) && (
                <Box
                  px="md"
                  py="xs"
                  bg="white"
                  style={{ borderTop: '1px solid #E2E8F0', flexShrink: 0 }}
                >
                  <SlideToConfirmButton
                    label="Slide to Start Job"
                    loading={submitting}
                    disabled={submitting}
                    onConfirm={async () => {
                      setSubmitting(true);
                      try {
                        await setDriverJobActive(actorName, true);
                        setJobOn(true);
                        setIsMapFullscreen(false);
                        setIsMapCollapsed(true);
                        setSelectedMapOrder(null);
                        setSelectedMapReturn(null);
                        await loadOrders();
                      } catch (err) {
                        notifications.show({
                          color: 'red',
                          title: 'Start Job Failed',
                          message: err instanceof Error ? err.message : 'Failed to start job',
                        });
                      } finally {
                        setSubmitting(false);
                      }
                    }}
                  />
                </Box>
              )}

            {jobOn &&
              !isMapFullscreen &&
              (() => {
                const arrivedOrd = timelineOrders.find((o) => o.driver_phase === 'arrived') || null;
                return (
                  <Box
                    bg="white"
                    style={{
                      borderTop: arrivedOrd ? '1px solid #E2E8F0' : 'none',
                      flexShrink: 0,
                      overflow: 'hidden',
                      maxHeight: arrivedOrd ? 180 : 0,
                      opacity: arrivedOrd ? 1 : 0,
                      pointerEvents: arrivedOrd ? 'auto' : 'none',
                      transition: 'opacity 240ms ease-in-out, max-height 240ms ease-in-out',
                    }}
                  >
                    {arrivedOrd && (
                      <Stack gap="xs" px="md" py="sm">
                        <SlideToConfirmButton
                          label="Process Deliver Goods"
                          direction="ltr"
                          color="#166534"
                          disabled={submitting}
                          onConfirm={() => openDeliverPage(arrivedOrd)}
                        />
                        <SlideToConfirmButton
                          label="Cancel This Delivery"
                          direction="rtl"
                          color="#DC2626"
                          disabled={submitting}
                          onConfirm={() => {
                            setCancelReasonText('');
                            setCancelReasonModal(arrivedOrd);
                          }}
                        />
                      </Stack>
                    )}
                  </Box>
                );
              })()}
          </>
        </Box>

        {route.view === 'collect' || route.view === 'collect-detail' ? (
          <CollectReturnView
            returnsData={returnsData}
            loading={loading}
            actorName={actorName}
            jobOn={jobOn}
            activeDocNumber={route.view === 'collect-detail' ? route.docNumber : null}
            onOpenDetail={(docNumber) => navigate({ view: 'collect-detail', docNumber })}
            onCloseDetail={() => navigate({ view: 'collect' })}
            onReload={loadOrders}
          />
        ) : route.view === 'map' && inspectMapOrder ? (
          <DriverInspectOrderView
            order={inspectMapOrder}
            readiness={getReadinessInfo(inspectMapOrder)}
            onClose={() => setInspectMapOrder(null)}
          />
        ) : route.view === 'map' ? null : loading ? (
          <Center h="100%">
            <Loader size="sm" color="hsgGreen" />
          </Center>
        ) : route.view === 'tiktok-recovery' ? (
          pendingTiktokRecovery.length === 0 ? (
            <Center h="100%" p="xl">
              <Text size="xs" c="dimmed">
                No pending TikTok recovery jobs.
              </Text>
            </Center>
          ) : (
            <Stack gap={0}>
              {pendingTiktokRecovery.map((job) => (
                <Box
                  key={`${job.order_id}-${job.id}`}
                  px="md"
                  py="sm"
                  style={{ borderBottom: '1px solid #E2E8F0' }}
                >
                  <Group justify="space-between" wrap="nowrap" mb={2}>
                    <Text size="xs" fw={800} c="dark">
                      {job.id}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {job.shop_name || 'TikTok'}
                    </Text>
                  </Group>
                  <Text size="xs" c="dimmed">
                    Order: {job.order_id}
                  </Text>
                  <Text size="xs" fw={700} mt={4}>
                    {job.recipient_name}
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
                </Box>
              ))}
            </Stack>
          )
        ) : route.view === 'plan-route' ? (
          <PlanRouteView
            allOrders={[...myLoadedOrders, ...data.pending, ...(data.not_ready || [])]}
            postalCoords={postalCoords}
            userCoords={driverCoords}
          />
        ) : route.view === 'complete' ? (
          completeGroups.length === 0 ? (
            <Center h="100%" p="xl">
              <Text size="xs" c="dimmed">
                No completed deliveries in the last 14 days.
              </Text>
            </Center>
          ) : (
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
                      compactActions={
                        <>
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
          )
        ) : visibleDeliverList.length === 0 ? (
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
        ) : (
          <Stack gap="sm" p="sm">
            {visibleDeliverList.map((ord) => {
              const isOut =
                ord.fulfillment_status === 'Loaded' ||
                ord.fulfillment_status === 'Out for Delivery';
              const isDispatched = ord.fulfillment_status === 'Out for Delivery';
              const isReadyToLoad = ord.fulfillment_status === 'Ready to Delivery';
              const isMine = !ord.last_handled_by || ord.last_handled_by === actorName;
              const relTime = getRelativeTime(ord.updated_at || ord.create_date);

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
                  fullAddress
                  copyAddressText={formatDriverCopyAddress(ord)}
                  subMeta={`${ord.zone} · Delivery ${formatDMY(ord.delivery_date)} · ${formatDriverCopyAddress(ord)}`}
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
                      {!isOut && !isReadyToLoad && (
                        <Text size="11px" fw={600} c="dimmed">
                          Pending Pick · Waiting for Picker
                        </Text>
                      )}
                      {isOut && (
                        <Text size="11px" fw={600} c={isMine ? '#166534' : 'orange.8'}>
                          {isMine
                            ? isDispatched
                              ? 'Out for Delivery'
                              : 'Loaded · In Vehicle'
                            : `Loaded by ${ord.last_handled_by}`}
                        </Text>
                      )}
                    </>
                  }
                  footerActions={
                    <>
                      <Group gap="xs">
                        {isOut && !isDispatched && isMine && (
                          <Button
                            size="compact-xs"
                            variant="subtle"
                            color="gray"
                            leftSection={<IconArrowBackUp size={13} />}
                            loading={submitting}
                            onClick={() => setConfirmSlide({ kind: 'unload', order: ord })}
                          >
                            Unload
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
                        {isDispatched && (
                          <Button
                            size="compact-xs"
                            variant="light"
                            color="hsgGreen"
                            leftSection={<IconNavigation size={13} />}
                            onClick={() => openGoogleMaps(ord, postalCoords)}
                          >
                            Navigate
                          </Button>
                        )}
                        {isDispatched ? (
                          <Button
                            size="compact-xs"
                            color="hsgGreen"
                            disabled={!isMine}
                            onClick={() => navigate({ view: 'map' })}
                          >
                            Go to Route Map
                          </Button>
                        ) : !isOut && !jobOn && isReadyToLoad ? (
                          <Button
                            size="compact-xs"
                            color="hsgGreen"
                            loading={submitting}
                            onClick={() => setConfirmSlide({ kind: 'load', order: ord })}
                          >
                            Load Goods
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
      </Box>

      <Footer showWelcome={false} showLogout={false} compact />

      <AppDrawer
        opened={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        exitLabel="Exit Driver App"
        onExit={() => {
          onBack();
        }}
        items={[
          {
            id: 'map',
            label: 'Route Map',
            active: route.view === 'map',
            icon: <IconMapPin size={20} color={route.view === 'map' ? '#166534' : '#475569'} />,
            onClick: () => navigate({ view: 'map' }),
          },
          {
            id: 'deliver-order',
            label: 'Deliver Order',
            active: route.view === 'deliver-order',
            icon: (
              <IconTruck
                size={20}
                color={route.view === 'deliver-order' ? '#166534' : '#475569'}
              />
            ),
            onClick: () => navigate({ view: 'deliver-order' }),
          },
          {
            id: 'collect',
            label: 'Collect Return',
            active: route.view === 'collect' || route.view === 'collect-detail',
            icon: (
              <IconArrowBackUp
                size={20}
                color={
                  route.view === 'collect' || route.view === 'collect-detail'
                    ? '#166534'
                    : '#475569'
                }
              />
            ),
            onClick: () => navigate({ view: 'collect' }),
          },
          {
            id: 'complete',
            label: 'Complete',
            active: route.view === 'complete',
            icon: (
              <IconChecklist size={20} color={route.view === 'complete' ? '#166534' : '#475569'} />
            ),
            onClick: () => navigate({ view: 'complete' }),
          },
          {
            id: 'plan-route',
            label: 'Plan Route',
            active: route.view === 'plan-route',
            icon: (
              <IconNavigation size={20} color={route.view === 'plan-route' ? '#166534' : '#475569'} />
            ),
            onClick: () => navigate({ view: 'plan-route' }),
          },
          ...(pendingTiktokRecovery.length > 0
            ? [
                {
                  id: 'tiktok-recovery',
                  label: 'TikTok Recovery',
                  active: route.view === 'tiktok-recovery',
                  icon: (
                    <IconTruck
                      size={20}
                      color={route.view === 'tiktok-recovery' ? '#166534' : '#475569'}
                    />
                  ),
                  onClick: () => navigate({ view: 'tiktok-recovery' }),
                },
              ]
            : []),
        ]}
      />

      {/* Start Delivery Confirmation Modal */}
      <Modal
        opened={startConfirmOpen}
        onClose={() => setStartConfirmOpen(false)}
        title="Start Delivery?"
        size="xs"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Confirm all {myLoadedOrders.length} loaded order(s) are on your vehicle and start
            Route Timeline?
          </Text>
          <Group justify="flex-end">
            <Button variant="default" size="xs" onClick={() => setStartConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              color="hsgGreen"
              size="xs"
              loading={submitting}
              onClick={async () => {
                setSubmitting(true);
                try {
                  await setDriverJobActive(actorName, true);
                  setJobOn(true);
                  setIsMapFullscreen(false);
                  setIsMapCollapsed(true);
                  setSelectedMapOrder(null);
                  setSelectedMapReturn(null);
                  setStartConfirmOpen(false);
                  await loadOrders();
                } catch (err) {
                  notifications.show({
                    color: 'red',
                    title: 'Start Job Failed',
                    message: err instanceof Error ? err.message : 'Failed to start job',
                  });
                } finally {
                  setSubmitting(false);
                }
              }}
            >
              Start Delivery
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Cancel Delivery Reason Modal */}
      <Modal
        opened={Boolean(cancelReasonModal)}
        onClose={() => {
          setCancelReasonModal(null);
          setCancelReasonText('');
        }}
        title={`Cancel Delivery — ${cancelReasonModal?.do_number || ''}`}
        size="sm"
        centered
      >
        {cancelReasonModal && (
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              Select a reason or write your own. This order will stay Out for Delivery so you can
              re-attempt later, and the reason will be saved in driver logs.
            </Text>
            <Group gap={6}>
              {CANCEL_DELIVERY_REASONS.map((preset) => {
                const isSelected = cancelReasonText.trim() === preset;
                return (
                  <Button
                    key={preset}
                    size="compact-xs"
                    variant={isSelected ? 'filled' : 'default'}
                    color={isSelected ? 'red' : undefined}
                    onClick={() => setCancelReasonText(preset)}
                  >
                    {preset}
                  </Button>
                );
              })}
            </Group>
            <Textarea
              label="Reason"
              placeholder="Enter reason for cancelling this delivery..."
              minRows={2}
              autosize
              value={cancelReasonText}
              onChange={(e) => setCancelReasonText(e.currentTarget.value)}
            />
            <Group justify="flex-end" gap="xs">
              <Button
                variant="default"
                size="xs"
                onClick={() => {
                  setCancelReasonModal(null);
                  setCancelReasonText('');
                }}
              >
                Back
              </Button>
              <Button
                color="red"
                size="xs"
                disabled={!cancelReasonText.trim() || submitting}
                loading={submitting}
                onClick={async () => {
                  const target = cancelReasonModal;
                  const reason = cancelReasonText.trim();
                  if (!target || !reason) return;
                  setCancelReasonModal(null);
                  setCancelReasonText('');
                  await handleDriverPhase(target, null, reason);
                  notifications.show({
                    color: 'orange',
                    title: 'Delivery Cancelled',
                    message: `${target.do_number} kept Out for Delivery — reason logged.`,
                  });
                }}
              >
                Confirm Cancel
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Logs Modal */}
      <Modal
        opened={Boolean(logsOrder)}
        onClose={() => setLogsOrder(null)}
        title={`Logs — ${logsOrder?.do_number || ''}`}
        size="md"
        centered
      >
        {logsOrder && (
          <ScrollArea h={340}>
            <Stack gap="xs">
              {(logsOrder.logs || []).length === 0 ? (
                <Text size="xs" c="dimmed" ta="center" py="lg">
                  No logs recorded.
                </Text>
              ) : (
                [...(logsOrder.logs || [])].reverse().map((log, i) => (
                  <Paper key={i} withBorder p="xs" radius="sm">
                    <Group justify="space-between" mb={2}>
                      <Text size="xs" fw={700} c="dark">
                        {log.action}
                      </Text>
                      <Text size="10px" c="dimmed">
                        {formatDMY(log.timestamp)} {formatHM(log.timestamp)}
                      </Text>
                    </Group>
                    <Text size="11px" c="dimmed">
                      By: {log.actionBy} {log.remark ? `· ${log.remark}` : ''}
                    </Text>
                    {log.photoUrl && (
                      <Button
                        mt={6}
                        size="compact-xs"
                        variant="light"
                        color="hsgGreen"
                        leftSection={<IconPhoto size={12} />}
                        onClick={() => openProofPreview(log.photoUrl!)}
                      >
                        View Photo
                      </Button>
                    )}
                  </Paper>
                ))
              )}
            </Stack>
          </ScrollArea>
        )}
      </Modal>

      {/* WhatsApp Share Modal */}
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

      {confirmSlideOverlay}
      {deliverPageOverlay}
      {lightboxModal}
    </Box>
  );
};

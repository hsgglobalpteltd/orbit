import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ActionIcon,
  Box,
  Button,
  Checkbox,
  Divider,
  Group,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Text,
  UnstyledButton,
} from '@mantine/core';
import {
  IconBrandWhatsapp,
  IconChevronDown,
  IconChevronUp,
  IconEye,
  IconMaximize,
  IconMinimize,
  IconNavigation,
} from '@tabler/icons-react';
import { fetchDriverRoadRoutes, type DriverOrder, type DriverRouteLeg } from './api';

const PLAN_STORAGE_KEY = 'oa_driver_plan_route_v1';
const WAREHOUSE_COORDS: [number, number] = [1.3237245661879422, 103.89729355350018];

interface SavedPlanState {
  selectedDocs: string[];
  customOrderDocs: string[];
  startMode: 'warehouse' | 'current';
  goOutTime: string; // HH:MM
  stopDurations: Record<string, number>; // minutes, default 30
  stopDeadlines: Record<string, string>; // HH:MM
}

function hmToMinutes(hm: string): number {
  const [hStr, mStr] = (hm || '').split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 9 * 60;
  return h * 60 + m;
}

function minutesToDisplay(totalMins: number): string {
  const wrapped = ((Math.round(totalMins) % 1440) + 1440) % 1440;
  const h24 = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
}

const TIME_OPTIONS: Array<{ value: string; label: string }> = (() => {
  const opts: Array<{ value: string; label: string }> = [];
  for (let h = 6; h <= 21; h++) {
    for (const m of [0, 30]) {
      const val = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      opts.push({ value: val, label: minutesToDisplay(h * 60 + m) });
    }
  }
  return opts;
})();

function loadSavedPlan(): SavedPlanState {
  try {
    const raw = localStorage.getItem(PLAN_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedPlanState>;
      const selectedDocs = Array.isArray(parsed.selectedDocs) ? parsed.selectedDocs : [];
      const customOrderDocs = Array.isArray(parsed.customOrderDocs)
        ? parsed.customOrderDocs
        : selectedDocs;
      return {
        selectedDocs,
        customOrderDocs,
        startMode: parsed.startMode === 'current' ? 'current' : 'warehouse',
        goOutTime:
          typeof parsed.goOutTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.goOutTime)
            ? parsed.goOutTime
            : '09:00',
        stopDurations:
          parsed.stopDurations && typeof parsed.stopDurations === 'object'
            ? parsed.stopDurations
            : {},
        stopDeadlines:
          parsed.stopDeadlines && typeof parsed.stopDeadlines === 'object'
            ? parsed.stopDeadlines
            : {},
      };
    }
  } catch {
    // Ignore corrupt localStorage
  }
  return {
    selectedDocs: [],
    customOrderDocs: [],
    startMode: 'warehouse',
    goOutTime: '09:00',
    stopDurations: {},
    stopDeadlines: {},
  };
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

function getOrderCoords(
  ord: DriverOrder,
  postalCoords: Record<string, { lat: number; lng: number }>
): [number, number] {
  if (ord.lat !== null && ord.lng !== null) return [ord.lat, ord.lng];
  const cached = postalCoords[(ord.postal_code || '').trim()];
  if (cached) return [cached.lat, cached.lng];
  return WAREHOUSE_COORDS;
}

function sortNearest(
  start: [number, number],
  orders: DriverOrder[],
  postalCoords: Record<string, { lat: number; lng: number }>
): DriverOrder[] {
  const remaining = [...orders];
  const sorted: DriverOrder[] = [];
  let curr = start;
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const c = getOrderCoords(remaining[i], postalCoords);
      const d = calculateDistanceKm(curr[0], curr[1], c[0], c[1]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const [picked] = remaining.splice(bestIdx, 1);
    sorted.push(picked);
    curr = getOrderCoords(picked, postalCoords);
  }
  return sorted;
}

export function getReadinessInfo(ord: DriverOrder): {
  label: string;
  color: string;
  mantineColor: 'blue' | 'green' | 'gray';
} {
  const st = String(ord.fulfillment_status || '').trim();
  if (st === 'Loaded' || st === 'Out for Delivery') {
    return { label: 'Already loaded to your vehicle', color: '#2563eb', mantineColor: 'blue' };
  }
  if (st === 'Ready to Delivery') {
    return { label: 'Already picked & ready to load', color: '#16a34a', mantineColor: 'green' };
  }
  return { label: 'Not picked yet — waiting for picker', color: '#94a3b8', mantineColor: 'gray' };
}

export interface PlanRouteViewProps {
  allOrders: DriverOrder[];
  postalCoords: Record<string, { lat: number; lng: number }>;
  userCoords: [number, number] | null;
}

export const PlanRouteView: React.FC<PlanRouteViewProps> = ({
  allOrders,
  postalCoords,
  userCoords,
}) => {
  const [plan, setPlan] = useState<SavedPlanState>(() => loadSavedPlan());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inspectOrder, setInspectOrder] = useState<DriverOrder | null>(null);
  const [adjustOrder, setAdjustOrder] = useState<DriverOrder | null>(null);
  const [isMapFullscreen, setIsMapFullscreen] = useState(false);
  const [isMapCollapsed, setIsMapCollapsed] = useState(false);
  const [routeLegs, setRouteLegs] = useState<Array<DriverRouteLeg | null>>([]);
  const [loadingRoutes, setLoadingRoutes] = useState(false);

  // Drag & move animation state
  const [draggingDoc, setDraggingDoc] = useState<string | null>(null);
  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [movedDoc, setMovedDoc] = useState<string | null>(null);
  const dragStartYRef = useRef(0);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const prevTopsRef = useRef<Record<string, number>>({});

  const mapContainerRef = useRef<HTMLDivElement>(null);
  const leafletMapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(PLAN_STORAGE_KEY, JSON.stringify(plan));
    } catch {
      // Ignore storage errors
    }
  }, [plan]);

  const startPoint: [number, number] = useMemo(
    () => (plan.startMode === 'current' && userCoords ? userCoords : WAREHOUSE_COORDS),
    [plan.startMode, userCoords]
  );

  const selectedOrdersMap = useMemo(() => {
    const map = new Map<string, DriverOrder>();
    const set = new Set(plan.selectedDocs);
    for (const o of allOrders) {
      if (set.has(o.doc_number)) map.set(o.doc_number, o);
    }
    return map;
  }, [allOrders, plan.selectedDocs]);

  const baseOrderedStops = useMemo(() => {
    const ordered: DriverOrder[] = [];
    const seen = new Set<string>();
    for (const doc of plan.customOrderDocs) {
      const ord = selectedOrdersMap.get(doc);
      if (ord && !seen.has(doc)) {
        ordered.push(ord);
        seen.add(doc);
      }
    }
    const remaining: DriverOrder[] = [];
    for (const ord of selectedOrdersMap.values()) {
      if (!seen.has(ord.doc_number)) remaining.push(ord);
    }
    if (remaining.length > 0) {
      const lastCoord =
        ordered.length > 0
          ? getOrderCoords(ordered[ordered.length - 1], postalCoords)
          : startPoint;
      ordered.push(...sortNearest(lastCoord, remaining, postalCoords));
    }
    return ordered;
  }, [selectedOrdersMap, plan.customOrderDocs, startPoint, postalCoords]);

  const { activeStops, lateStops } = useMemo(() => {
    if (baseOrderedStops.length === 0) {
      return { activeStops: [] as DriverOrder[], lateStops: [] as DriverOrder[] };
    }
    const list = [...baseOrderedStops];
    const goOutMins = hmToMinutes(plan.goOutTime);

    const estimateDriveMins = (from: [number, number], to: [number, number]) => {
      const km = calculateDistanceKm(from[0], from[1], to[0], to[1]);
      return Math.max(5, Math.round((km / 35) * 60) + 3);
    };

    const computeArrivals = (stops: DriverOrder[]) => {
      let cursor = goOutMins;
      let prevCoord = startPoint;
      return stops.map((s) => {
        const coord = getOrderCoords(s, postalCoords);
        const driveMins = estimateDriveMins(prevCoord, coord);
        const arrival = cursor + driveMins;
        const stopDur = plan.stopDurations[s.doc_number] ?? 30;
        cursor = arrival + stopDur;
        prevCoord = coord;
        return arrival;
      });
    };

    // If a stop with a deadline arrives too late, move the preceding non-deadline stop AFTER it
    let guard = 0;
    while (guard++ < 40) {
      const arrivals = computeArrivals(list);
      let violatedIdx = -1;
      for (let i = 0; i < list.length; i++) {
        const dl = plan.stopDeadlines[list[i].doc_number];
        if (dl && /^\d{2}:\d{2}$/.test(dl) && arrivals[i] > hmToMinutes(dl)) {
          violatedIdx = i;
          break;
        }
      }
      if (violatedIdx <= 0) break;

      // Find nearest preceding stop without a deadline (or earlier deadline) to move after violatedIdx
      let moveIdx = -1;
      for (let j = violatedIdx - 1; j >= 0; j--) {
        if (!plan.stopDeadlines[list[j].doc_number]) {
          moveIdx = j;
          break;
        }
      }
      if (moveIdx === -1) break;
      const [moved] = list.splice(moveIdx, 1);
      // After splicing moveIdx (< violatedIdx), violatedIdx is now at violatedIdx - 1; place moved right after it
      list.splice(violatedIdx, 0, moved);
    }

    const finalArrivals = computeArrivals(list);
    const late = list.filter((s, i) => {
      const dl = plan.stopDeadlines[s.doc_number];
      return Boolean(dl && /^\d{2}:\d{2}$/.test(dl) && finalArrivals[i] > hmToMinutes(dl));
    });

    return { activeStops: list, lateStops: late };
  }, [
    baseOrderedStops,
    plan.goOutTime,
    plan.stopDurations,
    plan.stopDeadlines,
    startPoint,
    postalCoords,
  ]);

  useEffect(() => {
    let cancelled = false;
    if (activeStops.length === 0) {
      setRouteLegs([]);
      return;
    }
    const legs: Array<{ start: { lat: number; lng: number }; end: { lat: number; lng: number } }> =
      [];
    let prev = { lat: startPoint[0], lng: startPoint[1] };
    for (const s of activeStops) {
      const [lat, lng] = getOrderCoords(s, postalCoords);
      legs.push({ start: prev, end: { lat, lng } });
      prev = { lat, lng };
    }
    setLoadingRoutes(true);
    fetchDriverRoadRoutes(legs)
      .then((res) => {
        if (!cancelled) setRouteLegs(res || []);
      })
      .catch(() => {
        if (!cancelled) setRouteLegs([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingRoutes(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeStops, startPoint, postalCoords]);

  const timeline = useMemo(() => {
    const goOutMins = hmToMinutes(plan.goOutTime);
    let cursor = goOutMins;
    let prevCoord = startPoint;
    return activeStops.map((ord, idx) => {
      const coord = getOrderCoords(ord, postalCoords);
      const leg = routeLegs[idx];
      const fallbackKm = calculateDistanceKm(prevCoord[0], prevCoord[1], coord[0], coord[1]);
      const driveMins =
        leg && leg.duration_min > 0
          ? Math.max(1, Math.round(leg.duration_min))
          : Math.max(5, Math.round((fallbackKm / 35) * 60) + 3);
      const distanceKm =
        leg && leg.distance_km > 0 ? leg.distance_km : Number(fallbackKm.toFixed(1));
      const arrivalMins = cursor + driveMins;
      const stopMins = plan.stopDurations[ord.doc_number] ?? 30;
      const departMins = arrivalMins + stopMins;
      cursor = departMins;
      prevCoord = coord;
      return {
        ord,
        driveMins,
        distanceKm,
        arrivalMins,
        stopMins,
        departMins,
      };
    });
  }, [activeStops, routeLegs, plan.goOutTime, plan.stopDurations, startPoint, postalCoords]);

  const endMins =
    timeline.length > 0 ? timeline[timeline.length - 1].departMins : hmToMinutes(plan.goOutTime);

  // Initialize Leaflet Map with Google Street Map tiles (same look as Route Maps)
  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (!leafletMapRef.current) {
      const map = L.map(mapContainerRef.current, {
        zoomControl: false,
        attributionControl: false,
      }).setView([1.3521, 103.8198], 11);
      L.tileLayer('https://{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', {
        maxZoom: 20,
        subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
      }).addTo(map);
      leafletMapRef.current = map;
    }

    const map = leafletMapRef.current;
    map.eachLayer((layer) => {
      if (!(layer instanceof L.TileLayer)) map.removeLayer(layer);
    });

    const bounds: [number, number][] = [startPoint];
    const startIcon = L.divIcon({
      className: '',
      html: `<div style="width:26px;height:26px;border-radius:50%;background:#1e293b;color:#fff;font-weight:700;font-size:11px;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,0.3);">S</div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
    L.marker(startPoint, { icon: startIcon }).addTo(map);

    const fallbackPoints: [number, number][] = [startPoint];
    activeStops.forEach((ord, idx) => {
      const coord = getOrderCoords(ord, postalCoords);
      bounds.push(coord);
      fallbackPoints.push(coord);
      const leg = routeLegs[idx];
      if (leg?.positions && leg.positions.length > 1) {
        L.polyline(leg.positions, { color: '#166534', weight: 4, opacity: 0.85 }).addTo(map);
      }
      const markerIcon = L.divIcon({
        className: '',
        html: `<div style="width:26px;height:26px;border-radius:50%;background:#166534;color:#fff;font-weight:700;font-size:11px;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 2px 5px rgba(0,0,0,0.3);">${ord.mark || idx + 1}</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      L.marker(coord, { icon: markerIcon }).addTo(map);
    });

    if (
      routeLegs.every((l) => !l?.positions || l.positions.length < 2) &&
      fallbackPoints.length > 1
    ) {
      L.polyline(fallbackPoints, { color: '#166534', weight: 3, dashArray: '6 6' }).addTo(map);
    }

    if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [28, 28], maxZoom: 13 });
    } else {
      map.fitBounds(
        [
          [1.22, 103.6],
          [1.47, 104.04],
        ],
        { padding: [8, 8] }
      );
    }
    window.setTimeout(() => map.invalidateSize(), 150);
  }, [activeStops, routeLegs, startPoint, postalCoords]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      leafletMapRef.current?.invalidateSize();
    }, 240);
    return () => window.clearTimeout(id);
  }, [isMapFullscreen, isMapCollapsed]);

  useEffect(() => {
    return () => {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
      }
    };
  }, []);

  // FLIP physical slide animation whenever stop order changes
  const activeOrderKey = activeStops.map((s) => s.doc_number).join('|');
  useLayoutEffect(() => {
    const prevTops = prevTopsRef.current;
    if (Object.keys(prevTops).length === 0) return;
    prevTopsRef.current = {};

    for (const s of activeStops) {
      const el = rowRefs.current[s.doc_number];
      const oldTop = prevTops[s.doc_number];
      if (!el || oldTop === undefined) continue;
      const newTop = el.getBoundingClientRect().top;
      const deltaY = oldTop - newTop;
      if (Math.abs(deltaY) < 1) continue;

      el.style.transition = 'none';
      el.style.transform = `translateY(${deltaY}px)`;
      void el.offsetHeight; // force reflow
      window.requestAnimationFrame(() => {
        el.style.transition = 'transform 280ms ease-in-out';
        el.style.transform = 'translateY(0)';
      });
    }
  }, [activeOrderKey]);

  const captureRowTops = () => {
    const tops: Record<string, number> = {};
    for (const s of activeStops) {
      const el = rowRefs.current[s.doc_number];
      if (el) tops[s.doc_number] = el.getBoundingClientRect().top;
    }
    prevTopsRef.current = tops;
  };

  const flashMoved = (docNumber: string) => {
    setMovedDoc(docNumber);
    window.setTimeout(() => {
      setMovedDoc((curr) => (curr === docNumber ? null : curr));
    }, 320);
  };

  const moveStop = (docNumber: string, direction: -1 | 1) => {
    const currentDocs = activeStops.map((o) => o.doc_number);
    const idx = currentDocs.indexOf(docNumber);
    const targetIdx = idx + direction;
    if (idx < 0 || targetIdx < 0 || targetIdx >= currentDocs.length) return;
    captureRowTops();
    const next = [...currentDocs];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    setPlan((p) => ({ ...p, customOrderDocs: next }));
    flashMoved(docNumber);
  };

  const swapStops = (docA: string, docB: string) => {
    if (docA === docB) return;
    const currentDocs = activeStops.map((o) => o.doc_number);
    const idxA = currentDocs.indexOf(docA);
    const idxB = currentDocs.indexOf(docB);
    if (idxA < 0 || idxB < 0) return;
    captureRowTops();
    const next = [...currentDocs];
    const [moved] = next.splice(idxA, 1);
    next.splice(idxB, 0, moved);
    setPlan((p) => ({ ...p, customOrderDocs: next }));
  };

  const handleDragStart = (docNumber: string, clientY: number) => {
    setDraggingDoc(docNumber);
    dragStartYRef.current = clientY;
    setDragOffsetY(0);
  };

  const handleDragMove = (clientY: number) => {
    if (!draggingDoc) return;
    const delta = clientY - dragStartYRef.current;
    setDragOffsetY(delta);

    for (const t of timeline) {
      const targetDoc = t.ord.doc_number;
      if (targetDoc === draggingDoc) continue;
      const el = rowRefs.current[targetDoc];
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (clientY >= rect.top && clientY <= rect.bottom) {
        const currentDocs = activeStops.map((o) => o.doc_number);
        const dragIdx = currentDocs.indexOf(draggingDoc);
        const targetIdx = currentDocs.indexOf(targetDoc);
        if ((dragIdx < targetIdx && clientY > midY) || (dragIdx > targetIdx && clientY < midY)) {
          swapStops(draggingDoc, targetDoc);
          dragStartYRef.current = clientY;
          setDragOffsetY(0);
        }
        break;
      }
    }
  };

  const handleDragEnd = () => {
    if (draggingDoc) flashMoved(draggingDoc);
    setDraggingDoc(null);
    setDragOffsetY(0);
  };

  const toggleSelect = (docNumber: string) => {
    setPlan((prev) => {
      const exists = prev.selectedDocs.includes(docNumber);
      const nextDocs = exists
        ? prev.selectedDocs.filter((d) => d !== docNumber)
        : [...prev.selectedDocs, docNumber];
      const nextOrder = exists
        ? prev.customOrderDocs.filter((d) => d !== docNumber)
        : [...prev.customOrderDocs.filter((d) => d !== docNumber), docNumber];
      return {
        ...prev,
        selectedDocs: nextDocs,
        customOrderDocs: nextOrder,
      };
    });
  };

  const handleRecalculateRoute = () => {
    const remaining = [...selectedOrdersMap.values()];
    if (remaining.length === 0) return;
    captureRowTops();

    const estimateDriveMins = (from: [number, number], to: [number, number]) => {
      const km = calculateDistanceKm(from[0], from[1], to[0], to[1]);
      return Math.max(5, Math.round((km / 35) * 60) + 3);
    };

    const sorted: DriverOrder[] = [];
    let currCoord = startPoint;
    let currTime = hmToMinutes(plan.goOutTime);

    while (remaining.length > 0) {
      // Find nearest stop from currCoord
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const c = getOrderCoords(remaining[i], postalCoords);
        const d = calculateDistanceKm(currCoord[0], currCoord[1], c[0], c[1]);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }

      // Check if visiting nearest first would cause any remaining deadline stop to miss its target time
      const deadlineCandidates = remaining
        .map((o, idx) => ({
          o,
          idx,
          dl: plan.stopDeadlines[o.doc_number],
        }))
        .filter((x) => Boolean(x.dl && /^\d{2}:\d{2}$/.test(x.dl)))
        .sort((a, b) => hmToMinutes(a.dl!) - hmToMinutes(b.dl!));

      let pickIdx = bestIdx;
      if (deadlineCandidates.length > 0) {
        const urgent = deadlineCandidates[0];
        if (urgent.idx !== bestIdx) {
          const nearOrder = remaining[bestIdx];
          const nearCoord = getOrderCoords(nearOrder, postalCoords);
          const urgentCoord = getOrderCoords(urgent.o, postalCoords);
          const nearStopDur = plan.stopDurations[nearOrder.doc_number] ?? 30;
          const arriveUrgentAfterNear =
            currTime +
            estimateDriveMins(currCoord, nearCoord) +
            nearStopDur +
            estimateDriveMins(nearCoord, urgentCoord);
          if (arriveUrgentAfterNear > hmToMinutes(urgent.dl!)) {
            pickIdx = urgent.idx;
          }
        }
      }

      const [picked] = remaining.splice(pickIdx, 1);
      const pickedCoord = getOrderCoords(picked, postalCoords);
      const driveMins = estimateDriveMins(currCoord, pickedCoord);
      const stopDur = plan.stopDurations[picked.doc_number] ?? 30;
      currTime = currTime + driveMins + stopDur;
      currCoord = pickedCoord;
      sorted.push(picked);
    }

    setPlan((p) => ({
      ...p,
      customOrderDocs: sorted.map((o) => o.doc_number),
    }));
  };

  const adjustStopDuration = (docNumber: string, delta: number) => {
    setPlan((prev) => {
      const curr = prev.stopDurations[docNumber] ?? 30;
      const next = Math.max(0, curr + delta);
      return {
        ...prev,
        stopDurations: { ...prev.stopDurations, [docNumber]: next },
      };
    });
  };

  const handleShareWhatsApp = () => {
    if (timeline.length === 0) return;
    const lines: string[] = [
      `*Route Plan* (${minutesToDisplay(hmToMinutes(plan.goOutTime))} → ${minutesToDisplay(endMins)})`,
      ``,
    ];
    timeline.forEach((t, idx) => {
      const rawName = [t.ord.chain_name || t.ord.buyer_name, t.ord.location_name]
        .filter(Boolean)
        .join(' - ');
      const clipped = rawName.length > 28 ? `${rawName.slice(0, 26).trim()}...` : rawName;
      lines.push(`[${t.ord.mark || idx + 1}] | ${clipped}`);
    });
    const text = lines.join('\n');
    try {
      void navigator.clipboard?.writeText(text);
    } catch {
      // Ignore clipboard failure
    }
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  };

  return (
    <Box h="100%" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {inspectOrder && (
        <Box
          h="100%"
          bg="#ffffff"
          style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        >
          <Group
            justify="space-between"
            align="center"
            wrap="nowrap"
            px="md"
            py="sm"
            style={{ flexShrink: 0, borderBottom: '1px solid #e2e8f0' }}
          >
            <Group gap="xs" wrap="nowrap" miw={0} flex={1}>
              <Box
                w={26}
                h={26}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: `1.5px solid ${getReadinessInfo(inspectOrder).color}`,
                  borderRadius: 4,
                  color: getReadinessInfo(inspectOrder).color,
                  fontWeight: 800,
                  fontSize: 13,
                  flexShrink: 0,
                }}
              >
                {inspectOrder.mark || '-'}
              </Box>
              <Text size="sm" fw={700} truncate>
                {inspectOrder.do_number || inspectOrder.doc_number}
              </Text>
            </Group>
            <Button
              size="xs"
              color="hsgGreen"
              style={{ flexShrink: 0 }}
              onClick={() => {
                if (!plan.selectedDocs.includes(inspectOrder.doc_number)) {
                  toggleSelect(inspectOrder.doc_number);
                }
                setInspectOrder(null);
              }}
            >
              {plan.selectedDocs.includes(inspectOrder.doc_number)
                ? 'Already in Plan'
                : 'Add to Plan'}
            </Button>
          </Group>

          <ScrollArea flex={1} mih={0} px="md" py="sm">
            <Stack gap="xs">
              <Text size="sm" fw={700} style={{ color: getReadinessInfo(inspectOrder).color }}>
                {getReadinessInfo(inspectOrder).label}
              </Text>
              <Text size="xs" fw={600}>
                {inspectOrder.chain_name || inspectOrder.buyer_name} — {inspectOrder.location_name}
              </Text>
              <Text size="xs" c="dimmed">
                {inspectOrder.delivery_address} {inspectOrder.postal_code}
              </Text>
              <Divider />
              <Text size="xs" fw={700}>
                Items ({inspectOrder.items.length})
              </Text>
              <Stack gap={6}>
                {inspectOrder.items.map((it, i) => (
                  <Box
                    key={`${it.sku}-${i}`}
                    pb={6}
                    style={{ borderBottom: '1px solid #f1f5f9' }}
                  >
                    <Group justify="space-between" align="center" wrap="nowrap" gap="xs">
                      <Text size="xs" fw={600} truncate style={{ minWidth: 0, flex: 1 }}>
                        {it.sku} — {String(it.product_name || '').toUpperCase()}
                      </Text>
                      <Text
                        size="xs"
                        fw={700}
                        style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}
                      >
                        {it.qty}
                      </Text>
                    </Group>
                    {it.remark && (
                      <Text size="11px" c="dimmed" truncate>
                        {it.remark}
                      </Text>
                    )}
                  </Box>
                ))}
              </Stack>
            </Stack>
          </ScrollArea>

          <Box p="sm" style={{ flexShrink: 0, borderTop: '1px solid #e2e8f0' }}>
            <Button
              size="md"
              fullWidth
              variant="default"
              onClick={() => setInspectOrder(null)}
            >
              Close
            </Button>
          </Box>
        </Box>
      )}

      {adjustOrder && (
        <Box
          h="100%"
          bg="#ffffff"
          style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        >
          <Group
            justify="space-between"
            align="center"
            wrap="nowrap"
            px="md"
            py="sm"
            style={{ flexShrink: 0, borderBottom: '1px solid #e2e8f0' }}
          >
            <Group gap="xs" wrap="nowrap" miw={0} flex={1}>
              <Box
                w={26}
                h={26}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: `1.5px solid ${getReadinessInfo(adjustOrder).color}`,
                  borderRadius: 4,
                  color: getReadinessInfo(adjustOrder).color,
                  fontWeight: 800,
                  fontSize: 13,
                  flexShrink: 0,
                }}
              >
                {adjustOrder.mark || '-'}
              </Box>
              <Text size="sm" fw={700} truncate>
                {adjustOrder.do_number || adjustOrder.doc_number}
              </Text>
            </Group>
          </Group>

          <ScrollArea flex={1} mih={0} px="md" py="md">
            <Stack gap="lg">
              <Box>
                <Text size="sm" fw={700}>
                  {adjustOrder.chain_name || adjustOrder.buyer_name} —{' '}
                  {adjustOrder.location_name || '-'}
                </Text>
                <Text size="xs" c="dimmed" mt={2}>
                  {adjustOrder.delivery_address} {adjustOrder.postal_code}
                </Text>
              </Box>

              <Divider />

              <Box>
                <Text size="sm" fw={700} mb="xs">
                  Stop Duration
                </Text>
                <Group gap="sm" wrap="nowrap">
                  <Button
                    size="md"
                    flex={1}
                    variant="default"
                    onClick={() => adjustStopDuration(adjustOrder.doc_number, -15)}
                  >
                    -15m
                  </Button>
                  <Text
                    size="xl"
                    fw={800}
                    w={84}
                    ta="center"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {plan.stopDurations[adjustOrder.doc_number] ?? 30}m
                  </Text>
                  <Button
                    size="md"
                    flex={1}
                    variant="default"
                    onClick={() => adjustStopDuration(adjustOrder.doc_number, 15)}
                  >
                    +15m
                  </Button>
                </Group>
              </Box>

              <Select
                label="Must reach before (Optional)"
                placeholder="No deadline"
                clearable
                size="md"
                data={TIME_OPTIONS}
                value={plan.stopDeadlines[adjustOrder.doc_number] || null}
                onChange={(val) => {
                  setPlan((p) => {
                    const nextDl = { ...p.stopDeadlines };
                    if (val) nextDl[adjustOrder.doc_number] = val;
                    else delete nextDl[adjustOrder.doc_number];
                    return { ...p, stopDeadlines: nextDl };
                  });
                }}
              />
            </Stack>
          </ScrollArea>

          <Box p="sm" style={{ flexShrink: 0, borderTop: '1px solid #e2e8f0' }}>
            <Button
              size="md"
              fullWidth
              color="hsgGreen"
              onClick={() => setAdjustOrder(null)}
            >
              Done
            </Button>
          </Box>
        </Box>
      )}

      <Box
        h="100%"
        style={{
          display: inspectOrder || adjustOrder ? 'none' : 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
      {/* Top Map (identical look to Route Maps, supports Fullscreen & Open/Close Map) */}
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
        {!isMapCollapsed && timeline.length > 0 && (
          <Button
            size="xs"
            h={28}
            radius="md"
            variant="default"
            onClick={handleRecalculateRoute}
            style={{
              position: 'absolute',
              top: 10,
              left: '50%',
              transform: 'translateX(-50%)',
              zIndex: 20,
              boxShadow: '0 2px 6px rgba(0,0,0,0.2)',
            }}
          >
            Auto Re-Route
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
            leftSection={isMapCollapsed ? <IconChevronDown size={14} /> : <IconChevronUp size={14} />}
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
              boxShadow: '0 2px 8px rgba(0,0,0,0.18)',
            }}
          >
            {isMapCollapsed ? 'Open Map' : 'Close Map'}
          </Button>
        )}
      </Box>

      {/* Bottom Scrollable Body */}
      {!isMapFullscreen && (
        <Box
          flex={1}
          mih={0}
          style={{ overflowY: 'auto', WebkitOverflowScrolling: 'touch' }}
          onPointerMove={(e) => draggingDoc && handleDragMove(e.clientY)}
          onPointerUp={() => draggingDoc && handleDragEnd()}
          onTouchMove={(e) => {
            if (draggingDoc && e.touches[0]) handleDragMove(e.touches[0].clientY);
          }}
          onTouchEnd={() => draggingDoc && handleDragEnd()}
        >
          <Stack gap={0} pb="xl">
            {/* Collapsible Route Setting (collapsed by default) */}
            <Box style={{ borderBottom: '1px solid #e2e8f0' }}>
              <UnstyledButton w="100%" px="md" py="xs" onClick={() => setSettingsOpen((o) => !o)}>
                <Group justify="space-between" wrap="nowrap">
                  <Box>
                    <Text size="xs" fw={700}>
                      Route Setting
                    </Text>
                    <Text size="11px" c="dimmed">
                      {plan.startMode === 'current' ? 'My Location' : 'Warehouse'} · Start{' '}
                      {minutesToDisplay(hmToMinutes(plan.goOutTime))}
                      {timeline.length > 0 ? ` · End ${minutesToDisplay(endMins)}` : ''}
                    </Text>
                  </Box>
                  {settingsOpen ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
                </Group>
              </UnstyledButton>

              <Box
                style={{
                  maxHeight: settingsOpen ? 200 : 0,
                  overflow: 'hidden',
                  transition: 'max-height 220ms ease',
                }}
              >
                <Stack gap="xs" px="md" pb="sm" pt={4}>
                  <SegmentedControl
                    fullWidth
                    size="xs"
                    value={plan.startMode}
                    onChange={(v) =>
                      setPlan((p) => ({
                        ...p,
                        startMode: v === 'current' ? 'current' : 'warehouse',
                      }))
                    }
                    data={[
                      { label: 'Warehouse', value: 'warehouse' },
                      { label: 'My Location', value: 'current' },
                    ]}
                  />
                  <Select
                    label="Start Job at"
                    size="xs"
                    data={TIME_OPTIONS}
                    value={plan.goOutTime}
                    onChange={(val) => {
                      if (val) setPlan((p) => ({ ...p, goOutTime: val }));
                    }}
                  />
                </Stack>
              </Box>
            </Box>

            {/* Planned Route List with Left Drag Handle & Up/Down Animation */}
            {activeStops.length > 0 && (
              <Box style={{ borderBottom: '1px solid #e2e8f0' }}>
                <Group
                  justify="space-between"
                  px="md"
                  py="xs"
                  style={{ borderBottom: '1px solid #f1f5f9' }}
                >
                  <Group gap={6}>
                    <IconNavigation size={15} color="#166534" />
                    <Text size="xs" fw={700}>
                      Route ({timeline.length} · End {minutesToDisplay(endMins)}
                      {loadingRoutes ? ' · ...' : ''})
                    </Text>
                  </Group>
                  <Group gap={6}>
                    <Button
                      size="compact-xs"
                      variant="light"
                      color="teal"
                      leftSection={<IconBrandWhatsapp size={13} />}
                      onClick={handleShareWhatsApp}
                    >
                      Save Trip List
                    </Button>
                  </Group>
                </Group>

                <Stack gap={0}>
                  {timeline.map((t, idx) => {
                    const readiness = getReadinessInfo(t.ord);
                    const deadline = plan.stopDeadlines[t.ord.doc_number] || '';
                    const isDragging = draggingDoc === t.ord.doc_number;
                    const isMoved = movedDoc === t.ord.doc_number;
                    return (
                      <Box
                        key={t.ord.doc_number}
                        ref={(el) => {
                          rowRefs.current[t.ord.doc_number] = el;
                        }}
                        px="sm"
                        py="sm"
                        style={{
                          position: 'relative',
                          minHeight: 62,
                          zIndex: isDragging ? 20 : 1,
                          borderBottom: '1px solid #f1f5f9',
                          backgroundColor: isDragging
                            ? '#f8fafc'
                            : isMoved
                              ? '#ecfdf5'
                              : '#ffffff',
                          transform: isDragging
                            ? `translateY(${dragOffsetY}px) scale(1.015)`
                            : 'translateY(0) scale(1)',
                          boxShadow: isDragging ? '0 8px 20px rgba(0,0,0,0.12)' : 'none',
                          transition: isDragging
                            ? 'box-shadow 150ms ease'
                            : 'transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1), background-color 320ms ease',
                        }}
                      >
                        <Group justify="space-between" align="center" wrap="nowrap" gap={6}>
                          {/* Left: Drag Handle + Up/Down Sort Buttons */}
                          <Group gap={4} wrap="nowrap" style={{ flexShrink: 0 }}>
                            <Box
                              px={10}
                              py={12}
                              onPointerDown={(e) => {
                                e.preventDefault();
                                handleDragStart(t.ord.doc_number, e.clientY);
                              }}
                              onTouchStart={(e) => {
                                if (e.touches[0]) {
                                  handleDragStart(t.ord.doc_number, e.touches[0].clientY);
                                }
                              }}
                              style={{
                                cursor: 'grab',
                                touchAction: 'none',
                                minWidth: 36,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#64748b',
                              }}
                              aria-label="Drag to reorder"
                            >
                              <svg width="16" height="20" viewBox="0 0 12 16" fill="currentColor">
                                <circle cx="3" cy="3" r="1.4" />
                                <circle cx="9" cy="3" r="1.4" />
                                <circle cx="3" cy="8" r="1.4" />
                                <circle cx="9" cy="8" r="1.4" />
                                <circle cx="3" cy="13" r="1.4" />
                                <circle cx="9" cy="13" r="1.4" />
                              </svg>
                            </Box>
                            <Group gap={4} wrap="nowrap">
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                color="gray"
                                disabled={idx === 0}
                                onClick={() => moveStop(t.ord.doc_number, -1)}
                                aria-label="Move up"
                              >
                                <IconChevronUp size={15} />
                              </ActionIcon>
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                color="gray"
                                disabled={idx === timeline.length - 1}
                                onClick={() => moveStop(t.ord.doc_number, 1)}
                                aria-label="Move down"
                              >
                                <IconChevronDown size={15} />
                              </ActionIcon>
                            </Group>
                          </Group>

                          {/* Center: Mark + Name + Arrival/Departure */}
                          <UnstyledButton
                            flex={1}
                            miw={0}
                            onClick={() => setAdjustOrder(t.ord)}
                          >
                            <Group gap="xs" wrap="nowrap" align="center">
                              <Text
                                size="sm"
                                fw={800}
                                w={22}
                                ta="center"
                                style={{ color: readiness.color }}
                              >
                                {t.ord.mark || idx + 1}
                              </Text>
                              <Box miw={0} flex={1}>
                                <Text size="xs" fw={700} truncate>
                                  {t.ord.chain_name || t.ord.buyer_name} —{' '}
                                  {t.ord.location_name || '-'}
                                </Text>
                                <Text size="11px" c="dimmed">
                                  {minutesToDisplay(t.arrivalMins)} →{' '}
                                  {minutesToDisplay(t.departMins)} ({t.stopMins}m · {t.driveMins}m
                                  drive)
                                  {deadline
                                    ? ` · Before ${minutesToDisplay(hmToMinutes(deadline))}`
                                    : ''}
                                </Text>
                              </Box>
                            </Group>
                          </UnstyledButton>
                        </Group>
                      </Box>
                    );
                  })}
                </Stack>

                {lateStops.length > 0 && (
                  <Box px="md" py="xs" bg="orange.0">
                    <Text size="xs" fw={700} c="orange.8">
                      Tight deadline ({lateStops.length} still arrives after target time):
                    </Text>
                    {lateStops.map((s) => (
                      <Text key={s.doc_number} size="11px" c="orange.9">
                        • [{s.mark}] {s.chain_name || s.buyer_name} — {s.location_name}
                      </Text>
                    ))}
                  </Box>
                )}
              </Box>
            )}

            {/* Select Orders */}
            <Group
              justify="space-between"
              px="md"
              py="xs"
              style={{ borderBottom: '1px solid #e2e8f0' }}
            >
              <Text size="xs" fw={700}>
                Select Orders ({allOrders.length})
              </Text>
              {plan.selectedDocs.length > 0 && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="red"
                  onClick={() =>
                    setPlan((p) => ({
                      ...p,
                      selectedDocs: [],
                      customOrderDocs: [],
                    }))
                  }
                >
                  Clear
                </Button>
              )}
            </Group>

            <Stack gap={0}>
              {allOrders.length === 0 ? (
                <Text size="xs" c="dimmed" ta="center" py="xl">
                  No active pending orders found.
                </Text>
              ) : (
                allOrders.map((ord) => {
                  const checked = plan.selectedDocs.includes(ord.doc_number);
                  const readiness = getReadinessInfo(ord);
                  return (
                    <Group
                      key={ord.doc_number}
                      px="md"
                      py="xs"
                      justify="space-between"
                      wrap="nowrap"
                      gap="xs"
                      style={{ borderBottom: '1px solid #f1f5f9' }}
                    >
                      <Checkbox
                        size="xs"
                        color={readiness.mantineColor}
                        checked={checked}
                        onChange={() => toggleSelect(ord.doc_number)}
                        aria-label={`Select ${ord.doc_number}`}
                        styles={{
                          input: {
                            borderColor: readiness.color,
                            borderWidth: 2,
                          },
                        }}
                      />
                      <UnstyledButton flex={1} miw={0} onClick={() => setInspectOrder(ord)}>
                        <Group gap="xs" wrap="nowrap">
                          <Text size="sm" fw={800} w={24} style={{ color: readiness.color }}>
                            {ord.mark || '-'}
                          </Text>
                          <Box miw={0} flex={1}>
                            <Text size="xs" fw={600} truncate>
                              {ord.chain_name || ord.buyer_name} — {ord.location_name || '-'}
                            </Text>
                          </Box>
                        </Group>
                      </UnstyledButton>
                      <ActionIcon
                        size="md"
                        variant="transparent"
                        color="gray"
                        onClick={() => setInspectOrder(ord)}
                        aria-label="Inspect order"
                      >
                        <IconEye size={18} />
                      </ActionIcon>
                    </Group>
                  );
                })
              )}
            </Stack>
          </Stack>
        </Box>
      )}

      </Box>
    </Box>
  );
};

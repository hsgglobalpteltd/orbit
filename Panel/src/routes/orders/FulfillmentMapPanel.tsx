import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { PdfModule } from "../../../../shared/components/PdfModule";
import {
  generateReturnPdfBlobUrl,
  type ReturnDocType,
} from "../../../../shared/lib/pdfGenerator";
import {
  fetchBuyerLocations,
  fetchOrders,
  fetchReturnOrders,
  type OrderRecord,
  type ReturnOrderRecord,
} from "@/lib/api";
import { Box, Button, Center, Group, Loader, Modal, ScrollArea, Select, Stack, Text, notifications } from "@/ui";

function indexToAlphaMark(index: number): string {
  let n = index;
  let result = "";
  while (n >= 0) {
    result = String.fromCharCode(65 + (n % 26)) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

function parseLatLng(raw?: string | null): [number, number] | null {
  const s = String(raw || "").trim();
  if (!s) return null;
  const parts = s.split(/[,\s]+/).map((p) => Number(p.trim()));
  if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
    return null;
  }
  const [lat, lng] = parts;
  if (lat < 1.1 || lat > 1.5 || lng < 103.5 || lng > 104.2) return null;
  return [lat, lng];
}

function isInProgressStage(kind: "dispatch" | "collect", stage: string): boolean {
  if (kind === "collect") {
    return stage === "Loaded";
  }
  return stage === "Loaded" || stage === "Out for Delivery" || stage === "Delivered";
}

function createMarkPinIcon(mark: string, colorHex: string, offsetX: number): L.DivIcon {
  const fontSize = mark.length >= 3 ? 9 : mark.length === 2 ? 10 : 12;
  const html = `<svg width="32" height="40" viewBox="0 0 32 40" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.35));cursor:pointer;"><path d="M16 1C8.27 1 2 7.27 2 15c0 10.5 14 24 14 24s14-13.5 14-24C30 7.27 23.73 1 16 1z" fill="${colorHex}" stroke="#ffffff" stroke-width="2"/><text x="16" y="15" text-anchor="middle" dominant-baseline="central" fill="#ffffff" font-family="Inter, Arial, sans-serif" font-weight="700" font-size="${fontSize}">${mark}</text></svg>`;
  return L.divIcon({
    className: "orbit-mf-map-pin",
    html,
    iconSize: [32, 40],
    iconAnchor: [16 - offsetX, 39],
  });
}

export function FulfillmentMapPanel({
  onSelectOrder,
}: {
  onSelectOrder: (order: OrderRecord, mark: string) => void;
}) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const [stageFilter, setStageFilter] = useState<string>("all");
  const [returnLogsOrder, setReturnLogsOrder] = useState<ReturnOrderRecord | null>(null);
  const [returnPdf, setReturnPdf] = useState<{ open: boolean; title: string; url: string | null; loading: boolean }>({
    open: false,
    title: "",
    url: null,
    loading: false,
  });

  const pendingOrdersQuery = useQuery({
    queryKey: ["orders", "B2B,B2C", "mf-map-pending"],
    queryFn: () =>
      fetchOrders({
        channel: "B2B,B2C" as "B2B",
        fulfillment_tab: "Pending",
        page: 1,
        limit: 300,
      }),
    refetchInterval: 30_000,
  });

  const pendingReturnsQuery = useQuery({
    queryKey: ["return-orders", "mf-map-pending"],
    queryFn: () =>
      fetchReturnOrders({
        fulfillment_tab: "Pending",
        page: 1,
        limit: 300,
      }),
    refetchInterval: 30_000,
  });

  const orders = useMemo(() => pendingOrdersQuery.data?.orders || [], [pendingOrdersQuery.data]);
  const returnOrders = useMemo(
    () => pendingReturnsQuery.data?.return_orders || [],
    [pendingReturnsQuery.data]
  );

  const missingLatLngBuyerIds = useMemo(() => {
    const ids = new Set<string>();
    for (const o of orders) {
      if (!parseLatLng(o.lat_lng) && o.buyer_details?.buyer_id) {
        ids.add(o.buyer_details.buyer_id);
      }
    }
    for (const r of returnOrders) {
      if (!parseLatLng(r.lat_lng) && r.buyer_details?.buyer_id) {
        ids.add(r.buyer_details.buyer_id);
      }
    }
    return Array.from(ids);
  }, [orders, returnOrders]);

  const fallbackLocationsQuery = useQuery({
    queryKey: ["mf-map-fallback-locations", missingLatLngBuyerIds],
    queryFn: async () => {
      const results = await Promise.all(
        missingLatLngBuyerIds.map(async (id) => {
          try {
            const res = await fetchBuyerLocations(id);
            return [id, res.addresses || []] as const;
          } catch {
            return [id, []] as const;
          }
        })
      );
      return Object.fromEntries(results);
    },
    enabled: missingLatLngBuyerIds.length > 0,
    staleTime: 5 * 60_000,
  });

  const mappedOrders = useMemo(() => {
    const fallbackMap = fallbackLocationsQuery.data || {};
    const normPostal = (v: unknown) => String(v || "").replace(/\D/g, "");
    const normText = (v: unknown) =>
      String(v || "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");

    const resolveCoords = (
      rawLatLng: string | undefined | null,
      buyerDetails: { buyer_id?: string; postal_code?: string; location_name?: string } | undefined
    ): [number, number] | null => {
      let coords = parseLatLng(rawLatLng);
      if (!coords && buyerDetails?.buyer_id) {
        const addrs = (fallbackMap[buyerDetails.buyer_id] || []) as Array<{
          postal_code?: string;
          location_name?: string;
          lat_lng?: string;
        }>;
        const p = normPostal(buyerDetails.postal_code);
        const loc = normText(buyerDetails.location_name);
        const matched =
          (p.length >= 5 ? addrs.find((a) => normPostal(a.postal_code) === p) : undefined) ||
          (loc.length >= 3
            ? addrs.find((a) => {
                const n = normText(a.location_name);
                return n && (n.includes(loc) || loc.includes(n));
              })
            : undefined);
        if (matched) coords = parseLatLng(matched.lat_lng);
      }
      return coords;
    };

    const dispatchPins = orders.map((order, idx) => ({
      kind: "dispatch" as const,
      order,
      mark: indexToAlphaMark(idx),
      stage: String(order.fulfillment_status || "Ready to Pick"),
      coords: resolveCoords(order.lat_lng, order.buyer_details),
    }));

    const collectPins = returnOrders.map((ret, idx) => ({
      kind: "collect" as const,
      ret,
      mark: `R${indexToAlphaMark(idx)}`,
      stage: String(ret.fulfillment_status || "Ready to Collect"),
      coords: resolveCoords(ret.lat_lng, ret.buyer_details),
    }));

    return [...dispatchPins, ...collectPins].filter((item) => {
      const inProgress = isInProgressStage(item.kind, item.stage);
      if (stageFilter === "orange") return !inProgress;
      if (stageFilter === "green") return inProgress;
      return true;
    });
  }, [orders, returnOrders, fallbackLocationsQuery.data, stageFilter]);

  const unpinnedCount = useMemo(
    () => mappedOrders.filter((m) => !m.coords).length,
    [mappedOrders]
  );

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [1.3521, 103.8198],
      zoom: 12,
      minZoom: 11,
      maxZoom: 19,
    });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);
    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = layer;

    return () => {
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const groups = new Map<string, typeof mappedOrders>();
    for (const item of mappedOrders) {
      if (!item.coords) continue;
      const key = `${item.coords[0].toFixed(5)},${item.coords[1].toFixed(5)}`;
      const list = groups.get(key) || [];
      list.push(item);
      groups.set(key, list);
    }

    for (const group of groups.values()) {
      const count = group.length;
      group.forEach((item, i) => {
        if (!item.coords) return;
        const offsetX = (i - (count - 1) / 2) * 34;
        const inProgress = isInProgressStage(item.kind, item.stage);
        const colorHex = inProgress ? "#16a34a" : "#f97316";
        const marker = L.marker(item.coords, {
          icon: createMarkPinIcon(item.mark, colorHex, offsetX),
        });
        const bd = item.kind === "collect" ? item.ret.buyer_details : item.order.buyer_details;
        const partyName = bd?.chain_name?.trim() || bd?.buyer_name?.trim() || "-";
        const locName = bd?.location_name?.trim() || "";
        const labelRef = locName ? `${partyName} - ${locName}` : partyName;
        marker.bindTooltip(labelRef, { direction: "top", offset: [offsetX, -36] });
        marker.on("click", () => {
          if (item.kind === "collect") {
            setReturnLogsOrder(item.ret);
          } else {
            onSelectOrder(item.order, item.mark);
          }
        });
        marker.addTo(layer);
      });
    }
  }, [mappedOrders, onSelectOrder]);

  return (
    <Stack gap="sm" p="md" flex={1} mih={0} style={{ overflow: "hidden" }}>
      <Group justify="space-between" align="center" wrap="wrap" gap="sm">
        <Group gap="md" align="center">
          <Group gap={6} align="center">
            <Box w={12} h={12} style={{ borderRadius: "50%", backgroundColor: "#f97316" }} />
            <Text size="xs" fw={500}>
              Pending
            </Text>
          </Group>
          <Group gap={6} align="center">
            <Box w={12} h={12} style={{ borderRadius: "50%", backgroundColor: "#16a34a" }} />
            <Text size="xs" fw={500}>
              In Progress
            </Text>
          </Group>
          {unpinnedCount > 0 && (
            <Text size="xs" c="dimmed">
              ({unpinnedCount} orders missing coordinates)
            </Text>
          )}
        </Group>

        <Select
          size="xs"
          w={180}
          comboboxProps={{ zIndex: 1200 }}
          value={stageFilter}
          onChange={(v) => setStageFilter(v || "all")}
          data={[
            { value: "all", label: "All Active Orders" },
            { value: "orange", label: "Pending" },
            { value: "green", label: "In Progress" },
          ]}
        />
      </Group>

      <Box
        flex={1}
        mih={0}
        pos="relative"
        style={{
          border: "1px solid var(--mantine-color-default-border)",
          borderRadius: "var(--mantine-radius-default)",
          overflow: "hidden",
          isolation: "isolate",
          zIndex: 1,
        }}
      >
        {pendingOrdersQuery.isLoading && (
          <Center pos="absolute" inset={0} style={{ zIndex: 1000, background: "rgba(255,255,255,0.6)" }}>
            <Loader size="sm" />
          </Center>
        )}
        <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />
      </Box>

      <Modal
        opened={Boolean(returnLogsOrder)}
        onClose={() => setReturnLogsOrder(null)}
        title={`Collect Logs — ${returnLogsOrder?.rtv_number || returnLogsOrder?.doc_number || ""}`}
        size="md"
        centered
      >
        {returnLogsOrder && (
          <Stack gap="sm">
            <Group gap="xs" wrap="wrap">
              {(["RTV", "GRTN", "CN"] as ReturnDocType[]).map((dt) => {
                if (dt === "GRTN" && !returnLogsOrder.ref_document?.grtn_number) return null;
                if (dt === "CN" && !returnLogsOrder.ref_document?.cn_number) return null;
                return (
                  <Button
                    key={dt}
                    size="xs"
                    variant="default"
                    onClick={async () => {
                      setReturnPdf({
                        open: true,
                        title: `${dt} — ${returnLogsOrder.rtv_number || returnLogsOrder.doc_number}`,
                        url: null,
                        loading: true,
                      });
                      try {
                        const url = await generateReturnPdfBlobUrl(returnLogsOrder, dt);
                        setReturnPdf((p) => ({ ...p, url, loading: false }));
                      } catch (err) {
                        setReturnPdf({ open: false, title: "", url: null, loading: false });
                        notifications.show({
                          color: "red",
                          title: "PDF Failed",
                          message: err instanceof Error ? err.message : "Could not generate PDF.",
                        });
                      }
                    }}
                  >
                    {dt}
                  </Button>
                );
              })}
            </Group>
            <ScrollArea mah={400}>
              <Stack gap="sm">
                {(returnLogsOrder.logs || [])
                  .slice()
                  .reverse()
                  .map((entry, idx) => (
                    <Box
                      key={`${entry.timestamp}-${idx}`}
                      pb="xs"
                      style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
                    >
                      <Group justify="space-between" gap="xs">
                        <Text size="sm" fw={600}>
                          {entry.action}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {new Date(entry.timestamp).toLocaleString("en-SG")}
                        </Text>
                      </Group>
                      <Text size="xs" c="dimmed">
                        By {entry.actionBy}
                      </Text>
                      {entry.remark && (
                        <Text size="xs" mt={4}>
                          {entry.remark}
                        </Text>
                      )}
                    </Box>
                  ))}
              </Stack>
            </ScrollArea>
          </Stack>
        )}
      </Modal>

      <PdfModule
        opened={returnPdf.open}
        onClose={() => {
          if (returnPdf.url) URL.revokeObjectURL(returnPdf.url);
          setReturnPdf({ open: false, title: "", url: null, loading: false });
        }}
        title={returnPdf.title}
        pdfUrl={returnPdf.url}
        loading={returnPdf.loading}
      />
    </Stack>
  );
}

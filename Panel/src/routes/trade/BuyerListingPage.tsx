import { Fragment, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PdfModule } from "../../../../shared/components/PdfModule";
import {
  IconBuildingStore,
  IconChevronDown,
  IconChevronRight,
  IconEdit,
  IconFileText,
  IconPlus,
  IconPrinter,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Checkbox,
  Divider,
  Flex,
  Group,
  Loader,
  Menu,
  Modal,
  MultiSelect,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
  notifications,
} from "@/ui";
import {
  batchCreateBuyerListingItems,
  bulkUpdateBuyerListingItems,
  createBuyerPriceSheet,
  deleteBuyerListingItem,
  deleteBuyerPriceSheet,
  fetchBuyerChains,
  fetchBuyerPriceSheets,
  fetchBuyers,
  fetchCatalogProducts,
  fetchPagedBuyerListingItems,
  fetchTradeCampaigns,
  moveBuyerListingItems,
  updateBuyerListingItem,
  updateBuyerPriceSheet,
  type BuyerPriceSheetItemRecord,
  type BuyerPriceSheetRecord,
  type TradeCampaignRecord,
} from "@/lib/api";
import { formatDateDMY, generatePriceSheetPdfBlobUrl } from "../../../../shared/lib/pdfGenerator";
import { getStoredUser } from "@/lib/session";

type AddModalTab = "catalog" | "bundle" | "custom";

const LISTING_TYPES = ["Permanent", "Standard", "Promotion", "Temporary"];

function formatPrice(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "-";
  return `$${Number(val).toFixed(2)}`;
}

function formatPriceRange(values: Array<number | null | undefined>): string | null {
  const nums = values
    .filter((v): v is number => v !== null && v !== undefined && !Number.isNaN(Number(v)))
    .map(Number);
  if (nums.length === 0) return null;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  if (min === max) return formatPrice(min);
  return `${formatPrice(min)} - ${formatPrice(max)}`;
}

function formatDateTimeDMY(epochMs: number): string {
  const d = new Date(epochMs);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${formatDateDMY(epochMs)} ${hh}:${mm}`;
}

function computeMargin(buyerPrice: number | null | undefined, costPrice: number | null | undefined): string {
  const bp = buyerPrice != null ? Number(buyerPrice) : 0;
  const cp = costPrice != null ? Number(costPrice) : 0;
  if (bp <= 0 && cp <= 0) return "-";
  const gain = bp - cp;
  const pct = bp > 0 ? Math.round(((bp - cp) / bp) * 100) : cp > 0 ? -100 : 0;
  return `${gain >= 0 ? "+" : "-"}$${Math.abs(gain).toFixed(2)} (${pct}%)`;
}

function parsePriceLogs(raw: unknown) {
  let arr: unknown[] = [];
  if (Array.isArray(raw)) {
    arr = raw;
  } else if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) arr = parsed;
    } catch {
      arr = [];
    }
  }
  return arr
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
    .map((rec) => ({
      action: String(rec.action || "Updated"),
      cost_price: (rec.cost_price as number | null | undefined) ?? null,
      buyer_price:
        (rec.buyer_price as number | null | undefined) ??
        (rec.retailer_price as number | null | undefined) ??
        null,
      market_price: (rec.market_price as number | null | undefined) ?? null,
      action_by: typeof rec.action_by === "string" ? rec.action_by : "System",
      timestamp: Number(rec.timestamp) || Date.now(),
    }));
}

function TreeBranch({
  depth,
  isLast,
  hasParentLine,
  isExpanded,
}: {
  depth: 1 | 2;
  isLast: boolean;
  hasParentLine?: boolean;
  isExpanded?: boolean;
}) {
  const lineColor = "var(--mantine-color-default-border)";
  const branchX = depth === 2 ? 37 : 10;

  return (
    <Box
      pos="relative"
      w={depth === 2 ? 52 : 24}
      style={{ alignSelf: "stretch", flexShrink: 0 }}
    >
      {/* Parent trunk continuing down to next brand */}
      {depth === 2 && hasParentLine && (
        <Box pos="absolute" left={10} top={0} bottom={0} w={1} bg={lineColor} />
      )}

      {/* Vertical connector from expanded brand chevron down to first SKU row */}
      {depth === 1 && isExpanded && (
        <Box pos="absolute" left={37} top="calc(50% + 9px)" bottom={0} w={1} bg={lineColor} />
      )}

      {/* Vertical segment continuing below branch if not last */}
      {!isLast && (
        <Box pos="absolute" left={branchX} top="50%" bottom={0} w={1} bg={lineColor} />
      )}

      {/* Top-to-center L-connector */}
      <Box
        pos="absolute"
        left={branchX}
        top={0}
        h="50%"
        w={12}
        style={{
          borderLeft: `1px solid ${lineColor}`,
          borderBottom: `1px solid ${lineColor}`,
          borderBottomLeftRadius: isLast ? 5 : 0,
        }}
      />
    </Box>
  );
}

export function BuyerListingPage() {
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const actorName = currentUser?.name || currentUser?.email || "Operator";

  // Two-panel navigation state (mirroring MarketPricingModule)
  const [sidebarMode, setSidebarMode] = useState<"sheet" | "buyer">("sheet");
  const [sheetSearch, setSheetSearch] = useState("");
  const [selectedSheetId, setSelectedSheetId] = useState<string | null>(null);
  const [selectedBuyerId, setSelectedBuyerId] = useState<string | null>(null);

  // Right-panel item state
  const [itemSearch, setItemSearch] = useState("");
  const [expandedBrandKeys, setExpandedBrandKeys] = useState<Set<string>>(new Set());
  const [isEditMode, setIsEditMode] = useState(false);
  const [editMap, setEditMap] = useState<
    Record<
      string,
      {
        buyer_sku: string;
        cost_price: number | string;
        buyer_price: number | string;
        market_price: number | string;
        listing_type: string;
      }
    >
  >({});

  // Modals
  const [previewItem, setPreviewItem] = useState<BuyerPriceSheetItemRecord | null>(null);
  const [logsItem, setLogsItem] = useState<BuyerPriceSheetItemRecord | null>(null);
  const [pdfViewer, setPdfViewer] = useState<{ url: string; title: string } | null>(null);

  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkCost, setBulkCost] = useState<number | string>("");
  const [bulkBuyerPrice, setBulkBuyerPrice] = useState<number | string>("");
  const [bulkMarketPrice, setBulkMarketPrice] = useState<number | string>("");
  const [bulkRemark, setBulkRemark] = useState("Bulk Price Update");

  // 3-Tab Add Products Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addTab, setAddTab] = useState<AddModalTab>("catalog");
  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogBrand, setCatalogBrand] = useState<string | null>(null);
  const [selectedSkus, setSelectedSkus] = useState<Set<string>>(new Set());
  const [defaultListingType, setDefaultListingType] = useState("Permanent");

  const [bundleSku, setBundleSku] = useState("");
  const [bundleName, setBundleName] = useState("");
  const [bundleBuyerSku, setBundleBuyerSku] = useState("");
  const [bundleBuyerPrice, setBundleBuyerPrice] = useState<number | string>("");
  const [bundleComponents, setBundleComponents] = useState<
    Array<{ sku: string; product_name: string; qty: number }>
  >([]);
  const [bundlePickSku, setBundlePickSku] = useState<string | null>(null);

  const [customSku, setCustomSku] = useState("");
  const [customName, setCustomName] = useState("");
  const [customBuyerSku, setCustomBuyerSku] = useState("");
  const [customUom, setCustomUom] = useState("CTN");
  const [customCost, setCustomCost] = useState<number | string>("");
  const [customBuyerPrice, setCustomBuyerPrice] = useState<number | string>("");
  const [customMarketPrice, setCustomMarketPrice] = useState<number | string>("");

  // Edit Single Item Modal
  const [editItemModal, setEditItemModal] = useState<BuyerPriceSheetItemRecord | null>(null);
  const [productSku, setProductSku] = useState("");
  const [productName, setProductName] = useState("");
  const [buyerSku, setBuyerSku] = useState("");
  const [uom, setUom] = useState("CTN");
  const [packSize, setPackSize] = useState("");
  const [listingType, setListingType] = useState("Permanent");
  const [itemStatus, setItemStatus] = useState<"active" | "inactive">("active");
  const [costPrice, setCostPrice] = useState<number | string>("");
  const [buyerPrice, setBuyerPrice] = useState<number | string>("");
  const [marketPrice, setMarketPrice] = useState<number | string>("");

  // Create / Edit Sheet Modal
  const [sheetModal, setSheetModal] = useState<{
    open: boolean;
    editing: BuyerPriceSheetRecord | null;
  }>({ open: false, editing: null });
  const [sheetName, setSheetName] = useState("");
  const [sheetBuyerIds, setSheetBuyerIds] = useState<string[]>([]);
  const [sheetChainIds, setSheetChainIds] = useState<string[]>([]);
  const [sheetDesc, setSheetDesc] = useState("");
  const [moveModal, setMoveModal] = useState<{
    item: BuyerPriceSheetItemRecord;
    targetSheetId: string | null;
  } | null>(null);

  // Delete Confirm Modal
  const [deleteConfirm, setDeleteConfirm] = useState<{
    type: "item" | "sheet";
    id: string;
    label: string;
  } | null>(null);

  const buyersQuery = useQuery({
    queryKey: ["buyers"],
    queryFn: fetchBuyers,
  });

  const buyerChainsQuery = useQuery({
    queryKey: ["buyer-chains"],
    queryFn: () => fetchBuyerChains(),
  });

  const sheetsQuery = useQuery({
    queryKey: ["buyer-listing-sheets"],
    queryFn: fetchBuyerPriceSheets,
  });

  const activeCampaignsQuery = useQuery({
    queryKey: ["trade-campaigns", "active"],
    queryFn: () => fetchTradeCampaigns({ active_only: true }),
  });

  const catalogQuery = useQuery({
    queryKey: ["buyer-listing-catalog"],
    queryFn: fetchCatalogProducts,
  });

  const buyers = buyersQuery.data?.buyers || [];
  const sheets = sheetsQuery.data?.sheets || [];
  const catalogProducts = catalogQuery.data?.products || [];
  const catalogBrands = catalogQuery.data?.brands || [];

  // Auto-select first sheet on load
  useEffect(() => {
    if (!selectedSheetId && sheets.length > 0) {
      setSelectedSheetId(sheets[0].id);
    }
  }, [selectedSheetId, sheets]);

  const activeSheet = useMemo(
    () => sheets.find((s) => s.id === selectedSheetId) || null,
    [sheets, selectedSheetId]
  );

  const itemsQuery = useQuery({
    queryKey: ["buyer-listing-sheet-items", selectedSheetId],
    queryFn: () =>
      fetchPagedBuyerListingItems({
        sheetId: selectedSheetId,
        page: 1,
        limit: 1000,
      }),
    enabled: Boolean(selectedSheetId),
  });

  const items = itemsQuery.data?.items || [];

  const buyerMap = useMemo(() => {
    const map = new Map<string, (typeof buyers)[number]>();
    for (const b of buyers) map.set(b.id, b);
    return map;
  }, [buyers]);

  const skuBrandMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of catalogProducts) {
      if (p.sku && p.brand) map.set(p.sku, p.brand);
    }
    return map;
  }, [catalogProducts]);

  const buyerOptions = useMemo(
    () =>
      buyers.map((b) => ({
        value: b.id,
        label: b.company_code ? `${b.buyer_name} (${b.company_code})` : b.buyer_name,
      })),
    [buyers]
  );

  const getSheetBuyerIds = (sheet: BuyerPriceSheetRecord): string[] => {
    const ids = Array.isArray(sheet.buyer_ids) ? sheet.buyer_ids.filter(Boolean) : [];
    if (sheet.buyer_id && !ids.includes(sheet.buyer_id)) {
      return [sheet.buyer_id, ...ids];
    }
    return ids;
  };

  const getSheetBuyerNamesLabel = (sheet: BuyerPriceSheetRecord): string | undefined => {
    const names = getSheetBuyerIds(sheet)
      .map((id) => buyerMap.get(id)?.buyer_name)
      .filter((name): name is string => Boolean(name));
    return names.length > 0 ? names.join(", ") : undefined;
  };

  // Filtered Left Sidebar Sheets
  const getSheetChainSearchText = (s: BuyerPriceSheetRecord): string => {
    const names = [
      ...(Array.isArray(s.chain_names) ? s.chain_names : []),
      ...(s.chain_name ? [s.chain_name] : []),
    ]
      .map((n) => String(n || "").trim())
      .filter(Boolean);
    return names.join(" ");
  };

  const filteredSheets = useMemo(() => {
    const q = sheetSearch.trim().toLowerCase();
    if (!q) return sheets;
    return sheets.filter((s) => {
      const bNames = getSheetBuyerNamesLabel(s) || "";
      const cNames = getSheetChainSearchText(s);
      return (
        s.name.toLowerCase().includes(q) ||
        bNames.toLowerCase().includes(q) ||
        cNames.toLowerCase().includes(q)
      );
    });
  }, [sheets, sheetSearch, buyerMap, buyerChainsQuery.data]);

  const buyersWithSheets = useMemo(() => {
    const q = sheetSearch.trim().toLowerCase();
    return buyers
      .map((b) => ({
        buyer: b,
        sheets: sheets.filter((s) => s.buyer_id === b.id || s.buyer_ids?.includes(b.id)),
      }))
      .filter((entry) => {
        if (entry.sheets.length === 0) return false;
        if (!q) return true;
        return (
          entry.buyer.buyer_name.toLowerCase().includes(q) ||
          entry.sheets.some(
            (s) =>
              s.name.toLowerCase().includes(q) ||
              getSheetChainSearchText(s).toLowerCase().includes(q)
          )
        );
      });
  }, [buyers, sheets, sheetSearch, buyerChainsQuery.data]);

  // Filtered Right Panel Items
  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return items;
    return items.filter((it) => {
      const brand = skuBrandMap.get(it.product_sku) || "";
      return (
        it.product_sku.toLowerCase().includes(q) ||
        it.product_name.toLowerCase().includes(q) ||
        (it.buyer_sku || "").toLowerCase().includes(q) ||
        (it.listing_type || "").toLowerCase().includes(q) ||
        brand.toLowerCase().includes(q)
      );
    });
  }, [items, itemSearch, skuBrandMap]);

  // Group by Listing Type -> Brand (100% mirror of MarketPricingModule)
  const groupedTierBrandItems = useMemo(() => {
    const tierMap = new Map<string, Map<string, BuyerPriceSheetItemRecord[]>>();

    for (const item of filteredItems) {
      const tier = item.listing_type || "Standard";
      const brand = skuBrandMap.get(item.product_sku) || "Other";

      if (!tierMap.has(tier)) tierMap.set(tier, new Map());
      const brandMap = tierMap.get(tier)!;
      if (!brandMap.has(brand)) brandMap.set(brand, []);
      brandMap.get(brand)!.push(item);
    }

    const tierOrder = ["Permanent", "Standard", "Promotion", "Temporary", "Bundle"];
    const sortedTiers = Array.from(tierMap.keys()).sort((a, b) => {
      const ia = tierOrder.indexOf(a);
      const ib = tierOrder.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });

    return sortedTiers.map((tierName) => {
      const brandMap = tierMap.get(tierName)!;
      const brandGroups = Array.from(brandMap.keys())
        .sort()
        .map((brandName) => ({
          brandKey: `${tierName}::${brandName}`,
          brandName,
          items: brandMap.get(brandName)!,
        }));
      return { tierName, brandGroups };
    });
  }, [filteredItems, skuBrandMap]);

  const allBrandKeys = useMemo(
    () => groupedTierBrandItems.flatMap((tg) => tg.brandGroups.map((bg) => bg.brandKey)),
    [groupedTierBrandItems]
  );

  // Default to collapsed when switching sheets
  useEffect(() => {
    setExpandedBrandKeys(new Set());
  }, [selectedSheetId]);

  useEffect(() => {
    return () => {
      if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
    };
  }, [pdfViewer]);

  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return catalogProducts.filter((p) => {
      if (catalogBrand && p.brand !== catalogBrand) return false;
      if (!q) return true;
      return (
        p.sku.toLowerCase().includes(q) ||
        p.product_name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q)
      );
    });
  }, [catalogProducts, catalogBrand, catalogSearch]);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["buyer-listing-sheets"] });
    queryClient.invalidateQueries({ queryKey: ["buyer-listing-sheet-items"] });
  };

  const batchAddMutation = useMutation({
    mutationFn: () => {
      if (!selectedSheetId) throw new Error("Select a price sheet.");
      if (addTab === "catalog") {
        const picked = catalogProducts
          .filter((p) => selectedSkus.has(p.sku))
          .map((p) => ({
            product_sku: p.sku,
            product_name: p.product_name,
            buyer_sku: p.sku,
            cost_price: p.cost_price,
            buyer_price: p.market_price,
            market_price: p.market_price,
            uom: p.uom || "CTN",
            pack_size: p.pack_size,
            listing_type: defaultListingType,
          }));
        return batchCreateBuyerListingItems({
          sheet_id: selectedSheetId,
          items: picked,
          action_by: actorName,
        });
      }
      if (addTab === "bundle") {
        return batchCreateBuyerListingItems({
          sheet_id: selectedSheetId,
          items: [
            {
              product_sku: bundleSku.trim(),
              product_name: bundleName.trim(),
              buyer_sku: bundleBuyerSku.trim() || bundleSku.trim(),
              buyer_price: bundleBuyerPrice === "" ? null : Number(bundleBuyerPrice),
              listing_type: "Bundle",
              bundle_components: bundleComponents,
            },
          ],
          action_by: actorName,
        });
      }
      return batchCreateBuyerListingItems({
        sheet_id: selectedSheetId,
        items: [
          {
            product_sku: customSku.trim(),
            product_name: customName.trim(),
            buyer_sku: customBuyerSku.trim() || customSku.trim(),
            uom: customUom.trim() || "CTN",
            cost_price: customCost === "" ? null : Number(customCost),
            buyer_price: customBuyerPrice === "" ? null : Number(customBuyerPrice),
            market_price: customMarketPrice === "" ? null : Number(customMarketPrice),
            listing_type: defaultListingType,
            is_custom: true,
          },
        ],
        action_by: actorName,
      });
    },
    onSuccess: (res) => {
      invalidateAll();
      setAddModalOpen(false);
      setSelectedSkus(new Set());
      setBundleSku("");
      setBundleName("");
      setBundleBuyerSku("");
      setBundleBuyerPrice("");
      setBundleComponents([]);
      setCustomSku("");
      setCustomName("");
      setCustomBuyerSku("");
      setCustomCost("");
      setCustomBuyerPrice("");
      setCustomMarketPrice("");
      notifications.show({
        color: "green",
        title: "Added",
        message: `Added ${res.items.length} item(s) to listing.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Add Failed", message: err.message });
    },
  });

  const bulkUpdateMutation = useMutation({
    mutationFn: (payload: {
      updates: Array<{
        id: string;
        buyer_sku?: string;
        cost_price?: number | null;
        buyer_price?: number | null;
        market_price?: number | null;
        listing_type?: string;
      }>;
      remark: string;
    }) =>
      bulkUpdateBuyerListingItems({
        updates: payload.updates,
        remark: payload.remark,
        action_by: actorName,
      }),
    onSuccess: () => {
      invalidateAll();
      setIsEditMode(false);
      setEditMap({});
      notifications.show({ color: "green", title: "Updated", message: "Prices updated." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Update Failed", message: err.message });
    },
  });

  const saveSingleItemMutation = useMutation({
    mutationFn: () => {
      if (!editItemModal) throw new Error("No item selected.");
      return updateBuyerListingItem(editItemModal.id, {
        product_sku: productSku.trim(),
        product_name: productName.trim(),
        buyer_sku: buyerSku.trim(),
        uom: uom.trim() || "CTN",
        pack_size: packSize.trim(),
        listing_type: listingType,
        status: itemStatus,
        cost_price: costPrice === "" ? null : Number(costPrice),
        buyer_price: buyerPrice === "" ? null : Number(buyerPrice),
        market_price: marketPrice === "" ? null : Number(marketPrice),
        action_by: actorName,
      });
    },
    onSuccess: () => {
      invalidateAll();
      setEditItemModal(null);
      notifications.show({ color: "green", title: "Saved", message: "Listing item updated." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const saveSheetMutation = useMutation({
    mutationFn: () => {
      const allChains = buyerChainsQuery.data?.chains || [];
      const selectedChains = allChains.filter((ch) => sheetChainIds.includes(ch.id));
      const chainIds = selectedChains.map((ch) => ch.id);
      const chainNames = selectedChains.map((ch) => ch.chain_name);
      const payload = {
        name: sheetName.trim(),
        buyer_id: sheetBuyerIds[0] || null,
        buyer_ids: sheetBuyerIds,
        chain_id: chainIds[0] || "",
        chain_name: chainNames[0] || "",
        chain_ids: chainIds,
        chain_names: chainNames,
        description: sheetDesc.trim(),
      };
      if (sheetModal.editing) {
        return updateBuyerPriceSheet(sheetModal.editing.id, payload);
      }
      return createBuyerPriceSheet(payload);
    },
    onSuccess: (res) => {
      invalidateAll();
      setSheetModal({ open: false, editing: null });
      if (res.sheet?.id) setSelectedSheetId(res.sheet.id);
      notifications.show({ color: "green", title: "Saved", message: "Price sheet saved." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const moveItemMutation = useMutation({
    mutationFn: ({ itemId, targetSheetId }: { itemId: string; targetSheetId: string }) =>
      moveBuyerListingItems({
        item_ids: [itemId],
        target_sheet_id: targetSheetId,
        action_by: actorName,
      }),
    onSuccess: () => {
      invalidateAll();
      setMoveModal(null);
      notifications.show({
        color: "green",
        title: "Moved",
        message: "Item moved to target sheet.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Move Failed", message: err.message });
    },
  });

  const delistToggleMutation = useMutation({
    mutationFn: ({ id, nextStatus }: { id: string; nextStatus: "active" | "delisted" }) =>
      updateBuyerListingItem(id, {
        status: nextStatus,
        action_by: actorName,
      }),
    onSuccess: (_res, vars) => {
      invalidateAll();
      notifications.show({
        color: vars.nextStatus === "delisted" ? "orange" : "green",
        title: vars.nextStatus === "delisted" ? "SKU Delisted" : "SKU Re-Listed",
        message:
          vars.nextStatus === "delisted"
            ? "This SKU is now delisted and cannot be ordered."
            : "This SKU is active again.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Update Failed", message: err.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (target: { type: "item" | "sheet"; id: string; label: string }) => {
      if (target.type === "sheet") return deleteBuyerPriceSheet(target.id);
      return deleteBuyerListingItem(target.id);
    },
    onMutate: async (target) => {
      await queryClient.cancelQueries({ queryKey: ["buyer-listing-sheet-items"] });
      await queryClient.cancelQueries({ queryKey: ["buyer-listing-sheets"] });
      const prevQueries = queryClient.getQueriesData({});
      const prevSelectedSheetId = selectedSheetId;
      queryClient.setQueriesData({}, (old: unknown) => {
        if (Array.isArray(old)) {
          const next = old.filter((item) => (item as { id?: unknown } | null)?.id !== target.id);
          return next.length === old.length ? old : next;
        }
        if (old && typeof old === "object") {
          const obj = old as Record<string, unknown>;
          let changed = false;
          const copy: Record<string, unknown> = { ...obj };
          for (const key of Object.keys(obj)) {
            const val = obj[key];
            if (Array.isArray(val)) {
              const next = val.filter((item) => (item as { id?: unknown } | null)?.id !== target.id);
              if (next.length !== val.length) {
                copy[key] = next;
                changed = true;
              }
            }
          }
          return changed ? copy : old;
        }
        return old;
      });
      if (target.type === "sheet" && selectedSheetId === target.id) {
        setSelectedSheetId(null);
      }
      setDeleteConfirm(null);
      return { prevQueries, prevSelectedSheetId, target };
    },
    onSuccess: (_res, target) => {
      if (target.type === "sheet" && selectedSheetId === target.id) {
        setSelectedSheetId(null);
      }
      invalidateAll();
      setDeleteConfirm(null);
      notifications.show({ color: "green", title: "Deleted", message: "Record removed." });
    },
    onError: (err: Error, _vars, context) => {
      if (context?.prevQueries) {
        for (const [key, data] of context.prevQueries) {
          queryClient.setQueryData(key, data);
        }
      }
      if (context?.prevSelectedSheetId !== undefined) {
        setSelectedSheetId(context.prevSelectedSheetId);
      }
      if (context?.target) {
        setDeleteConfirm(context.target);
      }
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const enterEditMode = () => {
    const nextMap: typeof editMap = {};
    for (const item of items) {
      nextMap[item.id] = {
        buyer_sku: item.buyer_sku || "",
        cost_price: item.cost_price ?? "",
        buyer_price: item.buyer_price ?? "",
        market_price: item.market_price ?? "",
        listing_type: item.listing_type || "Permanent",
      };
    }
    setEditMap(nextMap);
    setIsEditMode(true);
  };

  const saveInlineEdits = () => {
    const updates = Object.entries(editMap).map(([id, row]) => ({
      id,
      buyer_sku: row.buyer_sku.trim(),
      cost_price: row.cost_price === "" ? null : Number(row.cost_price),
      buyer_price: row.buyer_price === "" ? null : Number(row.buyer_price),
      market_price: row.market_price === "" ? null : Number(row.market_price),
      listing_type: row.listing_type,
    }));
    bulkUpdateMutation.mutate({ updates, remark: "Inline Price Edit" });
  };

  const todaySgYmd = useMemo(() => {
    return (
      activeCampaignsQuery.data?.today_sg ||
      new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Singapore",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date())
    );
  }, [activeCampaignsQuery.data?.today_sg]);

  const activeCampaignsByItemId = useMemo(() => {
    type ItemCampaignTag = {
      campaignId: string;
      campaignName: string;
      startDate: string;
      endDate: string;
      isActiveNow: boolean;
      promoRsp: number | null;
      placement: string;
      shortDateRange: string;
    };
    const map = new Map<string, ItemCampaignTag[]>();
    const campaigns: TradeCampaignRecord[] = activeCampaignsQuery.data?.campaigns || [];
    if (campaigns.length === 0 || !activeSheet) return map;

    const sheetBuyerIds = new Set<string>([
      ...(activeSheet.buyer_id ? [activeSheet.buyer_id] : []),
      ...(Array.isArray(activeSheet.buyer_ids) ? activeSheet.buyer_ids : []),
    ]);

    const fmtDm = (ymd: string) => {
      if (!ymd || ymd.length < 10) return ymd;
      const [, m, d] = ymd.split("-");
      return `${d}/${m}`;
    };

    const validCampaigns = campaigns
      .filter((c) => c.end_date >= todaySgYmd)
      .sort((a, b) => a.start_date.localeCompare(b.start_date));

    for (const item of filteredItems) {
      const matches: ItemCampaignTag[] = [];
      const itemBuyerSku = (item.buyer_sku || "").trim().toUpperCase();
      const itemProdSku = (item.product_sku || "").trim().toUpperCase();

      for (const camp of validCampaigns) {
        const campBuyerMatch =
          sheetBuyerIds.size > 0 &&
          (camp.buyer_ids || []).some((bid) => sheetBuyerIds.has(bid));
        const campItems = camp.items || [];

        // 1. Exact buyer_sheet_item_id match takes highest priority (prevents cross-sheet bleed)
        let matchedCi = campItems.find(
          (ci) => ci.buyer_sheet_item_id && ci.buyer_sheet_item_id === item.id
        );

        // 2. Fallback to SKU match ONLY within the same sheet (or legacy un-sheeted item for matching buyer)
        if (!matchedCi) {
          matchedCi = campItems.find((ci) => {
            const sameSheet = ci.sheet_id
              ? ci.sheet_id === activeSheet.id
              : campBuyerMatch;
            if (!sameSheet) return false;
            const buyerSkuMatch =
              Boolean(itemBuyerSku) &&
              Boolean(ci.buyer_sku) &&
              ci.buyer_sku.trim().toUpperCase() === itemBuyerSku;
            const prodSkuMatch =
              Boolean(itemProdSku) &&
              Boolean(ci.product_sku) &&
              ci.product_sku.trim().toUpperCase() === itemProdSku;
            return buyerSkuMatch || prodSkuMatch;
          });
        }

        if (matchedCi) {
          matches.push({
            campaignId: camp.id,
            campaignName: camp.name,
            startDate: camp.start_date,
            endDate: camp.end_date,
            isActiveNow: camp.start_date <= todaySgYmd && camp.end_date >= todaySgYmd,
            promoRsp: matchedCi.promo_rsp ?? null,
            placement: (matchedCi.placement || "").trim(),
            shortDateRange: `${fmtDm(camp.start_date)}–${fmtDm(camp.end_date)}`,
          });
        }
      }
      if (matches.length > 0) {
        map.set(item.id, matches);
      }
    }
    return map;
  }, [activeCampaignsQuery.data?.campaigns, activeSheet, filteredItems, todaySgYmd]);

  const handlePrintPdfBlob = async (hideCost: boolean) => {
    if (!activeSheet) return;
    try {
      if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
      const buyerNameLabel = getSheetBuyerNamesLabel(activeSheet);
      const campaignNotesByItemId: Record<string, string[]> = {};
      activeCampaignsByItemId.forEach((tags, itemId) => {
        campaignNotesByItemId[itemId] = tags.map((t) => {
          const parts: string[] = [];
          if (t.promoRsp != null) parts.push(`$${Number(t.promoRsp).toFixed(2)}`);
          if (t.placement) parts.push(t.placement);
          const detail = parts.length > 0 ? parts.join(" / ") : t.campaignName;
          const asciiRange = t.shortDateRange.replace(/–/g, "-");
          return `${asciiRange}: ${detail}`;
        });
      });
      const url = await generatePriceSheetPdfBlobUrl({
        sheetName: activeSheet.name,
        buyerName: buyerNameLabel,
        items: filteredItems,
        hideCost,
        campaignNotesByItemId,
      });
      setPdfViewer({
        url,
        title: hideCost ? `Buyer Listing — ${activeSheet.name}` : `Internal Listing — ${activeSheet.name}`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Print Failed",
        message: err instanceof Error ? err.message : "Could not generate PDF.",
      });
    }
  };

  const openEditItem = (item: BuyerPriceSheetItemRecord) => {
    setProductSku(item.product_sku);
    setProductName(item.product_name);
    setBuyerSku(item.buyer_sku || "");
    setUom(item.uom || "CTN");
    setPackSize(item.pack_size || "");
    setListingType(item.listing_type || "Permanent");
    setItemStatus(item.status === "inactive" ? "inactive" : "active");
    setCostPrice(item.cost_price ?? "");
    setBuyerPrice(item.buyer_price ?? "");
    setMarketPrice(item.market_price ?? "");
    setEditItemModal(item);
  };

  const openNewSheet = () => {
    setSheetName("");
    setSheetBuyerIds([]);
    setSheetChainIds([]);
    setSheetDesc("");
    setSheetModal({ open: true, editing: null });
  };

  const openEditSheet = (sheet: BuyerPriceSheetRecord) => {
    setSheetName(sheet.name);
    setSheetBuyerIds(getSheetBuyerIds(sheet));
    const initialChains =
      Array.isArray(sheet.chain_ids) && sheet.chain_ids.length > 0
        ? sheet.chain_ids
        : sheet.chain_id
          ? [sheet.chain_id]
          : [];
    setSheetChainIds(initialChains);
    setSheetDesc(sheet.description || "");
    setSheetModal({ open: true, editing: sheet });
  };

  const getSheetChainLabel = (sheet: BuyerPriceSheetRecord): string | null => {
    const names =
      Array.isArray(sheet.chain_names) && sheet.chain_names.length > 0
        ? sheet.chain_names
        : sheet.chain_name
          ? [sheet.chain_name]
          : [];
    return names.length > 0 ? names.join(", ") : null;
  };

  const siblingMoveTargets = useMemo(() => {
    if (!activeSheet) return [];
    const currentBuyers = new Set(getSheetBuyerIds(activeSheet));
    return sheets.filter((s) => {
      if (s.id === activeSheet.id) return false;
      const sBuyers = getSheetBuyerIds(s);
      if (currentBuyers.size === 0) return sBuyers.length === 0;
      return sBuyers.some((bid) => currentBuyers.has(bid));
    });
  }, [activeSheet, sheets]);

  return (
    <Paper withBorder h="100%" style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
      {/* Top Header Bar */}
      <Group
        px="md"
        py="sm"
        justify="space-between"
        style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
      >
        <Box>
          <Text size="md" fw={700}>
            Buyer Listing &amp; RSP Registry
          </Text>
          <Text size="xs" c="dimmed">
            Organize listing sheets, manage Cost Price, Buyer Price, Market Price (RSP), and Margin Gain.
          </Text>
        </Box>

        <Group gap="xs">
          {activeSheet && (
            <>
              <Button
                size="xs"
                variant="default"
                leftSection={<IconPrinter size={14} stroke={1.6} />}
                onClick={() => handlePrintPdfBlob(false)}
              >
                Print Listing
              </Button>
              <Button
                size="xs"
                variant="default"
                leftSection={<IconPrinter size={14} stroke={1.6} />}
                onClick={() => handlePrintPdfBlob(true)}
              >
                Print to Buyer
              </Button>
            </>
          )}
          <Button
            size="xs"
            leftSection={<IconPlus size={14} />}
            onClick={openNewSheet}
          >
            Create Listing Sheet
          </Button>
        </Group>
      </Group>

      {/* Two-Panel Layout */}
      <Flex flex={1} mih={0} style={{ overflow: "hidden" }}>
        {/* ================= LEFT PANEL: SHEETS & BUYERS LIST ================= */}
        <Stack
          w={300}
          h="100%"
          gap={0}
          style={{ borderRight: "1px solid var(--mantine-color-default-border)" }}
        >
          <Stack p="xs" gap="xs" style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}>
            <SegmentedControl
              size="xs"
              fullWidth
              value={sidebarMode}
              onChange={(val) => setSidebarMode(val === "buyer" ? "buyer" : "sheet")}
              data={[
                {
                  value: "sheet",
                  label: (
                    <Center style={{ gap: 6 }}>
                      <IconFileText size={13} />
                      <span>By Sheet</span>
                    </Center>
                  ),
                },
                {
                  value: "buyer",
                  label: (
                    <Center style={{ gap: 6 }}>
                      <IconBuildingStore size={13} />
                      <span>By Buyer</span>
                    </Center>
                  ),
                },
              ]}
            />

            <TextInput
              size="xs"
              placeholder={sidebarMode === "buyer" ? "Search buyers or sheets..." : "Search listing sheets..."}
              leftSection={<IconSearch size={14} />}
              value={sheetSearch}
              onChange={(e) => setSheetSearch(e.currentTarget.value)}
            />
          </Stack>

          <ScrollArea flex={1} p="xs">
            {sheetsQuery.isLoading ? (
              <Center py="lg">
                <Loader size="sm" />
              </Center>
            ) : sidebarMode === "buyer" ? (
              <Stack gap="xs">
                {buyersWithSheets.length === 0 ? (
                  <Text size="xs" c="dimmed" ta="center" py="md">
                    No buyers found.
                  </Text>
                ) : (
                  buyersWithSheets.map(({ buyer, sheets: bSheets }) => {
                    const isBuyerActive = selectedBuyerId === buyer.id;
                    return (
                      <Paper
                        key={buyer.id}
                        withBorder
                        p="xs"
                        style={{
                          borderColor: isBuyerActive
                            ? "var(--mantine-primary-color-filled)"
                            : undefined,
                        }}
                      >
                        <UnstyledButton
                          w="100%"
                          onClick={() => {
                            setSelectedBuyerId(buyer.id);
                            if (bSheets.length > 0) setSelectedSheetId(bSheets[0].id);
                          }}
                        >
                          <Text size="xs" fw={700} truncate>
                            {buyer.buyer_name}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {buyer.channel}
                          </Text>
                        </UnstyledButton>

                        <Stack gap={4} mt="xs">
                          {bSheets.map((sheet) => {
                            const isSelected = sheet.id === selectedSheetId;
                            return (
                              <Group
                                key={sheet.id}
                                justify="space-between"
                                px="xs"
                                py={6}
                                style={{
                                  borderRadius: "var(--mantine-radius-default)",
                                  backgroundColor: isSelected
                                    ? "var(--mantine-color-hsg-1)"
                                    : undefined,
                                  cursor: "pointer",
                                }}
                                onClick={() => {
                                  setSelectedBuyerId(buyer.id);
                                  setSelectedSheetId(sheet.id);
                                  setIsEditMode(false);
                                }}
                              >
                                <Text size="xs" fw={isSelected ? 600 : 400} truncate flex={1}>
                                  {sheet.name}
                                  {(() => {
                                    const cl = getSheetChainLabel(sheet);
                                    return cl ? ` · ${cl}` : "";
                                  })()}
                                </Text>
                                <ActionIcon
                                  size="xs"
                                  variant="subtle"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openEditSheet(sheet);
                                  }}
                                >
                                  <IconEdit size={13} />
                                </ActionIcon>
                              </Group>
                            );
                          })}
                        </Stack>
                      </Paper>
                    );
                  })
                )}
              </Stack>
            ) : (
              <Stack gap="xs">
                {filteredSheets.length === 0 ? (
                  <Text size="xs" c="dimmed" ta="center" py="md">
                    No listing sheets found.
                  </Text>
                ) : (
                  filteredSheets.map((sheet) => {
                    const isSelected = sheet.id === selectedSheetId;
                    const buyerNameLabel = getSheetBuyerNamesLabel(sheet);
                    return (
                      <Paper
                        key={sheet.id}
                        withBorder
                        p="xs"
                        style={{
                          cursor: "pointer",
                          borderColor: isSelected
                            ? "var(--mantine-primary-color-filled)"
                            : undefined,
                          backgroundColor: isSelected
                            ? "var(--mantine-color-hsg-0)"
                            : undefined,
                        }}
                        onClick={() => {
                          setSelectedSheetId(sheet.id);
                          setIsEditMode(false);
                        }}
                      >
                        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
                          <Box miw={0} flex={1}>
                            <Text size="xs" fw={600} truncate>
                              {sheet.name}
                              {(() => {
                                const cl = getSheetChainLabel(sheet);
                                return cl ? ` · ${cl}` : "";
                              })()}
                            </Text>
                            <Text size="xs" c="dimmed" truncate>
                              {buyerNameLabel || "Unassigned Buyer"}
                            </Text>
                          </Box>
                          <ActionIcon
                            size="xs"
                            variant="subtle"
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditSheet(sheet);
                            }}
                          >
                            <IconEdit size={13} />
                          </ActionIcon>
                        </Group>
                      </Paper>
                    );
                  })
                )}
              </Stack>
            )}
          </ScrollArea>
        </Stack>

        {/* ================= RIGHT PANEL: PRODUCTS & PRICING TABLE ================= */}
        <Stack flex={1} mih={0} gap={0} style={{ overflow: "hidden" }}>
          {activeSheet ? (
            <>
              {/* Right Panel Toolbar */}
              <Group
                px="md"
                py="xs"
                justify="space-between"
                style={{ borderBottom: "1px solid var(--mantine-color-default-border)" }}
              >
                <Group gap="xs">
                  <TextInput
                    size="xs"
                    placeholder="Search"
                    leftSection={<IconSearch size={14} />}
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.currentTarget.value)}
                    w={240}
                  />
                </Group>

                <Group gap="xs">
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => {
                      if (expandedBrandKeys.size > 0) setExpandedBrandKeys(new Set());
                      else setExpandedBrandKeys(new Set(allBrandKeys));
                    }}
                  >
                    {expandedBrandKeys.size > 0 ? "Collapse All" : "Expand All"}
                  </Button>

                  <Button
                    size="xs"
                    variant={isEditMode ? "light" : "default"}
                    onClick={() => {
                      if (isEditMode) setIsEditMode(false);
                      else enterEditMode();
                    }}
                  >
                    {isEditMode ? "Exit Edit Mode" : "Edit Mode"}
                  </Button>

                  {isEditMode ? (
                    <Button
                      size="xs"
                      loading={bulkUpdateMutation.isPending}
                      onClick={saveInlineEdits}
                    >
                      Save Changes
                    </Button>
                  ) : (
                    <Button
                      size="xs"
                      leftSection={<IconPlus size={14} />}
                      onClick={() => {
                        setAddTab("catalog");
                        setAddModalOpen(true);
                      }}
                    >
                      Add Products
                    </Button>
                  )}
                </Group>
              </Group>

              {/* Grouped Table */}
              <ScrollArea flex={1}>
                <Table
                  highlightOnHover
                  stickyHeader
                  verticalSpacing="xs"
                  style={{ tableLayout: "fixed", width: "100%" }}
                >
                  <Table.Thead bg="var(--mantine-color-body)">
                    <Table.Tr>
                      {isEditMode && (
                        <Table.Th w={110}>
                          <Text size="xs" fw={700} style={{ whiteSpace: "nowrap" }}>
                            Listing Type
                          </Text>
                        </Table.Th>
                      )}
                      <Table.Th w={isEditMode ? 120 : 175}>
                        <Text
                          size="xs"
                          fw={700}
                          pl={isEditMode ? 0 : 58}
                          style={{ whiteSpace: "nowrap" }}
                        >
                          Buyer SKU
                        </Text>
                      </Table.Th>
                      <Table.Th miw={180}>
                        <Text size="xs" fw={700} style={{ whiteSpace: "nowrap" }}>
                          Product Details
                        </Text>
                      </Table.Th>
                      <Table.Th w={105}>
                        <Text size="xs" fw={700} style={{ whiteSpace: "nowrap" }}>
                          Packing
                        </Text>
                      </Table.Th>
                      <Table.Th w={125} ta="right">
                        <Tooltip label="Price are after freight, tax and overhead">
                          <Text
                            span
                            size="xs"
                            fw={700}
                            style={{ cursor: "help", whiteSpace: "nowrap" }}
                          >
                            Land Cost
                          </Text>
                        </Tooltip>
                      </Table.Th>
                      <Table.Th w={125} ta="right">
                        <Tooltip label="Price are set for Buyer before tax">
                          <Text
                            span
                            size="xs"
                            fw={700}
                            style={{ cursor: "help", whiteSpace: "nowrap" }}
                          >
                            Buyer Cost
                          </Text>
                        </Tooltip>
                      </Table.Th>
                      <Table.Th w={110} ta="right">
                        <Text size="xs" fw={700} style={{ whiteSpace: "nowrap" }}>
                          RSP
                        </Text>
                      </Table.Th>
                      <Table.Th w={130}>
                        <Text size="xs" fw={700} style={{ whiteSpace: "nowrap" }}>
                          Action
                        </Text>
                      </Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {itemsQuery.isLoading ? (
                      <Table.Tr>
                        <Table.Td colSpan={isEditMode ? 8 : 7}>
                          <Center py="xl">
                            <Loader size="sm" />
                          </Center>
                        </Table.Td>
                      </Table.Tr>
                    ) : filteredItems.length === 0 ? (
                      <Table.Tr>
                        <Table.Td colSpan={isEditMode ? 8 : 7}>
                          <Center py="xl">
                            <Text size="sm" c="dimmed">
                              No products added to this sheet yet. Click Add Products to begin.
                            </Text>
                          </Center>
                        </Table.Td>
                      </Table.Tr>
                    ) : (
                      groupedTierBrandItems.map((tierGroup) => (
                        <Fragment key={tierGroup.tierName}>
                          {/* Tier Header Row */}
                          <Table.Tr
                            style={{
                              backgroundColor: "var(--mantine-color-default-hover)",
                            }}
                          >
                            <Table.Td colSpan={isEditMode ? 8 : 7}>
                              <Text size="xs" fw={600}>
                                Listing Type: {tierGroup.tierName}
                              </Text>
                            </Table.Td>
                          </Table.Tr>

                          {tierGroup.brandGroups.map((bg, brandIdx) => {
                            const isLastBrand = brandIdx === tierGroup.brandGroups.length - 1;
                            const isExpanded = expandedBrandKeys.has(bg.brandKey);
                            const packings = Array.from(
                              new Set(
                                bg.items.map(
                                  (it) => `${it.uom || "CTN"}${it.pack_size ? ` (${it.pack_size})` : ""}`,
                                ),
                              ),
                            );
                            const packingSummary =
                              packings.length === 1 ? packings[0] : packings.join(", ");
                            const costRange = formatPriceRange(bg.items.map((it) => it.cost_price));
                            const buyerRange = formatPriceRange(bg.items.map((it) => it.buyer_price));
                            const marketRange = formatPriceRange(bg.items.map((it) => it.market_price));

                            return (
                              <Fragment key={bg.brandKey}>
                                {/* Brand Parent Summary Row */}
                                <Table.Tr
                                  style={{ cursor: "pointer" }}
                                  onClick={() => {
                                    setExpandedBrandKeys((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(bg.brandKey)) next.delete(bg.brandKey);
                                      else next.add(bg.brandKey);
                                      return next;
                                    });
                                  }}
                                >
                                  <Table.Td colSpan={isEditMode ? 2 : 1} py={0} style={{ height: "1px" }}>
                                    <Group gap={6} wrap="nowrap" align="center" mih={36} h="100%">
                                      <TreeBranch
                                        depth={1}
                                        isLast={isLastBrand}
                                        isExpanded={isExpanded && bg.items.length > 0}
                                      />
                                      {isExpanded ? (
                                        <IconChevronDown size={14} />
                                      ) : (
                                        <IconChevronRight size={14} />
                                      )}
                                      <Text size="xs" fw={700} truncate>
                                        {bg.brandName}
                                      </Text>
                                    </Group>
                                  </Table.Td>
                                  <Table.Td>
                                    {!isExpanded && (
                                      <Text size="xs" c="dimmed" fw={300}>
                                        {bg.items.length} {bg.items.length === 1 ? "ITEM" : "ITEMS"}
                                      </Text>
                                    )}
                                  </Table.Td>
                                  <Table.Td>
                                    <Text size="xs" c="dimmed" truncate>
                                      {packingSummary || "-"}
                                    </Text>
                                  </Table.Td>
                                  <Table.Td ta="right">
                                    <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
                                      {costRange !== null ? (
                                        <>
                                          {costRange}
                                          <Text span fz={10} c="dimmed" fw={400}>
                                            {" "}EA
                                          </Text>
                                        </>
                                      ) : (
                                        "-"
                                      )}
                                    </Text>
                                  </Table.Td>
                                  <Table.Td ta="right">
                                    <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
                                      {buyerRange !== null ? (
                                        <>
                                          {buyerRange}
                                          <Text span fz={10} c="dimmed" fw={400}>
                                            {" "}EA
                                          </Text>
                                        </>
                                      ) : (
                                        "-"
                                      )}
                                    </Text>
                                  </Table.Td>
                                  <Table.Td ta="right">
                                    <Text size="xs" c="dimmed" style={{ whiteSpace: "nowrap" }}>
                                      {marketRange !== null ? (
                                        <>
                                          {marketRange}
                                          <Text span fz={10} c="dimmed" fw={400}>
                                            {" "}EA
                                          </Text>
                                        </>
                                      ) : (
                                        "-"
                                      )}
                                    </Text>
                                  </Table.Td>
                                  <Table.Td />
                                </Table.Tr>

                                {/* Expanded SKU Rows */}
                                {isExpanded &&
                                  bg.items.map((item, itemIdx) => {
                                    const rowEdit = editMap[item.id];
                                    const isLastItem = itemIdx === bg.items.length - 1;
                                    return (
                                      <Table.Tr
                                        key={item.id}
                                        style={
                                          String(item.status || "active").toLowerCase() === "delisted"
                                            ? { opacity: 0.55 }
                                            : undefined
                                        }
                                      >
                                        {isEditMode && (
                                          <Table.Td>
                                            {rowEdit ? (
                                              <Select
                                                size="xs"
                                                data={LISTING_TYPES}
                                                value={rowEdit.listing_type}
                                                onChange={(v) =>
                                                  setEditMap((prev) => ({
                                                    ...prev,
                                                    [item.id]: {
                                                      ...prev[item.id],
                                                      listing_type: v || "Permanent",
                                                    },
                                                  }))
                                                }
                                              />
                                            ) : (
                                              <Text size="xs">{item.listing_type || "-"}</Text>
                                            )}
                                          </Table.Td>
                                        )}
                                        <Table.Td py={0} style={{ height: "1px" }}>
                                          <Group gap={6} wrap="nowrap" align="center" mih={42} h="100%">
                                            {!isEditMode && (
                                              <TreeBranch
                                                depth={2}
                                                isLast={isLastItem}
                                                hasParentLine={!isLastBrand}
                                              />
                                            )}
                                            {isEditMode && rowEdit ? (
                                              <TextInput
                                                size="xs"
                                                value={rowEdit.buyer_sku}
                                                onChange={(e) => {
                                                  const v = e.currentTarget.value;
                                                  setEditMap((prev) => ({
                                                    ...prev,
                                                    [item.id]: { ...prev[item.id], buyer_sku: v },
                                                  }));
                                                }}
                                              />
                                            ) : (
                                              <Text size="xs" ff="monospace" truncate>
                                                {item.buyer_sku || "-"}
                                              </Text>
                                            )}
                                          </Group>
                                        </Table.Td>
                                        <Table.Td style={{ minWidth: 0 }}>
                                          <Text size="xs" ff="monospace" fw={600} truncate>
                                            {(item.product_sku || "").toUpperCase()}
                                          </Text>
                                          <Text
                                            size="xs"
                                            c="dimmed"
                                            truncate
                                            title={(item.product_name || "").toUpperCase()}
                                          >
                                            {(item.product_name || "").toUpperCase()}
                                          </Text>
                                          {String(item.status || "active").toLowerCase() === "delisted" && (
                                            <Text fz={10} fw={700} c="red" lh={1.2}>
                                              Delisted
                                            </Text>
                                          )}
                                        </Table.Td>
                                        <Table.Td>
                                          <Text size="xs">
                                            {item.uom || "CTN"}
                                            {item.pack_size ? ` (${item.pack_size})` : ""}
                                          </Text>
                                        </Table.Td>
                                        <Table.Td ta="right">
                                          {isEditMode && rowEdit ? (
                                            <NumberInput
                                              size="xs"
                                              decimalScale={2}
                                              min={0}
                                              hideControls
                                              value={rowEdit.cost_price}
                                              onChange={(v) =>
                                                setEditMap((prev) => ({
                                                  ...prev,
                                                  [item.id]: { ...prev[item.id], cost_price: v },
                                                }))
                                              }
                                            />
                                          ) : (
                                            <Stack gap={0} align="flex-end">
                                              <Text size="xs" fw={500}>
                                                {item.cost_price != null ? (
                                                  <>
                                                    {formatPrice(item.cost_price)}
                                                    <Text span fz={10} c="dimmed" fw={400}>
                                                      {" "}EA
                                                    </Text>
                                                  </>
                                                ) : (
                                                  "-"
                                                )}
                                              </Text>
                                              <Text fz={10} c="dimmed" lh={1.2}>
                                                {computeMargin(item.buyer_price, item.cost_price)}
                                              </Text>
                                            </Stack>
                                          )}
                                        </Table.Td>
                                        <Table.Td ta="right">
                                          {isEditMode && rowEdit ? (
                                            <NumberInput
                                              size="xs"
                                              decimalScale={2}
                                              min={0}
                                              hideControls
                                              value={rowEdit.buyer_price}
                                              onChange={(v) =>
                                                setEditMap((prev) => ({
                                                  ...prev,
                                                  [item.id]: { ...prev[item.id], buyer_price: v },
                                                }))
                                              }
                                            />
                                          ) : (
                                            <Stack gap={0} align="flex-end">
                                              <Text size="xs" fw={600}>
                                                {item.buyer_price != null ? (
                                                  <>
                                                    {formatPrice(item.buyer_price)}
                                                    <Text span fz={10} c="dimmed" fw={400}>
                                                      {" "}EA
                                                    </Text>
                                                  </>
                                                ) : (
                                                  "-"
                                                )}
                                              </Text>
                                              <Text fz={10} c="dimmed" lh={1.2}>
                                                {computeMargin(item.market_price, item.buyer_price)}
                                              </Text>
                                            </Stack>
                                          )}
                                        </Table.Td>
                                        <Table.Td ta="right">
                                          {isEditMode && rowEdit ? (
                                            <NumberInput
                                              size="xs"
                                              decimalScale={2}
                                              min={0}
                                              hideControls
                                              value={rowEdit.market_price}
                                              onChange={(v) =>
                                                setEditMap((prev) => ({
                                                  ...prev,
                                                  [item.id]: { ...prev[item.id], market_price: v },
                                                }))
                                              }
                                            />
                                          ) : (
                                            <Stack gap={2} align="flex-end">
                                              <Text size="xs">{formatPrice(item.market_price)}</Text>
                                              {(activeCampaignsByItemId.get(item.id) || []).map((tag) => {
                                                const detailParts: string[] = [];
                                                if (tag.promoRsp != null) {
                                                  detailParts.push(formatPrice(tag.promoRsp));
                                                }
                                                if (tag.placement) {
                                                  detailParts.push(tag.placement);
                                                }
                                                const detailText =
                                                  detailParts.length > 0
                                                    ? detailParts.join(" · ")
                                                    : tag.campaignName;
                                                return (
                                                  <Text
                                                    key={tag.campaignId}
                                                    fz={10}
                                                    lh={1.25}
                                                    fw={500}
                                                    c={tag.isActiveNow ? "green" : "blue"}
                                                    style={{ fontVariantNumeric: "tabular-nums" }}
                                                  >
                                                    {tag.shortDateRange}: {detailText}
                                                  </Text>
                                                );
                                              })}
                                            </Stack>
                                          )}
                                        </Table.Td>
                                        <Table.Td>
                                          <Group gap={0} wrap="nowrap">
                                            <Button
                                              size="xs"
                                              variant="default"
                                              style={{
                                                borderTopRightRadius: 0,
                                                borderBottomRightRadius: 0,
                                              }}
                                              onClick={() => setPreviewItem(item)}
                                            >
                                              Preview
                                            </Button>
                                            <Menu position="bottom-end" withinPortal>
                                              <Menu.Target>
                                                <ActionIcon
                                                  size={30}
                                                  variant="default"
                                                  aria-label="Item actions"
                                                  style={{
                                                    borderTopLeftRadius: 0,
                                                    borderBottomLeftRadius: 0,
                                                    borderLeft: 0,
                                                  }}
                                                >
                                                  <IconChevronDown size={14} stroke={1.6} />
                                                </ActionIcon>
                                              </Menu.Target>
                                              <Menu.Dropdown>
                                                <Menu.Item onClick={() => setLogsItem(item)}>
                                                  Price Logs
                                                </Menu.Item>
                                                <Menu.Item onClick={() => openEditItem(item)}>
                                                  Edit
                                                </Menu.Item>
                                                {siblingMoveTargets.length > 0 && (
                                                  <Menu.Item
                                                    onClick={() =>
                                                      setMoveModal({
                                                        item,
                                                        targetSheetId: siblingMoveTargets[0]?.id || null,
                                                      })
                                                    }
                                                  >
                                                    Move to Sheet
                                                  </Menu.Item>
                                                )}
                                                <Menu.Item
                                                  color={
                                                    String(item.status || "active").toLowerCase() ===
                                                    "delisted"
                                                      ? "green"
                                                      : "orange"
                                                  }
                                                  onClick={() =>
                                                    delistToggleMutation.mutate({
                                                      id: item.id,
                                                      nextStatus:
                                                        String(item.status || "active").toLowerCase() ===
                                                        "delisted"
                                                          ? "active"
                                                          : "delisted",
                                                    })
                                                  }
                                                >
                                                  {String(item.status || "active").toLowerCase() ===
                                                  "delisted"
                                                    ? "Re-List"
                                                    : "Delist"}
                                                </Menu.Item>
                                                <Menu.Item
                                                  color="red"
                                                  onClick={() =>
                                                    setDeleteConfirm({
                                                      type: "item",
                                                      id: item.id,
                                                      label: `${item.product_sku} — ${item.product_name}`,
                                                    })
                                                  }
                                                >
                                                  Delete
                                                </Menu.Item>
                                              </Menu.Dropdown>
                                            </Menu>
                                          </Group>
                                        </Table.Td>
                                      </Table.Tr>
                                    );
                                  })}
                              </Fragment>
                            );
                          })}
                        </Fragment>
                      ))
                    )}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            </>
          ) : (
            <Center flex={1}>
              <Text size="sm" c="dimmed">
                Select or create a Listing Sheet on the left panel.
              </Text>
            </Center>
          )}
        </Stack>
      </Flex>

      {/* 3-Tab Add Products Modal */}
      <Modal
        opened={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title={`Add Products — ${activeSheet?.name || ""}`}
        size="xl"
        centered
      >
        <Stack gap="md">
          <Select
            label="Default Listing Type"
            data={LISTING_TYPES}
            value={defaultListingType}
            onChange={(v) => setDefaultListingType(v || "Permanent")}
            maw={260}
          />

          <Tabs
            value={addTab}
            onChange={(v) => setAddTab((v as AddModalTab) || "catalog")}
          >
            <Tabs.List>
              <Tabs.Tab value="catalog">From Catalog</Tabs.Tab>
              <Tabs.Tab value="bundle">Bundle / Combo</Tabs.Tab>
              <Tabs.Tab value="custom">Custom Item</Tabs.Tab>
            </Tabs.List>

            <Tabs.Panel value="catalog" pt="md">
              <Stack gap="sm">
                <Group grow>
                  <Select
                    placeholder="All Brands"
                    searchable
                    clearable
                    data={catalogBrands}
                    value={catalogBrand}
                    onChange={setCatalogBrand}
                  />
                  <TextInput
                    placeholder="Search"
                    leftSection={<IconSearch size={15} />}
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.currentTarget.value)}
                  />
                </Group>

                <ScrollArea h={280}>
                  <Table striped highlightOnHover>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th w={40} />
                        <Table.Th w={110}>SKU</Table.Th>
                        <Table.Th>Product Name</Table.Th>
                        <Table.Th w={110}>Brand</Table.Th>
                        <Table.Th w={85}>Cost</Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {filteredCatalog.map((p) => (
                        <Table.Tr key={p.sku}>
                          <Table.Td>
                            <Checkbox
                              checked={selectedSkus.has(p.sku)}
                              onChange={(e) => {
                                const checked = e.currentTarget.checked;
                                setSelectedSkus((prev) => {
                                  const next = new Set(prev);
                                  if (checked) next.add(p.sku);
                                  else next.delete(p.sku);
                                  return next;
                                });
                              }}
                            />
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" ff="monospace" fw={600}>
                              {p.sku}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{p.product_name}</Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs" c="dimmed">
                              {p.brand || "-"}
                            </Text>
                          </Table.Td>
                          <Table.Td>
                            <Text size="xs">{formatPrice(p.cost_price)}</Text>
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>
              </Stack>
            </Tabs.Panel>

            <Tabs.Panel value="bundle" pt="md">
              <Stack gap="sm">
                <Group grow>
                  <TextInput
                    label="Bundle SKU"
                    required
                    value={bundleSku}
                    onChange={(e) => setBundleSku(e.currentTarget.value)}
                  />
                  <TextInput
                    label="Buyer SKU"
                    value={bundleBuyerSku}
                    onChange={(e) => setBundleBuyerSku(e.currentTarget.value)}
                  />
                  <NumberInput
                    label="Bundle Buyer Price"
                    decimalScale={2}
                    min={0}
                    hideControls
                    value={bundleBuyerPrice}
                    onChange={setBundleBuyerPrice}
                  />
                </Group>
                <TextInput
                  label="Bundle Name"
                  required
                  value={bundleName}
                  onChange={(e) => setBundleName(e.currentTarget.value)}
                />
                <Group>
                  <Select
                    flex={1}
                    placeholder="Pick component SKU..."
                    searchable
                    data={catalogProducts.map((p) => ({
                      value: p.sku,
                      label: `${p.sku} — ${p.product_name}`,
                    }))}
                    value={bundlePickSku}
                    onChange={setBundlePickSku}
                  />
                  <Button
                    variant="default"
                    disabled={!bundlePickSku}
                    onClick={() => {
                      const prod = catalogProducts.find((p) => p.sku === bundlePickSku);
                      if (!prod) return;
                      setBundleComponents((prev) => [
                        ...prev,
                        { sku: prod.sku, product_name: prod.product_name, qty: 1 },
                      ]);
                      setBundlePickSku(null);
                    }}
                  >
                    Add Component
                  </Button>
                </Group>
                {bundleComponents.map((comp, idx) => (
                  <Group key={`${comp.sku}-${idx}`} justify="space-between">
                    <Text size="xs">
                      {comp.sku} — {comp.product_name}
                    </Text>
                    <Group gap="xs">
                      <NumberInput
                        size="xs"
                        w={70}
                        min={1}
                        value={comp.qty}
                        onChange={(v) =>
                          setBundleComponents((prev) =>
                            prev.map((c, i) =>
                              i === idx ? { ...c, qty: Number(v) || 1 } : c
                            )
                          )
                        }
                      />
                      <ActionIcon
                        size="sm"
                        color="red"
                        variant="subtle"
                        onClick={() =>
                          setBundleComponents((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <IconTrash size={14} />
                      </ActionIcon>
                    </Group>
                  </Group>
                ))}
              </Stack>
            </Tabs.Panel>

            <Tabs.Panel value="custom" pt="md">
              <Stack gap="sm">
                <Group grow>
                  <TextInput
                    label="Product SKU"
                    required
                    value={customSku}
                    onChange={(e) => setCustomSku(e.currentTarget.value)}
                  />
                  <TextInput
                    label="Buyer SKU"
                    value={customBuyerSku}
                    onChange={(e) => setCustomBuyerSku(e.currentTarget.value)}
                  />
                  <TextInput
                    label="UOM"
                    value={customUom}
                    onChange={(e) => setCustomUom(e.currentTarget.value)}
                  />
                </Group>
                <TextInput
                  label="Product Name"
                  required
                  value={customName}
                  onChange={(e) => setCustomName(e.currentTarget.value)}
                />
                <Group grow>
                  <NumberInput
                    label="Cost Price"
                    decimalScale={2}
                    min={0}
                    hideControls
                    value={customCost}
                    onChange={setCustomCost}
                  />
                  <NumberInput
                    label="Buyer Price"
                    decimalScale={2}
                    min={0}
                    hideControls
                    value={customBuyerPrice}
                    onChange={setCustomBuyerPrice}
                  />
                  <NumberInput
                    label="Market Price"
                    decimalScale={2}
                    min={0}
                    hideControls
                    value={customMarketPrice}
                    onChange={setCustomMarketPrice}
                  />
                </Group>
              </Stack>
            </Tabs.Panel>
          </Tabs>

          <Group justify="flex-end">
            <Button variant="default" onClick={() => setAddModalOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={batchAddMutation.isPending}
              disabled={
                !selectedSheetId ||
                (addTab === "catalog" && selectedSkus.size === 0) ||
                (addTab === "bundle" && (!bundleSku.trim() || !bundleName.trim())) ||
                (addTab === "custom" && (!customSku.trim() || !customName.trim()))
              }
              onClick={() => batchAddMutation.mutate()}
            >
              Add to Listing
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* PDF Export Viewer Modal */}
      <PdfModule
        opened={Boolean(pdfViewer)}
        onClose={() => {
          if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
          setPdfViewer(null);
        }}
        title={pdfViewer?.title || "Listing PDF"}
        pdfUrl={pdfViewer?.url}
      />

      {/* Preview Item Modal */}
      <Modal
        opened={Boolean(previewItem)}
        onClose={() => setPreviewItem(null)}
        title={previewItem ? `Listing Preview — ${previewItem.product_sku}` : "Listing Preview"}
        centered
      >
        {previewItem && (
          <Stack gap="sm">
            <Box>
              <Text size="xs" c="dimmed">
                Product Name
              </Text>
              <Text size="sm" fw={600}>
                {previewItem.product_name}
              </Text>
            </Box>
            <Group grow>
              <Box>
                <Text size="xs" c="dimmed">
                  SKU
                </Text>
                <Text size="sm" ff="monospace">
                  {previewItem.product_sku}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Buyer SKU
                </Text>
                <Text size="sm" ff="monospace">
                  {previewItem.buyer_sku || "-"}
                </Text>
              </Box>
            </Group>
            <Group grow>
              <Box>
                <Text size="xs" c="dimmed">
                  Brand
                </Text>
                <Text size="sm">{skuBrandMap.get(previewItem.product_sku) || "-"}</Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Listing Type / Status
                </Text>
                <Text size="sm">
                  {previewItem.listing_type} ({previewItem.status})
                </Text>
              </Box>
            </Group>
            <Divider />
            <Group grow>
              <Box>
                <Text size="xs" c="dimmed">
                  Cost Price
                </Text>
                <Text size="sm">{formatPrice(previewItem.cost_price)}</Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Buyer Price
                </Text>
                <Text size="sm" fw={600}>
                  {formatPrice(previewItem.buyer_price)}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Market Price
                </Text>
                <Text size="sm">{formatPrice(previewItem.market_price)}</Text>
              </Box>
            </Group>
            {(activeCampaignsByItemId.get(previewItem.id) || []).length > 0 && (
              <>
                <Divider />
                <Box>
                  <Text size="xs" c="dimmed" mb={4}>
                    Active & Upcoming Trade Campaigns
                  </Text>
                  <Stack gap={4}>
                    {(activeCampaignsByItemId.get(previewItem.id) || []).map((tag) => (
                      <Group key={tag.campaignId} justify="space-between" gap="xs">
                        <Text
                          size="xs"
                          fw={600}
                          c={tag.isActiveNow ? "green" : "blue"}
                          style={{ fontVariantNumeric: "tabular-nums" }}
                        >
                          {tag.shortDateRange} · {tag.campaignName}
                        </Text>
                        <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                          {[
                            tag.promoRsp != null ? `RSP ${formatPrice(tag.promoRsp)}` : null,
                            tag.placement || null,
                          ]
                            .filter(Boolean)
                            .join(" · ") || "Normal RSP"}
                        </Text>
                      </Group>
                    ))}
                  </Stack>
                </Box>
              </>
            )}
          </Stack>
        )}
      </Modal>

      {/* Price Logs Modal */}
      <Modal
        opened={Boolean(logsItem)}
        onClose={() => setLogsItem(null)}
        title={logsItem ? `Price Logs — ${logsItem.product_sku}` : "Price Logs"}
        size="md"
        centered
      >
        {logsItem && (
          <Stack gap="sm">
            {parsePriceLogs(logsItem.price_logs).length > 0 ? (
              [...parsePriceLogs(logsItem.price_logs)].reverse().map((log, idx) => (
                <Box
                  key={`${log.timestamp}-${idx}`}
                  pb="xs"
                  style={{
                    borderBottom: "1px solid var(--mantine-color-default-border)",
                  }}
                >
                  <Group justify="space-between" gap="xs">
                    <Text size="sm" fw={600}>
                      {log.action}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {formatDateTimeDMY(log.timestamp)}
                    </Text>
                  </Group>
                  <Text size="xs" c="dimmed">
                    By {log.action_by || "System"}
                  </Text>
                  <Group gap="md" mt={4}>
                    <Text size="xs">Cost: {formatPrice(log.cost_price)}</Text>
                    <Text size="xs" fw={600}>
                      Buyer: {formatPrice(log.buyer_price)}
                    </Text>
                    <Text size="xs">Market: {formatPrice(log.market_price)}</Text>
                  </Group>
                </Box>
              ))
            ) : (
              <Text size="sm" c="dimmed">
                No price logs yet.
              </Text>
            )}
          </Stack>
        )}
      </Modal>

      {/* Edit Single Item Modal */}
      <Modal
        opened={Boolean(editItemModal)}
        onClose={() => setEditItemModal(null)}
        title={editItemModal ? `Edit Item — ${editItemModal.product_sku}` : "Edit Item"}
        size="lg"
        centered
      >
        <Stack gap="md">
          <Group grow>
            <TextInput
              label="Product SKU"
              required
              value={productSku}
              onChange={(e) => setProductSku(e.currentTarget.value)}
            />
            <TextInput
              label="Buyer SKU"
              value={buyerSku}
              onChange={(e) => setBuyerSku(e.currentTarget.value)}
            />
          </Group>

          <TextInput
            label="Product Name"
            required
            value={productName}
            onChange={(e) => setProductName(e.currentTarget.value)}
          />

          <Group grow>
            <TextInput label="UOM" value={uom} onChange={(e) => setUom(e.currentTarget.value)} />
            <TextInput
              label="Pack Size"
              value={packSize}
              onChange={(e) => setPackSize(e.currentTarget.value)}
            />
            <Select
              label="Listing Type"
              data={LISTING_TYPES}
              value={listingType}
              onChange={(v) => setListingType(v || "Permanent")}
            />
            <Select
              label="Status"
              data={[
                { value: "active", label: "Active" },
                { value: "inactive", label: "Inactive" },
              ]}
              value={itemStatus}
              onChange={(v) => setItemStatus(v === "inactive" ? "inactive" : "active")}
            />
          </Group>

          <Group grow>
            <NumberInput
              label="Cost Price"
              decimalScale={2}
              min={0}
              hideControls
              value={costPrice}
              onChange={setCostPrice}
            />
            <NumberInput
              label="Buyer Price"
              decimalScale={2}
              min={0}
              hideControls
              value={buyerPrice}
              onChange={setBuyerPrice}
            />
            <NumberInput
              label="Market Price"
              decimalScale={2}
              min={0}
              hideControls
              value={marketPrice}
              onChange={setMarketPrice}
            />
          </Group>

          <Group justify="flex-end">
            <Button variant="default" onClick={() => setEditItemModal(null)}>
              Cancel
            </Button>
            <Button
              loading={saveSingleItemMutation.isPending}
              disabled={!productSku.trim() || !productName.trim()}
              onClick={() => saveSingleItemMutation.mutate()}
            >
              Save Item
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Create / Edit Price Sheet Modal */}
      <Modal
        opened={sheetModal.open}
        onClose={() => setSheetModal({ open: false, editing: null })}
        title={sheetModal.editing ? "Edit Price Sheet" : "New Price Sheet"}
        centered
      >
        <Stack gap="md">
          <TextInput
            label="Sheet Name"
            placeholder="e.g. FairPrice Listing"
            required
            value={sheetName}
            onChange={(e) => setSheetName(e.currentTarget.value)}
          />
          <MultiSelect
            label="Buyers"
            placeholder="Select one or more buyers..."
            searchable
            clearable
            data={buyerOptions}
            value={sheetBuyerIds}
            onChange={(vals) => {
              setSheetBuyerIds(vals);
              const validChainIds = new Set(
                (buyerChainsQuery.data?.chains || [])
                  .filter((ch) => vals.includes(ch.buyer_id))
                  .map((ch) => ch.id)
              );
              setSheetChainIds((prev) => prev.filter((id) => validChainIds.has(id)));
            }}
          />
          {(() => {
            const availableChains = (buyerChainsQuery.data?.chains || []).filter((ch) =>
              sheetBuyerIds.includes(ch.buyer_id)
            );
            if (availableChains.length === 0) return null;
            return (
              <MultiSelect
                label="Chains"
                placeholder="All Chains (leave empty for all)"
                clearable
                searchable
                data={availableChains.map((ch) => ({
                  value: ch.id,
                  label: ch.chain_name,
                }))}
                value={sheetChainIds}
                onChange={setSheetChainIds}
              />
            );
          })()}
          <TextInput
            label="Description"
            placeholder="Optional notes"
            value={sheetDesc}
            onChange={(e) => setSheetDesc(e.currentTarget.value)}
          />
          <Group justify="space-between">
            {sheetModal.editing ? (
              <Button
                color="red"
                variant="subtle"
                onClick={() => {
                  const target = sheetModal.editing!;
                  setSheetModal({ open: false, editing: null });
                  setDeleteConfirm({
                    type: "sheet",
                    id: target.id,
                    label: target.name,
                  });
                }}
              >
                Delete Sheet
              </Button>
            ) : (
              <Box />
            )}
            <Group>
              <Button
                variant="default"
                onClick={() => setSheetModal({ open: false, editing: null })}
              >
                Cancel
              </Button>
              <Button
                loading={saveSheetMutation.isPending}
                disabled={!sheetName.trim()}
                onClick={() => saveSheetMutation.mutate()}
              >
                Save Sheet
              </Button>
            </Group>
          </Group>
        </Stack>
      </Modal>

      {/* Move to Sheet Modal */}
      <Modal
        opened={Boolean(moveModal)}
        onClose={() => setMoveModal(null)}
        title="Move to Sheet"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            Move <strong>{moveModal?.item.product_sku}</strong> ({moveModal?.item.product_name}) to:
          </Text>
          <Select
            label="Target Sheet"
            placeholder="Select sheet..."
            data={siblingMoveTargets.map((s) => {
              const cl = getSheetChainLabel(s);
              return {
                value: s.id,
                label: cl ? `${s.name} (${cl})` : s.name,
              };
            })}
            value={moveModal?.targetSheetId || null}
            onChange={(val) =>
              setMoveModal((prev) => (prev ? { ...prev, targetSheetId: val } : null))
            }
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setMoveModal(null)}>
              Cancel
            </Button>
            <Button
              loading={moveItemMutation.isPending}
              disabled={!moveModal?.targetSheetId}
              onClick={() => {
                if (moveModal?.item.id && moveModal.targetSheetId) {
                  moveItemMutation.mutate({
                    itemId: moveModal.item.id,
                    targetSheetId: moveModal.targetSheetId,
                  });
                }
              }}
            >
              Move Item
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        opened={Boolean(deleteConfirm)}
        onClose={() => setDeleteConfirm(null)}
        title="Confirm Delete"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            Are you sure you want to delete <strong>{deleteConfirm?.label}</strong>?
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleteConfirm(null)}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={deleteMutation.isPending}
              onClick={() => {
                if (deleteConfirm) deleteMutation.mutate(deleteConfirm);
              }}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Paper>
  );
}

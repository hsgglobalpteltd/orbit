import { useEffect, useMemo, useRef, useState } from "react";
import { Autocomplete } from "@mantine/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as XLSX from "xlsx";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import {
  IconBrandTiktok,
  IconBuildingStore,
  IconCheck,
  IconChevronDown,
  IconClipboard,
  IconCopy,
  IconCurrencyDollar,
  IconDownload,
  IconEdit,
  IconPlus,
  IconSearch,
  IconShoppingBag,
  IconShoppingCart,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Avatar,
  Box,
  Button,
  Center,
  Checkbox,
  Divider,
  FileInput,
  Group,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Pagination,
  ScrollArea,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Tooltip,
  notifications,
} from "@/ui";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import {
  bulkUpdateCatalogProducts,
  createCatalogProduct,
  deleteCatalogProduct,
  fetchCatalogProductList,
  fetchSupplierBrands,
  updateCatalogProduct,
  updateCatalogProductLandPrice,
  uploadCatalogProductImage,
  type CatalogProductRecord,
  type CatalogProductStatus,
} from "@/lib/api";
import { generateCatalogProductPdfBlobUrl } from "../../../../shared/lib/pdfGenerator";

const STATUS_TABS = ["All", "Active", "Dormant", "Delist"] as const;

const STORAGE_CONDITION_OPTIONS = [
  "Ambient (15°C - 25°C)",
  "Cool & Dry (Below 25°C)",
  "Air-Conditioned (18°C - 22°C)",
  "Chilled (0°C - 4°C)",
  "Frozen (-18°C or below)",
  "Deep Frozen (-25°C or below)",
  "Room Temperature",
];

const UNIT_TYPE_OPTIONS = [
  "Bottle",
  "Can",
  "Box",
  "Jar",
  "Pouch",
  "Packet",
  "Sachet",
  "Tray",
  "Tin",
  "Tube",
  "Carton",
];

const PACKAGING_MATERIAL_OPTIONS = [
  "Glass",
  "Plastic (PET / HDPE)",
  "Aluminum",
  "Tin / Metal",
  "Paper / Cardboard",
  "Foil / Laminate",
  "Tetra Pak",
];

const HANDLING_OPTIONS = [
  "Fragile",
  "Keep Upright (This Side Up)",
  "Keep Dry",
  "Away from Sunlight / Heat",
  "Do Not Stack",
  "Heavy Package",
];

function toNumOrNull(val: number | string): number | null {
  if (val === "" || val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function CatalogProductsPage() {
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [statusTab, setStatusTab] = useState<string>("Active");
  const [salableFilter, setSalableFilter] = useState<string>("all");
  const [channelFilter, setChannelFilter] = useState<string>("all");
  const [brandFilter, setBrandFilter] = useState<string>("All");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CatalogProductRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CatalogProductRecord | null>(null);
  const [previewProduct, setPreviewProduct] = useState<CatalogProductRecord | null>(null);
  const [previewPdfUrl, setPreviewPdfUrl] = useState<string | null>(null);
  const [isGeneratingPreviewPdf, setIsGeneratingPreviewPdf] = useState(false);
  const [priceTarget, setPriceTarget] = useState<CatalogProductRecord | null>(null);
  const [newLandPrice, setNewLandPrice] = useState<number>(0);
  const [priceNote, setPriceNote] = useState("");
  const [downloadingExcel, setDownloadingExcel] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadRows, setUploadRows] = useState<Array<Record<string, unknown>>>([]);

  useEffect(() => {
    if (!previewProduct) {
      setPreviewPdfUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }
    let cancelled = false;
    setIsGeneratingPreviewPdf(true);
    (async () => {
      try {
        let sameBrandProducts: CatalogProductRecord[] = [];
        if (previewProduct.brand && previewProduct.brand.trim()) {
          const res = await fetchCatalogProductList({
            brand: previewProduct.brand.trim(),
            page: 1,
            pageSize: 50,
          });
          sameBrandProducts = (res.products || []).filter((x) => x.id !== previewProduct.id);
        }
        const url = await generateCatalogProductPdfBlobUrl({
          product: previewProduct,
          sameBrandProducts,
        });
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        setPreviewPdfUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      } catch (err) {
        if (!cancelled) {
          notifications.show({
            color: "red",
            title: "PDF Error",
            message: err instanceof Error ? err.message : "Failed to generate product PDF.",
          });
        }
      } finally {
        if (!cancelled) setIsGeneratingPreviewPdf(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [previewProduct]);

  // Form state
  const [sku, setSku] = useState("");
  const [productName, setProductName] = useState("");
  const [brand, setBrand] = useState<string | null>(null);
  const [category, setCategory] = useState("");
  const [uom, setUom] = useState("CTN");
  const [packSize, setPackSize] = useState("");
  const [singleBarcode, setSingleBarcode] = useState("");
  const [cartonBarcode, setCartonBarcode] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [imageFrontUrl, setImageFrontUrl] = useState("");
  const [imageSideUrl, setImageSideUrl] = useState("");
  const [imageBackUrl, setImageBackUrl] = useState("");
  const [imageNutritionUrl, setImageNutritionUrl] = useState("");
  const [activePhotoSlot, setActivePhotoSlot] = useState<"display" | "front" | "side" | "back" | "nutrition">("display");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<CatalogProductStatus>("Active");
  const [isSalable, setIsSalable] = useState(true);
  const [sellB2b, setSellB2b] = useState(true);
  const [sellB2c, setSellB2c] = useState(false);
  const [sellTiktok, setSellTiktok] = useState(false);
  const [sellShopee, setSellShopee] = useState(false);

  // Measurements (g & mm)
  const [cartonWeight, setCartonWeight] = useState("");
  const [singleWeightG, setSingleWeightG] = useState<number | string>("");
  const [volumeMl, setVolumeMl] = useState("");
  const [palletSize, setPalletSize] = useState<number | string>("");
  const [cartonLMm, setCartonLMm] = useState<number | string>("");
  const [cartonWMm, setCartonWMm] = useState<number | string>("");
  const [cartonHMm, setCartonHMm] = useState<number | string>("");
  const [eaFacingMm, setEaFacingMm] = useState<number | string>("");
  const [eaDepthMm, setEaDepthMm] = useState<number | string>("");
  const [eaHeightMm, setEaHeightMm] = useState<number | string>("");
  const [hasDisplayBox, setHasDisplayBox] = useState(false);
  const [displayBoxSameAsCarton, setDisplayBoxSameAsCarton] = useState(false);
  const [displayBoxLMm, setDisplayBoxLMm] = useState<number | string>("");
  const [displayBoxWMm, setDisplayBoxWMm] = useState<number | string>("");
  const [displayBoxHMm, setDisplayBoxHMm] = useState<number | string>("");

  const [shelfLife, setShelfLife] = useState<number | string>("");
  const [storageCondition, setStorageCondition] = useState<string | null>(null);
  const [eaUnitType, setEaUnitType] = useState<string | null>(null);
  const [packagingMaterial, setPackagingMaterial] = useState<string | null>(null);
  const [handlingFlags, setHandlingFlags] = useState<string[]>([]);

  const [copiedMeasurements, setCopiedMeasurements] = useState<{
    cartonWeight: string;
    singleWeightG: number | string;
    volumeMl: string;
    palletSize: number | string;
    cartonLMm: number | string;
    cartonWMm: number | string;
    cartonHMm: number | string;
    eaFacingMm: number | string;
    eaDepthMm: number | string;
    eaHeightMm: number | string;
    hasDisplayBox: boolean;
    displayBoxSameAsCarton: boolean;
    displayBoxLMm: number | string;
    displayBoxWMm: number | string;
    displayBoxHMm: number | string;
    category: string;
    shelfLife: number | string;
    storageCondition: string | null;
    eaUnitType: string | null;
    packagingMaterial: string | null;
    handlingFlags: string[];
  } | null>(null);

  const handleCopyMeasurements = () => {
    setCopiedMeasurements({
      cartonWeight,
      singleWeightG,
      volumeMl,
      palletSize,
      cartonLMm,
      cartonWMm,
      cartonHMm,
      eaFacingMm,
      eaDepthMm,
      eaHeightMm,
      hasDisplayBox,
      displayBoxSameAsCarton,
      displayBoxLMm,
      displayBoxWMm,
      displayBoxHMm,
      category,
      shelfLife,
      storageCondition,
      eaUnitType,
      packagingMaterial,
      handlingFlags: [...handlingFlags],
    });
    notifications.show({
      title: "Copied",
      message: "Measurements & packaging values copied.",
      color: "green",
    });
  };

  const handlePasteMeasurements = () => {
    if (!copiedMeasurements) return;
    setCartonWeight(copiedMeasurements.cartonWeight);
    setSingleWeightG(copiedMeasurements.singleWeightG);
    setVolumeMl(copiedMeasurements.volumeMl);
    setPalletSize(copiedMeasurements.palletSize);
    setCartonLMm(copiedMeasurements.cartonLMm);
    setCartonWMm(copiedMeasurements.cartonWMm);
    setCartonHMm(copiedMeasurements.cartonHMm);
    setEaFacingMm(copiedMeasurements.eaFacingMm);
    setEaDepthMm(copiedMeasurements.eaDepthMm);
    setEaHeightMm(copiedMeasurements.eaHeightMm);
    setHasDisplayBox(copiedMeasurements.hasDisplayBox);
    setDisplayBoxSameAsCarton(copiedMeasurements.displayBoxSameAsCarton);
    setDisplayBoxLMm(copiedMeasurements.displayBoxLMm);
    setDisplayBoxWMm(copiedMeasurements.displayBoxWMm);
    setDisplayBoxHMm(copiedMeasurements.displayBoxHMm);
    setCategory(copiedMeasurements.category);
    setShelfLife(copiedMeasurements.shelfLife);
    setStorageCondition(copiedMeasurements.storageCondition);
    setEaUnitType(copiedMeasurements.eaUnitType);
    setPackagingMaterial(copiedMeasurements.packagingMaterial);
    setHandlingFlags([...copiedMeasurements.handlingFlags]);
    notifications.show({
      title: "Pasted",
      message: "Measurements & packaging values pasted.",
      color: "green",
    });
  };

  const [pageSizeStr, setPageSizeStr] = useState<string>("15");
  const pageSize = Number(pageSizeStr) || 15;

  const productsQuery = useQuery({
    queryKey: ["catalog-products", statusTab, salableFilter, channelFilter, brandFilter, search, page, pageSize],
    queryFn: () =>
      fetchCatalogProductList({
        status: statusTab,
        salable: salableFilter,
        channel: channelFilter,
        brand: brandFilter,
        search: search.trim() || undefined,
        page,
        pageSize,
      }),
  });

  const supplierBrandsQuery = useQuery({
    queryKey: ["supplier-brands", "all-for-catalog"],
    queryFn: () => fetchSupplierBrands(),
  });

  const supplierBrandOptions = useMemo(() => {
    const names = Array.from(
      new Set(
        (supplierBrandsQuery.data?.brands || [])
          .map((b) => String(b.brand_name || "").trim())
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b));
    return names.map((b) => ({ value: b, label: b }));
  }, [supplierBrandsQuery.data]);

  const openNew = () => {
    setEditing(null);
    setSku("");
    setProductName("");
    setBrand(null);
    setCategory("");
    setUom("CTN");
    setPackSize("");
    setSingleBarcode("");
    setCartonBarcode("");
    setImageUrl("");
    setImageFrontUrl("");
    setImageSideUrl("");
    setImageBackUrl("");
    setImageNutritionUrl("");
    setDescription("");
    setStatus("Active");
    setIsSalable(true);
    setSellB2b(true);
    setSellB2c(false);
    setSellTiktok(false);
    setSellShopee(false);
    setCartonWeight("");
    setSingleWeightG("");
    setVolumeMl("");
    setPalletSize("");
    setCartonLMm("");
    setCartonWMm("");
    setCartonHMm("");
    setEaFacingMm("");
    setEaDepthMm("");
    setEaHeightMm("");
    setHasDisplayBox(false);
    setDisplayBoxSameAsCarton(false);
    setDisplayBoxLMm("");
    setDisplayBoxWMm("");
    setDisplayBoxHMm("");
    setShelfLife("");
    setStorageCondition(null);
    setEaUnitType(null);
    setPackagingMaterial(null);
    setHandlingFlags([]);
    setModalOpen(true);
  };

  const openEdit = (p: CatalogProductRecord) => {
    setEditing(p);
    setSku(p.sku);
    setProductName((p.product_name || "").toUpperCase());
    setBrand(p.brand ? p.brand : null);
    setCategory(p.category || "");
    setUom(p.uom || "CTN");
    setPackSize(p.pack_size || "");
    setSingleBarcode(p.single_barcode || "");
    setCartonBarcode(p.carton_barcode || "");
    setImageUrl(p.image_url || "");
    setImageFrontUrl(p.image_front_url || "");
    setImageSideUrl(p.image_side_url || "");
    setImageBackUrl(p.image_back_url || "");
    setImageNutritionUrl(p.image_nutrition_url || "");
    setDescription(p.description || "");
    setStatus((p.status as CatalogProductStatus) || "Active");
    setIsSalable(p.is_salable !== false);
    setSellB2b(p.sell_b2b !== false);
    setSellB2c(p.sell_b2c === true);
    setSellTiktok(p.sell_tiktok === true);
    setSellShopee(p.sell_shopee === true);
    setCartonWeight(p.carton_weight || "");
    setSingleWeightG(p.single_weight_g ?? "");
    setVolumeMl(p.volume_ml ? String(p.volume_ml) : "");
    setPalletSize(p.pallet_size ?? "");
    setCartonLMm(p.carton_l_mm ?? "");
    setCartonWMm(p.carton_w_mm ?? "");
    setCartonHMm(p.carton_h_mm ?? "");
    setEaFacingMm(p.ea_facing_mm ?? "");
    setEaDepthMm(p.ea_depth_mm ?? "");
    setEaHeightMm(p.ea_height_mm ?? "");
    setHasDisplayBox(p.has_display_box === true);
    setDisplayBoxSameAsCarton(p.display_box_same_as_carton === true);
    setDisplayBoxLMm(p.display_box_l_mm ?? "");
    setDisplayBoxWMm(p.display_box_w_mm ?? "");
    setDisplayBoxHMm(p.display_box_h_mm ?? "");
    const numericShelf = String(p.shelf_life || "").replace(/[^\d]/g, "");
    setShelfLife(numericShelf ? Number(numericShelf) : "");
    setStorageCondition(p.storage_condition ? p.storage_condition : null);
    setEaUnitType(p.ea_unit_type ? p.ea_unit_type : null);
    setPackagingMaterial(p.packaging_material ? p.packaging_material : null);
    setHandlingFlags(Array.isArray(p.handling_flags) ? p.handling_flags : []);
    setModalOpen(true);
  };

  const uploadImageMutation = useMutation({
    mutationFn: (vars: { base64: string; slot: "display" | "front" | "side" | "back" | "nutrition" }) =>
      uploadCatalogProductImage(vars.base64, sku.trim(), vars.slot),
    onSuccess: (res, vars) => {
      if (vars.slot === "front") setImageFrontUrl(res.image_url);
      else if (vars.slot === "side") setImageSideUrl(res.image_url);
      else if (vars.slot === "back") setImageBackUrl(res.image_url);
      else if (vars.slot === "nutrition") setImageNutritionUrl(res.image_url);
      else setImageUrl(res.image_url);
      notifications.show({
        color: "green",
        title: "Image Uploaded",
        message: `Product ${vars.slot} photo uploaded.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Upload Failed", message: err.message });
    },
  });

  const handleImageFile = (
    file: File | undefined,
    slot: "display" | "front" | "side" | "back" | "nutrition"
  ) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        uploadImageMutation.mutate({ base64: reader.result, slot });
      }
    };
    reader.readAsDataURL(file);
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const cL = toNumOrNull(cartonLMm);
      const cW = toNumOrNull(cartonWMm);
      const cH = toNumOrNull(cartonHMm);
      const payload = {
        sku: sku.trim().toUpperCase(),
        product_name: productName.trim().toUpperCase(),
        brand: (brand || "").trim(),
        category: category.trim(),
        uom: uom.trim() || "CTN",
        pack_size: packSize.trim(),
        single_barcode: singleBarcode.trim(),
        carton_barcode: cartonBarcode.trim(),
        image_url: imageUrl.trim(),
        image_front_url: imageFrontUrl.trim(),
        image_side_url: imageSideUrl.trim(),
        image_back_url: imageBackUrl.trim(),
        image_nutrition_url: imageNutritionUrl.trim(),
        description: description.trim(),
        status,
        is_salable: isSalable,
        sell_b2b: sellB2b,
        sell_b2c: sellB2c,
        sell_tiktok: sellTiktok,
        sell_shopee: sellShopee,
        carton_weight: cartonWeight.trim(),
        single_weight_g: toNumOrNull(singleWeightG),
        volume_ml: volumeMl.trim(),
        pallet_size: toNumOrNull(palletSize),
        carton_l_mm: cL,
        carton_w_mm: cW,
        carton_h_mm: cH,
        ea_facing_mm: toNumOrNull(eaFacingMm),
        ea_depth_mm: toNumOrNull(eaDepthMm),
        ea_height_mm: toNumOrNull(eaHeightMm),
        has_display_box: hasDisplayBox,
        display_box_same_as_carton: hasDisplayBox ? displayBoxSameAsCarton : false,
        display_box_l_mm: hasDisplayBox ? (displayBoxSameAsCarton ? cL : toNumOrNull(displayBoxLMm)) : null,
        display_box_w_mm: hasDisplayBox ? (displayBoxSameAsCarton ? cW : toNumOrNull(displayBoxWMm)) : null,
        display_box_h_mm: hasDisplayBox ? (displayBoxSameAsCarton ? cH : toNumOrNull(displayBoxHMm)) : null,
        shelf_life: shelfLife === "" || shelfLife === null ? "" : String(shelfLife).trim(),
        storage_condition: (storageCondition || "").trim(),
        ea_unit_type: (eaUnitType || "").trim(),
        packaging_material: (packagingMaterial || "").trim(),
        handling_flags: handlingFlags,
      };
      if (editing) {
        return updateCatalogProduct(editing.id, payload);
      }
      return createCatalogProduct(payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["catalog-products"] });
      setModalOpen(false);
      notifications.show({
        color: "green",
        title: editing ? "Product Updated" : "Product Created",
        message: `${sku.trim().toUpperCase()} saved to Catalog Products.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const landPriceMutation = useMutation({
    mutationFn: () => {
      if (!priceTarget) throw new Error("No product selected.");
      return updateCatalogProductLandPrice(priceTarget.id, {
        land_price: Number(newLandPrice) || 0,
        note: priceNote.trim() || undefined,
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["catalog-products"] });
      setPriceTarget(res.product || null);
      setPriceNote("");
      notifications.show({
        color: "green",
        title: "Land Price Updated",
        message: "Land price and audit log saved.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Update Failed", message: err.message });
    },
  });

  const bulkUploadMutation = useMutation({
    mutationFn: (items: Array<Record<string, unknown>>) =>
      bulkUpdateCatalogProducts({ items }),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["catalog-products"] });
      setUploadOpen(false);
      setUploadFile(null);
      setUploadRows([]);
      notifications.show({
        color: "green",
        title: "Bulk Update Complete",
        message: `Updated ${res.updated_count} product(s)${res.skipped_count ? ` (${res.skipped_count} skipped)` : ""}.`,
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Upload Failed", message: err.message });
    },
  });

  const handleDownloadEditFile = async () => {
    setDownloadingExcel(true);
    try {
      const res = await fetchCatalogProductList({ page: 1, pageSize: 5000 });
      const all = res.products || [];
      const rows = all.map((p) => ({
        sku: p.sku || "",
        product_name: p.product_name || "",
        brand: p.brand || "",
        category: p.category || "",
        uom: p.uom || "CTN",
        pack_size: p.pack_size || "",
        single_barcode: p.single_barcode || "",
        carton_barcode: p.carton_barcode || "",
        land_price: Number(p.land_price || 0),
        status: p.status || "Active",
        is_salable: p.is_salable !== false ? "YES" : "NO",
        sell_b2b: p.sell_b2b !== false ? "YES" : "NO",
        sell_b2c: p.sell_b2c !== false ? "YES" : "NO",
        sell_tiktok: p.sell_tiktok === true ? "YES" : "NO",
        sell_shopee: p.sell_shopee === true ? "YES" : "NO",
        carton_weight: p.carton_weight || "",
        single_weight_g: p.single_weight_g ?? "",
        volume_ml: p.volume_ml || "",
        pallet_size: p.pallet_size ?? "",
        carton_l_mm: p.carton_l_mm ?? "",
        carton_w_mm: p.carton_w_mm ?? "",
        carton_h_mm: p.carton_h_mm ?? "",
        ea_facing_mm: p.ea_facing_mm ?? "",
        ea_depth_mm: p.ea_depth_mm ?? "",
        ea_height_mm: p.ea_height_mm ?? "",
        ea_unit_type: p.ea_unit_type || "",
        packaging_material: p.packaging_material || "",
        shelf_life: p.shelf_life || "",
        storage_condition: p.storage_condition || "",
        description: p.description || "",
        image_url: p.image_url || "",
      }));
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "CatalogProducts");
      XLSX.writeFile(wb, `Catalog_Products_Edit_${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Download Failed",
        message: err instanceof Error ? err.message : "Failed to export Excel.",
      });
    } finally {
      setDownloadingExcel(false);
    }
  };

  const handleParseUploadFile = async (file: File | null) => {
    setUploadFile(file);
    if (!file) {
      setUploadRows([]);
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: "" });
      const cleaned = rawRows.filter((r) => String(r.sku || r.SKU || "").trim() !== "");
      setUploadRows(
        cleaned.map((r) => ({
          ...r,
          sku: String(r.sku || r.SKU || "").trim().toUpperCase(),
        }))
      );
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Parse Failed",
        message: err instanceof Error ? err.message : "Invalid Excel file.",
      });
      setUploadRows([]);
    }
  };

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteCatalogProduct(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ["catalog-products"] });
      const prev = queryClient.getQueriesData<{ products: CatalogProductRecord[]; total: number }>({
        queryKey: ["catalog-products"],
      });
      queryClient.setQueriesData<{ products: CatalogProductRecord[]; total: number }>(
        { queryKey: ["catalog-products"] },
        (old) =>
          old && Array.isArray(old.products)
            ? {
                ...old,
                products: old.products.filter((p) => p.id !== id),
                total: Math.max(0, (old.total || 0) - 1),
              }
            : old
      );
      setDeleteTarget(null);
      return { prev };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["catalog-products"] });
      notifications.show({ color: "green", title: "Deleted", message: "Product removed from catalog." });
    },
    onError: (err: Error, _v, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const products = productsQuery.data?.products || [];
  const totalPages = productsQuery.data?.total_pages || 1;
  const total = productsQuery.data?.total || 0;

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      const cat = String(p.category || "").trim();
      if (cat && cat !== "-") set.add(cat);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [products]);

  return (
    <PageContainer
      title="Catalog Products"
      subtitle="Standalone active product catalog (Active, Dormant, Delist, Salable, Trade / Retail)."
      headerRight={
        <SplitActionButton
          label="Add Product"
          leftSection={<IconPlus size={14} />}
          loading={downloadingExcel}
          onClick={openNew}
        >
          <Menu.Item
            leftSection={<IconDownload size={14} />}
            onClick={() => void handleDownloadEditFile()}
          >
            Download Edit File
          </Menu.Item>
          <Menu.Item
            leftSection={<IconUpload size={14} />}
            onClick={() => {
              setUploadFile(null);
              setUploadRows([]);
              setUploadOpen(true);
            }}
          >
            Upload Change
          </Menu.Item>
        </SplitActionButton>
      }
    >
      <Stack gap="sm" h="100%">
        <Group justify="space-between" wrap="wrap" gap="xs">
          <Tabs
            value={statusTab}
            onChange={(val) => {
              setStatusTab(val || "All");
              setPage(1);
            }}
          >
            <Tabs.List>
              {STATUS_TABS.map((tab) => (
                <Tabs.Tab key={tab} value={tab}>
                  {tab}
                </Tabs.Tab>
              ))}
            </Tabs.List>
          </Tabs>

          <Group gap="xs">
            <Select
              size="xs"
              w={140}
              value={channelFilter}
              onChange={(v) => {
                setChannelFilter(v || "all");
                setPage(1);
              }}
              data={[
                { value: "all", label: "All Channels" },
                { value: "b2b", label: "Trade" },
                { value: "b2c", label: "Retail" },
                { value: "tiktok", label: "TikTok" },
                { value: "shopee", label: "Shopee" },
                { value: "both", label: "Trade & Retail" },
              ]}
            />
            <Select
              size="xs"
              w={140}
              value={salableFilter}
              onChange={(v) => {
                setSalableFilter(v || "all");
                setPage(1);
              }}
              data={[
                { value: "all", label: "All Salability" },
                { value: "salable", label: "Salable Only" },
                { value: "non_salable", label: "Non-Salable" },
              ]}
            />
            <Select
              size="xs"
              w={160}
              searchable
              value={brandFilter}
              onChange={(v) => {
                setBrandFilter(v || "All");
                setPage(1);
              }}
              data={[{ value: "All", label: "All Brands" }, ...supplierBrandOptions]}
            />
            <TextInput
              size="xs"
              w={220}
              placeholder="Search"
              leftSection={<IconSearch size={14} />}
              value={search}
              onChange={(e) => {
                setSearch(e.currentTarget.value);
                setPage(1);
              }}
            />
          </Group>
        </Group>

        <Box
          style={{
            flex: 1,
            minHeight: 0,
            display: "flex",
            flexDirection: "column",
            border: "1px solid var(--mantine-color-default-border)",
            borderRadius: "var(--mantine-radius-default)",
            overflow: "hidden",
          }}
        >
          <ScrollArea flex={1}>
            <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
              <Table.Thead bg="var(--mantine-color-body)">
              <Table.Tr>
                <Table.Th w={48}></Table.Th>
                <Table.Th w={140}>SKU</Table.Th>
                <Table.Th>Product Name</Table.Th>
                <Table.Th w={130}>Brand</Table.Th>
                <Table.Th w={105}>Pack / UOM</Table.Th>
                <Table.Th w={140}>Barcodes</Table.Th>
                <Table.Th w={95} ta="right">Land Price</Table.Th>
                <Table.Th w={75}>Status</Table.Th>
                <Table.Th w={110}>Sell Channel</Table.Th>
                <Table.Th w={165}>Action</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {productsQuery.isLoading ? (
                <Table.Tr>
                  <Table.Td colSpan={10}>
                    <Text size="sm" c="dimmed" ta="center" py="lg">
                      Loading catalog products...
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ) : products.length === 0 ? (
                <Table.Tr>
                  <Table.Td colSpan={10}>
                    <Text size="sm" c="dimmed" ta="center" py="lg">
                      No catalog products match the current filter.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ) : (
                products.map((p) => (
                  <Table.Tr key={p.id}>
                    <Table.Td>
                      <Avatar src={p.image_url || undefined} size={32} radius="sm">
                        {p.sku.slice(0, 2)}
                      </Avatar>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" fw={600}>
                        {p.sku}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm">{(p.product_name || "").toUpperCase()}</Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {p.brand || "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs">
                        {p.pack_size ? `${p.pack_size} / ${p.uom}` : p.uom || "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {p.single_barcode || p.carton_barcode
                          ? [p.single_barcode, p.carton_barcode].filter(Boolean).join(" / ")
                          : "-"}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">
                      <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                        ${Number(p.land_price || 0).toFixed(2)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        <Tooltip label={p.status || "Active"} withArrow>
                          <Box
                            display="inline-flex"
                            style={{
                              color:
                                p.status === "Active"
                                  ? "var(--mantine-color-green-6)"
                                  : "var(--mantine-color-gray-5)",
                            }}
                          >
                            <IconCheck size={16} stroke={2.2} />
                          </Box>
                        </Tooltip>
                        <Tooltip
                          label={p.is_salable !== false ? "Salable" : "Non-Salable"}
                          withArrow
                        >
                          <Box
                            display="inline-flex"
                            style={{
                              color:
                                p.is_salable !== false
                                  ? "var(--mantine-color-green-6)"
                                  : "var(--mantine-color-gray-5)",
                            }}
                          >
                            <IconCurrencyDollar size={16} stroke={2} />
                          </Box>
                        </Tooltip>
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        {p.sell_b2b !== false && (
                          <Tooltip label="Sell to Trade" withArrow>
                            <Box
                              display="inline-flex"
                              style={{ color: "var(--mantine-color-blue-6)" }}
                            >
                              <IconBuildingStore size={15} stroke={1.9} />
                            </Box>
                          </Tooltip>
                        )}
                        {p.sell_b2c === true && (
                          <Tooltip label="Sell to Retail" withArrow>
                            <Box
                              display="inline-flex"
                              style={{ color: "var(--mantine-color-teal-6)" }}
                            >
                              <IconShoppingCart size={15} stroke={1.9} />
                            </Box>
                          </Tooltip>
                        )}
                        {p.sell_tiktok === true && (
                          <Tooltip label="Sell to TikTok" withArrow>
                            <Box
                              display="inline-flex"
                              style={{ color: "var(--mantine-color-dark-7)" }}
                            >
                              <IconBrandTiktok size={15} stroke={1.9} />
                            </Box>
                          </Tooltip>
                        )}
                        {p.sell_shopee === true && (
                          <Tooltip label="Sell to Shopee" withArrow>
                            <Box
                              display="inline-flex"
                              style={{ color: "#ee4d2d" }}
                            >
                              <IconShoppingBag size={15} stroke={1.9} />
                            </Box>
                          </Tooltip>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td>
                      <SplitActionButton
                        label="Preview Items"
                        onClick={() => setPreviewProduct(p)}
                      >
                        <Menu.Item
                          leftSection={<IconEdit size={14} />}
                          onClick={() => openEdit(p)}
                        >
                          Edit
                        </Menu.Item>
                        <Menu.Item
                          leftSection={<IconCurrencyDollar size={14} />}
                          onClick={() => {
                            setPriceTarget(p);
                            setNewLandPrice(Number(p.land_price) || 0);
                            setPriceNote("");
                          }}
                        >
                          Edit Price
                        </Menu.Item>
                        <Menu.Item
                          color="red"
                          leftSection={<IconTrash size={14} />}
                          onClick={() => setDeleteTarget(p)}
                        >
                          Delete
                        </Menu.Item>
                      </SplitActionButton>
                    </Table.Td>
                  </Table.Tr>
                ))
              )}
            </Table.Tbody>
          </Table>
          </ScrollArea>

          <TablePaginationFooter
            page={page}
            totalPages={totalPages}
            pageSize={pageSizeStr}
            onPageChange={setPage}
            onPageSizeChange={setPageSizeStr}
            totalCount={total}
            countLabel="Products"
          />
        </Box>
      </Stack>

      {/* Add / Edit Product Modal */}
      <Modal
        opened={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Product — ${editing.sku}` : "Add Catalog Product"}
        size="lg"
        centered
      >
        <Stack gap="sm">
          {/* Image Upload & Thumbnail Preview */}
          <Group gap="md" align="center">
            <Avatar src={imageUrl || undefined} size={64} radius="md">
              {(sku || "PR").slice(0, 2)}
            </Avatar>
            <Stack gap={4}>
              <Text size="xs" fw={600}>
                Display Photo
              </Text>
              <Group gap="xs">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    handleImageFile(e.currentTarget.files?.[0], activePhotoSlot);
                    e.currentTarget.value = "";
                  }}
                />
                <Button
                  size="xs"
                  variant="default"
                  leftSection={<IconUpload size={14} />}
                  loading={uploadImageMutation.isPending && activePhotoSlot === "display"}
                  onClick={() => {
                    setActivePhotoSlot("display");
                    fileInputRef.current?.click();
                  }}
                >
                  Upload Display
                </Button>
                {imageUrl && (
                  <Button size="xs" variant="subtle" color="red" onClick={() => setImageUrl("")}>
                    Remove
                  </Button>
                )}
              </Group>
            </Stack>
          </Group>

          {/* 4 Extra Product Photos: Front, Side, Back, Nutrition */}
          <SimpleGrid cols={4} spacing="xs">
            {(
              [
                { slot: "front", label: "Front", value: imageFrontUrl, setter: setImageFrontUrl },
                { slot: "side", label: "Side", value: imageSideUrl, setter: setImageSideUrl },
                { slot: "back", label: "Back", value: imageBackUrl, setter: setImageBackUrl },
                { slot: "nutrition", label: "Nutrition", value: imageNutritionUrl, setter: setImageNutritionUrl },
              ] as const
            ).map((item) => (
              <Stack key={item.slot} gap={4} align="center" style={{ border: "1px solid var(--mantine-color-gray-3)", borderRadius: 6, padding: 8 }}>
                <Avatar src={item.value || undefined} size={48} radius="sm">
                  {item.label.slice(0, 2).toUpperCase()}
                </Avatar>
                <Text size="xs" fw={600}>
                  {item.label}
                </Text>
                <Group gap={4}>
                  <Button
                    size="compact-xs"
                    variant="default"
                    loading={uploadImageMutation.isPending && activePhotoSlot === item.slot}
                    onClick={() => {
                      setActivePhotoSlot(item.slot);
                      fileInputRef.current?.click();
                    }}
                  >
                    Upload
                  </Button>
                  {item.value && (
                    <Button
                      size="compact-xs"
                      variant="subtle"
                      color="red"
                      px={4}
                      onClick={() => item.setter("")}
                    >
                      ×
                    </Button>
                  )}
                </Group>
              </Stack>
            ))}
          </SimpleGrid>

          <SimpleGrid cols={2} spacing="sm">
            <TextInput
              label="Internal SKU"
              required
              value={sku}
              onChange={(e) => setSku(e.currentTarget.value.toUpperCase())}
            />
            <Select
              label="Brand"
              placeholder="Select supplier brand"
              clearable
              searchable
              value={brand}
              onChange={setBrand}
              data={supplierBrandOptions}
            />
          </SimpleGrid>

          <TextInput
            label="Product Name"
            required
            value={productName}
            onChange={(e) => setProductName(e.currentTarget.value.toUpperCase())}
          />

          <SimpleGrid cols={3} spacing="sm">
            <Select
              label="Status"
              value={status}
              onChange={(v) => setStatus((v as CatalogProductStatus) || "Active")}
              data={["Active", "Dormant", "Delist"]}
            />
            <TextInput label="UOM" value={uom} onChange={(e) => setUom(e.currentTarget.value)} />
            <TextInput
              label="Pack Size"
              placeholder="e.g. 12"
              value={packSize}
              onChange={(e) => setPackSize(e.currentTarget.value)}
            />
          </SimpleGrid>

          <Switch
            label="Salable"
            checked={isSalable}
            onChange={(e) => setIsSalable(e.currentTarget.checked)}
          />

          <SimpleGrid cols={4} spacing="sm">
            <Switch
              label="Sell to Trade"
              checked={sellB2b}
              onChange={(e) => setSellB2b(e.currentTarget.checked)}
            />
            <Switch
              label="Sell to Retail"
              checked={sellB2c}
              onChange={(e) => setSellB2c(e.currentTarget.checked)}
            />
            <Switch
              label="TikTok"
              checked={sellTiktok}
              onChange={(e) => setSellTiktok(e.currentTarget.checked)}
            />
            <Switch
              label="Shopee"
              checked={sellShopee}
              onChange={(e) => setSellShopee(e.currentTarget.checked)}
            />
          </SimpleGrid>

          <SimpleGrid cols={2} spacing="sm">
            <TextInput
              label="Single Barcode"
              value={singleBarcode}
              onChange={(e) => setSingleBarcode(e.currentTarget.value)}
            />
            <TextInput
              label="Carton Barcode"
              value={cartonBarcode}
              onChange={(e) => setCartonBarcode(e.currentTarget.value)}
            />
          </SimpleGrid>

          <Group justify="space-between" align="center" gap="xs">
            <Divider label="Measurements" labelPosition="left" flex={1} />
            <Group gap={4}>
              <Tooltip label="Copy Measurements">
                <ActionIcon
                  size="sm"
                  variant="default"
                  aria-label="Copy Measurements"
                  onClick={handleCopyMeasurements}
                >
                  <IconCopy size={14} stroke={1.6} />
                </ActionIcon>
              </Tooltip>
              <Tooltip label="Paste Measurements">
                <ActionIcon
                  size="sm"
                  variant="default"
                  aria-label="Paste Measurements"
                  disabled={!copiedMeasurements}
                  onClick={handlePasteMeasurements}
                >
                  <IconClipboard size={14} stroke={1.6} />
                </ActionIcon>
              </Tooltip>
            </Group>
          </Group>

          {/* 1. Single Unit (EA) */}
          <SimpleGrid cols={3} spacing="sm">
            <TextInput
              label="Net Weight"
              placeholder="e.g. 400g, 250ml, 1kg"
              value={volumeMl}
              onChange={(e) => setVolumeMl(e.currentTarget.value)}
            />
            <Select
              label="Unit Type"
              placeholder="Bottle, Can, Box, Pouch..."
              clearable
              searchable
              value={eaUnitType}
              onChange={setEaUnitType}
              data={UNIT_TYPE_OPTIONS}
            />
            <Select
              label="Packaging Material"
              placeholder="Glass, Plastic, Aluminum..."
              clearable
              searchable
              value={packagingMaterial}
              onChange={setPackagingMaterial}
              data={PACKAGING_MATERIAL_OPTIONS}
            />
          </SimpleGrid>

          <SimpleGrid cols={4} spacing="sm">
            <NumberInput
              label="Single Weight"
              hideControls
              value={singleWeightG}
              onChange={setSingleWeightG}
              rightSection={
                <Text size="xs" c="dimmed" pr={4}>
                  g
                </Text>
              }
              rightSectionWidth={28}
            />
            <NumberInput
              label="Single Facing"
              hideControls
              value={eaFacingMm}
              onChange={setEaFacingMm}
              rightSection={
                <Text size="xs" c="dimmed" pr={4}>
                  mm
                </Text>
              }
              rightSectionWidth={34}
            />
            <NumberInput
              label="Single Depth"
              hideControls
              value={eaDepthMm}
              onChange={setEaDepthMm}
              rightSection={
                <Text size="xs" c="dimmed" pr={4}>
                  mm
                </Text>
              }
              rightSectionWidth={34}
            />
            <NumberInput
              label="Single Height"
              hideControls
              value={eaHeightMm}
              onChange={setEaHeightMm}
              rightSection={
                <Text size="xs" c="dimmed" pr={4}>
                  mm
                </Text>
              }
              rightSectionWidth={34}
            />
          </SimpleGrid>

          {/* 2. Carton & Display Box */}
          <SimpleGrid cols={4} spacing="sm">
            <TextInput
              label="Carton Weight"
              placeholder="e.g. 3200"
              value={cartonWeight}
              onChange={(e) => setCartonWeight(e.currentTarget.value.replace(/[^\d.]/g, ""))}
              rightSection={
                <Text size="xs" c="dimmed" pr={4}>
                  g
                </Text>
              }
              rightSectionWidth={28}
            />
            <NumberInput
              label="Carton L"
              hideControls
              value={cartonLMm}
              onChange={setCartonLMm}
              rightSection={
                <Text size="xs" c="dimmed" pr={4}>
                  mm
                </Text>
              }
              rightSectionWidth={34}
            />
            <NumberInput
              label="Carton W"
              hideControls
              value={cartonWMm}
              onChange={setCartonWMm}
              rightSection={
                <Text size="xs" c="dimmed" pr={4}>
                  mm
                </Text>
              }
              rightSectionWidth={34}
            />
            <NumberInput
              label="Carton H"
              hideControls
              value={cartonHMm}
              onChange={setCartonHMm}
              rightSection={
                <Text size="xs" c="dimmed" pr={4}>
                  mm
                </Text>
              }
              rightSectionWidth={34}
            />
          </SimpleGrid>

          <Group gap="lg">
            <Switch
              label="Has Display Box"
              checked={hasDisplayBox}
              onChange={(e) => setHasDisplayBox(e.currentTarget.checked)}
            />
            {hasDisplayBox && (
              <Switch
                label="Display Box Same Size as Carton"
                checked={displayBoxSameAsCarton}
                onChange={(e) => setDisplayBoxSameAsCarton(e.currentTarget.checked)}
              />
            )}
          </Group>

          {hasDisplayBox && !displayBoxSameAsCarton && (
            <SimpleGrid cols={3} spacing="sm">
              <NumberInput
                label="Display Box L"
                hideControls
                value={displayBoxLMm}
                onChange={setDisplayBoxLMm}
                rightSection={
                  <Text size="xs" c="dimmed" pr={4}>
                    mm
                  </Text>
                }
                rightSectionWidth={34}
              />
              <NumberInput
                label="Display Box W"
                hideControls
                value={displayBoxWMm}
                onChange={setDisplayBoxWMm}
                rightSection={
                  <Text size="xs" c="dimmed" pr={4}>
                    mm
                  </Text>
                }
                rightSectionWidth={34}
              />
              <NumberInput
                label="Display Box H"
                hideControls
                value={displayBoxHMm}
                onChange={setDisplayBoxHMm}
                rightSection={
                  <Text size="xs" c="dimmed" pr={4}>
                    mm
                  </Text>
                }
                rightSectionWidth={34}
              />
            </SimpleGrid>
          )}

          {/* 3. Pallet & Storage */}
          <SimpleGrid cols={2} spacing="sm">
            <NumberInput
              label="Pallet Size"
              hideControls
              allowDecimal={false}
              value={palletSize}
              onChange={setPalletSize}
              rightSection={
                <Text size="xs" c="dimmed" pr={4}>
                  CTN
                </Text>
              }
              rightSectionWidth={38}
            />
            <NumberInput
              label="Shelf Life"
              hideControls
              allowDecimal={false}
              value={shelfLife}
              onChange={setShelfLife}
              rightSection={
                <Text size="xs" c="dimmed" pr={4}>
                  Months
                </Text>
              }
              rightSectionWidth={56}
            />
          </SimpleGrid>

          <SimpleGrid cols={2} spacing="sm">
            <Autocomplete
              label="Category"
              placeholder="Select or type category"
              clearable
              data={categoryOptions}
              value={category}
              onChange={setCategory}
            />
            <Select
              label="Storage Condition"
              placeholder="Select condition"
              clearable
              searchable
              value={storageCondition}
              onChange={setStorageCondition}
              data={
                storageCondition && !STORAGE_CONDITION_OPTIONS.includes(storageCondition)
                  ? [storageCondition, ...STORAGE_CONDITION_OPTIONS]
                  : STORAGE_CONDITION_OPTIONS
              }
            />
          </SimpleGrid>

          <Checkbox.Group
            label="Handling Precautions"
            value={handlingFlags}
            onChange={setHandlingFlags}
          >
            <SimpleGrid cols={3} spacing="xs" mt={4}>
              {HANDLING_OPTIONS.map((opt) => (
                <Checkbox
                  key={opt}
                  value={opt}
                  label={opt === "Keep Upright (This Side Up)" ? "Keep Upright" : opt}
                  size="xs"
                />
              ))}
            </SimpleGrid>
          </Checkbox.Group>

          <Textarea
            label="Description"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
          />

          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={saveMutation.isPending}
              disabled={!sku.trim() || !productName.trim()}
              onClick={() => saveMutation.mutate()}
            >
              {editing ? "Save Changes" : "Create Product"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Product Preview PDF Modal */}
      <PdfModule
        opened={Boolean(previewProduct)}
        onClose={() => setPreviewProduct(null)}
        title={previewProduct ? `Product Spec — ${previewProduct.sku}` : "Product Spec"}
        pdfUrl={previewPdfUrl}
        loading={isGeneratingPreviewPdf}
      />

      {/* Edit Land Price & Logs Modal */}
      <Modal
        opened={Boolean(priceTarget)}
        onClose={() => setPriceTarget(null)}
        title={`Edit Land Price — ${priceTarget?.sku || ""}`}
        size="md"
        centered
      >
        {priceTarget && (
          <Stack gap="sm">
            <Text size="xs" c="dimmed">
              {priceTarget.product_name}
            </Text>
            <Group grow>
              <TextInput
                label="Current Land Price"
                value={`$${Number(priceTarget.land_price || 0).toFixed(2)}`}
                disabled
              />
              <NumberInput
                label="New Land Price"
                min={0}
                decimalScale={2}
                prefix="$"
                value={newLandPrice}
                onChange={(v) => setNewLandPrice(Number(v) || 0)}
              />
            </Group>
            <TextInput
              label="Note (Optional)"
              placeholder="Reason for price change..."
              value={priceNote}
              onChange={(e) => setPriceNote(e.currentTarget.value)}
            />
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setPriceTarget(null)}>
                Close
              </Button>
              <Button
                loading={landPriceMutation.isPending}
                onClick={() => landPriceMutation.mutate()}
              >
                Update Land Price
              </Button>
            </Group>

            <Divider label="Price Update Logs" labelPosition="left" mt="xs" />
            <ScrollArea mah={200}>
              {!priceTarget.price_logs || priceTarget.price_logs.length === 0 ? (
                <Text size="xs" c="dimmed" ta="center" py="sm">
                  No price changes recorded yet.
                </Text>
              ) : (
                <Stack gap={6}>
                  {[...priceTarget.price_logs].reverse().map((log, idx) => {
                    const d = new Date(Number(log.at) || Date.now());
                    const dd = String(d.getDate()).padStart(2, "0");
                    const mm = String(d.getMonth() + 1).padStart(2, "0");
                    const yyyy = d.getFullYear();
                    const hh = String(d.getHours()).padStart(2, "0");
                    const min = String(d.getMinutes()).padStart(2, "0");
                    return (
                      <Box
                        key={idx}
                        p="xs"
                        style={{
                          border: "1px solid var(--mantine-color-default-border)",
                          borderRadius: "var(--mantine-radius-sm)",
                        }}
                      >
                        <Group justify="space-between">
                          <Text size="xs" fw={600}>
                            ${Number(log.old_price || 0).toFixed(2)} → $
                            {Number(log.new_price || 0).toFixed(2)}
                          </Text>
                          <Text size="xs" c="dimmed">
                            {log.by} · {dd}/{mm}/{yyyy} {hh}:{min}
                          </Text>
                        </Group>
                        {log.note && (
                          <Text size="xs" c="dimmed" mt={2}>
                            {log.note}
                          </Text>
                        )}
                      </Box>
                    );
                  })}
                </Stack>
              )}
            </ScrollArea>
          </Stack>
        )}
      </Modal>

      {/* Upload Change (Bulk Excel) Modal */}
      <Modal
        opened={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload Change (Bulk Catalog Edit)"
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Upload the edited Excel file from &quot;Download Edit File&quot;. Rows are matched by{" "}
            <strong>sku</strong> and all columns in the sheet will be updated.
          </Text>
          <FileInput
            label="Excel File (.xlsx / .xls / .csv)"
            placeholder="Select edited Excel file..."
            accept=".xlsx,.xls,.csv"
            value={uploadFile}
            onChange={(f) => void handleParseUploadFile(f)}
          />
          {uploadRows.length > 0 && (
            <>
              <Text size="xs" fw={600}>
                Ready to update {uploadRows.length} product(s)
              </Text>
              <ScrollArea h={220}>
                <Table striped verticalSpacing="xs">
                  <Table.Thead bg="var(--mantine-color-body)">
                    <Table.Tr>
                      <Table.Th w={130}>SKU</Table.Th>
                      <Table.Th>Product Name</Table.Th>
                      <Table.Th w={95} ta="right">
                        Land Price
                      </Table.Th>
                      <Table.Th w={90}>Status</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {uploadRows.slice(0, 50).map((r, i) => (
                      <Table.Tr key={i}>
                        <Table.Td>
                          <Text size="xs" ff="monospace">
                            {String(r.sku || "")}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{String(r.product_name || "-")}</Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                            ${Number(r.land_price || 0).toFixed(2)}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">{String(r.status || "-")}</Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            </>
          )}
          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setUploadOpen(false)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconUpload size={14} />}
              disabled={uploadRows.length === 0}
              loading={bulkUploadMutation.isPending}
              onClick={() => bulkUploadMutation.mutate(uploadRows)}
            >
              Upload & Apply ({uploadRows.length})
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        opened={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Catalog Product"
        size="sm"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            Remove <strong>{deleteTarget?.sku}</strong> ({deleteTarget?.product_name}) from Catalog Products?
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={deleteMutation.isPending}
              onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </PageContainer>
  );
}

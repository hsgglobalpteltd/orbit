import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebouncedValue } from "@mantine/hooks";
import { TablePaginationFooter } from "../../../../shared/components/DataTable";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { DataTable } from "../../../../shared/components/DataTable";
import { SplitActionButton } from "../../../../shared/components/SplitActionButton";
import * as XLSX from "xlsx";
import { Checkbox, FileInput, Progress } from "@mantine/core";
import {
  IconChevronDown,
  IconDownload,
  IconEdit,
  IconMapPin,
  IconPlus,
  IconPrinter,
  IconSearch,
  IconTrash,
  IconUpload,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Divider,
  Group,
  Loader,
  Menu,
  Modal,
  MultiSelect,
  NumberInput,
  Pagination,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  Tooltip,
  notifications,
} from "@/ui";
import {
  createBuyer,
  createBuyerAddress,
  createBuyerChain,
  createBuyerContact,
  createSupplier,
  createSupplierAddress,
  createSupplierContact,
  deleteBuyer,
  deleteBuyerAddress,
  deleteBuyerChain,
  fetchBuyerChains,
  fetchBuyerContacts,
  fetchBuyerLocations,
  fetchBuyerPriceSheets,
  fetchBuyers,
  fetchCatalogProducts,
  fetchPagedBuyerAddresses,
  fetchPagedBuyerListingItems,
  fetchPagedBuyers,
  fetchPagedSupplierAddresses,
  fetchSupplierContacts,
  fetchSuppliers,
  updateBuyer,
  updateBuyerAddress,
  updateBuyerChain,
  updateBuyerContact,
  updateSupplier,
  updateSupplierAddress,
  updateSupplierContact,
  type BuyerAddressRecord,
  type BuyerChainRecord,
  type BuyerRecord,
} from "@/lib/api";
import {
  generateBuyerAddressPdfBlobUrl,
  generateBuyerProfilePdfBlobUrl,
} from "../../../../shared/lib/pdfGenerator";
import { lookupSingaporePin } from "@/lib/geocode";
import { BuyerContactsSection } from "./BuyerContactsSection";
import { SupplierContactsSection } from "./SupplierContactsSection";
import { SuppliersSection } from "./SuppliersSection";

type ParentGroup = "buyers" | "suppliers";
type RegistryTab =
  | "buyers"
  | "address"
  | "contacts"
  | "suppliers"
  | "supplier-address"
  | "supplier-contacts";

const CHANNEL_OPTIONS = [
  "Retailer",
  "Small Retailer",
  "Direct Consumer",
  "HoReCa",
  "Mosque",
  "3P Logistics",
  "TikTok",
  "Export",
];

const ADDR_HEADER_HEIGHT = 38;
const ADDR_ROW_HEIGHT = 37;
const VENDOR_ELIGIBLE_CHANNELS = new Set([
  "Retailer",
  "Small Retailer",
  "3P Logistics",
  "Export",
]);

async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(textarea);
  if (!ok) {
    throw new Error("Copy command failed");
  }
}

export function RegistryBuyersPage() {
  return <BuyerRegistryPage initialGroup="buyers" />;
}

export function RegistrySuppliersPage() {
  return <BuyerRegistryPage initialGroup="suppliers" />;
}

export function BuyerRegistryPage({
  initialGroup = "buyers",
}: {
  initialGroup?: ParentGroup;
} = {}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [parentGroup, setParentGroup] = useState<ParentGroup>(initialGroup);
  const [activeTab, setActiveTab] = useState<RegistryTab>(
    initialGroup === "suppliers" ? "suppliers" : "buyers"
  );

  useEffect(() => {
    setParentGroup(initialGroup);
    setActiveTab(initialGroup === "suppliers" ? "suppliers" : "buyers");
  }, [initialGroup]);
  const [supplierAddSignal, setSupplierAddSignal] = useState(0);
  const [contactAddSignal, setContactAddSignal] = useState(0);
  const [filterSupplierId, setFilterSupplierId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [debouncedSearch] = useDebouncedValue(search, 250);
  const [filterChainId, setFilterChainId] = useState<string | null>(null);
  const [filterBuyerStatus, setFilterBuyerStatus] = useState<string>("Active");
  const [buyerPage, setBuyerPage] = useState(1);
  const [addrPage, setAddrPage] = useState(1);
  const [buyerPageSizeStr, setBuyerPageSizeStr] = useState<string>("15");
  const [addrPageSizeStr, setAddrPageSizeStr] = useState<string>("15");
  const buyerPageSize = Number(buyerPageSizeStr) || 15;
  const addrPageSize = Number(addrPageSizeStr) || 15;

  // Buyer + Chains Unified Modal state
  const [buyerModal, setBuyerModal] = useState<{ open: boolean; editing: BuyerRecord | null }>({
    open: false,
    editing: null,
  });
  const [companyCode, setCompanyCode] = useState("");
  const [buyerName, setBuyerName] = useState("");
  const [channel, setChannel] = useState<string | null>("Retailer");
  const [paymentTermsDays, setPaymentTermsDays] = useState<number>(30);
  const [vendorCode, setVendorCode] = useState("");
  const [vendorCodeConsignment, setVendorCodeConsignment] = useState("");
  const [taxCode, setTaxCode] = useState<string>("SR9");
  const [buyerStatus, setBuyerStatus] = useState<string>("Active");
  const [noChain, setNoChain] = useState(false);
  const [defaultBillingAddressId, setDefaultBillingAddressId] = useState<string>("");
  const [billingAddressInput, setBillingAddressInput] = useState<string>("");
  const [coName, setCoName] = useState("");
  const [coRegNum, setCoRegNum] = useState("");
  const [coTaxNum, setCoTaxNum] = useState("");
  const [coEmail, setCoEmail] = useState("");
  const [coPhone, setCoPhone] = useState("");
  const [newChainName, setNewChainName] = useState("");
  const [editingChainId, setEditingChainId] = useState<string | null>(null);
  const [editingChainName, setEditingChainName] = useState("");

  // Address Modal state
  const [addrModal, setAddrModal] = useState<{
    open: boolean;
    editing: BuyerAddressRecord | null;
  }>({ open: false, editing: null });
  const [addrBuyerId, setAddrBuyerId] = useState<string | null>(null);
  const [addrChainId, setAddrChainId] = useState<string | null>(null);
  const [locationType, setLocationType] = useState<"Outlet" | "DC">("Outlet");
  const [outletId, setOutletId] = useState("");
  const [locationName, setLocationName] = useState("");
  const [addressType, setAddressType] = useState<"delivery" | "billing" | "both">("delivery");
  const [addressText, setAddressText] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [latLng, setLatLng] = useState("");
  const [isFetchingPin, setIsFetchingPin] = useState(false);
  const [addressStatus, setAddressStatus] = useState<"Open" | "Temporary Close" | "Permanent Closed">("Open");
  const [carryStatus, setCarryStatus] = useState<"Carry" | "Not Carry">("Carry");
  const [contactPerson, setContactPerson] = useState("");
  const [contactPhone, setContactPhone] = useState("");

  type WorkingFileKind =
    | "buyer"
    | "supplier"
    | "buyer-address"
    | "buyer-contact"
    | "supplier-address"
    | "supplier-contact";

  const [downloadingExcel, setDownloadingExcel] = useState(false);
  const [uploadMode, setUploadMode] = useState<WorkingFileKind | null>(null);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadRows, setUploadRows] = useState<Array<Record<string, unknown>>>([]);
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
    created: number;
    updated: number;
    failed: number;
    lastError?: string;
  } | null>(null);

  const handleDownloadWorkingFile = async (kind: WorkingFileKind) => {
    setDownloadingExcel(true);
    try {
      const dateStr = new Date().toISOString().slice(0, 10);
      let rows: Array<Record<string, unknown>> = [];
      let sheetName = "Sheet1";
      let fileName = `Working_File_${dateStr}.xlsx`;

      if (kind === "buyer") {
        const res = await fetchBuyers();
        rows = (res.buyers || []).map((b) => ({
          id: b.id,
          company_code: b.company_code || "",
          buyer_name: b.buyer_name || "",
          channel: b.channel || "Retailer",
          payment_terms_days: Number(b.payment_terms_days || 0),
          vendor_code: b.vendor_code || "",
          vendor_code_consignment: b.vendor_code_consignment || "",
          tax_code: b.tax_code || "SR9",
          status: b.status || "Active",
          no_chain: b.no_chain ? "TRUE" : "FALSE",
          company_name: b.company_details?.company_name || "",
          co_reg_num: b.company_details?.co_reg_num || "",
          tax_num: b.company_details?.tax_num || "",
          email: b.company_details?.email || "",
          phone: b.company_details?.phone || "",
        }));
        sheetName = "Buyers";
        fileName = `Buyers_Working_File_${dateStr}.xlsx`;
      } else if (kind === "supplier") {
        const res = await fetchSuppliers();
        rows = (res.suppliers || []).map((s) => ({
          id: s.id,
          company_code: s.company_code || "",
          supplier_name: s.supplier_name || "",
          channel: s.channel || "Brand Principal",
          on_consignment: s.on_consignment ? "TRUE" : "FALSE",
          company_name: s.company_details?.company_name || "",
          co_reg_num: s.company_details?.co_reg_num || "",
          tax_num: s.company_details?.tax_num || "",
          email: s.company_details?.email || s.email || "",
          phone: s.company_details?.phone || s.phone || "",
        }));
        sheetName = "Suppliers";
        fileName = `Suppliers_Working_File_${dateStr}.xlsx`;
      } else if (kind === "buyer-address") {
        const res = await fetchPagedBuyerAddresses({ limit: 10000 });
        rows = (res.addresses || []).map((a) => ({
          id: a.id,
          buyer_id: a.buyer_id,
          chain_id: a.chain_id || "",
          location_type: a.location_type || "Outlet",
          outlet_id: a.outlet_id || "",
          location_name: a.location_name || "",
          address_type: a.address_type || "delivery",
          address: a.address || "",
          postal_code: a.postal_code || "",
          lat_lng: a.lat_lng || "",
          address_status: a.address_status || "Open",
          carry_status: a.carry_status || "Carry",
          contact_person: a.contact_person || "",
          contact_phone: a.contact_phone || "",
        }));
        sheetName = "BuyerAddresses";
        fileName = `Buyer_Addresses_Working_File_${dateStr}.xlsx`;
      } else if (kind === "buyer-contact") {
        const res = await fetchBuyerContacts();
        rows = (res.contacts || []).map((c) => ({
          id: c.id,
          buyer_id: c.buyer_id,
          address_id: c.address_id || "",
          contact_name: c.contact_name || "",
          role: c.role || "",
          phone: c.phone || "",
          email: c.email || "",
          description: c.description || "",
        }));
        sheetName = "BuyerContacts";
        fileName = `Buyer_Contacts_Working_File_${dateStr}.xlsx`;
      } else if (kind === "supplier-address") {
        const res = await fetchPagedSupplierAddresses({ limit: 10000 });
        rows = (res.addresses || []).map((a) => ({
          id: a.id,
          supplier_id: a.supplier_id,
          brand_id: a.brand_id || "",
          address_type: a.address_type || "Manufacture",
          location_name: a.location_name || "",
          address: a.address || "",
          postal_code: a.postal_code || "",
          country: a.country || "",
          contact_person: a.contact_person || "",
          phone: a.phone || "",
        }));
        sheetName = "SupplierAddresses";
        fileName = `Supplier_Addresses_Working_File_${dateStr}.xlsx`;
      } else {
        const res = await fetchSupplierContacts();
        rows = (res.contacts || []).map((c) => ({
          id: c.id,
          supplier_id: c.supplier_id,
          address_id: c.address_id || "",
          contact_name: c.contact_name || "",
          role: c.role || "",
          phone: c.phone || "",
          email: c.email || "",
          description: c.description || "",
        }));
        sheetName = "SupplierContacts";
        fileName = `Supplier_Contacts_Working_File_${dateStr}.xlsx`;
      }

      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, sheetName);
      XLSX.writeFile(wb, fileName);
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
      const cleaned = rawRows.filter((r) =>
        Object.values(r).some((v) => String(v ?? "").trim() !== "")
      );
      setUploadRows(cleaned);
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Parse Failed",
        message: err instanceof Error ? err.message : "Invalid Excel file.",
      });
      setUploadRows([]);
    }
  };

  const uploadChangesMutation = useMutation({
    mutationFn: async () => {
      if (!uploadMode || uploadRows.length === 0) {
        return { updated: 0, created: 0, failed: 0, lastError: "" };
      }
      const total = uploadRows.length;
      let current = 0;
      let updated = 0;
      let created = 0;
      let failed = 0;
      let lastError = "";
      setUploadProgress({ current: 0, total, created: 0, updated: 0, failed: 0 });

      const runInChunks = async (
        worker: (r: Record<string, unknown>) => Promise<"created" | "updated" | "skipped">
      ) => {
        const CHUNK_SIZE = 5;
        for (let i = 0; i < uploadRows.length; i += CHUNK_SIZE) {
          const slice = uploadRows.slice(i, i + CHUNK_SIZE);
          await Promise.all(
            slice.map(async (r) => {
              try {
                const outcome = await worker(r);
                if (outcome === "created") created += 1;
                else if (outcome === "updated") updated += 1;
              } catch (err) {
                failed += 1;
                lastError = err instanceof Error ? err.message : String(err);
              } finally {
                current += 1;
                setUploadProgress({
                  current,
                  total,
                  created,
                  updated,
                  failed,
                  lastError,
                });
              }
            })
          );
        }
      };

      if (uploadMode === "buyer") {
        const existing = (await fetchBuyers()).buyers || [];
        const byId = new Map(existing.map((b) => [b.id, b]));
        await runInChunks(async (r) => {
          const rowId = String(r.id || "").trim();
          const code = String(r.company_code || "").trim();
          const buyerName = String(r.buyer_name || "").trim().toUpperCase();
          if (!buyerName) return "skipped";
          const match = rowId ? byId.get(rowId) : undefined;
          const rowChannel = String(r.channel || match?.channel || "Retailer").trim();
          const isVendor = VENDOR_ELIGIBLE_CHANNELS.has(rowChannel);
          const rawNoChain = String(r.no_chain ?? "").trim().toUpperCase();
          const rowNoChain =
            rawNoChain === "TRUE" || rawNoChain === "1" || rawNoChain === "YES"
              ? true
              : rawNoChain === "FALSE" || rawNoChain === "0" || rawNoChain === "NO"
                ? false
                : Boolean(match?.no_chain);
          const payload = {
            company_code: code || match?.company_code || "",
            buyer_name: buyerName,
            channel: rowChannel,
            payment_terms_days: Number(r.payment_terms_days ?? match?.payment_terms_days ?? 0) || 0,
            vendor_code: isVendor ? String(r.vendor_code ?? match?.vendor_code ?? "").trim() : "",
            vendor_code_consignment: isVendor
              ? String(r.vendor_code_consignment ?? match?.vendor_code_consignment ?? "").trim()
              : "",
            tax_code: String(r.tax_code ?? match?.tax_code ?? "SR9").trim() === "SR9i" ? "SR9i" : "SR9",
            status: String(r.status ?? match?.status ?? "Active").trim() || "Active",
            no_chain: rowNoChain,
            company_details: {
              ...(match?.company_details || {}),
              company_name: String(r.company_name ?? match?.company_details?.company_name ?? "").trim(),
              co_reg_num: String(r.co_reg_num ?? match?.company_details?.co_reg_num ?? "").trim(),
              tax_num: String(r.tax_num ?? match?.company_details?.tax_num ?? "").trim(),
              email: String(r.email ?? match?.company_details?.email ?? "").trim(),
              phone: String(r.phone ?? match?.company_details?.phone ?? "").trim(),
            },
          };
          if (match) {
            await updateBuyer(match.id, payload);
            return "updated";
          }
          await createBuyer(payload);
          return "created";
        });
      } else if (uploadMode === "supplier") {
        const existing = (await fetchSuppliers()).suppliers || [];
        const byId = new Map(existing.map((s) => [s.id, s]));
        await runInChunks(async (r) => {
          const rowId = String(r.id || "").trim();
          const code = String(r.company_code || "").trim();
          const supplierName = String(r.supplier_name || "").trim().toUpperCase();
          if (!supplierName) return "skipped";
          const match = rowId ? byId.get(rowId) : undefined;
          const rawCons = String(r.on_consignment ?? "").trim().toUpperCase();
          const onCons =
            rawCons === "TRUE" || rawCons === "1" || rawCons === "YES"
              ? true
              : rawCons === "FALSE" || rawCons === "0" || rawCons === "NO"
                ? false
                : Boolean(match?.on_consignment);
          const email = String(r.email ?? match?.company_details?.email ?? match?.email ?? "").trim();
          const phone = String(r.phone ?? match?.company_details?.phone ?? match?.phone ?? "").trim();
          const payload = {
            company_code: code || match?.company_code || "",
            supplier_name: supplierName,
            channel: String(r.channel || match?.channel || "Brand Principal").trim(),
            email,
            phone,
            on_consignment: onCons,
            company_details: {
              ...(match?.company_details || {}),
              company_name: String(r.company_name ?? match?.company_details?.company_name ?? "").trim(),
              co_reg_num: String(r.co_reg_num ?? match?.company_details?.co_reg_num ?? "").trim(),
              tax_num: String(r.tax_num ?? match?.company_details?.tax_num ?? "").trim(),
              email,
              phone,
              on_consignment: onCons,
            },
          };
          if (match) {
            await updateSupplier(match.id, payload);
            return "updated";
          }
          await createSupplier(payload);
          return "created";
        });
      } else if (uploadMode === "buyer-address") {
        const existing = (await fetchPagedBuyerAddresses({ limit: 10000 })).addresses || [];
        const byId = new Map(existing.map((a) => [a.id, a]));
        await runInChunks(async (r) => {
          const rowId = String(r.id || "").trim();
          const match = rowId ? byId.get(rowId) : undefined;
          const buyerId = String(r.buyer_id || match?.buyer_id || "").trim();
          const addressStr = String(r.address || match?.address || "").trim();
          if (!buyerId || !addressStr) return "skipped";
          const locType =
            String(r.location_type || match?.location_type || "Outlet").trim() === "DC"
              ? ("DC" as const)
              : ("Outlet" as const);
          const addrTypeRaw = String(r.address_type || match?.address_type || "delivery").trim();
          const addrType =
            addrTypeRaw === "billing" || addrTypeRaw === "both" ? addrTypeRaw : "delivery";
          const payload = {
            buyer_id: buyerId,
            chain_id: String(r.chain_id ?? match?.chain_id ?? "").trim() || undefined,
            location_type: locType,
            outlet_id: String(r.outlet_id ?? match?.outlet_id ?? "").trim(),
            location_name: String(r.location_name ?? match?.location_name ?? "").trim(),
            address_type: addrType as "delivery" | "billing" | "both",
            address: addressStr,
            postal_code: String(r.postal_code ?? match?.postal_code ?? "").trim(),
            lat_lng: String(r.lat_lng ?? match?.lat_lng ?? "").trim(),
            address_status: (String(
              r.address_status ?? match?.address_status ?? "Open"
            ).trim() || "Open") as "Open" | "Temporary Close" | "Permanent Closed",
            carry_status: (String(r.carry_status ?? match?.carry_status ?? "Carry").trim() ===
            "Not Carry"
              ? "Not Carry"
              : "Carry") as "Carry" | "Not Carry",
            contact_person: String(r.contact_person ?? match?.contact_person ?? "").trim(),
            contact_phone: String(r.contact_phone ?? match?.contact_phone ?? "").trim(),
          };
          if (match) {
            await updateBuyerAddress(match.id, payload);
            return "updated";
          }
          await createBuyerAddress(payload);
          return "created";
        });
      } else if (uploadMode === "buyer-contact") {
        const existing = (await fetchBuyerContacts()).contacts || [];
        const byId = new Map(existing.map((c) => [c.id, c]));
        await runInChunks(async (r) => {
          const rowId = String(r.id || "").trim();
          const match = rowId ? byId.get(rowId) : undefined;
          const buyerId = String(r.buyer_id || match?.buyer_id || "").trim();
          const contactName = String(r.contact_name || r.name || match?.contact_name || "").trim();
          if (!buyerId || !contactName) return "skipped";
          const payload = {
            buyer_id: buyerId,
            address_id: String(r.address_id ?? match?.address_id ?? "").trim() || null,
            contact_name: contactName,
            role: String(r.role ?? match?.role ?? "").trim(),
            phone: String(r.phone ?? match?.phone ?? "").trim(),
            email: String(r.email ?? match?.email ?? "").trim(),
            description: String(r.description ?? r.remark ?? match?.description ?? "").trim(),
          };
          if (match) {
            await updateBuyerContact(match.id, payload);
            return "updated";
          }
          await createBuyerContact(payload);
          return "created";
        });
      } else if (uploadMode === "supplier-address") {
        const existing = (await fetchPagedSupplierAddresses({ limit: 10000 })).addresses || [];
        const byId = new Map(existing.map((a) => [a.id, a]));
        await runInChunks(async (r) => {
          const rowId = String(r.id || "").trim();
          const match = rowId ? byId.get(rowId) : undefined;
          const supplierId = String(r.supplier_id || match?.supplier_id || "").trim();
          const addressStr = String(r.address || match?.address || "").trim();
          if (!supplierId || !addressStr) return "skipped";
          const payload = {
            supplier_id: supplierId,
            brand_id: String(r.brand_id ?? match?.brand_id ?? "").trim() || undefined,
            address_type: String(r.address_type ?? match?.address_type ?? "Manufacture").trim(),
            location_name: String(r.location_name ?? match?.location_name ?? "").trim(),
            address: addressStr,
            postal_code: String(r.postal_code ?? match?.postal_code ?? "").trim(),
            country: String(r.country ?? match?.country ?? "").trim(),
            contact_person: String(r.contact_person ?? match?.contact_person ?? "").trim(),
            phone: String(r.phone ?? match?.phone ?? "").trim(),
          };
          if (match) {
            await updateSupplierAddress(match.id, payload);
            return "updated";
          }
          await createSupplierAddress(payload);
          return "created";
        });
      } else if (uploadMode === "supplier-contact") {
        const existing = (await fetchSupplierContacts()).contacts || [];
        const byId = new Map(existing.map((c) => [c.id, c]));
        await runInChunks(async (r) => {
          const rowId = String(r.id || "").trim();
          const match = rowId ? byId.get(rowId) : undefined;
          const supplierId = String(r.supplier_id || match?.supplier_id || "").trim();
          const contactName = String(r.contact_name || r.name || match?.contact_name || "").trim();
          if (!supplierId || !contactName) return "skipped";
          const payload = {
            supplier_id: supplierId,
            address_id: String(r.address_id ?? match?.address_id ?? "").trim() || null,
            contact_name: contactName,
            role: String(r.role ?? match?.role ?? "").trim(),
            phone: String(r.phone ?? match?.phone ?? "").trim(),
            email: String(r.email ?? match?.email ?? "").trim(),
            description: String(r.description ?? r.remark ?? match?.description ?? "").trim(),
          };
          if (match) {
            await updateSupplierContact(match.id, payload);
            return "updated";
          }
          await createSupplierContact(payload);
          return "created";
        });
      }
      return { updated, created, failed, lastError };
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["buyers"] });
      queryClient.invalidateQueries({ queryKey: ["buyers-paged"] });
      queryClient.invalidateQueries({ queryKey: ["buyer-addresses-paged"] });
      queryClient.invalidateQueries({ queryKey: ["buyer-contacts"] });
      queryClient.invalidateQueries({ queryKey: ["suppliers-all"] });
      queryClient.invalidateQueries({ queryKey: ["suppliers-paged"] });
      queryClient.invalidateQueries({ queryKey: ["supplier-addresses-paged"] });
      queryClient.invalidateQueries({ queryKey: ["supplier-contacts"] });
      setUploadProgress(null);
      setUploadMode(null);
      setUploadFile(null);
      setUploadRows([]);
      notifications.show({
        color: res.failed > 0 ? "orange" : "green",
        title: res.failed > 0 ? "Upload Finished with Warnings" : "Upload Complete",
        message: `Updated ${res.updated}, created ${res.created}${res.failed > 0 ? `, failed ${res.failed} (${res.lastError})` : ""}.`,
      });
    },
    onError: (err: Error) => {
      setUploadProgress(null);
      notifications.show({ color: "red", title: "Upload Failed", message: err.message });
    },
  });

  const handleGetLocationPin = async () => {
    if (!postalCode.trim() && !addressText.trim() && !locationName.trim()) {
      notifications.show({
        color: "yellow",
        title: "Address Required",
        message: "Enter a Postal Code, Address, or Location Name first.",
      });
      return;
    }
    setIsFetchingPin(true);
    try {
      const result = await lookupSingaporePin({
        postalCode,
        address: addressText,
        locationName,
      });
      if (result) {
        setLatLng(result.coords);
        notifications.show({
          color: "green",
          title: "Location Pin Found",
          message: `${result.coords} (${result.matchedLabel})`,
        });
      } else {
        notifications.show({
          color: "red",
          title: "Pin Not Found",
          message: "Could not find coordinates for this postal code or address.",
        });
      }
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Lookup Failed",
        message: err instanceof Error ? err.message : "Failed to look up coordinates",
      });
    } finally {
      setIsFetchingPin(false);
    }
  };

  // Preview Modal state
  const [previewBuyer, setPreviewBuyer] = useState<BuyerRecord | null>(null);
  const [buyerProfilePdfUrl, setBuyerProfilePdfUrl] = useState<string | null>(null);
  const [isGeneratingBuyerPdf, setIsGeneratingBuyerPdf] = useState(false);
  const [previewAddress, setPreviewAddress] = useState<BuyerAddressRecord | null>(null);

  useEffect(() => {
    if (!previewBuyer) {
      setBuyerProfilePdfUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }
    let cancelled = false;
    setIsGeneratingBuyerPdf(true);
    (async () => {
      try {
        const [sheetsRes, itemsRes, catalogRes] = await Promise.all([
          fetchBuyerPriceSheets(),
          fetchPagedBuyerListingItems({ page: 1, limit: 1000 }),
          fetchCatalogProducts(),
        ]);
        const buyerSheetIds = new Set(
          (sheetsRes.sheets || [])
            .filter(
              (s) =>
                s.buyer_id === previewBuyer.id ||
                (Array.isArray(s.buyer_ids) && s.buyer_ids.includes(previewBuyer.id))
            )
            .map((s) => s.id)
        );
        const brandBySku = new Map(
          (catalogRes.products || []).map((p) => [p.sku.trim().toUpperCase(), p.brand])
        );
        const listedBrandsSet = new Set<string>();
        for (const it of itemsRes.items || []) {
          if (!buyerSheetIds.has(it.sheet_id)) continue;
          const b = brandBySku.get((it.product_sku || "").trim().toUpperCase());
          if (b && b.trim()) listedBrandsSet.add(b.trim());
        }
        const url = await generateBuyerProfilePdfBlobUrl({
          buyer: previewBuyer,
          chains: chainsByBuyer.get(previewBuyer.id) || [],
          listedBrands: Array.from(listedBrandsSet).sort((a, b) => a.localeCompare(b)),
        });
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        setBuyerProfilePdfUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      } catch (err) {
        if (!cancelled) {
          notifications.show({
            color: "red",
            title: "PDF Error",
            message: err instanceof Error ? err.message : "Failed to generate buyer profile PDF.",
          });
        }
      } finally {
        if (!cancelled) setIsGeneratingBuyerPdf(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [previewBuyer]);

  // Print Address Modal & PDF Viewer state
  const [printAddressBuyer, setPrintAddressBuyer] = useState<BuyerRecord | null>(null);
  const [printChainIds, setPrintChainIds] = useState<string[]>([]);
  const [printAddressType, setPrintAddressType] = useState<string | null>(null);
  const [isGeneratingAddressPdf, setIsGeneratingAddressPdf] = useState(false);
  const [addressPdfViewer, setAddressPdfViewer] = useState<{ url: string; title: string } | null>(
    null
  );

  useEffect(() => {
    return () => {
      if (addressPdfViewer?.url) URL.revokeObjectURL(addressPdfViewer.url);
    };
  }, [addressPdfViewer]);

  const openPrintAddress = (buyer: BuyerRecord) => {
    setPrintAddressBuyer(buyer);
    setPrintChainIds([]);
    setPrintAddressType(null);
  };

  const handleGenerateAddressPdf = async () => {
    if (!printAddressBuyer || printChainIds.length === 0 || !printAddressType) return;
    setIsGeneratingAddressPdf(true);
    try {
      const res = await fetchBuyerLocations(printAddressBuyer.id);
      const allChains = res.chains || [];
      const allAddresses = res.addresses || [];
      const selectedChainSet = new Set(printChainIds);
      const filteredAddresses = allAddresses.filter((a) => {
        const matchesChain = a.chain_id ? selectedChainSet.has(a.chain_id) : false;
        const matchesType =
          a.address_type === printAddressType ||
          ((printAddressType === "delivery" || printAddressType === "billing") &&
            a.address_type === "both");
        return matchesChain && matchesType;
      });

      if (filteredAddresses.length === 0) {
        notifications.show({
          color: "yellow",
          title: "No Addresses",
          message: "No addresses found for the selected filter.",
        });
        return;
      }

      const isAllSelected =
        allChains.length > 0 && allChains.every((c) => selectedChainSet.has(c.id));
      const selectedChainName = isAllSelected
        ? "All Chains"
        : printChainIds
            .map(
              (cid) =>
                allChains.find((c) => c.id === cid)?.chain_name ||
                chainMap.get(cid)?.chain_name ||
                cid
            )
            .join(", ");
      const addrTypeLabel =
        printAddressType === "delivery"
          ? "Delivery"
          : printAddressType === "billing"
            ? "Billing"
            : "Both";

      if (addressPdfViewer?.url) URL.revokeObjectURL(addressPdfViewer.url);
      const url = await generateBuyerAddressPdfBlobUrl({
        buyerName: printAddressBuyer.buyer_name,
        chainName: printChainIds.length === 1 ? selectedChainName : undefined,
        chainLabel: `${selectedChainName} • ${addrTypeLabel}`,
        chains: allChains,
        addresses: filteredAddresses,
        splitByChain: printChainIds.length > 1,
      });
      const buyerNameLabel = printAddressBuyer.buyer_name;
      setPrintAddressBuyer(null);
      setAddressPdfViewer({
        url,
        title: `Address Directory — ${buyerNameLabel} (${selectedChainName})`,
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "Print Failed",
        message: err instanceof Error ? err.message : "Could not generate address PDF.",
      });
    } finally {
      setIsGeneratingAddressPdf(false);
    }
  };

  // Delete Confirm Modal
  const [deleteConfirm, setDeleteConfirm] = useState<{
    type: "buyer" | "address";
    id: string;
    label: string;
  } | null>(null);

  const buyersQuery = useQuery({
    queryKey: ["buyers"],
    queryFn: fetchBuyers,
  });

  const pagedBuyersQuery = useQuery({
    queryKey: ["buyers-paged", debouncedSearch, filterBuyerStatus, buyerPage, buyerPageSize],
    queryFn: () =>
      fetchPagedBuyers({
        search: debouncedSearch,
        status: filterBuyerStatus,
        page: buyerPage,
        limit: buyerPageSize,
      }),
    enabled: activeTab === "buyers",
    placeholderData: keepPreviousData,
  });

  const chainsQuery = useQuery({
    queryKey: ["buyers-chains"],
    queryFn: () => fetchBuyerChains(),
  });

  const addressesQuery = useQuery({
    queryKey: [
      "buyers-addresses-paged",
      filterChainId,
      debouncedSearch,
      addrPage,
      addrPageSize,
    ],
    queryFn: () =>
      fetchPagedBuyerAddresses({
        chainId: filterChainId,
        search: debouncedSearch,
        page: addrPage,
        limit: addrPageSize,
      }),
    enabled: activeTab === "address",
    placeholderData: keepPreviousData,
  });

  const buyers = buyersQuery.data?.buyers || [];
  const pagedBuyers = pagedBuyersQuery.data?.buyers || [];
  const buyerTotalPages = pagedBuyersQuery.data?.total_pages || 1;
  const chains = chainsQuery.data?.chains || [];
  const addresses = addressesQuery.data?.addresses || [];
  const addrTotalPages = addressesQuery.data?.total_pages || 1;

  const allBuyerAddressesForModalQuery = useQuery({
    queryKey: ["buyers-addresses-billing-modal", buyerModal.editing?.id || "all"],
    queryFn: () =>
      fetchPagedBuyerAddresses({
        buyerId: buyerModal.editing?.id || undefined,
        addressType: "billing",
        limit: 100,
      }),
    enabled: buyerModal.open,
  });
  const modalAddresses = allBuyerAddressesForModalQuery.data?.addresses || [];

  useEffect(() => {
    if (!buyerModal.open || !defaultBillingAddressId || billingAddressInput) return;
    const matched = modalAddresses.find((a) => a.id === defaultBillingAddressId);
    if (!matched) return;
    const formatted = [
      matched.address,
      matched.postal_code ? `Singapore ${matched.postal_code}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    if (formatted) setBillingAddressInput(formatted);
  }, [buyerModal.open, defaultBillingAddressId, modalAddresses, billingAddressInput]);

  useEffect(() => {
    if (buyerPage > buyerTotalPages) {
      setBuyerPage(buyerTotalPages);
    }
  }, [buyerPage, buyerTotalPages]);

  // Background prefetch next page of buyers
  useEffect(() => {
    if (activeTab === "buyers" && pagedBuyersQuery.isSuccess && buyerPage < buyerTotalPages) {
      queryClient.prefetchQuery({
        queryKey: ["buyers-paged", debouncedSearch, buyerPage + 1, buyerPageSize],
        queryFn: () =>
          fetchPagedBuyers({
            search: debouncedSearch,
            page: buyerPage + 1,
            limit: buyerPageSize,
          }),
      });
    }
  }, [
    activeTab,
    pagedBuyersQuery.isSuccess,
    buyerPage,
    buyerTotalPages,
    debouncedSearch,
    buyerPageSize,
    queryClient,
  ]);

  useEffect(() => {
    if (addrPage > addrTotalPages) {
      setAddrPage(addrTotalPages);
    }
  }, [addrPage, addrTotalPages]);

  // Background prefetch next page of addresses
  useEffect(() => {
    if (activeTab === "address" && addressesQuery.isSuccess && addrPage < addrTotalPages) {
      queryClient.prefetchQuery({
        queryKey: [
          "buyers-addresses-paged",
          filterChainId,
          debouncedSearch,
          addrPage + 1,
          addrPageSize,
        ],
        queryFn: () =>
          fetchPagedBuyerAddresses({
            chainId: filterChainId,
            search: debouncedSearch,
            page: addrPage + 1,
            limit: addrPageSize,
          }),
      });
    }
  }, [
    activeTab,
    addressesQuery.isSuccess,
    addrPage,
    addrTotalPages,
    filterChainId,
    debouncedSearch,
    addrPageSize,
    queryClient,
  ]);

  const buyerMap = useMemo(() => {
    const map = new Map<string, BuyerRecord>();
    for (const b of buyers) map.set(b.id, b);
    return map;
  }, [buyers]);

  const chainsByBuyer = useMemo(() => {
    const map = new Map<string, BuyerChainRecord[]>();
    for (const c of chains) {
      const list = map.get(c.buyer_id) || [];
      list.push(c);
      map.set(c.buyer_id, list);
    }
    return map;
  }, [chains]);

  const chainMap = useMemo(() => {
    const map = new Map<string, BuyerChainRecord>();
    for (const c of chains) map.set(c.id, c);
    return map;
  }, [chains]);

  const buyerOptions = useMemo(
    () =>
      buyers.map((b) => ({
        value: b.id,
        label: b.company_code ? `${b.buyer_name} (${b.company_code})` : b.buyer_name,
      })),
    [buyers]
  );

  const filterChainOptions = useMemo(
    () =>
      chains
        .filter((c) => (c.qty_outlet ?? 0) > 0)
        .map((c) => ({ value: c.id, label: c.chain_name })),
    [chains]
  );

  const addrChainOptions = useMemo(
    () =>
      chains
        .filter((c) => !addrBuyerId || c.buyer_id === addrBuyerId)
        .map((c) => ({ value: c.id, label: c.chain_name })),
    [chains, addrBuyerId]
  );

  const filteredBuyers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return buyers;
    return buyers.filter((b) => {
      const buyerChains = chainsByBuyer.get(b.id) || [];
      const chainMatch = buyerChains.some((c) => c.chain_name.toLowerCase().includes(q));
      return (
        b.company_code.toLowerCase().includes(q) ||
        b.buyer_name.toLowerCase().includes(q) ||
        b.channel.toLowerCase().includes(q) ||
        chainMatch
      );
    });
  }, [buyers, chainsByBuyer, search]);

  const filteredAddresses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return addresses.filter((a) => {
      if (filterChainId && a.chain_id !== filterChainId) return false;
      if (!q) return true;
      return (
        a.location_name.toLowerCase().includes(q) ||
        a.outlet_id.toLowerCase().includes(q) ||
        a.address.toLowerCase().includes(q) ||
        a.postal_code.toLowerCase().includes(q) ||
        (buyerMap.get(a.buyer_id)?.buyer_name || "").toLowerCase().includes(q)
      );
    });
  }, [addresses, filterChainId, search, buyerMap]);

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ["buyers"] });
    queryClient.invalidateQueries({ queryKey: ["buyers-paged"] });
    queryClient.invalidateQueries({ queryKey: ["buyers-chains"] });
    queryClient.invalidateQueries({ queryKey: ["buyers-addresses-paged"] });
  };

  const saveBuyerMutation = useMutation({
    mutationFn: () => {
      const company_details = {
        company_name: coName.trim(),
        co_reg_num: coRegNum.trim(),
        tax_num: coTaxNum.trim(),
        email: coEmail.trim(),
        phone: coPhone.trim(),
      };
      const ch = channel || "";
      const isVendor = VENDOR_ELIGIBLE_CHANNELS.has(ch);
      const isSameAsExistingDefault =
        Boolean(defaultBillingAddressId) &&
        (() => {
          const matched = modalAddresses.find((a) => a.id === defaultBillingAddressId);
          if (!matched) return false;
          const formatted = [
            matched.address,
            matched.postal_code ? `Singapore ${matched.postal_code}` : "",
          ]
            .filter(Boolean)
            .join("\n")
            .trim();
          return billingAddressInput.trim() === formatted || billingAddressInput.trim() === matched.address.trim();
        })();

      if (buyerModal.editing) {
        return updateBuyer(buyerModal.editing.id, {
          company_code: companyCode.trim(),
          buyer_name: buyerName.trim(),
          channel: ch,
          payment_terms_days: paymentTermsDays,
          vendor_code: isVendor ? vendorCode.trim() : "",
          vendor_code_consignment: isVendor ? vendorCodeConsignment.trim() : "",
          tax_code: taxCode,
          status: buyerStatus,
          no_chain: noChain,
          default_billing_address_id: defaultBillingAddressId,
          ...(billingAddressInput.trim() && !isSameAsExistingDefault
            ? { billing_address: billingAddressInput.trim() }
            : {}),
          company_details,
        });
      }
      return createBuyer({
        company_code: companyCode.trim(),
        buyer_name: buyerName.trim(),
        channel: ch,
        payment_terms_days: paymentTermsDays,
        vendor_code: isVendor ? vendorCode.trim() : "",
        vendor_code_consignment: isVendor ? vendorCodeConsignment.trim() : "",
        tax_code: taxCode,
        status: buyerStatus,
        no_chain: noChain,
        ...(billingAddressInput.trim() ? { billing_address: billingAddressInput.trim() } : {}),
        company_details,
      });
    },
    onSuccess: () => {
      invalidateAll();
      setBuyerModal({ open: false, editing: null });
      notifications.show({
        color: "green",
        title: "Saved",
        message: "Buyer registry updated.",
      });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const addChainMutation = useMutation({
    mutationFn: () => {
      if (!buyerModal.editing) throw new Error("Save buyer first.");
      return createBuyerChain({
        buyer_id: buyerModal.editing.id,
        chain_name: newChainName.trim(),
      });
    },
    onSuccess: () => {
      setNewChainName("");
      invalidateAll();
      notifications.show({ color: "green", title: "Added", message: "Chain added." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Add Chain Failed", message: err.message });
    },
  });

  const updateChainMutation = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      updateBuyerChain(id, { chain_name: name.trim() }),
    onSuccess: () => {
      setEditingChainId(null);
      setEditingChainName("");
      invalidateAll();
      notifications.show({ color: "green", title: "Updated", message: "Chain updated." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Update Chain Failed", message: err.message });
    },
  });

  const removeChainMutation = useMutation({
    mutationFn: (id: string) => deleteBuyerChain(id),
    onSuccess: () => {
      invalidateAll();
      notifications.show({ color: "green", title: "Removed", message: "Chain removed." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Remove Chain Failed", message: err.message });
    },
  });

  const saveAddrMutation = useMutation({
    mutationFn: () => {
      const payload = {
        chain_id: addrChainId,
        location_type: locationType,
        outlet_id: outletId.trim(),
        location_name: locationName.trim(),
        address_type: addressType,
        address: addressText.trim(),
        postal_code: postalCode.trim(),
        lat_lng: latLng.trim(),
        address_status: addressStatus,
        carry_status: locationType === "Outlet" ? carryStatus : null,
        contact_person: contactPerson.trim(),
        contact_phone: contactPhone.trim(),
      };
      if (addrModal.editing) {
        return updateBuyerAddress(addrModal.editing.id, payload);
      }
      return createBuyerAddress({
        buyer_id: addrBuyerId!,
        ...payload,
      });
    },
    onSuccess: () => {
      invalidateAll();
      setAddrModal({ open: false, editing: null });
      notifications.show({ color: "green", title: "Saved", message: "Buyer address saved." });
    },
    onError: (err: Error) => {
      notifications.show({ color: "red", title: "Save Failed", message: err.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => {
      if (!deleteConfirm) throw new Error("Nothing selected.");
      if (deleteConfirm.type === "buyer") return deleteBuyer(deleteConfirm.id);
      return deleteBuyerAddress(deleteConfirm.id);
    },
    onMutate: async () => {
      const target = deleteConfirm;
      if (!target) return { prevQueries: [] as Array<[readonly unknown[], unknown]>, target: null };
      await queryClient.cancelQueries();
      const prevQueries = queryClient.getQueriesData({});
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
      setDeleteConfirm(null);
      return { prevQueries, target };
    },
    onSuccess: () => {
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
      if (context?.target) {
        setDeleteConfirm(context.target);
      }
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const openNewBuyer = () => {
    setCompanyCode("");
    setBuyerName("");
    setChannel("Retailer");
    setPaymentTermsDays(30);
    setCoName("");
    setCoRegNum("");
    setCoTaxNum("");
    setCoEmail("");
    setCoPhone("");
    setNewChainName("");
    setEditingChainId(null);
    setVendorCode("");
    setVendorCodeConsignment("");
    setTaxCode("SR9");
    setBuyerStatus("Active");
    setNoChain(false);
    setDefaultBillingAddressId("");
    setBillingAddressInput("");
    setBuyerModal({ open: true, editing: null });
  };

  const openEditBuyer = (b: BuyerRecord) => {
    setCompanyCode(b.company_code);
    setBuyerName(b.buyer_name);
    setChannel(b.channel || "Retailer");
    setPaymentTermsDays(Number(b.payment_terms_days ?? 30));
    setVendorCode(b.vendor_code || "");
    setVendorCodeConsignment(b.vendor_code_consignment || "");
    setTaxCode(b.tax_code === "SR9i" ? "SR9i" : "SR9");
    setBuyerStatus(b.status || "Active");
    setNoChain(Boolean(b.no_chain));
    setDefaultBillingAddressId(b.default_billing_address_id || "");
    const existingDefaultAddr = b.default_billing_address_id
      ? modalAddresses.find((a) => a.id === b.default_billing_address_id)
      : undefined;
    setBillingAddressInput(
      existingDefaultAddr
        ? [
            existingDefaultAddr.address,
            existingDefaultAddr.postal_code ? `Singapore ${existingDefaultAddr.postal_code}` : "",
          ]
            .filter(Boolean)
            .join("\n")
        : ""
    );
    setCoName(b.company_details?.company_name || "");
    setCoRegNum(b.company_details?.co_reg_num || "");
    setCoTaxNum(b.company_details?.tax_num || "");
    setCoEmail(b.company_details?.email || "");
    setCoPhone(b.company_details?.phone || "");
    setNewChainName("");
    setEditingChainId(null);
    setBuyerModal({ open: true, editing: b });
  };

  const openNewAddress = () => {
    setAddrBuyerId(null);
    setAddrChainId(null);
    setLocationType("Outlet");
    setOutletId("");
    setLocationName("");
    setAddressType("delivery");
    setAddressText("");
    setPostalCode("");
    setLatLng("");
    setAddressStatus("Open");
    setCarryStatus("Carry");
    setContactPerson("");
    setContactPhone("");
    setAddrModal({ open: true, editing: null });
  };

  const openEditAddress = (a: BuyerAddressRecord) => {
    setAddrBuyerId(a.buyer_id);
    setAddrChainId(a.chain_id);
    setLocationType(a.location_type === "DC" ? "DC" : "Outlet");
    setOutletId(a.outlet_id || "");
    setLocationName(a.location_name || "");
    setAddressType(
      a.address_type === "billing" || a.address_type === "both" ? a.address_type : "delivery"
    );
    setAddressText(a.address || "");
    setPostalCode(a.postal_code || "");
    setLatLng(a.lat_lng || "");
    setAddressStatus(
      a.address_status === "Temporary Close" || a.address_status === "Permanent Closed"
        ? a.address_status
        : "Open"
    );
    setCarryStatus(a.carry_status === "Not Carry" ? "Not Carry" : "Carry");
    setContactPerson(a.contact_person || "");
    setContactPhone(a.contact_phone || "");
    setAddrModal({ open: true, editing: a });
  };

  const editingBuyerChains = buyerModal.editing
    ? chainsByBuyer.get(buyerModal.editing.id) || []
    : [];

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
            Company Registry
          </Text>
          <Text size="xs" c="dimmed">
            Manage wholesale buyers, suppliers, and their separate delivery, manufacturing, billing, and warehouse addresses.
          </Text>
        </Box>

        <Tabs
          value={parentGroup}
          onChange={(val) => {
            const next = (val as ParentGroup) || "buyers";
            setParentGroup(next);
            setActiveTab(next === "buyers" ? "buyers" : "suppliers");
            navigate({
              to: next === "buyers" ? "/trade/registry/buyers" : "/trade/registry/suppliers",
            });
          }}
        >
          <Tabs.List>
            <Tabs.Tab value="buyers">Buyers</Tabs.Tab>
            <Tabs.Tab value="suppliers">Suppliers</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      </Group>

      <Stack flex={1} mih={0} p="md" gap="md">
      <Group justify="space-between" align="center" wrap="wrap">
        {parentGroup === "buyers" ? (
          <Tabs
            value={activeTab}
            onChange={(val) => setActiveTab((val as RegistryTab) || "buyers")}
          >
            <Tabs.List>
              <Tabs.Tab value="buyers">Buyers</Tabs.Tab>
              <Tabs.Tab value="address">Address</Tabs.Tab>
              <Tabs.Tab value="contacts">Contacts</Tabs.Tab>
            </Tabs.List>
          </Tabs>
        ) : (
          <Tabs
            value={activeTab}
            onChange={(val) => setActiveTab((val as RegistryTab) || "suppliers")}
          >
            <Tabs.List>
              <Tabs.Tab value="suppliers">Suppliers</Tabs.Tab>
              <Tabs.Tab value="supplier-address">Address</Tabs.Tab>
              <Tabs.Tab value="supplier-contacts">Contacts</Tabs.Tab>
            </Tabs.List>
          </Tabs>
        )}

        <Group gap="xs">
          {activeTab === "buyers" && (
            <Select
              w={130}
              data={["All", "Active", "Dormant", "Retired"]}
              value={filterBuyerStatus}
              onChange={(val) => {
                setFilterBuyerStatus(val || "Active");
                setBuyerPage(1);
              }}
            />
          )}
          {activeTab === "address" && (
            <Select
              placeholder="All Chains"
              searchable
              clearable
              data={filterChainOptions}
              value={filterChainId}
              onChange={(val) => {
                setFilterChainId(val);
                setAddrPage(1);
              }}
              w={220}
            />
          )}

          <TextInput
            placeholder={
              activeTab === "buyers"
                ? "Search code, buyer, chain..."
                : activeTab === "address"
                  ? "Search outlet, address, status..."
                  : activeTab === "contacts"
                    ? "Search contact, role, email..."
                    : activeTab === "suppliers"
                      ? "Search code, supplier, channel..."
                      : activeTab === "supplier-contacts"
                        ? "Search contact, role, email..."
                        : "Search supplier, type, address..."
            }
            leftSection={<IconSearch size={16} stroke={1.6} />}
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setBuyerPage(1);
              setAddrPage(1);
              if (activeTab !== "supplier-address") setFilterSupplierId(null);
            }}
            w={220}
          />

          {activeTab === "buyers" ? (
            <SplitActionButton
              size="sm"
              label="Add Buyer"
              leftSection={<IconPlus size={14} />}
              loading={downloadingExcel}
              onClick={openNewBuyer}
            >
              <Menu.Item
                leftSection={<IconDownload size={14} />}
                onClick={() => void handleDownloadWorkingFile("buyer")}
              >
                Download Working File
              </Menu.Item>
              <Menu.Item
                leftSection={<IconUpload size={14} />}
                onClick={() => {
                  setUploadFile(null);
                  setUploadRows([]);
                  setUploadMode("buyer");
                }}
              >
                Upload Change
              </Menu.Item>
            </SplitActionButton>
          ) : activeTab === "address" ? (
            <SplitActionButton
              size="sm"
              label="Add Address"
              leftSection={<IconPlus size={14} />}
              loading={downloadingExcel}
              onClick={openNewAddress}
            >
              <Menu.Item
                leftSection={<IconDownload size={14} />}
                onClick={() => void handleDownloadWorkingFile("buyer-address")}
              >
                Download Working File
              </Menu.Item>
              <Menu.Item
                leftSection={<IconUpload size={14} />}
                onClick={() => {
                  setUploadFile(null);
                  setUploadRows([]);
                  setUploadMode("buyer-address");
                }}
              >
                Upload Change
              </Menu.Item>
            </SplitActionButton>
          ) : activeTab === "contacts" ? (
            <SplitActionButton
              size="sm"
              label="Add Contact"
              leftSection={<IconPlus size={14} />}
              loading={downloadingExcel}
              onClick={() => setContactAddSignal((n) => n + 1)}
            >
              <Menu.Item
                leftSection={<IconDownload size={14} />}
                onClick={() => void handleDownloadWorkingFile("buyer-contact")}
              >
                Download Working File
              </Menu.Item>
              <Menu.Item
                leftSection={<IconUpload size={14} />}
                onClick={() => {
                  setUploadFile(null);
                  setUploadRows([]);
                  setUploadMode("buyer-contact");
                }}
              >
                Upload Change
              </Menu.Item>
            </SplitActionButton>
          ) : activeTab === "suppliers" ? (
            <SplitActionButton
              size="sm"
              label="Add Supplier"
              leftSection={<IconPlus size={14} />}
              loading={downloadingExcel}
              onClick={() => setSupplierAddSignal((n) => n + 1)}
            >
              <Menu.Item
                leftSection={<IconDownload size={14} />}
                onClick={() => void handleDownloadWorkingFile("supplier")}
              >
                Download Working File
              </Menu.Item>
              <Menu.Item
                leftSection={<IconUpload size={14} />}
                onClick={() => {
                  setUploadFile(null);
                  setUploadRows([]);
                  setUploadMode("supplier");
                }}
              >
                Upload Change
              </Menu.Item>
            </SplitActionButton>
          ) : activeTab === "supplier-contacts" ? (
            <SplitActionButton
              size="sm"
              label="Add Contact"
              leftSection={<IconPlus size={14} />}
              loading={downloadingExcel}
              onClick={() => setSupplierAddSignal((n) => n + 1)}
            >
              <Menu.Item
                leftSection={<IconDownload size={14} />}
                onClick={() => void handleDownloadWorkingFile("supplier-contact")}
              >
                Download Working File
              </Menu.Item>
              <Menu.Item
                leftSection={<IconUpload size={14} />}
                onClick={() => {
                  setUploadFile(null);
                  setUploadRows([]);
                  setUploadMode("supplier-contact");
                }}
              >
                Upload Change
              </Menu.Item>
            </SplitActionButton>
          ) : (
            <SplitActionButton
              size="sm"
              label="Add Address"
              leftSection={<IconPlus size={14} />}
              loading={downloadingExcel}
              onClick={() => setSupplierAddSignal((n) => n + 1)}
            >
              <Menu.Item
                leftSection={<IconDownload size={14} />}
                onClick={() => void handleDownloadWorkingFile("supplier-address")}
              >
                Download Working File
              </Menu.Item>
              <Menu.Item
                leftSection={<IconUpload size={14} />}
                onClick={() => {
                  setUploadFile(null);
                  setUploadRows([]);
                  setUploadMode("supplier-address");
                }}
              >
                Upload Change
              </Menu.Item>
            </SplitActionButton>
          )}
        </Group>
      </Group>

      {activeTab === "contacts" ? (
        <BuyerContactsSection search={debouncedSearch} addSignal={contactAddSignal} />
      ) : activeTab === "supplier-contacts" ? (
        <SupplierContactsSection search={debouncedSearch} addSignal={supplierAddSignal} />
      ) : activeTab === "suppliers" || activeTab === "supplier-address" ? (
        <SuppliersSection
          mode={activeTab}
          search={debouncedSearch}
          filterSupplierId={filterSupplierId}
          addSignal={supplierAddSignal}
        />
      ) : activeTab === "buyers" ? (
        <Stack flex={1} mih={0} gap="sm">
          <Box
            flex={1}
            mih={0}
            style={{
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              border: "1px solid var(--mantine-color-default-border)",
              borderRadius: "var(--mantine-radius-default)",
            }}
          >
            <Table style={{ tableLayout: "fixed", width: "100%" }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={135}>Company Code</Table.Th>
                  <Table.Th w={200}>Buyer Name</Table.Th>
                  <Table.Th>Chains</Table.Th>
                  <Table.Th w={130}>Channel</Table.Th>
                  <Table.Th w={110}>Terms</Table.Th>
                  <Table.Th w={125}>Action</Table.Th>
                </Table.Tr>
              </Table.Thead>
            </Table>

            {pagedBuyersQuery.isLoading ? (
              <Center flex={1}>
                <Loader size="sm" />
              </Center>
            ) : pagedBuyers.length === 0 ? (
              <Center flex={1}>
                <Text size="sm" c="dimmed">
                  No Buyer Found
                </Text>
              </Center>
            ) : (
              <ScrollArea flex={1} mih={0}>
                <Table
                  striped
                  highlightOnHover
                  style={{ tableLayout: "fixed", width: "100%" }}
                >
                  <Table.Tbody>
                    {pagedBuyers.map((b) => {
                    const buyerChains = chainsByBuyer.get(b.id) || [];
                    return (
                      <Table.Tr key={b.id}>
                        <Table.Td w={135}>
                          <Text size="sm" ff="monospace">
                            {b.company_code}
                          </Text>
                        </Table.Td>
                        <Table.Td w={200}>
                          <Text size="sm" fw={500} truncate title={b.buyer_name.toUpperCase()}>
                            {b.buyer_name.toUpperCase()}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          {b.no_chain ? (
                            <Text size="xs" c="dimmed">
                              Single (No Chain)
                            </Text>
                          ) : buyerChains.length > 0 ? (
                            <Text size="xs">
                              {buyerChains
                                .map((c) => `${c.chain_name} (${c.qty_outlet ?? 0})`)
                                .join(", ")}
                            </Text>
                          ) : (
                            <Text size="sm" c="dimmed">
                              -
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td w={130}>{b.channel || "-"}</Table.Td>
                        <Table.Td w={110}>
                          <Text size="xs" fw={500}>
                            {Number(b.payment_terms_days ?? 30)} Days
                          </Text>
                        </Table.Td>
                        <Table.Td w={125}>
                          <SplitActionButton label="Preview" onClick={() => setPreviewBuyer(b)}>
                            <Menu.Item onClick={() => openPrintAddress(b)}>
                              Print Address
                            </Menu.Item>
                            <Menu.Item onClick={() => openEditBuyer(b)}>Edit</Menu.Item>
                            <Menu.Item
                              color="red"
                              onClick={() =>
                                setDeleteConfirm({
                                  type: "buyer",
                                  id: b.id,
                                  label: b.buyer_name,
                                })
                              }
                            >
                              Delete
                            </Menu.Item>
                          </SplitActionButton>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            )}

            <TablePaginationFooter
              page={buyerPage}
              totalPages={buyerTotalPages}
              pageSize={buyerPageSizeStr}
              onPageChange={setBuyerPage}
              onPageSizeChange={setBuyerPageSizeStr}
              totalCount={pagedBuyersQuery.data?.total ?? 0}
              countLabel="Buyers"
            />
          </Box>
        </Stack>
      ) : (
        <Stack flex={1} mih={0} gap="sm">
          <Box
            flex={1}
            mih={0}
            style={{
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
              border: "1px solid var(--mantine-color-default-border)",
              borderRadius: "var(--mantine-radius-default)",
            }}
          >
            <Table style={{ tableLayout: "fixed", width: "100%" }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={80}>Type</Table.Th>
                  <Table.Th w={130}>Chain</Table.Th>
                  <Table.Th w={95}>Outlet ID</Table.Th>
                  <Table.Th w={180}>Location Name</Table.Th>
                  <Table.Th>Address</Table.Th>
                  <Table.Th w={155}>Status</Table.Th>
                  <Table.Th w={125}>Action</Table.Th>
                </Table.Tr>
              </Table.Thead>
            </Table>

            {addressesQuery.isLoading ? (
              <Center flex={1}>
                <Loader size="sm" />
              </Center>
            ) : addresses.length === 0 ? (
              <Center flex={1}>
                <Text size="sm" c="dimmed">
                  No Address Found
                </Text>
              </Center>
            ) : (
              <ScrollArea flex={1} mih={0}>
                <Table
                  striped
                  highlightOnHover
                  style={{ tableLayout: "fixed", width: "100%" }}
                >
                  <Table.Tbody>
                    {addresses.map((a) => (
                    <Table.Tr key={a.id}>
                      <Table.Td w={80}>{a.location_type}</Table.Td>
                      <Table.Td w={130}>
                        <Text size="sm" truncate>
                          {a.chain_id ? chainMap.get(a.chain_id)?.chain_name || "-" : "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td w={95}>
                        <Text size="sm" ff="monospace">
                          {a.outlet_id || "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td w={180}>
                        <Text size="sm" fw={500} truncate>
                          {a.location_name}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Group gap={6} wrap="nowrap">
                          {a.lat_lng && (
                            <Tooltip label={a.lat_lng} fz="xs" px={8} py={3}>
                              <ActionIcon
                                variant="subtle"
                                size="xs"
                                aria-label="Copy latitude and longitude"
                                onClick={async () => {
                                  try {
                                    await copyTextToClipboard(a.lat_lng);
                                    notifications.show({
                                      color: "green",
                                      title: "Copied",
                                      message: a.lat_lng,
                                    });
                                  } catch {
                                    notifications.show({
                                      color: "red",
                                      title: "Copy Failed",
                                      message: "Unable to copy coordinates.",
                                    });
                                  }
                                }}
                              >
                                <IconMapPin size={15} stroke={1.6} />
                              </ActionIcon>
                            </Tooltip>
                          )}
                          <Text size="sm" truncate flex={1}>
                            {a.address}
                          </Text>
                        </Group>
                      </Table.Td>
                      <Table.Td w={155}>
                        <Text size="xs" fw={500} truncate>
                          {a.address_status || "Open"}
                          {a.location_type === "Outlet" && (a.address_status || "Open") === "Open" && (
                            <Text span fw={400} c="dimmed">
                              {` - ${a.carry_status || "Carry"}`}
                            </Text>
                          )}
                        </Text>
                      </Table.Td>
                      <Table.Td w={125}>
                        <SplitActionButton label="Preview" onClick={() => setPreviewAddress(a)}>
                          <Menu.Item onClick={() => openEditAddress(a)}>Edit</Menu.Item>
                          <Menu.Item
                            color="red"
                            onClick={() =>
                              setDeleteConfirm({
                                type: "address",
                                id: a.id,
                                label: a.location_name,
                              })
                            }
                          >
                            Delete
                          </Menu.Item>
                        </SplitActionButton>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            )}

            <TablePaginationFooter
              page={addrPage}
              totalPages={addrTotalPages}
              pageSize={addrPageSizeStr}
              onPageChange={setAddrPage}
              onPageSizeChange={setAddrPageSizeStr}
              totalCount={addressesQuery.data?.total ?? 0}
              countLabel="Addresses"
            />
          </Box>
        </Stack>
      )}

      {/* Unified Buyer + Chains Create/Edit Modal */}
      <Modal
        opened={buyerModal.open}
        onClose={() => setBuyerModal({ open: false, editing: null })}
        title={buyerModal.editing ? "Edit Buyer" : "Add Buyer"}
        size="lg"
        centered
      >
        <Stack gap="md">
          <Group grow>
            <TextInput
              label="Company Code"
              placeholder="e.g. 3000/C006"
              required
              disabled={Boolean(buyerModal.editing)}
              value={companyCode}
              onChange={(e) => setCompanyCode(e.currentTarget.value)}
            />
            <Select
              label="Channel"
              data={CHANNEL_OPTIONS}
              value={channel}
              onChange={setChannel}
              searchable
            />
          </Group>

          <Group grow>
            <TextInput
              label="Buyer Name"
              placeholder="e.g. NTUC FAIRPRICE CO-OPERATIVE LIMITED"
              required
              value={buyerName}
              onChange={(e) => setBuyerName(e.currentTarget.value)}
            />
            <NumberInput
              label="Payment Term (Days)"
              min={0}
              max={365}
              value={paymentTermsDays}
              onChange={(val) => setPaymentTermsDays(Number(val ?? 30))}
            />
          </Group>

          <Group grow>
            <Select
              label="Tax Code"
              data={["SR9", "SR9i"]}
              value={taxCode}
              onChange={(v) => setTaxCode(v || "SR9")}
            />
            <Select
              label="Status"
              data={["Active", "Dormant", "Retired"]}
              value={buyerStatus}
              onChange={(v) => setBuyerStatus(v || "Active")}
            />
          </Group>

          <Checkbox
            label="No Chain (Single Entity — skip chains for this buyer)"
            checked={noChain}
            onChange={(e) => setNoChain(e.currentTarget.checked)}
          />

          {VENDOR_ELIGIBLE_CHANNELS.has(channel || "") && (
            <Group grow>
              <TextInput
                label="Vendor Code"
                placeholder="Standard Trade vendor code"
                value={vendorCode}
                onChange={(e) => setVendorCode(e.currentTarget.value)}
              />
              <TextInput
                label="Vendor Code Consignment"
                placeholder="Required to enable Buyer in Consignment"
                value={vendorCodeConsignment}
                onChange={(e) => setVendorCodeConsignment(e.currentTarget.value)}
              />
            </Group>
          )}

          <Divider label="Company Details" labelPosition="left" />
          <TextInput
            label="Company Name"
            placeholder="Registered legal company name"
            value={coName}
            onChange={(e) => setCoName(e.currentTarget.value)}
          />
          <Group grow>
            <TextInput
              label="CO Reg Num"
              placeholder="e.g. 198300001A"
              value={coRegNum}
              onChange={(e) => setCoRegNum(e.currentTarget.value)}
            />
            <TextInput
              label="Tax Num"
              placeholder="e.g. GST / Tax ID"
              value={coTaxNum}
              onChange={(e) => setCoTaxNum(e.currentTarget.value)}
            />
          </Group>
          <Group grow>
            <TextInput
              label="Email"
              value={coEmail}
              onChange={(e) => setCoEmail(e.currentTarget.value)}
            />
            <TextInput
              label="Phone"
              value={coPhone}
              onChange={(e) => setCoPhone(e.currentTarget.value)}
            />
          </Group>

          {(() => {
            const editingId = buyerModal.editing?.id || "";
            const billingOnlyAddrs = modalAddresses.filter((a) => {
              const t = String(a.address_type || "").toLowerCase();
              const isBilling = t === "billing" || t === "both";
              if (!isBilling) return false;
              return editingId ? a.buyer_id === editingId : true;
            });
            const savedAddrOptions = billingOnlyAddrs.map((a) => ({
              value: a.id,
              label: `${a.location_name || "Billing"} — ${a.address}${a.postal_code ? ` (${a.postal_code})` : ""}`,
            }));
            return (
              <Stack gap={6}>
                <Group justify="space-between" align="flex-end" wrap="wrap" gap="xs">
                  <Text size="sm" fw={500}>
                    Billing Address
                  </Text>
                  <Select
                    size="xs"
                    w={320}
                    placeholder="Select Billing Address..."
                    searchable
                    clearable
                    data={savedAddrOptions}
                    value={defaultBillingAddressId || null}
                    onChange={(v) => {
                      const picked = v ? modalAddresses.find((a) => a.id === v) : undefined;
                      if (!picked) {
                        setDefaultBillingAddressId("");
                        setBillingAddressInput("");
                        return;
                      }
                      const formatted = [
                        picked.address,
                        picked.postal_code ? `Singapore ${picked.postal_code}` : "",
                      ]
                        .filter(Boolean)
                        .join("\n");
                      setBillingAddressInput(formatted);
                      if (editingId && picked.buyer_id === editingId) {
                        setDefaultBillingAddressId(picked.id);
                      } else {
                        setDefaultBillingAddressId("");
                      }
                    }}
                  />
                </Group>
                <Textarea
                  placeholder="No Billing Address selected"
                  disabled
                  minRows={3}
                  autosize
                  maxRows={5}
                  value={billingAddressInput}
                  onChange={(e) => setBillingAddressInput(e.currentTarget.value)}
                />
              </Stack>
            );
          })()}

          {buyerModal.editing && !noChain && (
            <>
              <Divider />
              <Stack gap="xs">
                <Text size="sm" fw={600}>
                  Chains
                </Text>

                {editingBuyerChains.length > 0 ? (
                  <Stack gap={6}>
                    {editingBuyerChains.map((c) => (
                      <Group key={c.id} justify="space-between" gap="xs">
                        {editingChainId === c.id ? (
                          <Group flex={1} gap="xs">
                            <TextInput
                              size="xs"
                              flex={1}
                              value={editingChainName}
                              onChange={(e) => setEditingChainName(e.currentTarget.value)}
                            />
                            <Button
                              size="xs"
                              loading={updateChainMutation.isPending}
                              disabled={!editingChainName.trim()}
                              onClick={() =>
                                updateChainMutation.mutate({
                                  id: c.id,
                                  name: editingChainName,
                                })
                              }
                            >
                              Save
                            </Button>
                            <Button
                              size="xs"
                              variant="default"
                              onClick={() => setEditingChainId(null)}
                            >
                              Cancel
                            </Button>
                          </Group>
                        ) : (
                          <>
                            <Text size="sm">
                              {c.chain_name} ({c.qty_outlet ?? 0})
                            </Text>
                            <Group gap={4}>
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                aria-label="Edit Chain"
                                onClick={() => {
                                  setEditingChainId(c.id);
                                  setEditingChainName(c.chain_name);
                                }}
                              >
                                <IconEdit size={15} stroke={1.6} />
                              </ActionIcon>
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                color="red"
                                aria-label="Delete Chain"
                                loading={removeChainMutation.isPending}
                                onClick={() => removeChainMutation.mutate(c.id)}
                              >
                                <IconTrash size={15} stroke={1.6} />
                              </ActionIcon>
                            </Group>
                          </>
                        )}
                      </Group>
                    ))}
                  </Stack>
                ) : (
                  <Text size="xs" c="dimmed">
                    No chains added yet.
                  </Text>
                )}

                <Group gap="xs" mt={4}>
                  <TextInput
                    size="xs"
                    flex={1}
                    placeholder="Add chain (e.g. FairPrice Supermarket, Cheers)"
                    value={newChainName}
                    onChange={(e) => setNewChainName(e.currentTarget.value)}
                  />
                  <Button
                    size="xs"
                    variant="default"
                    leftSection={<IconPlus size={14} />}
                    loading={addChainMutation.isPending}
                    disabled={!newChainName.trim()}
                    onClick={() => addChainMutation.mutate()}
                  >
                    Add Chain
                  </Button>
                </Group>
              </Stack>
            </>
          )}

          <Group justify="flex-end" mt="xs">
            <Button
              variant="default"
              onClick={() => setBuyerModal({ open: false, editing: null })}
            >
              Cancel
            </Button>
            <Button
              loading={saveBuyerMutation.isPending}
              disabled={!companyCode.trim() || !buyerName.trim()}
              onClick={() => saveBuyerMutation.mutate()}
            >
              Save Buyer
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Address Create/Edit Modal */}
      <Modal
        opened={addrModal.open}
        onClose={() => setAddrModal({ open: false, editing: null })}
        title={addrModal.editing ? "Edit Address" : "Add Outlet / DC Address"}
        size="lg"
        centered
      >
        <Stack gap="md">
          <Group grow>
            <Select
              label="Buyer"
              placeholder="Select buyer..."
              searchable
              required
              disabled={Boolean(addrModal.editing)}
              data={buyerOptions}
              value={addrBuyerId}
              onChange={(val) => {
                setAddrBuyerId(val);
                const selectedBuyer = val ? buyerMap.get(val) : undefined;
                const firstChain =
                  val && !selectedBuyer?.no_chain
                    ? (chainsByBuyer.get(val) || [])[0]?.id || null
                    : null;
                setAddrChainId(firstChain);
              }}
            />
            {!(addrBuyerId && buyerMap.get(addrBuyerId)?.no_chain) && (
              <Select
                label="Chain"
                placeholder="Select chain..."
                searchable
                required
              data={addrChainOptions}
              value={addrChainId}
              onChange={setAddrChainId}
              />
            )}
          </Group>

          <Group grow>
            <Select
              label="Location Type"
              data={["Outlet", "DC"]}
              value={locationType}
              onChange={(v) => setLocationType(v === "DC" ? "DC" : "Outlet")}
            />
            <TextInput
              label="Outlet ID / Code"
              placeholder="e.g. FP01"
              value={outletId}
              onChange={(e) => setOutletId(e.currentTarget.value)}
            />
            <Select
              label="Address Type"
              data={[
                { value: "delivery", label: "Delivery" },
                { value: "billing", label: "Billing" },
                { value: "both", label: "Both" },
              ]}
              value={addressType}
              onChange={(v) =>
                setAddressType(v === "billing" || v === "both" ? v : "delivery")
              }
            />
          </Group>

          <TextInput
            label="Location Name"
            placeholder="e.g. Jurong Point"
            required
            value={locationName}
            onChange={(e) => setLocationName(e.currentTarget.value)}
          />

          <Group grow>
            <TextInput
              label="Address"
              placeholder="Street & unit number"
              required
              value={addressText}
              onChange={(e) => setAddressText(e.currentTarget.value)}
            />
            <TextInput
              label="Postal Code"
              placeholder="6-digit postal code"
              value={postalCode}
              onChange={(e) => setPostalCode(e.currentTarget.value)}
              maw={180}
            />
          </Group>

          <Stack gap={4}>
            <Group justify="space-between" align="center">
              <Text size="sm" fw={500}>
                Latitude and Longitude
              </Text>
              <Button
                size="compact-xs"
                variant="light"
                leftSection={<IconMapPin size={12} stroke={1.8} />}
                loading={isFetchingPin}
                onClick={() => void handleGetLocationPin()}
              >
                Get Location Pin
              </Button>
            </Group>
            <TextInput
              placeholder="e.g. 1.3396, 103.7067"
              value={latLng}
              onChange={(e) => setLatLng(e.currentTarget.value)}
            />
          </Stack>

          <Group grow>
            <Select
              label="Status Address"
              data={["Open", "Temporary Close", "Permanent Closed"]}
              value={addressStatus}
              onChange={(v) =>
                setAddressStatus(
                  v === "Temporary Close" || v === "Permanent Closed" ? v : "Open"
                )
              }
            />
            {locationType === "Outlet" && (
              <Select
                label="Status Carry Product"
                data={["Carry", "Not Carry"]}
                value={carryStatus}
                onChange={(v) => setCarryStatus(v === "Not Carry" ? "Not Carry" : "Carry")}
              />
            )}
          </Group>

          <Divider />

          <Group grow>
            <TextInput
              label="Contact Person"
              placeholder="Optional"
              value={contactPerson}
              onChange={(e) => setContactPerson(e.currentTarget.value)}
            />
            <TextInput
              label="Contact Phone"
              placeholder="Optional"
              value={contactPhone}
              onChange={(e) => setContactPhone(e.currentTarget.value)}
            />
          </Group>

          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => setAddrModal({ open: false, editing: null })}
            >
              Cancel
            </Button>
            <Button
              loading={saveAddrMutation.isPending}
              disabled={
                !addrBuyerId ||
                (!buyerMap.get(addrBuyerId)?.no_chain &&
                  addressType !== "billing" &&
                  !addrChainId) ||
                !locationName.trim() ||
                !addressText.trim()
              }
              onClick={() => saveAddrMutation.mutate()}
            >
              Save
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Buyer Preview PDF Modal */}
      <PdfModule
        opened={Boolean(previewBuyer)}
        onClose={() => setPreviewBuyer(null)}
        title={previewBuyer ? `Buyer Profile PDF — ${previewBuyer.buyer_name}` : "Buyer Profile PDF"}
        pdfUrl={buyerProfilePdfUrl}
        loading={isGeneratingBuyerPdf}
      />

      {/* Address Preview Modal */}
      <Modal
        opened={Boolean(previewAddress)}
        onClose={() => setPreviewAddress(null)}
        title={previewAddress ? `Address Preview — ${previewAddress.location_name}` : "Address Preview"}
        centered
      >
        {previewAddress && (
          <Stack gap="sm">
            <Group grow>
              <Box>
                <Text size="xs" c="dimmed">
                  Location Type
                </Text>
                <Text size="sm" fw={500}>
                  {previewAddress.location_type}
                </Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Outlet ID
                </Text>
                <Text size="sm" ff="monospace">
                  {previewAddress.outlet_id || "-"}
                </Text>
              </Box>
            </Group>
            <Box>
              <Text size="xs" c="dimmed">
                Buyer
              </Text>
              <Text size="sm" fw={500}>
                {buyerMap.get(previewAddress.buyer_id)?.buyer_name || previewAddress.buyer_id}
              </Text>
            </Box>
            <Box>
              <Text size="xs" c="dimmed">
                Chain
              </Text>
              <Text size="sm">
                {previewAddress.chain_id
                  ? chainMap.get(previewAddress.chain_id)?.chain_name || "-"
                  : "-"}
              </Text>
            </Box>
            <Box>
              <Text size="xs" c="dimmed">
                Address
              </Text>
              <Text size="sm">{previewAddress.address}</Text>
            </Box>
            <Group grow>
              <Box>
                <Text size="xs" c="dimmed">
                  Postal Code
                </Text>
                <Text size="sm">{previewAddress.postal_code || "-"}</Text>
              </Box>
              <Box>
                <Text size="xs" c="dimmed">
                  Latitude & Longitude
                </Text>
                <Text size="sm" ff="monospace">
                  {previewAddress.lat_lng || "-"}
                </Text>
              </Box>
            </Group>
            <Group grow>
              <Box>
                <Text size="xs" c="dimmed">
                  Status Address
                </Text>
                <Text size="sm">{previewAddress.address_status || "Open"}</Text>
              </Box>
              {previewAddress.location_type === "Outlet" && (
                <Box>
                  <Text size="xs" c="dimmed">
                    Status Carry Product
                  </Text>
                  <Text size="sm">{previewAddress.carry_status || "Carry"}</Text>
                </Box>
              )}
            </Group>
          </Stack>
        )}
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
              onClick={() => deleteMutation.mutate()}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Print Address Chain Selection Modal */}
      <Modal
        opened={Boolean(printAddressBuyer)}
        onClose={() => setPrintAddressBuyer(null)}
        title={printAddressBuyer ? `Print Address — ${printAddressBuyer.buyer_name}` : "Print Address"}
        centered
      >
        <Stack gap="md">
          <Box>
            <Group justify="space-between" mb={4}>
              <Text size="xs" fw={500}>
                Chains <Text span c="red">*</Text>
              </Text>
              {printAddressBuyer && (chainsByBuyer.get(printAddressBuyer.id) || []).length > 0 && (
                <Button
                  size="compact-xs"
                  variant="subtle"
                  onClick={() => {
                    const buyerChains = chainsByBuyer.get(printAddressBuyer.id) || [];
                    if (printChainIds.length === buyerChains.length) {
                      setPrintChainIds([]);
                    } else {
                      setPrintChainIds(buyerChains.map((c) => c.id));
                    }
                  }}
                >
                  {printChainIds.length === (chainsByBuyer.get(printAddressBuyer.id) || []).length
                    ? "Clear All"
                    : "Select All"}
                </Button>
              )}
            </Group>
            <MultiSelect
              placeholder="Select one or more chains..."
              searchable
              clearable
              data={
                printAddressBuyer
                  ? (chainsByBuyer.get(printAddressBuyer.id) || []).map((c) => ({
                      value: c.id,
                      label: `${c.chain_name} (${c.qty_outlet ?? 0})`,
                    }))
                  : []
              }
              value={printChainIds}
              onChange={setPrintChainIds}
            />
          </Box>
          <Select
            label="Address Type"
            placeholder="Select address type..."
            required
            data={[
              { value: "delivery", label: "Delivery" },
              { value: "billing", label: "Billing" },
              { value: "both", label: "Both" },
            ]}
            value={printAddressType}
            onChange={setPrintAddressType}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setPrintAddressBuyer(null)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconPrinter size={15} />}
              loading={isGeneratingAddressPdf}
              disabled={printChainIds.length === 0 || !printAddressType}
              onClick={handleGenerateAddressPdf}
            >
              Print PDF
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Address PDF Viewer Modal */}
      {/* Address Directory PDF Modal */}
      <PdfModule
        opened={Boolean(addressPdfViewer)}
        onClose={() => {
          if (addressPdfViewer?.url) URL.revokeObjectURL(addressPdfViewer.url);
          setAddressPdfViewer(null);
        }}
        title={addressPdfViewer?.title || "Address Directory PDF"}
        pdfUrl={addressPdfViewer?.url}
      />

      {/* Upload Change (Bulk Excel) Modal */}
      <Modal
        opened={Boolean(uploadMode)}
        onClose={() => setUploadMode(null)}
        title={`Upload Change (${
          uploadMode === "supplier"
            ? "Suppliers"
            : uploadMode === "buyer-address"
              ? "Buyer Addresses"
              : uploadMode === "buyer-contact"
                ? "Buyer Contacts"
                : uploadMode === "supplier-address"
                  ? "Supplier Addresses"
                  : uploadMode === "supplier-contact"
                    ? "Supplier Contacts"
                    : "Buyers"
        })`}
        size="lg"
        centered
      >
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Upload the edited Excel file from &quot;Download Working File&quot;. Rows with an existing{" "}
            <strong>id</strong> are updated; new rows without <strong>id</strong> are created.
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
                Ready to process {uploadRows.length} row(s)
              </Text>
              <ScrollArea h={220}>
                <Table striped verticalSpacing="xs">
                  <Table.Thead bg="var(--mantine-color-body)">
                    <Table.Tr>
                      <Table.Th w={140}>ID / Code</Table.Th>
                      <Table.Th>Name / Location</Table.Th>
                      <Table.Th w={150}>Type / Info</Table.Th>
                    </Table.Tr>
                  </Table.Thead>
                  <Table.Tbody>
                    {uploadRows.slice(0, 50).map((r, i) => (
                      <Table.Tr key={i}>
                        <Table.Td>
                          <Text size="xs" ff="monospace">
                            {String(r.company_code || r.outlet_id || r.id || "-")}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">
                            {String(
                              r.supplier_name ||
                                r.buyer_name ||
                                r.location_name ||
                                r.name ||
                                r.address ||
                                "-"
                            )}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs">
                            {String(r.channel || r.address_type || r.role || r.email || "-")}
                          </Text>
                        </Table.Td>
                      </Table.Tr>
                    ))}
                  </Table.Tbody>
                </Table>
              </ScrollArea>
            </>
          )}
          {uploadProgress && (
            <Stack gap={6}>
              <Group justify="space-between">
                <Text size="xs" fw={600}>
                  Processing {uploadProgress.current} / {uploadProgress.total}
                </Text>
                <Text size="xs" c="dimmed">
                  Created: {uploadProgress.created} · Updated: {uploadProgress.updated}
                  {uploadProgress.failed > 0 ? ` · Failed: ${uploadProgress.failed}` : ""}
                </Text>
              </Group>
              <Progress
                value={
                  uploadProgress.total > 0
                    ? Math.round((uploadProgress.current / uploadProgress.total) * 100)
                    : 0
                }
                animated
                size="md"
              />
            </Stack>
          )}
          <Group justify="flex-end" mt="xs">
            <Button
              variant="default"
              size="xs"
              disabled={uploadChangesMutation.isPending}
              onClick={() => setUploadMode(null)}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              loading={uploadChangesMutation.isPending}
              disabled={uploadRows.length === 0 || uploadChangesMutation.isPending}
              onClick={() => uploadChangesMutation.mutate()}
            >
              Apply Changes ({uploadRows.length})
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
    </Paper>
  );
}

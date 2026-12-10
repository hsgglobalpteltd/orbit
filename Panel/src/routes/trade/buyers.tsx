import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDebouncedValue } from "@mantine/hooks";
import { TablePaginationFooter } from "@/components/TablePaginationFooter";
import {
  IconChevronDown,
  IconEdit,
  IconMapPin,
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
  TextInput,
  Tooltip,
  notifications,
} from "@/ui";
import {
  createBuyer,
  createBuyerAddress,
  createBuyerChain,
  deleteBuyer,
  deleteBuyerAddress,
  deleteBuyerChain,
  fetchBuyerChains,
  fetchBuyerLocations,
  fetchBuyerPriceSheets,
  fetchBuyers,
  fetchCatalogProducts,
  fetchPagedBuyerAddresses,
  fetchPagedBuyerListingItems,
  fetchPagedBuyers,
  updateBuyer,
  updateBuyerAddress,
  updateBuyerChain,
  type BuyerAddressRecord,
  type BuyerChainRecord,
  type BuyerRecord,
} from "@/lib/api";
import {
  generateBuyerAddressPdfBlobUrl,
  generateBuyerProfilePdfBlobUrl,
} from "@/lib/b2bPdf";
import { lookupSingaporePin } from "@/lib/geocode";
import { BuyerContactsSection } from "./BuyerContactsSection";
import { SuppliersSection } from "./suppliers-section";

type ParentGroup = "buyers" | "suppliers";
type RegistryTab = "buyers" | "address" | "contacts" | "suppliers" | "supplier-address";

const CHANNEL_OPTIONS = [
  "Retailer",
  "Small Retailer",
  "HoReCa",
  "Mosque",
  "3P Logistics",
  "TikTok",
  "Export",
];

const ADDR_HEADER_HEIGHT = 38;
const ADDR_ROW_HEIGHT = 37;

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
    queryKey: ["buyers-paged", debouncedSearch, buyerPage, buyerPageSize],
    queryFn: () =>
      fetchPagedBuyers({
        search: debouncedSearch,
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
      if (buyerModal.editing) {
        return updateBuyer(buyerModal.editing.id, {
          company_code: companyCode.trim(),
          buyer_name: buyerName.trim(),
          channel: channel || "",
          payment_terms_days: paymentTermsDays,
          company_details,
        });
      }
      return createBuyer({
        company_code: companyCode.trim(),
        buyer_name: buyerName.trim(),
        channel: channel || "",
        payment_terms_days: paymentTermsDays,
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
    setBuyerModal({ open: true, editing: null });
  };

  const openEditBuyer = (b: BuyerRecord) => {
    setCompanyCode(b.company_code);
    setBuyerName(b.buyer_name);
    setChannel(b.channel || "Retailer");
    setPaymentTermsDays(Number(b.payment_terms_days ?? 30));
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
            </Tabs.List>
          </Tabs>
        )}

        <Group gap="xs">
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
            <Button size="sm" leftSection={<IconPlus size={14} />} onClick={openNewBuyer}>
              Add Buyer
            </Button>
          ) : activeTab === "address" ? (
            <Button size="sm" leftSection={<IconPlus size={14} />} onClick={openNewAddress}>
              Add Address
            </Button>
          ) : activeTab === "contacts" ? (
            <Button
              size="sm"
              leftSection={<IconPlus size={14} />}
              onClick={() => setContactAddSignal((n) => n + 1)}
            >
              Add Contact
            </Button>
          ) : activeTab === "suppliers" ? (
            <Button
              size="sm"
              leftSection={<IconPlus size={14} />}
              onClick={() => setSupplierAddSignal((n) => n + 1)}
            >
              Add Supplier
            </Button>
          ) : (
            <Button
              size="sm"
              leftSection={<IconPlus size={14} />}
              onClick={() => setSupplierAddSignal((n) => n + 1)}
            >
              Add Address
            </Button>
          )}
        </Group>
      </Group>

      {activeTab === "contacts" ? (
        <BuyerContactsSection search={debouncedSearch} addSignal={contactAddSignal} />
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
              <Box flex={1} style={{ overflow: "hidden" }}>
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
                          {buyerChains.length > 0 ? (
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
                          <Group gap={0} wrap="nowrap">
                            <Button
                              size="xs"
                              variant="default"
                              style={{
                                borderTopRightRadius: 0,
                                borderBottomRightRadius: 0,
                              }}
                              onClick={() => setPreviewBuyer(b)}
                            >
                              Preview
                            </Button>
                            <Menu position="bottom-end" withinPortal>
                              <Menu.Target>
                                <ActionIcon
                                  size={30}
                                  variant="default"
                                  aria-label="Buyer actions"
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
                              </Menu.Dropdown>
                            </Menu>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                  </Table.Tbody>
                </Table>
              </Box>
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
              <Box flex={1} style={{ overflow: "hidden" }}>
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
                        <Group gap={0} wrap="nowrap">
                          <Button
                            size="xs"
                            variant="default"
                            style={{
                              borderTopRightRadius: 0,
                              borderBottomRightRadius: 0,
                            }}
                            onClick={() => setPreviewAddress(a)}
                          >
                            Preview
                          </Button>
                          <Menu position="bottom-end" withinPortal>
                            <Menu.Target>
                              <ActionIcon
                                size={30}
                                variant="default"
                                aria-label="Address actions"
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
                            </Menu.Dropdown>
                          </Menu>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                  </Table.Tbody>
                </Table>
              </Box>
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

          {buyerModal.editing && (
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
                const firstChain = val ? (chainsByBuyer.get(val) || [])[0]?.id || null : null;
                setAddrChainId(firstChain);
              }}
            />
            <Select
              label="Chain"
              placeholder="Select chain..."
              searchable
              required
              data={addrChainOptions}
              value={addrChainId}
              onChange={setAddrChainId}
            />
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
              disabled={!addrBuyerId || !addrChainId || !locationName.trim() || !addressText.trim()}
              onClick={() => saveAddrMutation.mutate()}
            >
              Save
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Buyer Preview PDF Modal */}
      <Modal
        opened={Boolean(previewBuyer)}
        onClose={() => setPreviewBuyer(null)}
        title={previewBuyer ? `Buyer Profile PDF — ${previewBuyer.buyer_name}` : "Buyer Profile PDF"}
        size="xl"
        centered
        styles={{
          content: { overflow: "hidden" },
          header: {
            borderBottom: "1px solid var(--mantine-color-default-border)",
            padding: "12px 16px",
          },
          body: { height: "80vh", padding: 0, overflow: "hidden" },
        }}
      >
        {isGeneratingBuyerPdf ? (
          <Center h="100%">
            <Loader size="sm" />
          </Center>
        ) : buyerProfilePdfUrl ? (
          <Box w="100%" h="100%" style={{ overflow: "hidden" }}>
            <iframe
              src={buyerProfilePdfUrl}
              title={`Buyer Profile — ${previewBuyer?.buyer_name || ""}`}
              style={{ width: "100%", height: "100%", border: 0, display: "block" }}
            />
          </Box>
        ) : null}
      </Modal>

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
      <Modal
        opened={Boolean(addressPdfViewer)}
        onClose={() => {
          if (addressPdfViewer?.url) URL.revokeObjectURL(addressPdfViewer.url);
          setAddressPdfViewer(null);
        }}
        size="xl"
        centered
        padding={0}
        title={addressPdfViewer?.title || "Address Directory PDF"}
        styles={{
          content: { overflow: "hidden" },
          header: {
            borderBottom: "1px solid var(--mantine-color-default-border)",
            padding: "12px 16px",
          },
          body: { padding: 0, height: "80vh", overflow: "hidden" },
        }}
      >
        {addressPdfViewer && (
          <Box w="100%" h="100%" style={{ overflow: "hidden" }}>
            <iframe
              src={addressPdfViewer.url}
              title={addressPdfViewer.title}
              style={{ width: "100%", height: "100%", border: 0, display: "block" }}
            />
          </Box>
        )}
      </Modal>
    </Stack>
    </Paper>
  );
}

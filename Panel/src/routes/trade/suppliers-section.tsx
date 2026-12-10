import { useEffect, useMemo, useState } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TablePaginationFooter } from "@/components/TablePaginationFooter";
import { IconChevronDown, IconEdit, IconPlus, IconTrash } from "@tabler/icons-react";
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
  Pagination,
  ScrollArea,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  Textarea,
  notifications,
} from "@/ui";
import {
  createSupplier,
  createSupplierAddress,
  createSupplierBrand,
  deleteSupplier,
  deleteSupplierAddress,
  deleteSupplierBrand,
  fetchPagedSupplierAddresses,
  fetchPagedSuppliers,
  fetchSupplierBrands,
  fetchSuppliers,
  updateSupplier,
  updateSupplierAddress,
  updateSupplierBrand,
  type SupplierAddressRecord,
  type SupplierBrandRecord,
  type SupplierRecord,
} from "@/lib/api";
import { generateSupplierProfilePdfBlobUrl } from "@/lib/b2bPdf";

const SUPPLIER_CHANNEL_OPTIONS = [
  "Brand Principal",
  "Distributor",
  "Importer",
  "Local Wholesaler",
  "OEM / Co-Packer",
  "Packaging / Materials",
];

const SUPPLIER_ADDRESS_TYPES = ["Manufacture", "Billing", "Warehouse"];

const ROW_HEIGHT = 37;
const HEADER_HEIGHT = 38;

export interface SuppliersSectionProps {
  mode: "suppliers" | "supplier-address";
  search: string;
  filterSupplierId: string | null;
  addSignal: number;
}

export function SuppliersSection({
  mode,
  search,
  filterSupplierId,
  addSignal,
}: SuppliersSectionProps) {
  const queryClient = useQueryClient();
  const [pageSizeStr, setPageSizeStr] = useState<string>("15");
  const pageSize = Number(pageSizeStr) || 15;

  const [supPage, setSupPage] = useState(1);
  const [addrPage, setAddrPage] = useState(1);

  useEffect(() => {
    setSupPage(1);
    setAddrPage(1);
  }, [search, filterSupplierId]);

  const allSuppliersQuery = useQuery({
    queryKey: ["suppliers-all"],
    queryFn: fetchSuppliers,
  });
  const allSuppliers = allSuppliersQuery.data?.suppliers || [];

  const allBrandsQuery = useQuery({
    queryKey: ["supplier-brands-all"],
    queryFn: () => fetchSupplierBrands(),
  });
  const allBrands = allBrandsQuery.data?.brands || [];

  const brandsBySupplier = useMemo(() => {
    const map = new Map<string, SupplierBrandRecord[]>();
    for (const b of allBrands) {
      const list = map.get(b.supplier_id) || [];
      list.push(b);
      map.set(b.supplier_id, list);
    }
    return map;
  }, [allBrands]);

  const pagedSuppliersQuery = useQuery({
    queryKey: ["suppliers-paged", search, supPage, pageSize],
    queryFn: () => fetchPagedSuppliers({ search, page: supPage, limit: pageSize }),
    placeholderData: keepPreviousData,
    enabled: mode === "suppliers",
  });

  const pagedAddressesQuery = useQuery({
    queryKey: ["supplier-addresses-paged", filterSupplierId, search, addrPage, pageSize],
    queryFn: () =>
      fetchPagedSupplierAddresses({
        supplierId: filterSupplierId,
        search,
        page: addrPage,
        limit: pageSize,
      }),
    placeholderData: keepPreviousData,
    enabled: mode === "supplier-address",
  });

  const suppliers = pagedSuppliersQuery.data?.suppliers || [];
  const supTotal = pagedSuppliersQuery.data?.total || 0;
  const supTotalPages = pagedSuppliersQuery.data?.total_pages || 1;

  const addresses = pagedAddressesQuery.data?.addresses || [];
  const addrTotal = pagedAddressesQuery.data?.total || 0;
  const addrTotalPages = pagedAddressesQuery.data?.total_pages || 1;

  const supplierOptions = useMemo(
    () =>
      allSuppliers.map((s) => ({
        value: s.id,
        label: s.company_code ? `${s.supplier_name} (${s.company_code})` : s.supplier_name,
      })),
    [allSuppliers]
  );

  // Supplier Modal State (mirroring Buyer + Chains modal)
  const [supModal, setSupModal] = useState<{ open: boolean; editing: SupplierRecord | null }>({
    open: false,
    editing: null,
  });
  const [companyCode, setCompanyCode] = useState("");
  const [supplierName, setSupplierName] = useState("");
  const [channel, setChannel] = useState<string | null>("Brand Principal");
  const [coName, setCoName] = useState("");
  const [coRegNum, setCoRegNum] = useState("");
  const [coTaxNum, setCoTaxNum] = useState("");
  const [coEmail, setCoEmail] = useState("");
  const [coPhone, setCoPhone] = useState("");

  // Brands inline editor inside Supplier modal
  const [newBrandName, setNewBrandName] = useState("");
  const [editingBrandId, setEditingBrandId] = useState<string | null>(null);
  const [editingBrandName, setEditingBrandName] = useState("");

  const [previewSup, setPreviewSup] = useState<SupplierRecord | null>(null);
  const [supplierProfilePdfUrl, setSupplierProfilePdfUrl] = useState<string | null>(null);
  const [isGeneratingSupPdf, setIsGeneratingSupPdf] = useState(false);
  const [deleteSupTarget, setDeleteSupTarget] = useState<SupplierRecord | null>(null);

  // Supplier Address Modal State
  const [addrModal, setAddrModal] = useState<{
    open: boolean;
    editing: SupplierAddressRecord | null;
  }>({ open: false, editing: null });
  const [addrSupplierId, setAddrSupplierId] = useState<string | null>(null);
  const [addrBrandId, setAddrBrandId] = useState<string | null>(null);
  const [addrType, setAddrType] = useState<string | null>("Manufacture");
  const [locationName, setLocationName] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [country, setCountry] = useState("");
  const [addrContact, setAddrContact] = useState("");
  const [addrPhone, setAddrPhone] = useState("");

  const [previewAddr, setPreviewAddr] = useState<SupplierAddressRecord | null>(null);
  const [deleteAddrTarget, setDeleteAddrTarget] = useState<SupplierAddressRecord | null>(null);

  const editingSupplierBrands = useMemo(() => {
    if (!supModal.editing) return [];
    return brandsBySupplier.get(supModal.editing.id) || [];
  }, [supModal.editing, brandsBySupplier]);

  const addrBrandOptions = useMemo(
    () =>
      allBrands
        .filter((b) => !addrSupplierId || b.supplier_id === addrSupplierId)
        .map((b) => ({ value: b.id, label: b.brand_name })),
    [allBrands, addrSupplierId]
  );

  const openNewSupplier = () => {
    setCompanyCode("");
    setSupplierName("");
    setChannel("Brand Principal");
    setCoName("");
    setCoRegNum("");
    setCoTaxNum("");
    setCoEmail("");
    setCoPhone("");
    setNewBrandName("");
    setEditingBrandId(null);
    setSupModal({ open: true, editing: null });
  };

  const openEditSupplier = (s: SupplierRecord) => {
    setCompanyCode(s.company_code);
    setSupplierName(s.supplier_name);
    setChannel(s.channel || "Brand Principal");
    setCoName(s.company_details?.company_name || "");
    setCoRegNum(s.company_details?.co_reg_num || "");
    setCoTaxNum(s.company_details?.tax_num || "");
    setCoEmail(s.company_details?.email || s.email || "");
    setCoPhone(s.company_details?.phone || s.phone || "");
    setNewBrandName("");
    setEditingBrandId(null);
    setSupModal({ open: true, editing: s });
  };

  const openNewAddress = () => {
    setAddrSupplierId(filterSupplierId || null);
    setAddrBrandId(null);
    setAddrType("Manufacture");
    setLocationName("");
    setAddressLine("");
    setPostalCode("");
    setCountry("");
    setAddrContact("");
    setAddrPhone("");
    setAddrModal({ open: true, editing: null });
  };

  const openEditAddress = (a: SupplierAddressRecord) => {
    setAddrSupplierId(a.supplier_id);
    setAddrBrandId(a.brand_id || null);
    setAddrType(a.address_type || "Manufacture");
    setLocationName(a.location_name || "");
    setAddressLine(a.address || "");
    setPostalCode(a.postal_code || "");
    setCountry(a.country || "");
    setAddrContact(a.contact_person || "");
    setAddrPhone(a.phone || "");
    setAddrModal({ open: true, editing: a });
  };

  useEffect(() => {
    if (addSignal <= 0) return;
    if (mode === "suppliers") {
      openNewSupplier();
    } else {
      openNewAddress();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addSignal]);

  const invalidateSuppliers = () => {
    queryClient.invalidateQueries({ queryKey: ["suppliers-all"] });
    queryClient.invalidateQueries({ queryKey: ["suppliers-paged"] });
    queryClient.invalidateQueries({ queryKey: ["supplier-brands-all"] });
    queryClient.invalidateQueries({ queryKey: ["supplier-addresses-paged"] });
  };

  const saveSupplierMutation = useMutation({
    mutationFn: async () => {
      const company_details = {
        company_name: coName.trim(),
        co_reg_num: coRegNum.trim(),
        tax_num: coTaxNum.trim(),
        email: coEmail.trim(),
        phone: coPhone.trim(),
      };
      const payload = {
        company_code: companyCode.trim(),
        supplier_name: supplierName.trim().toUpperCase(),
        channel: channel || "Brand Principal",
        company_details,
        email: coEmail.trim(),
        phone: coPhone.trim(),
      };
      if (supModal.editing) {
        return updateSupplier(supModal.editing.id, payload);
      }
      return createSupplier(payload);
    },
    onSuccess: () => {
      invalidateSuppliers();
      setSupModal({ open: false, editing: null });
      notifications.show({
        color: "green",
        title: supModal.editing ? "Supplier Updated" : "Supplier Added",
        message: "Supplier registry saved.",
      });
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Save Failed",
        message: err instanceof Error ? err.message : "Could not save supplier.",
      });
    },
  });

  const addBrandMutation = useMutation({
    mutationFn: () => {
      if (!supModal.editing) throw new Error("Save supplier first.");
      return createSupplierBrand({
        supplier_id: supModal.editing.id,
        brand_name: newBrandName.trim(),
      });
    },
    onSuccess: () => {
      invalidateSuppliers();
      setNewBrandName("");
      notifications.show({ color: "green", title: "Brand Added", message: "Brand added." });
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Failed",
        message: err instanceof Error ? err.message : "Could not add brand.",
      });
    },
  });

  const updateBrandMutation = useMutation({
    mutationFn: (payload: { id: string; brand_name: string }) =>
      updateSupplierBrand(payload.id, { brand_name: payload.brand_name }),
    onSuccess: () => {
      invalidateSuppliers();
      setEditingBrandId(null);
      setEditingBrandName("");
    },
  });

  const deleteBrandMutation = useMutation({
    mutationFn: (id: string) => deleteSupplierBrand(id),
    onSuccess: () => {
      invalidateSuppliers();
    },
  });

  const deleteSupplierMutation = useMutation({
    mutationFn: (id: string) => deleteSupplier(id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries();
      const prevQueries = queryClient.getQueriesData({});
      queryClient.setQueriesData({}, (old: unknown) => {
        if (Array.isArray(old)) {
          const next = old.filter((item) => (item as { id?: unknown } | null)?.id !== id);
          return next.length === old.length ? old : next;
        }
        if (old && typeof old === "object") {
          const obj = old as Record<string, unknown>;
          let changed = false;
          const copy: Record<string, unknown> = { ...obj };
          for (const key of Object.keys(obj)) {
            const val = obj[key];
            if (Array.isArray(val)) {
              const next = val.filter((item) => (item as { id?: unknown } | null)?.id !== id);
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
      setDeleteSupTarget(null);
      return { prevQueries };
    },
    onSuccess: () => {
      invalidateSuppliers();
      setDeleteSupTarget(null);
      notifications.show({ color: "green", title: "Deleted", message: "Supplier removed." });
    },
    onError: (err: Error, _id, context) => {
      if (context?.prevQueries) {
        for (const [key, data] of context.prevQueries) {
          queryClient.setQueryData(key, data);
        }
      }
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const saveAddressMutation = useMutation({
    mutationFn: async () => {
      if (!addrSupplierId || !addressLine.trim()) {
        throw new Error("Supplier and Address are required.");
      }
      const isBrandLinked = addrType !== "Billing";
      if (isBrandLinked && !addrBrandId) {
        throw new Error("Select a Brand for Manufacture / Warehouse address.");
      }
      const payload = {
        supplier_id: addrSupplierId,
        brand_id: addrBrandId || "",
        address_type: addrType || "Manufacture",
        location_name: locationName.trim(),
        address: addressLine.trim(),
        postal_code: postalCode.trim(),
        country: country.trim(),
        contact_person: addrContact.trim(),
        phone: addrPhone.trim(),
      };
      if (addrModal.editing) {
        return updateSupplierAddress(addrModal.editing.id, payload);
      }
      return createSupplierAddress(payload);
    },
    onSuccess: () => {
      invalidateSuppliers();
      setAddrModal({ open: false, editing: null });
      notifications.show({
        color: "green",
        title: addrModal.editing ? "Address Updated" : "Address Added",
        message: "Supplier address saved.",
      });
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Save Failed",
        message: err instanceof Error ? err.message : "Could not save address.",
      });
    },
  });

  const deleteAddressMutation = useMutation({
    mutationFn: (id: string) => deleteSupplierAddress(id),
    onMutate: async (id: string) => {
      await queryClient.cancelQueries();
      const prevQueries = queryClient.getQueriesData({});
      queryClient.setQueriesData({}, (old: unknown) => {
        if (Array.isArray(old)) {
          const next = old.filter((item) => (item as { id?: unknown } | null)?.id !== id);
          return next.length === old.length ? old : next;
        }
        if (old && typeof old === "object") {
          const obj = old as Record<string, unknown>;
          let changed = false;
          const copy: Record<string, unknown> = { ...obj };
          for (const key of Object.keys(obj)) {
            const val = obj[key];
            if (Array.isArray(val)) {
              const next = val.filter((item) => (item as { id?: unknown } | null)?.id !== id);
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
      setDeleteAddrTarget(null);
      return { prevQueries };
    },
    onSuccess: () => {
      invalidateSuppliers();
      setDeleteAddrTarget(null);
      notifications.show({ color: "green", title: "Deleted", message: "Supplier address removed." });
    },
    onError: (err: Error, _id, context) => {
      if (context?.prevQueries) {
        for (const [key, data] of context.prevQueries) {
          queryClient.setQueryData(key, data);
        }
      }
      notifications.show({ color: "red", title: "Delete Failed", message: err.message });
    },
  });

  const previewSupAddressesQuery = useQuery({
    queryKey: ["supplier-addresses-preview", previewSup?.id],
    queryFn: () =>
      fetchPagedSupplierAddresses({
        supplierId: previewSup?.id,
        page: 1,
        limit: 500,
      }),
    enabled: Boolean(previewSup),
  });

  useEffect(() => {
    if (!previewSup) {
      setSupplierProfilePdfUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      return;
    }
    if (previewSupAddressesQuery.isLoading) return;
    let cancelled = false;
    setIsGeneratingSupPdf(true);
    generateSupplierProfilePdfBlobUrl({
      supplier: previewSup,
      brands: brandsBySupplier.get(previewSup.id) || [],
      addresses: previewSupAddressesQuery.data?.addresses || [],
    })
      .then((url) => {
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        setSupplierProfilePdfUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      })
      .catch((err) => {
        if (!cancelled) {
          notifications.show({
            color: "red",
            title: "PDF Error",
            message: err instanceof Error ? err.message : "Failed to generate supplier profile PDF.",
          });
        }
      })
      .finally(() => {
        if (!cancelled) setIsGeneratingSupPdf(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewSup, previewSupAddressesQuery.isLoading, previewSupAddressesQuery.data]);

  return (
    <>
      {mode === "suppliers" ? (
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
                  <Table.Th w={230}>Supplier Name</Table.Th>
                  <Table.Th>Brands</Table.Th>
                  <Table.Th w={155}>Channel</Table.Th>
                  <Table.Th w={135}>Action</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {pagedSuppliersQuery.isLoading ? (
                  <Table.Tr>
                    <Table.Td colSpan={5}>
                      <Center py="xl">
                        <Loader size="sm" />
                      </Center>
                    </Table.Td>
                  </Table.Tr>
                ) : suppliers.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={5}>
                      <Center py="xl">
                        <Text size="sm" c="dimmed">
                          No suppliers found.
                        </Text>
                      </Center>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  suppliers.map((s) => {
                    const supBrands = brandsBySupplier.get(s.id) || [];
                    return (
                      <Table.Tr key={s.id}>
                        <Table.Td w={135}>
                          <Text size="xs" ff="monospace" fw={600} truncate>
                            {s.company_code}
                          </Text>
                        </Table.Td>
                        <Table.Td w={230}>
                          <Text size="xs" fw={600} truncate>
                            {s.supplier_name}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" c="dimmed" truncate>
                            {supBrands.length > 0
                              ? supBrands.map((b) => `${b.brand_name} (${b.qty_address || 0})`).join(", ")
                              : "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td w={155}>
                          <Text size="xs" truncate>
                            {s.channel || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td w={135}>
                          <Group gap={4} wrap="nowrap">
                            <Button
                              size="compact-xs"
                              variant="light"
                              onClick={() => setPreviewSup(s)}
                            >
                              Preview
                            </Button>
                            <Menu position="bottom-end" withinPortal>
                              <Menu.Target>
                                <Button size="compact-xs" variant="subtle" px={6}>
                                  <IconChevronDown size={14} />
                                </Button>
                              </Menu.Target>
                              <Menu.Dropdown>
                                <Menu.Item
                                  leftSection={<IconEdit size={14} />}
                                  onClick={() => openEditSupplier(s)}
                                >
                                  Edit
                                </Menu.Item>
                                <Menu.Item
                                  color="red"
                                  leftSection={<IconTrash size={14} />}
                                  onClick={() => setDeleteSupTarget(s)}
                                >
                                  Delete
                                </Menu.Item>
                              </Menu.Dropdown>
                            </Menu>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })
                )}
              </Table.Tbody>
            </Table>
          </Box>

          <TablePaginationFooter
            page={supPage}
            totalPages={supTotalPages}
            pageSize={pageSizeStr}
            onPageChange={setSupPage}
            onPageSizeChange={setPageSizeStr}
            totalCount={supTotal}
            countLabel="Suppliers"
          />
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
                  <Table.Th w={110}>Type</Table.Th>
                  <Table.Th w={150}>Brand</Table.Th>
                  <Table.Th w={190}>Supplier</Table.Th>
                  <Table.Th>Address</Table.Th>
                  <Table.Th w={150}>Country / Postal</Table.Th>
                  <Table.Th w={135}>Action</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {pagedAddressesQuery.isLoading ? (
                  <Table.Tr>
                    <Table.Td colSpan={6}>
                      <Center py="xl">
                        <Loader size="sm" />
                      </Center>
                    </Table.Td>
                  </Table.Tr>
                ) : addresses.length === 0 ? (
                  <Table.Tr>
                    <Table.Td colSpan={6}>
                      <Center py="xl">
                        <Text size="sm" c="dimmed">
                          No supplier addresses found.
                        </Text>
                      </Center>
                    </Table.Td>
                  </Table.Tr>
                ) : (
                  addresses.map((a) => (
                    <Table.Tr key={a.id}>
                      <Table.Td w={110}>
                        <Text size="xs" fw={500} truncate>
                          {a.address_type}
                        </Text>
                      </Table.Td>
                      <Table.Td w={150}>
                        <Text size="xs" c="dimmed" truncate>
                          {a.brand_name || "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td w={190}>
                        <Text size="xs" fw={600} truncate>
                          {a.supplier_name || a.supplier_id}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" truncate>
                          {a.location_name ? `${a.location_name} — ${a.address}` : a.address}
                        </Text>
                      </Table.Td>
                      <Table.Td w={150}>
                        <Text size="xs" truncate>
                          {[a.country, a.postal_code].filter(Boolean).join(" ") || "-"}
                        </Text>
                      </Table.Td>
                      <Table.Td w={135}>
                        <Group gap={4} wrap="nowrap">
                          <Button
                            size="compact-xs"
                            variant="light"
                            onClick={() => setPreviewAddr(a)}
                          >
                            Preview
                          </Button>
                          <Menu position="bottom-end" withinPortal>
                            <Menu.Target>
                              <Button size="compact-xs" variant="subtle" px={6}>
                                <IconChevronDown size={14} />
                              </Button>
                            </Menu.Target>
                            <Menu.Dropdown>
                              <Menu.Item
                                leftSection={<IconEdit size={14} />}
                                onClick={() => openEditAddress(a)}
                              >
                                Edit
                              </Menu.Item>
                              <Menu.Item
                                color="red"
                                leftSection={<IconTrash size={14} />}
                                onClick={() => setDeleteAddrTarget(a)}
                              >
                                Delete
                              </Menu.Item>
                            </Menu.Dropdown>
                          </Menu>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  ))
                )}
              </Table.Tbody>
            </Table>
          </Box>

          <TablePaginationFooter
            page={addrPage}
            totalPages={addrTotalPages}
            pageSize={pageSizeStr}
            onPageChange={setAddrPage}
            onPageSizeChange={setPageSizeStr}
            totalCount={addrTotal}
            countLabel="Supplier Addresses"
          />
        </Stack>
      )}

      {/* Add/Edit Supplier + Brands + Company Details Modal */}
      <Modal
        opened={supModal.open}
        onClose={() => setSupModal({ open: false, editing: null })}
        title={supModal.editing ? "Edit Supplier" : "Add Supplier"}
        size="lg"
        centered
      >
        <Stack gap="md">
          <Group grow>
            <TextInput
              label="Company Code"
              placeholder="e.g. 4000/S001"
              required
              disabled={Boolean(supModal.editing)}
              value={companyCode}
              onChange={(e) => setCompanyCode(e.currentTarget.value)}
            />
            <Select
              label="Channel"
              data={SUPPLIER_CHANNEL_OPTIONS}
              value={channel}
              onChange={setChannel}
              searchable
            />
          </Group>
          <TextInput
            label="Supplier Name"
            placeholder="e.g. XYZ MANUFACTURING SDN BHD"
            required
            value={supplierName}
            onChange={(e) => setSupplierName(e.currentTarget.value)}
          />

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
              placeholder="e.g. 201001000001"
              value={coRegNum}
              onChange={(e) => setCoRegNum(e.currentTarget.value)}
            />
            <TextInput
              label="Tax Num"
              placeholder="e.g. SST / GST / Tax ID"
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

          {supModal.editing && (
            <>
              <Divider label="Brands" labelPosition="left" />
              <Stack gap="xs">
                {editingSupplierBrands.length > 0 ? (
                  <Stack gap={6}>
                    {editingSupplierBrands.map((b) => (
                      <Group key={b.id} justify="space-between" gap="xs">
                        {editingBrandId === b.id ? (
                          <Group flex={1} gap="xs">
                            <TextInput
                              size="xs"
                              flex={1}
                              value={editingBrandName}
                              onChange={(e) => setEditingBrandName(e.currentTarget.value)}
                            />
                            <Button
                              size="xs"
                              loading={updateBrandMutation.isPending}
                              onClick={() =>
                                updateBrandMutation.mutate({
                                  id: b.id,
                                  brand_name: editingBrandName.trim(),
                                })
                              }
                            >
                              Save
                            </Button>
                            <Button
                              size="xs"
                              variant="default"
                              onClick={() => setEditingBrandId(null)}
                            >
                              Cancel
                            </Button>
                          </Group>
                        ) : (
                          <>
                            <Text size="xs" fw={600}>
                              {b.brand_name} ({b.qty_address || 0} addresses)
                            </Text>
                            <Group gap={4}>
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                onClick={() => {
                                  setEditingBrandId(b.id);
                                  setEditingBrandName(b.brand_name);
                                }}
                              >
                                <IconEdit size={14} />
                              </ActionIcon>
                              <ActionIcon
                                size="sm"
                                variant="subtle"
                                color="red"
                                loading={deleteBrandMutation.isPending}
                                onClick={() => deleteBrandMutation.mutate(b.id)}
                              >
                                <IconTrash size={14} />
                              </ActionIcon>
                            </Group>
                          </>
                        )}
                      </Group>
                    ))}
                  </Stack>
                ) : (
                  <Text size="xs" c="dimmed">
                    No brands added yet.
                  </Text>
                )}

                <Group gap="xs">
                  <TextInput
                    size="xs"
                    flex={1}
                    placeholder="Add new brand (e.g. BRAND A)"
                    value={newBrandName}
                    onChange={(e) => setNewBrandName(e.currentTarget.value)}
                  />
                  <Button
                    size="xs"
                    leftSection={<IconPlus size={14} />}
                    disabled={!newBrandName.trim()}
                    loading={addBrandMutation.isPending}
                    onClick={() => addBrandMutation.mutate()}
                  >
                    Add Brand
                  </Button>
                </Group>
              </Stack>
            </>
          )}

          <Group justify="flex-end">
            <Button
              variant="default"
              onClick={() => setSupModal({ open: false, editing: null })}
            >
              Cancel
            </Button>
            <Button
              loading={saveSupplierMutation.isPending}
              onClick={() => saveSupplierMutation.mutate()}
            >
              Save Supplier
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Preview Supplier PDF Modal */}
      <Modal
        opened={Boolean(previewSup)}
        onClose={() => setPreviewSup(null)}
        title={previewSup ? `Supplier Profile PDF — ${previewSup.supplier_name}` : "Supplier Profile PDF"}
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
        {previewSupAddressesQuery.isLoading || isGeneratingSupPdf ? (
          <Center h="100%">
            <Loader size="sm" />
          </Center>
        ) : supplierProfilePdfUrl ? (
          <Box w="100%" h="100%" style={{ overflow: "hidden" }}>
            <iframe
              src={supplierProfilePdfUrl}
              title={`Supplier Profile — ${previewSup?.supplier_name || ""}`}
              style={{ width: "100%", height: "100%", border: 0, display: "block" }}
            />
          </Box>
        ) : null}
      </Modal>

      {/* Delete Supplier Modal */}
      <Modal
        opened={Boolean(deleteSupTarget)}
        onClose={() => setDeleteSupTarget(null)}
        title="Delete Supplier"
        centered
        size="sm"
      >
        <Stack gap="md">
          <Text size="sm">
            Delete supplier <b>{deleteSupTarget?.supplier_name}</b>?
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleteSupTarget(null)}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={deleteSupplierMutation.isPending}
              onClick={() => deleteSupTarget && deleteSupplierMutation.mutate(deleteSupTarget.id)}
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Add/Edit Supplier Address Modal */}
      <Modal
        opened={addrModal.open}
        onClose={() => setAddrModal({ open: false, editing: null })}
        title={addrModal.editing ? "Edit Supplier Address" : "Add Supplier Address"}
        size="lg"
        centered
      >
        <Stack gap="md">
          <Group grow>
            <Select
              label="Supplier"
              placeholder="Select supplier"
              data={supplierOptions}
              searchable
              required
              value={addrSupplierId}
              onChange={(val) => {
                setAddrSupplierId(val);
                setAddrBrandId(null);
              }}
            />
            <Select
              label="Address Type"
              data={SUPPLIER_ADDRESS_TYPES}
              required
              value={addrType}
              onChange={setAddrType}
            />
          </Group>
          <Group grow>
            <Select
              label={addrType === "Billing" ? "Brand (Optional for Billing)" : "Brand"}
              placeholder={
                addrSupplierId ? "Select supplier brand" : "Select supplier first"
              }
              data={addrBrandOptions}
              searchable
              clearable
              required={addrType !== "Billing"}
              value={addrBrandId}
              onChange={setAddrBrandId}
            />
            <TextInput
              label="Location / Factory / Warehouse Name"
              placeholder="e.g. Penang Plant 1"
              value={locationName}
              onChange={(e) => setLocationName(e.currentTarget.value)}
            />
          </Group>
          <Textarea
            label="Address"
            required
            minRows={2}
            value={addressLine}
            onChange={(e) => setAddressLine(e.currentTarget.value)}
          />
          <Group grow>
            <TextInput
              label="Country"
              placeholder="e.g. Malaysia"
              value={country}
              onChange={(e) => setCountry(e.currentTarget.value)}
            />
            <TextInput
              label="Postal Code"
              value={postalCode}
              onChange={(e) => setPostalCode(e.currentTarget.value)}
            />
          </Group>
          <Group grow>
            <TextInput
              label="Contact Person"
              value={addrContact}
              onChange={(e) => setAddrContact(e.currentTarget.value)}
            />
            <TextInput
              label="Phone"
              value={addrPhone}
              onChange={(e) => setAddrPhone(e.currentTarget.value)}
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
              loading={saveAddressMutation.isPending}
              onClick={() => saveAddressMutation.mutate()}
            >
              Save Address
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Preview Supplier Address Modal */}
      <Modal
        opened={Boolean(previewAddr)}
        onClose={() => setPreviewAddr(null)}
        title={previewAddr ? `${previewAddr.address_type} Address` : "Address"}
        centered
      >
        {previewAddr && (
          <Stack gap="xs">
            <Text size="sm" fw={700}>
              {previewAddr.supplier_name || previewAddr.supplier_id}
              {previewAddr.brand_name ? ` — ${previewAddr.brand_name}` : ""}
            </Text>
            {previewAddr.location_name && (
              <Text size="xs" fw={600}>
                {previewAddr.location_name}
              </Text>
            )}
            <Text size="sm">{previewAddr.address}</Text>
            <Text size="xs" c="dimmed">
              {[previewAddr.country, previewAddr.postal_code].filter(Boolean).join(" ")}
            </Text>
            {(previewAddr.contact_person || previewAddr.phone) && (
              <Text size="xs" c="dimmed">
                Contact: {[previewAddr.contact_person, previewAddr.phone].filter(Boolean).join(" | ")}
              </Text>
            )}
          </Stack>
        )}
      </Modal>

      {/* Delete Supplier Address Modal */}
      <Modal
        opened={Boolean(deleteAddrTarget)}
        onClose={() => setDeleteAddrTarget(null)}
        title="Delete Supplier Address"
        centered
        size="sm"
      >
        <Stack gap="md">
          <Text size="sm">
            Delete this {deleteAddrTarget?.address_type} address?
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleteAddrTarget(null)}>
              Cancel
            </Button>
            <Button
              color="red"
              loading={deleteAddressMutation.isPending}
              onClick={() =>
                deleteAddrTarget && deleteAddressMutation.mutate(deleteAddrTarget.id)
              }
            >
              Delete
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

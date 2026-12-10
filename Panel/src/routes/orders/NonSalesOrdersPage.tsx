import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { TablePaginationFooter } from "@/components/TablePaginationFooter";
import {
  IconBan,
  IconChevronDown,
  IconEdit,
  IconPlus,
  IconSearch,
  IconTrash,
} from "@tabler/icons-react";
import {
  ActionIcon,
  Anchor,
  Box,
  Button,
  Center,
  Divider,
  Flex,
  Group,
  Loader,
  Menu,
  Modal,
  NumberInput,
  Paper,
  ScrollArea,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Tabs,
  Text,
  Textarea,
  TextInput,
  notifications,
} from "@/ui";
import {
  cancelNonSalesDo,
  createNonSalesDo,
  deleteNonSalesDo,
  fetchBuyers,
  fetchCatalogProductList,
  fetchNonSalesDos,
  fetchSuppliers,
  type NonSalesBillParticular,
  type NonSalesDoItem,
  type OrderNonSalesRecord,
  updateNonSalesDo,
} from "@/lib/api";
import {
  formatDateDMY,
  generateNonSalesPdfBlobUrl,
  syncNonSalesDoSnapshot,
} from "@/lib/b2bPdf";
import { getStoredUser } from "@/lib/session";

type NonSalesTab = "Pending" | "In Progress" | "Complete" | "Cancelled" | "All";
const STATUS_TABS: NonSalesTab[] = ["Pending", "In Progress", "Complete", "Cancelled", "All"];

const PURPOSE_PRESETS = [
  "Sample",
  "Marketing",
  "Event / Roadshow",
  "Sponsorship",
  "Replacement",
  "Internal Use",
  "Custom",
];

function emptyParticular(
  partyType: NonSalesBillParticular["party_type"] = "HSG Global",
  defaultPct: number | null = 100
): NonSalesBillParticular {
  return {
    party_type: partyType,
    party_source: "custom",
    company_code: "",
    party_name: partyType === "HSG Global" ? "HSG Global" : "",
    particulars: "",
    share_pct: defaultPct,
    amount: null,
    ref_number: "",
  };
}

export function NonSalesOrdersPage() {
  const queryClient = useQueryClient();
  const currentUser = getStoredUser();
  const actorName = currentUser?.name || currentUser?.email || "Admin";

  const [activeTab, setActiveTab] = useState<NonSalesTab>("Pending");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSizeStr, setPageSizeStr] = useState<string>("15");
  const pageSize = Number(pageSizeStr) || 15;
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<OrderNonSalesRecord | null>(null);
  const [sovModalRow, setSovModalRow] = useState<OrderNonSalesRecord | null>(null);
  const [sovItems, setSovItems] = useState<NonSalesDoItem[]>([]);
  const [viewer, setViewer] = useState<{
    row: OrderNonSalesRecord;
    docType: "DO" | "GDN" | "SOV";
    blobUrl: string;
  } | null>(null);

  // Form State — Public DO / Delivery
  const [purposeSelect, setPurposeSelect] = useState<string>("Sample");
  const [customPurpose, setCustomPurpose] = useState<string>("");
  const [recipientName, setRecipientName] = useState("");
  const [recipientPhone, setRecipientPhone] = useState("");
  const [deliveryMethod, setDeliveryMethod] = useState<"Company Delivery" | "Self-Pickup">(
    "Self-Pickup"
  );
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [deliveryInstruction, setDeliveryInstruction] = useState("");
  const [items, setItems] = useState<NonSalesDoItem[]>([]);

  // Form State — Internal SOV & Chargeable (Hidden from DO, Picker, Driver)
  const [sovNumber, setSovNumber] = useState("");
  const [remark, setRemark] = useState("");
  const [chargeMode, setChargeMode] = useState<"non_chargeable" | "chargeable">("non_chargeable");
  const [chargeSplitMode, setChargeSplitMode] = useState<"single" | "split">("single");
  const [billTo, setBillTo] = useState("");
  const [billParticulars, setBillParticulars] = useState<NonSalesBillParticular[]>([]);
  const [showCodeByIdx, setShowCodeByIdx] = useState<Record<number, boolean>>({});

  useEffect(() => {
    return () => {
      if (viewer?.blobUrl) URL.revokeObjectURL(viewer.blobUrl);
    };
  }, [viewer]);

  const dosQuery = useQuery({
    queryKey: ["orders-non-sales", search],
    queryFn: () => fetchNonSalesDos({ search }),
  });

  const catalogQuery = useQuery({
    queryKey: ["catalog-products", "active-for-non-sales"],
    queryFn: () => fetchCatalogProductList({ status: "Active", pageSize: 200 }),
  });

  const buyersQuery = useQuery({
    queryKey: ["buyers", "for-non-sales"],
    queryFn: () => fetchBuyers(),
  });

  const suppliersQuery = useQuery({
    queryKey: ["suppliers", "for-non-sales"],
    queryFn: () => fetchSuppliers(),
  });

  const productOptions = useMemo(() => {
    const list = catalogQuery.data?.products || [];
    return list.map((p) => ({
      value: p.sku,
      label: `${p.sku} — ${p.product_name}`,
      product: p,
    }));
  }, [catalogQuery.data]);

  const companyOptions = useMemo(() => {
    const buyers = (buyersQuery.data?.buyers || []).map((b) => ({
      value: `buyer::${b.company_code || b.id}::${b.buyer_name}`,
      label: b.buyer_name,
      source: "buyer" as const,
      code: b.company_code || b.id,
      name: b.buyer_name,
    }));
    const suppliers = (suppliersQuery.data?.suppliers || []).map((s) => ({
      value: `supplier::${s.company_code || s.id}::${s.supplier_name}`,
      label: s.supplier_name,
      source: "supplier" as const,
      code: s.company_code || s.id,
      name: s.supplier_name,
    }));
    return [...buyers, ...suppliers];
  }, [buyersQuery.data, suppliersQuery.data]);

  const filteredRows = useMemo(() => {
    const all = dosQuery.data?.items || [];
    return all.filter((row) => {
      const st = row.status || "Ready to Pick";
      if (activeTab === "Pending") return st === "Ready to Pick";
      if (activeTab === "In Progress") {
        return st === "Picking" || st === "Ready to Delivery" || st === "Loaded" || st === "Out for Delivery";
      }
      if (activeTab === "Complete") return st === "Delivered";
      if (activeTab === "Cancelled") return st === "Cancelled";
      return true;
    });
  }, [dosQuery.data, activeTab]);

  useEffect(() => {
    setPage(1);
  }, [activeTab, search]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const paginatedRows = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, page, pageSize]);

  const totalItemsAmount = useMemo(
    () =>
      items.reduce(
        (sum, it) => sum + (Number(it.qty) || 0) * (Number(it.unit_price) || 0),
        0
      ),
    [items]
  );

  const allocatedSplitAmount = useMemo(
    () =>
      billParticulars.reduce((sum, bp) => {
        if (bp.amount !== null && bp.amount !== undefined) return sum + Number(bp.amount || 0);
        if (bp.share_pct !== null && bp.share_pct !== undefined) {
          return sum + (totalItemsAmount * Number(bp.share_pct || 0)) / 100;
        }
        return sum;
      }, 0),
    [billParticulars, totalItemsAmount]
  );

  const resetForm = () => {
    setEditing(null);
    setPurposeSelect("Sample");
    setCustomPurpose("");
    setRecipientName("");
    setRecipientPhone("");
    setDeliveryMethod("Self-Pickup");
    setDeliveryAddress("");
    setPostalCode("");
    setDeliveryInstruction("");
    setItems([{ sku: "", product_name: "", qty: 1, uom: "EA", unit_price: 0, total_price: 0 }]);
    setSovNumber("");
    setRemark("");
    setChargeMode("non_chargeable");
    setChargeSplitMode("single");
    setBillTo("");
    setBillParticulars([emptyParticular("HSG Global", 100)]);
    setShowCodeByIdx({});
  };

  const openNew = () => {
    resetForm();
    setModalOpen(true);
  };

  const openEdit = (row: OrderNonSalesRecord) => {
    setEditing(row);
    const p = row.purpose || "Sample";
    if (PURPOSE_PRESETS.includes(p) && p !== "Custom") {
      setPurposeSelect(p);
      setCustomPurpose("");
    } else {
      setPurposeSelect("Custom");
      setCustomPurpose(p);
    }
    setRecipientName(row.recipient_name || "");
    setRecipientPhone(row.recipient_phone || "");
    if (row.delivery_address === "Self-Pickup") {
      setDeliveryMethod("Self-Pickup");
      setDeliveryAddress("");
    } else {
      setDeliveryMethod("Company Delivery");
      setDeliveryAddress(row.delivery_address || "");
    }
    setPostalCode(row.postal_code || "");
    setDeliveryInstruction(row.delivery_instruction || "");
    setItems(
      Array.isArray(row.items) && row.items.length > 0
        ? row.items
        : [{ sku: "", product_name: "", qty: 1, uom: "CTN" }]
    );
    setSovNumber(row.sov_number || "");
    setRemark(row.remark || "");
    setChargeMode(row.is_chargeable ? "chargeable" : "non_chargeable");
    setChargeSplitMode(row.charge_split_mode === "split" ? "split" : "single");
    setBillTo(row.bill_to || "");
    setBillParticulars(
      Array.isArray(row.bill_particulars) && row.bill_particulars.length > 0
        ? row.bill_particulars
        : [emptyParticular("HSG Global", 100)]
    );
    setShowCodeByIdx({});
    setModalOpen(true);
  };

  const openSovModal = (row: OrderNonSalesRecord) => {
    setSovModalRow(row);
    setSovNumber(row.sov_number || "");
    setRemark(row.remark || "");
    setChargeMode(row.is_chargeable ? "chargeable" : "non_chargeable");
    setChargeSplitMode(row.charge_split_mode === "split" ? "split" : "single");
    setBillTo(row.bill_to || "");
    setBillParticulars(
      Array.isArray(row.bill_particulars) && row.bill_particulars.length > 0
        ? row.bill_particulars
        : [emptyParticular("HSG Global", 100)]
    );
    setShowCodeByIdx({});
    setSovItems(
      (Array.isArray(row.items) ? row.items : []).map((it) => {
        const deliv = Number(it.delivered_qty ?? it.qty) || 0;
        const ret = Number(it.returned_qty || 0);
        const up = Number(it.unit_price) || 0;
        return {
          ...it,
          delivered_qty: deliv,
          returned_qty: ret,
          unit_price: up,
          total_price: Math.round(Math.max(0, deliv - ret) * up * 100) / 100,
        };
      })
    );
  };

  const sovNetTotal = useMemo(
    () =>
      sovItems.reduce((sum, it) => {
        const deliv = Number(it.delivered_qty ?? it.qty) || 0;
        const ret = Number(it.returned_qty || 0);
        const net = Math.max(0, deliv - ret);
        return sum + net * (Number(it.unit_price) || 0);
      }, 0),
    [sovItems]
  );

  const handleOpenPdf = async (row: OrderNonSalesRecord, docType: "DO" | "GDN" | "SOV") => {
    try {
      const blobUrl = await generateNonSalesPdfBlobUrl(row, docType);
      setViewer((prev) => {
        if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
        return { row, docType, blobUrl };
      });
    } catch (err) {
      notifications.show({
        color: "red",
        title: "PDF Error",
        message: err instanceof Error ? err.message : "Failed to generate PDF.",
      });
    }
  };

  const closeViewer = () => {
    if (viewer?.blobUrl) URL.revokeObjectURL(viewer.blobUrl);
    setViewer(null);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const resolvedPurpose =
        purposeSelect === "Custom" ? customPurpose.trim() || "Others" : purposeSelect;
      const validItems = items.filter((it) => (it.sku || it.product_name) && Number(it.qty) > 0);
      const isSelfPickup = deliveryMethod === "Self-Pickup";
      if (!recipientName.trim()) throw new Error("Recipient name is required.");
      if (!isSelfPickup && !deliveryAddress.trim()) {
        throw new Error("Delivery address is required.");
      }
      if (validItems.length === 0) throw new Error("Add at least one product item.");

      const isChargeable = chargeMode === "chargeable";
      const payload = {
        purpose: resolvedPurpose,
        sov_number: sovNumber.trim(),
        recipient_name: recipientName.trim(),
        recipient_phone: recipientPhone.trim(),
        delivery_address: isSelfPickup ? "Self-Pickup" : deliveryAddress.trim(),
        postal_code: isSelfPickup ? "" : postalCode.trim(),
        delivery_instruction: isSelfPickup ? "" : deliveryInstruction.trim(),
        remark: remark.trim(),
        items: validItems,
        is_chargeable: isChargeable,
        charge_split_mode: chargeSplitMode,
        bill_to: isChargeable ? billTo.trim() : "",
        bill_particulars: isChargeable ? billParticulars : [],
      };

      const res = editing
        ? await updateNonSalesDo(editing.id, { ...payload, updated_by: actorName })
        : await createNonSalesDo({ ...payload, created_by: actorName });

      void syncNonSalesDoSnapshot(res.item);
      return res.item;
    },
    onMutate: () => {
      if (editing) {
        setModalOpen(false);
      }
    },
    onSuccess: (saved) => {
      queryClient.setQueriesData<{ items: OrderNonSalesRecord[] }>(
        { queryKey: ["orders-non-sales"] },
        (old) => {
          if (!old || !Array.isArray(old.items)) return old;
          const exists = old.items.some((r) => r.id === saved.id);
          return {
            items: exists
              ? old.items.map((r) => (r.id === saved.id ? saved : r))
              : [saved, ...old.items],
          };
        }
      );
      queryClient.invalidateQueries({ queryKey: ["orders-non-sales"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "fulfillment"] });
      setModalOpen(false);
      notifications.show({
        color: "teal",
        title: editing ? "Non-Sales Order Updated" : "Non-Sales Order Created",
        message: `${saved.do_number} saved.`,
      });
    },
    onError: (err) => {
      notifications.show({
        color: "red",
        title: "Save Failed",
        message: err instanceof Error ? err.message : "Failed to save Non-Sales Order.",
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => cancelNonSalesDo(id, actorName),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ["orders-non-sales"] });
      const prev = queryClient.getQueriesData<{ items: OrderNonSalesRecord[] }>({
        queryKey: ["orders-non-sales"],
      });
      queryClient.setQueriesData<{ items: OrderNonSalesRecord[] }>(
        { queryKey: ["orders-non-sales"] },
        (old) =>
          old
            ? { items: old.items.map((r) => (r.id === id ? { ...r, status: "Cancelled" } : r)) }
            : old
      );
      return { prev };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["orders-non-sales"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "fulfillment"] });
      notifications.show({ color: "orange", title: "Cancelled", message: "Order cancelled." });
    },
    onError: (err, _id, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Cancel Failed",
        message: err instanceof Error ? err.message : "Failed to cancel order.",
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteNonSalesDo(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ["orders-non-sales"] });
      const prev = queryClient.getQueriesData<{ items: OrderNonSalesRecord[] }>({
        queryKey: ["orders-non-sales"],
      });
      queryClient.setQueriesData<{ items: OrderNonSalesRecord[] }>(
        { queryKey: ["orders-non-sales"] },
        (old) => (old ? { items: old.items.filter((r) => r.id !== id) } : old)
      );
      return { prev };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["orders-non-sales"] });
      queryClient.invalidateQueries({ queryKey: ["orders", "fulfillment"] });
      notifications.show({ color: "red", title: "Deleted", message: "Non-Sales Order deleted." });
    },
    onError: (err, _id, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Delete Failed",
        message: err instanceof Error ? err.message : "Failed to delete order.",
      });
    },
  });

  const revokeSovMutation = useMutation({
    mutationFn: (id: string) => updateNonSalesDo(id, { sov_number: "", updated_by: actorName }),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: ["orders-non-sales"] });
      const prev = queryClient.getQueriesData<{ items: OrderNonSalesRecord[] }>({
        queryKey: ["orders-non-sales"],
      });
      queryClient.setQueriesData<{ items: OrderNonSalesRecord[] }>(
        { queryKey: ["orders-non-sales"] },
        (old) =>
          old
            ? { items: old.items.map((r) => (r.id === id ? { ...r, sov_number: "" } : r)) }
            : old
      );
      return { prev };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["orders-non-sales"] });
      notifications.show({ color: "orange", title: "SOV Revoked", message: "SOV reference removed." });
    },
    onError: (err, _id, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "Revoke Failed",
        message: err instanceof Error ? err.message : "Failed to revoke SOV.",
      });
    },
  });

  const saveSovMutation = useMutation({
    mutationFn: async () => {
      if (!sovModalRow) throw new Error("No order selected.");
      if (!sovNumber.trim()) throw new Error("Stock Out Voucher Ref No. is required.");
      const isChargeable = chargeMode === "chargeable";
      return updateNonSalesDo(sovModalRow.id, {
        sov_number: sovNumber.trim(),
        remark: remark.trim(),
        items: sovItems,
        is_chargeable: isChargeable,
        charge_split_mode: chargeSplitMode,
        bill_to: isChargeable ? billTo.trim() : "",
        bill_particulars: isChargeable ? billParticulars : [],
        updated_by: actorName,
      });
    },
    onMutate: async () => {
      if (!sovModalRow) return;
      await queryClient.cancelQueries({ queryKey: ["orders-non-sales"] });
      const prev = queryClient.getQueriesData<{ items: OrderNonSalesRecord[] }>({
        queryKey: ["orders-non-sales"],
      });
      const isChargeable = chargeMode === "chargeable";
      queryClient.setQueriesData<{ items: OrderNonSalesRecord[] }>(
        { queryKey: ["orders-non-sales"] },
        (old) =>
          old
            ? {
                items: old.items.map((r) =>
                  r.id === sovModalRow.id
                    ? {
                        ...r,
                        sov_number: sovNumber.trim(),
                        remark: remark.trim(),
                        items: sovItems,
                        is_chargeable: isChargeable,
                        charge_split_mode: chargeSplitMode,
                        bill_to: isChargeable ? billTo.trim() : "",
                        bill_particulars: isChargeable ? billParticulars : [],
                      }
                    : r
                ),
              }
            : old
      );
      setSovModalRow(null);
      return { prev };
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["orders-non-sales"] });
      notifications.show({
        color: "teal",
        title: "SOV Generated",
        message: `${res.item.sov_number} saved for ${res.item.do_number}.`,
      });
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) ctx.prev.forEach(([k, d]) => queryClient.setQueryData(k, d));
      notifications.show({
        color: "red",
        title: "SOV Error",
        message: err instanceof Error ? err.message : "Failed to generate SOV.",
      });
    },
  });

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
            Non-Sales Orders
          </Text>
          <Text size="xs" c="dimmed">
            Manage sample, marketing, event, and stock out orders.
          </Text>
        </Box>
      </Group>

      <Stack flex={1} mih={0} p="md" gap="md">
        <Group justify="space-between" align="center" wrap="nowrap">
        <Tabs value={activeTab} onChange={(v) => setActiveTab((v as NonSalesTab) || "Pending")}>
          <Tabs.List>
            {STATUS_TABS.map((t) => (
              <Tabs.Tab key={t} value={t}>
                {t}
              </Tabs.Tab>
            ))}
          </Tabs.List>
        </Tabs>

        <Group gap="xs" wrap="nowrap">
          <TextInput
            placeholder="Search"
            leftSection={<IconSearch size={14} stroke={1.5} />}
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            w={260}
            size="sm"
          />
          <Button size="sm" leftSection={<IconPlus size={15} stroke={1.6} />} onClick={openNew}>
            Create Non-Sales Order
          </Button>
        </Group>
      </Group>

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
              <Table.Th w={190}>Non-Sales DO</Table.Th>
              <Table.Th w={115}>Date</Table.Th>
              <Table.Th w={140}>Purpose</Table.Th>
              <Table.Th>Deliver To</Table.Th>
              <Table.Th w={150}>Billing</Table.Th>
              <Table.Th w={130}>Ref Document</Table.Th>
              <Table.Th w={175}>Action</Table.Th>
            </Table.Tr>
          </Table.Thead>
        </Table>

        {dosQuery.isLoading ? (
          <Center flex={1}>
            <Loader size="sm" />
          </Center>
        ) : filteredRows.length === 0 ? (
          <Center flex={1}>
            <Text size="sm" c="dimmed">
              No Non-Sales Order Found
            </Text>
          </Center>
        ) : (
          <ScrollArea flex={1}>
            <Table striped highlightOnHover style={{ tableLayout: "fixed", width: "100%" }}>
              <Table.Tbody>
                {paginatedRows.map((row) => (
                  <Table.Tr key={row.id}>
                    <Table.Td w={190}>
                      <Anchor
                        component="button"
                        type="button"
                        underline="never"
                        size="xs"
                        fw={700}
                        onClick={() => void handleOpenPdf(row, "DO")}
                      >
                        {row.do_number}
                      </Anchor>
                    </Table.Td>
                    <Table.Td w={115}>
                      <Text size="xs">{formatDateDMY(row.created_at)}</Text>
                    </Table.Td>
                    <Table.Td w={140}>
                      <Text size="xs" truncate>
                        {row.purpose}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" truncate>
                        {row.recipient_name}
                        {row.delivery_address && row.delivery_address !== "Self-Pickup"
                          ? ` — ${row.delivery_address}`
                          : " (Self-Pickup)"}
                      </Text>
                    </Table.Td>
                    <Table.Td w={150}>
                      <Text size="xs">
                        {row.is_chargeable ? "Chargeable" : "Non-Chargeable"}
                      </Text>
                    </Table.Td>
                    <Table.Td w={130}>
                      <Group gap="sm">
                        {row.status === "Delivered" && (
                          <Anchor
                            component="button"
                            type="button"
                            underline="never"
                            size="xs"
                            fw={700}
                            c="var(--mantine-color-text)"
                            onClick={() => void handleOpenPdf(row, "GDN")}
                          >
                            GDN
                          </Anchor>
                        )}
                        {Boolean(row.sov_number?.trim()) && (
                          <Anchor
                            component="button"
                            type="button"
                            underline="never"
                            size="xs"
                            fw={700}
                            c="var(--mantine-color-text)"
                            onClick={() => void handleOpenPdf(row, "SOV")}
                          >
                            SOV
                          </Anchor>
                        )}
                      </Group>
                    </Table.Td>
                    <Table.Td w={175}>
                      <Group gap={0} wrap="nowrap">
                        {row.status === "Delivered" && !Boolean(row.sov_number?.trim()) ? (
                          <Button
                            size="xs"
                            variant="default"
                            style={{
                              borderTopRightRadius: 0,
                              borderBottomRightRadius: 0,
                            }}
                            onClick={() => openSovModal(row)}
                          >
                            Generate SOV
                          </Button>
                        ) : (
                          <Button
                            size="xs"
                            variant="default"
                            style={{
                              borderTopRightRadius: 0,
                              borderBottomRightRadius: 0,
                            }}
                            onClick={() => void handleOpenPdf(row, "DO")}
                          >
                            Preview Order
                          </Button>
                        )}
                        <Menu position="bottom-end" withinPortal>
                          <Menu.Target>
                            <ActionIcon
                              size={30}
                              variant="default"
                              aria-label="Order actions"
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
                            {Boolean(row.sov_number?.trim()) ? (
                              <Menu.Item
                                color="red"
                                disabled={revokeSovMutation.isPending}
                                onClick={() => revokeSovMutation.mutate(row.id)}
                              >
                                Revoke SOV
                              </Menu.Item>
                            ) : row.status === "Delivered" ? (
                              <>
                                <Menu.Item onClick={() => void handleOpenPdf(row, "DO")}>
                                  Preview DO
                                </Menu.Item>
                                <Menu.Item onClick={() => openSovModal(row)}>
                                  Generate SOV
                                </Menu.Item>
                              </>
                            ) : (
                              <>
                                {(row.status === "Ready to Pick" || !row.status) && (
                                  <Menu.Item
                                    leftSection={<IconEdit size={14} />}
                                    onClick={() => openEdit(row)}
                                  >
                                    Edit Order
                                  </Menu.Item>
                                )}
                                {row.status !== "Cancelled" && (
                                  <Menu.Item
                                    color="orange"
                                    leftSection={<IconBan size={14} />}
                                    onClick={() => cancelMutation.mutate(row.id)}
                                  >
                                    Cancel Order
                                  </Menu.Item>
                                )}
                                {(row.status === "Ready to Pick" || !row.status) && (
                                  <>
                                    <Menu.Divider />
                                    <Menu.Item
                                      color="red"
                                      leftSection={<IconTrash size={14} />}
                                      onClick={() => deleteMutation.mutate(row.id)}
                                    >
                                      Delete Order
                                    </Menu.Item>
                                  </>
                                )}
                              </>
                            )}
                          </Menu.Dropdown>
                        </Menu>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}

        <TablePaginationFooter
          page={page}
          totalPages={totalPages}
          pageSize={pageSizeStr}
          onPageChange={setPage}
          onPageSizeChange={setPageSizeStr}
          totalCount={filteredRows.length}
          countLabel={`Orders ${activeTab}`}
        />
      </Box>

      {/* Create / Edit Modal (2-Column Invoice-Style Form) */}
      <Modal
        opened={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Non-Sales Order — ${editing.do_number}` : "New Non-Sales Order"}
        size="92%"
        centered
        styles={{
          content: { overflow: "hidden" },
          body: {
            height: "78vh",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          },
        }}
      >
        <Flex flex={1} mih={0} gap="md" style={{ overflow: "hidden" }}>
          {/* Column 1 (Left): Delivery Details, SOV & Split Bill */}
          <ScrollArea w={440} style={{ flexShrink: 0 }} type="auto">
            <Stack gap="sm" pr="md">
              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                Delivery Details
              </Text>

              <SimpleGrid cols={purposeSelect === "Custom" ? 2 : 1} spacing="xs">
                <Select
                  label="Purpose / Category"
                  data={PURPOSE_PRESETS}
                  value={purposeSelect}
                  onChange={(v) => setPurposeSelect(v || "Sample")}
                />
                {purposeSelect === "Custom" && (
                  <TextInput
                    label="Custom Purpose"
                    placeholder="e.g. Trade Show"
                    value={customPurpose}
                    onChange={(e) => setCustomPurpose(e.currentTarget.value)}
                  />
                )}
              </SimpleGrid>

              <SimpleGrid cols={2} spacing="xs">
                <TextInput
                  label="Recipient Name"
                  required
                  value={recipientName}
                  onChange={(e) => setRecipientName(e.currentTarget.value)}
                />
                <TextInput
                  label="Recipient Phone"
                  value={recipientPhone}
                  onChange={(e) => setRecipientPhone(e.currentTarget.value)}
                />
              </SimpleGrid>

              <Stack gap={4}>
                <Text size="xs" fw={600}>
                  Delivery Method
                </Text>
                <SegmentedControl
                  size="xs"
                  value={deliveryMethod}
                  onChange={(v) =>
                    setDeliveryMethod(v as "Company Delivery" | "Self-Pickup")
                  }
                  data={[
                    { label: "Company Delivery", value: "Company Delivery" },
                    { label: "Self-Pickup", value: "Self-Pickup" },
                  ]}
                />
              </Stack>

              {deliveryMethod === "Company Delivery" && (
                <>
                  <Textarea
                    label="Delivery Address"
                    placeholder="Full street address, building, unit number"
                    required
                    rows={3}
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.currentTarget.value)}
                  />

                  <TextInput
                    label="Postal Code"
                    placeholder="e.g. 409461"
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.currentTarget.value)}
                  />

                  <Textarea
                    label="Delivery Instruction"
                    placeholder="Instructions for driver (e.g. Call on arrival)"
                    rows={2}
                    value={deliveryInstruction}
                    onChange={(e) => setDeliveryInstruction(e.currentTarget.value)}
                  />
                </>
              )}

              <TextInput
                label="Remark"
                placeholder="Notes / approval remark"
                value={remark}
                onChange={(e) => setRemark(e.currentTarget.value)}
              />

              <Divider />

              <Group justify="space-between" align="center">
                <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                  Billing
                </Text>
                <Text size="sm" fw={700}>
                  Total: ${totalItemsAmount.toFixed(2)}
                </Text>
              </Group>

              <Group gap="sm" wrap="wrap">
                <SegmentedControl
                  size="xs"
                  value={chargeMode}
                  onChange={(v) => setChargeMode(v as "non_chargeable" | "chargeable")}
                  data={[
                    { label: "Non-Chargeable", value: "non_chargeable" },
                    { label: "Chargeable", value: "chargeable" },
                  ]}
                />

                {chargeMode === "chargeable" && (
                  <SegmentedControl
                    size="xs"
                    value={chargeSplitMode}
                    onChange={(v) => setChargeSplitMode(v as "single" | "split")}
                    data={[
                      { label: "Single Party (100%)", value: "single" },
                      { label: "Split Bill", value: "split" },
                    ]}
                  />
                )}
              </Group>

              {chargeMode === "chargeable" && (
                <Stack gap="xs">
                  <TextInput
                    label="Bill To"
                    placeholder="Primary billed entity or summary"
                    value={billTo}
                    onChange={(e) => setBillTo(e.currentTarget.value)}
                  />

                  <Group justify="space-between" align="center">
                    <Text size="xs" fw={600}>
                      Split Bill (Allocated: ${allocatedSplitAmount.toFixed(2)})
                    </Text>
                    <Menu position="bottom-end" withinPortal>
                      <Menu.Target>
                        <Button
                          size="compact-xs"
                          variant="default"
                          leftSection={<IconPlus size={12} />}
                          rightSection={<IconChevronDown size={12} />}
                        >
                          Add Party
                        </Button>
                      </Menu.Target>
                      <Menu.Dropdown>
                        <Menu.Item
                          onClick={() => {
                            setChargeSplitMode("split");
                            setBillParticulars((prev) => [
                              ...prev,
                              emptyParticular("3rd Party", 0),
                            ]);
                          }}
                        >
                          3rd Party
                        </Menu.Item>
                        <Menu.Item
                          onClick={() => {
                            setChargeSplitMode("split");
                            setBillParticulars((prev) => [
                              ...prev,
                              {
                                ...emptyParticular("Recipient", 0),
                                party_name: recipientName.trim() || "Recipient",
                              },
                            ]);
                          }}
                        >
                          Recipient
                        </Menu.Item>
                      </Menu.Dropdown>
                    </Menu>
                  </Group>

                  {billParticulars.map((bp, idx) => {
                    const isHsg = bp.party_type === "HSG Global" || bp.party_type === "Company";
                    const isRecipient = bp.party_type === "Recipient";
                    const showCode = Boolean(showCodeByIdx[idx]);

                    const updateShareOrAmount = (nextPct: number | null, nextAmt: number | null) => {
                      setBillParticulars((prev) => {
                        const nextList = prev.map((row, i) =>
                          i === idx ? { ...row, share_pct: nextPct, amount: nextAmt } : row
                        );
                        // Auto-rebalance HSG Global row if user edits another party's share/amount
                        if (!isHsg) {
                          const hsgIdx = nextList.findIndex(
                            (r) => r.party_type === "HSG Global" || r.party_type === "Company"
                          );
                          if (hsgIdx !== -1) {
                            const othersPct = nextList.reduce(
                              (s, r, i) => (i === hsgIdx ? s : s + Number(r.share_pct || 0)),
                              0
                            );
                            const remPct = Math.max(0, Math.round((100 - othersPct) * 100) / 100);
                            const remAmt =
                              totalItemsAmount > 0
                                ? Math.round(((totalItemsAmount * remPct) / 100) * 100) / 100
                                : 0;
                            nextList[hsgIdx] = {
                              ...nextList[hsgIdx],
                              share_pct: remPct,
                              amount: remAmt,
                            };
                          }
                        }
                        return nextList;
                      });
                    };

                    return (
                      <Stack
                        key={idx}
                        gap={6}
                        p="xs"
                        style={{ border: "1px solid var(--mantine-color-gray-3)", borderRadius: 6 }}
                      >
                        <Group justify="space-between" align="center">
                          <Text size="xs" fw={700}>
                            {isHsg
                              ? "HSG Global"
                              : isRecipient
                                ? `Recipient: ${recipientName.trim() || "-"}`
                                : "3rd Party"}
                          </Text>
                          {!isHsg && (
                            <ActionIcon
                              color="red"
                              variant="subtle"
                              size="xs"
                              onClick={() =>
                                setBillParticulars((prev) => prev.filter((_, i) => i !== idx))
                              }
                            >
                              <IconTrash size={13} />
                            </ActionIcon>
                          )}
                        </Group>

                        {!isHsg && !isRecipient && (
                          <Stack gap={4}>
                            <Group justify="space-between" align="center">
                              <Text size="xs" c="dimmed">
                                {showCode ? "Lookup by Company Code" : "Company Name / Custom 3rd Party"}
                              </Text>
                              <Anchor
                                size="xs"
                                component="button"
                                type="button"
                                onClick={() =>
                                  setShowCodeByIdx((prev) => ({ ...prev, [idx]: !prev[idx] }))
                                }
                              >
                                {showCode ? "Search by Name" : "Input Company Code"}
                              </Anchor>
                            </Group>

                            {showCode ? (
                              <Group gap="xs" grow>
                                <TextInput
                                  size="xs"
                                  placeholder="Type company code (e.g. SUP-001)"
                                  value={bp.company_code}
                                  onChange={(e) => {
                                    const codeVal = e.currentTarget.value;
                                    const matched = companyOptions.find(
                                      (c) =>
                                        c.code.trim().toLowerCase() ===
                                        codeVal.trim().toLowerCase()
                                    );
                                    setBillParticulars((prev) =>
                                      prev.map((row, i) =>
                                        i === idx
                                          ? matched
                                            ? {
                                                ...row,
                                                party_source: matched.source,
                                                company_code: matched.code,
                                                party_name: matched.name,
                                              }
                                            : {
                                                ...row,
                                                party_source: "custom",
                                                company_code: codeVal,
                                              }
                                          : row
                                      )
                                    );
                                  }}
                                />
                                <TextInput
                                  size="xs"
                                  placeholder="Matched company name"
                                  value={bp.party_name}
                                  readOnly
                                />
                              </Group>
                            ) : (
                              <Group gap="xs" grow>
                                <Select
                                  size="xs"
                                  placeholder="Search"
                                  searchable
                                  clearable
                                  data={companyOptions}
                                  value={
                                    bp.party_source !== "custom" && bp.company_code && bp.party_name
                                      ? `${bp.party_source}::${bp.company_code}::${bp.party_name}`
                                      : null
                                  }
                                  onChange={(val) => {
                                    const found = companyOptions.find((c) => c.value === val);
                                    setBillParticulars((prev) =>
                                      prev.map((row, i) =>
                                        i === idx
                                          ? found
                                            ? {
                                                ...row,
                                                party_source: found.source,
                                                company_code: found.code,
                                                party_name: found.name,
                                              }
                                            : {
                                                ...row,
                                                party_source: "custom",
                                                company_code: "",
                                                party_name: "",
                                              }
                                          : row
                                      )
                                    );
                                  }}
                                />
                                <TextInput
                                  size="xs"
                                  placeholder="Or custom type name"
                                  value={bp.party_name}
                                  onChange={(e) => {
                                    const name = e.currentTarget.value;
                                    setBillParticulars((prev) =>
                                      prev.map((row, i) =>
                                        i === idx
                                          ? {
                                              ...row,
                                              party_source: "custom",
                                              company_code: "",
                                              party_name: name,
                                            }
                                          : row
                                      )
                                    );
                                  }}
                                />
                              </Group>
                            )}

                            <TextInput
                              size="xs"
                              placeholder="Particulars (e.g. Sample Stock Cost)"
                              value={bp.particulars}
                              onChange={(e) => {
                                const particulars = e.currentTarget.value;
                                setBillParticulars((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, particulars } : row))
                                );
                              }}
                            />
                          </Stack>
                        )}

                        <Group gap="xs" align="flex-end">
                          <NumberInput
                            size="xs"
                            label="Share %"
                            min={0}
                            max={100}
                            w={80}
                            value={bp.share_pct ?? ""}
                            onChange={(v) => {
                              const pct = v === "" ? null : Number(v);
                              const calcAmt =
                                pct !== null && totalItemsAmount > 0
                                  ? Math.round(((totalItemsAmount * pct) / 100) * 100) / 100
                                  : pct === 0
                                    ? 0
                                    : null;
                              updateShareOrAmount(pct, calcAmt !== null ? calcAmt : bp.amount);
                            }}
                          />
                          <NumberInput
                            size="xs"
                            label="Amount ($)"
                            min={0}
                            decimalScale={2}
                            w={105}
                            value={bp.amount ?? ""}
                            onChange={(v) => {
                              const amt = v === "" ? null : Number(v);
                              const calcPct =
                                amt !== null && totalItemsAmount > 0
                                  ? Math.round((amt / totalItemsAmount) * 10000) / 100
                                  : amt === 0
                                    ? 0
                                    : null;
                              updateShareOrAmount(calcPct !== null ? calcPct : bp.share_pct, amt);
                            }}
                          />
                          {!isHsg && (
                            <TextInput
                              size="xs"
                              label="Inv / Debit Ref #"
                              placeholder="Manual Ref #"
                              style={{ flex: 1 }}
                              value={bp.ref_number}
                              onChange={(e) => {
                                const ref_number = e.currentTarget.value;
                                setBillParticulars((prev) =>
                                  prev.map((row, i) => (i === idx ? { ...row, ref_number } : row))
                                );
                              }}
                            />
                          )}
                        </Group>
                      </Stack>
                    );
                  })}
                </Stack>
              )}
            </Stack>
          </ScrollArea>

          {/* Column 2 (Right): Invoice-Style Order Line Items with Unit Price & Amount */}
          <Box
            flex={1}
            miw={0}
            style={{
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <Group justify="space-between" mb="xs">
              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                Order Line Items ({items.length})
              </Text>
              <Button
                size="compact-xs"
                variant="default"
                leftSection={<IconPlus size={12} />}
                onClick={() =>
                  setItems((prev) => [
                    ...prev,
                    { sku: "", product_name: "", qty: 1, uom: "EA", unit_price: 0, total_price: 0 },
                  ])
                }
              >
                Add Item
              </Button>
            </Group>

            <ScrollArea
              flex={1}
              mih={0}
              style={{
                border: "1px solid var(--mantine-color-default-border)",
                borderRadius: "var(--mantine-radius-default)",
              }}
            >
              <Table highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th w={155}>SKU</Table.Th>
                    <Table.Th>Description</Table.Th>
                    <Table.Th w={85}>Qty (EA)</Table.Th>
                    <Table.Th w={105}>Unit Price</Table.Th>
                    <Table.Th w={105} ta="right">
                      Amount
                    </Table.Th>
                    <Table.Th w={40} />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {items.map((it, idx) => {
                    const lineAmt = (Number(it.qty) || 0) * (Number(it.unit_price) || 0);
                    return (
                      <Table.Tr key={idx}>
                        <Table.Td>
                          <Select
                            size="xs"
                            placeholder="SKU"
                            searchable
                            clearable
                            maxDropdownHeight={260}
                            comboboxProps={{ withinPortal: true, zIndex: 1000 }}
                            data={productOptions.map((o) => ({ value: o.value, label: o.value }))}
                            value={it.sku || null}
                            onChange={(sku) => {
                              const matched = productOptions.find((o) => o.value === sku)?.product;
                              setItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        sku: matched?.sku || sku || "",
                                        product_name: matched?.product_name || row.product_name,
                                        uom: "EA",
                                        pack_size: matched?.pack_size || "",
                                        image_url: matched?.image_url || "",
                                      }
                                    : row
                                )
                              );
                            }}
                          />
                        </Table.Td>
                        <Table.Td>
                          <TextInput
                            size="xs"
                            placeholder="Description"
                            value={it.product_name}
                            onChange={(e) => {
                              const product_name = e.currentTarget.value;
                              setItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx ? { ...row, product_name, uom: "EA" } : row
                                )
                              );
                            }}
                          />
                        </Table.Td>
                        <Table.Td>
                          <NumberInput
                            size="xs"
                            min={0}
                            hideControls
                            value={it.qty}
                            onChange={(val) => {
                              const q = Number(val) || 0;
                              setItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        qty: q,
                                        uom: "EA",
                                        total_price: Math.round(q * (Number(row.unit_price) || 0) * 100) / 100,
                                      }
                                    : row
                                )
                              );
                            }}
                          />
                        </Table.Td>
                        <Table.Td>
                          <NumberInput
                            size="xs"
                            min={0}
                            decimalScale={4}
                            hideControls
                            value={it.unit_price ?? 0}
                            onChange={(val) => {
                              const up = Number(val) || 0;
                              setItems((prev) =>
                                prev.map((row, i) =>
                                  i === idx
                                    ? {
                                        ...row,
                                        unit_price: up,
                                        total_price: Math.round((Number(row.qty) || 0) * up * 100) / 100,
                                      }
                                    : row
                                )
                              );
                            }}
                          />
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" fw={600}>
                            ${lineAmt.toFixed(2)}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <ActionIcon
                            color="red"
                            variant="subtle"
                            size="sm"
                            onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                            disabled={items.length <= 1}
                          >
                            <IconTrash size={14} />
                          </ActionIcon>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </ScrollArea>

            <Group justify="flex-end" mt="xs" px="xs">
              <Text size="sm" fw={700}>
                Total Amount: ${totalItemsAmount.toFixed(2)}
              </Text>
            </Group>
          </Box>
        </Flex>

        <Divider my="sm" />

        <Group justify="flex-end">
          <Button variant="default" onClick={() => setModalOpen(false)}>
            Cancel
          </Button>
          <Button loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
            {editing ? "Save Order" : "Create Order"}
          </Button>
        </Group>
      </Modal>

      {/* Generate SOV Modal (Separate 2-Column Modal based on GDN + Stock In) */}
      <Modal
        opened={Boolean(sovModalRow)}
        onClose={() => setSovModalRow(null)}
        title={`Generate SOV — ${sovModalRow?.do_number || ""}`}
        size="92%"
        centered
        styles={{
          content: { overflow: "hidden" },
          body: {
            height: "78vh",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          },
        }}
      >
        {sovModalRow && (
          <>
            <Flex flex={1} mih={0} gap="md" style={{ overflow: "hidden" }}>
              {/* Column 1 (Left): SOV Ref, GDN/DO Summary & Billing */}
              <ScrollArea w={440} style={{ flexShrink: 0 }} type="auto">
                <Stack gap="sm" pr="md">
                  <TextInput
                    label="Stock Out Voucher Ref No."
                    placeholder="SOV number from Million (e.g. SOV-2026-0012)"
                    required
                    value={sovNumber}
                    onChange={(e) => setSovNumber(e.currentTarget.value)}
                  />

                  <Group grow>
                    <TextInput label="DO Number" value={sovModalRow.do_number} disabled />
                    <TextInput label="GDN Number" value={`GDN-${sovModalRow.do_number}`} disabled />
                  </Group>

                  <TextInput label="Recipient" value={sovModalRow.recipient_name || "-"} disabled />

                  <TextInput
                    label="Stock In / Remark"
                    placeholder="Notes for return items or voucher"
                    value={remark}
                    onChange={(e) => setRemark(e.currentTarget.value)}
                  />

                  <Divider />

                  <Group justify="space-between" align="center">
                    <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                      Billing
                    </Text>
                    <Text size="sm" fw={700}>
                      Total Stock Out: ${sovNetTotal.toFixed(2)}
                    </Text>
                  </Group>

                  <Group gap="sm" wrap="wrap">
                    <SegmentedControl
                      size="xs"
                      value={chargeMode}
                      onChange={(v) => setChargeMode(v as "non_chargeable" | "chargeable")}
                      data={[
                        { label: "Non-Chargeable", value: "non_chargeable" },
                        { label: "Chargeable", value: "chargeable" },
                      ]}
                    />

                    {chargeMode === "chargeable" && (
                      <SegmentedControl
                        size="xs"
                        value={chargeSplitMode}
                        onChange={(v) => setChargeSplitMode(v as "single" | "split")}
                        data={[
                          { label: "Single Party (100%)", value: "single" },
                          { label: "Split Bill", value: "split" },
                        ]}
                      />
                    )}
                  </Group>

                  {chargeMode === "chargeable" && (
                    <Stack gap="xs">
                      <TextInput
                        label="Bill To"
                        placeholder="Primary billed entity or summary"
                        value={billTo}
                        onChange={(e) => setBillTo(e.currentTarget.value)}
                      />

                      <Group justify="space-between" align="center">
                        <Text size="xs" fw={600}>
                          Split Bill
                        </Text>
                        <Menu position="bottom-end" withinPortal>
                          <Menu.Target>
                            <Button
                              size="compact-xs"
                              variant="default"
                              leftSection={<IconPlus size={12} />}
                              rightSection={<IconChevronDown size={12} />}
                            >
                              Add Party
                            </Button>
                          </Menu.Target>
                          <Menu.Dropdown>
                            <Menu.Item
                              onClick={() => {
                                setChargeSplitMode("split");
                                setBillParticulars((prev) => [
                                  ...prev,
                                  emptyParticular("3rd Party", 0),
                                ]);
                              }}
                            >
                              3rd Party
                            </Menu.Item>
                            <Menu.Item
                              onClick={() => {
                                setChargeSplitMode("split");
                                setBillParticulars((prev) => [
                                  ...prev,
                                  {
                                    ...emptyParticular("Recipient", 0),
                                    party_name: sovModalRow.recipient_name || "Recipient",
                                  },
                                ]);
                              }}
                            >
                              Recipient
                            </Menu.Item>
                          </Menu.Dropdown>
                        </Menu>
                      </Group>

                      {billParticulars.map((bp, idx) => {
                        const isHsg = bp.party_type === "HSG Global" || bp.party_type === "Company";
                        const isRecipient = bp.party_type === "Recipient";
                        const showCode = Boolean(showCodeByIdx[idx]);

                        const updateShareOrAmount = (nextPct: number | null, nextAmt: number | null) => {
                          setBillParticulars((prev) => {
                            const nextList = prev.map((row, i) =>
                              i === idx ? { ...row, share_pct: nextPct, amount: nextAmt } : row
                            );
                            if (!isHsg) {
                              const hsgIdx = nextList.findIndex(
                                (r) => r.party_type === "HSG Global" || r.party_type === "Company"
                              );
                              if (hsgIdx !== -1) {
                                const othersPct = nextList.reduce(
                                  (s, r, i) => (i === hsgIdx ? s : s + Number(r.share_pct || 0)),
                                  0
                                );
                                const remPct = Math.max(0, Math.round((100 - othersPct) * 100) / 100);
                                const remAmt =
                                  sovNetTotal > 0
                                    ? Math.round(((sovNetTotal * remPct) / 100) * 100) / 100
                                    : 0;
                                nextList[hsgIdx] = {
                                  ...nextList[hsgIdx],
                                  share_pct: remPct,
                                  amount: remAmt,
                                };
                              }
                            }
                            return nextList;
                          });
                        };

                        return (
                          <Stack
                            key={idx}
                            gap={6}
                            p="xs"
                            style={{ border: "1px solid var(--mantine-color-gray-3)", borderRadius: 6 }}
                          >
                            <Group justify="space-between" align="center">
                              <Text size="xs" fw={700}>
                                {isHsg
                                  ? "HSG Global"
                                  : isRecipient
                                    ? `Recipient: ${sovModalRow.recipient_name || "-"}`
                                    : "3rd Party"}
                              </Text>
                              {!isHsg && (
                                <ActionIcon
                                  color="red"
                                  variant="subtle"
                                  size="xs"
                                  onClick={() =>
                                    setBillParticulars((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                >
                                  <IconTrash size={13} />
                                </ActionIcon>
                              )}
                            </Group>

                            {!isHsg && !isRecipient && (
                              <Stack gap={4}>
                                <Group justify="space-between" align="center">
                                  <Text size="xs" c="dimmed">
                                    {showCode ? "Lookup by Company Code" : "Company Name / Custom 3rd Party"}
                                  </Text>
                                  <Anchor
                                    size="xs"
                                    component="button"
                                    type="button"
                                    onClick={() =>
                                      setShowCodeByIdx((prev) => ({ ...prev, [idx]: !prev[idx] }))
                                    }
                                  >
                                    {showCode ? "Search by Name" : "Input Company Code"}
                                  </Anchor>
                                </Group>

                                {showCode ? (
                                  <Group gap="xs" grow>
                                    <TextInput
                                      size="xs"
                                      placeholder="Type company code"
                                      value={bp.company_code}
                                      onChange={(e) => {
                                        const codeVal = e.currentTarget.value;
                                        const matched = companyOptions.find(
                                          (c) =>
                                            c.code.trim().toLowerCase() ===
                                            codeVal.trim().toLowerCase()
                                        );
                                        setBillParticulars((prev) =>
                                          prev.map((row, i) =>
                                            i === idx
                                              ? matched
                                                ? {
                                                    ...row,
                                                    party_source: matched.source,
                                                    company_code: matched.code,
                                                    party_name: matched.name,
                                                  }
                                                : {
                                                    ...row,
                                                    party_source: "custom",
                                                    company_code: codeVal,
                                                  }
                                              : row
                                          )
                                        );
                                      }}
                                    />
                                    <TextInput
                                      size="xs"
                                      placeholder="Matched company name"
                                      value={bp.party_name}
                                      readOnly
                                    />
                                  </Group>
                                ) : (
                                  <Group gap="xs" grow>
                                    <Select
                                      size="xs"
                                      placeholder="Search"
                                      searchable
                                      clearable
                                      data={companyOptions}
                                      value={
                                        bp.party_source !== "custom" && bp.company_code && bp.party_name
                                          ? `${bp.party_source}::${bp.company_code}::${bp.party_name}`
                                          : null
                                      }
                                      onChange={(val) => {
                                        const found = companyOptions.find((c) => c.value === val);
                                        setBillParticulars((prev) =>
                                          prev.map((row, i) =>
                                            i === idx
                                              ? found
                                                ? {
                                                    ...row,
                                                    party_source: found.source,
                                                    company_code: found.code,
                                                    party_name: found.name,
                                                  }
                                                : {
                                                    ...row,
                                                    party_source: "custom",
                                                    company_code: "",
                                                    party_name: "",
                                                  }
                                              : row
                                          )
                                        );
                                      }}
                                    />
                                    <TextInput
                                      size="xs"
                                      placeholder="Or custom type name"
                                      value={bp.party_name}
                                      onChange={(e) => {
                                        const name = e.currentTarget.value;
                                        setBillParticulars((prev) =>
                                          prev.map((row, i) =>
                                            i === idx
                                              ? {
                                                  ...row,
                                                  party_source: "custom",
                                                  company_code: "",
                                                  party_name: name,
                                                }
                                              : row
                                          )
                                        );
                                      }}
                                    />
                                  </Group>
                                )}

                                <TextInput
                                  size="xs"
                                  placeholder="Particulars"
                                  value={bp.particulars}
                                  onChange={(e) => {
                                    const particulars = e.currentTarget.value;
                                    setBillParticulars((prev) =>
                                      prev.map((row, i) => (i === idx ? { ...row, particulars } : row))
                                    );
                                  }}
                                />
                              </Stack>
                            )}

                            <Group gap="xs" align="flex-end">
                              <NumberInput
                                size="xs"
                                label="Share %"
                                min={0}
                                max={100}
                                w={80}
                                value={bp.share_pct ?? ""}
                                onChange={(v) => {
                                  const pct = v === "" ? null : Number(v);
                                  const calcAmt =
                                    pct !== null && sovNetTotal > 0
                                      ? Math.round(((sovNetTotal * pct) / 100) * 100) / 100
                                      : pct === 0
                                        ? 0
                                        : null;
                                  updateShareOrAmount(pct, calcAmt !== null ? calcAmt : bp.amount);
                                }}
                              />
                              <NumberInput
                                size="xs"
                                label="Amount ($)"
                                min={0}
                                decimalScale={2}
                                w={105}
                                value={bp.amount ?? ""}
                                onChange={(v) => {
                                  const amt = v === "" ? null : Number(v);
                                  const calcPct =
                                    amt !== null && sovNetTotal > 0
                                      ? Math.round((amt / sovNetTotal) * 10000) / 100
                                      : amt === 0
                                        ? 0
                                        : null;
                                  updateShareOrAmount(calcPct !== null ? calcPct : bp.share_pct, amt);
                                }}
                              />
                              {!isHsg && (
                                <TextInput
                                  size="xs"
                                  label="Inv / Debit Ref #"
                                  placeholder="Manual Ref #"
                                  style={{ flex: 1 }}
                                  value={bp.ref_number}
                                  onChange={(e) => {
                                    const ref_number = e.currentTarget.value;
                                    setBillParticulars((prev) =>
                                      prev.map((row, i) => (i === idx ? { ...row, ref_number } : row))
                                    );
                                  }}
                                />
                              )}
                            </Group>
                          </Stack>
                        );
                      })}
                    </Stack>
                  )}
                </Stack>
              </ScrollArea>

              {/* Column 2 (Right): GDN Delivered Items + Stock In (Return) Calculation */}
              <Box
                flex={1}
                miw={0}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  overflow: "hidden",
                }}
              >
                <Group justify="space-between" mb="xs">
                  <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                    GDN Items &amp; Stock In ({sovItems.length})
                  </Text>
                </Group>

                <ScrollArea
                  flex={1}
                  mih={0}
                  style={{
                    border: "1px solid var(--mantine-color-default-border)",
                    borderRadius: "var(--mantine-radius-default)",
                  }}
                >
                  <Table highlightOnHover>
                    <Table.Thead>
                      <Table.Tr>
                        <Table.Th w={115}>SKU</Table.Th>
                        <Table.Th>Description</Table.Th>
                        <Table.Th w={85} ta="center">
                          Delivered
                        </Table.Th>
                        <Table.Th w={95}>Stock In (EA)</Table.Th>
                        <Table.Th w={85} ta="center">
                          Net Out
                        </Table.Th>
                        <Table.Th w={100}>Unit Price</Table.Th>
                        <Table.Th w={100} ta="right">
                          Net Amount
                        </Table.Th>
                      </Table.Tr>
                    </Table.Thead>
                    <Table.Tbody>
                      {sovItems.map((it, idx) => {
                        const deliv = Number(it.delivered_qty ?? it.qty) || 0;
                        const ret = Number(it.returned_qty || 0);
                        const net = Math.max(0, deliv - ret);
                        const up = Number(it.unit_price) || 0;
                        const netAmt = net * up;
                        return (
                          <Table.Tr key={idx}>
                            <Table.Td>
                              <Text size="xs" ff="monospace" fw={600}>
                                {it.sku}
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <Text size="xs" truncate maw={200}>
                                {it.product_name}
                              </Text>
                            </Table.Td>
                            <Table.Td ta="center">
                              <Text size="xs">{deliv} EA</Text>
                            </Table.Td>
                            <Table.Td>
                              <NumberInput
                                size="xs"
                                min={0}
                                max={deliv}
                                hideControls
                                value={ret}
                                onChange={(val) => {
                                  const nextRet = Math.min(deliv, Math.max(0, Number(val) || 0));
                                  const nextNet = Math.max(0, deliv - nextRet);
                                  setSovItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx
                                        ? {
                                            ...row,
                                            returned_qty: nextRet,
                                            total_price: Math.round(nextNet * up * 100) / 100,
                                          }
                                        : row
                                    )
                                  );
                                }}
                              />
                            </Table.Td>
                            <Table.Td ta="center">
                              <Text size="xs" fw={700}>
                                {net} EA
                              </Text>
                            </Table.Td>
                            <Table.Td>
                              <NumberInput
                                size="xs"
                                min={0}
                                decimalScale={4}
                                hideControls
                                value={up}
                                onChange={(val) => {
                                  const nextUp = Math.max(0, Number(val) || 0);
                                  setSovItems((prev) =>
                                    prev.map((row, i) =>
                                      i === idx
                                        ? {
                                            ...row,
                                            unit_price: nextUp,
                                            total_price: Math.round(net * nextUp * 100) / 100,
                                          }
                                        : row
                                    )
                                  );
                                }}
                              />
                            </Table.Td>
                            <Table.Td ta="right">
                              <Text size="xs" fw={600}>
                                ${netAmt.toFixed(2)}
                              </Text>
                            </Table.Td>
                          </Table.Tr>
                        );
                      })}
                    </Table.Tbody>
                  </Table>
                </ScrollArea>

                <Group justify="flex-end" mt="xs" px="xs">
                  <Text size="sm" fw={700}>
                    Total Stock Out Amount: ${sovNetTotal.toFixed(2)}
                  </Text>
                </Group>
              </Box>
            </Flex>

            <Divider my="sm" />

            <Group justify="flex-end">
              <Button variant="default" onClick={() => setSovModalRow(null)}>
                Cancel
              </Button>
              <Button
                loading={saveSovMutation.isPending}
                disabled={!sovNumber.trim()}
                onClick={() => saveSovMutation.mutate()}
              >
                Generate SOV
              </Button>
            </Group>
          </>
        )}
      </Modal>

      {/* PDF Blob Viewer Modal (identical to B2B Orders modal) */}
      <Modal
        opened={Boolean(viewer)}
        onClose={closeViewer}
        size="xl"
        centered
        padding={0}
        title={
          viewer ? (
            <Tabs
              value={viewer.docType}
              onChange={(val) => {
                if (val && val !== viewer.docType) {
                  void handleOpenPdf(viewer.row, val as "DO" | "GDN" | "SOV");
                }
              }}
            >
              <Tabs.List style={{ borderBottom: "none" }}>
                <Tabs.Tab value="DO">Delivery Order</Tabs.Tab>
                {viewer.row.status === "Delivered" && (
                  <Tabs.Tab value="GDN">Goods Delivery Note</Tabs.Tab>
                )}
                {Boolean(viewer.row.sov_number?.trim()) && (
                  <Tabs.Tab value="SOV">Stock Out Voucher</Tabs.Tab>
                )}
              </Tabs.List>
            </Tabs>
          ) : null
        }
        styles={{
          content: { overflow: "hidden" },
          header: {
            borderBottom: "1px solid var(--mantine-color-default-border)",
            padding: "8px 16px 0 16px",
          },
          body: {
            padding: 0,
            height: "80vh",
            overflow: "hidden",
          },
        }}
      >
        {viewer && (
          <Box w="100%" h="100%" style={{ overflow: "hidden" }}>
            <iframe
              src={viewer.blobUrl}
              title={`${viewer.row.do_number} ${viewer.docType}`}
              style={{ width: "100%", height: "100%", border: 0, display: "block" }}
            />
          </Box>
        )}
      </Modal>
      </Stack>
    </Paper>
  );
}

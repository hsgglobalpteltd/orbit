import { type ReactNode, useEffect, useMemo, useState } from "react";
import { IconMapPin, IconPencil, IconPlus, IconTrash } from "@tabler/icons-react";
import {
  ActionIcon,
  Box,
  Button,
  Divider,
  Group,
  Modal,
  NumberInput,
  ScrollArea,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { OrderFormModal } from "./OrderFormModal";
import { DEFAULT_COMPANY_DETAILS } from "../lib/companyDetails";

export interface UnifiedBuyerAddress {
  id: string;
  address_type?: string;
  chain_id?: string | null;
  location_name?: string;
  full_address: string;
  postal_code?: string;
  is_default?: boolean;
}

export interface UnifiedBuyerOption {
  id: string;
  buyer_name: string;
  payment_terms_days?: number;
  chains?: Array<{ id: string; chain_name: string }>;
  addresses?: UnifiedBuyerAddress[];
}

export interface UnifiedProductOption {
  sku: string;
  product_name: string;
  packing?: number;
  default_price?: number;
  uom?: string;
  default_remark?: string;
}

export interface UnifiedVendorGoodOption {
  id: string;
  sku?: string;
  product_name: string;
  unit_price?: number;
}

export interface UnifiedOrderLineItem {
  sku: string;
  sku_mode: "catalog" | "vendor" | "custom";
  product_name: string;
  qty: number;
  packing: number | null;
  unit_price: number;
  total_amount?: number;
  tax_type: "SR9" | "SR9i" | "ZR";
  remarks: string[];
  remark: string;
  is_delisted?: boolean;
}

export interface UnifiedOrderFormValue {
  po_number: string;
  do_number: string;
  inv_number: string;
  order_date: string; // YYYY-MM-DD
  account_key: string; // "__CUSTOM__" | "buyer:<id>" | "buyer:<id>:chain:<cid>"
  buyer_id: string;
  chain_id: string;
  chain_name: string;
  recipient_name: string;
  contact_name: string;
  contact_phone: string;
  address_id: string;
  location_name: string;
  delivery_address: string;
  postal_code: string;
  delivery_date: string; // YYYY-MM-DD
  chargeable: "C" | "NC";
  particulars: string;
  bill_to: string;
  billing_address: string;
  payment_terms: string;
  items: UnifiedOrderLineItem[];
}

export interface UnifiedOrderFormModalProps {
  opened: boolean;
  onClose: () => void;
  title: string;
  submitLabel: string;
  submitLoading?: boolean;
  showPoFields?: boolean;
  poNumberLabel?: string;
  orderDateLabel?: string;
  showDoNumber?: boolean;
  doNumberLabel?: string;
  doNumberRequired?: boolean;
  doNumberDisabled?: boolean;
  showInvNumber?: boolean;
  invNumberLabel?: string;
  invNumberRequired?: boolean;
  lockAccount?: boolean;
  hideCustomAccount?: boolean;
  hideBilling?: boolean;
  hidePricing?: boolean;
  headerNotice?: ReactNode;
  rightHeaderExtra?: ReactNode;
  footerLeft?: ReactNode;
  extraFooterActions?: ReactNode;
  submitDisabledOverride?: boolean;
  onValueChange?: (value: UnifiedOrderFormValue) => void;
  initialValue?: Partial<UnifiedOrderFormValue>;
  buyers?: UnifiedBuyerOption[];
  catalogProducts?: UnifiedProductOption[];
  vendorGoods?: UnifiedVendorGoodOption[];
  getCatalogPrice?: (buyerId: string, sku: string) => number | undefined;
  onBuyerChange?: (buyerId: string, chainId?: string) => void;
  onBeforeAddLine?: (value: UnifiedOrderFormValue) => boolean;
  onSubmit: (value: UnifiedOrderFormValue) => void;
}

const CUSTOM_ACCOUNT = "__CUSTOM__";
const SKU_CUSTOM = "__CUSTOM__";
const SKU_VENDOR = "__VENDOR__";

const HSG_GLOBAL_ADDRESS: UnifiedBuyerAddress = {
  id: "__HSG_GLOBAL__",
  address_type: "delivery",
  location_name: `${DEFAULT_COMPANY_DETAILS.company_name} — Self-Pickup`,
  full_address: DEFAULT_COMPANY_DETAILS.address,
  postal_code: "409461",
};

function todayYmd(): string {
  return new Date().toISOString().slice(0, 10);
}

function defaultFormValue(
  init?: Partial<UnifiedOrderFormValue>,
  hideCustomAccount = false
): UnifiedOrderFormValue {
  return {
    po_number: init?.po_number || "",
    do_number: init?.do_number || "",
    inv_number: init?.inv_number || "",
    order_date: init?.order_date || todayYmd(),
    account_key: init?.account_key ?? (hideCustomAccount ? "" : CUSTOM_ACCOUNT),
    buyer_id: init?.buyer_id || "",
    chain_id: init?.chain_id || "",
    chain_name: init?.chain_name || "",
    recipient_name: init?.recipient_name || "",
    contact_name: init?.contact_name || "",
    contact_phone: init?.contact_phone || "",
    address_id: init?.address_id || "",
    location_name: init?.location_name || "",
    delivery_address: init?.delivery_address || "",
    postal_code: init?.postal_code || "",
    delivery_date: init?.delivery_date || todayYmd(),
    chargeable: init?.chargeable || "C",
    particulars: init?.particulars || "",
    bill_to: init?.bill_to || "",
    billing_address: init?.billing_address || "",
    payment_terms: init?.payment_terms || "Cash Sales",
    items: Array.isArray(init?.items) ? init.items : [],
  };
}

export function UnifiedOrderFormModal({
  opened,
  onClose,
  title,
  submitLabel,
  submitLoading = false,
  showPoFields = false,
  poNumberLabel = "PO Number",
  orderDateLabel = "Order Date",
  showDoNumber = false,
  doNumberLabel = "DO Number",
  doNumberRequired = false,
  doNumberDisabled = false,
  showInvNumber = false,
  invNumberLabel = "Invoice Number",
  invNumberRequired = false,
  lockAccount = false,
  hideCustomAccount = false,
  hideBilling = false,
  hidePricing = false,
  headerNotice,
  rightHeaderExtra,
  footerLeft,
  extraFooterActions,
  submitDisabledOverride,
  onValueChange,
  initialValue,
  buyers = [],
  catalogProducts = [],
  vendorGoods = [],
  getCatalogPrice,
  onBuyerChange,
  onBeforeAddLine,
  onSubmit,
}: UnifiedOrderFormModalProps) {
  const [form, setForm] = useState<UnifiedOrderFormValue>(() =>
    defaultFormValue(initialValue, hideCustomAccount)
  );
  const [addressPickerOpen, setAddressPickerOpen] = useState(false);
  const [addressSearch, setAddressSearch] = useState("");

  // Line Item Sub-Modal state
  const [lineModalOpen, setLineModalOpen] = useState(false);
  const [editingLineIdx, setEditingLineIdx] = useState<number | null>(null);
  const [lineSkuSelect, setLineSkuSelect] = useState<string>(SKU_CUSTOM);
  const [lineCustomSku, setLineCustomSku] = useState("");
  const [lineDesc, setLineDesc] = useState("");
  const [lineQty, setLineQty] = useState<number>(1);
  const [linePacking, setLinePacking] = useState<number | string>("");
  const [linePrice, setLinePrice] = useState<number>(0);
  const [lineTax, setLineTax] = useState<"SR9" | "SR9i" | "ZR">("SR9");
  const [lineTotal, setLineTotal] = useState<number>(0);
  const [lineRemarkText, setLineRemarkText] = useState("");

  useEffect(() => {
    if (opened) {
      setForm(defaultFormValue(initialValue, hideCustomAccount));
    }
  }, [opened, initialValue, hideCustomAccount]);

  useEffect(() => {
    if (opened && onValueChange) {
      onValueChange(form);
    }
  }, [opened, form, onValueChange]);

  const accountOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = hideCustomAccount
      ? []
      : [{ value: CUSTOM_ACCOUNT, label: "Custom Recipient" }];
    for (const b of buyers) {
      const chains = Array.isArray(b.chains) ? b.chains.filter((c) => c.chain_name?.trim()) : [];
      if (chains.length > 0) {
        for (const ch of chains) {
          opts.push({
            value: `buyer:${b.id}:chain:${ch.id}`,
            label: ch.chain_name.trim(),
          });
        }
      } else {
        opts.push({
          value: `buyer:${b.id}`,
          label: b.buyer_name.trim(),
        });
      }
    }
    return opts;
  }, [buyers, hideCustomAccount]);

  const selectedBuyer = useMemo(
    () => buyers.find((b) => b.id === form.buyer_id) || null,
    [buyers, form.buyer_id]
  );

  const isBuyerSelected = form.account_key !== CUSTOM_ACCOUNT && Boolean(selectedBuyer);

  const buyerDeliveryAddresses = useMemo(() => {
    if (!selectedBuyer) return [];
    const addrs = Array.isArray(selectedBuyer.addresses) ? selectedBuyer.addresses : [];
    const deliveryOnly = addrs.filter(
      (a) => String(a.address_type || "").toLowerCase() === "delivery"
    );
    if (form.chain_id) {
      const chainMatched = deliveryOnly.filter((a) => String(a.chain_id || "") === form.chain_id);
      if (chainMatched.length > 0) return chainMatched;
    }
    return deliveryOnly;
  }, [selectedBuyer, form.chain_id]);

  const handleAccountChange = (val: string | null) => {
    const key = val || CUSTOM_ACCOUNT;
    if (key === CUSTOM_ACCOUNT) {
      onBuyerChange?.("", "");
      setForm((prev) => ({
        ...prev,
        account_key: CUSTOM_ACCOUNT,
        buyer_id: "",
        chain_id: "",
        chain_name: "",
        recipient_name: "",
        address_id: "",
        location_name: "",
        delivery_address: "",
        postal_code: "",
        particulars: "",
        bill_to: "",
        billing_address: "",
        payment_terms: "Cash Sales",
      }));
      return;
    }

    const parts = key.split(":");
    const buyerId = parts[1] || "";
    const chainId = parts[2] === "chain" ? parts[3] || "" : "";
    const buyer = buyers.find((b) => b.id === buyerId);
    if (!buyer) return;
    onBuyerChange?.(buyer.id, chainId);

    const chain = chainId ? (buyer.chains || []).find((c) => c.id === chainId) : null;
    const displayName = chain?.chain_name?.trim() || buyer.buyer_name.trim();
    const billingAddr =
      (buyer.addresses || []).find(
        (a) => String(a.address_type || "").toLowerCase() === "billing" && a.is_default
      ) ||
      (buyer.addresses || []).find(
        (a) => String(a.address_type || "").toLowerCase() === "billing"
      );
    const termsDays = Number(buyer.payment_terms_days || 0);
    const termsLabel = termsDays > 0 ? `${termsDays} Days` : "Cash Sales";

    setForm((prev) => ({
      ...prev,
      account_key: key,
      buyer_id: buyer.id,
      chain_id: chainId,
      chain_name: chain?.chain_name?.trim() || "",
      recipient_name: displayName,
      address_id: "",
      location_name: "",
      delivery_address: "",
      postal_code: "",
      chargeable: "C",
      particulars: buyer.buyer_name.trim(),
      bill_to: buyer.buyer_name.trim(),
      billing_address: billingAddr?.full_address || "",
      payment_terms: termsLabel,
    }));
  };

  // Line Item SKU dropdown options
  const skuSelectOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [
      { value: SKU_CUSTOM, label: "Custom / No SKU" },
    ];
    if (vendorGoods.length > 0) {
      opts.push({ value: SKU_VENDOR, label: "Vendor Goods" });
    }
    for (const p of catalogProducts) {
      opts.push({
        value: p.sku,
        label: `${p.sku} — ${p.product_name}`,
      });
    }
    return opts;
  }, [catalogProducts, vendorGoods]);

  const vendorGoodOptions = useMemo(
    () =>
      vendorGoods.map((g) => ({
        value: g.product_name,
        label: g.sku ? `${g.sku} — ${g.product_name}` : g.product_name,
      })),
    [vendorGoods]
  );

  const openAddLineModal = () => {
    if (onBeforeAddLine && onBeforeAddLine(form) === false) return;
    setEditingLineIdx(null);
    setLineSkuSelect(SKU_CUSTOM);
    setLineCustomSku("");
    setLineDesc("");
    setLineQty(1);
    setLinePacking("");
    setLinePrice(0);
    setLineTax("SR9");
    setLineTotal(0);
    setLineRemarkText("");
    setLineModalOpen(true);
  };

  const openEditLineModal = (idx: number) => {
    const item = form.items[idx];
    if (!item) return;
    setEditingLineIdx(idx);
    if (item.sku_mode === "catalog") {
      setLineSkuSelect(item.sku);
      setLineCustomSku("");
    } else if (item.sku_mode === "vendor") {
      setLineSkuSelect(SKU_VENDOR);
      setLineCustomSku("");
    } else {
      setLineSkuSelect(SKU_CUSTOM);
      setLineCustomSku(item.sku);
    }
    setLineDesc(item.product_name);
    setLineQty(item.qty);
    setLinePacking(item.sku_mode === "catalog" && item.packing ? item.packing : "");
    setLinePrice(item.unit_price);
    setLineTax(item.tax_type || "SR9");
    setLineTotal(
      typeof item.total_amount === "number"
        ? item.total_amount
        : Math.round(item.qty * item.unit_price * 100) / 100
    );
    const existingRemark =
      Array.isArray(item.remarks) && item.remarks.length > 0
        ? item.remarks.join("\n")
        : item.remark || "";
    setLineRemarkText(existingRemark);
    setLineModalOpen(true);
  };

  const handleLineSkuChange = (val: string | null) => {
    const v = val || SKU_CUSTOM;
    setLineSkuSelect(v);
    if (v === SKU_CUSTOM) {
      setLinePacking("");
      return;
    }
    if (v === SKU_VENDOR) {
      setLineCustomSku("");
      setLineDesc("");
      setLinePacking("");
      return;
    }
    const found = catalogProducts.find((p) => p.sku === v);
    if (found) {
      setLineCustomSku("");
      setLineDesc(found.product_name);
      setLinePacking(found.packing && found.packing > 0 ? found.packing : 1);
      if (found.default_remark) {
        setLineRemarkText(found.default_remark);
      }
      const buyerSpecific = form.buyer_id ? getCatalogPrice?.(form.buyer_id, found.sku) : undefined;
      if (buyerSpecific !== undefined && Number.isFinite(buyerSpecific)) {
        const p = Number(buyerSpecific);
        setLinePrice(p);
        setLineTotal(Math.round(lineQty * p * 100) / 100);
      } else if (found.default_price !== undefined) {
        const p = Number(found.default_price) || 0;
        setLinePrice(p);
        setLineTotal(Math.round(lineQty * p * 100) / 100);
      }
    }
  };

  const saveLineItem = () => {
    const isCatalog = lineSkuSelect !== SKU_CUSTOM && lineSkuSelect !== SKU_VENDOR;
    const isVendor = lineSkuSelect === SKU_VENDOR;
    const sku = isCatalog ? lineSkuSelect : isVendor ? "VENDOR" : lineCustomSku.trim();
    const cleanedRemarks = lineRemarkText
      .split("\n")
      .map((r) => r.trim())
      .filter(Boolean)
      .slice(0, 5);
    const packingVal = isCatalog ? Math.max(1, Math.floor(Number(linePacking) || 1)) : null;

    const editingDelisted =
      editingLineIdx !== null && Boolean(form.items[editingLineIdx]?.is_delisted);
    const nextItem: UnifiedOrderLineItem = {
      sku,
      sku_mode: isCatalog ? "catalog" : isVendor ? "vendor" : "custom",
      product_name: lineDesc.trim(),
      qty: editingDelisted ? 0 : Math.max(1, Math.floor(Number(lineQty) || 1)),
      packing: packingVal,
      unit_price: hidePricing ? 0 : Math.max(0, Number(linePrice) || 0),
      total_amount: editingDelisted
        ? 0
        : hidePricing
          ? 0
          : Math.max(0, Math.round((Number(lineTotal) || 0) * 100) / 100),
      tax_type: hidePricing ? "ZR" : lineTax,
      remarks: cleanedRemarks,
      remark: cleanedRemarks.join("\n"),
      ...(editingDelisted ? { is_delisted: true } : {}),
    };

    setForm((prev) => {
      const nextItems = [...prev.items];
      if (editingLineIdx !== null && editingLineIdx >= 0 && editingLineIdx < nextItems.length) {
        nextItems[editingLineIdx] = nextItem;
      } else {
        nextItems.push(nextItem);
      }
      return { ...prev, items: nextItems };
    });
    setLineModalOpen(false);
  };

  const totals = useMemo(() => {
    let subtotal = 0;
    let gst = 0;
    for (const it of form.items) {
      const rawLineTotal =
        typeof it.total_amount === "number" ? it.total_amount : it.qty * it.unit_price;
      const lineTotal = Math.round(rawLineTotal * 100) / 100;
      if (it.tax_type === "SR9") {
        subtotal += lineTotal;
        gst += lineTotal * 0.09;
      } else if (it.tax_type === "SR9i") {
        const excl = lineTotal / 1.09;
        subtotal += excl;
        gst += lineTotal - excl;
      } else {
        subtotal += lineTotal;
      }
    }
    subtotal = Math.round(subtotal * 100) / 100;
    gst = Math.round(gst * 100) / 100;
    const grandTotal = Math.round((subtotal + gst) * 100) / 100;
    return { subtotal, gst, grandTotal };
  }, [form.items]);

  const isCatalogMode = lineSkuSelect !== SKU_CUSTOM && lineSkuSelect !== SKU_VENDOR;
  const isVendorMode = lineSkuSelect === SKU_VENDOR;

  return (
    <>
      <OrderFormModal
        opened={opened}
        onClose={onClose}
        title={title}
        leftTitle="Recipient & Delivery"
        rightTitle="Line Items"
        rightHeaderAction={
          <Group gap="xs">
            {rightHeaderExtra}
            <Button
              size="xs"
              variant="default"
              leftSection={<IconPlus size={14} />}
              onClick={openAddLineModal}
            >
              Add Line
            </Button>
          </Group>
        }
        footerLeft={footerLeft}
        extraFooterActions={extraFooterActions}
        submitLabel={submitLabel}
        submitLoading={submitLoading}
        submitDisabled={
          Boolean(submitDisabledOverride) ||
          form.items.length === 0 ||
          !form.recipient_name.trim() ||
          (showDoNumber && doNumberRequired && !form.do_number.trim()) ||
          (showInvNumber && invNumberRequired && !form.inv_number.trim())
        }
        onSubmit={() => onSubmit(form)}
        leftContent={
          <>
            {headerNotice}
            {showInvNumber && (
              <TextInput
                label={invNumberLabel}
                size="xs"
                required={invNumberRequired}
                placeholder="e.g. INV001234"
                value={form.inv_number}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, inv_number: val }));
                }}
              />
            )}
            {showDoNumber && (
              <TextInput
                label={doNumberLabel}
                size="xs"
                required={doNumberRequired}
                disabled={doNumberDisabled}
                placeholder="e.g. DO002570"
                value={form.do_number}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((prev) => ({ ...prev, do_number: val }));
                }}
              />
            )}
            {showPoFields && (
              <Group grow gap="xs">
                <TextInput
                  label={poNumberLabel}
                  size="xs"
                  placeholder="Auto if blank"
                  value={form.po_number}
                  onChange={(e) => {
                    const val = e.currentTarget.value;
                    setForm((prev) => ({ ...prev, po_number: val }));
                  }}
                />
                <TextInput
                  label={orderDateLabel}
                  type="date"
                  size="xs"
                  value={form.order_date}
                  onChange={(e) => {
                    const val = e.currentTarget.value;
                    setForm((prev) => ({ ...prev, order_date: val }));
                  }}
                />
              </Group>
            )}
            <Select
              label="Recipient / Account"
              size="xs"
              searchable
              disabled={lockAccount}
              placeholder={hideCustomAccount ? "Select registered buyer..." : undefined}
              data={accountOptions}
              value={form.account_key || null}
              onChange={handleAccountChange}
            />

            <TextInput
              label="Recipient Name"
              size="xs"
              required
              disabled={isBuyerSelected}
              value={form.recipient_name}
              onChange={(e) => {
                const val = e.currentTarget.value;
                setForm((prev) => ({
                  ...prev,
                  recipient_name: val,
                  bill_to: !isBuyerSelected ? val : prev.bill_to,
                }));
              }}
            />

            <Divider label="Attention (Optional)" labelPosition="left" my={2} />
            <Group grow gap="xs">
              <TextInput
                label="Contact Name"
                size="xs"
                placeholder="Optional"
                value={form.contact_name}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((p) => ({ ...p, contact_name: val }));
                }}
              />
              <TextInput
                label="Phone Number"
                size="xs"
                placeholder="Optional"
                value={form.contact_phone}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((p) => ({ ...p, contact_phone: val }));
                }}
              />
            </Group>

            <Box>
              <Group justify="space-between" align="center" mb={4}>
                <Text size="xs" fw={500}>
                  Delivery Address
                </Text>
                <Button
                  size="compact-xs"
                  variant="default"
                  leftSection={<IconMapPin size={12} />}
                  onClick={() => setAddressPickerOpen(true)}
                >
                  Select Address
                </Button>
              </Group>
              <Textarea
                size="xs"
                minRows={2}
                placeholder="Full delivery address..."
                value={form.delivery_address}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((p) => ({ ...p, delivery_address: val }));
                }}
              />
            </Box>

            <Group grow gap="xs">
              <TextInput
                label="Postal Code"
                size="xs"
                value={form.postal_code}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((p) => ({ ...p, postal_code: val }));
                }}
              />
              <TextInput
                label="Delivery Date"
                type="date"
                size="xs"
                value={form.delivery_date}
                onChange={(e) => {
                  const val = e.currentTarget.value;
                  setForm((p) => ({ ...p, delivery_date: val }));
                }}
              />
            </Group>

            {!hideBilling && (
              <>
                <Divider label="Billing" labelPosition="left" my={4} />

                <Group justify="space-between" align="center">
                  <Text size="xs" fw={500}>
                    Chargeable
                  </Text>
                  <SegmentedControl
                    size="xs"
                    disabled={isBuyerSelected}
                    data={[
                      { value: "NC", label: "NC" },
                      { value: "C", label: "C" },
                    ]}
                    value={isBuyerSelected ? "C" : form.chargeable}
                    onChange={(val) => setForm((p) => ({ ...p, chargeable: val === "NC" ? "NC" : "C" }))}
                  />
                </Group>

                {(isBuyerSelected || form.chargeable === "C") && (
                  <>
                    <TextInput
                      label="Bill To"
                      size="xs"
                      disabled={isBuyerSelected}
                      value={form.bill_to}
                      onChange={(e) => {
                        const val = e.currentTarget.value;
                        setForm((p) => ({ ...p, bill_to: val }));
                      }}
                    />
                    <Textarea
                      label="Billing Address"
                      size="xs"
                      minRows={2}
                      value={form.billing_address}
                      onChange={(e) => {
                        const val = e.currentTarget.value;
                        setForm((p) => ({ ...p, billing_address: val }));
                      }}
                    />
                    <TextInput
                      label="Payment Terms"
                      size="xs"
                      disabled={isBuyerSelected}
                      value={form.payment_terms}
                      onChange={(e) => {
                        const val = e.currentTarget.value;
                        setForm((p) => ({ ...p, payment_terms: val }));
                      }}
                    />
                  </>
                )}
              </>
            )}
          </>
        }
        rightContent={
          <Box
            flex={1}
            mih={0}
            style={{
              border: "1px solid var(--mantine-color-default-border)",
              borderRadius: "var(--mantine-radius-default)",
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <ScrollArea flex={1}>
              <Table striped highlightOnHover stickyHeader verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th w={115}>SKU</Table.Th>
                    <Table.Th>Description</Table.Th>
                    <Table.Th w={68} ta="right">Qty</Table.Th>
                    <Table.Th w={72} ta="right">Packing</Table.Th>
                    {!hidePricing && (
                      <>
                        <Table.Th w={85} ta="right">Price</Table.Th>
                        <Table.Th w={65} ta="center">Tax</Table.Th>
                        <Table.Th w={90} ta="right">Total</Table.Th>
                      </>
                    )}
                    <Table.Th w={68} ta="right" />
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {form.items.length === 0 ? (
                    <Table.Tr>
                      <Table.Td colSpan={hidePricing ? 5 : 8}>
                        <Text size="xs" c="dimmed" ta="center" py="lg">
                          No items added yet. Click &quot;Add Line&quot; to add an item.
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ) : (
                    form.items.map((it, idx) => (
                      <Table.Tr
                        key={`${it.sku}-${idx}`}
                        style={{
                          cursor: "pointer",
                          ...(it.is_delisted ? { opacity: 0.65 } : {}),
                        }}
                        onClick={() => openEditLineModal(idx)}
                      >
                        <Table.Td>
                          <Text size="xs" ff="monospace">
                            {it.sku || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" lineClamp={1}>
                            {it.product_name}
                          </Text>
                          {it.remark && (
                            <Text
                              fz={11}
                              fw={it.is_delisted || it.remark.includes("Wrong Stock Code") || it.remark.includes("Delisted") ? 600 : 400}
                              c={it.is_delisted || it.remark.includes("Wrong Stock Code") || it.remark.includes("Delisted") ? "red" : "dimmed"}
                              lh={1.2}
                            >
                              {it.remark}
                            </Text>
                          )}
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {it.qty}
                          </Text>
                        </Table.Td>
                        <Table.Td ta="right">
                          <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                            {it.packing ? it.packing : ""}
                          </Text>
                        </Table.Td>
                        {!hidePricing && (
                          <>
                            <Table.Td ta="right">
                              <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                                ${it.unit_price.toFixed(2)}
                              </Text>
                            </Table.Td>
                            <Table.Td ta="center">
                              <Text size="xs">{it.tax_type}</Text>
                            </Table.Td>
                            <Table.Td ta="right">
                              <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                                ${(typeof it.total_amount === "number" ? it.total_amount : it.qty * it.unit_price).toFixed(2)}
                              </Text>
                            </Table.Td>
                          </>
                        )}
                        <Table.Td ta="right" onClick={(e) => e.stopPropagation()}>
                          <Group gap={4} justify="flex-end" wrap="nowrap">
                            <ActionIcon
                              size="sm"
                              variant="subtle"
                              color="gray"
                              aria-label="Edit line"
                              onClick={() => openEditLineModal(idx)}
                            >
                              <IconPencil size={14} stroke={1.6} />
                            </ActionIcon>
                            <ActionIcon
                              size="sm"
                              variant="subtle"
                              color="red"
                              aria-label="Delete line"
                              onClick={() =>
                                setForm((prev) => ({
                                  ...prev,
                                  items: prev.items.filter((_, i) => i !== idx),
                                }))
                              }
                            >
                              <IconTrash size={14} stroke={1.6} />
                            </ActionIcon>
                          </Group>
                        </Table.Td>
                      </Table.Tr>
                    ))
                  )}
                </Table.Tbody>
              </Table>
            </ScrollArea>

            {!hidePricing && (
              <Group
                justify="flex-end"
                align="center"
                gap="md"
                px="sm"
                py="xs"
                style={{
                  borderTop: "1px solid var(--mantine-color-default-border)",
                  backgroundColor: "var(--mantine-color-body)",
                }}
              >
                <Text size="xs" c="dimmed">
                  Subtotal:{" "}
                  <Text span fw={600} c="var(--mantine-color-text)" style={{ fontVariantNumeric: "tabular-nums" }}>
                    ${totals.subtotal.toFixed(2)}
                  </Text>
                </Text>
                <Text size="xs" c="dimmed">
                  GST:{" "}
                  <Text span fw={600} c="var(--mantine-color-text)" style={{ fontVariantNumeric: "tabular-nums" }}>
                    ${totals.gst.toFixed(2)}
                  </Text>
                </Text>
                <Text size="sm" fw={700} style={{ fontVariantNumeric: "tabular-nums" }}>
                  Total: ${totals.grandTotal.toFixed(2)}
                </Text>
              </Group>
            )}
          </Box>
        }
      />

      {/* Delivery Address Picker Modal (HSG Global Self-Pickup first + Buyer/Chain delivery addresses) */}
      <Modal
        opened={addressPickerOpen}
        onClose={() => {
          setAddressPickerOpen(false);
          setAddressSearch("");
        }}
        title={
          form.recipient_name
            ? `Select Delivery Address — ${form.recipient_name}`
            : "Select Delivery Address"
        }
        size="md"
        centered
      >
        <Stack gap="xs">
          <TextInput
            size="xs"
            placeholder="Search address or outlet..."
            value={addressSearch}
            onChange={(e) => setAddressSearch(e.currentTarget.value)}
          />
          <ScrollArea.Autosize mah={380} type="auto" offsetScrollbars>
            <Stack gap="xs">
              {[HSG_GLOBAL_ADDRESS, ...buyerDeliveryAddresses]
                .filter((addr) => {
                  const q = addressSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    String(addr.location_name || "").toLowerCase().includes(q) ||
                    String(addr.full_address || "").toLowerCase().includes(q) ||
                    String(addr.postal_code || "").toLowerCase().includes(q)
                  );
                })
                .map((addr) => (
                  <Box
                    key={addr.id}
                    p="sm"
                    style={{
                      border: "1px solid var(--mantine-color-default-border)",
                      borderRadius: "var(--mantine-radius-default)",
                      cursor: "pointer",
                    }}
                    onClick={() => {
                      setForm((prev) => ({
                        ...prev,
                        address_id: addr.id,
                        location_name: addr.location_name || "",
                        delivery_address: addr.full_address || "",
                        postal_code: addr.postal_code || "",
                      }));
                      setAddressPickerOpen(false);
                      setAddressSearch("");
                    }}
                  >
                    {addr.location_name && (
                      <Text size="xs" fw={600}>
                        {addr.location_name}
                      </Text>
                    )}
                    <Text size="xs" c="dimmed">
                      {addr.full_address}
                      {addr.postal_code ? ` (${addr.postal_code})` : ""}
                    </Text>
                  </Box>
                ))}
            </Stack>
          </ScrollArea.Autosize>
        </Stack>
      </Modal>

      {/* Add / Edit Line Item Sub-Modal (includes up to 5 Remark lines for DO PDF) */}
      <Modal
        opened={lineModalOpen}
        onClose={() => setLineModalOpen(false)}
        title={editingLineIdx !== null ? "Edit Line Item" : "Add Line Item"}
        size="md"
        centered
      >
        <Stack gap="sm">
          <Select
            label="SKU"
            size="xs"
            searchable
            data={skuSelectOptions}
            value={lineSkuSelect}
            onChange={handleLineSkuChange}
          />

          {lineSkuSelect === SKU_CUSTOM && (
            <TextInput
              label="Custom SKU (Optional)"
              size="xs"
              placeholder="Leave blank or type custom SKU..."
              value={lineCustomSku}
              onChange={(e) => setLineCustomSku(e.currentTarget.value)}
            />
          )}

          {isVendorMode ? (
            <Select
              label="Description (Vendor Goods)"
              size="xs"
              searchable
              required
              data={vendorGoodOptions}
              value={lineDesc || null}
              onChange={(val) => {
                const name = val || "";
                setLineDesc(name);
                const found = vendorGoods.find((g) => g.product_name === name);
                if (found?.unit_price !== undefined) {
                  const p = Number(found.unit_price) || 0;
                  setLinePrice(p);
                  setLineTotal(Math.round(lineQty * p * 100) / 100);
                }
              }}
            />
          ) : (
            <TextInput
              label="Description"
              size="xs"
              required
              disabled={isCatalogMode}
              placeholder="Item description..."
              value={lineDesc}
              onChange={(e) => setLineDesc(e.currentTarget.value)}
            />
          )}

          <Group grow gap="xs">
            <NumberInput
              label="Qty"
              size="xs"
              min={
                editingLineIdx !== null && form.items[editingLineIdx]?.is_delisted
                  ? 0
                  : 1
              }
              disabled={
                editingLineIdx !== null && Boolean(form.items[editingLineIdx]?.is_delisted)
              }
              allowDecimal={false}
              value={lineQty}
              onChange={(v) => {
                const isDel =
                  editingLineIdx !== null && Boolean(form.items[editingLineIdx]?.is_delisted);
                const nextQty = isDel ? 0 : Math.max(1, Number(v || 1));
                setLineQty(nextQty);
                setLineTotal(Math.round(nextQty * linePrice * 100) / 100);
              }}
            />
            <NumberInput
              label="Packing"
              size="xs"
              min={1}
              allowDecimal={false}
              disabled={!isCatalogMode}
              placeholder={isCatalogMode ? "1" : ""}
              value={isCatalogMode ? linePacking : ""}
              onChange={(v) => setLinePacking(v)}
            />
          </Group>

          {!hidePricing && (
            <Group grow gap="xs">
              <NumberInput
                label="Price ($)"
                size="xs"
                min={0}
                decimalScale={4}
                value={linePrice}
                onChange={(v) => {
                  const nextPrice = Math.max(0, Number(v || 0));
                  setLinePrice(nextPrice);
                  setLineTotal(Math.round(lineQty * nextPrice * 100) / 100);
                }}
              />
              <Select
                label="Tax Code"
                size="xs"
                data={[
                  { value: "SR9", label: "SR9" },
                  { value: "SR9i", label: "SR9i" },
                  { value: "ZR", label: "ZR" },
                ]}
                value={lineTax}
                onChange={(v) => setLineTax((v as "SR9" | "SR9i" | "ZR") || "SR9")}
              />
              <NumberInput
                label="Total ($)"
                size="xs"
                min={0}
                decimalScale={2}
                value={lineTotal}
                onChange={(v) => {
                  const nextTotal = Math.max(0, Number(v || 0));
                  setLineTotal(nextTotal);
                  if (lineQty > 0) {
                    setLinePrice(Math.round((nextTotal / lineQty) * 10000) / 10000);
                  }
                }}
              />
            </Group>
          )}

          <Textarea
            label="Remark"
            size="xs"
            minRows={3}
            maxRows={5}
            autosize
            value={lineRemarkText}
            onChange={(e) => setLineRemarkText(e.currentTarget.value)}
          />

          <Group justify="flex-end" gap="xs" mt="xs">
            <Button variant="default" size="xs" onClick={() => setLineModalOpen(false)}>
              Cancel
            </Button>
            <Button size="xs" disabled={!lineDesc.trim()} onClick={saveLineItem}>
              {editingLineIdx !== null ? "Save Line" : "Add Line"}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}

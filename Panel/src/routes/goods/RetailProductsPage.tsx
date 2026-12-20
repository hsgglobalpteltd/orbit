import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconCheck, IconPlus } from "@tabler/icons-react";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { DataTable } from "../../../../shared/components/DataTable";
import { ExpandableSearchInput } from "../../../../shared/components/ExpandableSearchInput";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import { ConfirmModal } from "../../../../shared/components/ConfirmModal";
import { notifyApiError } from "@/lib/notifyApiError";
import {
  createRetailPriceRule,
  deleteRetailPriceRule,
  fetchRetailPriceRules,
  fetchRetailProducts,
  updateRetailPriceRule,
  updateRetailProduct,
  type RetailDiscountType,
  type RetailPriceRuleRecord,
  type RetailPriceRuleType,
  type RetailProductRecord,
} from "@/lib/warehouseApi";
import {
  Button,
  Group,
  Menu,
  Modal,
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Switch,
  Table,
  Tabs,
  Text,
  TextInput,
  notifications,
} from "@/ui";

const RULE_TYPE_LABELS: Record<RetailPriceRuleType, string> = {
  spend: "Spend",
  combine: "Combine Items",
  qty_tier: "Qty Tier",
  buy_x_get_y: "Buy X Get Y",
  coupon: "Coupon",
};

function formatRuleCondition(r: RetailPriceRuleRecord): string {
  if (r.rule_type === "coupon") {
    const parts = [`Code: ${r.coupon_code}`];
    if (Number(r.min_spend) > 0) parts.push(`Min $${Number(r.min_spend).toFixed(2)}`);
    return parts.join(" · ");
  }
  if (r.rule_type === "spend") {
    return `Spend >= $${Number(r.min_spend || 0).toFixed(2)}`;
  }
  if (r.rule_type === "combine") {
    const scope = r.target_skus?.length ? `${r.target_skus.length} SKUs` : "Any Retail items";
    return `Buy ${r.min_qty}+ (${scope})`;
  }
  if (r.rule_type === "qty_tier") {
    const scope = r.target_skus?.length ? `${r.target_skus.length} SKUs` : "Any SKU";
    return `Qty >= ${r.min_qty} (${scope})`;
  }
  if (r.rule_type === "buy_x_get_y") {
    if (Number(r.min_spend) > 0) return `Spend >= $${Number(r.min_spend).toFixed(2)}`;
    return `Buy ${r.min_qty}+ pcs`;
  }
  return "-";
}

function formatRuleReward(r: RetailPriceRuleRecord): string {
  if (r.rule_type === "buy_x_get_y") {
    return `Free ${r.get_qty || 1} × ${r.gift_sku || "Item"}`;
  }
  if (r.discount_type === "percent") {
    return `${Number(r.discount_value || 0)}% off`;
  }
  if (r.discount_type === "bundle_price") {
    return `Bundle $${Number(r.discount_value || 0).toFixed(2)}`;
  }
  return `$${Number(r.discount_value || 0).toFixed(2)} off`;
}

export function RetailProductsPage() {
  const queryClient = useQueryClient();
  const [parentTab, setParentTab] = useState<"listing" | "rules">("listing");

  // Listing state
  const [brandFilter, setBrandFilter] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");

  const [editProd, setEditProd] = useState<RetailProductRecord | null>(null);
  const [editPrice, setEditPrice] = useState<number>(0);
  const [editCutPrice, setEditCutPrice] = useState<number | string>("");
  const [editMoq, setEditMoq] = useState<number>(1);

  // Price Rule state
  const [ruleFilter, setRuleFilter] = useState<"all" | "auto" | "coupon">("all");
  const [ruleSearch, setRuleSearch] = useState("");
  const [rulePage, setRulePage] = useState(1);
  const [rulePageSize, setRulePageSize] = useState("15");

  const [ruleModalOpen, setRuleModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RetailPriceRuleRecord | null>(null);
  const [ruleName, setRuleName] = useState("");
  const [ruleType, setRuleType] = useState<RetailPriceRuleType>("spend");
  const [couponCode, setCouponCode] = useState("");
  const [discountType, setDiscountType] = useState<RetailDiscountType>("fixed");
  const [discountValue, setDiscountValue] = useState<number>(0);
  const [minSpend, setMinSpend] = useState<number>(0);
  const [minQty, setMinQty] = useState<number>(1);
  const [getQty, setGetQty] = useState<number>(1);
  const [targetSkus, setTargetSkus] = useState<string[]>([]);
  const [giftSku, setGiftSku] = useState<string | null>(null);
  const [usageLimit, setUsageLimit] = useState<number>(0);
  const [ruleActive, setRuleActive] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<RetailPriceRuleRecord | null>(null);

  const productsQuery = useQuery({
    queryKey: ["retail-products"],
    queryFn: fetchRetailProducts,
  });

  const rulesQuery = useQuery({
    queryKey: ["retail-price-rules"],
    queryFn: fetchRetailPriceRules,
    enabled: parentTab === "rules",
  });

  const products = productsQuery.data?.products || [];
  const brandOptions = useMemo(() => {
    const brands = Array.from(new Set(products.map((p) => p.brand).filter(Boolean))).sort();
    return brands.map((b) => ({ value: b, label: b }));
  }, [products]);

  const skuOptions = useMemo(
    () =>
      products.map((p) => ({
        value: p.sku,
        label: `${p.sku} — ${p.product_name}`,
      })),
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (brandFilter && p.brand !== brandFilter) return false;
      if (!q) return true;
      return (
        p.sku.toLowerCase().includes(q) ||
        p.product_name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q)
      );
    });
  }, [products, brandFilter, search]);

  const pageSizeNum = Number(pageSize) || 15;
  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / pageSizeNum));
  const pagedProducts = filteredProducts.slice((page - 1) * pageSizeNum, page * pageSizeNum);

  const rules = rulesQuery.data?.rules || [];
  const filteredRules = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    return rules.filter((r) => {
      if (ruleFilter === "coupon" && r.rule_type !== "coupon") return false;
      if (ruleFilter === "auto" && r.rule_type === "coupon") return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.coupon_code.toLowerCase().includes(q) ||
        r.rule_type.toLowerCase().includes(q)
      );
    });
  }, [rules, ruleFilter, ruleSearch]);

  const rulePageSizeNum = Number(rulePageSize) || 15;
  const ruleTotalPages = Math.max(1, Math.ceil(filteredRules.length / rulePageSizeNum));
  const pagedRules = filteredRules.slice(
    (rulePage - 1) * rulePageSizeNum,
    rulePage * rulePageSizeNum
  );

  const saveProductMutation = useMutation({
    mutationFn: () => {
      if (!editProd) throw new Error("No product selected.");
      const cutNum = editCutPrice === "" || editCutPrice === null ? null : Number(editCutPrice);
      return updateRetailProduct(editProd.sku, {
        b2c_price: Number(editPrice) || 0,
        b2c_cut_price: cutNum && cutNum > 0 ? cutNum : null,
        b2c_moq: Math.max(1, Math.floor(Number(editMoq) || 1)),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["retail-products"] });
      setEditProd(null);
      notifications.show({
        color: "green",
        title: "Updated",
        message: "Retail product pricing & MOQ saved.",
      });
    },
    onError: (err) => notifyApiError(err, "Failed to update retail product"),
  });

  const openCreateRuleModal = () => {
    setEditingRule(null);
    setRuleName("");
    setRuleType("spend");
    setCouponCode("");
    setDiscountType("fixed");
    setDiscountValue(0);
    setMinSpend(0);
    setMinQty(1);
    setGetQty(1);
    setTargetSkus([]);
    setGiftSku(null);
    setUsageLimit(0);
    setRuleActive(true);
    setRuleModalOpen(true);
  };

  const openEditRuleModal = (r: RetailPriceRuleRecord) => {
    setEditingRule(r);
    setRuleName(r.name);
    setRuleType(r.rule_type);
    setCouponCode(r.coupon_code || "");
    setDiscountType(r.discount_type || "fixed");
    setDiscountValue(Number(r.discount_value || 0));
    setMinSpend(Number(r.min_spend || 0));
    setMinQty(Number(r.min_qty || 1));
    setGetQty(Number(r.get_qty || 1));
    setTargetSkus(Array.isArray(r.target_skus) ? r.target_skus : []);
    setGiftSku(r.gift_sku || null);
    setUsageLimit(Number(r.usage_limit || 0));
    setRuleActive(Boolean(r.is_active));
    setRuleModalOpen(true);
  };

  const saveRuleMutation = useMutation({
    mutationFn: () => {
      const payload: Partial<RetailPriceRuleRecord> = {
        name: ruleName.trim(),
        rule_type: ruleType,
        coupon_code: ruleType === "coupon" ? couponCode.trim().toUpperCase() : "",
        discount_type: ruleType === "buy_x_get_y" ? "free_item" : discountType,
        discount_value: Number(discountValue) || 0,
        min_spend: Number(minSpend) || 0,
        min_qty: Math.max(1, Math.floor(Number(minQty) || 1)),
        get_qty: Math.max(0, Math.floor(Number(getQty) || 0)),
        target_skus: targetSkus,
        gift_sku: giftSku || "",
        usage_limit: Math.max(0, Math.floor(Number(usageLimit) || 0)),
        is_active: ruleActive,
      };
      return editingRule
        ? updateRetailPriceRule(editingRule.id, payload)
        : createRetailPriceRule(payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["retail-price-rules"] });
      setRuleModalOpen(false);
      notifications.show({
        color: "green",
        title: editingRule ? "Rule Updated" : "Rule Created",
        message: "Retail price rule saved.",
      });
    },
    onError: (err) => notifyApiError(err, "Failed to save price rule"),
  });

  const toggleRuleMutation = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      updateRetailPriceRule(id, { is_active }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["retail-price-rules"] }),
    onError: (err) => notifyApiError(err, "Failed to toggle rule"),
  });

  const deleteRuleMutation = useMutation({
    mutationFn: (id: string) => deleteRetailPriceRule(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["retail-price-rules"] });
      setDeleteTarget(null);
      notifications.show({ color: "green", title: "Deleted", message: "Price rule removed." });
    },
    onError: (err) => notifyApiError(err, "Failed to delete price rule"),
  });

  return (
    <PageContainer
      title="Retail Products"
      subtitle="Manage retail prices, cut prices, MOQ, and stackable promotions for hsgglobal.sg."
      headerRight={
        <Tabs
          value={parentTab}
          onChange={(v) => setParentTab(v === "rules" ? "rules" : "listing")}
        >
          <Tabs.List>
            <Tabs.Tab value="listing">Listing</Tabs.Tab>
            <Tabs.Tab value="rules">Price Rule</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      }
    >
      {parentTab === "listing" ? (
        <Stack gap="md" flex={1} mih={0}>
          <Group justify="space-between" align="center" wrap="nowrap">
            <Select
              w={220}
              clearable
              searchable
              placeholder="All Brands"
              data={brandOptions}
              value={brandFilter}
              onChange={(v) => {
                setBrandFilter(v);
                setPage(1);
              }}
            />

            <ExpandableSearchInput
              value={search}
              onChange={(e) => {
                setSearch(e.currentTarget.value);
                setPage(1);
              }}
            />
          </Group>

          <DataTable
            loading={productsQuery.isLoading}
            empty={pagedProducts.length === 0}
            emptyText="No Retail products found. Enable Retail channel in Catalog Products."
            pagination={{
              page,
              totalPages,
              pageSize,
              onPageChange: setPage,
              onPageSizeChange: setPageSize,
              totalCount: filteredProducts.length,
              countLabel: "Products",
            }}
            header={
              <Table.Tr>
                <Table.Th w={135} style={{ whiteSpace: "nowrap" }}>SKU</Table.Th>
                <Table.Th style={{ whiteSpace: "nowrap" }}>Product Name</Table.Th>
                <Table.Th w={150} style={{ whiteSpace: "nowrap" }}>Brand</Table.Th>
                <Table.Th w={110} ta="right" style={{ whiteSpace: "nowrap" }}>Price</Table.Th>
                <Table.Th w={110} ta="right" style={{ whiteSpace: "nowrap" }}>Cut Price</Table.Th>
                <Table.Th w={80} ta="right" style={{ whiteSpace: "nowrap" }}>MOQ</Table.Th>
                <Table.Th w={120} ta="right" style={{ whiteSpace: "nowrap" }}>Action</Table.Th>
              </Table.Tr>
            }
          >
            {pagedProducts.map((p) => (
              <Table.Tr key={p.sku}>
                <Table.Td>
                  <Text size="xs" ff="monospace" fw={500}>
                    {p.sku}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" fw={500} truncate>
                    {p.product_name}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed" truncate>
                    {p.brand || "-"}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text size="xs" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
                    ${Number(p.b2c_price || 0).toFixed(2)}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text
                    size="xs"
                    c="dimmed"
                    td={p.b2c_cut_price ? "line-through" : undefined}
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {p.b2c_cut_price ? `$${Number(p.b2c_cut_price).toFixed(2)}` : "-"}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                    {p.b2c_moq || 1}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() => {
                      setEditProd(p);
                      setEditPrice(Number(p.b2c_price || 0));
                      setEditCutPrice(p.b2c_cut_price ? Number(p.b2c_cut_price) : "");
                      setEditMoq(Number(p.b2c_moq || 1));
                    }}
                  >
                    Edit
                  </Button>
                </Table.Td>
              </Table.Tr>
            ))}
          </DataTable>
        </Stack>
      ) : (
        <Stack gap="md" flex={1} mih={0}>
          <Group justify="space-between" align="center" wrap="nowrap">
            <Tabs
              value={ruleFilter}
              onChange={(v) => {
                setRuleFilter((v as typeof ruleFilter) || "all");
                setRulePage(1);
              }}
            >
              <Tabs.List>
                <Tabs.Tab value="all">All</Tabs.Tab>
                <Tabs.Tab value="auto">Auto Rules</Tabs.Tab>
                <Tabs.Tab value="coupon">Coupons</Tabs.Tab>
              </Tabs.List>
            </Tabs>

            <Group gap="xs" wrap="nowrap">
              <Button
                size="xs"
                h={36}
                leftSection={<IconPlus size={14} />}
                onClick={openCreateRuleModal}
              >
                Create Price Rule
              </Button>
              <ExpandableSearchInput
                value={ruleSearch}
                onChange={(e) => {
                  setRuleSearch(e.currentTarget.value);
                  setRulePage(1);
                }}
              />
            </Group>
          </Group>

          <DataTable
            loading={rulesQuery.isLoading}
            empty={pagedRules.length === 0}
            emptyText="No retail price rules yet."
            pagination={{
              page: rulePage,
              totalPages: ruleTotalPages,
              pageSize: rulePageSize,
              onPageChange: setRulePage,
              onPageSizeChange: setRulePageSize,
              totalCount: filteredRules.length,
              countLabel: "Rules",
            }}
            header={
              <Table.Tr>
                <Table.Th style={{ whiteSpace: "nowrap" }}>Rule Name</Table.Th>
                <Table.Th w={130} style={{ whiteSpace: "nowrap" }}>Type</Table.Th>
                <Table.Th w={200} style={{ whiteSpace: "nowrap" }}>Condition</Table.Th>
                <Table.Th w={160} style={{ whiteSpace: "nowrap" }}>Reward</Table.Th>
                <Table.Th w={100} ta="right" style={{ whiteSpace: "nowrap" }}>Usage</Table.Th>
                <Table.Th w={90} ta="center" style={{ whiteSpace: "nowrap" }}>Active</Table.Th>
                <Table.Th w={135} ta="right" style={{ whiteSpace: "nowrap" }}>Action</Table.Th>
              </Table.Tr>
            }
          >
            {pagedRules.map((r) => (
              <Table.Tr key={r.id}>
                <Table.Td>
                  <Text size="xs" fw={600} truncate>
                    {r.name}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs">{RULE_TYPE_LABELS[r.rule_type] || r.rule_type}</Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" c="dimmed" truncate>
                    {formatRuleCondition(r)}
                  </Text>
                </Table.Td>
                <Table.Td>
                  <Text size="xs" fw={500}>
                    {formatRuleReward(r)}
                  </Text>
                </Table.Td>
                <Table.Td ta="right">
                  <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                    {r.rule_type === "coupon"
                      ? r.usage_limit > 0
                        ? `${r.used_count}/${r.usage_limit}`
                        : `${r.used_count}/∞`
                      : "-"}
                  </Text>
                </Table.Td>
                <Table.Td ta="center">
                  <Group justify="center">
                    <Switch
                      size="xs"
                      checked={Boolean(r.is_active)}
                      onChange={(e) =>
                        toggleRuleMutation.mutate({ id: r.id, is_active: e.currentTarget.checked })
                      }
                    />
                  </Group>
                </Table.Td>
                <Table.Td ta="right">
                  <Group justify="flex-end" wrap="nowrap">
                    <TableSplitButton label="Edit" onClick={() => openEditRuleModal(r)}>
                      <Menu.Item color="red" onClick={() => setDeleteTarget(r)}>
                        Delete
                      </Menu.Item>
                    </TableSplitButton>
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </DataTable>
        </Stack>
      )}

      {/* Edit Retail Listing Modal */}
      <Modal
        opened={Boolean(editProd)}
        onClose={() => setEditProd(null)}
        title={`Edit Retail Listing — ${editProd?.sku || ""}`}
        size="sm"
        centered
      >
        {editProd && (
          <Stack gap="md">
            <Text size="xs" c="dimmed">
              {editProd.product_name}
            </Text>
            <NumberInput
              label="Price ($)"
              min={0}
              decimalScale={2}
              value={editPrice}
              onChange={(v) => setEditPrice(Number(v || 0))}
              required
            />
            <NumberInput
              label="Cut Price ($) — optional"
              description="Leave blank or 0 to hide crossed-out price on OrbitRetail."
              min={0}
              decimalScale={2}
              value={editCutPrice}
              onChange={(v) => setEditCutPrice(v)}
            />
            <NumberInput
              label="MOQ (Minimum Order Qty)"
              min={1}
              step={1}
              allowDecimal={false}
              value={editMoq}
              onChange={(v) => setEditMoq(Math.max(1, Number(v || 1)))}
              required
            />
            <Group justify="flex-end" gap="xs">
              <Button variant="default" onClick={() => setEditProd(null)}>
                Cancel
              </Button>
              <Button
                leftSection={<IconCheck size={14} />}
                loading={saveProductMutation.isPending}
                onClick={() => saveProductMutation.mutate()}
              >
                Save
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Create / Edit Price Rule Modal */}
      <Modal
        opened={ruleModalOpen}
        onClose={() => setRuleModalOpen(false)}
        title={editingRule ? `Edit Price Rule — ${editingRule.name}` : "Create Price Rule"}
        size="md"
        centered
      >
        <Stack gap="sm">
          <TextInput
            label="Rule Name"
            placeholder="e.g. Spend $100 Get $10 Off"
            required
            value={ruleName}
            onChange={(e) => setRuleName(e.currentTarget.value)}
          />
          <Select
            label="Rule Type"
            data={[
              { value: "spend", label: "Spend Threshold (Auto-Stack)" },
              { value: "combine", label: "Combine Items / Mix & Match (Auto-Stack)" },
              { value: "qty_tier", label: "Quantity Tier Discount (Auto-Stack)" },
              { value: "buy_x_get_y", label: "Buy X Get Y / Free Gift (Auto-Stack)" },
              { value: "coupon", label: "Coupon / Voucher (1 per order, stacks with auto rules)" },
            ]}
            value={ruleType}
            onChange={(v) => setRuleType((v as RetailPriceRuleType) || "spend")}
          />

          {ruleType === "coupon" && (
            <Group grow>
              <TextInput
                label="Coupon Code"
                placeholder="e.g. HSG10"
                required
                value={couponCode}
                onChange={(e) => setCouponCode(e.currentTarget.value.toUpperCase())}
              />
              <NumberInput
                label="Usage Limit (0 = unlimited)"
                min={0}
                allowDecimal={false}
                value={usageLimit}
                onChange={(v) => setUsageLimit(Number(v || 0))}
              />
            </Group>
          )}

          {(ruleType === "combine" || ruleType === "qty_tier" || ruleType === "buy_x_get_y") && (
            <MultiSelect
              label="Target Products (leave empty for all Retail products)"
              placeholder="Select SKUs..."
              data={skuOptions}
              value={targetSkus}
              onChange={setTargetSkus}
              searchable
              clearable
            />
          )}

          <Group grow>
            {(ruleType === "spend" || ruleType === "coupon" || ruleType === "buy_x_get_y") && (
              <NumberInput
                label={ruleType === "buy_x_get_y" ? "Min Spend ($ optional)" : "Min Spend ($)"}
                min={0}
                decimalScale={2}
                value={minSpend}
                onChange={(v) => setMinSpend(Number(v || 0))}
              />
            )}
            {(ruleType === "combine" || ruleType === "qty_tier" || ruleType === "buy_x_get_y") && (
              <NumberInput
                label="Min Qty"
                min={1}
                allowDecimal={false}
                value={minQty}
                onChange={(v) => setMinQty(Math.max(1, Number(v || 1)))}
              />
            )}
          </Group>

          {ruleType === "buy_x_get_y" ? (
            <Group grow>
              <Select
                label="Free Gift Product"
                placeholder="Select gift SKU..."
                data={skuOptions}
                value={giftSku}
                onChange={setGiftSku}
                searchable
                clearable
              />
              <NumberInput
                label="Free Qty"
                min={1}
                allowDecimal={false}
                value={getQty}
                onChange={(v) => setGetQty(Math.max(1, Number(v || 1)))}
              />
            </Group>
          ) : (
            <Group grow>
              <Select
                label="Discount Type"
                data={
                  ruleType === "combine"
                    ? [
                        { value: "bundle_price", label: "Fixed Bundle Price ($)" },
                        { value: "fixed", label: "Fixed Amount Off ($)" },
                        { value: "percent", label: "Percentage Off (%)" },
                      ]
                    : [
                        { value: "fixed", label: "Fixed Amount Off ($)" },
                        { value: "percent", label: "Percentage Off (%)" },
                      ]
                }
                value={discountType}
                onChange={(v) => setDiscountType((v as RetailDiscountType) || "fixed")}
              />
              <NumberInput
                label={
                  discountType === "percent"
                    ? "Discount (%)"
                    : discountType === "bundle_price"
                      ? "Bundle Price ($)"
                      : "Discount Amount ($)"
                }
                min={0}
                decimalScale={2}
                value={discountValue}
                onChange={(v) => setDiscountValue(Number(v || 0))}
              />
            </Group>
          )}

          <Switch
            label="Active"
            checked={ruleActive}
            onChange={(e) => setRuleActive(e.currentTarget.checked)}
          />

          <Group justify="flex-end" gap="xs" mt="xs">
            <Button variant="default" onClick={() => setRuleModalOpen(false)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconCheck size={14} />}
              disabled={!ruleName.trim() || (ruleType === "coupon" && !couponCode.trim())}
              loading={saveRuleMutation.isPending}
              onClick={() => saveRuleMutation.mutate()}
            >
              {editingRule ? "Save Changes" : "Create Rule"}
            </Button>
          </Group>
        </Stack>
      </Modal>

      <ConfirmModal
        opened={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Price Rule"
        message={`Delete "${deleteTarget?.name || ""}"?`}
        confirmLabel="Delete"
        confirmColor="red"
        loading={deleteRuleMutation.isPending}
        onConfirm={() => deleteTarget && deleteRuleMutation.mutate(deleteTarget.id)}
      />
    </PageContainer>
  );
}

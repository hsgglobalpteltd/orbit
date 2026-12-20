import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconCheck,
  IconCurrencyDollar,
  IconPackage,
  IconPlus,
  IconTrendingDown,
  IconTrendingUp,
  IconTruck,
  IconUsers,
} from "@tabler/icons-react";
import { PageContainer } from "../../../../shared/components/PageContainer";
import { DataTable } from "../../../../shared/components/DataTable";
import { ExpandableSearchInput } from "../../../../shared/components/ExpandableSearchInput";
import {
  UnifiedOrderFormModal,
  type UnifiedBuyerOption,
  type UnifiedOrderFormValue,
  type UnifiedProductOption,
} from "../../../../shared/components/UnifiedOrderFormModal";
import { PdfModule } from "../../../../shared/components/PdfModule";
import { TableSplitButton } from "../../../../shared/components/TableSplitButton";
import {
  buildB2COutputInvoicePdfBlobUrl,
  buildTiktokOutputPdfBlobUrl,
  generateB2CDoAndOrPdfBlobUrl,
  generateB2COrPdfBlobUrl,
  generateB2BPdfBlobUrl,
} from "../../../../shared/lib/pdfGenerator";
import {
  fetchAllBuyerLocations,
  fetchBuyers,
  fetchCatalogProductList,
  fetchOrders,
  type OrderRecord,
} from "@/lib/api";
import { notifyApiError } from "@/lib/notifyApiError";
import {
  fetchAndAggregateB2cOrders,
  fetchB2cOutputs,
  fetchRetailSettings,
  formatEpochDate,
  issueB2cDo,
  saveB2cOutputAds,
  saveB2cOutputInvoice,
  verifyB2cPayment,
  type B2cOutputRecord,
} from "@/lib/warehouseApi";
import {
  Anchor,
  Box,
  Button,
  Center,
  Divider,
  FileInput,
  Group,
  Image,
  Menu,
  Modal,
  NumberInput,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  notifications,
} from "@/ui";

function formatDateTimeDMY(ts?: number | null): string {
  if (!ts) return "-";
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "-";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function getSgCurrentMonth(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Singapore",
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date())
    .slice(0, 7);
}

function buildPastMonthOptions(count = 24): Array<{ value: string; label: string }> {
  const cur = getSgCurrentMonth();
  const [yr, mo] = cur.split("-").map(Number);
  const out: Array<{ value: string; label: string }> = [];
  for (let i = 1; i <= count; i++) {
    const d = new Date(Date.UTC(yr, mo - 1 - i, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    out.push({ value: ym, label: ym });
  }
  return out;
}

export function RetailOrdersPage() {
  const queryClient = useQueryClient();
  const [parentTab, setParentTab] = useState<"orders" | "output">("orders");
  const [subTab, setSubTab] = useState<
    "Pending" | "In Progress" | "Complete" | "Cancelled" | "All"
  >("Pending");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState("15");
  const pageSizeNum = Number(pageSize) || 15;

  const [paymentModalOrder, setPaymentModalOrder] = useState<OrderRecord | null>(null);
  const [doModalOrder, setDoModalOrder] = useState<OrderRecord | null>(null);
  const [logsModalOrder, setLogsModalOrder] = useState<OrderRecord | null>(null);
  const [pdfModal, setPdfModal] = useState<{
    open: boolean;
    title: string;
    url: string | null;
    loading: boolean;
  }>({ open: false, title: "", url: null, loading: false });

  // B2C Output state
  const [outPage, setOutPage] = useState(1);
  const [outPageSize, setOutPageSize] = useState("15");
  const [fetchMonthModalOpen, setFetchMonthModalOpen] = useState(false);
  const [fetchMonth, setFetchMonth] = useState<string | null>(buildPastMonthOptions(1)[0]?.value || null);
  const [invModalRecord, setInvModalRecord] = useState<B2cOutputRecord | null>(null);
  const [invNumber, setInvNumber] = useState("");
  const [invAmount, setInvAmount] = useState<number>(0);
  const [viewItemsRecord, setViewItemsRecord] = useState<B2cOutputRecord | null>(null);
  const [adsTarget, setAdsTarget] = useState<B2cOutputRecord | null>(null);
  const [adsRows, setAdsRows] = useState<
    Array<{
      id: string;
      date: string;
      amount: number;
      image_url: string;
      image_name: string;
      file: File | null;
    }>
  >([]);

  const ordersQuery = useQuery({
    queryKey: ["orders", "B2C", subTab, search, page, pageSize],
    queryFn: () =>
      fetchOrders({
        channel: "B2C",
        status: "All",
        search: search || undefined,
        page,
        limit: subTab === "All" ? pageSizeNum : 300,
      }),
    enabled: parentTab === "orders",
  });

  const outputsQuery = useQuery({
    queryKey: ["b2c-outputs"],
    queryFn: fetchB2cOutputs,
    enabled: parentTab === "output",
  });

  const retailSettingsQuery = useQuery({
    queryKey: ["retail-settings"],
    queryFn: fetchRetailSettings,
  });

  const buyersQuery = useQuery({
    queryKey: ["buyers", "for-b2c-do"],
    queryFn: () => fetchBuyers(),
    enabled: Boolean(doModalOrder),
  });

  const buyerLocationsQuery = useQuery({
    queryKey: ["buyer-locations", "for-b2c-do"],
    queryFn: () => fetchAllBuyerLocations(),
    enabled: Boolean(doModalOrder),
  });

  const catalogQuery = useQuery({
    queryKey: ["catalog-products", "for-b2c-do"],
    queryFn: () => fetchCatalogProductList({ status: "Active", pageSize: 300 }),
    enabled: Boolean(doModalOrder),
  });

  const unifiedBuyers = useMemo<UnifiedBuyerOption[]>(() => {
    const list = buyersQuery.data?.buyers || [];
    const allChains = buyerLocationsQuery.data?.chains || [];
    const allAddresses = buyerLocationsQuery.data?.addresses || [];
    return list.map((b) => ({
      id: b.id,
      buyer_name: b.buyer_name,
      payment_terms_days: Number(b.payment_terms_days || 0),
      chains: allChains
        .filter((c) => c.buyer_id === b.id)
        .map((c) => ({ id: c.id, chain_name: c.chain_name })),
      addresses: allAddresses
        .filter((a) => a.buyer_id === b.id)
        .map((a) => ({
          id: a.id,
          address_type: a.address_type,
          chain_id: a.chain_id,
          location_name: a.location_name,
          full_address: a.address,
          postal_code: a.postal_code,
          is_default: b.default_billing_address_id === a.id,
        })),
    }));
  }, [buyersQuery.data, buyerLocationsQuery.data]);

  const unifiedCatalogProducts = useMemo<UnifiedProductOption[]>(() => {
    const list = catalogQuery.data?.products || [];
    return list.map((p) => {
      const rec = p as unknown as Record<string, unknown>;
      const m = String(p.pack_size || "").match(/(\d+)/);
      const packNum = m ? Math.max(1, Number(m[1])) : 1;
      return {
        sku: p.sku,
        product_name: p.product_name,
        packing: packNum,
        default_price: Number(rec.b2c_price ?? rec.retail_price ?? 0) || 0,
        uom: p.uom || "EA",
      };
    });
  }, [catalogQuery.data]);

  const doModalInitialValue = useMemo<Partial<UnifiedOrderFormValue> | undefined>(() => {
    if (!doModalOrder) return undefined;
    const ms = doModalOrder.delivery_date || Date.now() + 3 * 24 * 60 * 60 * 1000;
    const bd = (doModalOrder.buyer_details || {}) as Record<string, unknown>;
    const oi = (doModalOrder.order_items || {}) as Record<string, unknown>;
    const rawItems = (Array.isArray(oi.do_items) && oi.do_items.length > 0
      ? oi.do_items
      : Array.isArray(oi.po_items)
        ? oi.po_items
        : []) as Array<Record<string, unknown>>;

    return {
      account_key: "__CUSTOM__",
      recipient_name: String(bd.buyer_name || ""),
      contact_name: String(bd.contact_name || ""),
      contact_phone: String(bd.contact_phone || ""),
      delivery_address: String(bd.delivery_address || ""),
      postal_code: String(bd.postal_code || ""),
      delivery_date: new Date(ms).toISOString().slice(0, 10),
      chargeable: "C",
      particulars: String(bd.particulars || bd.buyer_name || ""),
      bill_to: String(bd.bill_to || bd.buyer_name || ""),
      billing_address: String(bd.billing_address || bd.delivery_address || ""),
      payment_terms: String(bd.payment_terms || "Cash Sales"),
      items: rawItems.map((it) => {
        const sku = String(it.sku || "").trim();
        const remarksArr = Array.isArray(it.remarks)
          ? (it.remarks as unknown[]).map((r) => String(r || "").trim()).filter(Boolean).slice(0, 5)
          : String(it.remark || "")
              .split("\n")
              .map((r) => r.trim())
              .filter(Boolean)
              .slice(0, 5);
        return {
          sku,
          sku_mode: sku ? "catalog" : "custom",
          product_name: String(it.product_name || ""),
          qty: Number(it.qty || 0),
          packing: sku ? Math.max(1, Math.floor(Number(it.packing || 1))) : null,
          unit_price: Number(it.unit_price || 0),
          tax_type:
            it.tax_type === "SR9i" || it.tax_type === "ZR" ? it.tax_type : "SR9",
          remarks: remarksArr,
          remark: remarksArr.join("\n"),
        };
      }),
    };
  }, [doModalOrder]);

  const rawOrders = ordersQuery.data?.orders || [];
  const orders = useMemo(() => {
    if (subTab === "Pending") {
      return rawOrders.filter(
        (o) =>
          o.status === "Pending Payment" ||
          o.status === "Pending" ||
          o.fulfillment_status === "Pending Payment" ||
          o.fulfillment_status === "Ready for DO"
      );
    }
    if (subTab === "In Progress") {
      return rawOrders.filter(
        (o) => o.status === "In Progress" && o.fulfillment_status !== "Delivered"
      );
    }
    if (subTab === "Complete") {
      return rawOrders.filter(
        (o) => o.status === "Complete" || o.fulfillment_status === "Delivered"
      );
    }
    if (subTab === "Cancelled") {
      return rawOrders.filter(
        (o) => o.status === "Cancelled" || o.status === "Canceled"
      );
    }
    return rawOrders;
  }, [rawOrders, subTab]);

  const verifyPaymentMutation = useMutation({
    mutationFn: (docNumber: string) => verifyB2cPayment(docNumber),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["orders", "B2C"] });
      setPaymentModalOrder(null);
      notifications.show({
        color: "green",
        title: "Payment Verified",
        message: "Order moved to Ready for DO.",
      });
    },
    onError: (err) => notifyApiError(err, "Payment verification failed"),
  });

  const openIssueDoModal = (o: OrderRecord) => {
    setDoModalOrder(o);
  };

  const issueDoMutation = useMutation({
    mutationFn: (val: UnifiedOrderFormValue) => {
      if (!doModalOrder) throw new Error("No order selected.");
      const deliveryMs = val.delivery_date
        ? new Date(`${val.delivery_date}T00:00:00+08:00`).getTime()
        : undefined;
      return issueB2cDo(doModalOrder.doc_number, {
        delivery_date: deliveryMs,
        buyer_details_patch: {
          buyer_name: val.recipient_name,
          contact_name: val.contact_name,
          contact_phone: val.contact_phone,
          delivery_address: val.delivery_address,
          postal_code: val.postal_code,
          chargeable: val.chargeable,
          particulars: val.chargeable === "C" ? val.particulars : "",
          bill_to: val.chargeable === "C" ? val.bill_to : "",
          billing_address: val.chargeable === "C" ? val.billing_address : "",
          payment_terms: val.chargeable === "C" ? val.payment_terms : "",
        },
        items: val.items.map((it) => ({
          sku: it.sku,
          product_name: it.product_name,
          uom: "EA",
          packing: it.packing,
          qty: it.qty,
          unit_price: it.unit_price,
          tax_type: it.tax_type,
          remark: it.remark,
          remarks: it.remarks,
        })),
      });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["orders", "B2C"] });
      setDoModalOrder(null);
      notifications.show({
        color: "green",
        title: "DO Issued",
        message: `Issued ${res.do_number} and sent to Manage Fulfillment.`,
      });
    },
    onError: (err) => notifyApiError(err, "Failed to issue DO"),
  });

  const fetchB2cMonthMutation = useMutation({
    mutationFn: () => {
      if (!fetchMonth) throw new Error("Select a past month.");
      return fetchAndAggregateB2cOrders(fetchMonth);
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["b2c-outputs"] });
      setFetchMonthModalOpen(false);
      notifications.show({
        color: "green",
        title: "Retail Output Created",
        message: `Fetched ${res.record.order_count} delivered orders for ${res.record.output_month}.`,
      });
    },
    onError: (err) => notifyApiError(err, "Fetch failed"),
  });

  const saveInvMutation = useMutation({
    mutationFn: () => {
      if (!invModalRecord) throw new Error("No output record selected.");
      return saveB2cOutputInvoice(invModalRecord.id, {
        invoice_number: invNumber.trim(),
        invoice_amount: invAmount,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["b2c-outputs"] });
      queryClient.invalidateQueries({ queryKey: ["accounting-docs", "invoice"] });
      setInvModalRecord(null);
      notifications.show({
        color: "green",
        title: "Invoice Recorded",
        message: "Million Invoice Number saved for Retail Output.",
      });
    },
    onError: (err) => notifyApiError(err, "Save failed"),
  });

  const refetchOutputMut = useMutation({
    mutationFn: (outputMonth: string) => fetchAndAggregateB2cOrders(outputMonth),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ["b2c-outputs"] });
      notifications.show({
        color: "green",
        title: "Re-Fetched",
        message: `Retail Output totals recalculated for ${res.record.output_month}.`,
      });
    },
    onError: (err) => notifyApiError(err, "Re-Fetch failed"),
  });

  const saveAdsMut = useMutation({
    mutationFn: async () => {
      if (!adsTarget) throw new Error("No output record selected.");
      const payload: Array<{
        id?: string;
        date: string;
        amount: number;
        image_url?: string;
        image_name?: string;
        image_base64?: string;
      }> = [];
      for (const row of adsRows) {
        let imageBase64: string | undefined;
        let imageName = row.image_name;
        if (row.file) {
          imageName = row.file.name;
          imageBase64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ""));
            reader.onerror = () => reject(new Error(`Failed to read ${row.file?.name || "file"}.`));
            reader.readAsDataURL(row.file!);
          });
        }
        payload.push({
          id: row.id,
          date: row.date,
          amount: Number(row.amount) || 0,
          image_url: row.image_url,
          image_name: imageName,
          image_base64: imageBase64,
        });
      }
      return saveB2cOutputAds(adsTarget.id, payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["b2c-outputs"] });
      setAdsTarget(null);
      notifications.show({
        color: "green",
        title: "Ads Record Saved",
        message: "Spend Ads records updated.",
      });
    },
    onError: (err) => notifyApiError(err, "Save Ads Failed"),
  });

  const openOutputSummaryPdf = async (r: B2cOutputRecord) => {
    setPdfModal({
      open: true,
      title: `Retail Output Summary (${r.id}) — ${r.output_month}`,
      url: null,
      loading: true,
    });
    try {
      const url = await buildTiktokOutputPdfBlobUrl({
        id: r.id,
        output_month: r.output_month,
        shop_name: "hsgglobal.sg",
        customer_count: Number(r.customer_count || 0),
        customer_paid_amount: Number(r.total_amount || 0),
        order_count: Number(r.order_count || 0),
        total_qty_ea: Number(r.total_qty_ea || 0),
        do_number: r.id,
        items: (r.items || []).map((it) => ({
          sku: it.sku,
          product_name: it.product_name,
          qty_ea: Number(it.qty_ea || 0),
        })),
      });
      setPdfModal((p) => ({ ...p, url, loading: false }));
    } catch (err) {
      setPdfModal({ open: false, title: "", url: null, loading: false });
      notifyApiError(err, "Could not generate Retail Summary PDF");
    }
  };

  const openOrderPdf = async (order: OrderRecord, type: "OR" | "DO" | "DO_OR" | "GDN") => {
    setPdfModal({
      open: true,
      title: `${type === "DO_OR" ? "DO & OR" : type === "OR" ? "Official Receipt" : type} — ${order.doc_number}`,
      url: null,
      loading: true,
    });
    try {
      const url =
        type === "OR"
          ? await generateB2COrPdfBlobUrl(order)
          : type === "DO_OR"
            ? await generateB2CDoAndOrPdfBlobUrl(order)
            : await generateB2BPdfBlobUrl(order, type);
      setPdfModal((p) => ({ ...p, url, loading: false }));
    } catch (err) {
      setPdfModal({ open: false, title: "", url: null, loading: false });
      notifyApiError(err, "Could not generate PDF");
    }
  };

  const openOutputInvPdf = async (r: B2cOutputRecord) => {
    setPdfModal({
      open: true,
      title: `Retail Tax Invoice (${r.invoice_number || "INV"}) — ${r.output_month}`,
      url: null,
      loading: true,
    });
    try {
      const url = await buildB2COutputInvoicePdfBlobUrl({
        ...r,
        buyer_name: retailSettingsQuery.data?.b2c_buyer_name || "RETAIL CONSUMER",
      });
      setPdfModal((p) => ({ ...p, url, loading: false }));
    } catch (err) {
      setPdfModal({ open: false, title: "", url: null, loading: false });
      notifyApiError(err, "Could not generate Retail Invoice PDF");
    }
  };

  const paymentTxs = useMemo(() => {
    const ref = (paymentModalOrder?.ref_document || {}) as Record<string, unknown>;
    return Array.isArray(ref.payment_transactions)
      ? (ref.payment_transactions as Array<{
          id?: string;
          reference?: string;
          amount?: number;
          paid_at?: number;
          proof_url?: string;
        }>)
      : [];
  }, [paymentModalOrder]);

  return (
    <PageContainer
      title={parentTab === "output" ? "Retail Output" : "Retail Orders"}
      subtitle={
        parentTab === "output"
          ? "Monthly Retail sales summary, payment transaction appendix & Million invoice."
          : "Verify hsgglobal.sg retail payments, issue DOs with stock check, and track fulfillment."
      }
      headerRight={
        <Tabs
          value={parentTab}
          onChange={(v) => setParentTab(v === "output" ? "output" : "orders")}
        >
          <Tabs.List>
            <Tabs.Tab value="orders">Retail Orders</Tabs.Tab>
            <Tabs.Tab value="output">Retail Output</Tabs.Tab>
          </Tabs.List>
        </Tabs>
      }
    >
      {parentTab === "orders" ? (
        <Stack gap="md" flex={1} mih={0}>
          <Group justify="space-between" align="center" wrap="nowrap">
            <Tabs
              value={subTab}
              onChange={(v) => {
                setSubTab((v as typeof subTab) || "Pending");
                setPage(1);
              }}
            >
              <Tabs.List>
                <Tabs.Tab value="Pending">Pending</Tabs.Tab>
                <Tabs.Tab value="In Progress">In Progress</Tabs.Tab>
                <Tabs.Tab value="Complete">Complete</Tabs.Tab>
                <Tabs.Tab value="Cancelled">Cancelled</Tabs.Tab>
                <Tabs.Tab value="All">All</Tabs.Tab>
              </Tabs.List>
            </Tabs>

            <ExpandableSearchInput
              value={search}
              onChange={(e) => {
                setSearch(e.currentTarget.value);
                setPage(1);
              }}
            />
          </Group>

          <DataTable
            loading={ordersQuery.isLoading}
            empty={orders.length === 0}
            emptyText="No retail orders found."
            pagination={{
              page,
              totalPages: ordersQuery.data?.total_pages || 1,
              pageSize,
              onPageChange: setPage,
              onPageSizeChange: setPageSize,
              totalCount: ordersQuery.data?.total ?? orders.length,
              countLabel: "Orders",
            }}
            header={
              <Table.Tr>
                <Table.Th w={180} style={{ whiteSpace: "nowrap" }}>Order / Date</Table.Th>
                <Table.Th w={180} style={{ whiteSpace: "nowrap" }}>Customer Name</Table.Th>
                <Table.Th style={{ whiteSpace: "nowrap" }}>Deliver To</Table.Th>
                <Table.Th w={135} style={{ whiteSpace: "nowrap" }}>Ref Document</Table.Th>
                <Table.Th w={105} ta="right" style={{ whiteSpace: "nowrap" }}>Total</Table.Th>
                <Table.Th w={165} ta="right" style={{ whiteSpace: "nowrap" }}>Action</Table.Th>
              </Table.Tr>
            }
          >
            {orders.map((o) => {
              const ref = (o.ref_document || {}) as Record<string, unknown>;
              const orNo = String(ref.or_number || "-");
              const isVerified = Boolean(ref.payment_verified);
              const hasDo = Boolean(o.ref_document?.do_number);
              const hasGdn = Boolean(o.ref_document?.gdn_number);
              const total = Number(
                (o.final_invoice as Record<string, unknown> | undefined)?.grand_total ?? 0
              );

              return (
                <Table.Tr key={o.doc_number}>
                  <Table.Td>
                    <Text size="xs" fw={500}>
                      {orNo !== "-" ? orNo : o.doc_number}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {formatDateTimeDMY(o.create_date)}
                    </Text>
                  </Table.Td>
                  <Table.Td maw={180}>
                    <Text size="xs" fw={500} truncate="end">
                      {o.buyer_details?.buyer_name || "-"}
                    </Text>
                  </Table.Td>
                  <Table.Td maw={260}>
                    <Text size="xs" c="dimmed" truncate="end">
                      {o.buyer_details?.delivery_address || "-"}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={8} wrap="nowrap">
                      <Anchor
                        component="button"
                        type="button"
                        size="xs"
                        fw={700}
                        c="var(--mantine-color-text)"
                        underline="never"
                        onClick={() => void openOrderPdf(o, "OR")}
                      >
                        OR
                      </Anchor>
                      {hasDo && (
                        <Anchor
                          component="button"
                          type="button"
                          size="xs"
                          fw={700}
                          c="var(--mantine-color-text)"
                          underline="never"
                          onClick={() => void openOrderPdf(o, "DO")}
                        >
                          DO
                        </Anchor>
                      )}
                      {hasGdn && (
                        <Anchor
                          component="button"
                          type="button"
                          size="xs"
                          fw={700}
                          c="var(--mantine-color-text)"
                          underline="never"
                          onClick={() => void openOrderPdf(o, "GDN")}
                        >
                          GDN
                        </Anchor>
                      )}
                    </Group>
                  </Table.Td>
                  <Table.Td ta="right">
                    <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                      ${total.toFixed(2)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Group justify="flex-end" wrap="nowrap">
                      {!hasDo ? (
                        <TableSplitButton
                          label="Issue DO"
                          onClick={() => openIssueDoModal(o)}
                        >
                          <Menu.Item onClick={() => setPaymentModalOrder(o)}>
                            Verify Payment
                          </Menu.Item>
                          <Menu.Item onClick={() => setLogsModalOrder(o)}>
                            Logs
                          </Menu.Item>
                        </TableSplitButton>
                      ) : (
                        <TableSplitButton
                          label="DO + OR"
                          onClick={() => void openOrderPdf(o, "DO_OR")}
                        >
                          <Menu.Item onClick={() => setPaymentModalOrder(o)}>
                            Payment Proofs
                          </Menu.Item>
                          <Menu.Item onClick={() => setLogsModalOrder(o)}>
                            Logs
                          </Menu.Item>
                        </TableSplitButton>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              );
            })}
          </DataTable>
        </Stack>
      ) : (
        <Stack gap="md" flex={1} mih={0}>
          <Group justify="flex-end">
            <Button
              size="xs"
              h={36}
              leftSection={<IconPlus size={14} />}
              onClick={() => setFetchMonthModalOpen(true)}
            >
              Create Summary Output
            </Button>
          </Group>

          {(() => {
            const allOut = outputsQuery.data?.records || [];
            const outLimit = Number(outPageSize) || 15;
            const outTotalPages = Math.max(1, Math.ceil(allOut.length / outLimit));
            const pagedOut = allOut.slice((outPage - 1) * outLimit, outPage * outLimit);

            return (
              <DataTable
                loading={outputsQuery.isLoading}
                empty={allOut.length === 0}
                emptyText='No Retail Output records yet. Click "Create Summary Output" to start.'
                minWidth={1380}
                pagination={{
                  page: outPage,
                  totalPages: outTotalPages,
                  pageSize: outPageSize,
                  onPageChange: setOutPage,
                  onPageSizeChange: (ps) => {
                    setOutPageSize(ps);
                    setOutPage(1);
                  },
                  totalCount: allOut.length,
                  countLabel: "Records",
                }}
                header={
                  <Table.Tr>
                    <Table.Th
                      w={110}
                      style={{
                        position: "sticky",
                        left: 0,
                        zIndex: 4,
                        backgroundColor: "var(--mantine-color-body)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      Ref Document
                    </Table.Th>
                    <Table.Th
                      w={95}
                      style={{
                        position: "sticky",
                        left: 110,
                        zIndex: 4,
                        backgroundColor: "var(--mantine-color-body)",
                        borderRight: "1px solid var(--mantine-color-default-border)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      Month
                    </Table.Th>
                    <Table.Th w={230} style={{ whiteSpace: "nowrap" }}>
                      Shop
                    </Table.Th>
                    <Table.Th w={335} style={{ whiteSpace: "nowrap" }}>
                      Customer Spend
                    </Table.Th>
                    <Table.Th w={135} ta="right" style={{ whiteSpace: "nowrap" }}>
                      Amount Received
                    </Table.Th>
                    <Table.Th w={110} ta="right" style={{ whiteSpace: "nowrap" }}>
                      Cost Goods
                    </Table.Th>
                    <Table.Th w={105} ta="right" style={{ whiteSpace: "nowrap" }}>
                      Spend Ads
                    </Table.Th>
                    <Table.Th w={115} ta="right" style={{ whiteSpace: "nowrap" }}>
                      Gross Profit
                    </Table.Th>
                    <Table.Th
                      w={130}
                      ta="right"
                      style={{
                        position: "sticky",
                        right: 0,
                        zIndex: 4,
                        backgroundColor: "var(--mantine-color-body)",
                        borderLeft: "1px solid var(--mantine-color-default-border)",
                        whiteSpace: "nowrap",
                      }}
                    >
                      Action
                    </Table.Th>
                  </Table.Tr>
                }
              >
                {pagedOut.map((r) => {
                  const hasInv = Boolean(r.invoice_number?.trim());
                  const custPaidAmt = Number(r.total_amount) || 0;
                  const recvAmt = Number(r.invoice_amount) || 0;
                  const costGoodsAmt = Number(r.cost_goods) || 0;
                  const spendAdsAmt = Array.isArray(r.ads_records)
                    ? r.ads_records.reduce((s, a) => s + (Number(a.amount) || 0), 0)
                    : 0;
                  const grossProfit = recvAmt - costGoodsAmt;

                  const prevMonthRow = allOut.find((x) => x.output_month < r.output_month);
                  const prevSales = prevMonthRow ? Number(prevMonthRow.total_amount) || 0 : null;
                  const salesTrend =
                    prevSales === null || prevSales === custPaidAmt
                      ? null
                      : custPaidAmt > prevSales
                        ? "up"
                        : "down";

                  return (
                    <Table.Tr key={r.id}>
                      <Table.Td
                        style={{
                          position: "sticky",
                          left: 0,
                          zIndex: 1,
                          backgroundColor: "var(--mantine-color-body)",
                        }}
                      >
                        <Group gap="xs" wrap="nowrap">
                          <Anchor
                            component="button"
                            type="button"
                            size="xs"
                            fw={700}
                            c="var(--mantine-color-text)"
                            underline="never"
                            onClick={() => void openOutputSummaryPdf(r)}
                          >
                            BO
                          </Anchor>
                          {hasInv && (
                            <Anchor
                              component="button"
                              type="button"
                              size="xs"
                              fw={700}
                              c="var(--mantine-color-text)"
                              underline="never"
                              onClick={() => void openOutputInvPdf(r)}
                            >
                              INV
                            </Anchor>
                          )}
                        </Group>
                      </Table.Td>
                      <Table.Td
                        style={{
                          position: "sticky",
                          left: 110,
                          zIndex: 1,
                          backgroundColor: "var(--mantine-color-body)",
                          borderRight: "1px solid var(--mantine-color-default-border)",
                        }}
                      >
                        <Text size="xs" fw={500} style={{ whiteSpace: "nowrap" }}>
                          {r.output_month}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs" fw={500}>
                          hsgglobal.sg
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Box
                          style={{
                            display: "grid",
                            gridTemplateColumns: "56px 56px 64px 92px 20px",
                            alignItems: "center",
                            gap: 6,
                          }}
                        >
                          <Group gap={4} wrap="nowrap" title="Unique Customers">
                            <IconUsers size={13} stroke={1.7} />
                            <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                              {Number(r.customer_count || 0)}
                            </Text>
                          </Group>
                          <Group gap={4} wrap="nowrap" title="Total Orders">
                            <IconTruck size={13} stroke={1.7} />
                            <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                              {r.order_count}
                            </Text>
                          </Group>
                          <Group gap={4} wrap="nowrap" title="Total Qty">
                            <IconPackage size={13} stroke={1.7} />
                            <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                              {r.total_qty_ea}
                            </Text>
                          </Group>
                          <Group gap={2} wrap="nowrap" title="Total Sales">
                            <IconCurrencyDollar size={13} stroke={1.7} />
                            <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                              {custPaidAmt.toFixed(2)}
                            </Text>
                          </Group>
                          <Box
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            {salesTrend === "up" && (
                              <IconTrendingUp
                                size={14}
                                stroke={2}
                                color="#16a34a"
                                title="Higher than previous month"
                              />
                            )}
                            {salesTrend === "down" && (
                              <IconTrendingDown
                                size={14}
                                stroke={2}
                                color="#dc2626"
                                title="Lower than previous month"
                              />
                            )}
                          </Box>
                        </Box>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                          ${recvAmt.toFixed(2)}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                          ${costGoodsAmt.toFixed(2)}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text size="xs" fw={500} style={{ fontVariantNumeric: "tabular-nums" }}>
                          ${spendAdsAmt.toFixed(2)}
                        </Text>
                      </Table.Td>
                      <Table.Td ta="right">
                        <Text
                          size="xs"
                          fw={500}
                          c={recvAmt > 0 && grossProfit < 0 ? "red.6" : undefined}
                          style={{ fontVariantNumeric: "tabular-nums" }}
                        >
                          {recvAmt > 0
                            ? grossProfit < 0
                              ? `-$${Math.abs(grossProfit).toFixed(2)}`
                              : `$${grossProfit.toFixed(2)}`
                            : ""}
                        </Text>
                      </Table.Td>
                      <Table.Td
                        style={{
                          position: "sticky",
                          right: 0,
                          zIndex: 1,
                          backgroundColor: "var(--mantine-color-body)",
                          borderLeft: "1px solid var(--mantine-color-default-border)",
                        }}
                      >
                        <Group justify="flex-end" wrap="nowrap">
                          <TableSplitButton label="View" onClick={() => setViewItemsRecord(r)}>
                            <Menu.Item
                              onClick={() => {
                                setInvModalRecord(r);
                                setInvNumber(r.invoice_number || "");
                                setInvAmount(Number(r.invoice_amount || r.total_amount || 0));
                              }}
                            >
                              Input Invoice Number
                            </Menu.Item>
                            <Menu.Item
                              onClick={() => {
                                setAdsTarget(r);
                                const existingAds = Array.isArray(r.ads_records)
                                  ? r.ads_records
                                  : [];
                                setAdsRows(
                                  existingAds.length > 0
                                    ? existingAds.map((a) => ({
                                        id:
                                          a.id ||
                                          `AD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
                                        date: a.date || "",
                                        amount: Number(a.amount) || 0,
                                        image_url: a.image_url || "",
                                        image_name: a.image_name || "",
                                        file: null,
                                      }))
                                    : [
                                        {
                                          id: `AD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
                                          date: "",
                                          amount: 0,
                                          image_url: "",
                                          image_name: "",
                                          file: null,
                                        },
                                      ]
                                );
                              }}
                            >
                              Ads Record
                            </Menu.Item>
                            {!hasInv && (
                              <Menu.Item
                                onClick={() => refetchOutputMut.mutate(r.output_month)}
                              >
                                Re-Fetch
                              </Menu.Item>
                            )}
                          </TableSplitButton>
                        </Group>
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </DataTable>
            );
          })()}
        </Stack>
      )}

      {/* Unified Issue DO Form Modal */}
      <UnifiedOrderFormModal
        opened={Boolean(doModalOrder)}
        onClose={() => setDoModalOrder(null)}
        title={`Issue Delivery Order — ${doModalOrder?.doc_number || ""}`}
        submitLabel="Issue DO"
        submitLoading={issueDoMutation.isPending}
        initialValue={doModalInitialValue}
        buyers={unifiedBuyers}
        catalogProducts={unifiedCatalogProducts}
        onSubmit={(val) => issueDoMutation.mutate(val)}
      />

      {/* Logs Modal */}
      <Modal
        opened={Boolean(logsModalOrder)}
        onClose={() => setLogsModalOrder(null)}
        title={`Order Logs — ${logsModalOrder?.doc_number || ""}`}
        size="md"
        centered
      >
        {logsModalOrder && (
          <Stack gap="sm">
            <ScrollArea mah={340}>
              <Stack gap="xs">
                {(Array.isArray(logsModalOrder.logs) ? logsModalOrder.logs : []).map(
                  (log, idx) => (
                    <Box
                      key={idx}
                      p="xs"
                      style={{
                        borderBottom: "1px solid var(--mantine-color-default-border)",
                      }}
                    >
                      <Group justify="space-between" mb={2}>
                        <Text size="xs" fw={600}>
                          {String(log.action || "-")}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {log.timestamp
                            ? new Date(Number(log.timestamp)).toLocaleString("en-SG")
                            : ""}
                        </Text>
                      </Group>
                      <Text size="xs" c="dimmed">
                        By: {String(log.actionBy || "-")}
                        {log.remark ? ` · ${String(log.remark)}` : ""}
                      </Text>
                    </Box>
                  )
                )}
              </Stack>
            </ScrollArea>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setLogsModalOrder(null)}>
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Verify Payment Modal */}
      <Modal
        opened={Boolean(paymentModalOrder)}
        onClose={() => setPaymentModalOrder(null)}
        title={`Payment Transactions — ${paymentModalOrder?.doc_number || ""}`}
        size="lg"
        centered
      >
        {paymentModalOrder && (
          <Stack gap="md">
            <Text size="xs" c="dimmed">
              Customer: <strong>{paymentModalOrder.buyer_details?.buyer_name}</strong> · Total:{" "}
              <strong>
                $
                {Number(
                  (paymentModalOrder.final_invoice as Record<string, unknown> | undefined)
                    ?.grand_total ?? 0
                ).toFixed(2)}
              </strong>
            </Text>

            <ScrollArea mah={360}>
              <Stack gap="sm">
                {paymentTxs.map((tx, idx) => (
                  <Box
                    key={tx.id || idx}
                    p="sm"
                    style={{
                      border: "1px solid var(--mantine-color-default-border)",
                      borderRadius: "var(--mantine-radius-default)",
                    }}
                  >
                    <Group justify="space-between" mb={6}>
                      <Text size="xs" fw={600}>
                        Transaction #{idx + 1}: {tx.reference || "-"}
                      </Text>
                      <Text size="xs" fw={700}>
                        ${Number(tx.amount || 0).toFixed(2)} ·{" "}
                        {tx.paid_at ? new Date(tx.paid_at).toLocaleString("en-SG") : ""}
                      </Text>
                    </Group>
                    {tx.proof_url && (
                      <Image src={tx.proof_url} mah={220} fit="contain" radius="sm" />
                    )}
                  </Box>
                ))}
                {paymentTxs.length === 0 && (
                  <Center py="md">
                    <Text size="xs" c="dimmed">
                      No payment transactions attached.
                    </Text>
                  </Center>
                )}
              </Stack>
            </ScrollArea>

            <Group justify="flex-end" gap="xs">
              <Button variant="default" onClick={() => setPaymentModalOrder(null)}>
                Close
              </Button>
              {!((paymentModalOrder.ref_document as Record<string, unknown> | undefined)
                ?.payment_verified) && (
                <Button
                  loading={verifyPaymentMutation.isPending}
                  onClick={() => verifyPaymentMutation.mutate(paymentModalOrder.doc_number)}
                >
                  Approve & Verify Payment
                </Button>
              )}
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Create B2C Output Month Modal */}
      <Modal
        opened={fetchMonthModalOpen}
        onClose={() => setFetchMonthModalOpen(false)}
        title="Create Monthly Retail Output"
        size="sm"
        centered
      >
        <Stack gap="md">
          <Text size="xs" c="dimmed">
            Consolidates all Delivered Retail orders for a past month into one summary. Stock is not deducted again (already deducted by GDN).
          </Text>
          <Select
            label="Select Past Month"
            data={buildPastMonthOptions(24)}
            value={fetchMonth}
            onChange={setFetchMonth}
            searchable
          />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setFetchMonthModalOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={fetchB2cMonthMutation.isPending}
              disabled={!fetchMonth}
              onClick={() => fetchB2cMonthMutation.mutate()}
            >
              Fetch Delivered Orders
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* Input Million Invoice Number Modal */}
      <Modal
        opened={Boolean(invModalRecord)}
        onClose={() => setInvModalRecord(null)}
        title={`Input Million Invoice — ${invModalRecord?.output_month || ""}`}
        size="sm"
        centered
      >
        <Stack gap="md">
          <TextInput
            label="Million Invoice Number"
            required
            value={invNumber}
            onChange={(e) => setInvNumber(e.currentTarget.value)}
          />
          <NumberInput
            label="Invoice Amount ($)"
            min={0}
            decimalScale={2}
            value={invAmount}
            onChange={(v) => setInvAmount(Number(v || 0))}
          />
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={() => setInvModalRecord(null)}>
              Cancel
            </Button>
            <Button
              loading={saveInvMutation.isPending}
              disabled={!invNumber.trim()}
              onClick={() => saveInvMutation.mutate()}
            >
              Save Invoice
            </Button>
          </Group>
        </Stack>
      </Modal>

      {/* View Items Modal */}
      <Modal
        opened={Boolean(viewItemsRecord)}
        onClose={() => setViewItemsRecord(null)}
        title={`Summary Items — hsgglobal.sg (${viewItemsRecord?.output_month || ""})`}
        size="lg"
        centered
      >
        {viewItemsRecord && (
          <Stack gap="sm">
            <ScrollArea h={320} offsetScrollbars>
              <Table striped verticalSpacing="xs">
                <Table.Thead bg="var(--mantine-color-body)">
                  <Table.Tr>
                    <Table.Th w={130}>SKU</Table.Th>
                    <Table.Th>Product Name</Table.Th>
                    <Table.Th w={95} ta="right" pr="md">
                      Qty
                    </Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {(viewItemsRecord.items || []).map((it) => (
                    <Table.Tr key={it.sku}>
                      <Table.Td>
                        <Text size="xs" ff="monospace">
                          {it.sku}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="xs">{it.product_name}</Text>
                      </Table.Td>
                      <Table.Td ta="right" pr="md">
                        <Text size="xs" style={{ fontVariantNumeric: "tabular-nums" }}>
                          {it.qty_ea}
                        </Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </ScrollArea>
            <Divider />
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                Total Orders: {viewItemsRecord.order_count} | Total Qty: {viewItemsRecord.total_qty_ea}
              </Text>
              <Button variant="default" onClick={() => setViewItemsRecord(null)}>
                Close
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Ads Record Modal */}
      <Modal
        opened={Boolean(adsTarget)}
        onClose={() => setAdsTarget(null)}
        title={`Ads Record — hsgglobal.sg (${adsTarget?.output_month || ""})`}
        size="xl"
        centered
      >
        <Stack gap="sm">
          <ScrollArea mah={360}>
            <Stack gap="xs">
              {adsRows.map((row, idx) => (
                <Group key={row.id || idx} align="flex-end" gap="xs" wrap="nowrap">
                  <TextInput
                    label={idx === 0 ? "Date" : undefined}
                    type="date"
                    size="xs"
                    w={145}
                    value={row.date}
                    onChange={(e) => {
                      const val = e.currentTarget.value;
                      setAdsRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, date: val } : x))
                      );
                    }}
                  />
                  <FileInput
                    label={idx === 0 ? "Receipt Image" : undefined}
                    size="xs"
                    flex={1}
                    placeholder={row.image_name || (row.image_url ? "Uploaded" : "Upload image...")}
                    accept="image/*,.pdf"
                    value={row.file}
                    onChange={(file) => {
                      setAdsRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, file } : x))
                      );
                    }}
                  />
                  {row.image_url && !row.file && (
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => window.open(row.image_url, "_blank")}
                    >
                      View
                    </Button>
                  )}
                  <NumberInput
                    label={idx === 0 ? "Amount Paid ($)" : undefined}
                    size="xs"
                    w={125}
                    min={0}
                    decimalScale={2}
                    value={row.amount}
                    onChange={(val) => {
                      const num = Number(val) || 0;
                      setAdsRows((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, amount: num } : x))
                      );
                    }}
                  />
                  <Button
                    size="xs"
                    variant="default"
                    onClick={() =>
                      setAdsRows((prev) => prev.filter((_, i) => i !== idx))
                    }
                  >
                    Remove
                  </Button>
                </Group>
              ))}
            </Stack>
          </ScrollArea>

          <Group justify="space-between" mt="xs">
            <Button
              size="xs"
              variant="default"
              leftSection={<IconPlus size={14} />}
              onClick={() =>
                setAdsRows((prev) => [
                  ...prev,
                  {
                    id: `AD-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
                    date: "",
                    amount: 0,
                    image_url: "",
                    image_name: "",
                    file: null,
                  },
                ])
              }
            >
              Add Ads Record
            </Button>
            <Text size="sm" fw={600} style={{ fontVariantNumeric: "tabular-nums" }}>
              Total Spend Ads: $
              {adsRows.reduce((s, r) => s + (Number(r.amount) || 0), 0).toFixed(2)}
            </Text>
          </Group>

          <Group justify="flex-end" mt="xs">
            <Button variant="default" onClick={() => setAdsTarget(null)}>
              Cancel
            </Button>
            <Button
              leftSection={<IconCheck size={14} />}
              loading={saveAdsMut.isPending}
              onClick={() => saveAdsMut.mutate()}
            >
              Save Ads Record
            </Button>
          </Group>
        </Stack>
      </Modal>

      <PdfModule
        opened={pdfModal.open}
        onClose={() => {
          if (pdfModal.url) URL.revokeObjectURL(pdfModal.url);
          setPdfModal({ open: false, title: "", url: null, loading: false });
        }}
        title={pdfModal.title}
        pdfUrl={pdfModal.url}
        loading={pdfModal.loading}
      />
    </PageContainer>
  );
}

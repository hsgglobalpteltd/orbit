import { useEffect, useMemo, useState } from "react";
import {
  ActionIcon,
  Box,
  Button,
  Center,
  Group,
  Paper,
  ScrollArea,
  Stack,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import { IconPrinter, IconSearch } from "@tabler/icons-react";
import { PdfModule } from "../../../shared/components/PdfModule";
import { PageContainer as PageShell } from "../../../shared/components/PageContainer";
import type { PortalPriceItem, PortalProduct, VerifiedBuyerSession } from "../api";
import {
  buildPriceListingPdfBlobUrl,
  generateCatalogProductPdfBlobUrl,
} from "../../../shared/lib/pdfGenerator";
import type { CatalogProductRecord } from "../../../Panel/src/lib/api";

function formatPacking(packSize?: string, uom?: string): string {
  const rawPack = String(packSize || "").trim();
  const cleanUom = String(uom || "CTN").trim().toUpperCase() || "CTN";
  if (!rawPack) return cleanUom;
  if (/ea\s*\/\s*ctn/i.test(rawPack)) return rawPack.toUpperCase().replace(/\s+/g, "");
  const numMatch = rawPack.match(/^(\d+(?:\.\d+)?)$/);
  if (numMatch) {
    return `${numMatch[1]}EA/${cleanUom}`;
  }
  return rawPack;
}

function computeBuyerMargin(
  rsp: number | null | undefined,
  buyerPrice: number | null | undefined
): { text: string; positive: boolean | null } {
  const r = rsp != null ? Number(rsp) : 0;
  const bp = buyerPrice != null ? Number(buyerPrice) : 0;
  if (r <= 0 || bp <= 0) return { text: "-", positive: null };
  const gain = r - bp;
  const pct = Math.round(((r - bp) / r) * 100);
  return {
    text: `${gain >= 0 ? "+" : "-"}$${Math.abs(gain).toFixed(2)} (${pct}%)`,
    positive: gain >= 0,
  };
}

export function ListingPricePage({
  session,
  products,
  isMobile,
}: {
  session: VerifiedBuyerSession;
  products: PortalProduct[];
  isMobile: boolean;
}) {
  const [search, setSearch] = useState("");
  const [pdfViewer, setPdfViewer] = useState<{
    title: string;
    url: string;
  } | null>(null);
  const [printingPdf, setPrintingPdf] = useState(false);

  const items = session.price_items || [];
  const productBySku = useMemo(() => {
    const map = new Map<string, PortalProduct>();
    for (const p of products) {
      map.set(p.sku.trim().toUpperCase(), p);
    }
    return map;
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? items.filter(
          (i) =>
            (i.sku || "").toLowerCase().includes(q) ||
            (i.buyer_sku || "").toLowerCase().includes(q) ||
            (i.product_name || "").toLowerCase().includes(q)
        )
      : [...items];
    return list.sort((a, b) => {
      const brandA = (
        productBySku.get(a.sku.trim().toUpperCase())?.brand || ""
      )
        .trim()
        .toUpperCase();
      const brandB = (
        productBySku.get(b.sku.trim().toUpperCase())?.brand || ""
      )
        .trim()
        .toUpperCase();
      const brandCmp = brandA.localeCompare(brandB);
      if (brandCmp !== 0) return brandCmp;
      return (a.product_name || a.sku || "").localeCompare(
        b.product_name || b.sku || ""
      );
    });
  }, [items, search, productBySku]);

  const closePdfViewer = () => {
    if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
    setPdfViewer(null);
  };

  const handlePrintPriceListing = async () => {
    setPrintingPdf(true);
    try {
      if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
      const url = await buildPriceListingPdfBlobUrl({
        sheetName: session.buyer.buyer_name,
        items: filtered,
      });
      setPdfViewer({
        title: search.trim()
          ? `Price Listing — "${search.trim()}"`
          : `Price Listing — ${session.buyer.buyer_name}`,
        url,
      });
    } finally {
      setPrintingPdf(false);
    }
  };

  const handleOpenProductSpec = async (item: PortalPriceItem) => {
    const matched = productBySku.get(item.sku.trim().toUpperCase());
    const product: PortalProduct = matched || {
      id: item.sku,
      sku: item.sku,
      product_name: item.product_name,
      brand: "-",
      category: "-",
      uom: item.uom || "CTN",
      pack_size: item.pack_size || "",
      single_barcode: "-",
      carton_barcode: "-",
      image_url: "",
      description: "",
      shelf_life: "",
      storage_condition: "",
    };
    const brandKey = (product.brand || "").trim().toUpperCase();
    const sameBrandProducts =
      brandKey && brandKey !== "-"
        ? items
            .filter((li) => {
              const liSku = li.sku.trim().toUpperCase();
              if (liSku === product.sku.trim().toUpperCase()) return false;
              const liBrand = (
                productBySku.get(liSku)?.brand || ""
              )
                .trim()
                .toUpperCase();
              return liBrand === brandKey;
            })
            .map((li) => {
              const cat = productBySku.get(li.sku.trim().toUpperCase());
              return (
                cat || {
                  id: li.sku,
                  sku: li.sku,
                  product_name: li.product_name,
                  brand: product.brand,
                  category: "-",
                  uom: li.uom || "CTN",
                  pack_size: li.pack_size || "",
                  single_barcode: "-",
                  carton_barcode: "-",
                  image_url: "",
                  description: "",
                  shelf_life: "",
                  storage_condition: "",
                }
              );
            })
        : [];
    if (pdfViewer?.url) URL.revokeObjectURL(pdfViewer.url);
    const url = await generateCatalogProductPdfBlobUrl({
      product: product as unknown as CatalogProductRecord,
      sameBrandProducts: sameBrandProducts as unknown as CatalogProductRecord[],
    });
    setPdfViewer({
      title: `Product Spec — ${product.product_name || product.sku}`,
      url,
    });
  };

  return (
    <>
    <Paper
      withBorder
      h="100%"
      className="p11-page-shell"
      style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
    >
      <Group
        px="md"
        py="sm"
        justify="space-between"
        wrap="wrap"
        gap="sm"
        style={{
          borderBottom: "1px solid var(--mantine-color-default-border)",
        }}
      >
        <Box>
          <Text size="md" fw={700}>
            Listing Price
          </Text>
          <Text size="xs" c="dimmed">
            {`${session.buyer.buyer_name} — Contract Price Sheet`}
          </Text>
        </Box>

        <Group gap="xs" wrap="wrap" w={isMobile ? "100%" : "auto"}>
          <TextInput
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            placeholder="Search SKU, Stock Code, or product..."
            leftSection={<IconSearch size={16} stroke={1.6} />}
            flex={isMobile ? 1 : undefined}
            w={isMobile ? undefined : 260}
          />
          <Button
            variant="default"
            leftSection={<IconPrinter size={15} stroke={1.6} />}
            loading={printingPdf}
            disabled={filtered.length === 0}
            onClick={() => void handlePrintPriceListing()}
          >
            Print Price Listing
          </Button>
        </Group>
      </Group>

      <Stack flex={1} mih={0} p="md" gap="md">
        {filtered.length === 0 ? (
          <Paper withBorder radius="md" flex={1} mih={220}>
            <Center h="100%">
              <Text size="sm" c="dimmed">
                No contracted listing prices available for this account.
              </Text>
            </Center>
          </Paper>
        ) : isMobile ? (
          <ScrollArea flex={1}>
            <div className="divide-y divide-slate-200">
              {filtered.map((item) => {
                const eaPrice = item.promo_price ?? item.buyer_price;
                const margin = computeBuyerMargin(item.market_price, eaPrice);
                return (
                  <div key={item.sku} className="py-2.5 flex flex-col gap-1">
                    <Text size="sm" fw={600}>
                      {(item.product_name || "-").toUpperCase()}
                    </Text>
                    <Text size="xs" c="dimmed">
                      SKU: {item.sku}
                      {item.buyer_sku ? ` | Stock Code: ${item.buyer_sku}` : ""}{" "}
                      | {formatPacking(item.pack_size, item.uom)}
                    </Text>
                    <Group justify="space-between" align="center">
                      <Group gap="md">
                        <Text size="xs" fw={600}>
                          {eaPrice != null ? `$${Number(eaPrice).toFixed(2)}` : "-"}
                          {eaPrice != null && (
                            <Text span size="11px" c="dimmed" fw={400}>
                              EA
                            </Text>
                          )}
                        </Text>
                        <Text
                          size="xs"
                          c={
                            margin.positive === true
                              ? "teal"
                              : margin.positive === false
                              ? "red"
                              : "dimmed"
                          }
                        >
                          {margin.text}
                        </Text>
                        <Text size="xs" fw={600}>
                          RSP:{" "}
                          {item.market_price != null
                            ? `$${Number(item.market_price).toFixed(2)}`
                            : "-"}
                        </Text>
                      </Group>
                      <Button
                        size="compact-xs"
                        variant="default"
                        onClick={() => void handleOpenProductSpec(item)}
                      >
                        Details
                      </Button>
                    </Group>
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        ) : (
          <Paper
            withBorder
            radius="md"
            flex={1}
            mih={0}
            style={{
              display: "flex",
              flexDirection: "column",
              overflow: "hidden",
            }}
          >
            <Table style={{ tableLayout: "fixed", width: "100%" }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th w={115}>SKU</Table.Th>
                  <Table.Th w={115}>Stock Code</Table.Th>
                  <Table.Th>Product Name</Table.Th>
                  <Table.Th w={115}>Packing</Table.Th>
                  <Table.Th w={105} ta="right">
                    Price
                  </Table.Th>
                  <Table.Th w={135} ta="right">
                    Margin
                  </Table.Th>
                  <Table.Th w={95} ta="right">
                    RSP
                  </Table.Th>
                  <Table.Th w={110} ta="right" pr={20}>
                    Action
                  </Table.Th>
                </Table.Tr>
              </Table.Thead>
            </Table>

            <ScrollArea flex={1}>
              <Table
                striped
                highlightOnHover
                style={{ tableLayout: "fixed", width: "100%" }}
              >
                <Table.Tbody>
                  {filtered.map((item) => {
                    const activeEa = item.promo_price ?? item.buyer_price;
                    const margin = computeBuyerMargin(
                      item.market_price,
                      activeEa
                    );
                    return (
                      <Table.Tr key={item.sku}>
                        <Table.Td w={115}>
                          <Text size="xs" fw={600} truncate>
                            {item.sku}
                          </Text>
                        </Table.Td>
                        <Table.Td w={115}>
                          <Text size="xs" c="dimmed" truncate>
                            {item.buyer_sku || "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td>
                          <Text size="xs" truncate>
                            {(item.product_name || "-").toUpperCase()}
                          </Text>
                        </Table.Td>
                        <Table.Td w={115}>
                          <Text size="xs">
                            {formatPacking(item.pack_size, item.uom)}
                          </Text>
                        </Table.Td>
                        <Table.Td w={105} ta="right">
                          <Text size="xs" fw={600}>
                            {activeEa != null
                              ? `$${Number(activeEa).toFixed(2)}`
                              : "-"}
                            {activeEa != null && (
                              <Text span size="11px" c="dimmed" fw={400}>
                                EA
                              </Text>
                            )}
                          </Text>
                        </Table.Td>
                        <Table.Td w={135} ta="right">
                          <Text
                            size="xs"
                            fw={600}
                            c={
                              margin.positive === true
                                ? "teal"
                                : margin.positive === false
                                ? "red"
                                : "dimmed"
                            }
                          >
                            {margin.text}
                          </Text>
                        </Table.Td>
                        <Table.Td w={95} ta="right">
                          <Text size="xs" fw={600}>
                            {item.market_price != null
                              ? `$${Number(item.market_price).toFixed(2)}`
                              : "-"}
                          </Text>
                        </Table.Td>
                        <Table.Td w={110} ta="right" pr={20}>
                          <Button
                            size="xs"
                            variant="default"
                            onClick={() => void handleOpenProductSpec(item)}
                          >
                            Details
                          </Button>
                        </Table.Td>
                      </Table.Tr>
                    );
                  })}
                </Table.Tbody>
              </Table>
            </ScrollArea>
          </Paper>
        )}
      </Stack>
    </Paper>

    <PdfModule
      opened={Boolean(pdfViewer)}
      onClose={closePdfViewer}
      title={pdfViewer?.title || "Document"}
      pdfUrl={pdfViewer?.url}
      fullScreen={isMobile}
    />
    </>
  );
}


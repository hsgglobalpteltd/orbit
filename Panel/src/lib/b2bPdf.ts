import jsPDF from "jspdf";
import autoTable, { applyPlugin } from "jspdf-autotable";
import html2canvas from "html2canvas";
import QRCode from "qrcode";
import {
  uploadOrderDoImage,
  uploadNonSalesDoSnapshot,
  type BuyerAddressRecord,
  type OrderNonSalesRecord,
  BuyerChainRecord,
  BuyerPriceSheetItemRecord,
  BuyerRecord,
  CatalogProductRecord,
  OrderLineItem,
  OrderRecord,
  ReturnOrderRecord,
  SupplierAddressRecord,
  SupplierBrandRecord,
  SupplierRecord,
} from "./api";

try {
  applyPlugin(jsPDF);
} catch {
  // Ignored if already applied
}

let cachedOfficialLogoDataUrl: string | null = null;

async function getOfficialLogoDataUrl(): Promise<string> {
  if (cachedOfficialLogoDataUrl) return cachedOfficialLogoDataUrl;
  const res = await fetch("/logo-official.png");
  if (!res.ok) {
    throw new Error("Could not load official logo.");
  }
  const blob = await res.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Failed to read official logo."));
    reader.readAsDataURL(blob);
  });
  cachedOfficialLogoDataUrl = dataUrl;
  return dataUrl;
}

export type B2BDocType = "PO" | "DO" | "GDN" | "INV";
export type ReturnDocType = "RTV" | "GRTN" | "CN";

export function formatDateDMY(epochMs: number): string {
  const d = new Date(epochMs);
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

const DOC_TITLES: Record<B2BDocType, string> = {
  PO: "PURCHASE ORDER",
  DO: "DELIVERY ORDER",
  GDN: "GOODS DELIVERY NOTE",
  INV: "TAX INVOICE",
};

const CODE39_MAP: Record<string, string> = {
  "0": "nnnwwnwnn",
  "1": "wnnwnnnnw",
  "2": "nnwwnnnnw",
  "3": "wnwwnnnnn",
  "4": "nnnwwnnnw",
  "5": "wnnwwnnnn",
  "6": "nnwwwnnnn",
  "7": "nnnwnnwnw",
  "8": "wnnwnnwnn",
  "9": "nnwwnnwnn",
  A: "wnnnnwnnw",
  B: "nnwnnwnnw",
  C: "wnwnnwnnn",
  D: "nnnnwwnnw",
  E: "wnnnwwnnn",
  F: "nnwnwwnnn",
  G: "nnnnnwwnw",
  H: "wnnnnwwnn",
  I: "nnwnnwwnn",
  J: "nnnnwwwnn",
  K: "wnnnnnnww",
  L: "nnwnnnnww",
  M: "wnwnnnnwn",
  N: "nnnnwnnww",
  O: "wnnnwnnwn",
  P: "nnwnwnnwn",
  Q: "nnnnnnwww",
  R: "wnnnnnwwn",
  S: "nnwnnnwwn",
  T: "nnnnwnwwn",
  U: "wwnnnnnnw",
  V: "nwwnnnnnw",
  W: "wwwnnnnnn",
  X: "nwnnwnnnw",
  Y: "wwnnwnnnn",
  Z: "nwwnwnnnn",
  "-": "nwnnnnwnw",
  ".": "wwnnnnwnn",
  " ": "nwwnnnwnn",
  $: "nwnwnwnnn",
  "/": "nwnwnnnwn",
  "+": "nwnnnwnwn",
  "%": "nnnwnwnwn",
  "*": "nwnnwnwnn",
};

function drawCode39Barcode(
  doc: jsPDF,
  value: string,
  x: number,
  y: number,
  maxWidth: number,
  height: number
): void {
  const sanitized = value
    .toUpperCase()
    .split("")
    .filter((ch) => ch !== "*" && ch in CODE39_MAP)
    .join("");
  const encoded = `*${sanitized}*`;

  const narrow = 1;
  const wide = 2.5;
  let totalUnits = 0;

  for (let i = 0; i < encoded.length; i++) {
    const pattern = CODE39_MAP[encoded[i]];
    for (const unit of pattern) {
      totalUnits += unit === "w" ? wide : narrow;
    }
    if (i < encoded.length - 1) totalUnits += narrow;
  }

  const unitWidth = Math.min(0.32, maxWidth / totalUnits);
  const barcodeWidth = totalUnits * unitWidth;
  let cursorX = x + (maxWidth - barcodeWidth) / 2;

  doc.setFillColor(0, 0, 0);
  for (let i = 0; i < encoded.length; i++) {
    const pattern = CODE39_MAP[encoded[i]];
    for (let j = 0; j < pattern.length; j++) {
      const w = (pattern[j] === "w" ? wide : narrow) * unitWidth;
      if (j % 2 === 0) {
        doc.rect(cursorX, y, w, height, "F");
      }
      cursorX += w;
    }
    cursorX += narrow * unitWidth;
  }
}

function formatDateTimeDMYForPdf(ms?: number | null): string {
  if (!ms) return "-";
  const d = new Date(Number(ms));
  if (Number.isNaN(d.getTime())) return "-";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

function getFulfillmentMetaRow(
  fulfillmentType?: string,
  appointmentAt?: number | null
): [string, string] | null {
  if (fulfillmentType === "Urgent") {
    return ["Urgent", formatDateDMY(Date.now())];
  }
  if (fulfillmentType === "Appointment" && appointmentAt) {
    return ["Appointment", formatDateTimeDMYForPdf(appointmentAt)];
  }
  return null;
}

function getDocumentNumber(order: OrderRecord, docType: B2BDocType): string {
  if (docType === "DO") return order.ref_document?.do_number || order.po_number;
  if (docType === "GDN") return order.ref_document?.gdn_number || order.po_number;
  if (docType === "INV") return order.ref_document?.inv_number || order.po_number;
  return order.po_number;
}

function drawPdfHeader(
  doc: jsPDF,
  order: OrderRecord,
  docType: B2BDocType,
  logoDataUrl: string,
  titleOverride?: string,
  isReturn?: boolean
): number {
  const pageWidth = 210;
  const margin = 14;

  // Top-Left: Official HSG Global Logo + Company Details
  const logoW = 36;
  const logoH = 20;
  doc.addImage(logoDataUrl, "PNG", margin, 10, logoW, logoH);

  const textX = margin + logoW + 6;
  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(20, 20, 20);
  const companyTitle = "HSG GLOBAL PTE LTD";
  doc.text(companyTitle, textX, 15.5);

  const titleWidth = doc.getTextWidth(`${companyTitle} `);
  doc.setFont("courier", "normal");
  doc.setFontSize(6);
  doc.text("(201627632D)", textX + titleWidth, 15.5);

  doc.setFontSize(7.5);
  doc.text("NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461", textX, 20.5);
  doc.text("TEL: +65 8089 2248 | EMAIL: sales@hsg-global.com", textX, 25);

  // Top-Right: Bordered Document Type Box
  const docTitle = titleOverride || DOC_TITLES[docType];
  const boxW = 54;
  const boxH = 12;
  const boxX = pageWidth - margin - boxW;
  const boxY = 12;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(boxX, boxY, boxW, boxH);

  doc.setFont("courier", "bold");
  doc.setFontSize(docTitle.length >= 16 ? 8.5 : docType === "GDN" ? 9 : 10.5);
  doc.setTextColor(0, 0, 0);
  doc.text(docTitle, boxX + boxW / 2, boxY + 7.5, { align: "center" });

  // Divider line under company branding
  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 34, pageWidth - margin, 34);

  // Section 2: Billing / Deliver To (Left) & Document Details (Right)
  const sectionStartY = 40;
  let leftBottomY = sectionStartY + 18;

  if (docType === "INV") {
    const legalBuyerName =
      order.buyer_details?.buyer_name?.trim() || order.buyer_details?.chain_name || "-";
    const billingAddress = order.buyer_details?.billing_address?.trim() || "-";
    const chainName =
      order.buyer_details?.chain_name?.trim() || order.buyer_details?.buyer_name || "-";
    const locationName = order.buyer_details?.location_name?.trim() || "";

    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(0, 0, 0);
    doc.text("BILLING TO :", margin, sectionStartY);
    const buyerLines = doc.splitTextToSize(legalBuyerName.toUpperCase(), 92) as string[];
    doc.text(buyerLines, margin, sectionStartY + 4.5);

    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    const billingY = sectionStartY + 4.5 + buyerLines.length * 4;
    const billingLines = doc.splitTextToSize(billingAddress.toUpperCase(), 92) as string[];
    doc.text(billingLines, margin, billingY);

    const deliverHeaderY = billingY + billingLines.length * 4 + 3;
    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    doc.text(isReturn ? "COLLECT LOCATION :" : "GOODS DELIVER TO :", margin, deliverHeaderY);
    const deliverHeading = locationName ? `${chainName} (${locationName})` : chainName;
    const deliverLines = doc.splitTextToSize(deliverHeading.toUpperCase(), 92) as string[];
    doc.text(deliverLines, margin, deliverHeaderY + 4.5);
    leftBottomY = deliverHeaderY + 4.5 + deliverLines.length * 4 + 4;
  } else {
    const chainName =
      order.buyer_details?.chain_name?.trim() || order.buyer_details?.buyer_name || "-";
    const locationName = order.buyer_details?.location_name?.trim() || "";
    const deliveryAddress = order.buyer_details?.delivery_address?.trim() || "-";
    const postalCode = order.buyer_details?.postal_code?.trim() || "";

    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(0, 0, 0);
    doc.text(isReturn ? "COLLECT LOCATION:" : "DELIVER TO:", margin, sectionStartY);

    let cursorY = sectionStartY + 4.5;
    const chainLines = doc.splitTextToSize(chainName.toUpperCase(), 88) as string[];
    doc.text(chainLines, margin, cursorY);
    cursorY += chainLines.length * 4;

    if (locationName) {
      const locLines = doc.splitTextToSize(locationName.toUpperCase(), 88) as string[];
      doc.text(locLines, margin, cursorY);
      cursorY += locLines.length * 4;
    }

    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    const addrLines = doc.splitTextToSize(deliveryAddress.toUpperCase(), 88) as string[];
    doc.text(addrLines, margin, cursorY + 0.5);
    const nextAddrY = cursorY + 0.5 + addrLines.length * 4;
    if (postalCode && !deliveryAddress.includes(postalCode)) {
      doc.text(`SINGAPORE SG ${postalCode}`, margin, nextAddrY);
      leftBottomY = nextAddrY + 8;
    } else {
      leftBottomY = nextAddrY + 4;
    }
  }

  // Right Metadata Block (No Status in any document)
  const metaX = 118;
  const valX = 154;
  const rows: Array<[string, string]> = [];

  if (isReturn) {
    if (docType === "INV") {
      rows.push(["CN Number       :", order.ref_document?.inv_number || "-"]);
      rows.push([
        "CN Date         :",
        order.final_invoice?.inv_date ? formatDateDMY(order.final_invoice.inv_date) : "-",
      ]);
      rows.push(["RTV Reference   :", order.po_number]);
      rows.push(["GRTN Reference  :", order.ref_document?.gdn_number || "-"]);
      rows.push(["Collection Date :", formatDateDMY(order.delivery_date)]);
    } else if (docType === "GDN") {
      rows.push(["GRTN Number     :", order.ref_document?.gdn_number || "-"]);
      rows.push(["Collection Date :", formatDateDMY(order.delivery_date)]);
      rows.push(["RTV Reference   :", order.po_number]);
    } else {
      rows.push(["RTV Number      :", order.po_number]);
      rows.push(["RTV Date        :", formatDateDMY(order.create_date)]);
      rows.push(["Collection Date :", formatDateDMY(order.delivery_date)]);
    }
  } else if (docType === "INV") {
    const hasGdn = Boolean(order.ref_document?.gdn_number) || (order.order_items?.gdn_items?.length || 0) > 0;
    const invDeliveredDate =
      hasGdn && order.pod_details?.delivered_at
        ? formatDateDMY(order.pod_details.delivered_at)
        : order.ref_document?.do_date
        ? formatDateDMY(order.ref_document.do_date)
        : formatDateDMY(order.delivery_date);

    const termsDays = Number(
      (order.buyer_details as Record<string, unknown> | undefined)
        ?.payment_terms_days ?? 30
    );

    rows.push(["Invoice Number :", order.ref_document?.inv_number || "-"]);
    rows.push(["Invoice Date   :", order.final_invoice?.inv_date ? formatDateDMY(order.final_invoice.inv_date) : "-"]);
    rows.push(["P/O Reference  :", order.po_number]);
    rows.push(["D/O Reference  :", order.ref_document?.do_number || "-"]);
    rows.push(["Delivered Date :", invDeliveredDate]);
    rows.push(["Payment Terms  :", `${termsDays} Days`]);
  } else if (docType === "GDN") {
    const gdnDeliveredDate = order.pod_details?.delivered_at
      ? formatDateDMY(order.pod_details.delivered_at)
      : formatDateDMY(order.delivery_date);

    rows.push(["GRN Number     :", order.ref_document?.gdn_number || "-"]);
    rows.push(["Delivered Date :", gdnDeliveredDate]);
    rows.push(["P/O Reference  :", order.po_number]);
    rows.push(["D/O Reference  :", order.ref_document?.do_number || "-"]);
  } else if (docType === "DO") {
    const doCreateDate = order.ref_document?.do_date
      ? formatDateDMY(order.ref_document.do_date)
      : formatDateDMY(order.create_date);

    rows.push(["D/O Number     :", order.ref_document?.do_number || "-"]);
    rows.push(["D/O Create Date:", doCreateDate]);
    rows.push(["P/O Reference  :", order.po_number]);
    rows.push(["Deliver Goods  :", formatDateDMY(order.delivery_date)]);
    const extraMeta = getFulfillmentMetaRow(
      order.fulfillment_type,
      order.ref_document?.appointment_at
    );
    if (extraMeta) {
      rows.push([`${extraMeta[0].padEnd(15, " ")}:`, extraMeta[1]]);
    }
  } else {
    rows.push(["PO Number :", order.po_number]);
    rows.push(["PO Date   :", formatDateDMY(order.create_date)]);
    rows.push(["Delivery  :", formatDateDMY(order.delivery_date)]);
  }

  doc.setFontSize(8);
  let rowY = sectionStartY;
  for (const [label, value] of rows) {
    doc.setFont("courier", "bold");
    doc.text(label, metaX, rowY);
    doc.setFont("courier", "normal");
    doc.text(value, valX, rowY);
    rowY += 4.5;
  }

  return Math.max(leftBottomY, rowY + 4);
}

function getLineItemsForDoc(order: OrderRecord, docType: B2BDocType): OrderLineItem[] {
  if (docType === "DO") {
    return order.order_items?.do_items?.length
      ? order.order_items.do_items
      : order.order_items?.po_items || [];
  }
  if (docType === "GDN") {
    return order.order_items?.gdn_items?.length
      ? order.order_items.gdn_items
      : order.order_items?.do_items?.length
      ? order.order_items.do_items
      : order.order_items?.po_items || [];
  }
  if (docType === "INV") {
    return order.final_invoice?.items?.length
      ? order.final_invoice.items
      : order.order_items?.do_items?.length
      ? order.order_items.do_items
      : order.order_items?.po_items || [];
  }
  return order.order_items?.po_items || [];
}

function numberToWords(n: number): string {
  const ones = [
    "",
    "ONE",
    "TWO",
    "THREE",
    "FOUR",
    "FIVE",
    "SIX",
    "SEVEN",
    "EIGHT",
    "NINE",
    "TEN",
    "ELEVEN",
    "TWELVE",
    "THIRTEEN",
    "FOURTEEN",
    "FIFTEEN",
    "SIXTEEN",
    "SEVENTEEN",
    "EIGHTEEN",
    "NINETEEN",
  ];
  const tens = [
    "",
    "",
    "TWENTY",
    "THIRTY",
    "FORTY",
    "FIFTY",
    "SIXTY",
    "SEVENTY",
    "EIGHTY",
    "NINETY",
  ];

  const convertBelowThousand = (num: number): string => {
    if (num === 0) return "";
    if (num < 20) return ones[num];
    if (num < 100) {
      return `${tens[Math.floor(num / 10)]}${num % 10 ? ` ${ones[num % 10]}` : ""}`;
    }
    const rem = num % 100;
    return `${ones[Math.floor(num / 100)]} HUNDRED${rem ? ` ${convertBelowThousand(rem)}` : ""}`;
  };

  if (n === 0) return "ZERO";
  const parts: string[] = [];
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1_000);
  const remainder = n % 1_000;
  if (millions > 0) parts.push(`${convertBelowThousand(millions)} MILLION`);
  if (thousands > 0) parts.push(`${convertBelowThousand(thousands)} THOUSAND`);
  if (remainder > 0) parts.push(convertBelowThousand(remainder));
  return parts.join(" ");
}

function amountToSingaporeDollarWords(amount: number): string {
  const rounded = Math.max(0, Math.round(amount * 100) / 100);
  const dollars = Math.floor(rounded);
  const cents = Math.round((rounded - dollars) * 100);
  const dollarWords = numberToWords(dollars);
  if (cents > 0) {
    return `${dollarWords} AND CENTS ${numberToWords(cents)} ONLY`;
  }
  return `${dollarWords} ONLY`;
}

function emvField(id: string, value: string): string {
  const len = String(value.length).padStart(2, "0");
  return `${id}${len}${value}`;
}

function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function buildPayNowQrPayload(params: {
  uen: string;
  amount: number;
  ref?: string;
}): string {
  const amtStr = Math.max(0, params.amount).toFixed(2);
  const cleanRef = (params.ref || "INVOICE")
    .replace(/[^A-Za-z0-9\-_/ ]/g, "")
    .slice(0, 25);

  const merchantAccount =
    emvField("00", "SG.PAYNOW") +
    emvField("01", "2") +
    emvField("02", params.uen.trim().toUpperCase()) +
    emvField("03", "0");

  const additionalData = cleanRef ? emvField("01", cleanRef) : "";

  const base =
    emvField("00", "01") +
    emvField("01", "12") +
    emvField("26", merchantAccount) +
    emvField("52", "0000") +
    emvField("53", "702") +
    (Number(amtStr) > 0 ? emvField("54", amtStr) : "") +
    emvField("58", "SG") +
    emvField("59", "HSG GLOBAL PTE LTD") +
    emvField("60", "Singapore") +
    (additionalData ? emvField("62", additionalData) : "") +
    "6304";

  return `${base}${crc16CcittFalse(base)}`;
}

/**
 * Generates a B2B document (PO, DO, GDN, INV) PDF and returns an Object Blob URL.
 */
interface LoadedPdfImage {
  label: string;
  dataUrl: string;
  format: "JPEG" | "PNG";
  width: number;
  height: number;
}

async function fetchImageForPdf(url: string, label: string): Promise<LoadedPdfImage | null> {
  try {
    const res = await fetch(url, { mode: "cors" });
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ""));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    if (!dataUrl.startsWith("data:image/")) return null;
    const dims = await new Promise<{ width: number; height: number }>((resolve) => {
      const img = new window.Image();
      img.onload = () =>
        resolve({ width: img.naturalWidth || 800, height: img.naturalHeight || 600 });
      img.onerror = () => resolve({ width: 800, height: 600 });
      img.src = dataUrl;
    });
    const format: "JPEG" | "PNG" = dataUrl.includes("image/png") ? "PNG" : "JPEG";
    return { label, dataUrl, format, width: dims.width, height: dims.height };
  } catch {
    return null;
  }
}


async function loadPdfImagesForGdn(order: OrderRecord): Promise<LoadedPdfImage[]> {
  const urls: Array<{ url: string; label: string }> = [];
  if (order.pod_details?.signed_paper_img) {
    urls.push({ url: order.pod_details.signed_paper_img, label: "Signed GDN / DO Paper" });
  }
  const sup = order.pod_details?.supporting_images || [];
  sup.forEach((url, idx) => {
    if (url) urls.push({ url, label: `Delivery Proof #${idx + 1}` });
  });
  if (urls.length === 0) return [];
  const loaded = await Promise.all(urls.map((item) => fetchImageForPdf(item.url, item.label)));
  return loaded.filter((x): x is LoadedPdfImage => x !== null);
}

async function renderB2BDocumentToPdf(
  order: OrderRecord,
  docType: B2BDocType,
  logoDataUrl: string,
  qrDataUrl: string | null,
  splitLastRowsCount: number,
  existingDoc?: jsPDF,
  gdnImages?: LoadedPdfImage[],
  titleOverride?: string,
  isReturn?: boolean
): Promise<{
  doc: jsPDF;
  lastTablePage: number;
  lastPageRowCount: number;
  corePages: number;
  totalPages: number;
}> {
  const doc = existingDoc || new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageOffset = existingDoc ? existingDoc.getNumberOfPages() : 0;
  if (existingDoc) {
    doc.addPage();
  }
  const margin = 14;
  const startY = drawPdfHeader(doc, order, docType, logoDataUrl, titleOverride, isReturn);
  const items = getLineItemsForDoc(order, docType);

  const showPrices = docType === "PO" || docType === "INV";
  const isInv = docType === "INV";
  const isDo = docType === "DO";
  const isGdn = docType === "GDN";
  const defaultInvTax = order.final_invoice?.tax_type || "SR9";
  const hasZeroTaxItems =
    docType === "INV" && items.some((i) => (i.tax_type || defaultInvTax) === "ZR");
  const head = showPrices
    ? [["#", "SKU", "DESCRIPTION", "QTY", "UNIT PRICE", "AMOUNT"]]
    : isDo
    ? [["#", "SKU", "DESCRIPTION", "QTY EA", "QTY CTN", "REMARK"]]
    : isGdn
    ? [["#", "SKU", "DESCRIPTION", isReturn ? "RTV QTY" : "PO QTY", isReturn ? "GRTN QTY" : "GD QTY", "REMARK"]]
    : [["#", "SKU", "DESCRIPTION", "QTY", "REMARK"]];

  const poOrDoItems =
    order.order_items?.po_items?.length
      ? order.order_items.po_items
      : order.order_items?.do_items || [];
  const gdnDiscrepancies = order.pod_details?.discrepancies || [];

  const body = items.map((item, idx) => {
    if (showPrices) {
      const amount = Number(item.unit_price || 0) * Number(item.qty || 0);
      const isZeroTax = isInv && (item.tax_type || defaultInvTax) === "ZR";
      return [
        String(idx + 1),
        item.sku,
        item.product_name,
        `${item.qty} EA`,
        `$${Number(item.unit_price || 0).toFixed(2)}`,
        `$${amount.toFixed(2)}${isZeroTax ? " *" : ""}`,
      ];
    }
    if (isDo) {
      const qty = Number(item.qty || 0);
      const hasSku = Boolean(String(item.sku || "").trim());
      const rawPack = Number(item.packing ?? (hasSku ? 1 : 0));
      const hasValidPack = rawPack > 0;
      const uomUpper = (item.uom || "EA").trim().toUpperCase();
      const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));
      const qtyEa = uomUpper === "CTN" && hasValidPack ? qty * rawPack : qty;
      const qtyCtnCell =
        !hasSku && !hasValidPack
          ? ""
          : `${fmt(uomUpper === "CTN" ? qty : hasValidPack ? qty / rawPack : qty)} CTN`;
      return [
        String(idx + 1),
        item.sku,
        item.product_name,
        `${fmt(qtyEa)} EA`,
        qtyCtnCell,
        item.remark || "",
      ];
    }
    if (isGdn) {
      const skuKey = String(item.sku || "").trim().toUpperCase();
      const descKey = String(item.product_name || "").trim().toUpperCase();
      const matchesLine = (candidateSku?: string, candidateName?: string) => {
        if (skuKey) {
          return String(candidateSku || "").trim().toUpperCase() === skuKey;
        }
        return descKey !== "" && String(candidateName || "").trim().toUpperCase() === descKey;
      };
      const poMatch = poOrDoItems.find((p) => matchesLine(p.sku, p.product_name));
      const disc = gdnDiscrepancies.find((d) => matchesLine(d.sku));
      const poQty = poMatch ? Number(poMatch.qty || 0) : Number(item.qty || 0);
      const gdQty = disc ? Number(disc.qty_delivered ?? item.qty ?? 0) : Number(item.qty || 0);
      return [
        String(idx + 1),
        item.sku,
        item.product_name,
        `${poQty} EA`,
        `${gdQty} EA`,
        item.remark || disc?.remark || "",
      ];
    }
    return [
      String(idx + 1),
      item.sku,
      item.product_name,
      item.uom || "CTN",
      String(item.qty),
      item.remark || "",
    ];
  });

  const columnStyles: Record<number, { cellWidth: number; halign?: "left" | "center" | "right" }> = showPrices
    ? {
        0: { cellWidth: 9 },
        1: { cellWidth: 25 },
        2: { cellWidth: 78 },
        3: { cellWidth: 18 },
        4: { cellWidth: 24 },
        5: { cellWidth: 28, halign: "right" },
      }
    : isDo
    ? {
        0: { cellWidth: 9 },
        1: { cellWidth: 26 },
        2: { cellWidth: 58 },
        3: { cellWidth: 19 },
        4: { cellWidth: 20 },
        5: { cellWidth: 50 },
      }
    : isGdn
    ? {
        0: { cellWidth: 9 },
        1: { cellWidth: 26 },
        2: { cellWidth: 63 },
        3: { cellWidth: 18 },
        4: { cellWidth: 18 },
        5: { cellWidth: 48 },
      }
    : {
        0: { cellWidth: 9 },
        1: { cellWidth: 26 },
        2: { cellWidth: 66 },
        3: { cellWidth: 15 },
        4: { cellWidth: 16 },
        5: { cellWidth: 50 },
      };

  const rowsPerPage = new Map<number, Set<number>>();
  const tableEndYPerPage = new Map<number, number>();
  const tableMarginBottom = docType === "DO" ? 36 : 30;
  const contTopY = startY + 5;

  const runTable = (tableStartY: number, rows: string[][], rowOffset: number) => {
    autoTable(doc, {
      startY: tableStartY,
      margin: {
        left: margin,
        right: margin,
        top: contTopY,
        bottom: tableMarginBottom,
      },
      tableWidth: 182,
      head,
      body: rows,
      theme: "grid",
      styles: {
        font: "courier",
        fontSize: 8,
        cellPadding: 2.5,
        overflow: "linebreak",
        textColor: [20, 20, 20],
        lineColor: [210, 210, 210],
        lineWidth: 0.2,
      },
      columnStyles,
      headStyles: {
        fillColor: [28, 40, 24],
        textColor: [255, 255, 255],
        fontStyle: "bold",
      },
      didDrawCell: (data) => {
        const prevEnd = tableEndYPerPage.get(data.pageNumber) || 0;
        tableEndYPerPage.set(data.pageNumber, Math.max(prevEnd, data.cell.y + data.cell.height));
        if (data.section === "body" && data.column.index === 0) {
          const set = rowsPerPage.get(data.pageNumber) || new Set<number>();
          set.add(rowOffset + data.row.index);
          rowsPerPage.set(data.pageNumber, set);
        }
      },
    });
  };

  if (splitLastRowsCount > 0 && body.length > splitLastRowsCount) {
    const firstPart = body.slice(0, body.length - splitLastRowsCount);
    const lastPart = body.slice(body.length - splitLastRowsCount);
    runTable(startY, firstPart, 0);
    doc.addPage();
    runTable(contTopY, lastPart, firstPart.length);
  } else {
    runTable(startY, body, 0);
  }

  const lastTablePage = doc.getNumberOfPages();
  const lastPageRowCount = rowsPerPage.get(lastTablePage)?.size || 0;

  const finalY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
      startY + 20) + 8;

  if (showPrices && docType === "INV") {
    const defaultTax = order.final_invoice?.tax_type || "SR9";
    let totalTaxable = 0;
    let totalZeroTax = 0;
    let totalTax = 0;
    for (const i of items) {
      const lineAmount = Number(i.unit_price || 0) * Number(i.qty || 0);
      const itemTax = i.tax_type || defaultTax;
      if (itemTax === "ZR") {
        totalZeroTax += lineAmount;
      } else if (itemTax === "SR9i") {
        const taxable = lineAmount / 1.09;
        totalTaxable += taxable;
        totalTax += lineAmount - taxable;
      } else {
        totalTaxable += lineAmount;
        totalTax += lineAmount * 0.09;
      }
    }
    const subtotal = totalTaxable + totalZeroTax;
    const total = subtotal + totalTax;

    const labelX = 122;
    const colonX = 168;
    const valueX = 196;

    const rows: Array<{ label: string; value: number; bold?: boolean }> = [
      { label: "Taxable Amount", value: totalTaxable },
      ...(hasZeroTaxItems ? [{ label: "Zero-Rated Amount", value: totalZeroTax }] : []),
      { label: "Subtotal", value: subtotal },
      { label: "Total GST", value: totalTax },
      { label: "Total Amount Payable", value: total, bold: true },
    ];

    const neededSummaryHeight = rows.length * 5 + 18;
    let invSummaryStartY = finalY;
    if (invSummaryStartY + neededSummaryHeight > 270) {
      doc.addPage();
      invSummaryStartY = startY;
    }

    if (hasZeroTaxItems) {
      doc.setFont("courier", "normal");
      doc.setFontSize(8);
      doc.setTextColor(80, 80, 80);
      doc.text("* Not subject to GST", margin, invSummaryStartY);
      doc.setTextColor(20, 20, 20);
    }

    let rowY = invSummaryStartY;
    for (const row of rows) {
      if (row.bold) {
        doc.setDrawColor(180, 180, 180);
        doc.setLineWidth(0.3);
        doc.line(labelX, rowY - 3, valueX, rowY - 3);
        rowY += 1.5;
        doc.setFont("courier", "bold");
        doc.setFontSize(9);
      } else {
        doc.setFont("courier", "normal");
        doc.setFontSize(8.5);
      }
      doc.text(row.label, labelX, rowY);
      doc.text(":", colonX, rowY);
      doc.text(`$${row.value.toFixed(2)}`, valueX, rowY, { align: "right" });
      rowY += 5;
    }

    // Amount in words under Total Amount Payable
    const wordsY = rowY + 3;
    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(0, 0, 0);
    doc.text("SINGAPORE DOLLAR", margin, wordsY);

    doc.setFont("courier", "normal");
    doc.setFontSize(8.5);
    const wordsText = amountToSingaporeDollarWords(total);
    const wordsLines = doc.splitTextToSize(wordsText, 210 - margin - (margin + 36)) as string[];
    doc.text(wordsLines, margin + 36, wordsY);
    const wordsBottomY = wordsY + wordsLines.length * 4.2;

    // Centered Rounded Payment Box (Banking Details + PayNow SGQR) before footer
    if (wordsBottomY > 228) {
      doc.addPage();
    }
    const payBoxW = 134;
    const payBoxH = 36;
    const payBoxX = (210 - payBoxW) / 2;
    const payBoxY = 232;

    doc.setDrawColor(190, 190, 190);
    doc.setLineWidth(0.35);
    doc.roundedRect(payBoxX, payBoxY, payBoxW, payBoxH, 3, 3, "S");

    const textStartX = payBoxX + 6;
    const payY = payBoxY + 6.5;

    doc.setFont("courier", "bold");
    doc.setFontSize(8);
    doc.setTextColor(20, 20, 20);
    doc.text("Kindly make payment to the following bank account:", textStartX, payY);

    const invRefNo = order.ref_document?.inv_number || order.po_number;
    const bankRows: Array<[string, string]> = [
      ["Account Name", "HSG GLOBAL PTE LTD"],
      ["Beneficiary Bank", "MAYBANK"],
      ["SGD Account No", "04011587696"],
      ["PayNow UEN", "201627632D"],
      ["Swift Code", "MBBESGS2XXX"],
      ["Payment Reference", `${invRefNo}`],
    ];
    const bankColonX = textStartX + 35;
    const bankValX = bankColonX + 3.5;
    bankRows.forEach(([label, value], idx) => {
      const y = payY + 4.8 + idx * 4.2;
      doc.setFont("courier", "bold");
      doc.setFontSize(7.8);
      doc.text(label, textStartX, y);
      doc.text(":", bankColonX, y);
      doc.setFont("courier", idx === bankRows.length - 1 ? "bold" : "normal");
      doc.text(value, bankValX, y);
    });

    if (qrDataUrl) {
      const qrSize = 27;
      const qrX = payBoxX + payBoxW - 6 - qrSize;
      const qrY = payBoxY + (payBoxH - qrSize) / 2;
      doc.addImage(qrDataUrl, "PNG", qrX, qrY, qrSize, qrSize);

      // Centered PayNow badge inside QR (covered area < 6%, safely within Level H 30% ECC)
      const badgeW = 9.5;
      const badgeH = 4.6;
      const badgeX = qrX + (qrSize - badgeW) / 2;
      const badgeY = qrY + (qrSize - badgeH) / 2;
      doc.setFillColor(255, 255, 255);
      doc.rect(badgeX, badgeY, badgeW, badgeH, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(4.8);
      doc.setTextColor(125, 28, 125);
      doc.text("PAY", qrX + qrSize / 2, badgeY + 2, { align: "center" });
      doc.text("NOW", qrX + qrSize / 2, badgeY + 4.1, { align: "center" });
      doc.setTextColor(20, 20, 20);
    }
  } else if (showPrices && docType === "PO") {
    const totalQty = items.reduce((sum, i) => sum + Number(i.qty || 0), 0);
    const lineTotal = items.reduce(
      (sum, i) => sum + Number(i.unit_price || 0) * Number(i.qty || 0),
      0
    );
    const labelX = 134;
    const colonX = 162;
    const valueX = 196;

    let poTotalsY = finalY;
    if (poTotalsY > 258) {
      doc.addPage();
      poTotalsY = startY;
    }

    doc.setFont("courier", "normal");
    doc.setFontSize(8.5);
    doc.text("Total Qty", labelX, poTotalsY);
    doc.text(":", colonX, poTotalsY);
    doc.text(`${totalQty} EA`, valueX, poTotalsY, { align: "right" });

    doc.setFont("courier", "bold");
    doc.setFontSize(9);
    doc.text("Total Amount", labelX, poTotalsY + 5.5);
    doc.text(":", colonX, poTotalsY + 5.5);
    doc.text(`$${lineTotal.toFixed(2)}`, valueX, poTotalsY + 5.5, { align: "right" });
  }

  // DO Signature Block (HSG Global Pte Ltd & Dynamic Receiver Buyer Name)
  if (docType === "DO") {
    if (finalY > 236) {
      doc.addPage();
    } else {
      doc.setPage(doc.getNumberOfPages());
    }
    const receiverName = (
      order.buyer_details?.buyer_name?.trim() ||
      order.buyer_details?.chain_name?.trim() ||
      "RECEIVER"
    ).toUpperCase();
    const sigLineY = 258;
    const leftSigX = margin;
    const rightSigX = 118;
    const sigWidth = 78;

    doc.setDrawColor(120, 120, 120);
    doc.setLineWidth(0.3);
    doc.line(leftSigX, sigLineY, leftSigX + sigWidth, sigLineY);
    doc.line(rightSigX, sigLineY, rightSigX + sigWidth, sigLineY);

    doc.setFont("courier", "bold");
    doc.setFontSize(8);
    doc.setTextColor(20, 20, 20);
    doc.text("HSG GLOBAL PTE LTD", leftSigX, sigLineY + 4.5);
    const receiverLines = doc.splitTextToSize(receiverName, sigWidth) as string[];
    doc.text(receiverLines, rightSigX, sigLineY + 4.5);

    doc.setFont("courier", "normal");
    doc.setFontSize(7);
    doc.setTextColor(90, 90, 90);
    doc.text("Authorized Signature & Stamp", leftSigX, sigLineY + 8.5);
    const receiverSubY = sigLineY + 4.5 + receiverLines.length * 3.8;
    doc.text("Receiver Signature & Company Stamp", rightSigX, receiverSubY);
  }

  const corePages = doc.getNumberOfPages() - pageOffset;

  // GDN Delivered Images Compilation Pages (with Header & Footer applied to every page below)
  if (docType === "GDN" && gdnImages && gdnImages.length > 0) {
    const cellW = 88;
    const cellH = 88;
    const gapX = 6;
    const gapY = 6;
    const gridTopY = startY + 7;
    const perPage = 4;

    gdnImages.forEach((img, idx) => {
      const slot = idx % perPage;
      if (slot === 0) {
        doc.addPage();
        doc.setFont("courier", "bold");
        doc.setFontSize(11);
        doc.setTextColor(20, 20, 20);
        doc.text("PROOF OF DELIVERY IMAGES", 105, startY + 2.5, { align: "center" });
      }
      const col = slot % 2;
      const row = Math.floor(slot / 2);
      const cellX = margin + col * (cellW + gapX);
      const cellY = gridTopY + row * (cellH + gapY);

      doc.setDrawColor(215, 215, 215);
      doc.setLineWidth(0.3);
      doc.rect(cellX, cellY, cellW, cellH);

      const maxImgW = cellW - 4;
      const maxImgH = cellH - 10;
      const scale = Math.min(maxImgW / img.width, maxImgH / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const drawX = cellX + (cellW - drawW) / 2;
      const drawY = cellY + 2 + (maxImgH - drawH) / 2;

      doc.addImage(img.dataUrl, img.format, drawX, drawY, drawW, drawH);

      doc.setFont("courier", "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(60, 60, 60);
      doc.text(img.label, cellX + cellW / 2, cellY + cellH - 3, { align: "center" });

      const curPage = doc.getNumberOfPages();
      tableEndYPerPage.set(
        curPage,
        Math.max(tableEndYPerPage.get(curPage) || 0, cellY + cellH)
      );
    });
  }

  // Repeat Header & Footer (with Page X of Y + Barcode) on Every Page
  const originalBuyerName = (
    order.buyer_details?.buyer_name ||
    order.buyer_details?.chain_name ||
    "the Buyer"
  ).toUpperCase();
  const totalDocPages = doc.getNumberOfPages();
  const pageCount = totalDocPages - pageOffset;

  let footerText = "";
  if (isReturn) {
    if (docType === "PO") {
      footerText = `This Return Order is a system-generated copy by HSG Global Pte Ltd from the original Return Order issued by ${originalBuyerName} and does not require a signature.`;
    } else if (docType === "GDN") {
      footerText = `Goods returned and collected in accordance with the Goods Return Note. Issued by HSG Global Pte Ltd for ${originalBuyerName}.`;
    } else {
      footerText = `This is a computer-generated Credit Note by HSG Global Pte Ltd and does not require a signature.`;
    }
  } else if (docType === "PO") {
    footerText =
      order.source === "upload_po"
        ? `This Purchase Order is a system-generated copy by HSG Global Pte Ltd from the original Purchase Order issued by ${originalBuyerName} and does not require a signature.`
        : `This Purchase Order was placed directly through the HSG Global Pte Ltd Ordering Portal by ${originalBuyerName} and does not require a signature.`;
  } else if (docType === "DO") {
    footerText = `This Delivery Order is issued by HSG Global Pte Ltd for ${originalBuyerName} for goods delivery and handover.`;
  } else if (docType === "GDN") {
    footerText = `Goods delivered in good order and condition. Issued by HSG Global Pte Ltd for ${originalBuyerName}.`;
  } else {
    footerText = `This is a computer-generated Tax Invoice by HSG Global Pte Ltd and does not require a signature.`;
  }

  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  const footerLines = doc.splitTextToSize(footerText, 120) as string[];
  const bottomBarcodeVal = getDocumentNumber(order, docType);
  const barcodeW = 54;
  const barcodeX = 210 - margin - barcodeW;

  for (let absPage = pageOffset + 1; absPage <= totalDocPages; absPage++) {
    const p = absPage - pageOffset;
    doc.setPage(absPage);
    if (p > 1) {
      drawPdfHeader(doc, order, docType, logoDataUrl, titleOverride, isReturn);
      if (absPage <= lastTablePage) {
        doc.setFont("courier", "normal");
        doc.setFontSize(7.5);
        doc.setTextColor(90, 90, 90);
        doc.text(
          "...................... Continued from Previous Page ......................",
          105,
          startY + 2.5,
          { align: "center" }
        );
      }
    }

    // Page X of Y inside the header (right-aligned under document title box)
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    doc.text(`Page ${p} of ${pageCount}`, 210 - margin, 29.5, { align: "right" });

    // Continue Next Page indicator centered directly below the table on non-last pages
    if (p < pageCount) {
      const pageTableBottom = tableEndYPerPage.get(absPage) ?? 255;
      const nextPageNoteY = Math.min(pageTableBottom + 5.5, 267);
      doc.setFont("courier", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(90, 90, 90);
      doc.text(
        "........................ Continue Next Page ........................",
        105,
        nextPageNoteY,
        { align: "center" }
      );
    }

    // For multi-page DO, Page 1 has a small Receiver sign line above the footer
    if (docType === "DO" && pageCount > 1 && p === 1) {
      doc.setFont("courier", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(60, 60, 60);
      doc.text("Receiver Sign :", 122, 271);
      doc.setDrawColor(120, 120, 120);
      doc.setLineWidth(0.3);
      doc.line(148, 271.5, 210 - margin, 271.5);
    }

    doc.setDrawColor(210, 210, 210);
    doc.setLineWidth(0.3);
    doc.line(margin, 276, 210 - margin, 276);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    doc.text(footerLines, margin, 281);

    drawCode39Barcode(doc, bottomBarcodeVal, barcodeX, 278.5, barcodeW, 8);
  }

  return {
    doc,
    lastTablePage,
    lastPageRowCount,
    corePages,
    totalPages: pageCount,
  };
}

async function buildInvoiceQrDataUrl(order: OrderRecord): Promise<string> {
  const items = getLineItemsForDoc(order, "INV");
  const defaultInvTax = order.final_invoice?.tax_type || "SR9";
  let totalTaxable = 0;
  let totalZeroTax = 0;
  let totalTax = 0;
  for (const i of items) {
    const lineAmount = Number(i.unit_price || 0) * Number(i.qty || 0);
    const itemTax = i.tax_type || defaultInvTax;
    if (itemTax === "ZR") {
      totalZeroTax += lineAmount;
    } else if (itemTax === "SR9i") {
      const taxable = lineAmount / 1.09;
      totalTaxable += taxable;
      totalTax += lineAmount - taxable;
    } else {
      totalTaxable += lineAmount;
      totalTax += lineAmount * 0.09;
    }
  }
  const total = totalTaxable + totalZeroTax + totalTax;
  const qrPayload = buildPayNowQrPayload({
    uen: "201627632D",
    amount: total,
    ref: order.ref_document?.inv_number || order.po_number,
  });
  return QRCode.toDataURL(qrPayload, {
    width: 240,
    margin: 1,
    errorCorrectionLevel: "H",
    color: { dark: "#7D1C7D", light: "#FFFFFF" },
  });
}

/**
 * Generates a B2B document (PO, DO, GDN, INV) PDF and returns an Object Blob URL.
 */
export async function generateB2BPdfBlobUrl(
  order: OrderRecord,
  docType: B2BDocType
): Promise<string> {
  const logoDataUrl = await getOfficialLogoDataUrl();
  const items = getLineItemsForDoc(order, docType);
  const qrDataUrl = docType === "INV" ? await buildInvoiceQrDataUrl(order) : null;
  const gdnImages = docType === "GDN" ? await loadPdfImagesForGdn(order) : undefined;

  let rendered = await renderB2BDocumentToPdf(
    order,
    docType,
    logoDataUrl,
    qrDataUrl,
    0,
    undefined,
    gdnImages
  );
  if (
    rendered.corePages > 1 &&
    items.length >= 3 &&
    (rendered.lastTablePage < rendered.corePages || rendered.lastPageRowCount < 2)
  ) {
    rendered = await renderB2BDocumentToPdf(
      order,
      docType,
      logoDataUrl,
      qrDataUrl,
      2,
      undefined,
      gdnImages
    );
  }

  const blob = rendered.doc.output("blob");
  return URL.createObjectURL(blob);
}

/**
 * Generates a Return Order document (RTV, GRTN, CN) PDF using the same B2B PDF layout.
 */
export async function generateReturnPdfBlobUrl(
  ro: ReturnOrderRecord,
  docType: ReturnDocType
): Promise<string> {
  const logoDataUrl = await getOfficialLogoDataUrl();
  const mappedDocType: B2BDocType =
    docType === "GRTN" ? "GDN" : docType === "CN" ? "INV" : "PO";
  const titleOverride =
    docType === "GRTN"
      ? "GOODS RETURN NOTE"
      : docType === "CN"
        ? "CREDIT NOTE"
        : "RETURN ORDER";

  const mappedOrder: OrderRecord = {
    doc_number: ro.doc_number,
    po_number: ro.rtv_number,
    channel: ro.channel,
    source: ro.source,
    status: ro.status,
    create_date: ro.create_date,
    delivery_date: ro.pickup_date,
    buyer_details: ro.buyer_details,
    order_items: {
      po_items: ro.return_items?.rtv_items || [],
      do_items: ro.return_items?.rtv_items || [],
      gdn_items: ro.return_items?.grtn_items || [],
    },
    ref_document: {
      do_number: ro.ref_document?.grtn_number,
      gdn_number: ro.ref_document?.grtn_number,
      inv_number: ro.ref_document?.cn_number,
    },
    final_invoice: {
      inv_date: ro.final_cn?.cn_date,
      tax_type: ro.final_cn?.tax_type,
      items: ro.final_cn?.items,
      total_taxable: ro.final_cn?.total_taxable,
      total_zero_tax: ro.final_cn?.total_zero_tax,
      subtotal: ro.final_cn?.subtotal,
      tax_amount: ro.final_cn?.tax_amount,
      total: ro.final_cn?.total,
    },
    logs: ro.logs,
    created_by: ro.created_by,
    updated_at: ro.updated_at,
  };

  const rendered = await renderB2BDocumentToPdf(
    mappedOrder,
    mappedDocType,
    logoDataUrl,
    null,
    0,
    undefined,
    undefined,
    titleOverride,
    true
  );
  const blob = rendered.doc.output("blob");
  return URL.createObjectURL(blob);
}

/**
 * Generates a single merged PDF containing DO followed by Tax Invoice.
 */
export async function generateMergedDoAndInvPdfBlobUrl(
  order: OrderRecord
): Promise<string> {
  const logoDataUrl = await getOfficialLogoDataUrl();
  const doItems = getLineItemsForDoc(order, "DO");
  let doRendered = await renderB2BDocumentToPdf(order, "DO", logoDataUrl, null, 0);
  if (
    doRendered.totalPages > 1 &&
    doItems.length >= 3 &&
    (doRendered.lastTablePage < doRendered.totalPages || doRendered.lastPageRowCount < 2)
  ) {
    doRendered = await renderB2BDocumentToPdf(order, "DO", logoDataUrl, null, 2);
  }

  const invItems = getLineItemsForDoc(order, "INV");
  const qrDataUrl = await buildInvoiceQrDataUrl(order);
  const invMeasure = await renderB2BDocumentToPdf(order, "INV", logoDataUrl, qrDataUrl, 0);
  const invSplit =
    invMeasure.totalPages > 1 &&
    invItems.length >= 3 &&
    (invMeasure.lastTablePage < invMeasure.totalPages || invMeasure.lastPageRowCount < 2)
      ? 2
      : 0;

  await renderB2BDocumentToPdf(order, "INV", logoDataUrl, qrDataUrl, invSplit, doRendered.doc);

  const blob = doRendered.doc.output("blob");
  return URL.createObjectURL(blob);
}

function formatMarginText(
  sellPrice: number | null | undefined,
  costPrice: number | null | undefined
): string {
  const sp = sellPrice != null ? Number(sellPrice) : 0;
  const cp = costPrice != null ? Number(costPrice) : 0;
  if (sp <= 0 && cp <= 0) return "-";
  const gain = sp - cp;
  const pct = sp > 0 ? Math.round(((sp - cp) / sp) * 100) : cp > 0 ? -100 : 0;
  return `${gain >= 0 ? "+" : "-"}$${Math.abs(gain).toFixed(2)} (${pct}%)`;
}

/**
 * Generates a Buyer Price Sheet PDF and returns an Object Blob URL.
 */
export async function generatePriceSheetPdfBlobUrl(params: {
  sheetName: string;
  buyerName?: string;
  items: BuyerPriceSheetItemRecord[];
  hideCost?: boolean;
}): Promise<string> {
  const logoDataUrl = await getOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = 210;
  const margin = 14;

  const logoW = 36;
  const logoH = 20;
  doc.addImage(logoDataUrl, "PNG", margin, 10, logoW, logoH);

  const textX = margin + logoW + 6;
  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(20, 20, 20);
  const companyTitle = "HSG GLOBAL PTE LTD";
  doc.text(companyTitle, textX, 15.5);

  const titleWidth = doc.getTextWidth(`${companyTitle} `);
  doc.setFont("courier", "normal");
  doc.setFontSize(6);
  doc.text("(201627632D)", textX + titleWidth, 15.5);

  doc.setFontSize(7.5);
  doc.text("NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461", textX, 20.5);
  doc.text("TEL: +65 8089 2248 | EMAIL: sales@hsg-global.com", textX, 25);

  const boxW = 54;
  const boxH = 12;
  const boxX = pageWidth - margin - boxW;
  const boxY = 12;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(boxX, boxY, boxW, boxH);
  doc.setFont("courier", "bold");
  doc.setFontSize(9.5);
  doc.text("PRICE LISTING", boxX + boxW / 2, boxY + 7.5, { align: "center" });

  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 34, pageWidth - margin, 34);

  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(90, 90, 90);
  doc.text(`DATE: ${formatDateDMY(Date.now())}`, pageWidth - margin, 39, { align: "right" });

  // Centered big Sheet Name + Buyer Name(s) nicely underneath
  let cursorY = 44;
  doc.setFont("courier", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(20, 20, 20);
  doc.text(params.sheetName.toUpperCase(), pageWidth / 2, cursorY, { align: "center" });
  cursorY += 5.5;

  if (params.buyerName) {
    doc.setFont("courier", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(80, 80, 80);
    const buyerLines = doc.splitTextToSize(
      params.buyerName.toUpperCase(),
      pageWidth - margin * 2 - 16
    ) as string[];
    doc.text(buyerLines, pageWidth / 2, cursorY, { align: "center" });
    cursorY += buyerLines.length * 4 + 2;
  } else {
    cursorY += 2;
  }

  // Group items by Listing Type
  const tierMap = new Map<string, BuyerPriceSheetItemRecord[]>();
  for (const item of params.items) {
    const tier = (item.listing_type || "Permanent").trim() || "Permanent";
    if (!tierMap.has(tier)) tierMap.set(tier, []);
    tierMap.get(tier)!.push(item);
  }
  const tierEntries = Array.from(tierMap.entries());

  const headers = params.hideCost
    ? ["#", "Buyer SKU", "Product Details", "Packing", "Buyer Cost", "RSP"]
    : ["#", "Buyer SKU", "Product Details", "Packing", "Land Cost", "Buyer Cost", "RSP"];

  const productColIdx = 2;
  const priceStartIdx = 4;

  const columnStyles: Record<number, { cellWidth?: number; fontSize?: number; halign?: "left" | "right" | "center" }> = {
    0: { cellWidth: 9, halign: "center" },
    1: { cellWidth: 25 },
    [productColIdx]: { cellWidth: params.hideCost ? 69 : 48, fontSize: 6.5 },
    3: { cellWidth: 21 },
  };
  for (let i = priceStartIdx; i < headers.length; i++) {
    columnStyles[i] = { halign: "right", fontSize: 6.8 };
  }

  for (let tIdx = 0; tIdx < tierEntries.length; tIdx++) {
    const [tierName, tierItems] = tierEntries[tIdx];
    if (cursorY > 258) {
      doc.addPage();
      cursorY = 16;
    }

    doc.setFont("courier", "bold");
    doc.setFontSize(9);
    doc.setTextColor(28, 40, 24);
    doc.text(`Listing Type: ${tierName}`, margin, cursorY);
    cursorY += 2.5;

    const body = tierItems.map((item, idx) => {
      const packing = `${item.uom || "CTN"}${item.pack_size ? ` (${item.pack_size})` : ""}`;
      const productCell = `${item.product_sku}\n${item.product_name || ""}`;
      const buyerPriceText = item.buyer_price != null ? `$${Number(item.buyer_price).toFixed(2)} EA` : "-";
      const buyerMargin = formatMarginText(item.market_price, item.buyer_price);
      const buyerCostCell =
        buyerMargin !== "-" ? `${buyerPriceText}\n${buyerMargin}` : buyerPriceText;
      const rsp = item.market_price != null ? `$${Number(item.market_price).toFixed(2)} EA` : "-";

      if (params.hideCost) {
        return [String(idx + 1), item.buyer_sku || "-", productCell, packing, buyerCostCell, rsp];
      }
      const landPriceText = item.cost_price != null ? `$${Number(item.cost_price).toFixed(2)} EA` : "-";
      const landMargin = formatMarginText(item.buyer_price, item.cost_price);
      const landCostCell =
        landMargin !== "-" ? `${landPriceText}\n${landMargin}` : landPriceText;
      return [String(idx + 1), item.buyer_sku || "-", productCell, packing, landCostCell, buyerCostCell, rsp];
    });

    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      head: [headers],
      body,
      theme: "grid",
      styles: {
        font: "courier",
        fontSize: 7.5,
        cellPadding: 2,
        textColor: [20, 20, 20],
        lineColor: [210, 210, 210],
        lineWidth: 0.2,
        valign: "middle",
      },
      headStyles: {
        fillColor: [28, 40, 24],
        textColor: [255, 255, 255],
        fontStyle: "bold",
        fontSize: 7.5,
      },
      columnStyles,
    });

    const lastY =
      (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY;
    cursorY = lastY + 8;
  }

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}

/**
 * Generates a Buyer Address Directory PDF grouped by Location Type (DC / Outlet)
 * for a selected Chain or All Chains, returning an Object Blob URL.
 */
export async function generateBuyerAddressPdfBlobUrl(params: {
  buyerName: string;
  chainName?: string;
  chainLabel: string;
  chains: BuyerChainRecord[];
  addresses: BuyerAddressRecord[];
  splitByChain?: boolean;
}): Promise<string> {
  const logoDataUrl = await getOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = 210;
  const margin = 14;

  const logoW = 36;
  const logoH = 20;
  doc.addImage(logoDataUrl, "PNG", margin, 10, logoW, logoH);

  const textX = margin + logoW + 6;
  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(20, 20, 20);
  const companyTitle = "HSG GLOBAL PTE LTD";
  doc.text(companyTitle, textX, 15.5);

  const titleWidth = doc.getTextWidth(`${companyTitle} `);
  doc.setFont("courier", "normal");
  doc.setFontSize(6);
  doc.text("(201627632D)", textX + titleWidth, 15.5);

  doc.setFontSize(7.5);
  doc.text("NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461", textX, 20.5);
  doc.text("TEL: +65 8089 2248 | EMAIL: sales@hsg-global.com", textX, 25);

  const boxW = 54;
  const boxH = 12;
  const boxX = pageWidth - margin - boxW;
  const boxY = 12;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(boxX, boxY, boxW, boxH);
  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.text("ADDRESS DIRECTORY", boxX + boxW / 2, boxY + 7.5, { align: "center" });

  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 34, pageWidth - margin, 34);

  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(90, 90, 90);
  doc.text(`DATE: ${formatDateDMY(Date.now())}`, pageWidth - margin, 39, { align: "right" });

  let cursorY = 44;
  doc.setFont("courier", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(20, 20, 20);
  doc.text(params.buyerName.toUpperCase(), pageWidth / 2, cursorY, { align: "center" });
  cursorY += 5.5;

  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(80, 80, 80);
  doc.text(
    `${params.chainLabel.toUpperCase()}  |  TOTAL ADDRESSES: ${params.addresses.length}`,
    pageWidth / 2,
    cursorY,
    { align: "center" }
  );
  cursorY += 7;

  const chainNameById = new Map(params.chains.map((c) => [c.id, c.chain_name]));

  const headers = [
    "#",
    "Outlet ID",
    "Location Name",
    "Address",
    "Status",
    "Contact",
  ];

  const renderTypeTables = (sectionAddresses: BuyerAddressRecord[], chainPrefix?: string) => {
    const typeMap = new Map<string, BuyerAddressRecord[]>();
    for (const addr of sectionAddresses) {
      const typeKey = (addr.location_type || "Outlet").trim() || "Outlet";
      if (!typeMap.has(typeKey)) typeMap.set(typeKey, []);
      typeMap.get(typeKey)!.push(addr);
    }
    const typeEntries = Array.from(typeMap.entries()).sort(([a], [b]) => {
      if (a === "DC" && b !== "DC") return -1;
      if (b === "DC" && a !== "DC") return 1;
      return a.localeCompare(b);
    });

    for (const [typeName, rows] of typeEntries) {
      if (cursorY > 256) {
        doc.addPage();
        cursorY = 16;
      }

      const sectionTitle = chainPrefix ? `${chainPrefix} ${typeName}` : typeName;
      doc.setFont("courier", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(28, 40, 24);
      doc.text(sectionTitle, margin, cursorY);
      cursorY += 2.5;

      const body = rows.map((addr, idx) => {
        const fullAddress = `${addr.address || "-"}${addr.postal_code ? `\nS(${addr.postal_code})` : ""}`;
        const statusParts = [addr.address_status || "Open"];
        if (addr.location_type === "Outlet" && addr.carry_status) {
          statusParts.push(addr.carry_status);
        }
        const contactText = [addr.contact_person, addr.contact_phone].filter(Boolean).join("\n") || "-";

        return [
          String(idx + 1),
          addr.outlet_id || "-",
          addr.location_name || "-",
          fullAddress,
          statusParts.join("\n"),
          contactText,
        ];
      });

      autoTable(doc, {
        startY: cursorY,
        margin: { left: margin, right: margin },
        head: [headers],
        body,
        theme: "grid",
        styles: {
          font: "courier",
          fontSize: 7,
          cellPadding: 2,
          textColor: [20, 20, 20],
          lineColor: [210, 210, 210],
          lineWidth: 0.2,
          valign: "middle",
        },
        headStyles: {
          fillColor: [28, 40, 24],
          textColor: [255, 255, 255],
          fontStyle: "bold",
          fontSize: 7.2,
        },
        columnStyles: {
          0: { cellWidth: 9, halign: "center" },
          1: { cellWidth: 21 },
          2: { cellWidth: 38 },
          3: { cellWidth: 62 },
          4: { cellWidth: 23 },
          5: { cellWidth: 29 },
        },
      });

      const lastY =
        (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY;
      cursorY = lastY + 7;
    }
  };

  if (params.splitByChain) {
    const chainGroups = new Map<string, BuyerAddressRecord[]>();
    for (const addr of params.addresses) {
      const chainName = addr.chain_id
        ? chainNameById.get(addr.chain_id) || "Unassigned"
        : "Unassigned";
      if (!chainGroups.has(chainName)) chainGroups.set(chainName, []);
      chainGroups.get(chainName)!.push(addr);
    }
    const sortedChains = Array.from(chainGroups.entries()).sort(([a], [b]) => a.localeCompare(b));

    for (const [chainName, chainAddrs] of sortedChains) {
      renderTypeTables(chainAddrs, chainName);
    }
  } else {
    renderTypeTables(params.addresses, params.chainName);
  }

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}


async function createProfilePdfBase(boxTitle: string): Promise<{
  doc: jsPDF;
  margin: number;
  pageWidth: number;
  cursorY: number;
}> {
  const logoDataUrl = await getOfficialLogoDataUrl();
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = 210;
  const margin = 14;

  const logoW = 36;
  const logoH = 20;
  doc.addImage(logoDataUrl, "PNG", margin, 10, logoW, logoH);

  const textX = margin + logoW + 6;
  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(20, 20, 20);
  const companyTitle = "HSG GLOBAL PTE LTD";
  doc.text(companyTitle, textX, 15.5);

  const titleWidth = doc.getTextWidth(`${companyTitle} `);
  doc.setFont("courier", "normal");
  doc.setFontSize(6);
  doc.text("(201627632D)", textX + titleWidth, 15.5);

  doc.setFontSize(7.5);
  doc.text("NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461", textX, 20.5);
  doc.text("TEL: +65 8089 2248 | EMAIL: sales@hsg-global.com", textX, 25);

  const boxW = 54;
  const boxH = 12;
  const boxX = pageWidth - margin - boxW;
  const boxY = 12;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(boxX, boxY, boxW, boxH);
  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.text(boxTitle, boxX + boxW / 2, boxY + 7.5, { align: "center" });

  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 34, pageWidth - margin, 34);

  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(90, 90, 90);
  doc.text(`DATE: ${formatDateDMY(Date.now())}`, pageWidth - margin, 39, { align: "right" });

  return { doc, margin, pageWidth, cursorY: 45 };
}

function drawSectionHeading(doc: jsPDF, title: string, margin: number, cursorY: number): number {
  if (cursorY > 260) {
    doc.addPage();
    cursorY = 16;
  }
  doc.setFont("courier", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(28, 40, 24);
  doc.text(title, margin, cursorY);
  return cursorY + 2.5;
}

export async function generateBuyerProfilePdfBlobUrl(params: {
  buyer: BuyerRecord;
  chains: BuyerChainRecord[];
  listedBrands: string[];
}): Promise<string> {
  const { doc, margin, pageWidth, cursorY: startY } = await createProfilePdfBase("BUYER PROFILE");
  let cursorY = startY;

  doc.setFont("courier", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(20, 20, 20);
  doc.text(params.buyer.buyer_name.toUpperCase(), pageWidth / 2, cursorY, { align: "center" });
  cursorY += 5.5;

  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(80, 80, 80);
  doc.text(
    `CODE: ${params.buyer.company_code || "-"}  |  CHANNEL: ${params.buyer.channel || "-"}`,
    pageWidth / 2,
    cursorY,
    { align: "center" }
  );
  cursorY += 8;

  const cd = params.buyer.company_details;

  cursorY = drawSectionHeading(doc, "COMPANY DETAILS", margin, cursorY);
  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    body: [
      ["Legal Company Name", cd?.company_name || params.buyer.buyer_name || "-"],
      ["Company Code", params.buyer.company_code || "-"],
      ["Channel", params.buyer.channel || "-"],
      ["CO Reg No. / Tax No.", `${cd?.co_reg_num || "-"}  /  ${cd?.tax_num || "-"}`],
      ["Email / Phone", `${cd?.email || "-"}  /  ${cd?.phone || "-"}`],
    ],
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 8,
      cellPadding: 2.2,
      textColor: [20, 20, 20],
      lineColor: [210, 210, 210],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: 48, fontStyle: "bold", fillColor: [245, 247, 245] },
      1: { cellWidth: 134 },
    },
  });
  cursorY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY) + 8;

  cursorY = drawSectionHeading(doc, "BRANDS LISTED", margin, cursorY);
  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    head: [["#", "Brand Name"]],
    body:
      params.listedBrands.length > 0
        ? params.listedBrands.map((b, i) => [String(i + 1), b])
        : [["-", "No brands listed in buyer sheets yet"]],
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 8,
      cellPadding: 2.2,
      textColor: [20, 20, 20],
      lineColor: [210, 210, 210],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [28, 40, 24],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    columnStyles: {
      0: { cellWidth: 12, halign: "center" },
      1: { cellWidth: 170 },
    },
  });
  cursorY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY) + 8;

  cursorY = drawSectionHeading(doc, "COMPANY CHAINS", margin, cursorY);
  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    head: [["#", "Chain Name", "Outlets / Addresses"]],
    body:
      params.chains.length > 0
        ? params.chains.map((c, i) => [String(i + 1), c.chain_name, String(c.qty_outlet ?? 0)])
        : [["-", "No chains configured", "-"]],
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 8,
      cellPadding: 2.2,
      textColor: [20, 20, 20],
      lineColor: [210, 210, 210],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [28, 40, 24],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    columnStyles: {
      0: { cellWidth: 12, halign: "center" },
      1: { cellWidth: 130 },
      2: { cellWidth: 40, halign: "center" },
    },
  });

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}

export async function generateSupplierProfilePdfBlobUrl(params: {
  supplier: SupplierRecord;
  brands: SupplierBrandRecord[];
  addresses: SupplierAddressRecord[];
}): Promise<string> {
  const { doc, margin, pageWidth, cursorY: startY } = await createProfilePdfBase("SUPPLIER PROFILE");
  let cursorY = startY;

  doc.setFont("courier", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(20, 20, 20);
  doc.text(params.supplier.supplier_name.toUpperCase(), pageWidth / 2, cursorY, { align: "center" });
  cursorY += 5.5;

  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(80, 80, 80);
  doc.text(
    `CODE: ${params.supplier.company_code || "-"}  |  CHANNEL: ${params.supplier.channel || "-"}`,
    pageWidth / 2,
    cursorY,
    { align: "center" }
  );
  cursorY += 8;

  const cd = params.supplier.company_details;

  cursorY = drawSectionHeading(doc, "COMPANY DETAILS", margin, cursorY);
  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    body: [
      ["Legal Company Name", cd?.company_name || params.supplier.supplier_name || "-"],
      ["Company Code", params.supplier.company_code || "-"],
      ["Channel", params.supplier.channel || "-"],
      ["CO Reg No. / Tax No.", `${cd?.co_reg_num || "-"}  /  ${cd?.tax_num || "-"}`],
      ["Email / Phone", `${cd?.email || params.supplier.email || "-"}  /  ${cd?.phone || params.supplier.phone || "-"}`],
      ["Contact Person", params.supplier.contact_person || "-"],
    ],
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 8,
      cellPadding: 2.2,
      textColor: [20, 20, 20],
      lineColor: [210, 210, 210],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: 48, fontStyle: "bold", fillColor: [245, 247, 245] },
      1: { cellWidth: 134 },
    },
  });
  cursorY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY) + 8;

  cursorY = drawSectionHeading(doc, "BRANDS LISTED", margin, cursorY);
  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    head: [["#", "Brand Name", "Addresses"]],
    body:
      params.brands.length > 0
        ? params.brands.map((b, i) => [String(i + 1), b.brand_name, String(b.qty_address ?? 0)])
        : [["-", "No brands listed", "-"]],
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 8,
      cellPadding: 2.2,
      textColor: [20, 20, 20],
      lineColor: [210, 210, 210],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [28, 40, 24],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    columnStyles: {
      0: { cellWidth: 12, halign: "center" },
      1: { cellWidth: 130 },
      2: { cellWidth: 40, halign: "center" },
    },
  });
  cursorY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY) + 8;

  cursorY = drawSectionHeading(doc, "SUPPLIER ADDRESSES", margin, cursorY);
  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    head: [["#", "Type", "Brand", "Location / Address", "Country"]],
    body:
      params.addresses.length > 0
        ? params.addresses.map((a, i) => [
            String(i + 1),
            a.address_type || "-",
            a.brand_name || "-",
            [a.location_name, a.address, a.postal_code].filter(Boolean).join("\n") || "-",
            a.country || "-",
          ])
        : [["-", "-", "-", "No addresses recorded", "-"]],
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 7.5,
      cellPadding: 2,
      textColor: [20, 20, 20],
      lineColor: [210, 210, 210],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [28, 40, 24],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      1: { cellWidth: 26 },
      2: { cellWidth: 30 },
      3: { cellWidth: 92 },
      4: { cellWidth: 24 },
    },
  });

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}


async function fetchImageAsDataUrl(url: string): Promise<{ dataUrl: string; format: "PNG" | "JPEG" } | null> {
  const clean = String(url || "").trim();
  if (!clean) return null;
  try {
    const res = await fetch(clean);
    if (!res.ok) return null;
    const blob = await res.blob();
    const format: "PNG" | "JPEG" = blob.type.includes("png") ? "PNG" : "JPEG";
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Image read failed"));
      reader.readAsDataURL(blob);
    });
    return dataUrl ? { dataUrl, format } : null;
  } catch {
    return null;
  }
}


export async function generateCatalogProductPdfBlobUrl(params: {
  product: CatalogProductRecord;
  sameBrandProducts: CatalogProductRecord[];
}): Promise<string> {
  const { product, sameBrandProducts } = params;
  const { doc, margin, pageWidth, cursorY: startY } = await createProfilePdfBase("PRODUCT SPEC");
  let cursorY = startY;

  const mainPhoto = await fetchImageAsDataUrl(product.image_url);
  const photoBoxSize = 40;

  if (mainPhoto) {
    doc.setDrawColor(210, 210, 210);
    doc.setLineWidth(0.3);
    doc.rect(margin, cursorY, photoBoxSize, photoBoxSize);
    doc.addImage(mainPhoto.dataUrl, mainPhoto.format, margin + 1, cursorY + 1, photoBoxSize - 2, photoBoxSize - 2);
  } else {
    doc.setDrawColor(210, 210, 210);
    doc.setLineWidth(0.3);
    doc.rect(margin, cursorY, photoBoxSize, photoBoxSize);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(140, 140, 140);
    doc.text("NO PHOTO", margin + photoBoxSize / 2, cursorY + photoBoxSize / 2 + 1, { align: "center" });
  }

  const infoX = margin + photoBoxSize + 6;
  const maxTextW = pageWidth - margin - infoX;

  doc.setFont("courier", "bold");
  doc.setFontSize(12);
  doc.setTextColor(20, 20, 20);
  const titleLines = doc.splitTextToSize((product.product_name || product.sku).toUpperCase(), maxTextW);
  doc.text(titleLines, infoX, cursorY + 5);

  let metaY = cursorY + 5 + titleLines.length * 5.2 + 2;
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(60, 60, 60);
  const channels = [
    product.sell_b2b !== false ? "B2B" : "",
    product.sell_b2c ? "B2C" : "",
    product.sell_tiktok ? "TikTok" : "",
    product.sell_shopee ? "Shopee" : "",
  ].filter(Boolean);
  const channelLabel = channels.length > 0 ? channels.join(", ") : "-";
  const metaRows = [
    `SKU: ${product.sku}`,
    `Brand: ${product.brand || "-"}`,
    `Sell Channel: ${channelLabel}`,
    `Status: ${product.status || "Active"} (${product.is_salable !== false ? "Salable" : "Non-Salable"})`,
  ];
  for (const line of metaRows) {
    doc.text(line, infoX, metaY);
    metaY += 4.8;
  }

  cursorY = Math.max(cursorY + photoBoxSize + 6, metaY + 4);

  const cartonSize =
    product.carton_l_mm || product.carton_w_mm || product.carton_h_mm
      ? `${product.carton_l_mm ?? "-"} x ${product.carton_w_mm ?? "-"} x ${product.carton_h_mm ?? "-"} mm`
      : "-";
  const singleSize =
    product.ea_facing_mm || product.ea_depth_mm || product.ea_height_mm
      ? `F ${product.ea_facing_mm ?? "-"} x D ${product.ea_depth_mm ?? "-"} x H ${product.ea_height_mm ?? "-"} mm`
      : "-";
  const displayBoxText = !product.has_display_box
    ? "No"
    : product.display_box_same_as_carton
      ? `Yes (${cartonSize})`
      : `Yes (${product.display_box_l_mm ?? "-"} x ${product.display_box_w_mm ?? "-"} x ${product.display_box_h_mm ?? "-"} mm)`;

  const packagingLabel = [product.packaging_material, product.ea_unit_type].filter(Boolean).join(" ");
  const handlingFlags = Array.isArray(product.handling_flags)
    ? product.handling_flags.filter(Boolean)
    : [];

  const packVal = product.pack_size
    ? `${product.pack_size} / ${product.uom || "CTN"}`
    : product.uom || "-";
  const shelfVal = product.shelf_life
    ? `${String(product.shelf_life).replace(/\s*months?$/i, "").trim()} Months`
    : "-";
  const singleWeightVal =
    product.single_weight_g !== null && product.single_weight_g !== undefined
      ? `${product.single_weight_g} g`
      : "-";
  const volumeVal = product.volume_ml ? String(product.volume_ml).trim() : "-";
  const cartonWeightNum = Number(product.carton_weight);
  const palletQtyNum = Number(product.pallet_size);
  const estPalletKg =
    Number.isFinite(cartonWeightNum) &&
    cartonWeightNum > 0 &&
    Number.isFinite(palletQtyNum) &&
    palletQtyNum > 0
      ? ((cartonWeightNum / 1000) * palletQtyNum + 25).toFixed(1)
      : null;
  const palletCombinedVal =
    product.pallet_size !== null && product.pallet_size !== undefined
      ? estPalletKg
        ? `${product.pallet_size} CTN (Est. ~${estPalletKg} kg incl. pallet)`
        : `${product.pallet_size} CTN`
      : "-";

  const specRows: Array<Array<string | { content: string; colSpan?: number }>> = [
    ["Pack / UOM", packVal, "Unit Packaging", packagingLabel || "-"],
    ["Single Barcode", product.single_barcode || "-", "Carton Barcode", product.carton_barcode || "-"],
    ["Single Weight", singleWeightVal, "Carton Weight", product.carton_weight ? `${product.carton_weight} g` : "-"],
    ["Volume / Net", volumeVal, "Display Box", displayBoxText],
    ["Single Size", singleSize, "Carton Size", cartonSize],
    ["Category", product.category || "-", "Shelf Life", shelfVal],
    ["Storage", product.storage_condition || "-", "Pallet Size & Wt", palletCombinedVal],
  ];
  if (product.description) {
    specRows.push(["Description", { content: product.description, colSpan: 3 }]);
  }

  cursorY = drawSectionHeading(doc, "PRODUCT DETAILS & MEASUREMENTS", margin, cursorY);
  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    body: specRows,
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 7.5,
      cellPadding: 2,
      textColor: [20, 20, 20],
      lineColor: [210, 210, 210],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: 34, fontStyle: "bold", fillColor: [245, 247, 245] },
      1: { cellWidth: 57 },
      2: { cellWidth: 34, fontStyle: "bold", fillColor: [245, 247, 245] },
      3: { cellWidth: 57 },
    },
  });

  cursorY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY) + 8;

  if (sameBrandProducts.length > 0) {
    const others = sameBrandProducts.slice(0, 25);
    const otherPhotos = await Promise.all(others.map((o) => fetchImageAsDataUrl(o.image_url)));

    cursorY = drawSectionHeading(
      doc,
      `OTHER PRODUCTS — ${(product.brand || "SAME BRAND").toUpperCase()}`,
      margin,
      cursorY
    );

    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      head: [["Photo", "SKU", "Product Name", "Pack / UOM", "Status"]],
      body: others.map((o) => [
        "",
        o.sku,
        (o.product_name || "").toUpperCase(),
        o.pack_size ? `${o.pack_size} / ${o.uom}` : o.uom || "-",
        o.status || "Active",
      ]),
      theme: "grid",
      styles: {
        font: "courier",
        fontSize: 7.5,
        cellPadding: 2,
        minCellHeight: 13,
        textColor: [20, 20, 20],
        lineColor: [210, 210, 210],
        lineWidth: 0.2,
        valign: "middle",
      },
      headStyles: {
        fillColor: [28, 40, 24],
        textColor: [255, 255, 255],
        fontStyle: "bold",
        minCellHeight: 7,
      },
      columnStyles: {
        0: { cellWidth: 15, halign: "center" },
        1: { cellWidth: 32 },
        2: { cellWidth: 85 },
        3: { cellWidth: 28 },
        4: { cellWidth: 22 },
      },
      didDrawCell: (data) => {
        if (data.section === "body" && data.column.index === 0) {
          const img = otherPhotos[data.row.index];
          if (img) {
            const size = 10;
            const x = data.cell.x + (data.cell.width - size) / 2;
            const y = data.cell.y + (data.cell.height - size) / 2;
            doc.addImage(img.dataUrl, img.format, x, y, size, size);
          }
        }
      },
    });
  }

  // Bottom Footer: Handling Icons + HSG Global Pte Ltd notice
  const pageCount = doc.getNumberOfPages();
  doc.setPage(pageCount);
  const lastTableY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY;
  if (lastTableY > 250) {
    doc.addPage();
  }

  const footerTopY = handlingFlags.length > 0 ? 256 : 274;
  if (handlingFlags.length > 0) {
    doc.setFont("courier", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(60, 60, 60);
    doc.text("HANDLING PRECAUTIONS", margin, footerTopY);

    let iconX = margin;
    const iconY = footerTopY + 2;
    const boxSize = 11;
    const gap = 16;

    for (const flag of handlingFlags.slice(0, 6)) {
      doc.setDrawColor(40, 40, 40);
      doc.setLineWidth(0.35);
      doc.rect(iconX, iconY, boxSize, boxSize);

      const cx = iconX + boxSize / 2;
      const cy = iconY + boxSize / 2;
      const lower = flag.toLowerCase();

      if (lower.includes("fragile")) {
        // Wine glass outline
        doc.line(cx - 2.2, cy - 3, cx + 2.2, cy - 3);
        doc.line(cx - 2.2, cy - 3, cx - 1.4, cy);
        doc.line(cx + 2.2, cy - 3, cx + 1.4, cy);
        doc.line(cx - 1.4, cy, cx + 1.4, cy);
        doc.line(cx, cy, cx, cy + 3);
        doc.line(cx - 1.8, cy + 3, cx + 1.8, cy + 3);
      } else if (lower.includes("upright")) {
        // Double up arrows
        for (const ox of [-1.8, 1.8]) {
          doc.line(cx + ox, cy + 3, cx + ox, cy - 2.8);
          doc.line(cx + ox, cy - 2.8, cx + ox - 1.2, cy - 1.2);
          doc.line(cx + ox, cy - 2.8, cx + ox + 1.2, cy - 1.2);
        }
      } else if (lower.includes("dry")) {
        // Umbrella
        doc.line(cx - 3.2, cy - 0.5, cx + 3.2, cy - 0.5);
        doc.line(cx - 3.2, cy - 0.5, cx, cy - 3.2);
        doc.line(cx + 3.2, cy - 0.5, cx, cy - 3.2);
        doc.line(cx, cy - 0.5, cx, cy + 3);
        doc.line(cx, cy + 3, cx - 1.2, cy + 3);
      } else if (lower.includes("sun") || lower.includes("heat")) {
        // Sun circle + rays
        doc.circle(cx, cy, 1.6);
        doc.line(cx, cy - 3.2, cx, cy - 2.2);
        doc.line(cx, cy + 2.2, cx, cy + 3.2);
        doc.line(cx - 3.2, cy, cx - 2.2, cy);
        doc.line(cx + 2.2, cy, cx + 3.2, cy);
      } else if (lower.includes("stack")) {
        // Crossed box
        doc.rect(cx - 2.4, cy - 2.4, 4.8, 4.8);
        doc.line(cx - 3, cy - 3, cx + 3, cy + 3);
        doc.line(cx + 3, cy - 3, cx - 3, cy + 3);
      } else {
        // Heavy / weight triangle/box
        doc.rect(cx - 2.6, cy - 1.8, 5.2, 4.2);
        doc.line(cx - 1.2, cy - 1.8, cx - 1.2, cy - 3);
        doc.line(cx + 1.2, cy - 1.8, cx + 1.2, cy - 3);
        doc.line(cx - 1.2, cy - 3, cx + 1.2, cy - 3);
      }

      doc.setFont("courier", "bold");
      doc.setFontSize(5.5);
      doc.setTextColor(40, 40, 40);
      const shortLabel = flag.split("(")[0].trim().toUpperCase();
      doc.text(shortLabel, cx, iconY + boxSize + 3, { align: "center", maxWidth: boxSize + gap - 2 });

      iconX += boxSize + gap;
    }
  }

  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 278, pageWidth - margin, 278);

  doc.setFont("courier", "normal");
  doc.setFontSize(7);
  doc.setTextColor(100, 100, 100);
  doc.text(
    "This product specification is computer-generated by HSG Global Pte Ltd for reference and operational use.",
    pageWidth / 2,
    283,
    { align: "center" }
  );

  const extraEntries = [
    { label: "FRONT", url: product.image_front_url },
    { label: "SIDE", url: product.image_side_url },
    { label: "BACK", url: product.image_back_url },
    { label: "NUTRITION", url: product.image_nutrition_url },
  ].filter((entry) => Boolean(String(entry.url || "").trim()));

  if (extraEntries.length > 0) {
    const loadedExtras = (
      await Promise.all(
        extraEntries.map(async (entry) => ({
          label: entry.label,
          img: await fetchImageAsDataUrl(entry.url),
        }))
      )
    ).filter((item): item is { label: string; img: { dataUrl: string; format: "PNG" | "JPEG" } } => Boolean(item.img));

    if (loadedExtras.length > 0) {
      doc.addPage();

      doc.setFont("courier", "bold");
      doc.setFontSize(12);
      doc.setTextColor(20, 20, 20);
      doc.text("EXTRA PHOTOS", margin, 20);
      doc.setDrawColor(200, 200, 200);
      doc.setLineWidth(0.3);
      doc.line(margin, 23, pageWidth - margin, 23);

      doc.setFont("courier", "normal");
      doc.setFontSize(8);
      doc.setTextColor(90, 90, 90);
      doc.text(
        `${(product.product_name || product.sku).toUpperCase()} (${product.sku})`,
        margin,
        29
      );

      const cellW = 86;
      const cellH = 105;
      const gap = 10;
      const gridStartY = 36;

      loadedExtras.forEach((item, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const x = margin + col * (cellW + gap);
        const y = gridStartY + row * (cellH + gap);

        doc.setDrawColor(210, 210, 210);
        doc.setLineWidth(0.3);
        doc.rect(x, y, cellW, cellH);

        const imgBoxH = cellH - 12;
        doc.addImage(item.img.dataUrl, item.img.format, x + 2, y + 2, cellW - 4, imgBoxH - 2);

        doc.setFont("courier", "bold");
        doc.setFontSize(9);
        doc.setTextColor(30, 30, 30);
        doc.text(item.label, x + cellW / 2, y + cellH - 4, { align: "center" });
      });

      doc.setDrawColor(210, 210, 210);
      doc.setLineWidth(0.3);
      doc.line(margin, 278, pageWidth - margin, 278);

      doc.setFont("courier", "normal");
      doc.setFontSize(7);
      doc.setTextColor(100, 100, 100);
      doc.text(
        "This product specification is computer-generated by HSG Global Pte Ltd for reference and operational use.",
        pageWidth / 2,
        283,
        { align: "center" }
      );
    }
  }

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}


function escapeHtml(val: unknown): string {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Renders a crisp DO Paper PNG snapshot via html2canvas and uploads it to R2
 * so Picker and Driver apps can display the DO image without a PDF viewer.
 */
export async function syncOrderDoSnapshot(order: OrderRecord): Promise<string | null> {
  if (!order?.doc_number || !order?.ref_document?.do_number) return null;
  try {
    const logoDataUrl = await getOfficialLogoDataUrl().catch(() => "/logo-official.png");
    const items =
      Array.isArray(order.order_items?.do_items) && order.order_items.do_items.length > 0
        ? order.order_items.do_items
        : order.order_items?.po_items || [];

    const b = order.buyer_details || {};
    const deliverLines = [
      (b.buyer_name || "").toUpperCase(),
      (b.chain_name || "").toUpperCase(),
      (b.location_name || "").toUpperCase(),
      (b.delivery_address || "").toUpperCase(),
      b.postal_code ? `SINGAPORE SG ${b.postal_code}` : "",
    ].filter(Boolean);

    const rowsHtml = items
      .map((it, idx) => {
        const pack = Number(it.packing || 0);
        const qtyEa = Number(it.qty || 0);
        const qtyCtn = pack > 0 ? Math.round((qtyEa / pack) * 100) / 100 : qtyEa;
        return `
          <tr>
            <td style="border:1px solid #d4d4d4;padding:6px 8px;text-align:center;">${idx + 1}</td>
            <td style="border:1px solid #d4d4d4;padding:6px 8px;font-weight:700;">${escapeHtml(it.sku || "-")}</td>
            <td style="border:1px solid #d4d4d4;padding:6px 8px;">${escapeHtml(it.product_name || "-")}</td>
            <td style="border:1px solid #d4d4d4;padding:6px 8px;text-align:center;">${qtyEa} EA</td>
            <td style="border:1px solid #d4d4d4;padding:6px 8px;text-align:center;">${qtyCtn} CTN</td>
            <td style="border:1px solid #d4d4d4;padding:6px 8px;">${escapeHtml(it.remark || "")}</td>
          </tr>
        `;
      })
      .join("");

    const container = document.createElement("div");
    container.style.position = "fixed";
    container.style.left = "-10000px";
    container.style.top = "0";
    container.style.width = "794px";
    container.style.background = "#ffffff";
    container.style.color = "#141414";
    container.style.fontFamily = "'Courier New', Courier, monospace";
    container.style.padding = "32px 36px";
    container.style.boxSizing = "border-box";

    container.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:16px;border-bottom:1px solid #d4d4d4;">
        <div style="display:flex;gap:16px;align-items:center;">
          <img src="${logoDataUrl}" style="width:128px;height:70px;object-fit:contain;" />
          <div>
            <div style="font-size:16px;font-weight:700;">HSG GLOBAL PTE LTD <span style="font-size:10px;font-weight:400;">(201627632D)</span></div>
            <div style="font-size:11px;margin-top:4px;">NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461</div>
            <div style="font-size:11px;margin-top:2px;">TEL: +65 8089 2248 | EMAIL: sales@hsg-global.com</div>
          </div>
        </div>
        <div style="border:1.5px solid #000;padding:10px 20px;font-size:15px;font-weight:700;letter-spacing:0.5px;">
          DELIVERY ORDER
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;gap:24px;margin-top:18px;font-size:12px;line-height:1.5;">
        <div style="flex:1;">
          <div style="font-weight:700;margin-bottom:4px;">DELIVER TO:</div>
          ${deliverLines.map((l) => `<div style="font-weight:${l === deliverLines[0] || l === deliverLines[1] ? "700" : "400"};">${escapeHtml(l)}</div>`).join("")}
        </div>
        <div style="min-width:250px;">
          <div><strong>D/O Number</strong> &nbsp;&nbsp;: ${escapeHtml(order.ref_document?.do_number || "-")}</div>
          <div><strong>D/O Date</strong> &nbsp;&nbsp;&nbsp;&nbsp;: ${escapeHtml(formatDateDMY(order.ref_document?.do_date || order.create_date))}</div>
          <div><strong>P/O Reference</strong> : ${escapeHtml(order.po_number || "-")}</div>
          <div><strong>Deliver Goods</strong> : ${escapeHtml(formatDateDMY(order.delivery_date))}</div>
          ${(() => {
            const extra = getFulfillmentMetaRow(
              order.fulfillment_type,
              order.ref_document?.appointment_at
            );
            return extra
              ? `<div><strong>${escapeHtml(extra[0])}</strong> : ${escapeHtml(extra[1])}</div>`
              : "";
          })()}
        </div>
      </div>

      <table style="width:100%;border-collapse:collapse;margin-top:20px;font-size:11.5px;">
        <thead>
          <tr style="background:#1c2818;color:#ffffff;">
            <th style="border:1px solid #1c2818;padding:7px 8px;width:36px;">#</th>
            <th style="border:1px solid #1c2818;padding:7px 8px;text-align:left;width:110px;">SKU</th>
            <th style="border:1px solid #1c2818;padding:7px 8px;text-align:left;">DESCRIPTION</th>
            <th style="border:1px solid #1c2818;padding:7px 8px;width:72px;">QTY EA</th>
            <th style="border:1px solid #1c2818;padding:7px 8px;width:76px;">QTY CTN</th>
            <th style="border:1px solid #1c2818;padding:7px 8px;text-align:left;width:110px;">REMARK</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div style="margin-top:28px;padding-top:10px;border-top:1px solid #d4d4d4;font-size:10.5px;color:#666;text-align:center;">
        This is a computer-generated Delivery Order by HSG Global Pte Ltd.
      </div>
    `;

    document.body.appendChild(container);
    try {
      const canvas = await html2canvas(container, {
        scale: 1.5,
        backgroundColor: "#ffffff",
        useCORS: true,
      });
      const dataUrl = canvas.toDataURL("image/png");
      const res = await uploadOrderDoImage(order.doc_number, dataUrl);
      return res.do_img_url;
    } finally {
      document.body.removeChild(container);
    }
  } catch {
    return null;
  }
}


/**
 * Renders a crisp Non-Sales DO Paper PNG snapshot via html2canvas and uploads it to R2.
 * Bill To, SOV Number, and Chargeable details are intentionally hidden from this DO paper.
 */
export async function syncNonSalesDoSnapshot(record: OrderNonSalesRecord): Promise<string | null> {
  if (!record?.id || !record?.do_number) return null;
  try {
    const logoDataUrl = await getOfficialLogoDataUrl().catch(() => "/logo-official.png");
    const items = Array.isArray(record.items) ? record.items : [];

    const deliverLines = [
      (record.recipient_name || "").toUpperCase(),
      record.recipient_phone ? `TEL: ${record.recipient_phone}` : "",
      (record.delivery_address || "").toUpperCase(),
      record.postal_code ? `SINGAPORE SG ${record.postal_code}` : "",
    ].filter(Boolean);

    const rowsHtml = items
      .map(
        (it, idx) => `
          <tr>
            <td style="border:1px solid #d4d4d4;padding:6px 8px;text-align:center;">${idx + 1}</td>
            <td style="border:1px solid #d4d4d4;padding:6px 8px;font-weight:700;">${escapeHtml(it.sku || "-")}</td>
            <td style="border:1px solid #d4d4d4;padding:6px 8px;">${escapeHtml(it.product_name || "-")}</td>
            <td style="border:1px solid #d4d4d4;padding:6px 8px;text-align:center;">${Number(it.qty) || 0} ${escapeHtml(it.uom || "CTN")}</td>
          </tr>
        `
      )
      .join("");

    const container = document.createElement("div");
    container.style.position = "fixed";
    container.style.left = "-10000px";
    container.style.top = "0";
    container.style.width = "794px";
    container.style.background = "#ffffff";
    container.style.color = "#141414";
    container.style.fontFamily = "'Courier New', Courier, monospace";
    container.style.padding = "32px 36px";
    container.style.boxSizing = "border-box";

    container.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;padding-bottom:16px;border-bottom:1px solid #d4d4d4;">
        <div style="display:flex;gap:16px;align-items:center;">
          <img src="${logoDataUrl}" style="width:128px;height:70px;object-fit:contain;" />
          <div>
            <div style="font-size:16px;font-weight:700;">HSG GLOBAL PTE LTD <span style="font-size:10px;font-weight:400;">(201627632D)</span></div>
            <div style="font-size:11px;margin-top:4px;">NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461</div>
            <div style="font-size:11px;margin-top:2px;">TEL: +65 8089 2248 | EMAIL: sales@hsg-global.com</div>
          </div>
        </div>
        <div style="border:1.5px solid #000;padding:10px 20px;font-size:15px;font-weight:700;letter-spacing:0.5px;">
          DELIVERY ORDER
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;gap:24px;margin-top:18px;font-size:12px;line-height:1.5;">
        <div style="flex:1;">
          <div style="font-weight:700;margin-bottom:4px;">DELIVER TO:</div>
          ${deliverLines.map((l, idx) => `<div style="font-weight:${idx === 0 ? "700" : "400"};">${escapeHtml(l)}</div>`).join("")}
        </div>
        <div style="min-width:250px;">
          <div><strong>D/O Number</strong> : ${escapeHtml(record.do_number)}</div>
          <div><strong>D/O Date</strong> &nbsp;&nbsp;: ${escapeHtml(formatDateDMY(record.created_at))}</div>
          <div><strong>Category</strong> &nbsp;&nbsp;: ${escapeHtml(record.purpose || "Sample")}</div>
          ${(() => {
            const extra = getFulfillmentMetaRow(record.fulfillment_type, record.appointment_at);
            return extra
              ? `<div><strong>${escapeHtml(extra[0])}</strong> : ${escapeHtml(extra[1])}</div>`
              : "";
          })()}
        </div>
      </div>

      ${
        record.delivery_instruction
          ? `<div style="margin-top:14px;padding:8px 10px;border:1px solid #d4d4d4;font-size:11.5px;">
              <strong>DELIVERY INSTRUCTION:</strong> ${escapeHtml(record.delivery_instruction)}
            </div>`
          : ""
      }

      <table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:11.5px;">
        <thead>
          <tr style="background:#1c2818;color:#ffffff;">
            <th style="border:1px solid #1c2818;padding:7px 8px;width:36px;">#</th>
            <th style="border:1px solid #1c2818;padding:7px 8px;text-align:left;width:120px;">SKU</th>
            <th style="border:1px solid #1c2818;padding:7px 8px;text-align:left;">DESCRIPTION</th>
            <th style="border:1px solid #1c2818;padding:7px 8px;width:110px;">QTY</th>
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>

      <div style="margin-top:28px;padding-top:10px;border-top:1px solid #d4d4d4;font-size:10.5px;color:#666;text-align:center;">
        This is a computer-generated Delivery Order by HSG Global Pte Ltd.
      </div>
    `;

    document.body.appendChild(container);
    try {
      const canvas = await html2canvas(container, {
        scale: 1.5,
        backgroundColor: "#ffffff",
        useCORS: true,
      });
      const dataUrl = canvas.toDataURL("image/png");
      const res = await uploadNonSalesDoSnapshot(record.id, dataUrl);
      return res.do_snapshot_url;
    } finally {
      document.body.removeChild(container);
    }
  } catch {
    return null;
  }
}

export async function generateNonSalesPdfBlobUrl(
  record: OrderNonSalesRecord,
  docType: "DO" | "GDN" | "SOV"
): Promise<string> {
  const titleLabel =
    docType === "DO"
      ? "DELIVERY ORDER"
      : docType === "GDN"
        ? "GOODS DELIVERY NOTE"
        : "STOCK OUT VOUCHER";
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const logoDataUrl = await getOfficialLogoDataUrl();
  const pageWidth = 210;
  const margin = 14;

  // Top-Left: Official HSG Global Logo + Company Details (identical to B2B DO/INV PDFs)
  const logoW = 36;
  const logoH = 20;
  doc.addImage(logoDataUrl, "PNG", margin, 10, logoW, logoH);

  const textX = margin + logoW + 6;
  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(20, 20, 20);
  const companyTitle = "HSG GLOBAL PTE LTD";
  doc.text(companyTitle, textX, 15.5);

  const titleWidth = doc.getTextWidth(`${companyTitle} `);
  doc.setFont("courier", "normal");
  doc.setFontSize(6);
  doc.text("(201627632D)", textX + titleWidth, 15.5);

  doc.setFontSize(7.5);
  doc.text("NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461", textX, 20.5);
  doc.text("TEL: +65 8089 2248 | EMAIL: sales@hsg-global.com", textX, 25);

  // Top-Right: Bordered Document Type Box
  const boxW = 54;
  const boxH = 12;
  const boxX = pageWidth - margin - boxW;
  const boxY = 12;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(boxX, boxY, boxW, boxH);

  doc.setFont("courier", "bold");
  doc.setFontSize(titleLabel.length >= 16 ? 8.5 : 10.5);
  doc.setTextColor(0, 0, 0);
  doc.text(titleLabel, boxX + boxW / 2, boxY + 7.5, { align: "center" });

  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 34, pageWidth - margin, 34);

  let cursorY = 40;

  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text(docType === "DO" ? "DELIVER TO :" : "RECIPIENT / DELIVER TO :", margin, cursorY);

  const deliverLines = [
    (record.recipient_name || "").toUpperCase(),
    record.recipient_phone ? `TEL: ${record.recipient_phone}` : "",
    (record.delivery_address || "").toUpperCase(),
    record.postal_code ? `SINGAPORE SG ${record.postal_code}` : "",
  ].filter(Boolean);

  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  let leftY = cursorY + 4.5;
  for (let i = 0; i < deliverLines.length; i++) {
    doc.setFont("courier", i === 0 ? "bold" : "normal");
    const wrapped = doc.splitTextToSize(deliverLines[i], 92);
    doc.text(wrapped, margin, leftY);
    leftY += wrapped.length * 4.2;
  }

  const rightX = pageWidth - margin - 68;
  let rightY = cursorY;
  const extraMeta = getFulfillmentMetaRow(record.fulfillment_type, record.appointment_at);
  const metaRows: Array<[string, string]> =
    docType === "DO"
      ? [
          ["D/O Number", record.do_number],
          ["D/O Date", formatDateDMY(record.created_at)],
          ["Category", record.purpose || "Sample"],
          ...(extraMeta ? [extraMeta] : []),
        ]
      : docType === "GDN"
        ? [
            ["GDN Number", `GDN-${record.do_number}`],
            ["D/O Number", record.do_number],
            ["Delivered", formatDateDMY(record.delivered_at || record.updated_at)],
            ["Category", record.purpose || "Sample"],
          ]
        : [
            ["SOV Ref No.", record.sov_number || "-"],
            ["GDN Number", `GDN-${record.do_number}`],
            ["D/O Number", record.do_number],
            ["D/O Date", formatDateDMY(record.created_at)],
            ["Category", record.purpose || "Sample"],
            ["Billing", record.is_chargeable ? "Chargeable" : "Non-Chargeable"],
          ];

  for (const [k, v] of metaRows) {
    doc.setFont("courier", "bold");
    doc.text(`${k}:`, rightX, rightY);
    doc.setFont("courier", "normal");
    doc.text(String(v || "-"), rightX + 26, rightY);
    rightY += 4.8;
  }

  cursorY = Math.max(leftY, rightY) + 4;

  if (record.delivery_instruction) {
    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    const instrLines = doc.splitTextToSize(
      `DELIVERY INSTRUCTION: ${record.delivery_instruction}`,
      pageWidth - margin * 2
    );
    doc.text(instrLines, margin, cursorY);
    cursorY += instrLines.length * 4.2 + 3;
  }

  const itemsTotal = (record.items || []).reduce((sum, it) => {
    const deliv = Number(it.delivered_qty ?? it.qty) || 0;
    const ret = Number(it.returned_qty || 0);
    const net = Math.max(0, deliv - ret);
    const unitPrice = Number(it.unit_price) || 0;
    return sum + Number(it.total_price ?? net * unitPrice);
  }, 0);

  autoTable(doc, {
    startY: cursorY,
    margin: { left: margin, right: margin },
    head:
      docType === "DO" || docType === "GDN"
        ? [["#", "SKU", "DESCRIPTION", docType === "GDN" ? "DELIVERED" : "QTY"]]
        : [["#", "SKU", "DESCRIPTION", "DELIV", "STK IN", "NET OUT", "UNIT PRICE", "AMOUNT"]],
    body: (record.items || []).map((it, idx) => {
      const qty = Number(it.qty) || 0;
      const deliv = Number(it.delivered_qty ?? qty) || 0;
      const ret = Number(it.returned_qty || 0);
      const net = Math.max(0, deliv - ret);
      const unitPrice = Number(it.unit_price) || 0;
      const lineTotal = Number(it.total_price ?? net * unitPrice);
      return docType === "DO" || docType === "GDN"
        ? [
            String(idx + 1),
            it.sku || "-",
            it.product_name || "-",
            `${docType === "GDN" ? deliv : qty} ${it.uom || "EA"}`,
          ]
        : [
            String(idx + 1),
            it.sku || "-",
            it.product_name || "-",
            `${deliv}`,
            `${ret}`,
            `${net}`,
            `$${unitPrice.toFixed(2)}`,
            `$${lineTotal.toFixed(2)}`,
          ];
    }),
    styles: { font: "courier", fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: [28, 40, 24], textColor: 255, fontStyle: "bold" },
    columnStyles:
      docType === "DO" || docType === "GDN"
        ? {
            0: { cellWidth: 12, halign: "center" },
            1: { cellWidth: 34, fontStyle: "bold" },
            3: { cellWidth: 28, halign: "center" },
          }
        : {
            0: { cellWidth: 10, halign: "center" },
            1: { cellWidth: 28, fontStyle: "bold" },
            3: { cellWidth: 16, halign: "center" },
            4: { cellWidth: 16, halign: "center" },
            5: { cellWidth: 18, halign: "center" },
            6: { cellWidth: 24, halign: "right" },
            7: { cellWidth: 24, halign: "right" },
          },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  cursorY = ((doc as any).lastAutoTable?.finalY || cursorY + 20) + 6;

  if (docType === "SOV") {
    doc.setFont("courier", "bold");
    doc.setFontSize(9.5);
    doc.text(`TOTAL STOCK OUT AMOUNT: $${itemsTotal.toFixed(2)}`, pageWidth - margin, cursorY, {
      align: "right",
    });
    cursorY += 6;
    if (record.remark) {
      doc.setFont("courier", "bold");
      doc.setFontSize(8.5);
      const remLines = doc.splitTextToSize(`REMARK: ${record.remark}`, pageWidth - margin * 2);
      doc.text(remLines, margin, cursorY);
      cursorY += remLines.length * 4.2 + 4;
    }

    if (record.is_chargeable) {
      doc.setFont("courier", "bold");
      doc.setFontSize(9);
      doc.text(
        `BILL TO: ${record.bill_to || "-"} (${record.charge_split_mode === "split" ? "Split" : "Single Party 100%"})`,
        margin,
        cursorY
      );
      cursorY += 5;

      autoTable(doc, {
        startY: cursorY,
        margin: { left: margin, right: margin },
        head: [["#", "TYPE", "PARTY / CODE", "PARTICULARS", "SHARE", "AMT", "INV / DEBIT REF"]],
        body: (record.bill_particulars || []).map((bp, idx) => [
          String(idx + 1),
          bp.party_type || "-",
          `${bp.company_code ? `[${bp.company_code}] ` : ""}${bp.party_name || "-"}`,
          bp.particulars || "-",
          bp.share_pct !== null && bp.share_pct !== undefined ? `${bp.share_pct}%` : "-",
          bp.amount !== null && bp.amount !== undefined ? `$${Number(bp.amount).toFixed(2)}` : "-",
          bp.ref_number || "-",
        ]),
        styles: { font: "courier", fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [28, 40, 24], textColor: 255, fontStyle: "bold" },
      });
    }
  }

  if (docType === "DO") {
    if (cursorY > 236) {
      doc.addPage();
    } else {
      doc.setPage(doc.getNumberOfPages());
    }
    const receiverName = (record.recipient_name?.trim() || "RECEIVER").toUpperCase();
    const sigLineY = 258;
    const leftSigX = margin;
    const rightSigX = 118;
    const sigWidth = 78;

    doc.setDrawColor(120, 120, 120);
    doc.setLineWidth(0.3);
    doc.line(leftSigX, sigLineY, leftSigX + sigWidth, sigLineY);
    doc.line(rightSigX, sigLineY, rightSigX + sigWidth, sigLineY);

    doc.setFont("courier", "bold");
    doc.setFontSize(8);
    doc.setTextColor(20, 20, 20);
    doc.text("HSG GLOBAL PTE LTD", leftSigX, sigLineY + 4.5);
    const receiverLines = doc.splitTextToSize(receiverName, sigWidth) as string[];
    doc.text(receiverLines, rightSigX, sigLineY + 4.5);

    doc.setFont("courier", "normal");
    doc.setFontSize(7);
    doc.setTextColor(90, 90, 90);
    doc.text("Authorized Signature & Stamp", leftSigX, sigLineY + 8.5);
    const receiverSubY = sigLineY + 4.5 + receiverLines.length * 3.8;
    doc.text("Receiver Signature & Date", rightSigX, receiverSubY);
  }

  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 100, 100);
  doc.text(
    `This ${titleLabel.toLowerCase()} is computer-generated by HSG Global Pte Ltd.`,
    pageWidth / 2,
    283,
    { align: "center" }
  );

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}

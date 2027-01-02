import jsPDF from "jspdf";
import autoTable, { applyPlugin } from "jspdf-autotable";
import html2canvas from "html2canvas";
import QRCode from "qrcode";
import mammoth from "mammoth";
import * as pdfjsLib from "pdfjs-dist";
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
  type AuthAccountRecord,
  type B2BPrintConfig,
  type ConsignmentOrderRecord,
  type ConsignmentScanSaleRecord,
} from "../../Panel/src/lib/api";
import {
  getPortalOrderLineItems,
  type PortalOrderItem,
  type PortalOrderRecord,
  type PortalPriceItem,
  type PortalProduct,
} from "../../Trade/src/api";

import {
  DEFAULT_COMPANY_DETAILS,
  getSharedCompanyDetails,
  type CompanyDetails,
} from "./companyDetails";

let activeCompany: CompanyDetails = DEFAULT_COMPANY_DETAILS;

try {
  applyPlugin(jsPDF);
} catch {
  // Ignored if already applied
}

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString();

let cachedOfficialLogoDataUrl: string | null = null;

async function getOfficialLogoDataUrl(): Promise<string> {
  activeCompany = await getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS);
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

export function formatUnifiedInvDisplay(
  ref?: Record<string, unknown> | null,
  fallback?: string
): string {
  const r = ref || {};
  const invRaw = String(r.orbit_inv_number || r.inv_number || r.cn_number || fallback || "").trim();
  const invClean = invRaw.replace(/\s*\(\s*-\s*\)\s*/g, "").replace(/\s*\(([^)]+)\)\s*/g, " $1").trim();
  const mil = String(r.million_inv_number || r.million_cn_number || "").trim();
  if (invClean) {
    if (mil && !invClean.includes(mil)) return `${invClean} ${mil}`;
    return invClean;
  }
  const displayRaw = String(r.inv_display || r.cn_display || "").trim();
  if (displayRaw) {
    return displayRaw
      .replace(/\s*\(\s*-\s*\)\s*/g, "")
      .replace(/\s*\(([^)]+)\)\s*/g, " $1")
      .trim();
  }
  return mil || "-";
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

function renderMarkerMarkDataUrl(markLabel: string): string | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = 480;
  canvas.height = 480;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((-7 * Math.PI) / 180);

  // Hand-drawn marker circle around the letter
  ctx.beginPath();
  ctx.ellipse(0, 2, 185, 175, 0.08, 0.15, Math.PI * 1.95);
  ctx.strokeStyle = "#b8b8b8";
  ctx.lineWidth = 16;
  ctx.lineCap = "round";
  ctx.stroke();

  ctx.font =
    '700 220px "Arial Rounded MT Bold", "Marker Felt", "Comic Sans MS", "Segoe Print", ui-rounded, cursive, sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#b8b8b8";
  ctx.fillText(markLabel, 0, 8);
  return canvas.toDataURL("image/png");
}

function drawStandardCompanyHeader(
  doc: jsPDF,
  logoDataUrl: string,
  company: Pick<CompanyDetails, "company_name" | "reg_no" | "address" | "phone" | "email">,
  docBoxTitle: string
): void {
  const pageWidth = 210;
  const margin = 14;

  const logoW = 36;
  const logoH = 20;
  doc.addImage(logoDataUrl, "PNG", margin, 10, logoW, logoH);

  const textX = margin + logoW + 6;
  const boxW = 54;
  const boxH = 12;
  const boxX = pageWidth - margin - boxW;
  const boxY = 12;
  const maxTextW = boxX - textX - 4;

  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(20, 20, 20);
  const companyTitle = company.company_name || "HSG GLOBAL PTE LTD";
  doc.text(companyTitle, textX, 15.5);

  const titleWidth = doc.getTextWidth(`${companyTitle} `);
  doc.setFont("courier", "normal");
  doc.setFontSize(6);
  doc.text(`(${company.reg_no || "201627632D"})`, textX + titleWidth, 15.5);

  doc.setFontSize(7.5);
  const addrLines = doc.splitTextToSize(company.address || "", maxTextW) as string[];
  doc.text(addrLines.slice(0, 2), textX, 20.5);
  const telY = addrLines.length > 1 ? 28.2 : 25;
  doc.text(`TEL: ${company.phone} | EMAIL: ${company.email}`, textX, telY);

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(boxX, boxY, boxW, boxH);

  doc.setFont("courier", "bold");
  doc.setFontSize(
    docBoxTitle.length >= 16 ? 8.5 : docBoxTitle === "GOODS DELIVERY NOTE" ? 9 : 10.5
  );
  doc.setTextColor(0, 0, 0);
  doc.text(docBoxTitle, boxX + boxW / 2, boxY + 7.5, { align: "center" });

  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 34, pageWidth - margin, 34);
}

function stampHeaderPageNumbers(doc: jsPDF, margin = 14): void {
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    doc.text(`Page ${p} of ${totalPages}`, 210 - margin, 29.5, { align: "right" });
  }
}

function drawPdfHeader(
  doc: jsPDF,
  order: OrderRecord,
  docType: B2BDocType,
  logoDataUrl: string,
  titleOverride?: string,
  isReturn?: boolean,
  markLabel?: string
): number {
  const pageWidth = 210;
  const margin = 14;
  const docTitle = titleOverride || DOC_TITLES[docType];

  if (docType === "DO" && markLabel) {
    const markerUrl = renderMarkerMarkDataUrl(markLabel);
    if (markerUrl) {
      const sizeMm = 56;
      doc.addImage(markerUrl, "PNG", 58 - sizeMm / 2, 224 - sizeMm / 2, sizeMm, sizeMm);
    }
  }

  drawStandardCompanyHeader(
    doc,
    logoDataUrl,
    {
      ...activeCompany,
      company_name: "HSG GLOBAL PTE LTD",
      reg_no: "201627632D",
    },
    docTitle
  );

  // Section 2: Billing / Deliver To (Left) & Document Details (Right)
  const sectionStartY = 40;
  let leftBottomY = sectionStartY + 18;

  if (docType === "INV") {
    const legalBuyerName = order.buyer_details?.buyer_name?.trim() || "-";
    const billingAddress = order.buyer_details?.billing_address?.trim() || "";
    const chainName =
      order.buyer_details?.chain_name?.trim() || order.buyer_details?.buyer_name || "-";
    const locationName = order.buyer_details?.location_name?.trim() || "";
    const deliveryAddress = order.buyer_details?.delivery_address?.trim() || "";
    const hasGdn = Boolean(order.ref_document?.gdn_number) || (order.order_items?.gdn_items?.length || 0) > 0;
    const invDeliveredDate =
      hasGdn && order.pod_details?.delivered_at
        ? formatDateDMY(order.pod_details.delivered_at)
        : order.ref_document?.do_date
        ? formatDateDMY(order.ref_document.do_date)
        : formatDateDMY(order.delivery_date);

    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(0, 0, 0);
    doc.text("BILLING TO :", margin, sectionStartY);
    const buyerLines = doc.splitTextToSize(legalBuyerName.toUpperCase(), 92) as string[];
    doc.text(buyerLines, margin, sectionStartY + 4.5);

    const billingY = sectionStartY + 4.5 + buyerLines.length * 4;
    let deliverHeaderY = billingY + 3;
    if (billingAddress) {
      doc.setFont("courier", "normal");
      doc.setFontSize(8);
      const billingLines = doc.splitTextToSize(billingAddress.toUpperCase(), 92) as string[];
      doc.text(billingLines, margin, billingY);
      deliverHeaderY = billingY + billingLines.length * 4 + 3;
    }
    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    doc.text(isReturn ? "COLLECT LOCATION :" : "GOODS DELIVER TO :", margin, deliverHeaderY);
    const deliverTarget = locationName
      ? `${chainName} - ${locationName}`
      : deliveryAddress || chainName;
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    const deliverLines = doc.splitTextToSize(deliverTarget.toUpperCase(), 92) as string[];
    doc.text(deliverLines, margin, deliverHeaderY + 4.5);
    const onDateY = deliverHeaderY + 4.5 + deliverLines.length * 4;
    doc.text(`on ${invDeliveredDate}.`, margin, onDateY);
    leftBottomY = onDateY + 5;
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

  // Right Metadata Block (Aligned to right edge with ~34mm value space for "CENTS FOURTEEN ONLY")
  const metaX = 132;
  const valX = 162;
  const rows: Array<[string, string]> = [];

  if (isReturn) {
    if (docType === "INV") {
      rows.push([
        "CN Number      :",
        formatUnifiedInvDisplay(order.ref_document as Record<string, unknown>),
      ]);
      rows.push([
        "CN Date        :",
        order.final_invoice?.inv_date ? formatDateDMY(order.final_invoice.inv_date) : "-",
      ]);
      rows.push(["RTV Reference  :", order.po_number]);
      rows.push(["GRTN Reference :", order.ref_document?.gdn_number || "-"]);
      rows.push(["Collection Date:", formatDateDMY(order.delivery_date)]);
    } else if (docType === "GDN") {
      rows.push(["GRTN Number    :", order.ref_document?.gdn_number || "-"]);
      rows.push(["Collection Date:", formatDateDMY(order.delivery_date)]);
      rows.push(["RTV Reference  :", order.po_number]);
    } else {
      rows.push(["RTV Number     :", order.po_number]);
      rows.push(["RTV Date       :", formatDateDMY(order.create_date)]);
      rows.push(["Collection Date:", formatDateDMY(order.delivery_date)]);
    }
  } else if (docType === "INV") {
    const termsDays = Number(
      (order.buyer_details as Record<string, unknown> | undefined)
        ?.payment_terms_days ?? 30
    );

    rows.push([
      "Invoice Number :",
      formatUnifiedInvDisplay(order.ref_document as Record<string, unknown>),
    ]);
    rows.push([
      "Invoice Date   :",
      order.final_invoice?.inv_date ? formatDateDMY(order.final_invoice.inv_date) : "-",
    ]);
    rows.push(["Payment Terms  :", termsDays > 0 ? `${termsDays} Days` : "Cash Sales"]);
    rows.push(["PO Reference   :", order.po_number]);
    rows.push(["DO Reference   :", order.ref_document?.do_number || "-"]);
  } else if (docType === "GDN") {
    const gdnDeliveredDate = order.pod_details?.delivered_at
      ? formatDateDMY(order.pod_details.delivered_at)
      : formatDateDMY(order.delivery_date);

    rows.push(["GRN Number     :", order.ref_document?.gdn_number || "-"]);
    rows.push(["Delivered Date :", gdnDeliveredDate]);
    rows.push(["PO Reference   :", order.po_number]);
    rows.push(["DO Reference   :", order.ref_document?.do_number || "-"]);
  } else if (docType === "DO") {
    rows.push(["DO Number      :", order.ref_document?.do_number || "-"]);
    rows.push(["PO Reference   :", order.po_number]);
    rows.push(["Delivery Date  :", formatDateDMY(order.delivery_date)]);
    const extraMeta = getFulfillmentMetaRow(
      order.fulfillment_type,
      order.ref_document?.appointment_at
    );
    if (extraMeta) {
      rows.push([`${extraMeta[0].padEnd(15, " ")}:`, extraMeta[1]]);
    }
  } else {
    rows.push(["PO Number      :", order.po_number]);
    rows.push(["Create Date    :", formatDateDMY(order.create_date)]);
    rows.push(["Delivery Date  :", formatDateDMY(order.delivery_date)]);
  }

  doc.setFontSize(8);
  let rowY = sectionStartY;
  for (const [label, value] of rows) {
    doc.setFont("courier", "bold");
    doc.text(label, metaX, rowY);
    doc.setFont("courier", "normal");
    const valLines = doc.splitTextToSize(String(value || "-"), 196 - valX) as string[];
    doc.text(valLines, valX, rowY);
    rowY += Math.max(1, valLines.length) * 4.5;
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
  isReturn?: boolean,
  markLabel?: string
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
  const startY = drawPdfHeader(doc, order, docType, logoDataUrl, titleOverride, isReturn, markLabel);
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
        `${isZeroTax ? "* " : ""}$${amount.toFixed(2)}`,
      ];
    }
    const formatItemRemark = (it: { remark?: string; remarks?: string[] }) =>
      Array.isArray(it.remarks) && it.remarks.length > 0
        ? it.remarks.map((r) => String(r || "").trim()).filter(Boolean).slice(0, 5).join("\n")
        : String(it.remark || "");

    if (isDo) {
      const qty = Number(item.qty || 0);
      const skuUpper = String(item.sku || "").trim().toUpperCase();
      const rawPack = Number(item.packing || 0);
      const hasValidPack = Boolean(skuUpper) && skuUpper !== "BCRS" && rawPack > 0;
      const uomUpper = (item.uom || "EA").trim().toUpperCase();
      const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2));
      const qtyEa = uomUpper === "CTN" && hasValidPack ? qty * rawPack : qty;
      const qtyCtnCell = !hasValidPack
        ? ""
        : `${fmt(uomUpper === "CTN" ? qty : qty / rawPack)} CTN`;
      return [
        String(idx + 1),
        item.sku,
        item.product_name,
        `${fmt(qtyEa)} EA`,
        qtyCtnCell,
        formatItemRemark(item as { remark?: string; remarks?: string[] }),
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
        formatItemRemark(item as { remark?: string; remarks?: string[] }) || disc?.remark || "",
      ];
    }
    return [
      String(idx + 1),
      item.sku,
      item.product_name,
      item.uom || "CTN",
      String(item.qty),
      formatItemRemark(item as { remark?: string; remarks?: string[] }),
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
export async function generateOriginalPoPdfBlobUrl(
  poSnapshotUrls: string[]
): Promise<string | null> {
  const loaded = (
    await Promise.all(
      poSnapshotUrls.map((url, idx) => fetchImageForPdf(url, `PO Page ${idx + 1}`))
    )
  ).filter((x): x is LoadedPdfImage => x !== null);
  if (loaded.length === 0) return null;

  const doc = new jsPDF({ unit: "mm", format: "a4" });
  loaded.forEach((img, idx) => {
    if (idx > 0) doc.addPage();
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const scale = Math.min((pageW - 10) / img.width, (pageH - 10) / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    doc.addImage(img.dataUrl, img.format, (pageW - w) / 2, (pageH - h) / 2, w, h);
  });
  return doc.output("bloburl").toString();
}

function withConsignmentDoRemarks(order: OrderRecord): OrderRecord {
  const isConsignment =
    order.channel === "Consignment" ||
    String(order.po_number || "").startsWith("CO");
  if (!isConsignment) return order;

  const mapItems = (list: OrderLineItem[] | undefined) =>
    (Array.isArray(list) ? list : []).map((it) => {
      const rec = it as unknown as Record<string, unknown>;
      const stockNo = String(rec.stock_number || "").trim();
      if (!stockNo) return it;
      const existingRemark = String(it.remark || "").trim();
      if (existingRemark.toLowerCase().includes(stockNo.toLowerCase())) return it;
      const stockNote = `Stock No: ${stockNo}`;
      const nextRemark = existingRemark ? `${existingRemark}\n${stockNote}` : stockNote;
      const nextRemarks = Array.isArray(it.remarks)
        ? [...it.remarks.filter((r) => !/stock\s*no/i.test(String(r))), stockNote]
        : undefined;
      return {
        ...it,
        remark: nextRemark,
        ...(nextRemarks ? { remarks: nextRemarks } : {}),
      };
    });

  return {
    ...order,
    order_items: {
      ...order.order_items,
      po_items: mapItems(order.order_items?.po_items),
      do_items: mapItems(order.order_items?.do_items),
    },
  };
}

export async function generateB2BPdfBlobUrl(
  order: OrderRecord,
  docType: B2BDocType,
  mark?: string
): Promise<string> {
  const targetOrder = docType === "DO" ? withConsignmentDoRemarks(order) : order;
  const logoDataUrl = await getOfficialLogoDataUrl();
  const items = getLineItemsForDoc(targetOrder, docType);
  const qrDataUrl = docType === "INV" ? await buildInvoiceQrDataUrl(targetOrder) : null;
  const gdnImages = docType === "GDN" ? await loadPdfImagesForGdn(targetOrder) : undefined;

  let rendered = await renderB2BDocumentToPdf(
    targetOrder,
    docType,
    logoDataUrl,
    qrDataUrl,
    0,
    undefined,
    gdnImages,
    undefined,
    undefined,
    mark
  );
  if (
    rendered.corePages > 1 &&
    items.length >= 3 &&
    (rendered.lastTablePage < rendered.corePages || rendered.lastPageRowCount < 2)
  ) {
    rendered = await renderB2BDocumentToPdf(
      targetOrder,
      docType,
      logoDataUrl,
      qrDataUrl,
      2,
      undefined,
      gdnImages,
      undefined,
      undefined,
      mark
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
      ...((ro.ref_document as Record<string, unknown>) || {}),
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
 * Renders 1-based page numbers (or all pages if omitted) of a PDF File to JPEG data URLs.
 */
export async function renderPdfFilePagesToDataUrls(
  file: File,
  pageNumbers?: number[]
): Promise<string[]> {
  if (!file.type.includes("pdf") && !file.name.toLowerCase().endsWith(".pdf")) {
    return [];
  }
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const pdf = await loadingTask.promise;
  const targets =
    Array.isArray(pageNumbers) && pageNumbers.length > 0
      ? pageNumbers.filter((p) => Number.isInteger(p) && p >= 1 && p <= pdf.numPages)
      : Array.from({ length: pdf.numPages }, (_, i) => i + 1);

  const dataUrls: string[] = [];
  for (const pageNo of targets) {
    const page = await pdf.getPage(pageNo);
    const viewport = page.getViewport({ scale: 1.8 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    dataUrls.push(canvas.toDataURL("image/jpeg", 0.88));
  }
  return dataUrls;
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

/**
 * Generates a single combined PDF blob for one or multiple B2B orders,
 * following B2BPrintConfig rules (Default + per-buyer sequence of DO, INV, Original PO)
 * and optionally printing the Mark (A, B, C...) on each order's first DO.
 */
export async function generateCustomPrintPackPdfBlobUrl(
  entries: Array<{ order: OrderRecord; mark?: string }>,
  config?: B2BPrintConfig | null
): Promise<string> {
  if (entries.length === 0) {
    throw new Error("No orders selected to print.");
  }
  const logoDataUrl = await getOfficialLogoDataUrl();
  let doc: jsPDF | undefined;

  const resolveSequence = (order: OrderRecord): ("DO" | "INV" | "PO")[] => {
    if (!config || !config.enabled) {
      return ["DO", "INV", "PO"];
    }
    const buyerId = String(order.buyer_details?.buyer_id || "").trim();
    if (buyerId && Array.isArray(config.buyer_rules)) {
      const matched = config.buyer_rules.find(
        (r) => Array.isArray(r.buyer_ids) && r.buyer_ids.includes(buyerId)
      );
      if (matched && Array.isArray(matched.sequence) && matched.sequence.length > 0) {
        return matched.sequence;
      }
    }
    return Array.isArray(config.default_sequence) && config.default_sequence.length > 0
      ? config.default_sequence
      : ["DO", "INV", "PO"];
  };

  for (const { order, mark } of entries) {
    const seq = resolveSequence(order);
    let seenFirstDo = false;

    for (const slot of seq) {
      if (slot === "DO") {
        const doItems = getLineItemsForDoc(order, "DO");
        const doMark =
          !seenFirstDo && config?.enabled && config.print_mark_first_do && mark
            ? mark
            : undefined;
        seenFirstDo = true;
        const measure = await renderB2BDocumentToPdf(
          order,
          "DO",
          logoDataUrl,
          null,
          0,
          undefined,
          undefined,
          undefined,
          undefined,
          doMark
        );
        const split =
          measure.totalPages > 1 &&
          doItems.length >= 3 &&
          (measure.lastTablePage < measure.totalPages || measure.lastPageRowCount < 2)
            ? 2
            : 0;
        const rendered = await renderB2BDocumentToPdf(
          order,
          "DO",
          logoDataUrl,
          null,
          split,
          doc,
          undefined,
          undefined,
          undefined,
          doMark
        );
        doc = rendered.doc;
      } else if (slot === "INV") {
        const invItems = getLineItemsForDoc(order, "INV");
        const qrDataUrl = await buildInvoiceQrDataUrl(order);
        const measure = await renderB2BDocumentToPdf(order, "INV", logoDataUrl, qrDataUrl, 0);
        const split =
          measure.totalPages > 1 &&
          invItems.length >= 3 &&
          (measure.lastTablePage < measure.totalPages || measure.lastPageRowCount < 2)
            ? 2
            : 0;
        const rendered = await renderB2BDocumentToPdf(
          order,
          "INV",
          logoDataUrl,
          qrDataUrl,
          split,
          doc
        );
        doc = rendered.doc;
      } else if (slot === "PO") {
        const poUrls = Array.isArray(order.ref_document?.po_snapshot_urls)
          ? order.ref_document.po_snapshot_urls
          : [];
        let addedPoPage = false;
        for (let pIdx = 0; pIdx < poUrls.length; pIdx++) {
          const loaded = await fetchImageForPdf(poUrls[pIdx], `PO Page ${pIdx + 1}`);
          if (!loaded) continue;
          if (!doc) {
            doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
          } else {
            doc.addPage();
          }
          const pageW = 210;
          const pageH = 297;
          const pad = 6;
          const maxW = pageW - pad * 2;
          const maxH = pageH - pad * 2;
          const ratio = Math.min(maxW / loaded.width, maxH / loaded.height);
          const drawW = loaded.width * ratio;
          const drawH = loaded.height * ratio;
          const drawX = (pageW - drawW) / 2;
          const drawY = (pageH - drawH) / 2;
          doc.addImage(loaded.dataUrl, loaded.format, drawX, drawY, drawW, drawH);
          addedPoPage = true;
        }
        if (!addedPoPage) {
          const poItems = getLineItemsForDoc(order, "PO");
          const measure = await renderB2BDocumentToPdf(order, "PO", logoDataUrl, null, 0);
          const split =
            measure.totalPages > 1 &&
            poItems.length >= 3 &&
            (measure.lastTablePage < measure.totalPages || measure.lastPageRowCount < 2)
              ? 2
              : 0;
          const rendered = await renderB2BDocumentToPdf(
            order,
            "PO",
            logoDataUrl,
            null,
            split,
            doc
          );
          doc = rendered.doc;
        }
      }
    }
  }

  if (!doc) {
    throw new Error("No printable pages found for the selected order(s).");
  }
  const blob = doc.output("blob");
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
  campaignNotesByItemId?: Record<string, string[]>;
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
  doc.text(activeCompany.address, textX, 20.5);
  doc.text(`TEL: ${activeCompany.phone} | EMAIL: ${activeCompany.email}`, textX, 25);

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
      const baseRsp = item.market_price != null ? `$${Number(item.market_price).toFixed(2)} EA` : "-";
      const campaignLines = params.campaignNotesByItemId?.[item.id] || [];
      const rsp = campaignLines.length > 0 ? `${baseRsp}\n${campaignLines.join("\n")}` : baseRsp;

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
  doc.text(activeCompany.address, textX, 20.5);
  doc.text(`TEL: ${activeCompany.phone} | EMAIL: ${activeCompany.email}`, textX, 25);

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
  doc.text(activeCompany.address, textX, 20.5);
  doc.text(`TEL: ${activeCompany.phone} | EMAIL: ${activeCompany.email}`, textX, 25);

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

  let metaY = cursorY + 5 + titleLines.length * 5.2 + 1;

  if (product.description) {
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(75, 75, 75);
    const descLines = doc.splitTextToSize(String(product.description).trim(), maxTextW).slice(0, 4);
    doc.text(descLines, infoX, metaY);
    metaY += descLines.length * 3.5 + 2.5;
  }

  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(60, 60, 60);
  const metaRows = [
    `SKU: ${product.sku}`,
    `Brand: ${product.brand || "-"}`,
    `Status: ${product.status || "Active"} (${product.is_salable !== false ? "Salable" : "Non-Salable"})`,
  ];
  for (const line of metaRows) {
    doc.text(line, infoX, metaY);
    metaY += 4.8;
  }

  cursorY = Math.max(cursorY + photoBoxSize + 6, metaY + 4);

  const cartonSize =
    product.carton_l_mm || product.carton_w_mm || product.carton_h_mm
      ? `L ${product.carton_l_mm ?? "-"} x W ${product.carton_w_mm ?? "-"} x H ${product.carton_h_mm ?? "-"} mm`
      : "-";
  const singleSize =
    product.ea_facing_mm || product.ea_depth_mm || product.ea_height_mm
      ? `F ${product.ea_facing_mm ?? "-"} x D ${product.ea_depth_mm ?? "-"} x H ${product.ea_height_mm ?? "-"} mm`
      : "-";
  const displayBoxText = !product.has_display_box
    ? "No"
    : product.display_box_same_as_carton
      ? `Yes (${cartonSize})`
      : `Yes (L ${product.display_box_l_mm ?? "-"} x W ${product.display_box_w_mm ?? "-"} x H ${product.display_box_h_mm ?? "-"} mm)`;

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
        ? `${product.pallet_size} CTN (~${estPalletKg} kg)`
        : `${product.pallet_size} CTN`
      : "-";

  const cartonLMm = Number(product.carton_l_mm);
  const cartonWMm = Number(product.carton_w_mm);
  const cartonHMm = Number(product.carton_h_mm);
  const hasCartonDims =
    Number.isFinite(cartonLMm) &&
    cartonLMm > 0 &&
    Number.isFinite(cartonWMm) &&
    cartonWMm > 0 &&
    Number.isFinite(cartonHMm) &&
    cartonHMm > 0;
  const cartonCbm = hasCartonDims
    ? (cartonLMm * cartonWMm * cartonHMm) / 1_000_000_000
    : null;
  const volumetricKg = hasCartonDims
    ? (cartonLMm * cartonWMm * cartonHMm) / 5_000_000
    : null;
  const actualCartonKg =
    Number.isFinite(cartonWeightNum) && cartonWeightNum > 0
      ? cartonWeightNum / 1000
      : null;
  const chargeableKg =
    actualCartonKg !== null && volumetricKg !== null
      ? Math.max(actualCartonKg, volumetricKg)
      : actualCartonKg ?? volumetricKg;
  const palletCbm =
    cartonCbm !== null && Number.isFinite(palletQtyNum) && palletQtyNum > 0
      ? cartonCbm * palletQtyNum
      : null;

  const cbmParts: string[] = [];
  if (cartonCbm !== null) {
    cbmParts.push(
      `Carton: ${cartonCbm.toFixed(4)} m3${chargeableKg !== null ? ` (Courier: ${chargeableKg.toFixed(2)} kg)` : ""}`
    );
  }
  if (palletCbm !== null) {
    cbmParts.push(`Pallet (${palletQtyNum} CTN): ${palletCbm.toFixed(3)} m3`);
  }
  const cbmCombinedVal = cbmParts.length > 0 ? cbmParts.join(" | ") : "-";

  const specRows: Array<Array<string | { content: string; colSpan?: number }>> = [
    ["Pack / UOM", packVal, "Unit Packaging", packagingLabel || "-"],
    ["Single Barcode", product.single_barcode || "-", "Carton Barcode", product.carton_barcode || "-"],
    ["Single Weight", singleWeightVal, "Carton Weight", product.carton_weight ? `${product.carton_weight} g` : "-"],
    ["Volume / Net", volumeVal, "Display Box", displayBoxText],
    ["Single Size", singleSize, "Carton Size", cartonSize],
    ["Category", product.category || "-", "Shelf Life", shelfVal],
    ["Storage", product.storage_condition || "-", "Pallet Size & Wt", palletCombinedVal],
    ["CBM & Shipping", { content: cbmCombinedVal, colSpan: 3 }],
  ];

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

  let contentEndY = cursorY;

  if (sameBrandProducts.length > 0) {
    const shuffled = [...sameBrandProducts].sort(() => Math.random() - 0.5);
    const others = shuffled.slice(0, 4);
    const remainingCount = Math.max(0, sameBrandProducts.length - 4);
    const otherPhotos = await Promise.all(others.map((o) => fetchImageAsDataUrl(o.image_url)));

    if (cursorY > 215) {
      doc.addPage();
      cursorY = 16;
    }

    cursorY = drawSectionHeading(
      doc,
      `OTHER PRODUCTS — ${(product.brand || "SAME BRAND").toUpperCase()}`,
      margin,
      cursorY
    );

    const cols = 4;
    const gap = 4;
    const contentW = pageWidth - margin * 2;
    const cardW = (contentW - gap * (cols - 1)) / cols;
    const imgSize = cardW - 6;
    const cardH = imgSize + 13;

    let rowY = cursorY;
    if (rowY + cardH > 252) {
      doc.addPage();
      rowY = 16;
    }

    for (let col = 0; col < others.length; col++) {
      const o = others[col];
      const img = otherPhotos[col];
      const cardX = margin + col * (cardW + gap);

      doc.setDrawColor(215, 215, 215);
      doc.setLineWidth(0.25);
      doc.rect(cardX, rowY, cardW, cardH);

      if (img) {
        doc.addImage(img.dataUrl, img.format, cardX + 3, rowY + 3, imgSize, imgSize);
      } else {
        doc.setFillColor(246, 247, 246);
        doc.rect(cardX + 3, rowY + 3, imgSize, imgSize, "F");
      }

      doc.setFont("courier", "bold");
      doc.setFontSize(6.5);
      doc.setTextColor(25, 25, 25);
      const nameText = (o.product_name || o.sku || "").toUpperCase();
      const wrapped = doc.splitTextToSize(nameText, cardW - 4).slice(0, 2);
      doc.text(wrapped, cardX + cardW / 2, rowY + 3 + imgSize + 4.5, {
        align: "center",
        maxWidth: cardW - 4,
      });
    }

    rowY += cardH + 5;

    if (remainingCount > 0) {
      const brandLabel = (product.brand || "this brand").toUpperCase();
      const totalBrandCount = sameBrandProducts.length + 1;
      doc.setFont("courier", "normal");
      doc.setFontSize(8);
      doc.setTextColor(90, 90, 90);
      doc.text(
        `${remainingCount} more ${remainingCount === 1 ? "item" : "items"} in ${brandLabel} (${totalBrandCount} total)`,
        pageWidth / 2,
        rowY,
        { align: "center" }
      );
      rowY += 6;
    }

    contentEndY = rowY;
  }

  // Bottom Footer: Handling Icons + HSG Global Pte Ltd notice
  const pageCount = doc.getNumberOfPages();
  doc.setPage(pageCount);
  if (contentEndY > 250) {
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
    [
      "This product specification is computer-generated by HSG Global Pte Ltd for reference only",
      "and is subject to change over time without prior notice.",
    ],
    pageWidth / 2,
    282.5,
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
        [
          "This product specification is computer-generated by HSG Global Pte Ltd for reference only",
          "and is subject to change over time without prior notice.",
        ],
        pageWidth / 2,
        282.5,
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
            <div style="font-size:11px;margin-top:4px;">${activeCompany.address}</div>
            <div style="font-size:11px;margin-top:2px;">TEL: ${activeCompany.phone} | EMAIL: ${activeCompany.email}</div>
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
            <div style="font-size:11px;margin-top:4px;">${activeCompany.address}</div>
            <div style="font-size:11px;margin-top:2px;">TEL: ${activeCompany.phone} | EMAIL: ${activeCompany.email}</div>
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
  docType: "DO" | "GDN" | "SOV",
  markLabel?: string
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
  doc.text(activeCompany.address, textX, 20.5);
  doc.text(`TEL: ${activeCompany.phone} | EMAIL: ${activeCompany.email}`, textX, 25);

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

  if (docType === "DO" && markLabel) {
    const markerUrl = renderMarkerMarkDataUrl(markLabel);
    if (markerUrl) {
      const sizeMm = 32;
      doc.addImage(markerUrl, "PNG", 58 - sizeMm / 2, 224 - sizeMm / 2, sizeMm, sizeMm);
    }
  }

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


// ============================================================================
// CONSIGNMENT ORDER / RETURN / DELIVERY / SCAN SALES INVOICE PDFs
// ============================================================================
function drawConsignmentHeader(
  doc: jsPDF,
  logoDataUrl: string,
  company: CompanyDetails,
  docBoxTitle: string
): void {
  drawStandardCompanyHeader(doc, logoDataUrl, company, docBoxTitle);
}

/**
 * Consignment Order (CO) / Return (COR) / GDN / GRTN PDF — Displays SKU, Buyer SKU, Product Name, and Qty (NO PRICE).
 */
async function renderConsignmentOrderToDoc(
  doc: jsPDF,
  order: ConsignmentOrderRecord,
  mode: "order" | "delivery",
  logoDataUrl: string | null,
  company: SharedCompanyDetails
): Promise<void> {
  const isReturn = order.order_type === "COR";
  const boxTitle =
    mode === "delivery"
      ? isReturn
        ? "GOODS RETURN NOTE"
        : "GOODS DELIVERY NOTE"
      : isReturn
        ? "CONSIGNMENT RETURN"
        : "CONSIGNMENT";

  drawConsignmentHeader(doc, logoDataUrl, company, boxTitle);

  const margin = 14;
  let y = 41;
  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.setTextColor(20, 20, 20);
  doc.text(isReturn ? "Collect from:" : "Deliver to:", margin, y);
  doc.text(
    `Doc No: ${
      mode === "delivery"
        ? isReturn
          ? order.grtn_number || order.doc_number
          : order.gdn_number || order.doc_number
        : order.doc_number
    }`,
    196,
    y,
    { align: "right" }
  );
  y += 4.5;

  const chainLabel = (order.chain_name || order.buyer_name || "-").trim().toUpperCase();
  const locLabel = (order.outlet_name || "").trim().toUpperCase();
  const deliverTitle = locLabel ? `${chainLabel} - ${locLabel}` : chainLabel;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  const titleLines = doc.splitTextToSize(deliverTitle, 118) as string[];
  doc.text(titleLines, margin, y);

  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.text(`Date: ${formatDateDMY(order.created_at)}`, 196, y, { align: "right" });
  y += titleLines.length * 4;

  if (order.delivery_address) {
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    const addrLines = doc.splitTextToSize(order.delivery_address.toUpperCase(), 118) as string[];
    doc.text(addrLines, margin, y);
    y += addrLines.length * 3.8;
  }
  if (order.remark) {
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    doc.text(`Remark: ${order.remark}`, margin, y + 1);
    y += 5;
  }

  const rows = (Array.isArray(order.items) ? order.items : []).map((it) => {
    const item = it as {
      sku: string;
      stock_number?: string;
      barcode?: string;
      product_name: string;
      qty: number;
      packing?: number;
      remark?: string;
      rsp?: number;
      unit_price?: number;
    };
    const qty = Number(item.qty) || 0;
    const packing = Number(item.packing) || 1;
    const ctn = packing > 0 ? qty / packing : qty;
    const ctnFmt = Number.isInteger(ctn) ? String(ctn) : ctn.toFixed(2);
    const rspVal = Number(item.rsp || item.unit_price || 0);
    const rspFmt = `$${rspVal.toFixed(2)}`;
    const rawDesc = (item.product_name || "").replace(/\s+/g, " ").trim().toUpperCase();
    const cleanRemark = (item.remark || "").trim();
    const isAutoStockRemark = /^stock\s*no\s*:/i.test(cleanRemark);
    const descWithRemark =
      cleanRemark && !isAutoStockRemark ? `${rawDesc} (${cleanRemark})` : rawDesc;
    const descText =
      descWithRemark.length > 36 ? `${descWithRemark.slice(0, 33)}...` : descWithRemark;
    return [
      (item.stock_number || item.sku || "-").toUpperCase(),
      item.barcode || "-",
      descText,
      rspFmt,
      `${qty} EA`,
      `${ctnFmt} CTN`,
    ];
  });

  const startPage = doc.getNumberOfPages();
  autoTable(doc, {
    startY: y + 3,
    head: [["Stock Number", "Barcode", "Description", "RSP", "Qty", "Carton"]],
    body: rows,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 8,
      textColor: [20, 20, 20],
      lineColor: [180, 180, 180],
      lineWidth: 0.25,
      cellPadding: 2,
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [20, 20, 20],
      fontStyle: "bold",
      fontSize: 8,
    },
    columnStyles: {
      0: { cellWidth: 26, fontSize: 8 },
      1: { cellWidth: 32, fontSize: 8 },
      2: { cellWidth: "auto", fontSize: 8, overflow: "ellipsize" },
      3: { cellWidth: 16, halign: "right", fontSize: 8 },
      4: { cellWidth: 18, halign: "right", fontStyle: "bold", fontSize: 8 },
      5: { cellWidth: 18, halign: "right", fontSize: 8 },
    },
  });

  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 20;
  let sigY = Math.max(finalY + 22, 245);
  if (finalY > 240) {
    doc.addPage();
    sigY = 45;
  }

  doc.setDrawColor(80, 80, 80);
  doc.setLineWidth(0.3);
  doc.line(margin, sigY, margin + 65, sigY);
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(20, 20, 20);
  doc.text("Supplier", margin, sigY + 4.5);
  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 100, 100);
  doc.text("Signature / Stamp / Date", margin, sigY + 8.5);

  const rightX = 196 - 65;
  doc.line(rightX, sigY, 196, sigY);
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(20, 20, 20);
  doc.text("Receiver", rightX, sigY + 4.5);
  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 100, 100);
  doc.text("Signature / Stamp / Date", rightX, sigY + 8.5);

  const totalPages = doc.getNumberOfPages();
  for (let p = startPage + 1; p <= totalPages; p++) {
    doc.setPage(p);
    drawStandardCompanyHeader(doc, logoDataUrl, company, boxTitle);
  }
}

export async function buildConsignmentOrderPdfBlobUrl(
  order: ConsignmentOrderRecord,
  mode: "order" | "delivery" = "order"
): Promise<string> {
  const [logoDataUrl, company] = await Promise.all([
    getOfficialLogoDataUrl(),
    getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS),
  ]);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  await renderConsignmentOrderToDoc(doc, order, mode, logoDataUrl, company);
  stampHeaderPageNumbers(doc, 14);
  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}

/**
 * MF Print Document for Consignment Orders: DO + CO + CO (no INV).
 */
export async function generateMergedConsignmentDoAndCoPdfBlobUrl(
  order: OrderRecord,
  mark?: string
): Promise<string> {
  const [logoDataUrl, company] = await Promise.all([
    getOfficialLogoDataUrl(),
    getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS),
  ]);
  const doOrder = withConsignmentDoRemarks(order);
  const doItems = getLineItemsForDoc(doOrder, "DO");
  let doRendered = await renderB2BDocumentToPdf(
    doOrder,
    "DO",
    logoDataUrl,
    null,
    0,
    undefined,
    undefined,
    undefined,
    undefined,
    mark
  );
  if (
    doRendered.totalPages > 1 &&
    doItems.length >= 3 &&
    (doRendered.lastTablePage < doRendered.totalPages || doRendered.lastPageRowCount < 2)
  ) {
    doRendered = await renderB2BDocumentToPdf(
      doOrder,
      "DO",
      logoDataUrl,
      null,
      2,
      undefined,
      undefined,
      undefined,
      undefined,
      mark
    );
  }

  const coDocNumber = order.po_number || order.doc_number;
  const coRecord: ConsignmentOrderRecord = {
    id: order.doc_number,
    order_type: coDocNumber.startsWith("COR") ? "COR" : "CO",
    doc_number: coDocNumber,
    supplier_id: "HSG",
    supplier_name: "HSG Global Pte Ltd",
    buyer_id: order.buyer_details?.buyer_id || "",
    buyer_name: order.buyer_details?.buyer_name || order.buyer_details?.chain_name || "",
    chain_name: order.buyer_details?.chain_name || "",
    outlet_id: order.buyer_details?.address_id || null,
    outlet_name: order.buyer_details?.location_name || "",
    delivery_address: order.buyer_details?.delivery_address || "",
    delivery_date: "",
    status: order.fulfillment_status || "Pending",
    items: doItems.map((it) => {
      const rec = it as unknown as Record<string, unknown>;
      return {
        sku: String(rec.stock_number || it.sku || ""),
        stock_number: String(rec.stock_number || ""),
        barcode: String(rec.barcode || ""),
        product_name: it.product_name,
        uom: it.uom || "EA",
        qty: Number(it.qty || 0),
        packing: Number(it.packing || 1),
        remark: it.remark || "",
        unit_price: Number(it.unit_price || 0),
        rsp: Number(rec.rsp ?? it.unit_price ?? 0),
      };
    }),
    created_at: Number(order.create_date || Date.now()),
  };

  doRendered.doc.addPage();
  await renderConsignmentOrderToDoc(doRendered.doc, coRecord, "order", logoDataUrl, company);
  doRendered.doc.addPage();
  await renderConsignmentOrderToDoc(doRendered.doc, coRecord, "order", logoDataUrl, company);

  const blob = doRendered.doc.output("blob");
  return URL.createObjectURL(blob);
}



/**
 * Consignment Invoice (INV) PDF based on Scan Sales (SS Total - Commission + SR9 9% = Total Invoice).
 */
export async function buildConsignmentInvoicePdfBlobUrl(
  ss: ConsignmentScanSaleRecord
): Promise<string> {
  const [logoDataUrl, company] = await Promise.all([
    getOfficialLogoDataUrl(),
    getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS),
  ]);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  drawConsignmentHeader(doc, logoDataUrl, company, "TAX INVOICE");

  const margin = 14;
  let y = 41;
  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.text(`Buyer: ${ss.buyer_name}`, margin, y);
  doc.text(`Invoice No: ${ss.inv_number || ss.ss_number}`, 196, y, { align: "right" });
  y += 5;
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  if (ss.outlet_name) {
    doc.text(`Outlet: ${ss.outlet_name}`, margin, y);
  }
  doc.text(`SS Ref: ${ss.ss_number}`, 196, y, { align: "right" });
  y += 5;
  if (ss.sales_period) {
    doc.text(`Sales Period: ${ss.sales_period}`, margin, y);
  }
  doc.text(`Date: ${formatDateDMY(ss.invoiced_at || ss.created_at)}`, 196, y, {
    align: "right",
  });

  const rows = (Array.isArray(ss.items) ? ss.items : []).map((it, idx) => [
    String(idx + 1),
    it.sku,
    it.buyer_sku || "-",
    it.product_name,
    String(it.qty),
    `$${Number(it.amount || 0).toFixed(2)}`,
  ]);

  autoTable(doc, {
    startY: y + 5,
    head: [["#", "SKU", "Buyer SKU", "Product Name", "Sold Qty", "Sales Amount"]],
    body: rows,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: { font: "courier", fontSize: 8.5, textColor: [20, 20, 20], lineColor: [180, 180, 180], lineWidth: 0.25, cellPadding: 2.5 },
    headStyles: { fillColor: [248, 250, 252], textColor: [20, 20, 20], fontStyle: "bold" },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      1: { cellWidth: 28 },
      2: { cellWidth: 28 },
      4: { cellWidth: 20, halign: "right" },
      5: { cellWidth: 28, halign: "right" },
    },
  });

  const finalY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ||
    y + 30;
  let sy = finalY + 8;

  const commLabel =
    ss.commission_type === "percent"
      ? `Less Commission (${ss.commission_value}%):`
      : "Less Commission (Fixed):";

  const summaryRows: Array<[string, string, boolean?]> = [
    ["Scan Sales Total:", `$${Number(ss.ss_total || 0).toFixed(2)}`],
    [commLabel, `-$${Number(ss.commission_amount || 0).toFixed(2)}`],
    ["Balance:", `$${Number(ss.net_balance || 0).toFixed(2)}`],
    ["GST (SR9 9%):", `$${Number(ss.gst_sr9 || 0).toFixed(2)}`],
    ["Total Invoice:", `$${Number(ss.total_invoice || 0).toFixed(2)}`, true],
  ];

  for (const [label, val, bold] of summaryRows) {
    doc.setFont("courier", bold ? "bold" : "normal");
    doc.setFontSize(bold ? 10 : 9);
    doc.text(label, 150, sy, { align: "right" });
    doc.text(val, 196, sy, { align: "right" });
    sy += bold ? 6 : 5;
  }

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}


// ============================================================================
// USER PROFILE PDF
// ============================================================================
async function fetchImageDataUrl(url: string): Promise<string | null> {
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

function formatDMY(ts?: number | null): string {
  if (!ts) return "-";
  const d = new Date(Number(ts));
  if (Number.isNaN(d.getTime())) return "-";
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function formatRoleLabel(acc: AuthAccountRecord): string {
  if (acc.role === "Staff" || acc.role === "Worker") {
    return `Staff (${acc.worker_type === "parttime" ? "Part-Timer" : "Full-Timer"})`;
  }
  return acc.role;
}

function formatStatusLabel(acc: AuthAccountRecord): string {
  if (acc.delete_execute_at) return "Pending Deletion";
  if ((acc.delete_approvals?.length || 0) === 1) return "Pending Delete Approval (1/2)";
  return acc.active !== false ? "Active" : "Archived";
}

export async function generateUserProfilePdfBlobUrl(acc: AuthAccountRecord): Promise<string> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = 210;
  const margin = 14;

  const [logoDataUrl, photoUrl, company] = await Promise.all([
    getOfficialLogoDataUrl().catch(() => null),
    acc.photo_url ? fetchImageDataUrl(acc.photo_url) : Promise.resolve(null),
    getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS),
  ]);

  // Top-Left: Official HSG Global Logo + Company Details
  const logoW = 36;
  const logoH = 20;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, "PNG", margin, 10, logoW, logoH);
    } catch {
      // Ignore logo decode failure
    }
  }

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
  doc.text(company.address, textX, 20.5);
  doc.text(`TEL: ${company.phone} | EMAIL: ${company.email}`, textX, 25);

  // Top-Right: Bordered Document Type Box
  const docTitle = "PERSONAL INFO";
  const boxW = 54;
  const boxH = 12;
  const boxX = pageWidth - margin - boxW;
  const boxY = 12;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(boxX, boxY, boxW, boxH);

  doc.setFont("courier", "bold");
  doc.setFontSize(10);
  doc.setTextColor(0, 0, 0);
  doc.text(docTitle, boxX + boxW / 2, boxY + 7.5, { align: "center" });

  // Divider line under company branding
  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 34, pageWidth - margin, 34);

  // Section 2: Corporate Photo (Left) & Summary Details (Right)
  let y = 40;
  const photoSize = 28;
  doc.setDrawColor(200, 200, 200);
  doc.setLineWidth(0.3);
  if (photoUrl) {
    try {
      doc.addImage(photoUrl, "JPEG", margin, y, photoSize, photoSize);
      doc.rect(margin, y, photoSize, photoSize);
    } catch {
      doc.setFillColor(245, 245, 245);
      doc.rect(margin, y, photoSize, photoSize, "FD");
    }
  } else {
    doc.setFillColor(245, 245, 245);
    doc.rect(margin, y, photoSize, photoSize, "FD");
    doc.setTextColor(80, 80, 80);
    doc.setFont("courier", "bold");
    doc.setFontSize(12);
    const initials = (acc.name || "U").slice(0, 2).toUpperCase();
    doc.text(initials, margin + photoSize / 2, y + photoSize / 2 + 1.5, { align: "center" });
  }

  const infoX = margin + photoSize + 8;
  doc.setTextColor(20, 20, 20);
  doc.setFont("courier", "bold");
  doc.setFontSize(12);
  doc.text(acc.name || "-", infoX, y + 7);

  doc.setFont("courier", "normal");
  doc.setFontSize(9);
  doc.setTextColor(60, 60, 60);
  doc.text(`ROLE      : ${formatRoleLabel(acc)}`, infoX, y + 14);
  doc.text(`STATUS    : ${formatStatusLabel(acc)}`, infoX, y + 20);
  doc.text(`GENERATED : ${formatDMY(Date.now())}`, infoX, y + 26);

  y += photoSize + 10;

  const sharedStyles = {
    font: "courier" as const,
    fontSize: 8.5,
    textColor: [20, 20, 20] as [number, number, number],
    lineColor: [180, 180, 180] as [number, number, number],
    lineWidth: 0.25,
    cellPadding: 2.8,
  };
  const twoColStyles = {
    0: { cellWidth: 34, fontStyle: "bold" as const, fillColor: [248, 250, 252] as [number, number, number] },
    1: { cellWidth: 57 },
    2: { cellWidth: 34, fontStyle: "bold" as const, fillColor: [248, 250, 252] as [number, number, number] },
    3: { cellWidth: 57 },
  };

  // Account & Personal Details Table
  doc.setFont("courier", "bold");
  doc.setFontSize(10);
  doc.setTextColor(0, 0, 0);
  doc.text("ACCOUNT & PERSONAL DETAILS", margin, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: sharedStyles,
    columnStyles: twoColStyles,
    body: [
      ["Display Name", acc.name || "-", "Full Name", acc.full_name || "-"],
      ["NRIC / FIN", acc.nric_fin || "-", "Date of Birth", acc.dob || "-"],
      ["Gender", acc.gender || "-", "Race", acc.race || "-"],
      ["Nationality", acc.nationality || "-", "Marital Status", acc.marital_status || "-"],
      ["Role", formatRoleLabel(acc), "Department", acc.department || "-"],
      ["Email", acc.email || "-", "Phone Number", acc.phone || "-"],
      ["Created", formatDMY(acc.created_at), "Status", formatStatusLabel(acc)],
      ["Home Address", { content: acc.home_address || "-", colSpan: 3 }],
    ],
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 40) + 10;

  // Payout & Contact Table
  doc.setFont("courier", "bold");
  doc.setFontSize(10);
  doc.setTextColor(0, 0, 0);
  doc.text("PAYOUT & CONTACT", margin, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: "grid",
    styles: sharedStyles,
    columnStyles: twoColStyles,
    body: [
      ["PayNow Name", acc.paynow_name || "-", "PayNow Number", acc.paynow_number || "-"],
      ["Emergency Name", acc.emergency_contact_name || "-", "Emergency Phone", acc.emergency_contact_phone || "-"],
      ["Notif. Email", acc.notification_email || "-", "Emergency Email", acc.emergency_email || "-"],
    ],
  });

  // Footer
  const pageHeight = doc.internal.pageSize.getHeight();
  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, pageHeight - 16, pageWidth - margin, pageHeight - 16);
  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(120, 120, 120);
  doc.text(
    "HSG GLOBAL PTE LTD — CONFIDENTIAL INTERNAL RECORD",
    pageWidth / 2,
    pageHeight - 10,
    { align: "center" }
  );

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}


// ============================================================================
// LETTERHEAD & DOCUMENT COMPOSER PDF
// ============================================================================
export type LetterheadSignatureMode = "none" | "letter" | "contract";

export interface LetterheadDraft {
  docNumber: string;
  headerBoxTitle: string;
  docDate: string;
  refNo: string;
  recipient: string;
  receivedName: string;
  recipientAddress: string;
  subject: string;
  confidential: boolean;
  signatureMode: LetterheadSignatureMode;
  includeFirstPageInitial: boolean;
  signatoryName: string;
  signatoryRole: string;
  signatureDate: string;
  participantName: string;
  participantRole: string;
  participantDate: string;
  htmlContent: string;
  sourceFileName: string;
  fontSize?: number;
}

/**
 * Extracts formatted HTML from a .docx or .pdf file for editing in the Letterhead editor.
 */
export async function extractFileToHtml(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  const buffer = await file.arrayBuffer();

  if (lower.endsWith(".docx")) {
    const result = await mammoth.convertToHtml({ arrayBuffer: buffer });
    return result.value?.trim() || "<p></p>";
  }

  if (lower.endsWith(".pdf")) {
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
    const pdf = await loadingTask.promise;
    const htmlParts: string[] = [];

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      type TextChunk = { str: string; x: number; y: number; h: number; bold: boolean };
      const chunks: TextChunk[] = [];

      for (const item of content.items) {
        if (!("str" in item) || !item.str.trim()) continue;
        const transform = Array.isArray(item.transform) ? item.transform : [1, 0, 0, 12, 0, 0];
        const x = Number(transform[4] || 0);
        const y = Number(transform[5] || 0);
        const h = Math.abs(Number(transform[3] || transform[0] || 11));
        const fontName = String("fontName" in item ? item.fontName || "" : "").toLowerCase();
        chunks.push({
          str: item.str,
          x,
          y,
          h,
          bold: fontName.includes("bold") || fontName.includes("black") || fontName.includes("heavy"),
        });
      }

      if (chunks.length === 0) continue;

      // Group into lines by Y coordinate (top-to-bottom)
      chunks.sort((a, b) => (Math.abs(b.y - a.y) > 3 ? b.y - a.y : a.x - b.x));
      const lines: Array<{ y: number; h: number; bold: boolean; text: string }> = [];
      for (const c of chunks) {
        const last = lines[lines.length - 1];
        if (last && Math.abs(last.y - c.y) <= 3.5) {
          last.text += (last.text.endsWith(" ") || c.str.startsWith(" ") ? "" : " ") + c.str;
          last.h = Math.max(last.h, c.h);
          last.bold = last.bold && c.bold;
        } else {
          lines.push({ y: c.y, h: c.h, bold: c.bold, text: c.str });
        }
      }

      // Group consecutive lines into paragraphs/headings/lists
      let paraBuffer: string[] = [];
      let prevY: number | null = null;
      const flushPara = () => {
        if (paraBuffer.length === 0) return;
        const joined = paraBuffer.join(" ").replace(/\s+/g, " ").trim();
        if (joined) htmlParts.push(`<p>${escapeHtml(joined)}</p>`);
        paraBuffer = [];
      };

      for (const line of lines) {
        const text = line.text.trim();
        if (!text) continue;
        const gap = prevY !== null ? Math.abs(prevY - line.y) : 0;
        prevY = line.y;

        if (line.h >= 14.5 && text.length < 120) {
          flushPara();
          htmlParts.push(`<h2>${escapeHtml(text)}</h2>`);
          continue;
        }
        if (/^[•\-*]\s+/.test(text)) {
          flushPara();
          htmlParts.push(`<ul><li>${escapeHtml(text.replace(/^[•\-*]\s+/, ""))}</li></ul>`);
          continue;
        }
        if (gap > line.h * 1.65) {
          flushPara();
        }
        paraBuffer.push(line.bold ? text : text);
      }
      flushPara();
    }

    return htmlParts.join("\n") || "<p></p>";
  }

  throw new Error("Unsupported file format. Please upload a .docx or .pdf file.");
}

export async function computeSha256Hex(
  input: ArrayBuffer | string
): Promise<string> {
  const bytes =
    typeof input === "string"
      ? new TextEncoder().encode(input).buffer
      : input;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function drawDraftTiledWatermark(doc: jsPDF): void {
  doc.saveGraphicsState();
  doc.setTextColor(232, 232, 232);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  for (let y = 32; y <= 285; y += 34) {
    for (let x = 18; x <= 198; x += 42) {
      doc.text("DRAFT", x, y, { align: "center", angle: 32 });
    }
  }
  doc.restoreGraphicsState();
}

function drawConfidentialWatermark(doc: jsPDF): void {
  doc.saveGraphicsState();
  doc.setTextColor(225, 225, 225);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(48);
  const cx = 105;
  const cy = 148.5;
  const angleDeg = 35;
  const rad = (angleDeg * Math.PI) / 180;
  const w = doc.getTextWidth("CONFIDENTIAL");
  const x = cx - (w / 2) * Math.cos(rad);
  const y = cy + (w / 2) * Math.sin(rad);
  doc.text("CONFIDENTIAL", x, y, { angle: angleDeg });
  doc.restoreGraphicsState();
}

function drawLetterheadHeader(
  doc: jsPDF,
  draft: LetterheadDraft,
  logoDataUrl: string,
  pageNumber: number,
  isDraft: boolean,
  company: CompanyDetails
): number {
  const pageWidth = 210;
  const margin = 14;

  if (isDraft) {
    drawDraftTiledWatermark(doc);
  }
  if (draft.confidential) {
    drawConfidentialWatermark(doc);
  }

  const docTitle = (draft.headerBoxTitle || "OFFICIAL LETTER").trim().toUpperCase();
  drawStandardCompanyHeader(doc, logoDataUrl, company, docTitle);

  if (draft.confidential) {
    const boxW = 54;
    const boxH = 12;
    const boxX = pageWidth - margin - boxW;
    const boxY = 12;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.setTextColor(180, 30, 30);
    doc.text("CONFIDENTIAL", boxX + boxW / 2, boxY + boxH + 4.5, { align: "center" });
  }

  const displayDocNo = isDraft ? "DRAFT" : draft.docNumber || "DOC-0001";

  if (pageNumber > 1) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 100, 100);
    doc.text(`Doc No: ${displayDocNo}`, margin, 40);
    doc.setDrawColor(230, 230, 230);
    doc.line(margin, 43, pageWidth - margin, 43);
    return 50;
  }

  // Page 1 Metadata block — 2 Columns
  const startY = 41;
  const colGap = 8;
  const leftColW = 124;
  const rightColX = margin + leftColW + colGap;
  const rightColW = pageWidth - margin - rightColX;

  let leftY = startY;
  let rightY = startY;

  const drawMetaRow = (
    x: number,
    yPos: number,
    labelW: number,
    maxW: number,
    label: string,
    val: string,
    boldVal = false
  ): number => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(75, 75, 75);
    doc.text(`${label}:`, x, yPos);
    doc.setFont("helvetica", boldVal ? "bold" : "normal");
    doc.setTextColor(20, 20, 20);
    const wrapped = doc.splitTextToSize(val, maxW - labelW) as string[];
    doc.text(wrapped, x + labelW, yPos);
    return yPos + Math.max(1, wrapped.length) * 4.2 + 1.2;
  };

  // Left Column: To (Received Name / Company), Address, Subject
  const toValue = [draft.receivedName.trim(), draft.recipient.trim()]
    .filter(Boolean)
    .join("\n");
  if (toValue) {
    leftY = drawMetaRow(margin, leftY, 22, leftColW, "To", toValue, true);
  }
  if (draft.recipientAddress.trim()) {
    leftY = drawMetaRow(
      margin,
      leftY,
      22,
      leftColW,
      "Address",
      draft.recipientAddress.trim()
    );
  }
  if (draft.subject.trim()) {
    leftY = drawMetaRow(
      margin,
      leftY,
      22,
      leftColW,
      "Subject",
      draft.subject.trim(),
      true
    );
  }

  // Right Column: Doc No, Date, Ref No
  rightY = drawMetaRow(
    rightColX,
    rightY,
    14,
    rightColW,
    "Doc No",
    displayDocNo,
    true
  );
  rightY = drawMetaRow(
    rightColX,
    rightY,
    14,
    rightColW,
    "Date",
    draft.docDate || "-"
  );
  if (draft.refNo.trim()) {
    rightY = drawMetaRow(
      rightColX,
      rightY,
      14,
      rightColW,
      "Ref No",
      draft.refNo.trim()
    );
  }

  const dividerY = Math.max(leftY, rightY) + 1;
  doc.setDrawColor(230, 230, 230);
  doc.line(margin, dividerY, pageWidth - margin, dividerY);
  return dividerY + 7;
}

type StyledSegment = {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  fontSize?: number;
};

function parseInlineFontSizePt(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const m = String(raw).trim().match(/^([\d.]+)\s*(pt|px)?$/i);
  if (!m) return undefined;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  const unit = (m[2] || "pt").toLowerCase();
  return Math.min(48, Math.max(6, Math.round(unit === "px" ? val * 0.75 : val)));
}

function collectSegments(
  node: Node,
  state: { bold: boolean; italic: boolean; underline: boolean; fontSize?: number },
  out: StyledSegment[]
): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const val = node.textContent || "";
    if (val) out.push({ text: val, ...state });
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === "br") {
    out.push({ text: "\n", ...state });
    return;
  }
  const inlineSize = parseInlineFontSizePt(el.style?.fontSize);
  const nextState = {
    bold: state.bold || tag === "b" || tag === "strong",
    italic: state.italic || tag === "i" || tag === "em",
    underline: state.underline || tag === "u",
    fontSize: inlineSize ?? state.fontSize,
  };
  for (const child of Array.from(el.childNodes)) {
    collectSegments(child, nextState, out);
  }
}

function getAlign(el: HTMLElement): "left" | "center" | "right" {
  const align = el.style?.textAlign || el.getAttribute("align") || "left";
  if (align === "center" || align === "right") return align;
  return "left";
}

export async function buildLetterheadPdfBlob(
  draft: LetterheadDraft,
  options?: { isDraft?: boolean; contentHash?: string }
): Promise<Blob> {
  const isDraft = options?.isDraft ?? true;
  const contentHash = options?.contentHash || "";
  const [logoDataUrl, company] = await Promise.all([
    getOfficialLogoDataUrl(),
    getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS),
  ]);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const hasSignature = draft.signatureMode !== "none";
  const page1BottomLimit =
    hasSignature && draft.includeFirstPageInitial ? pageHeight - 36 : pageHeight - 20;
  const laterBottomLimit = pageHeight - 20;

  let pageNumber = 1;
  let y = drawLetterheadHeader(doc, draft, logoDataUrl, pageNumber, isDraft, company);

  const ensureSpace = (neededMm: number) => {
    const limit = pageNumber === 1 ? page1BottomLimit : laterBottomLimit;
    if (y + neededMm > limit) {
      doc.addPage();
      pageNumber += 1;
      y = drawLetterheadHeader(doc, draft, logoDataUrl, pageNumber, isDraft, company);
    }
  };

  const renderSegments = (
    segments: StyledSegment[],
    opts: {
      fontSize: number;
      lineHeight: number;
      indent?: number;
      forceBold?: boolean;
      align?: "left" | "center" | "right";
    }
  ) => {
    const indent = opts.indent || 0;
    const maxW = contentWidth - indent;
    const plain = segments.map((s) => s.text).join("").replace(/\s+\n/g, "\n");
    if (!plain.trim()) {
      y += opts.lineHeight * 0.7;
      return;
    }

    const nonEmpty = segments.filter((s) => s.text.length > 0);
    const hasMixedFormatting =
      nonEmpty.some((s) => (s.fontSize && s.fontSize !== opts.fontSize) || s.underline) ||
      new Set(nonEmpty.map((s) => `${s.bold}-${s.italic}-${s.fontSize || opts.fontSize}`)).size > 1;

    if (!hasMixedFormatting) {
      const sz = nonEmpty.find((s) => s.fontSize)?.fontSize || opts.fontSize;
      const lh = Math.max(opts.lineHeight, sz * 0.45);
      const fontStyle =
        opts.forceBold || nonEmpty.every((s) => !s.text.trim() || s.bold)
          ? nonEmpty.some((s) => s.italic)
            ? "bolditalic"
            : "bold"
          : nonEmpty.some((s) => s.italic) && nonEmpty.every((s) => !s.text.trim() || s.italic)
            ? "italic"
            : "normal";

      doc.setFont("helvetica", fontStyle);
      doc.setFontSize(sz);
      doc.setTextColor(25, 25, 25);

      const lines = doc.splitTextToSize(plain.trim(), maxW) as string[];
      const xBase =
        opts.align === "center"
          ? margin + contentWidth / 2
          : opts.align === "right"
            ? pageWidth - margin
            : margin + indent;

      for (const line of lines) {
        ensureSpace(lh);
        doc.setFont("helvetica", fontStyle);
        doc.setFontSize(sz);
        doc.setTextColor(25, 25, 25);
        doc.text(line, xBase, y, {
          align: opts.align === "center" || opts.align === "right" ? opts.align : "left",
        });
        y += lh;
      }
      return;
    }

    // Inline rich flow supporting per-word fontSize, bold, italic, underline
    type Token = {
      text: string;
      bold: boolean;
      italic: boolean;
      underline: boolean;
      fontSize: number;
      width: number;
    };
    const wrappedLines: Token[][] = [[]];
    let curLineW = 0;

    for (const seg of nonEmpty) {
      const sz = seg.fontSize || opts.fontSize;
      const isBold = Boolean(opts.forceBold || seg.bold);
      const style = isBold ? (seg.italic ? "bolditalic" : "bold") : seg.italic ? "italic" : "normal";
      doc.setFont("helvetica", style);
      doc.setFontSize(sz);

      const parts = seg.text.split(/(\n|\s+)/);
      for (const part of parts) {
        if (!part) continue;
        if (part === "\n") {
          wrappedLines.push([]);
          curLineW = 0;
          continue;
        }
        const w = doc.getTextWidth(part);
        const curLine = wrappedLines[wrappedLines.length - 1];
        if (curLine.length > 0 && curLineW + w > maxW && part.trim()) {
          wrappedLines.push([]);
          curLineW = 0;
        }
        if (wrappedLines[wrappedLines.length - 1].length === 0 && !part.trim()) {
          continue;
        }
        wrappedLines[wrappedLines.length - 1].push({
          text: part,
          bold: isBold,
          italic: seg.italic,
          underline: seg.underline,
          fontSize: sz,
          width: w,
        });
        curLineW += w;
      }
    }

    for (const lineTokens of wrappedLines) {
      if (lineTokens.length === 0) {
        y += opts.lineHeight * 0.6;
        continue;
      }
      const maxSz = Math.max(opts.fontSize, ...lineTokens.map((t) => t.fontSize));
      const lh = Math.max(opts.lineHeight, maxSz * 0.45);
      ensureSpace(lh);
      const lineTotalW = lineTokens.reduce((sum, t) => sum + t.width, 0);
      let cursorX =
        opts.align === "center"
          ? margin + (contentWidth - lineTotalW) / 2
          : opts.align === "right"
            ? pageWidth - margin - lineTotalW
            : margin + indent;

      for (const tok of lineTokens) {
        const style = tok.bold
          ? tok.italic
            ? "bolditalic"
            : "bold"
          : tok.italic
            ? "italic"
            : "normal";
        doc.setFont("helvetica", style);
        doc.setFontSize(tok.fontSize);
        doc.setTextColor(25, 25, 25);
        doc.text(tok.text, cursorX, y);
        if (tok.underline && tok.text.trim()) {
          doc.setDrawColor(25, 25, 25);
          doc.setLineWidth(0.2);
          doc.line(cursorX, y + 0.8, cursorX + tok.width, y + 0.8);
        }
        cursorX += tok.width;
      }
      y += lh;
    }
  };

  const baseFontSize = Math.min(28, Math.max(8, Number(draft.fontSize) || 12));
  const baseLineH = Math.round(baseFontSize * 0.45 * 10) / 10;

  const parser = new DOMParser();
  const parsed = parser.parseFromString(draft.htmlContent || "<p></p>", "text/html");

  const walkBlock = (el: HTMLElement) => {
    const tag = el.tagName.toLowerCase();

    if (tag === "h1" || tag === "h2" || tag === "h3") {
      const size = tag === "h1" ? 14 : tag === "h2" ? 12 : 10.5;
      const segs: StyledSegment[] = [];
      collectSegments(el, { bold: true, italic: false, underline: false }, segs);
      y += 1.5;
      renderSegments(segs, {
        fontSize: size,
        lineHeight: size * 0.45,
        forceBold: true,
        align: getAlign(el),
      });
      y += 1.5;
      return;
    }

    if (tag === "ul" || tag === "ol") {
      const items = Array.from(el.children).filter(
        (c) => c.tagName.toLowerCase() === "li"
      ) as HTMLElement[];
      items.forEach((li, idx) => {
        const prefix = tag === "ol" ? `${idx + 1}.` : "•";
        const segs: StyledSegment[] = [];
        collectSegments(li, { bold: false, italic: false, underline: false }, segs);
        ensureSpace(5);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(baseFontSize);
        doc.setTextColor(25, 25, 25);
        doc.text(prefix, margin + 3, y);
        renderSegments(segs, {
          fontSize: baseFontSize,
          lineHeight: baseLineH,
          indent: 9,
          align: getAlign(li),
        });
      });
      y += 2;
      return;
    }

    if (tag === "table") {
      const rows = Array.from(el.querySelectorAll("tr"));
      if (rows.length === 0) return;
      const head: string[][] = [];
      const body: string[][] = [];
      rows.forEach((tr, i) => {
        const cells = Array.from(tr.children).map((c) => (c.textContent || "").trim());
        if (i === 0 && tr.querySelector("th")) {
          head.push(cells);
        } else {
          body.push(cells);
        }
      });
      ensureSpace(18);
      autoTable(doc, {
        startY: y,
        head: head.length > 0 ? head : undefined,
        body,
        theme: "grid",
        margin: { left: margin, right: margin },
        styles: {
          font: "helvetica",
          fontSize: Math.max(8, baseFontSize - 1),
          cellPadding: 2.5,
          lineColor: [203, 213, 225],
          lineWidth: 0.25,
          textColor: [25, 25, 25],
        },
        headStyles: {
          fillColor: [241, 245, 249],
          textColor: [20, 20, 20],
          fontStyle: "bold",
        },
      });
      const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } })
        .lastAutoTable?.finalY;
      y = (finalY || y + 12) + 5;
      return;
    }

    if (tag === "p" || tag === "div" || tag === "blockquote") {
      // If div contains nested block elements, recurse
      const hasBlockChildren = Array.from(el.children).some((c) =>
        ["p", "div", "h1", "h2", "h3", "ul", "ol", "table"].includes(
          c.tagName.toLowerCase()
        )
      );
      if (hasBlockChildren) {
        Array.from(el.children).forEach((c) => walkBlock(c as HTMLElement));
        return;
      }
      const segs: StyledSegment[] = [];
      collectSegments(el, { bold: false, italic: false, underline: false }, segs);
      renderSegments(segs, {
        fontSize: baseFontSize,
        lineHeight: baseLineH,
        align: getAlign(el),
      });
      y += 2;
      return;
    }

    const segs: StyledSegment[] = [];
    collectSegments(el, { bold: false, italic: false, underline: false }, segs);
    renderSegments(segs, { fontSize: baseFontSize, lineHeight: baseLineH });
    y += 1.5;
  };

  for (const child of Array.from(parsed.body.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const t = (child.textContent || "").trim();
      if (t) {
        renderSegments([{ text: t, bold: false, italic: false, underline: false }], {
          fontSize: baseFontSize,
          lineHeight: baseLineH,
        });
        y += 2;
      }
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      walkBlock(child as HTMLElement);
    }
  }

  // Signature block — always sticks to the bottom of the last page
  if (hasSignature) {
    const sigTopY = pageHeight - 50;
    if (y > sigTopY - 4) {
      doc.addPage();
      pageNumber += 1;
      drawLetterheadHeader(doc, draft, logoDataUrl, pageNumber, isDraft, company);
    }

    const drawSingleSignature = (
      x: number,
      heading: string,
      name: string,
      role: string,
      date: string
    ) => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(80, 80, 80);
      doc.text(heading, x, sigTopY);

      doc.setDrawColor(120, 120, 120);
      doc.setLineWidth(0.3);
      doc.line(x, sigTopY + 18, x + 68, sigTopY + 18);

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9.5);
      doc.setTextColor(20, 20, 20);
      doc.text(name.trim() || "Authorized Signatory", x, sigTopY + 23);

      if (role.trim()) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.setTextColor(80, 80, 80);
        doc.text(role.trim(), x, sigTopY + 27.5);
      }
      if (date.trim()) {
        doc.setFont("helvetica", "normal");
        doc.setFontSize(8.5);
        doc.setTextColor(80, 80, 80);
        doc.text(`Date: ${date.trim()}`, x, sigTopY + 32);
      }
    };

    if (draft.signatureMode === "contract") {
      drawSingleSignature(
        margin,
        "Authorized:",
        draft.signatoryName,
        draft.signatoryRole,
        draft.signatureDate
      );
      drawSingleSignature(
        pageWidth - margin - 68,
        "Accepted:",
        draft.participantName || "Participant Name",
        draft.participantRole,
        draft.participantDate
      );
    } else {
      drawSingleSignature(
        margin,
        "Regards,",
        draft.signatoryName,
        draft.signatoryRole,
        draft.signatureDate
      );
    }
  }

  // Page footers (+ small signature box(es) on Page 1 if multi-page & enabled, no title)
  const totalPages = doc.getNumberOfPages();
  if (totalPages > 1 && hasSignature && draft.includeFirstPageInitial) {
    doc.setPage(1);
    const boxW = 24;
    const boxH = 10;
    const boxGap = 3;
    const boxY = pageHeight - 25;
    doc.setDrawColor(140, 140, 140);
    doc.setLineWidth(0.3);
    if (draft.signatureMode === "contract") {
      const rightX = pageWidth - margin - boxW;
      const leftX = rightX - boxGap - boxW;
      doc.rect(leftX, boxY, boxW, boxH);
      doc.rect(rightX, boxY, boxW, boxH);
    } else {
      const boxX = pageWidth - margin - boxW;
      doc.rect(boxX, boxY, boxW, boxH);
    }
  }

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(220, 220, 220);
    doc.setLineWidth(0.2);
    doc.line(margin, pageHeight - 13, pageWidth - margin, pageHeight - 13);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);
    const footerDocNo = isDraft ? "DRAFT" : draft.docNumber || "DOC-0001";
    const hashLabel =
      !isDraft && contentHash ? ` | SHA-256: ${contentHash.slice(0, 16)}` : "";
    doc.text(
      `HSG GLOBAL PTE LTD | ${footerDocNo}${hashLabel}`,
      margin,
      pageHeight - 8.5
    );
    doc.text(
      `Page ${p} of ${totalPages}`,
      pageWidth - margin,
      pageHeight - 8.5,
      { align: "right" }
    );
  }

  return doc.output("blob");
}

// ============================================================================
// ORBIT TRADE PORTAL PDFs (Portal Orders, Quotes, Product Specs & Price Listings)
// ============================================================================
export interface PortalOrderPdfPayload {
  docNumber: string;
  mode: "order" | "quote";
  buyerName: string;
  locationName: string;
  deliveryAddress: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  deliveryDate: string;
  remark: string;
  items: Array<{
    sku: string;
    productName: string;
    uom: string;
    qty: number;
    unitPrice: number | null;
  }>;
}

let cachedLogoDataUrl: string | null = null;

async function loadLogoDataUrl(): Promise<string | null> {
  activeCompany = await getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS);
  if (cachedLogoDataUrl) return cachedLogoDataUrl;
  try {
    const res = await fetch("/logo-official.png");
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => reject(new Error("Logo read failed"));
      reader.readAsDataURL(blob);
    });
    if (dataUrl) cachedLogoDataUrl = dataUrl;
    return dataUrl || null;
  } catch {
    return null;
  }
}

function formatTodayDMY(): string {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, "0")}/${String(
    d.getMonth() + 1
  ).padStart(2, "0")}/${d.getFullYear()}`;
}

function drawPoHeader(
  doc: jsPDF,
  payload: PortalOrderPdfPayload,
  logoDataUrl: string | null
): number {
  const pageWidth = 210;
  const margin = 14;

  // Top-Left: Official HSG Global Logo + Company Details (matches Project 12 b2bPdf.ts)
  const logoW = 36;
  const logoH = 20;
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, "PNG", margin, 10, logoW, logoH);
  }

  const textX = logoDataUrl ? margin + logoW + 6 : margin;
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
  doc.text(activeCompany.address, textX, 20.5);
  doc.text(`TEL: ${activeCompany.phone} | EMAIL: ${activeCompany.email}`, textX, 25);

  // Top-Right: Bordered Document Type Box
  const boxW = 54;
  const boxH = 12;
  const boxX = pageWidth - margin - boxW;
  const boxY = 12;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(boxX, boxY, boxW, boxH);

  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(0, 0, 0);
  doc.text("PURCHASE ORDER", boxX + boxW / 2, boxY + 7.5, { align: "center" });

  // Divider line under company branding
  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 34, pageWidth - margin, 34);

  // Section 2: DELIVER TO (Left) & PO Metadata (Right)
  const sectionStartY = 40;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text("DELIVER TO:", margin, sectionStartY);

  let cursorY = sectionStartY + 4.5;
  const buyerLines = doc.splitTextToSize((payload.buyerName || "-").toUpperCase(), 88) as string[];
  doc.text(buyerLines, margin, cursorY);
  cursorY += buyerLines.length * 4;

  if (payload.locationName) {
    const locLines = doc.splitTextToSize(payload.locationName.toUpperCase(), 88) as string[];
    doc.text(locLines, margin, cursorY);
    cursorY += locLines.length * 4;
  }

  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  const addrLines = doc.splitTextToSize(
    (payload.deliveryAddress || "-").toUpperCase(),
    88
  ) as string[];
  doc.text(addrLines, margin, cursorY + 0.5);
  let leftBottomY = cursorY + 0.5 + addrLines.length * 4 + 4;

  const contactLine = [payload.contactName, payload.contactEmail, payload.contactPhone]
    .filter(Boolean)
    .join(" | ");
  if (contactLine) {
    const cLines = doc.splitTextToSize(`ATTN: ${contactLine.toUpperCase()}`, 88) as string[];
    doc.text(cLines, margin, leftBottomY - 2);
    leftBottomY += cLines.length * 4;
  }

  // Right Metadata Block
  const metaX = 118;
  const valX = 154;
  const rows: Array<[string, string]> = [
    ["PO Number :", payload.docNumber || "-"],
    ["PO Date   :", formatTodayDMY()],
    ["Delivery  :", payload.deliveryDate || "-"],
  ];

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

async function buildPortalOrderPdfDoc(payload: PortalOrderPdfPayload): Promise<jsPDF> {
  const logoDataUrl = await loadLogoDataUrl();
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const margin = 14;
  const startY = drawPoHeader(doc, payload, logoDataUrl);

  const head = [["#", "SKU", "DESCRIPTION", "QTY", "UNIT PRICE", "AMOUNT"]];
  const body = payload.items.map((item, idx) => {
    const qty = Number(item.qty || 0);
    const unitPrice = Number(item.unitPrice || 0);
    const amount = unitPrice * qty;
    const uom = (item.uom || "CTN").trim() || "CTN";
    return [
      String(idx + 1),
      item.sku || "-",
      item.productName || "-",
      `${qty} ${uom}`,
      `$${unitPrice.toFixed(2)}`,
      `$${amount.toFixed(2)}`,
    ];
  });

  const contTopY = startY + 5;
  const tableEndYPerPage = new Map<number, number>();

  autoTable(doc, {
    startY,
    margin: {
      left: margin,
      right: margin,
      top: contTopY,
      bottom: 30,
    },
    tableWidth: 182,
    head,
    body,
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
    columnStyles: {
      0: { cellWidth: 9 },
      1: { cellWidth: 25 },
      2: { cellWidth: 78 },
      3: { cellWidth: 18 },
      4: { cellWidth: 24 },
      5: { cellWidth: 28, halign: "right" },
    },
    headStyles: {
      fillColor: [28, 40, 24],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    didDrawCell: (data) => {
      const prevEnd = tableEndYPerPage.get(data.pageNumber) || 0;
      tableEndYPerPage.set(data.pageNumber, Math.max(prevEnd, data.cell.y + data.cell.height));
    },
  });

  const lastTablePage = doc.getNumberOfPages();
  const finalY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ??
      startY + 20) + 8;

  const totalQty = payload.items.reduce((sum, i) => sum + Number(i.qty || 0), 0);
  const lineTotal = payload.items.reduce(
    (sum, i) => sum + Number(i.unitPrice || 0) * Number(i.qty || 0),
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
  doc.setTextColor(20, 20, 20);
  doc.text("Total Qty", labelX, poTotalsY);
  doc.text(":", colonX, poTotalsY);
  doc.text(`${totalQty} CTN`, valueX, poTotalsY, { align: "right" });

  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.text("Total Amount", labelX, poTotalsY + 5.5);
  doc.text(":", colonX, poTotalsY + 5.5);
  doc.text(`$${lineTotal.toFixed(2)}`, valueX, poTotalsY + 5.5, { align: "right" });

  if (payload.remark) {
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    doc.setTextColor(70, 70, 70);
    doc.text(`Remark: ${payload.remark}`, margin, poTotalsY + 13, { maxWidth: 182 });
  }

  // Repeat Header, Page X of Y & Footer Disclaimer on Every Page
  const totalPages = doc.getNumberOfPages();
  const originalBuyerName = (payload.buyerName || "the Buyer").toUpperCase();
  const footerText = `This Purchase Order was placed directly through the HSG Global Pte Ltd Ordering Portal by ${originalBuyerName} and does not require a signature.`;
  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  const footerLines = doc.splitTextToSize(footerText, 182) as string[];

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    if (p > 1) {
      drawPoHeader(doc, payload, logoDataUrl);
      if (p <= lastTablePage) {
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

    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    doc.text(`Page ${p} of ${totalPages}`, 210 - margin, 29.5, { align: "right" });

    if (p < totalPages) {
      const pageTableBottom = tableEndYPerPage.get(p) ?? 255;
      const nextPageNoteY = Math.min(pageTableBottom + 5.5, 267);
      doc.text(
        "........................ Continue Next Page ........................",
        105,
        nextPageNoteY,
        { align: "center" }
      );
    }

    doc.setDrawColor(210, 210, 210);
    doc.setLineWidth(0.3);
    doc.line(margin, 278, 210 - margin, 278);

    doc.setFont("courier", "italic");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 100, 100);
    doc.text(footerLines, margin, 283);
  }

  return doc;
}

export async function buildPortalOrderPdfBlobUrl(payload: PortalOrderPdfPayload): Promise<string> {
  const doc = await buildPortalOrderPdfDoc(payload);
  return URL.createObjectURL(doc.output("blob"));
}

export async function previewPortalOrderPdf(payload: PortalOrderPdfPayload): Promise<void> {
  const blobUrl = await buildPortalOrderPdfBlobUrl(payload);
  window.open(blobUrl, "_blank", "noopener,noreferrer");
}

export async function downloadPortalOrderPdf(payload: PortalOrderPdfPayload): Promise<void> {
  const doc = await buildPortalOrderPdfDoc(payload);
  doc.save(`PO-${payload.docNumber}.pdf`);
}

function formatDmy(value?: number | string | null): string {
  if (value === null || value === undefined || value === "") return formatTodayDMY();
  const str = String(value).trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(str)) return str;
  const num = Number(str);
  const d = /^\d{10,13}$/.test(str) && Number.isFinite(num)
    ? new Date(str.length === 10 ? num * 1000 : num)
    : new Date(str);
  if (Number.isNaN(d.getTime())) return str;
  return `${String(d.getDate()).padStart(2, "0")}/${String(
    d.getMonth() + 1
  ).padStart(2, "0")}/${d.getFullYear()}`;
}

function getBuyerName(order: PortalOrderRecord): string {
  return String(order.buyer_details?.buyer_name || "Buyer").trim();
}

function getDeliverToText(order: PortalOrderRecord): string {
  const loc = String(order.buyer_details?.location_name || "").trim();
  const addr = String(order.buyer_details?.address || "").trim();
  if (loc && addr) return `${loc}\n${addr}`;
  return loc || addr || "-";
}

function formatTotalQtyByUom(items: PortalOrderItem[]): string {
  if (!items.length) return "0";
  const byUom = new Map<string, number>();
  for (const item of items) {
    const qty = Number(item.qty || 0);
    const uom = ((item.uom || "CTN").trim() || "CTN").toUpperCase();
    byUom.set(uom, (byUom.get(uom) || 0) + qty);
  }
  return Array.from(byUom.entries())
    .map(([uom, qty]) => `${qty} ${uom}`)
    .join(", ");
}

function portal_numberToWords(n: number): string {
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
  const convert = (num: number): string => {
    if (num === 0) return "";
    if (num < 20) return ones[num];
    if (num < 100)
      return tens[Math.floor(num / 10)] + (num % 10 ? " " + ones[num % 10] : "");
    if (num < 1000)
      return (
        ones[Math.floor(num / 100)] +
        " HUNDRED" +
        (num % 100 ? " AND " + convert(num % 100) : "")
      );
    if (num < 1_000_000)
      return (
        convert(Math.floor(num / 1000)) +
        " THOUSAND" +
        (num % 1000 ? " " + convert(num % 1000) : "")
      );
    return (
      convert(Math.floor(num / 1_000_000)) +
      " MILLION" +
      (num % 1_000_000 ? " " + convert(num % 1_000_000) : "")
    );
  };
  return n === 0 ? "ZERO" : convert(n);
}

function portal_amountToSingaporeDollarWords(amount: number): string {
  const rounded = Math.round(amount * 100);
  const dollars = Math.floor(rounded / 100);
  const cents = rounded % 100;
  if (cents === 0) {
    return `${portal_numberToWords(dollars)} ONLY`;
  }
  return `${portal_numberToWords(dollars)} AND CENTS ${portal_numberToWords(cents)} ONLY`;
}

function portal_emvField(id: string, value: string): string {
  const len = String(value.length).padStart(2, "0");
  return `${id}${len}${value}`;
}

function portal_crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= input.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function portal_buildPayNowQrPayload(params: {
  uen: string;
  amount: number;
  ref?: string;
}): string {
  const amtStr = Math.max(0, params.amount).toFixed(2);
  const cleanRef = (params.ref || "INVOICE")
    .replace(/[^A-Za-z0-9\-_/ ]/g, "")
    .slice(0, 25);

  const merchantAccount =
    portal_emvField("00", "SG.PAYNOW") +
    portal_emvField("01", "2") +
    portal_emvField("02", params.uen.trim().toUpperCase()) +
    portal_emvField("03", "0");

  const additionalData = cleanRef ? portal_emvField("01", cleanRef) : "";

  const base =
    portal_emvField("00", "01") +
    portal_emvField("01", "12") +
    portal_emvField("26", merchantAccount) +
    portal_emvField("52", "0000") +
    portal_emvField("53", "702") +
    (Number(amtStr) > 0 ? portal_emvField("54", amtStr) : "") +
    portal_emvField("58", "SG") +
    portal_emvField("59", "HSG GLOBAL PTE LTD") +
    portal_emvField("60", "Singapore") +
    (additionalData ? portal_emvField("62", additionalData) : "") +
    "6304";

  return `${base}${portal_crc16CcittFalse(base)}`;
}

async function portal_buildInvoiceQrDataUrl(order: PortalOrderRecord): Promise<string> {
  const items = getPortalOrderLineItems(order, "INV");
  const defaultInvTax = order.final_invoice?.tax_type || "SR9";
  let totalTaxable = 0;
  let totalZeroTax = 0;
  let totalTax = 0;
  for (const i of items) {
    const lineAmount = Number(
      i.line_total ?? Number(i.unit_price || 0) * Number(i.qty || 0)
    );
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
  const total =
    order.final_invoice?.total != null
      ? Number(order.final_invoice.total)
      : totalTaxable + totalZeroTax + totalTax;

  const qrPayload = portal_buildPayNowQrPayload({
    uen: "201627632D",
    amount: total,
    ref:
      order.ref_document?.inv_number ||
      order.final_invoice?.inv_number ||
      order.po_number,
  });
  return QRCode.toDataURL(qrPayload, {
    width: 240,
    margin: 1,
    errorCorrectionLevel: "H",
    color: { dark: "#7D1C7D", light: "#FFFFFF" },
  });
}

function drawOrderDocHeader(
  doc: jsPDF,
  order: PortalOrderRecord,
  docType: "PO" | "GDN" | "INV",
  logoDataUrl: string | null
): number {
  const pageWidth = 210;
  const margin = 14;
  const logoW = 36;
  const logoH = 20;
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, "PNG", margin, 10, logoW, logoH);
  }

  const textX = logoDataUrl ? margin + logoW + 6 : margin;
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
  doc.text(activeCompany.address, textX, 20.5);
  doc.text(`TEL: ${activeCompany.phone} | EMAIL: ${activeCompany.email}`, textX, 25);

  const boxW = 54;
  const boxH = 12;
  const boxX = pageWidth - margin - boxW;
  const boxY = 12;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(boxX, boxY, boxW, boxH);

  const boxLabel =
    docType === "PO"
      ? "PURCHASE ORDER"
      : docType === "GDN"
      ? "GOODS DELIVERY NOTE"
      : "TAX INVOICE";

  doc.setFont("courier", "bold");
  doc.setFontSize(docType === "GDN" ? 9.5 : 11);
  doc.text(boxLabel, boxX + boxW / 2, boxY + 8, { align: "center" });

  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 32, pageWidth - margin, 32);

  let y = 39;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(20, 20, 20);
  doc.text(docType === "INV" ? "BILL TO / DELIVER TO" : "BUYER / DELIVER TO", margin, y);

  y += 4.5;
  doc.setFont("courier", "bold");
  doc.setFontSize(9.5);
  doc.text(getBuyerName(order).toUpperCase(), margin, y);

  y += 4.5;
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  const addrLines = doc.splitTextToSize(getDeliverToText(order), 98) as string[];
  doc.text(addrLines, margin, y);

  const metaX = 118;
  const colonX = 152;
  const valX = 155;
  let metaY = 39;

  const invNumber =
    order.ref_document?.inv_number || order.final_invoice?.inv_number || "-";
  const gdnNumber =
    order.ref_document?.gdn_number || order.final_invoice?.gdn_number || "-";
  const deliveredDate = formatDmy(
    order.pod_details?.delivered_at ||
      order.ref_document?.do_date ||
      order.delivery_date
  );

  const termsDays = Number(
    order.payment_terms_days ??
      (order.buyer_details as Record<string, unknown> | undefined)
        ?.payment_terms_days ??
      30
  );

  const metaRows: Array<[string, string]> =
    docType === "INV"
      ? [
          ["Invoice Number", invNumber],
          [
            "Invoice Date",
            order.final_invoice?.inv_date
              ? formatDmy(order.final_invoice.inv_date)
              : "-",
          ],
          ["P/O Reference", order.po_number || order.doc_number || "-"],
          ["D/O Reference", order.ref_document?.do_number || "-"],
          ["Delivered Date", deliveredDate],
          ["Payment Terms", `${termsDays} Days`],
        ]
      : docType === "GDN"
      ? [
          ["GRN Number", gdnNumber],
          ["Delivered Date", deliveredDate],
          ["P/O Reference", order.po_number || order.doc_number || "-"],
          ["D/O Reference", order.ref_document?.do_number || "-"],
        ]
      : [
          ["PO Number", order.po_number || order.doc_number || "-"],
          ["PO Date", formatDmy(order.create_date)],
          ["Delivery", formatDmy(order.delivery_date)],
        ];

  for (const [label, value] of metaRows) {
    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    doc.text(label, metaX, metaY);
    doc.text(":", colonX, metaY);
    doc.setFont("courier", "normal");
    doc.text(String(value || "-"), valX, metaY, { maxWidth: 39 });
    metaY += 5;
  }

  return Math.max(y + addrLines.length * 4.2, metaY) + 5;
}

function renderOrderSectionIntoDoc(
  doc: jsPDF,
  order: PortalOrderRecord,
  docType: "PO" | "GDN" | "INV",
  logoDataUrl: string | null,
  isFirstSection: boolean,
  qrDataUrl?: string | null
): void {
  if (!isFirstSection) {
    doc.addPage();
  }
  const margin = 14;
  const sectionStartPage = doc.getNumberOfPages();
  const startY = drawOrderDocHeader(doc, order, docType, logoDataUrl);

  const items: PortalOrderItem[] = getPortalOrderLineItems(order, docType);
  const isGdn = docType === "GDN";

  const head = isGdn
    ? [["#", "SKU", "Product Name", "Qty", "UOM"]]
    : [["#", "SKU", "Product Name", "Qty", "Unit Price", "Amount"]];

  const body = items.map((item, idx) => {
    const qty = Number(item.qty || 0);
    const uom = (item.uom || "CTN").trim() || "CTN";
    if (isGdn) {
      return [
        String(idx + 1),
        item.sku || "-",
        item.product_name || "-",
        String(qty),
        uom,
      ];
    }
    const unitPrice = Number(item.unit_price || 0);
    const amount = Number(item.line_total ?? unitPrice * qty);
    return [
      String(idx + 1),
      item.sku || "-",
      item.product_name || "-",
      `${qty} ${uom}`,
      `$${unitPrice.toFixed(2)}`,
      `$${amount.toFixed(2)}`,
    ];
  });

  const contTopY = startY + 5;
  const tableEndYPerPage = new Map<number, number>();

  autoTable(doc, {
    startY,
    margin: {
      left: margin,
      right: margin,
      top: contTopY,
      bottom: 30,
    },
    tableWidth: 182,
    head,
    body,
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
    columnStyles: isGdn
      ? {
          0: { cellWidth: 10 },
          1: { cellWidth: 28 },
          2: { cellWidth: 106 },
          3: { cellWidth: 18, halign: "right" },
          4: { cellWidth: 20 },
        }
      : {
          0: { cellWidth: 9 },
          1: { cellWidth: 25 },
          2: { cellWidth: 78 },
          3: { cellWidth: 18 },
          4: { cellWidth: 24 },
          5: { cellWidth: 28, halign: "right" },
        },
    headStyles: {
      fillColor: [28, 40, 24],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    didDrawCell: (data) => {
      const prevEnd = tableEndYPerPage.get(data.pageNumber) || 0;
      tableEndYPerPage.set(
        data.pageNumber,
        Math.max(prevEnd, data.cell.y + data.cell.height)
      );
    },
  });

  const lastTablePage = doc.getNumberOfPages();
  let totalsY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY ?? startY + 20) + 8;

  if (totalsY > 258) {
    doc.addPage();
    totalsY = startY;
  }

  const totalQtyLabel = formatTotalQtyByUom(items);
  const subtotal = items.reduce(
    (sum, i) =>
      sum + Number(i.line_total ?? Number(i.unit_price || 0) * Number(i.qty || 0)),
    0
  );

  if (!isGdn && docType === "INV") {
    const defaultTax = order.final_invoice?.tax_type || "SR9";
    let totalTaxable = 0;
    let totalZeroTax = 0;
    let totalTax = 0;
    let hasZeroTaxItems = false;

    for (const i of items) {
      const lineAmount = Number(
        i.line_total ?? Number(i.unit_price || 0) * Number(i.qty || 0)
      );
      const itemTax = i.tax_type || defaultTax;
      if (itemTax === "ZR") {
        hasZeroTaxItems = true;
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
    const invSubtotal = totalTaxable + totalZeroTax;
    const invTotal =
      order.final_invoice?.total != null
        ? Number(order.final_invoice.total)
        : invSubtotal + totalTax;

    const labelX = 122;
    const colonX = 168;
    const valueX = 196;

    const summaryRows: Array<{ label: string; value: number; bold?: boolean }> = [
      { label: "Taxable Amount", value: totalTaxable },
      ...(hasZeroTaxItems
        ? [{ label: "Zero-Rated Amount", value: totalZeroTax }]
        : []),
      { label: "Subtotal", value: invSubtotal },
      { label: "Total GST", value: totalTax },
      { label: "Total Amount Payable", value: invTotal, bold: true },
    ];

    let rowY = totalsY;
    if (rowY + summaryRows.length * 5 + 18 > 270) {
      doc.addPage();
      rowY = startY;
    }

    if (hasZeroTaxItems) {
      doc.setFont("courier", "normal");
      doc.setFontSize(8);
      doc.setTextColor(80, 80, 80);
      doc.text("* Not subject to GST", margin, rowY);
      doc.setTextColor(20, 20, 20);
    }

    for (const row of summaryRows) {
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

    const wordsY = rowY + 3;
    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    doc.setTextColor(0, 0, 0);
    doc.text("SINGAPORE DOLLAR", margin, wordsY);

    doc.setFont("courier", "normal");
    doc.setFontSize(8.5);
    const wordsText = portal_amountToSingaporeDollarWords(invTotal);
    const wordsLines = doc.splitTextToSize(
      wordsText,
      210 - margin - (margin + 36)
    ) as string[];
    doc.text(wordsLines, margin + 36, wordsY);
    const wordsBottomY = wordsY + wordsLines.length * 4.2;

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
    doc.text(
      "Kindly make payment to the following bank account:",
      textStartX,
      payY
    );

    const invRefNo =
      order.ref_document?.inv_number ||
      order.final_invoice?.inv_number ||
      order.po_number;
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
  } else {
    const labelX = 134;
    const colonX = 162;
    const valueX = 196;

    doc.setFont("courier", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(20, 20, 20);
    doc.text("Total Qty", labelX, totalsY);
    doc.text(":", colonX, totalsY);
    doc.text(totalQtyLabel, valueX, totalsY, { align: "right" });

    if (!isGdn) {
      doc.setFont("courier", "bold");
      doc.setFontSize(9);
      doc.text("Total Amount", labelX, totalsY + 5.5);
      doc.text(":", colonX, totalsY + 5.5);
      doc.text(`$${subtotal.toFixed(2)}`, valueX, totalsY + 5.5, {
        align: "right",
      });
    }
  }

  const sectionEndPage = doc.getNumberOfPages();
  const sectionPageCount = sectionEndPage - sectionStartPage + 1;
  const footerText =
    docType === "PO"
      ? `Purchase Order for ${getBuyerName(order).toUpperCase()} — HSG Global Pte Ltd B2B Portal.`
      : docType === "GDN"
      ? "Goods Delivery Note — Please inspect goods upon delivery and report any discrepancy via Issue GRN."
      : "Invoice — HSG Global Pte Ltd (UEN: 201627632D).";

  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  const footerLines = doc.splitTextToSize(footerText, 182) as string[];

  for (let p = sectionStartPage; p <= sectionEndPage; p++) {
    doc.setPage(p);
    if (p > sectionStartPage) {
      drawOrderDocHeader(doc, order, docType, logoDataUrl);
      if (p <= lastTablePage) {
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

    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    doc.text(
      `Page ${p - sectionStartPage + 1} of ${sectionPageCount}`,
      210 - margin,
      29.5,
      { align: "right" }
    );

    if (p < sectionEndPage) {
      const pageTableBottom = tableEndYPerPage.get(p) ?? 255;
      const nextPageNoteY = Math.min(pageTableBottom + 5.5, 267);
      doc.text(
        "........................ Continue Next Page ........................",
        105,
        nextPageNoteY,
        { align: "center" }
      );
    }

    doc.setDrawColor(210, 210, 210);
    doc.setLineWidth(0.3);
    doc.line(margin, 278, 210 - margin, 278);

    doc.setFont("courier", "italic");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 100, 100);
    doc.text(footerLines, margin, 283);
  }
}

export async function buildPortalOrderDocumentBlobUrl(
  order: PortalOrderRecord,
  docType: "PO" | "GDN" | "INV"
): Promise<string> {
  const logoDataUrl = await loadLogoDataUrl();
  const qrDataUrl =
    docType === "INV" ? await portal_buildInvoiceQrDataUrl(order) : null;
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  renderOrderSectionIntoDoc(doc, order, docType, logoDataUrl, true, qrDataUrl);
  return URL.createObjectURL(doc.output("blob"));
}

export async function previewPortalOrderDocument(
  order: PortalOrderRecord,
  docType: "PO" | "GDN" | "INV"
): Promise<void> {
  const blobUrl = await buildPortalOrderDocumentBlobUrl(order, docType);
  window.open(blobUrl, "_blank", "noopener,noreferrer");
}

export async function downloadPortalOrderDocument(
  order: PortalOrderRecord,
  docType: "PO" | "GDN" | "INV" | "ALL"
): Promise<void> {
  const logoDataUrl = await loadLogoDataUrl();
  const doc = new jsPDF({ unit: "mm", format: "a4" });

  if (docType === "ALL") {
    const sections: Array<"PO" | "GDN" | "INV"> = ["PO"];
    if (order.ref_document?.gdn_number || order.final_invoice?.gdn_number) {
      sections.push("GDN");
    }
    const hasInv =
      order.ref_document?.inv_number ||
      order.final_invoice?.inv_number ||
      (order.final_invoice?.items && order.final_invoice.items.length > 0);
    if (hasInv) {
      sections.push("INV");
    }
    const qrDataUrl = hasInv ? await portal_buildInvoiceQrDataUrl(order) : null;
    sections.forEach((sec, idx) => {
      renderOrderSectionIntoDoc(
        doc,
        order,
        sec,
        logoDataUrl,
        idx === 0,
        sec === "INV" ? qrDataUrl : null
      );
    });
    doc.save(`Document-${order.po_number || order.doc_number}.pdf`);
    return;
  }

  const qrDataUrl =
    docType === "INV" ? await portal_buildInvoiceQrDataUrl(order) : null;
  renderOrderSectionIntoDoc(doc, order, docType, logoDataUrl, true, qrDataUrl);
  doc.save(`${docType}-${order.po_number || order.doc_number}.pdf`);
}

function formatPackingLabel(packSize?: string, uom?: string): string {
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

async function portal_fetchImageAsDataUrl(
  url?: string | null
): Promise<{ dataUrl: string; format: "JPEG" | "PNG" } | null> {
  if (!url) return null;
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
    return {
      dataUrl,
      format: dataUrl.includes("image/png") ? "PNG" : "JPEG",
    };
  } catch {
    return null;
  }
}

function drawStandardHsgHeader(
  doc: jsPDF,
  boxTitle: string,
  logoDataUrl: string | null,
  fontSize = 10
): number {
  const pageWidth = 210;
  const margin = 14;
  const logoW = 36;
  const logoH = 20;
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, "PNG", margin, 10, logoW, logoH);
  }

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
  doc.text(activeCompany.address, textX, 20.5);
  doc.text(`TEL: ${activeCompany.phone} | EMAIL: ${activeCompany.email}`, textX, 25);

  const boxW = 54;
  const boxH = 12;
  const boxX = pageWidth - margin - boxW;
  const boxY = 12;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(boxX, boxY, boxW, boxH);
  doc.setFont("courier", "bold");
  doc.setFontSize(fontSize);
  doc.text(boxTitle, boxX + boxW / 2, boxY + 7.5, { align: "center" });

  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 34, pageWidth - margin, 34);
  return 40;
}

export async function buildProductSpecPdfBlobUrl(
  product: PortalProduct
): Promise<string> {
  const logoDataUrl = await loadLogoDataUrl();
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = 210;
  const margin = 14;

  let cursorY = drawStandardHsgHeader(doc, "PRODUCT SPEC", logoDataUrl, 10);
  const mainPhoto = await portal_fetchImageAsDataUrl(product.image_url);
  const photoBoxSize = 40;

  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.rect(margin, cursorY, photoBoxSize, photoBoxSize);
  if (mainPhoto) {
    doc.addImage(
      mainPhoto.dataUrl,
      mainPhoto.format,
      margin + 1,
      cursorY + 1,
      photoBoxSize - 2,
      photoBoxSize - 2
    );
  } else {
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(140, 140, 140);
    doc.text("NO PHOTO", margin + photoBoxSize / 2, cursorY + photoBoxSize / 2 + 1, {
      align: "center",
    });
  }

  const infoX = margin + photoBoxSize + 6;
  const maxTextW = pageWidth - margin - infoX;

  doc.setFont("courier", "bold");
  doc.setFontSize(12);
  doc.setTextColor(20, 20, 20);
  const titleLines = doc.splitTextToSize(
    (product.product_name || product.sku).toUpperCase(),
    maxTextW
  ) as string[];
  doc.text(titleLines, infoX, cursorY + 5);

  let metaY = cursorY + 5 + titleLines.length * 5.2 + 2;
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(60, 60, 60);
  const metaRows = [
    `SKU: ${product.sku}`,
    `Brand: ${product.brand || "-"}`,
    `Category: ${product.category || "-"}`,
    `Status: Active (Salable)`,
  ];
  for (const line of metaRows) {
    doc.text(line, infoX, metaY);
    metaY += 4.8;
  }

  if (product.description) {
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(75, 75, 75);
    const descLines = doc.splitTextToSize(String(product.description).trim(), maxTextW).slice(0, 4);
    doc.text(descLines, infoX, metaY + 1);
    metaY += 1 + descLines.length * 3.5;
  }

  cursorY = Math.max(cursorY + photoBoxSize + 6, metaY + 4);

  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.setTextColor(28, 40, 24);
  doc.text("PRODUCT DETAILS & MEASUREMENTS", margin, cursorY);
  cursorY += 3;

  const packVal = formatPackingLabel(product.pack_size, product.uom);
  const shelfVal = product.shelf_life
    ? `${String(product.shelf_life).replace(/\s*months?$/i, "").trim()} Months`
    : "-";

  const specRows: Array<Array<string | { content: string; colSpan?: number }>> = [
    ["Pack / UOM", packVal, "Category", product.category || "-"],
    [
      "Single Barcode",
      product.single_barcode || "-",
      "Carton Barcode",
      product.carton_barcode || "-",
    ],
    ["Shelf Life", shelfVal, "Storage", product.storage_condition || "-"],
  ];
  if (product.description) {
    specRows.push(["Description", { content: product.description, colSpan: 3 }]);
  }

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

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);
    doc.text(
      [
        "This product specification is computer-generated by HSG Global Pte Ltd for reference only",
        "and is subject to change over time without prior notice.",
      ],
      margin,
      283
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, 284, {
      align: "right",
    });
  }

  return URL.createObjectURL(doc.output("blob"));
}

export async function buildPriceListingPdfBlobUrl(params: {
  sheetName: string;
  buyerName?: string;
  items: PortalPriceItem[];
}): Promise<string> {
  const logoDataUrl = await loadLogoDataUrl();
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageWidth = 210;
  const margin = 14;

  drawStandardHsgHeader(doc, "PRICE LISTING", logoDataUrl, 9.5);

  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(90, 90, 90);
  doc.text(`DATE: ${formatTodayDMY()}`, pageWidth - margin, 39, {
    align: "right",
  });

  let cursorY = 44;
  doc.setFont("courier", "bold");
  doc.setFontSize(13.5);
  doc.setTextColor(20, 20, 20);
  doc.text(
    (params.sheetName || "PRICE LISTING").toUpperCase(),
    pageWidth / 2,
    cursorY,
    { align: "center" }
  );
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

  const tierMap = new Map<string, PortalPriceItem[]>();
  for (const item of params.items) {
    const tier = (item.listing_type || "Permanent").trim() || "Permanent";
    if (!tierMap.has(tier)) tierMap.set(tier, []);
    tierMap.get(tier)!.push(item);
  }

  const headers = ["#", "Stock Code", "Product Details", "Packing", "Cost", "RSP"];
  const showTierHeading = tierMap.size > 1;

  for (const [tierName, tierItems] of tierMap.entries()) {
    if (cursorY > 258) {
      doc.addPage();
      cursorY = 16;
    }

    if (showTierHeading) {
      doc.setFont("courier", "bold");
      doc.setFontSize(8.5);
      doc.setTextColor(28, 40, 24);
      doc.text(`LISTING TYPE: ${tierName.toUpperCase()}`, margin, cursorY);
      cursorY += 2.5;
    }

    const body = tierItems.map((it, idx) => {
      const activeEa = it.promo_price ?? it.buyer_price;
      const buyerCostStr =
        activeEa != null ? `$${Number(activeEa).toFixed(2)} EA` : "-";
      const rspStr =
        it.market_price != null ? `$${Number(it.market_price).toFixed(2)}` : "-";
      return [
        String(idx + 1),
        it.buyer_sku || it.sku || "-",
        (it.product_name || "-").toUpperCase(),
        formatPackingLabel(it.pack_size, it.uom),
        buyerCostStr,
        rspStr,
      ];
    });

    autoTable(doc, {
      startY: cursorY,
      margin: { left: margin, right: margin },
      tableWidth: 182,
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
      },
      headStyles: {
        fillColor: [28, 40, 24],
        textColor: [255, 255, 255],
        fontStyle: "bold",
        fontSize: 7,
      },
      columnStyles: {
        0: { cellWidth: 9, halign: "center" },
        1: { cellWidth: 25 },
        2: { cellWidth: 69, fontSize: 6.5 },
        3: { cellWidth: 23 },
        4: { halign: "right", fontSize: 6.8 },
        5: { halign: "right", fontSize: 6.8 },
      },
    });

    cursorY =
      ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
        ?.finalY ?? cursorY + 20) + 6;
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);
    doc.text(
      "HSG Global Pte Ltd — Confidential Buyer Price Listing.",
      margin,
      284
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, 284, {
      align: "right",
    });
  }

  return URL.createObjectURL(doc.output("blob"));
}

export async function getOrbitPdfBrandAssets(): Promise<{
  logoDataUrl: string;
  company: CompanyDetails;
}> {
  const logoDataUrl = await getOfficialLogoDataUrl().catch(() => "");
  return { logoDataUrl, company: activeCompany };
}

export function drawOrbitStandardHeader(
  doc: jsPDF,
  title: string,
  logoDataUrl: string,
  company: CompanyDetails
): void {
  const pageWidth = doc.internal.pageSize.getWidth() || 210;
  const margin = 14;

  const logoW = 36;
  const logoH = 20;
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, "PNG", margin, 10, logoW, logoH);
  }

  const textX = margin + logoW + 6;
  doc.setFont("courier", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(20, 20, 20);
  const companyTitle = company.company_name || "HSG GLOBAL PTE LTD";
  doc.text(companyTitle, textX, 15.5);

  const titleWidth = doc.getTextWidth(`${companyTitle} `);
  doc.setFont("courier", "normal");
  doc.setFontSize(6);
  doc.text(`(${company.reg_no || "201627632D"})`, textX + titleWidth, 15.5);

  doc.setFontSize(7.5);
  doc.text(company.address, textX, 20.5);
  doc.text(`TEL: ${company.phone} | EMAIL: ${company.email}`, textX, 25);

  const boxW = 54;
  const boxH = 12;
  const boxX = pageWidth - margin - boxW;
  const boxY = 12;

  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.4);
  doc.rect(boxX, boxY, boxW, boxH);

  doc.setFont("courier", "bold");
  doc.setFontSize(title.length >= 16 ? 8 : 10);
  doc.setTextColor(0, 0, 0);
  doc.text(title, boxX + boxW / 2, boxY + 7.5, { align: "center" });

  doc.setDrawColor(210, 210, 210);
  doc.setLineWidth(0.3);
  doc.line(margin, 34, pageWidth - margin, 34);
}

export function drawOrbitStandardFooters(
  doc: jsPDF,
  docNumber: string,
  footerNote: string
): void {
  const pageWidth = doc.internal.pageSize.getWidth() || 210;
  const pageHeight = doc.internal.pageSize.getHeight() || 297;
  const margin = 14;
  const totalPages = doc.getNumberOfPages();
  const barcodeW = 54;
  const barcodeX = pageWidth - margin - barcodeW;
  const footerLineY = pageHeight - 23;
  const footerTextY = pageHeight - 18;
  const barcodeY = pageHeight - 21;
  const barcodeLabelY = pageHeight - 9;
  const footerMaxW = Math.max(120, pageWidth - margin * 2 - barcodeW - 8);

  doc.setFont("courier", "normal");
  doc.setFontSize(7.5);
  const footerLines = doc.splitTextToSize(footerNote, footerMaxW) as string[];

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - margin, 29.5, { align: "right" });

    doc.setDrawColor(210, 210, 210);
    doc.setLineWidth(0.3);
    doc.line(margin, footerLineY, pageWidth - margin, footerLineY);

    doc.setTextColor(90, 90, 90);
    doc.text(footerLines, margin, footerTextY);
    if (docNumber) {
      drawCode39Barcode(doc, docNumber, barcodeX, barcodeY, barcodeW, 9);
      doc.setFontSize(7);
      doc.text(docNumber, barcodeX + barcodeW / 2, barcodeLabelY, { align: "center" });
    }
  }
}

export async function buildTiktokOutputPdfBlobUrl(
  record: {
    id: string;
    output_month: string;
    shop_name: string;
    customer_count?: number;
    customer_paid_amount?: number;
    order_count: number;
    total_qty_ea: number;
    total_amount?: number;
    do_number?: string;
    million_ref?: string;
    invoice_number?: string;
    items?: Array<{
      sku: string;
      product_name: string;
      qty_ea: number;
      pack_size?: number | string;
    }>;
  },
  packSizeBySku?: Record<string, number>
): Promise<string> {
  const [logoDataUrl, company] = await Promise.all([
    getOfficialLogoDataUrl(),
    getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS),
  ]);
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const boxTitle = "TIKTOK OUTPUT";
  drawStandardCompanyHeader(doc, logoDataUrl, company, boxTitle);

  const margin = 14;
  let y = 41;
  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.setTextColor(20, 20, 20);
  doc.text(`Shop: ${(record.shop_name || "-").toUpperCase()}`, margin, y);
  doc.text(`Month: ${record.output_month || "-"}`, 196, y, { align: "right" });
  y += 5;

  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  const doNo = (record.do_number || record.million_ref || "").trim();
  doc.text(
    `Customer: ${Number(record.customer_count || 0)} | Orders: ${Number(record.order_count || 0)} | Items: ${Number(record.total_qty_ea || 0)} | Sale Amount: $${Number(record.customer_paid_amount || 0).toFixed(2)}`,
    margin,
    y
  );
  y += 4.5;

  if (doNo) {
    doc.setFont("courier", "bold");
    doc.text(`DO Ref (Million): ${doNo}`, margin, y);
    doc.setFont("courier", "normal");
    y += 4.5;
  }

  const rows = (Array.isArray(record.items) ? record.items : []).map((it) => {
    const skuUpper = String(it.sku || "").trim().toUpperCase();
    const qtyEa = Number(it.qty_ea || 0);
    const pack = Number(it.pack_size || packSizeBySku?.[skuUpper] || 0);
    const ctnText =
      pack > 0
        ? (() => {
            const ctn = qtyEa / pack;
            return Number.isInteger(ctn) ? `${ctn} CTN` : `${ctn.toFixed(2)} CTN`;
          })()
        : "-";
    return [
      skuUpper,
      String(it.product_name || "").toUpperCase(),
      `${qtyEa} EA`,
      ctnText,
    ];
  });

  autoTable(doc, {
    startY: y + 2,
    head: [["SKU", "Description", "Qty", "Carton"]],
    body: rows,
    margin: { top: 36, left: margin, right: margin, bottom: 26 },
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 8,
      textColor: [20, 20, 20],
      lineColor: [180, 180, 180],
      lineWidth: 0.25,
      cellPadding: 2,
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [20, 20, 20],
      fontStyle: "bold",
      fontSize: 8,
    },
    columnStyles: {
      0: { cellWidth: 32, fontSize: 8 },
      1: { cellWidth: "auto", fontSize: 7 },
      2: { cellWidth: 24, halign: "right", fontStyle: "bold", fontSize: 8 },
      3: { cellWidth: 26, halign: "right", fontStyle: "bold", fontSize: 8 },
    },
  });

  const totalPages = doc.getNumberOfPages();
  const footerText =
    "This is a computer-generated TikTok Output summary by HSG Global Pte Ltd and does not require a signature.";
  const footerLines = doc.splitTextToSize(footerText, 120) as string[];
  const barcodeVal = String(record.id || record.output_month || "TO").trim();
  const barcodeW = 48;
  const barcodeX = 210 - margin - barcodeW;

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    if (!doNo) {
      doc.setFont("courier", "bold");
      doc.setFontSize(68);
      doc.setTextColor(232, 232, 232);
      doc.text("DRAFT", 105, 165, { align: "center", angle: 45 });
    }
    if (p >= 2) {
      drawStandardCompanyHeader(doc, logoDataUrl, company, boxTitle);
    }
    doc.setDrawColor(210, 210, 210);
    doc.setLineWidth(0.3);
    doc.line(margin, 276, 210 - margin, 276);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    doc.text(footerLines, margin, 281);
    if (barcodeVal) {
      drawCode39Barcode(doc, barcodeVal, barcodeX, 278.5, barcodeW, 8);
    }
  }
  stampHeaderPageNumbers(doc, margin);

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}



function formatMonthShortYear(ym: string): string {
  const m = String(ym || "").trim().match(/^(\d{4})-(\d{2})$/);
  if (!m) return ym || "-";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, 1);
  return d.toLocaleDateString("en-SG", { month: "short", year: "numeric" });
}

function formatLastDayOfMonthDMY(ym: string): string {
  const m = String(ym || "").match(/^(\d{4})-(\d{2})$/);
  if (!m) return "-";
  const lastDay = new Date(Number(m[1]), Number(m[2]), 0);
  const dd = String(lastDay.getDate()).padStart(2, "0");
  const mm = String(lastDay.getMonth() + 1).padStart(2, "0");
  const yyyy = lastDay.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export async function buildTiktokOutputInvoicePdfBlobUrl(record: {
  id: string;
  output_month: string;
  shop_name: string;
  buyer_name?: string;
  billing_address?: string;
  term_pay?: string;
  order_count: number;
  total_qty_ea: number;
  do_number?: string;
  million_ref?: string;
  invoice_number?: string;
  invoice_amount?: number;
  invoice_file_url?: string;
  payment_proof_urls?: Array<{ name?: string; url: string }>;
  items?: Array<{
    sku: string;
    product_name: string;
    qty_ea: number;
  }>;
}): Promise<string> {
  const [logoDataUrl, company] = await Promise.all([
    getOfficialLogoDataUrl(),
    getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS),
  ]);

  const rawProofs =
    Array.isArray(record.payment_proof_urls) && record.payment_proof_urls.length > 0
      ? record.payment_proof_urls
      : record.invoice_file_url
        ? [{ name: "Payment Receipt 1", url: record.invoice_file_url }]
        : [];
  const loadedImages = (
    await Promise.all(
      rawProofs.map((pf, idx) =>
        fetchImageForPdf(pf.url, String(pf.name || `Receipt ${idx + 1}`).slice(0, 32))
      )
    )
  ).filter((x): x is LoadedPdfImage => x !== null);

  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const boxTitle = "TAX INVOICE";
  drawStandardCompanyHeader(doc, logoDataUrl, company, boxTitle);

  const margin = 14;
  const monthLabel = formatMonthShortYear(record.output_month);
  const doNo = (record.do_number || record.million_ref || "").trim();
  const invNo = (record.invoice_number || "").trim();
  const totalInclGst = Number(record.invoice_amount || 0);
  const subtotalExclGst = Math.round((totalInclGst / 1.09) * 100) / 100;
  const gstAmount = Math.round((totalInclGst - subtotalExclGst) * 100) / 100;

  const billToName = (record.buyer_name || "-").toUpperCase();
  const billingAddr = String(record.billing_address || "").trim();
  const invDateStr = formatLastDayOfMonthDMY(record.output_month);
  const termPayStr = String(record.term_pay || "").trim() || "-";

  const sectionStartY = 41;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text("BILLING TO :", margin, sectionStartY);
  const buyerLines = doc.splitTextToSize(billToName, 92) as string[];
  doc.text(buyerLines, margin, sectionStartY + 4.5);

  let leftBottomY = sectionStartY + 4.5 + buyerLines.length * 4 + 2;
  if (billingAddr) {
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    const billingY = sectionStartY + 4.5 + buyerLines.length * 4;
    const billingLines = doc.splitTextToSize(billingAddr.toUpperCase(), 92) as string[];
    doc.text(billingLines, margin, billingY);
    leftBottomY = billingY + billingLines.length * 4 + 4;
  }

  const metaX = 118;
  const valX = 154;
  const metaRows: Array<[string, string]> = [
    ["Invoice Number :", invNo || "-"],
    ["Invoice Date   :", invDateStr],
    ["D/O Reference  :", doNo || "-"],
    ["Payment Terms  :", termPayStr],
  ];
  let rowY = sectionStartY;
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  for (const [label, value] of metaRows) {
    doc.setFont("courier", "bold");
    doc.text(label, metaX, rowY);
    doc.setFont("courier", "normal");
    doc.text(value, valX, rowY);
    rowY += 4.5;
  }

  const y = Math.max(leftBottomY, rowY + 4);

  autoTable(doc, {
    startY: y,
    head: [["Description", "Total (Incl. GST)"]],
    body: [[`Sales of Month ${monthLabel}`, `$${totalInclGst.toFixed(2)}`]],
    margin: { top: 36, left: margin, right: margin, bottom: 26 },
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 8.5,
      textColor: [20, 20, 20],
      lineColor: [180, 180, 180],
      lineWidth: 0.25,
      cellPadding: 2.5,
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [20, 20, 20],
      fontStyle: "bold",
      fontSize: 8.5,
    },
    columnStyles: {
      0: { cellWidth: "auto", fontStyle: "bold" },
      1: { cellWidth: 42, halign: "right", fontStyle: "bold" },
    },
  });

  const afterSummaryY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 18;
  let sumY = afterSummaryY + 5;
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(60, 60, 60);
  doc.text(`Subtotal (Excl. 9% GST):`, 152, sumY, { align: "right" });
  doc.text(`$${subtotalExclGst.toFixed(2)}`, 196, sumY, { align: "right" });
  sumY += 4.5;
  doc.text(`GST (9%):`, 152, sumY, { align: "right" });
  doc.text(`$${gstAmount.toFixed(2)}`, 196, sumY, { align: "right" });
  sumY += 4.5;
  doc.setFont("courier", "bold");
  doc.setTextColor(20, 20, 20);
  doc.text(`Total (Incl. GST):`, 152, sumY, { align: "right" });
  doc.text(`$${totalInclGst.toFixed(2)}`, 196, sumY, { align: "right" });

  sumY += 8;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.text(`ITEMS OUTPUT (TOTAL QTY: ${Number(record.total_qty_ea || 0)})`, margin, sumY);

  const itemRows = (Array.isArray(record.items) ? record.items : []).map((it) => [
    String(it.sku || "").toUpperCase(),
    String(it.product_name || "").toUpperCase(),
    String(Number(it.qty_ea || 0)),
  ]);

  autoTable(doc, {
    startY: sumY + 2.5,
    head: [["SKU", "Description", "Qty"]],
    body: itemRows,
    margin: { top: 36, left: margin, right: margin, bottom: 26 },
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 8,
      textColor: [20, 20, 20],
      lineColor: [180, 180, 180],
      lineWidth: 0.25,
      cellPadding: 2,
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [20, 20, 20],
      fontStyle: "bold",
      fontSize: 8,
    },
    columnStyles: {
      0: { cellWidth: 34, fontSize: 8 },
      1: { cellWidth: "auto", fontSize: 7 },
      2: { cellWidth: 24, halign: "right", fontStyle: "bold", fontSize: 8 },
    },
  });

  if (loadedImages.length > 0) {
    const cellW = 88;
    const cellH = 88;
    const gapX = 6;
    const gapY = 6;
    const gridTopY = 46;
    const perPage = 4;

    loadedImages.forEach((img, idx) => {
      const slot = idx % perPage;
      if (slot === 0) {
        doc.addPage();
        doc.setFont("courier", "bold");
        doc.setFontSize(10.5);
        doc.setTextColor(20, 20, 20);
        doc.text("PAYMENT PROOF RECEIPTS", 105, 41, { align: "center" });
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
    });
  }

  const totalPages = doc.getNumberOfPages();
  const footerText =
    "This is a computer-generated Tax Invoice by HSG Global Pte Ltd and does not require a signature.";
  const footerLines = doc.splitTextToSize(footerText, 120) as string[];
  const barcodeVal = String(invNo || record.id || "INV").trim();
  const barcodeW = 48;
  const barcodeX = 210 - margin - barcodeW;

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    if (p >= 2) {
      drawStandardCompanyHeader(doc, logoDataUrl, company, boxTitle);
    }
    doc.setDrawColor(210, 210, 210);
    doc.setLineWidth(0.3);
    doc.line(margin, 276, 210 - margin, 276);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    doc.text(footerLines, margin, 281);
    if (barcodeVal) {
      drawCode39Barcode(doc, barcodeVal, barcodeX, 278.5, barcodeW, 8);
    }
  }
  stampHeaderPageNumbers(doc, margin);

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}
export async function buildArchiveAccountingPdfBlobUrl(record: {
  kind: "invoice" | "cn";
  ref_number: string;
  doc_date: number;
  bill_to: string;
  billing_address?: string;
  term_pay?: string;
  total: number;
  items?: Array<{
    sku?: string;
    product_name?: string;
    qty?: number;
    unit_price?: number;
    tax_type?: string;
  }>;
}): Promise<string> {
  const [logoDataUrl, company] = await Promise.all([
    getOfficialLogoDataUrl(),
    getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS),
  ]);

  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const isCn = record.kind === "cn";
  const boxTitle = isCn ? "CREDIT NOTE" : "TAX INVOICE";
  drawStandardCompanyHeader(doc, logoDataUrl, company, boxTitle);

  const margin = 14;
  const sectionStartY = 41;
  const billToName = (record.bill_to || "-").toUpperCase();
  const billingAddr = String(record.billing_address || "").trim();

  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text("BILLING TO :", margin, sectionStartY);
  const buyerLines = doc.splitTextToSize(billToName, 92) as string[];
  doc.text(buyerLines, margin, sectionStartY + 4.5);

  let leftBottomY = sectionStartY + 4.5 + buyerLines.length * 4 + 2;
  if (billingAddr) {
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    const billingY = sectionStartY + 4.5 + buyerLines.length * 4;
    const billingLines = doc.splitTextToSize(billingAddr.toUpperCase(), 92) as string[];
    doc.text(billingLines, margin, billingY);
    leftBottomY = billingY + billingLines.length * 4 + 4;
  }

  const metaX = 118;
  const valX = 154;
  const dateStr = record.doc_date ? formatDateDMY(record.doc_date) : "-";
  const metaRows: Array<[string, string]> = [
    [isCn ? "CN Number      :" : "Invoice Number :", record.ref_number || "-"],
    [isCn ? "CN Date        :" : "Invoice Date   :", dateStr],
    ["Payment Terms  :", record.term_pay || "-"],
  ];
  let rowY = sectionStartY;
  doc.setFontSize(8.5);
  for (const [label, val] of metaRows) {
    doc.setFont("courier", "bold");
    doc.text(label, metaX, rowY);
    doc.setFont("courier", "normal");
    doc.text(val, valX, rowY);
    rowY += 4.5;
  }

  const y = Math.max(leftBottomY, rowY + 4);
  const items = Array.isArray(record.items) ? record.items : [];
  const totalInclGst = Number(record.total || 0);
  const subtotalExclGst = Math.round((totalInclGst / 1.09) * 100) / 100;
  const gstAmount = Math.round((totalInclGst - subtotalExclGst) * 100) / 100;

  if (items.length > 0) {
    autoTable(doc, {
      startY: y,
      head: [["#", "SKU", "Description", "Qty", "Unit Price", "Amount"]],
      body: items.map((it, idx) => {
        const q = Number(it.qty || 0);
        const up = Number(it.unit_price || 0);
        return [
          String(idx + 1),
          String(it.sku || "-"),
          String(it.product_name || "-"),
          String(q),
          `$${up.toFixed(2)}`,
          `$${(q * up).toFixed(2)}`,
        ];
      }),
      margin: { top: 36, left: margin, right: margin, bottom: 26 },
      theme: "grid",
      styles: {
        font: "courier",
        fontSize: 8,
        textColor: [20, 20, 20],
        lineColor: [180, 180, 180],
        lineWidth: 0.25,
        cellPadding: 2.2,
      },
      headStyles: {
        fillColor: [28, 40, 24],
        textColor: [255, 255, 255],
        fontStyle: "bold",
      },
      columnStyles: {
        0: { cellWidth: 10, halign: "center" },
        1: { cellWidth: 28 },
        3: { cellWidth: 18, halign: "right" },
        4: { cellWidth: 24, halign: "right" },
        5: { cellWidth: 26, halign: "right" },
      },
    });
  } else {
    autoTable(doc, {
      startY: y,
      head: [["Description", "Total (Incl. GST)"]],
      body: [[`${isCn ? "Credit Note" : "Tax Invoice"} ${record.ref_number || ""}`, `$${totalInclGst.toFixed(2)}`]],
      margin: { top: 36, left: margin, right: margin, bottom: 26 },
      theme: "grid",
      styles: {
        font: "courier",
        fontSize: 8.5,
        textColor: [20, 20, 20],
        lineColor: [180, 180, 180],
        lineWidth: 0.25,
        cellPadding: 2.5,
      },
      headStyles: {
        fillColor: [28, 40, 24],
        textColor: [255, 255, 255],
        fontStyle: "bold",
      },
      columnStyles: {
        1: { cellWidth: 42, halign: "right" },
      },
    });
  }

  const afterTableY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 20) + 6;
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.text(`Subtotal (Excl. 9% GST):`, 152, afterTableY, { align: "right" });
  doc.text(`$${subtotalExclGst.toFixed(2)}`, 196, afterTableY, { align: "right" });
  doc.text(`GST (9%):`, 152, afterTableY + 4.5, { align: "right" });
  doc.text(`$${gstAmount.toFixed(2)}`, 196, afterTableY + 4.5, { align: "right" });
  doc.setFont("courier", "bold");
  doc.text(`Total (Incl. GST):`, 152, afterTableY + 9, { align: "right" });
  doc.text(`$${totalInclGst.toFixed(2)}`, 196, afterTableY + 9, { align: "right" });

  stampHeaderPageNumbers(doc, margin);
  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}

export async function generateB2COrPdfBlobUrl(order: OrderRecord): Promise<string> {
  return generateB2CDoAndOrPdfBlobUrl(order, undefined, { orOnly: true });
}

export async function generateB2CDoAndOrPdfBlobUrl(
  order: OrderRecord,
  markLabel?: string,
  options?: { orOnly?: boolean }
): Promise<string> {
  const [logoDataUrl, company] = await Promise.all([
    getOfficialLogoDataUrl(),
    getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS),
  ]);

  let doc: jsPDF;
  if (options?.orOnly) {
    doc = new jsPDF({ unit: "mm", format: "a4" });
  } else {
    const rendered = await renderB2BDocumentToPdf(
      order,
      "DO",
      logoDataUrl,
      null,
      0,
      undefined,
      undefined,
      undefined,
      false,
      markLabel
    );
    doc = rendered.doc;
    doc.addPage();
  }
  const orStartPage = doc.getNumberOfPages();
  drawStandardCompanyHeader(doc, logoDataUrl, company, "OFFICIAL RECEIPT");

  const margin = 14;
  const ref = (order.ref_document || {}) as Record<string, unknown>;
  const bd = (order.buyer_details || {}) as Record<string, unknown>;
  const orNumber = String(ref.or_number || `OR-${order.doc_number}`).trim();

  let y = 41;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text("RECEIVED FROM :", margin, y);
  doc.text(`Order Ref    : ${orNumber}`, 196, y, { align: "right" });
  y += 4.5;

  const custName = String(bd.buyer_name || "-").toUpperCase();
  doc.text(custName, margin, y);
  doc.setFont("courier", "normal");
  doc.text(`Date         : ${formatDateDMY(order.create_date)}`, 196, y, { align: "right" });
  y += 4.5;

  const addr = [String(bd.delivery_address || ""), String(bd.postal_code ? `SINGAPORE ${bd.postal_code}` : "")]
    .filter(Boolean)
    .join(", ")
    .toUpperCase();
  if (addr) {
    const addrLines = doc.splitTextToSize(addr, 100) as string[];
    doc.text(addrLines, margin, y);
    y += addrLines.length * 4;
  }
  y = Math.max(y + 4, 58);

  const items = order.order_items?.do_items?.length
    ? order.order_items.do_items
    : order.order_items?.po_items || [];
  autoTable(doc, {
    startY: y,
    head: [["#", "SKU", "Description", "Qty", "Unit Price", "Amount"]],
    body: items.map((it, idx) => {
      const q = Number(it.qty || 0);
      const up = Number(it.unit_price || 0);
      return [
        String(idx + 1),
        String(it.sku || "-"),
        String(it.product_name || "-"),
        String(q),
        `$${up.toFixed(2)}`,
        `$${(q * up).toFixed(2)}`,
      ];
    }),
    margin: { top: 36, left: margin, right: margin, bottom: 26 },
    theme: "grid",
    styles: {
      font: "courier",
      fontSize: 8,
      textColor: [20, 20, 20],
      lineColor: [180, 180, 180],
      lineWidth: 0.25,
      cellPadding: 2.2,
    },
    headStyles: {
      fillColor: [28, 40, 24],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      1: { cellWidth: 28 },
      3: { cellWidth: 18, halign: "right" },
      4: { cellWidth: 24, halign: "right" },
      5: { cellWidth: 26, halign: "right" },
    },
  });

  const sub = items.reduce((s, it) => s + Number(it.qty || 0) * Number(it.unit_price || 0), 0);
  const totalInclGst = Number((order.final_invoice as Record<string, unknown> | undefined)?.grand_total ?? Math.round(sub * 1.09 * 100) / 100);
  const gst = Math.round((totalInclGst - totalInclGst / 1.09) * 100) / 100;
  const excl = Math.round((totalInclGst - gst) * 100) / 100;

  let afterY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 20) + 6;
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.text("Subtotal (Excl. 9% GST):", 152, afterY, { align: "right" });
  doc.text(`$${excl.toFixed(2)}`, 196, afterY, { align: "right" });
  doc.text("GST (9%):", 152, afterY + 4.5, { align: "right" });
  doc.text(`$${gst.toFixed(2)}`, 196, afterY + 4.5, { align: "right" });
  doc.setFont("courier", "bold");
  doc.text("Total Paid (Incl. GST):", 152, afterY + 9, { align: "right" });
  doc.text(`$${totalInclGst.toFixed(2)}`, 196, afterY + 9, { align: "right" });

  const txs = Array.isArray(ref.payment_transactions)
    ? (ref.payment_transactions as Array<{ reference?: string; amount?: number; paid_at?: number }>)
    : [];
  if (txs.length > 0) {
    afterY += 16;
    doc.setFont("courier", "bold");
    doc.setFontSize(8.5);
    doc.text("PAYMENT TRANSACTIONS", margin, afterY);
    autoTable(doc, {
      startY: afterY + 2,
      head: [["Reference", "Date", "Amount"]],
      body: txs.map((tx) => [
        String(tx.reference || "-"),
        tx.paid_at ? formatDateDMY(tx.paid_at) : "-",
        `$${Number(tx.amount || 0).toFixed(2)}`,
      ]),
      margin: { top: 36, left: margin, right: margin, bottom: 24 },
      theme: "grid",
      styles: { font: "courier", fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [245, 245, 245], textColor: [20, 20, 20], fontStyle: "bold" },
    });
  }

  const orEndPage = doc.getNumberOfPages();
  const orFooterLines = doc.splitTextToSize(
    "This is a computer-generated Official Receipt by HSG Global Pte Ltd and does not require a signature.",
    120
  ) as string[];
  for (let p = orStartPage; p <= orEndPage; p++) {
    doc.setPage(p);
    doc.setDrawColor(210, 210, 210);
    doc.setLineWidth(0.3);
    doc.line(margin, 276, 210 - margin, 276);
    doc.setFont("courier", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(90, 90, 90);
    doc.text(orFooterLines, margin, 281);
    drawCode39Barcode(doc, orNumber, 210 - margin - 54, 278.5, 54, 8);
  }

  stampHeaderPageNumbers(doc, margin);
  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}

export async function buildB2COutputInvoicePdfBlobUrl(record: {
  id: string;
  output_month: string;
  buyer_name?: string;
  billing_address?: string;
  term_pay?: string;
  total_qty_ea: number;
  invoice_number?: string;
  invoice_amount?: number;
  total_amount?: number;
  items?: Array<{ sku: string; product_name: string; qty_ea: number }>;
  payment_transactions?: Array<{
    doc_number?: string;
    or_number?: string;
    customer_name?: string;
    reference?: string;
    amount?: number;
    paid_at?: number;
    proof_url?: string;
  }>;
}): Promise<string> {
  const [logoDataUrl, company] = await Promise.all([
    getOfficialLogoDataUrl(),
    getSharedCompanyDetails().catch(() => DEFAULT_COMPANY_DETAILS),
  ]);

  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const boxTitle = "TAX INVOICE";
  drawStandardCompanyHeader(doc, logoDataUrl, company, boxTitle);

  const margin = 14;
  const monthLabel = formatMonthShortYear(record.output_month);
  const invNo = String(record.invoice_number || "").trim();
  const totalInclGst = Number(record.invoice_amount || record.total_amount || 0);
  const subtotalExclGst = Math.round((totalInclGst / 1.09) * 100) / 100;
  const gstAmount = Math.round((totalInclGst - subtotalExclGst) * 100) / 100;

  const billToName = (record.buyer_name || "RETAIL CONSUMER").toUpperCase();
  const billingAddr = String(record.billing_address || "").trim();
  const invDateStr = formatLastDayOfMonthDMY(record.output_month);
  const termPayStr = String(record.term_pay || "").trim() || "Cash";

  const sectionStartY = 41;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text("BILLING TO :", margin, sectionStartY);
  const buyerLines = doc.splitTextToSize(billToName, 92) as string[];
  doc.text(buyerLines, margin, sectionStartY + 4.5);

  let leftBottomY = sectionStartY + 4.5 + buyerLines.length * 4 + 2;
  if (billingAddr) {
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    const billingY = sectionStartY + 4.5 + buyerLines.length * 4;
    const billingLines = doc.splitTextToSize(billingAddr.toUpperCase(), 92) as string[];
    doc.text(billingLines, margin, billingY);
    leftBottomY = billingY + billingLines.length * 4 + 4;
  }

  const metaX = 118;
  const valX = 154;
  const metaRows: Array<[string, string]> = [
    ["Invoice Number :", invNo || "-"],
    ["Invoice Date   :", invDateStr],
    ["Payment Terms  :", termPayStr],
  ];
  let rowY = sectionStartY;
  doc.setFontSize(8.5);
  for (const [label, value] of metaRows) {
    doc.setFont("courier", "bold");
    doc.text(label, metaX, rowY);
    doc.setFont("courier", "normal");
    doc.text(value, valX, rowY);
    rowY += 4.5;
  }

  const y = Math.max(leftBottomY, rowY + 4);
  autoTable(doc, {
    startY: y,
    head: [["Description", "Total (Incl. GST)"]],
    body: [[`B2C Retail Sales of Month ${monthLabel}`, `$${totalInclGst.toFixed(2)}`]],
    margin: { top: 36, left: margin, right: margin, bottom: 26 },
    theme: "grid",
    styles: { font: "courier", fontSize: 8.5, cellPadding: 2.5 },
    headStyles: { fillColor: [28, 40, 24], textColor: [255, 255, 255], fontStyle: "bold" },
    columnStyles: { 1: { cellWidth: 42, halign: "right" } },
  });

  let sumY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 16) + 6;
  doc.setFont("courier", "normal");
  doc.setFontSize(8.5);
  doc.text(`Subtotal (Excl. 9% GST):`, 152, sumY, { align: "right" });
  doc.text(`$${subtotalExclGst.toFixed(2)}`, 196, sumY, { align: "right" });
  sumY += 4.5;
  doc.text(`GST (9%):`, 152, sumY, { align: "right" });
  doc.text(`$${gstAmount.toFixed(2)}`, 196, sumY, { align: "right" });
  sumY += 4.5;
  doc.setFont("courier", "bold");
  doc.text(`Total (Incl. GST):`, 152, sumY, { align: "right" });
  doc.text(`$${totalInclGst.toFixed(2)}`, 196, sumY, { align: "right" });

  sumY += 8;
  doc.text(`ITEMS OUTPUT (TOTAL QTY: ${Number(record.total_qty_ea || 0)})`, margin, sumY);
  const items = Array.isArray(record.items) ? record.items : [];
  if (items.length > 0) {
    autoTable(doc, {
      startY: sumY + 2,
      head: [["SKU", "Description", "Qty"]],
      body: items.map((it) => [it.sku, it.product_name, String(it.qty_ea)]),
      margin: { top: 36, left: margin, right: margin, bottom: 26 },
      theme: "grid",
      styles: { font: "courier", fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [245, 245, 245], textColor: [20, 20, 20], fontStyle: "bold" },
      columnStyles: { 0: { cellWidth: 34 }, 2: { cellWidth: 22, halign: "right" } },
    });
  }

  const txs = Array.isArray(record.payment_transactions) ? record.payment_transactions : [];
  if (txs.length > 0) {
    doc.addPage();
    drawStandardCompanyHeader(doc, logoDataUrl, company, "PAYMENT DETAILS");
    doc.setFont("courier", "bold");
    doc.setFontSize(9);
    doc.text(`CUSTOMER PAYMENT TRANSACTIONS — ${monthLabel}`, margin, 41);
    autoTable(doc, {
      startY: 45,
      head: [["OR Number", "Customer", "Reference", "Date", "Amount"]],
      body: txs.map((tx) => [
        String(tx.or_number || tx.doc_number || "-"),
        String(tx.customer_name || "-"),
        String(tx.reference || "-"),
        tx.paid_at ? formatDateDMY(tx.paid_at) : "-",
        `$${Number(tx.amount || 0).toFixed(2)}`,
      ]),
      margin: { top: 36, left: margin, right: margin, bottom: 26 },
      theme: "grid",
      styles: { font: "courier", fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [28, 40, 24], textColor: [255, 255, 255], fontStyle: "bold" },
    });

    const proofUrls = txs
      .map((tx, idx) => ({
        url: String(tx.proof_url || "").trim(),
        label: `${tx.or_number || "OR"} · $${Number(tx.amount || 0).toFixed(2)} (#${idx + 1})`,
      }))
      .filter((x) => Boolean(x.url));
    if (proofUrls.length > 0) {
      const loadedImages = (
        await Promise.all(proofUrls.map((p) => fetchImageForPdf(p.url, p.label)))
      ).filter((x): x is LoadedPdfImage => x !== null);
      if (loadedImages.length > 0) {
        const cellW = 86;
        const cellH = 98;
        const gapX = 10;
        const gapY = 8;
        for (let i = 0; i < loadedImages.length; i += 4) {
          doc.addPage();
          drawStandardCompanyHeader(doc, logoDataUrl, company, "PAYMENT PROOFS");
          const chunk = loadedImages.slice(i, i + 4);
          chunk.forEach((img, slotIdx) => {
            const col = slotIdx % 2;
            const row = Math.floor(slotIdx / 2);
            const x = margin + col * (cellW + gapX);
            const cy = 40 + row * (cellH + gapY);
            doc.setFont("courier", "bold");
            doc.setFontSize(7.5);
            doc.text(img.label, x, cy);
            const boxY = cy + 2;
            const maxH = cellH - 8;
            const scale = Math.min(cellW / img.width, maxH / img.height);
            const drawW = img.width * scale;
            const drawH = img.height * scale;
            doc.addImage(img.dataUrl, img.format, x + (cellW - drawW) / 2, boxY, drawW, drawH);
          });
        }
      }
    }
  }

  stampHeaderPageNumbers(doc, margin);
  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}

export interface TiktokRecoveryJobPdfInput {
  id: string;
  order_id: string;
  shop_name?: string;
  recipient_name: string;
  recipient_phone?: string;
  delivery_address: string;
  postal_code?: string;
  client_availability?: string;
  remark?: string;
  issue_remarks?: string[];
  deliver_items?: Array<{
    sku?: string;
    product_name?: string;
    qty: number;
    uom?: string;
    deduct_stock?: boolean;
  }>;
  collect_items?: Array<{
    sku?: string;
    product_name?: string;
    qty: number;
    uom?: string;
  }>;
  created_at?: number;
}

/**
 * Generates an A4 Recovery Job Paper with oversized, high-contrast typography
 * so it remains sharp and readable when scaled down to ~64% on thermal labels.
 */
export async function buildTiktokRecoveryJobPdfBlobUrl(
  job: TiktokRecoveryJobPdfInput
): Promise<string> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 12;
  const contentW = pageW - margin * 2;
  let y = 14;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageH - 14) {
      doc.addPage();
      y = 14;
    }
  };

  const drawSectionHeader = (title: string) => {
    ensureSpace(14);
    doc.setFillColor(24, 24, 27);
    doc.rect(margin, y, contentW, 9, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.text(title, margin + 3, y + 6.4);
    doc.setTextColor(0, 0, 0);
    y += 12;
  };

  // Header Banner
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.8);
  doc.rect(margin, y, contentW, 28);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(24);
  doc.text("RECOVERY JOB", margin + 4, y + 10);

  doc.setFontSize(13);
  doc.setFont("helvetica", "normal");
  const dateStr = job.created_at
    ? new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Singapore",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(new Date(job.created_at))
    : "";
  doc.text(`${job.id}${dateStr ? `  |  ${dateStr}` : ""}`, margin + 4, y + 17.5);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.text(`Shop: ${job.shop_name || "-"}`, margin + 4, y + 24.5);

  doc.setFontSize(14);
  doc.text(`Order ID: ${job.order_id}`, pageW - margin - 4, y + 10, { align: "right" });
  y += 33;

  // Report Remark
  const remarkLinesInput = [
    ...(Array.isArray(job.issue_remarks) ? job.issue_remarks : []),
    ...(job.remark ? [job.remark] : []),
  ].filter(Boolean);
  drawSectionHeader("REPORT REMARK");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  const remarkText = remarkLinesInput.length > 0 ? remarkLinesInput.join("\n") : "-";
  const splitRemark = doc.splitTextToSize(remarkText, contentW - 4);
  ensureSpace(splitRemark.length * 7 + 4);
  doc.text(splitRemark, margin + 2, y + 2);
  y += splitRemark.length * 7 + 6;

  // Deliver Items
  drawSectionHeader("DELIVER ITEMS (SEND)");
  const deliverItems = Array.isArray(job.deliver_items) ? job.deliver_items : [];
  if (deliverItems.length === 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(15);
    doc.text("None", margin + 2, y + 2);
    y += 10;
  } else {
    deliverItems.forEach((it, idx) => {
      const nameLines = doc.splitTextToSize(
        `${idx + 1}. ${it.product_name || it.sku || "-"}`,
        contentW - 40
      );
      const rowH = Math.max(12, nameLines.length * 7 + 6);
      ensureSpace(rowH);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text(nameLines, margin + 2, y + 2);
      doc.setFontSize(18);
      doc.text(`${it.qty} ${it.uom || "EA"}`, pageW - margin - 2, y + 3, { align: "right" });
      doc.setFont("helvetica", "normal");
      doc.setFontSize(12.5);
      doc.text(
        `SKU: ${it.sku || "-"}   |   ${it.deduct_stock !== false ? "Stock Out" : "No Stock Out"}`,
        margin + 6,
        y + nameLines.length * 7 + 1
      );
      y += rowH + 3;
      doc.setDrawColor(180, 180, 180);
      doc.setLineWidth(0.3);
      doc.line(margin, y - 1, pageW - margin, y - 1);
    });
    y += 3;
  }

  // Collect Items
  drawSectionHeader("COLLECT ITEMS (RETURN)");
  const collectItems = Array.isArray(job.collect_items) ? job.collect_items : [];
  if (collectItems.length === 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(15);
    doc.text("None", margin + 2, y + 2);
    y += 10;
  } else {
    collectItems.forEach((it, idx) => {
      const nameLines = doc.splitTextToSize(
        `${idx + 1}. ${it.product_name || it.sku || "-"}`,
        contentW - 40
      );
      const rowH = Math.max(11, nameLines.length * 7 + 5);
      ensureSpace(rowH);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.text(nameLines, margin + 2, y + 2);
      doc.setFontSize(18);
      doc.text(`${it.qty} ${it.uom || "EA"}`, pageW - margin - 2, y + 3, { align: "right" });
      y += rowH + 2;
      doc.setDrawColor(180, 180, 180);
      doc.setLineWidth(0.3);
      doc.line(margin, y - 1, pageW - margin, y - 1);
    });
    y += 3;
  }

  // Recipient & Address
  drawSectionHeader("RECIPIENT & ADDRESS");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  const recNameLines = doc.splitTextToSize(job.recipient_name || "-", contentW - 4);
  ensureSpace(recNameLines.length * 8 + 20);
  doc.text(recNameLines, margin + 2, y + 2);
  y += recNameLines.length * 8 + 2;

  if (job.recipient_phone) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.text(`Tel: ${job.recipient_phone}`, margin + 2, y + 2);
    y += 8;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(15.5);
  const fullAddr = [job.delivery_address, job.postal_code ? `Singapore ${job.postal_code}` : ""]
    .filter(Boolean)
    .join("\n");
  const addrLines = doc.splitTextToSize(fullAddr || "-", contentW - 4);
  ensureSpace(addrLines.length * 7 + 6);
  doc.text(addrLines, margin + 2, y + 2);
  y += addrLines.length * 7 + 6;

  // Client Free Time / Door Instruction
  drawSectionHeader("CLIENT TIME / INSTRUCTION");
  const availText = job.client_availability?.trim() || "Standard Delivery / Contact Client";
  const availLines = doc.splitTextToSize(availText, contentW - 8);
  const boxH = Math.max(16, availLines.length * 8 + 8);
  ensureSpace(boxH + 4);
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.8);
  doc.rect(margin, y, contentW, boxH);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.text(availLines, margin + 4, y + 9);

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}

export interface ExtractedAwbRecipient {
  recipient_name: string;
  delivery_address: string;
  postal_code: string;
  pageImageBase64?: string;
}

/**
 * Extracts Recipient Name, Delivery Address, and 6-digit SG Postal Code
 * from a TikTok AWB PDF blob URL using pdfjs-dist (matching J&T/TikTok box layout),
 * and renders page 1 to PNG base64 as OCR fallback if text extraction is incomplete.
 */
export async function extractTiktokAwbRecipientFromBlobUrl(
  blobUrl: string
): Promise<ExtractedAwbRecipient> {
  const res = await fetch(blobUrl);
  const arrayBuffer = await res.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
  const page = await pdf.getPage(1);
  const textContent = await page.getTextContent();

  const lineMap = new Map<number, Array<{ x: number; str: string }>>();
  for (const item of textContent.items) {
    if (!("str" in item)) continue;
    const str = String(item.str || "").trim();
    if (!str) continue;
    const tr = (item as { transform?: number[] }).transform || [1, 0, 0, 1, 0, 0];
    const yKey = Math.round(tr[5] / 4) * 4;
    const list = lineMap.get(yKey) || [];
    list.push({ x: tr[4], str });
    lineMap.set(yKey, list);
  }

  const lines = Array.from(lineMap.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([, parts]) =>
      parts
        .sort((a, b) => a.x - b.x)
        .map((p) => p.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter(Boolean);

  const isSenderLine = (ln: string) =>
    /HSG\s*GLOBAL|BIBIK|EUNOS|409461|8089\s*2248|\bSender\b|\bFROM:/i.test(ln);

  // 1. Postal Code: 6-digit SG postal code (typically in routing box above Reciver)
  let postalCode = "";
  for (const ln of lines) {
    if (isSenderLine(ln)) continue;
    const m = ln.match(/(?:^|\s)(\d{6})(?:\s|$)/);
    if (m && m[1]) {
      postalCode = m[1];
      break;
    }
  }

  // 2. Recipient Name: on the "Reciver" / "Receiver" / "Recipient" row (before "(+65)...")
  let recipientName = "";
  let receiverLineIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    const recMatch = ln.match(/\b(?:Reciver|Receiver|Recipient)\b\s*[:\-]?\s*(.*)$/i);
    if (recMatch) {
      receiverLineIdx = i;
      let namePart = String(recMatch[1] || "")
        .replace(/\(\+?\d+\)[\d*\s-]+.*/i, "")
        .replace(/Delivery\s*Attempts.*/i, "")
        .trim();
      if (namePart) recipientName = namePart;
      break;
    }
  }

  // 3. Address: lines below Reciver row up to Sender / Order ID / Weight / standalone unit repeat
  let deliveryAddress = "";
  if (receiverLineIdx >= 0) {
    const addrParts: string[] = [];
    for (let i = receiverLineIdx + 1; i < lines.length; i++) {
      const ln = lines[i]
        .replace(/Delivery\s*Attempts.*/i, "")
        .replace(/\b[123]\s+[123]\s+[123]\b/g, "")
        .trim();
      if (!ln) continue;
      if (isSenderLine(ln) || /\bOrder\s*ID\b|\bWeight\b|\bShip\s*by\b/i.test(ln)) break;
      // Stop if this line is just repeating the unit number (e.g. big "13-270" box below address)
      if (addrParts.length > 0 && addrParts[addrParts.length - 1] === ln) break;
      addrParts.push(ln);
      if (addrParts.length >= 3) break;
    }
    deliveryAddress = addrParts.join(", ");
  }

  let pageImageBase64: string | undefined;
  if (!recipientName || !deliveryAddress || !postalCode) {
    try {
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        await page.render({ canvasContext: ctx, viewport }).promise;
        const dataUrl = canvas.toDataURL("image/png");
        pageImageBase64 = dataUrl.replace(/^data:image\/png;base64,/, "");
      }
    } catch {
      // Ignore canvas render failure
    }
  }

  return {
    recipient_name: recipientName,
    delivery_address: deliveryAddress,
    postal_code: postalCode,
    pageImageBase64,
  };
}

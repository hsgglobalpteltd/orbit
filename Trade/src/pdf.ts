import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import QRCode from "qrcode";
import {
  getPortalOrderLineItems,
  type PortalOrderItem,
  type PortalOrderRecord,
  type PortalPriceItem,
  type PortalProduct,
} from "./api";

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

export async function previewPortalOrderPdf(payload: PortalOrderPdfPayload): Promise<void> {
  const doc = await buildPortalOrderPdfDoc(payload);
  const blobUrl = URL.createObjectURL(doc.output("blob"));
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

function amountToSingaporeDollarWords(amount: number): string {
  const rounded = Math.round(amount * 100);
  const dollars = Math.floor(rounded / 100);
  const cents = rounded % 100;
  if (cents === 0) {
    return `${numberToWords(dollars)} ONLY`;
  }
  return `${numberToWords(dollars)} AND CENTS ${numberToWords(cents)} ONLY`;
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

async function buildInvoiceQrDataUrl(order: PortalOrderRecord): Promise<string> {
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

  const qrPayload = buildPayNowQrPayload({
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
  doc.text("NO. 9 EUNOS AVE 8A, #02-00, STIE BUILDING, SG 409461", textX, 20.5);
  doc.text("TEL: +65 8089 2248 | EMAIL: sales@hsg-global.com", textX, 25);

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
    const wordsText = amountToSingaporeDollarWords(invTotal);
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
    docType === "INV" ? await buildInvoiceQrDataUrl(order) : null;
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
    const qrDataUrl = hasInv ? await buildInvoiceQrDataUrl(order) : null;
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
    docType === "INV" ? await buildInvoiceQrDataUrl(order) : null;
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

async function fetchImageAsDataUrl(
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
  const mainPhoto = await fetchImageAsDataUrl(product.image_url);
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
      "This product specification is computer-generated by HSG Global Pte Ltd for reference and operational use.",
      margin,
      284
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

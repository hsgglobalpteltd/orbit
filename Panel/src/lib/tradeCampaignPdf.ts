import { jsPDF } from "jspdf";
import type { TradeCampaignRecord } from "./api";

function fmtDate(ymd: string): string {
  if (!ymd || ymd.length < 10) return ymd || "-";
  const [y, m, d] = ymd.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

function fmtMoney(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return "-";
  return `$${Number(n).toFixed(2)}`;
}

export function generateTradeCampaignPdfUrl(params: {
  campaign: TradeCampaignRecord;
  buyerNames: string;
  supplierNames: string;
  statusLabel: string;
}): string {
  const { campaign, buyerNames, supplierNames, statusLabel } = params;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  let y = 16;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - 16) {
      doc.addPage();
      y = 16;
    }
  };

  // Header
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(28, 43, 27);
  doc.text("HSG GLOBAL PTE LTD", margin, y);

  doc.setFontSize(11);
  doc.setTextColor(40, 40, 40);
  doc.text("TRADE CAMPAIGN DETAILS", pageW - margin, y, { align: "right" });
  y += 6;

  doc.setDrawColor(28, 43, 27);
  doc.setLineWidth(0.5);
  doc.line(margin, y, pageW - margin, y);
  y += 7;

  // Metadata summary grid
  doc.setFontSize(9);
  const metaRows: Array<[string, string, string, string]> = [
    ["Campaign ID:", campaign.id, "Status:", statusLabel],
    ["Campaign Name:", campaign.name, "Type:", campaign.campaign_type],
    [
      "Date Range:",
      `${fmtDate(campaign.start_date)} - ${fmtDate(campaign.end_date)}`,
      "Fee:",
      `${fmtMoney(campaign.fee_amount)} (${campaign.fee_type})`,
    ],
    ["Store(s):", buyerNames || "-", "Supplier(s):", supplierNames || "All Suppliers"],
  ];

  for (const [k1, v1, k2, v2] of metaRows) {
    ensureSpace(7);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(90, 90, 90);
    doc.text(k1, margin, y);
    doc.text(k2, pageW / 2 + 4, y);

    doc.setFont("helvetica", "normal");
    doc.setTextColor(20, 20, 20);
    const leftLines = doc.splitTextToSize(String(v1), pageW / 2 - margin - 30);
    const rightLines = doc.splitTextToSize(String(v2), pageW / 2 - margin - 26);
    doc.text(leftLines, margin + 28, y);
    doc.text(rightLines, pageW / 2 + 28, y);
    y += Math.max(leftLines.length, rightLines.length) * 4.5 + 2;
  }

  if (campaign.description) {
    ensureSpace(10);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(90, 90, 90);
    doc.text("Description:", margin, y);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(30, 30, 30);
    const descLines = doc.splitTextToSize(campaign.description, pageW - margin * 2 - 28);
    doc.text(descLines, margin + 28, y);
    y += descLines.length * 4.5 + 4;
  } else {
    y += 2;
  }

  // Involved SKUs Section
  ensureSpace(16);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(28, 43, 27);
  doc.text(`Involved SKUs (${(campaign.items || []).length})`, margin, y);
  y += 5;

  if ((campaign.items || []).length === 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(110, 110, 110);
    doc.text("No SKUs assigned to this campaign.", margin, y);
    y += 7;
  } else {
    // Table header
    doc.setFillColor(242, 245, 242);
    doc.rect(margin, y - 3.5, pageW - margin * 2, 6, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(30, 30, 30);
    doc.text("Buyer SKU", margin + 2, y);
    doc.text("Product Name", margin + 30, y);
    doc.text("Normal", margin + 106, y, { align: "right" });
    doc.text("Promo RSP", margin + 128, y, { align: "right" });
    doc.text("Placement", margin + 134, y);
    y += 5;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    for (const item of campaign.items || []) {
      const nameLines = doc.splitTextToSize(item.product_name || "-", 64);
      const rowH = Math.max(5.5, nameLines.length * 4 + 1.5);
      ensureSpace(rowH + 2);
      doc.setTextColor(20, 20, 20);
      doc.text(item.buyer_sku || item.product_sku || "-", margin + 2, y);
      doc.text(nameLines, margin + 30, y);
      doc.text(fmtMoney(item.normal_rsp), margin + 106, y, { align: "right" });
      doc.text(item.promo_rsp !== null && item.promo_rsp !== undefined ? fmtMoney(item.promo_rsp) : "Normal", margin + 128, y, { align: "right" });
      doc.text(item.placement || "-", margin + 134, y);
      y += rowH;
      doc.setDrawColor(232, 235, 232);
      doc.setLineWidth(0.2);
      doc.line(margin, y - 2.5, pageW - margin, y - 2.5);
    }
    y += 4;
  }

  // Cost-Sharing Invoices Section
  ensureSpace(16);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(28, 43, 27);
  doc.text(`Invoice Register (${(campaign.invoices || []).length})`, margin, y);
  y += 5;

  if ((campaign.invoices || []).length === 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(110, 110, 110);
    doc.text("No invoices registered.", margin, y);
    y += 7;
  } else {
    doc.setFillColor(242, 245, 242);
    doc.rect(margin, y - 3.5, pageW - margin * 2, 6, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(30, 30, 30);
    doc.text("Invoice No.", margin + 2, y);
    doc.text("Recipient", margin + 44, y);
    doc.text("Total", margin + 136, y, { align: "right" });
    doc.text("Status", margin + 142, y);
    y += 5;

    doc.setFont("helvetica", "normal");
    let totalBilled = 0;
    for (const inv of campaign.invoices || []) {
      ensureSpace(6);
      totalBilled += Number(inv.grand_total || inv.amount || 0);
      const statusText = inv.million_inv_number
        ? `${inv.invoice_status || "Issued"} (${inv.million_inv_number})`
        : "Pending Million";
      doc.setTextColor(20, 20, 20);
      doc.text(inv.inv_number || inv.invoice_id, margin + 2, y);
      doc.text(doc.splitTextToSize(inv.bill_to || "-", 74)[0] || "-", margin + 44, y);
      doc.text(fmtMoney(inv.grand_total || inv.amount), margin + 136, y, { align: "right" });
      doc.text(statusText, margin + 142, y);
      y += 5.5;
    }
    doc.setFont("helvetica", "bold");
    doc.text(`Total Registered: ${fmtMoney(totalBilled)}`, margin + 136, y + 1, { align: "right" });
    y += 8;
  }

  // Supporting Documents Section
  ensureSpace(14);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(28, 43, 27);
  doc.text(`Document Register (${(campaign.documents || []).length})`, margin, y);
  y += 5;

  if ((campaign.documents || []).length === 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(110, 110, 110);
    doc.text("No documents attached.", margin, y);
  } else {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(30, 30, 30);
    for (const d of campaign.documents || []) {
      ensureSpace(6);
      doc.text(`- ${d.file_name} (${d.doc_label || "Document"})`, margin + 2, y);
      y += 5;
    }
  }

  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}

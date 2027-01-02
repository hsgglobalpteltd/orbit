import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import {
  drawOrbitStandardFooters,
  drawOrbitStandardHeader,
  getOrbitPdfBrandAssets,
} from "../../../shared/lib/pdfGenerator";
import {
  formatCtnEa,
  formatEpochDate,
  type DisposeRecord,
  type SupplierOrderRecord,
  type WarehouseGrnRecord,
  type WarehouseStockTakeRecord,
  type WarehouseTransactionRecord,
} from "./warehouseApi";
import { formatExpiryMonth } from "../../../shared/lib/warehouseUtils";

const API_BASE =
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.DEV ? "" : "https://orbit.hsgglobalpteltd.workers.dev");

const TX_LABELS: Record<string, string> = {
  START_QTY: "Start Quantity (Opening)",
  IN_SO: "Stock In — Supplier Order (GRN)",
  IN_GRTN: "Stock In — GRTN Quarantine Release",
  TRANSFER: "Inter-Warehouse Stock Transfer",
  OUT_NON_SALES: "Stock Out — Non-Sales Order",
  OUT_WAREHOUSE: "Stock Out — Warehouse Dispose",
  OUT_QUARANTINE: "Stock Out — Quarantine Dispose",
  ADJUST_UP: "Stock Adjustment — Up (+)",
  ADJUST_DOWN: "Stock Adjustment — Down (-)",
};

async function fetchImageAsDataUrl(url: string): Promise<{ dataUrl: string; format: "JPEG" | "PNG" } | null> {
  try {
    const fullUrl = url.startsWith("http") || url.startsWith("data:") ? url : `${API_BASE}${url}`;
    const res = await fetch(fullUrl);
    if (!res.ok) return null;
    const blob = await res.blob();
    const format: "JPEG" | "PNG" = blob.type.includes("png") ? "PNG" : "JPEG";
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    return { dataUrl, format };
  } catch {
    return null;
  }
}

async function appendProofPhotoPages(
  doc: jsPDF,
  photos: string[],
  docNo: string,
  headerTitle: string,
  sectionSubtitle: string,
  logoDataUrl: string,
  company: Awaited<ReturnType<typeof getOrbitPdfBrandAssets>>["company"]
): Promise<void> {
  if (!Array.isArray(photos) || photos.length === 0) return;
  const margin = 14;
  const loaded = await Promise.all(photos.map((u) => fetchImageAsDataUrl(u)));
  const valid = loaded.filter((x): x is { dataUrl: string; format: "JPEG" | "PNG" } => Boolean(x));

  for (let i = 0; i < valid.length; i += 4) {
    doc.addPage();
    drawOrbitStandardHeader(doc, headerTitle, logoDataUrl, company);
    doc.setFont("courier", "bold");
    doc.setFontSize(9);
    doc.text(`${docNo} — ${sectionSubtitle}`, margin, 41);

    const slice = valid.slice(i, i + 4);
    slice.forEach((img, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = col === 0 ? margin : 108;
      const y = row === 0 ? 46 : 160;
      doc.setFont("courier", "normal");
      doc.setFontSize(8);
      doc.text(`Photo ${i + idx + 1}`, x, y);
      doc.addImage(img.dataUrl, img.format, x, y + 2.5, 86, 106, undefined, "FAST");
    });
  }
}

async function generateSmvPdfDoc(
  tx: WarehouseTransactionRecord,
  packMap: Map<string, number>
): Promise<jsPDF> {
  const { logoDataUrl, company } = await getOrbitPdfBrandAssets();
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const margin = 14;

  drawOrbitStandardHeader(doc, "STOCK MOVEMENT", logoDataUrl, company);

  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  const typeLabel = TX_LABELS[tx.tx_type] || tx.tx_type;
  doc.text(`SMV NO   : ${tx.doc_no}`, margin, 41);
  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  doc.text(`DATE     : ${formatEpochDate(tx.tx_date, true)}`, margin, 46);
  doc.text(`TYPE     : ${typeLabel}`, margin, 51);
  const whLine =
    tx.tx_type === "TRANSFER"
      ? `${tx.warehouse_name || tx.warehouse_id} -> ${tx.to_warehouse_name || tx.to_warehouse_id}`
      : tx.warehouse_name || tx.warehouse_id;
  doc.text(`WAREHOUSE: ${whLine}`, margin, 56);

  doc.text(`BY       : ${tx.created_by || "Admin"}`, 124, 41);
  doc.text(
    `MILLION  : ${tx.is_sealed && tx.million_ref ? tx.million_ref : "Pending"}`,
    124,
    46
  );
  if (tx.reason) doc.text(`REASON   : ${tx.reason}`, 124, 51);
  if (tx.remark) doc.text(`REMARK   : ${tx.remark}`, margin, 61);

  const rows = (tx.items || []).map((it, idx) => {
    const pack = packMap.get(it.sku) || 1;
    return [
      String(idx + 1),
      it.sku,
      it.product_name || it.sku,
      `${it.qty_ea} EA`,
      formatCtnEa(it.qty_ea, pack),
    ];
  });

  autoTable(doc, {
    startY: tx.remark ? 66 : 61,
    margin: { left: margin, right: margin, bottom: 26 },
    head: [["#", "SKU", "Product Name", "Qty", "Carton Equiv."]],
    body: rows,
    styles: { font: "courier", fontSize: 8, cellPadding: 2.2 },
    headStyles: { fillColor: [28, 43, 27], font: "courier", fontStyle: "bold" },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      1: { cellWidth: 32 },
      3: { cellWidth: 24, halign: "right" },
      4: { cellWidth: 32, halign: "right" },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 100;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.text(
    `TOTAL ITEMS: ${(tx.items || []).length}   |   TOTAL QTY: ${tx.total_qty_ea} EA   |   PHOTOS: ${(tx.photos || []).length}`,
    margin,
    Math.min(266, finalY + 8)
  );

  // Page 2+: Attached movement photos (4 per page in 2x2 grid)
  await appendProofPhotoPages(
    doc,
    Array.isArray(tx.photos) ? tx.photos : [],
    tx.doc_no,
    "MOVEMENT PHOTOS",
    "Attached Movement Photos",
    logoDataUrl,
    company
  );

  drawOrbitStandardFooters(
    doc,
    tx.doc_no,
    `This Stock Movement Voucher (${tx.doc_no}) is a system-generated internal warehouse record by HSG Global Pte Ltd.`
  );
  return doc;
}

export async function buildWarehouseTxPdfBlobUrl(
  tx: WarehouseTransactionRecord,
  packMap: Map<string, number>
): Promise<string> {
  const doc = await generateSmvPdfDoc(tx, packMap);
  return URL.createObjectURL(doc.output("blob"));
}

export async function downloadWarehouseTxPdf(
  tx: WarehouseTransactionRecord,
  packMap: Map<string, number>
): Promise<void> {
  const doc = await generateSmvPdfDoc(tx, packMap);
  doc.save(`${tx.doc_no || tx.id}.pdf`);
}

export async function buildSupplierOrderPdfBlobUrl(
  so: SupplierOrderRecord,
  supplierBillingAddress = ""
): Promise<string> {
  const { logoDataUrl, company } = await getOrbitPdfBrandAssets();
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const margin = 14;

  drawOrbitStandardHeader(doc, "PURCHASE ORDER", logoDataUrl, company);

  const sectionY = 40;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text("SUPPLIER :", margin, sectionY);
  const supLines = doc.splitTextToSize((so.supplier_name || "-").toUpperCase(), 92) as string[];
  doc.text(supLines, margin, sectionY + 4.5);

  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  let leftY = sectionY + 4.5 + supLines.length * 4;
  if (supplierBillingAddress.trim()) {
    const addrLines = doc.splitTextToSize(supplierBillingAddress.trim().toUpperCase(), 92) as string[];
    doc.text(addrLines, margin, leftY + 1);
    leftY += addrLines.length * 4 + 2;
  }

  const rightX = 126;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.text(`PO NO     : ${so.so_number}`, rightX, sectionY);
  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  doc.text(`DATE      : ${formatEpochDate(so.order_date)}`, rightX, sectionY + 5);
  doc.text(`STATUS    : ${so.status}`, rightX, sectionY + 10);
  doc.text(`UNIT      : ${so.display_unit === "CTN" ? "CTN" : "EA"}`, rightX, sectionY + 15);
  doc.text(`BY        : ${so.created_by || "Admin"}`, rightX, sectionY + 20);

  const isCtn = so.display_unit === "CTN";
  const bodyRows: string[][] = [];

  (so.items || []).forEach((it, idx) => {
    const pack = Number(it.packing) || 0;
    const useCtn = isCtn && pack > 0 && it.line_type !== "fee";
    const qty = useCtn ? it.ordered_qty_ea / pack : it.ordered_qty_ea;
    const price = useCtn ? it.unit_price_ea * pack : it.unit_price_ea;
    const lineTotal = it.ordered_qty_ea * it.unit_price_ea;

    const desc =
      it.line_type === "fee"
        ? `${it.product_name}${it.description ? `\n${it.description}` : ""}`
        : `${it.sku} — ${it.product_name}${it.description ? `\nNote: ${it.description}` : ""}`;

    bodyRows.push([
      String(idx + 1),
      desc,
      pack > 0 ? `${pack} EA` : "N/A",
      `${Number(qty.toFixed(2))} ${useCtn ? "CTN" : "EA"}`,
      `$${price.toFixed(2)}`,
      `$${lineTotal.toFixed(2)}`,
    ]);
  });

  autoTable(doc, {
    startY: Math.max(leftY + 4, sectionY + 25),
    margin: { left: margin, right: margin, bottom: 26 },
    head: [["#", "Item / Description", "Packing", "Qty", "Unit Price", "Total"]],
    body: bodyRows,
    styles: { font: "courier", fontSize: 8, cellPadding: 2.2 },
    headStyles: { fillColor: [28, 43, 27], font: "courier", fontStyle: "bold" },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      2: { cellWidth: 20, halign: "center" },
      3: { cellWidth: 24, halign: "right" },
      4: { cellWidth: 24, halign: "right" },
      5: { cellWidth: 24, halign: "right" },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 100;
  doc.setFont("courier", "bold");
  doc.setFontSize(9);
  doc.text(`GRAND TOTAL: $${Number(so.total_amount || 0).toFixed(2)}`, 210 - margin, Math.min(264, finalY + 8), {
    align: "right",
  });

  if (so.remark) {
    doc.setFont("courier", "normal");
    doc.setFontSize(8);
    doc.text(`REMARK: ${so.remark}`, margin, Math.min(268, finalY + 14));
  }

  drawOrbitStandardFooters(
    doc,
    so.so_number,
    `This Purchase Order is a system-generated document issued by HSG Global Pte Ltd to ${(so.supplier_name || "Supplier").toUpperCase()} and does not require a signature.`
  );

  return URL.createObjectURL(doc.output("blob"));
}

export async function buildGrnPdfBlobUrl(
  so: SupplierOrderRecord,
  grn: WarehouseGrnRecord
): Promise<string> {
  const { logoDataUrl, company } = await getOrbitPdfBrandAssets();
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const margin = 14;

  drawOrbitStandardHeader(doc, "GOODS RECEIVED", logoDataUrl, company);

  const sectionY = 40;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text("SUPPLIER :", margin, sectionY);
  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  doc.text((so.supplier_name || "-").toUpperCase(), margin, sectionY + 4.5);
  doc.text(`SO REF   : ${so.so_number}`, margin, sectionY + 9.5);

  const rightX = 126;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.text(`GRN NO    : ${grn.grn_number}`, rightX, sectionY);
  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  doc.text(`DATE      : ${formatEpochDate(grn.received_at, true)}`, rightX, sectionY + 5);
  doc.text(`SEQ       : GRN ${grn.grn_seq}${grn.is_partial ? " (Partial)" : ""}`, rightX, sectionY + 10);
  doc.text(`BY        : ${grn.received_by || "Admin"}`, rightX, sectionY + 15);

  const rows = (grn.items || []).map((it, idx) => [
    String(idx + 1),
    it.sku,
    it.product_name || it.sku,
    `${it.ordered_qty_ea} EA`,
    `${it.received_qty_ea} EA`,
    it.extra_qty_ea > 0 ? `+${it.extra_qty_ea} EA` : "-",
  ]);

  autoTable(doc, {
    startY: 62,
    margin: { left: margin, right: margin, bottom: 26 },
    head: [["#", "SKU", "Product Name", "Ordered", "Received", "Extra"]],
    body: rows,
    styles: { font: "courier", fontSize: 8, cellPadding: 2.2 },
    headStyles: { fillColor: [28, 43, 27], font: "courier", fontStyle: "bold" },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      1: { cellWidth: 30 },
      3: { cellWidth: 22, halign: "right" },
      4: { cellWidth: 22, halign: "right" },
      5: { cellWidth: 20, halign: "right" },
    },
  });

  drawOrbitStandardFooters(
    doc,
    grn.grn_number,
    `This Goods Received Note (${grn.grn_number}) is a system-generated warehouse receiving record by HSG Global Pte Ltd.`
  );

  return URL.createObjectURL(doc.output("blob"));
}

export async function buildDisposeRecordPdfBlobUrl(
  record: DisposeRecord,
  packMap: Map<string, number>
): Promise<string> {
  const { logoDataUrl, company } = await getOrbitPdfBrandAssets();
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const margin = 14;

  drawOrbitStandardHeader(doc, "DISPOSE RECORD", logoDataUrl, company);

  const sourceLabel =
    record.source_bucket === "QUARANTINE"
      ? `GRTN Quarantine${record.source_doc_no ? ` (${record.source_doc_no})` : ""}`
      : "Warehouse Stock";

  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text(`DISPOSE NO: ${record.dispose_no}`, margin, 41);
  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  doc.text(`DATE      : ${formatEpochDate(record.disposed_at, true)}`, margin, 46);
  doc.text(`WAREHOUSE : ${record.warehouse_name || record.warehouse_id || "Main"}`, margin, 51);
  doc.text(`SOURCE    : ${sourceLabel}`, margin, 56);

  doc.text(`BY        : ${record.created_by || "Admin"}`, 124, 41);
  doc.text(
    `MILLION   : ${record.is_sealed && record.million_ref ? record.million_ref : "Pending"}`,
    124,
    46
  );
  doc.text(`REASON    : ${record.reason || "-"}`, 124, 51);
  if (record.remark) doc.text(`REMARK    : ${record.remark}`, margin, 61);

  const rows = (record.items || []).map((it, idx) => {
    const pack = packMap.get(it.sku) || 1;
    return [
      String(idx + 1),
      it.sku,
      it.product_name || it.sku,
      `${it.qty_ea} EA`,
      formatCtnEa(it.qty_ea, pack),
    ];
  });

  autoTable(doc, {
    startY: record.remark ? 66 : 61,
    margin: { left: margin, right: margin, bottom: 26 },
    head: [["#", "SKU", "Product Name", "Qty", "Carton Equiv."]],
    body: rows,
    styles: { font: "courier", fontSize: 8, cellPadding: 2.2 },
    headStyles: { fillColor: [28, 43, 27], font: "courier", fontStyle: "bold" },
    columnStyles: {
      0: { cellWidth: 10, halign: "center" },
      1: { cellWidth: 32 },
      3: { cellWidth: 24, halign: "right" },
      4: { cellWidth: 32, halign: "right" },
    },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 100;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.text(
    `TOTAL ITEMS: ${(record.items || []).length}   |   TOTAL QTY: ${record.total_qty_ea} EA   |   PHOTOS: ${(record.photos || []).length}`,
    margin,
    Math.min(266, finalY + 8)
  );

  await appendProofPhotoPages(
    doc,
    Array.isArray(record.photos) ? record.photos : [],
    record.dispose_no,
    "DISPOSE PHOTO PROOF",
    "Attached Photo Proof",
    logoDataUrl,
    company
  );

  drawOrbitStandardFooters(
    doc,
    record.dispose_no,
    `This Dispose Record (${record.dispose_no}) is a system-generated internal warehouse record by HSG Global Pte Ltd.`
  );
  return URL.createObjectURL(doc.output("blob"));
}

export async function buildStockTakePdfBlobUrl(
  stockTake: WarehouseStockTakeRecord
): Promise<string> {
  const { logoDataUrl, company } = await getOrbitPdfBrandAssets();
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const margin = 14;
  const pageWidth = doc.internal.pageSize.getWidth();

  drawOrbitStandardHeader(doc, "STOCK TAKE REPORT", logoDataUrl, company);

  const countedItems = (stockTake.items || []).filter((it) => it.counted_qty_ea !== null);
  const totalSys = countedItems.reduce((s, it) => s + (Number(it.system_qty_ea) || 0), 0);
  const totalCnt = countedItems.reduce((s, it) => s + (Number(it.counted_qty_ea) || 0), 0);
  const totalAbsDiff = countedItems.reduce((s, it) => s + Math.abs(Number(it.discrepancy_ea) || 0), 0);
  const overallNotTallyPct =
    totalSys > 0
      ? Math.round((totalAbsDiff / totalSys) * 10000) / 100
      : totalAbsDiff > 0
        ? 100
        : 0;
  const tallyCount = countedItems.filter((it) => (Number(it.discrepancy_ea) || 0) === 0).length;
  const participantNames = (stockTake.participants || []).map((p) => p.name).filter(Boolean).join(", ");

  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(0, 0, 0);
  doc.text(`DOC NO      : ${stockTake.doc_no}`, margin, 40);
  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  doc.text(`WAREHOUSE   : ${stockTake.warehouse_name || stockTake.warehouse_id}`, margin, 45);
  doc.text(`SCOPE       : ${stockTake.scope} STOCK TAKE`, margin, 50);
  doc.text(`STATUS      : ${stockTake.status}`, margin, 55);

  const midX = 115;
  doc.text(`HOST        : ${stockTake.host_user_name || stockTake.created_by || "-"}`, midX, 40);
  doc.text(`COUNTERS    : ${participantNames || "-"}`, midX, 45);
  doc.text(`SUBMITTED   : ${stockTake.submitted_at ? `${formatEpochDate(stockTake.submitted_at, true)} (${stockTake.submitted_by})` : "-"}`, midX, 50);
  doc.text(`APPROVED    : ${stockTake.approved_at ? `${formatEpochDate(stockTake.approved_at, true)} (${stockTake.approved_by})` : "-"}`, midX, 55);

  const rightX = pageWidth - margin;
  doc.setFont("courier", "bold");
  doc.setFontSize(8.5);
  doc.text(`OVERALL % NOT TALLY: ${overallNotTallyPct.toFixed(2)}%`, rightX, 40, { align: "right" });
  doc.setFont("courier", "normal");
  doc.setFontSize(8);
  doc.text(`COUNTED SKUs: ${countedItems.length} (${tallyCount} Tallied)`, rightX, 45, { align: "right" });
  doc.text(`SYSTEM / COUNTED: ${totalSys} / ${totalCnt} EA`, rightX, 50, { align: "right" });
  if (stockTake.remark) {
    doc.text(`REMARK: ${stockTake.remark}`, margin, 60);
  }

  const rows = countedItems.map((it, idx) => {
    const batchText =
      Array.isArray(it.counted_batches) && it.counted_batches.length > 0
        ? it.counted_batches
            .map((b) => `${formatExpiryMonth(b.expiry_month, true)}: ${b.qty_ea} EA`)
            .join("\n")
        : "-";
    const diff = Number(it.discrepancy_ea) || 0;
    const diffText = diff > 0 ? `+${diff}` : String(diff);
    const pct = Number(it.discrepancy_pct) || 0;
    const reasonPlan = [
      it.reason ? `Reason: ${it.reason}` : "",
      it.next_plan ? `Next Plan: ${it.next_plan}` : "",
    ]
      .filter(Boolean)
      .join("\n") || "-";

    return [
      String(idx + 1),
      it.sku,
      it.product_name || it.sku,
      String(it.system_qty_ea),
      `${it.counted_qty_ea ?? 0} EA\n${batchText}`,
      diffText,
      `${pct.toFixed(2)}%`,
      reasonPlan,
    ];
  });

  autoTable(doc, {
    startY: stockTake.remark ? 64 : 60,
    margin: { top: 38, left: margin, right: margin, bottom: 26 },
    head: [
      [
        "#",
        "SKU",
        "Product Name",
        "System",
        "Counted & Expiry",
        "Diff",
        "% Not Tally",
        "Reason & Next Plan",
      ],
    ],
    body: rows,
    styles: { font: "courier", fontSize: 7.5, cellPadding: 2, valign: "top" },
    headStyles: { fillColor: [28, 43, 27], font: "courier", fontStyle: "bold" },
    columnStyles: {
      0: { cellWidth: 9, halign: "center" },
      1: { cellWidth: 28 },
      2: { cellWidth: 52 },
      3: { cellWidth: 18, halign: "right" },
      4: { cellWidth: 48 },
      5: { cellWidth: 16, halign: "right" },
      6: { cellWidth: 22, halign: "right" },
      7: { cellWidth: "auto" },
    },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) {
        drawOrbitStandardHeader(doc, "STOCK TAKE REPORT", logoDataUrl, company);
      }
    },
  });

  drawOrbitStandardFooters(
    doc,
    stockTake.doc_no,
    `This Stock Take Report (${stockTake.doc_no}) is a system-generated inventory audit record by HSG Global Pte Ltd.`
  );

  return URL.createObjectURL(doc.output("blob"));
}

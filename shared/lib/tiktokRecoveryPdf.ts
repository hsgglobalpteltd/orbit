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

function truncateText(text: string, maxLen: number): string {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 3)).trim()}...`;
}

async function loadLogoPngDataUrl(): Promise<string | null> {
  try {
    const res = await fetch("/tiktok-logo.png");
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

async function buildTiktokRecoveryJobDoc(
  job: TiktokRecoveryJobPdfInput,
  scale = 1
) {
  const { jsPDF } = await import("jspdf");
  // Keep A4 page size (210 x 297 mm); scale content to top-left leaving right & bottom blank
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const scaledW = pageW * s;
  const scaledH = pageH * s;
  const margin = 12 * s;
  const contentW = scaledW - margin * 2;
  let y = 14 * s;

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > scaledH - 14 * s) {
      doc.addPage();
      y = 14 * s;
    }
  };

  // Top Header: Official TikTok Logo + "TikTok Shop" + Shop Name
  const logoDataUrl = await loadLogoPngDataUrl();
  if (logoDataUrl) {
    doc.addImage(logoDataUrl, "PNG", margin, y, 22 * s, 22 * s);
  } else {
    doc.setFillColor(0, 0, 0);
    doc.roundedRect(margin, y, 22 * s, 22 * s, 4 * s, 4 * s, "F");
  }

  doc.setTextColor(0, 0, 0);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(32 * s);
  doc.text("TikTok Shop", margin + 26 * s, y + 10.5 * s);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(23 * s);
  const shopLines = doc.splitTextToSize(job.shop_name || "-", contentW - 26 * s);
  doc.text(shopLines, margin + 26 * s, y + 20 * s);

  y += Math.max(26 * s, (20 + shopLines.length * 8.5) * s);
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(1 * s);
  doc.line(margin, y, margin + contentW, y);
  y += 11 * s;

  // Dynamic Delivery / Collection Address
  const deliverItems = Array.isArray(job.deliver_items) ? job.deliver_items : [];
  const collectItems = Array.isArray(job.collect_items) ? job.collect_items : [];
  const hasDeliver = deliverItems.length > 0;
  const hasCollect = collectItems.length > 0;

  const addrHeader =
    hasDeliver && hasCollect
      ? "Delivery & Collection Address:"
      : hasCollect
        ? "Collection Address:"
        : "Delivery Address:";

  doc.setFont("helvetica", "bold");
  doc.setFontSize(22 * s);
  doc.text(addrHeader, margin, y);
  y += 10 * s;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(28 * s);
  const nameLines = doc.splitTextToSize(job.recipient_name || "-", contentW);
  ensureSpace((nameLines.length * 11 + 20) * s);
  doc.text(nameLines, margin, y);
  y += (nameLines.length * 11 + 3) * s;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(22 * s);
  const fullAddr = [job.delivery_address, job.postal_code ? `Singapore ${job.postal_code}` : ""]
    .filter(Boolean)
    .join("\n");
  const addrLines = doc.splitTextToSize(fullAddr || "-", contentW);
  ensureSpace((addrLines.length * 9.5 + 10) * s);
  doc.text(addrLines, margin, y);
  y += (addrLines.length * 9.5 + 4) * s;

  if (job.client_availability && job.client_availability.trim()) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(22 * s);
    const timeLines = doc.splitTextToSize(job.client_availability.trim(), contentW);
    ensureSpace((timeLines.length * 9.5 + 8) * s);
    doc.text(timeLines, margin, y);
    y += (timeLines.length * 9.5 + 5) * s;
  }

  y += 4 * s;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.7 * s);
  doc.line(margin, y, margin + contentW, y);
  y += 11 * s;

  // Goods Section
  ensureSpace(20 * s);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(24 * s);
  doc.text("Goods", margin, y);
  y += 11 * s;

  const drawGoodsRow = (
    prefix: "Deliver" | "Collect",
    sku: string,
    name: string,
    qty: number,
    uom: string
  ) => {
    const boldPart = `${prefix} = ${sku ? `${sku} ` : ""}`;
    const normalPart = truncateText(name, 28);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(20 * s);
    doc.text(boldPart, margin, y);
    const boldW = doc.getTextWidth(boldPart);

    const remainingW = Math.max(30 * s, contentW - 42 * s - boldW);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(20 * s);
    const nameLines = doc.splitTextToSize(normalPart, remainingW);
    doc.text(nameLines, margin + boldW, y);

    const rowH = Math.max(12 * s, nameLines.length * 9 * s + 4 * s);
    ensureSpace(rowH);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(24 * s);
    doc.text(`${qty} ${uom || "EA"}`, margin + contentW, y, { align: "right" });
    y += rowH + 3 * s;
  };

  if (hasDeliver) {
    deliverItems.forEach((it) => {
      drawGoodsRow(
        "Deliver",
        String(it.sku || "").trim(),
        String(it.product_name || it.sku || "-"),
        it.qty,
        String(it.uom || "EA")
      );
    });
  }

  if (hasCollect) {
    collectItems.forEach((it) => {
      drawGoodsRow(
        "Collect",
        String(it.sku || "").trim(),
        String(it.product_name || it.sku || "-"),
        it.qty,
        String(it.uom || "EA")
      );
    });
  }

  // Remark Section
  const issueText = Array.isArray(job.issue_remarks)
    ? job.issue_remarks.filter(Boolean).join("\n")
    : "";
  const customRemark = String(job.remark || "").trim();
  const remarkParts = [
    issueText,
    customRemark && customRemark !== issueText ? customRemark : "",
  ].filter(Boolean);

  if (remarkParts.length > 0) {
    y += 5 * s;
    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.7 * s);
    doc.line(margin, y, margin + contentW, y);
    y += 11 * s;

    ensureSpace(20 * s);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(22 * s);
    doc.text("Remark :", margin, y);
    y += 10 * s;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(20 * s);
    const rLines = doc.splitTextToSize(remarkParts.join("\n"), contentW);
    ensureSpace((rLines.length * 9 + 6) * s);
    doc.text(rLines, margin, y);
  }

  // Footer: Order ID in small text centered at bottom of the scaled area
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(13 * s);
    doc.setTextColor(90, 90, 90);
    doc.text(`Order ID: ${job.order_id}`, scaledW / 2, scaledH - 9 * s, { align: "center" });
  }

  return doc;
}

/**
 * Generates an A4 Recovery Paper Blob URL for previewing / browser printing.
 */
export async function buildTiktokRecoveryJobPdfBlobUrl(
  job: TiktokRecoveryJobPdfInput
): Promise<string> {
  const doc = await buildTiktokRecoveryJobDoc(job, 1);
  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}

/**
 * Generates an A4 PDF with content scaled to top-left (e.g. 0.65) for the iB auto-printer R2 queue.
 */
export async function buildTiktokRecoveryJobThermalPdfBase64(
  job: TiktokRecoveryJobPdfInput,
  scale = 0.65
): Promise<string> {
  const doc = await buildTiktokRecoveryJobDoc(job, scale);
  const dataUri = doc.output("datauristring");
  return dataUri.replace(/^data:application\/pdf;[^,]*,/, "");
}

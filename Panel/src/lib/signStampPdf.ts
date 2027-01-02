import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { PDFDocument, StandardFonts, degrees, rgb } from "pdf-lib";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

export interface RenderedDocPage {
  pageIndex: number;
  widthPt: number;
  heightPt: number;
  imageUrl: string;
}

export type SignStampOverlayKind = "signature" | "stamp" | "name" | "date";

export interface SignStampOverlay {
  id: string;
  kind: SignStampOverlayKind;
  pageIndex: number;
  /** Normalized 0..1 coordinates from top-left of the page */
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  /** For signature / stamp */
  assetId?: string;
  grantId?: string | null;
  ownerUserId?: string;
  ownerName?: string;
  label?: string;
  imageUrl?: string;
  /** For name / date */
  text?: string;
  fontSizePt?: number;
}

export async function renderPdfPagesForEditor(
  sourceBytes: ArrayBuffer
): Promise<{ pageCount: number; pages: RenderedDocPage[] }> {
  const copy = sourceBytes.slice(0);
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(copy) });
  const pdf = await loadingTask.promise;
  const pages: RenderedDocPage[] = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const baseVp = page.getViewport({ scale: 1 });
    const renderVp = page.getViewport({ scale: 2 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(renderVp.width);
    canvas.height = Math.ceil(renderVp.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable.");

    await page.render({ canvas, canvasContext: ctx, viewport: renderVp }).promise;
    const imageUrl = canvas.toDataURL("image/png");
    pages.push({
      pageIndex: i - 1,
      widthPt: baseVp.width,
      heightPt: baseVp.height,
      imageUrl,
    });
  }

  return { pageCount: pdf.numPages, pages };
}

export async function buildSignedPdfBlob(
  sourceBytes: ArrayBuffer,
  overlays: SignStampOverlay[],
  options: { isDraft: boolean }
): Promise<Blob> {
  const pdfDoc = await PDFDocument.load(sourceBytes.slice(0));
  const pages = pdfDoc.getPages();
  const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const regularFont = await pdfDoc.embedFont(StandardFonts.Helvetica);

  // Cache embedded PNG images by URL
  const imageCache = new Map<string, Awaited<ReturnType<PDFDocument["embedPng"]>>>();

  for (const overlay of overlays) {
    const page = pages[overlay.pageIndex];
    if (!page) continue;

    const { width: pageW, height: pageH } = page.getSize();
    const boxW = Math.max(8, overlay.wPct * pageW);
    const boxH = Math.max(8, overlay.hPct * pageH);
    const x = overlay.xPct * pageW;
    const yTop = overlay.yPct * pageH;
    const y = pageH - yTop - boxH;

    if ((overlay.kind === "signature" || overlay.kind === "stamp") && overlay.imageUrl) {
      let embedded = imageCache.get(overlay.imageUrl);
      if (!embedded) {
        const res = await fetch(overlay.imageUrl);
        if (!res.ok) throw new Error(`Failed to load ${overlay.kind} image.`);
        const bytes = await res.arrayBuffer();
        embedded = await pdfDoc.embedPng(bytes);
        imageCache.set(overlay.imageUrl, embedded);
      }

      // Preserve aspect ratio centered within the overlay box
      const imgDims = embedded.scale(1);
      const scale = Math.min(boxW / imgDims.width, boxH / imgDims.height);
      const drawW = imgDims.width * scale;
      const drawH = imgDims.height * scale;
      const drawX = x + (boxW - drawW) / 2;
      const drawY = y + (boxH - drawH) / 2;

      page.drawImage(embedded, {
        x: drawX,
        y: drawY,
        width: drawW,
        height: drawH,
      });
    } else if ((overlay.kind === "name" || overlay.kind === "date") && overlay.text) {
      const text = overlay.text.trim();
      if (!text) continue;
      const sizePt = Math.max(8, Math.min(36, Math.round(boxH * 0.55)));
      const usedFont = overlay.kind === "name" ? font : regularFont;
      const textY = y + (boxH - sizePt * 0.72) / 2;
      page.drawText(text, {
        x: x + 2,
        y: textY,
        size: sizePt,
        font: usedFont,
        color: rgb(0.1, 0.12, 0.15),
      });
    }
  }

  if (options.isDraft) {
    for (const page of pages) {
      const { width, height } = page.getSize();
      const watermarkSize = Math.min(width, height) * 0.15;
      page.drawText("DRAFT", {
        x: width * 0.25,
        y: height * 0.42,
        size: watermarkSize,
        font,
        color: rgb(0.55, 0.55, 0.55),
        opacity: 0.16,
        rotate: degrees(35),
      });
    }
  }

  const outBytes = await pdfDoc.save();
  return new Blob([outBytes.buffer as ArrayBuffer], { type: "application/pdf" });
}

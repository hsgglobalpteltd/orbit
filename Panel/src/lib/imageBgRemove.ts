/**
 * Converts any uploaded signature or stamp image into a transparent PNG,
 * removing white / near-white paper backgrounds with smooth alpha feathering
 * and trimming excess transparent borders.
 */
export async function removeWhiteBackgroundToPng(
  file: File,
  outputBaseName = "asset"
): Promise<{ file: File; previewUrl: string }> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image file."));
      el.src = objectUrl;
    });

    // Cap dimensions to keep PNG fast and crisp
    const maxDim = 1200;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas context unavailable.");

    ctx.drawImage(img, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];

        if (a === 0) continue;

        const minC = Math.min(r, g, b);
        const maxC = Math.max(r, g, b);
        const saturation = maxC - minC;
        const brightness = (r + g + b) / 3;

        // Near-white / neutral light paper background -> transparent with smooth feathering
        if (saturation < 32 && brightness > 210) {
          if (brightness >= 238) {
            data[idx + 3] = 0;
          } else {
            const ratio = (238 - brightness) / (238 - 210);
            data[idx + 3] = Math.round(a * Math.max(0, Math.min(1, ratio)));
          }
        }

        if (data[idx + 3] > 12) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);

    // Trim transparent margins with a small 8px pad
    const pad = 8;
    const cropX = maxX >= minX ? Math.max(0, minX - pad) : 0;
    const cropY = maxY >= minY ? Math.max(0, minY - pad) : 0;
    const cropW = maxX >= minX ? Math.min(width - cropX, maxX - cropX + 1 + pad) : width;
    const cropH = maxY >= minY ? Math.min(height - cropY, maxY - cropY + 1 + pad) : height;

    const outCanvas = document.createElement("canvas");
    outCanvas.width = cropW;
    outCanvas.height = cropH;
    const outCtx = outCanvas.getContext("2d");
    if (!outCtx) throw new Error("Output canvas context unavailable.");
    outCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

    const blob = await new Promise<Blob>((resolve, reject) => {
      outCanvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("Failed to encode transparent PNG."))),
        "image/png"
      );
    });

    const cleanName = `${outputBaseName.replace(/[^a-zA-Z0-9_-]+/g, "_") || "asset"}.png`;
    const outFile = new File([blob], cleanName, { type: "image/png" });
    const previewUrl = URL.createObjectURL(blob);
    return { file: outFile, previewUrl };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

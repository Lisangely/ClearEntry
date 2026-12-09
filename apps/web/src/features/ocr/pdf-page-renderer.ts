import type { PDFDocumentProxy } from "pdfjs-dist";

let workerConfigured = false;

async function loadPdfJs() {
  // Prefer legacy build so Node/vitest and browsers both work.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (!workerConfigured) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
      import.meta.url,
    ).toString();
    workerConfigured = true;
  }
  return pdfjs;
}

export async function openPdfDocument(
  data: ArrayBuffer,
): Promise<PDFDocumentProxy> {
  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(data),
    disableFontFace: true,
    useSystemFonts: true,
  });
  return loadingTask.promise;
}

/**
 * Render a single PDF page to an ImageBitmap for OCR, then drop the canvas.
 * Caps longest edge (~2200px) so Free browsers stay near ~200MB peak while
 * keeping enough DPI for dense Liquidation schedules.
 */
export async function renderPdfPageToImageBitmap(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  options?: { maxEdgePx?: number },
): Promise<{ bitmap: ImageBitmap; width: number; height: number }> {
  const maxEdgePx = options?.maxEdgePx ?? 2200;
  const page = await pdf.getPage(pageNumber);
  try {
    const base = page.getViewport({ scale: 1 });
    const longest = Math.max(base.width, base.height);
    // Allow up to ~4x so dense Liquidation schedules can reach ~2600px edges.
    const scale = Math.min(4, maxEdgePx / Math.max(longest, 1));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const context = canvas.getContext("2d", {
      alpha: false,
      willReadFrequently: true,
    });
    if (!context) {
      throw new Error("Unable to create canvas context for PDF page render");
    }
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport, canvas }).promise;
    const bitmap = await createImageBitmap(canvas);
    context.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    canvas.height = 0;
    return { bitmap, width: bitmap.width, height: bitmap.height };
  } finally {
    page.cleanup();
  }
}

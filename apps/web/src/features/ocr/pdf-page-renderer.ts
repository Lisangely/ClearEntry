import type { PDFDocumentProxy, TextItem } from "pdfjs-dist";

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

type PositionedTextItem = {
  str: string;
  x: number;
  y: number;
  width: number;
};

/**
 * Rebuild line-oriented text from PDF.js getTextContent items.
 * Large horizontal gaps become tabs so TD Synnex / bid-export tables stay
 * parseable (qty \t product \t amount \t COO \t HTS).
 */
export function reconstructPdfTextFromItems(
  items: Array<Pick<TextItem, "str" | "transform" | "width">>,
  options?: { yTolerance?: number; tabGapPx?: number },
): string {
  const yTolerance = options?.yTolerance ?? 2.5;
  const tabGapPx = options?.tabGapPx ?? 10;
  const positioned: PositionedTextItem[] = [];
  for (const item of items) {
    if (!item || typeof item.str !== "string") continue;
    const transform = item.transform;
    if (!transform || transform.length < 6) continue;
    positioned.push({
      str: item.str,
      x: transform[4] ?? 0,
      y: transform[5] ?? 0,
      width: typeof item.width === "number" ? item.width : item.str.length * 4,
    });
  }
  if (positioned.length === 0) return "";

  positioned.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PositionedTextItem[][] = [];
  for (const item of positioned) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last[0]!.y - item.y) <= yTolerance) {
      last.push(item);
    } else {
      lines.push([item]);
    }
  }

  return lines
    .map((line) => {
      line.sort((a, b) => a.x - b.x);
      let out = "";
      let lastRight: number | null = null;
      for (const part of line) {
        if (lastRight != null) {
          const gap = part.x - lastRight;
          if (gap > tabGapPx) out += "\t";
          else if (gap > 1.5 && !out.endsWith(" ") && !part.str.startsWith(" ")) {
            out += " ";
          }
        }
        out += part.str;
        lastRight = part.x + Math.max(part.width, 0);
      }
      return out.replace(/[ \t]+$/g, "");
    })
    .filter((line) => line.length > 0)
    .join("\n");
}

/**
 * Prefer the PDF text layer over Tesseract when digital text is usable.
 * Scanned Liquidation PDFs return empty/low-score text and still OCR.
 */
export function shouldPreferPdfTextLayer(text: string): boolean {
  const trimmed = text.replace(/\s+/g, " ").trim();
  if (trimmed.length < 40) return false;
  const hasTabs = text.includes("\t");
  const hasHts = /\b\d{4}\.\d{2}\.\d{2,4}\b/.test(text);
  const hasCoo = /\b(?:CN|PH|VN|MX|TW|TH|MY|US|KR|JP)\b/.test(text);
  const hasProductHeader = /QTY\.?\s*Product|Ext\.?\s*Bid|Tariff\s*Code/i.test(
    text,
  );
  const hasProductWords =
    /\b(MOUSE|ADAPTER|CABLE|HARD\s*DRIVE|MONITOR|KEYBOARD|LAPTOP|UPS|DOCKING)\b/i.test(
      text,
    );
  return (
    hasTabs ||
    hasProductHeader ||
    (hasHts && (hasCoo || hasProductWords)) ||
    trimmed.length >= 400
  );
}

export async function extractPdfTextPages(
  pdf: PDFDocumentProxy,
  maxPages: number,
): Promise<Array<{ pageNumber: number; text: string }>> {
  const pageCount = Math.min(pdf.numPages, maxPages);
  const pages: Array<{ pageNumber: number; text: string }> = [];
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    try {
      const content = await page.getTextContent();
      const items = content.items.filter(
        (item): item is TextItem =>
          typeof item === "object" &&
          item != null &&
          "str" in item &&
          typeof (item as TextItem).str === "string",
      );
      pages.push({
        pageNumber,
        text: reconstructPdfTextFromItems(items),
      });
    } finally {
      page.cleanup();
    }
  }
  return pages;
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

/**
 * Render a PDF page to a PNG/JPEG object URL for Review preview (client-side).
 * Avoids Free-plan server `/pages/:n` rasterization that often returns 502.
 */
export async function renderPdfPageToObjectUrl(
  pdf: PDFDocumentProxy,
  pageNumber: number,
  options?: { maxEdgePx?: number; mimeType?: string },
): Promise<{ objectUrl: string; width: number; height: number }> {
  const maxEdgePx = options?.maxEdgePx ?? 1600;
  const mimeType = options?.mimeType ?? "image/png";
  const page = await pdf.getPage(pageNumber);
  try {
    const base = page.getViewport({ scale: 1 });
    const longest = Math.max(base.width, base.height);
    const scale = Math.min(2.5, maxEdgePx / Math.max(longest, 1));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) {
      throw new Error("Unable to create canvas context for PDF preview");
    }
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport, canvas }).promise;
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (value) => {
          if (value) resolve(value);
          else reject(new Error("PDF preview canvas export failed"));
        },
        mimeType,
        0.92,
      );
    });
    return {
      objectUrl: URL.createObjectURL(blob),
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    page.cleanup();
  }
}

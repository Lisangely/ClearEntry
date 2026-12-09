import { createWorker, PSM, type Worker } from "tesseract.js";
import workerUrl from "tesseract.js/dist/worker.min.js?url";
import type { BrowserOcrPage } from "./browser-ocr-types";
import { scoreUsableOcrText } from "./ocr-text-score";

/** Prefer sparse/table PSMs that recover Liquidation-style schedules. */
const BROWSER_OCR_PSM_CHAIN = [
  PSM.SPARSE_TEXT,
  PSM.SINGLE_BLOCK,
  PSM.SINGLE_COLUMN,
] as const;

export async function createBrowserTesseractWorker(
  language: string,
): Promise<Worker> {
  // Same-origin worker via Vite; CDN core/lang so WASM + traineddata resolve
  // reliably when the SPA is served from the API on Render Free.
  return createWorker(language, 1, {
    workerPath: workerUrl,
    corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@v5.0.0",
    langPath: "https://tessdata.projectnaptha.com/4.0.0_best_int",
    cacheMethod: "none",
    logger: () => undefined,
  });
}

export async function recognizePageBitmap(
  worker: Worker,
  bitmap: ImageBitmap,
  pageNumber: number,
): Promise<BrowserOcrPage> {
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    throw new Error("Unable to create canvas context for OCR");
  }
  try {
    context.drawImage(bitmap, 0, 0);
    // Mild contrast boost helps dense scanned schedules without inventing pixels.
    try {
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      const data = image.data;
      for (let i = 0; i < data.length; i += 4) {
        const gray = data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114;
        const boosted = gray < 140 ? Math.max(0, gray * 0.85) : Math.min(255, gray * 1.08);
        data[i] = boosted;
        data[i + 1] = boosted;
        data[i + 2] = boosted;
      }
      context.putImageData(image, 0, 0);
    } catch {
      // ImageData may throw on tainted canvases; continue with raw render.
    }

    let bestText = "";
    let bestConfidence: number | null = null;
    let bestLines: BrowserOcrPage["segments"] = [];
    let bestScore = -1;

    for (const psm of BROWSER_OCR_PSM_CHAIN) {
      await worker.setParameters({
        tessedit_pageseg_mode: psm,
        preserve_interword_spaces: "1",
      });
      const result = await worker.recognize(canvas);
      const text = (result.data.text ?? "").trim();
      const score = scoreUsableOcrText(text);
      if (score > bestScore) {
        bestScore = score;
        bestText = text;
        bestConfidence =
          typeof result.data.confidence === "number"
            ? result.data.confidence / 100
            : null;
        bestLines =
          result.data.lines?.map((line, index) => {
            const box = line.bbox;
            const width = Math.max(bitmap.width, 1);
            const height = Math.max(bitmap.height, 1);
            return {
              text: line.text?.trim() ?? "",
              confidence:
                typeof line.confidence === "number"
                  ? line.confidence / 100
                  : null,
              readingOrder: index,
              bbox: box
                ? {
                    x: box.x0 / width,
                    y: box.y0 / height,
                    width: Math.max(0, (box.x1 - box.x0) / width),
                    height: Math.max(0, (box.y1 - box.y0) / height),
                  }
                : undefined,
            };
          }) ?? [];
      }
      // Early exit when sparse OCR already looks strong.
      if (score >= 400) break;
    }

    return {
      pageNumber,
      text: bestText,
      status: bestText ? "completed" : "failed",
      meanConfidence: bestConfidence,
      pageWidth: bitmap.width,
      pageHeight: bitmap.height,
      segments: (bestLines ?? []).filter((segment) => segment.text),
    };
  } finally {
    context.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    canvas.height = 0;
  }
}

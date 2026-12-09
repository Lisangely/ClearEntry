import { createWorker, OEM, PSM, type Worker } from "tesseract.js";
import workerUrl from "tesseract.js/dist/worker.min.js?url";
import type { BrowserOcrPage } from "./browser-ocr-types";
import { scoreUsableOcrText } from "./ocr-text-score";

/** Prefer sparse/table PSMs that recover Liquidation-style schedules. */
const BROWSER_OCR_PSM_CHAIN = [
  PSM.SPARSE_TEXT,
  PSM.SINGLE_BLOCK,
  PSM.SINGLE_COLUMN,
] as const;

/**
 * Docker/npm workspaces hoist API's tesseract.js@7 (relaxedsimd worker).
 * Pass explicit *.wasm.js files so getCore skips auto-select into a missing
 * build, and keep directory + older pins as fallbacks.
 */
export const BROWSER_OCR_CORE_PATH_CANDIDATES = [
  "https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-relaxedsimd-lstm.wasm.js",
  "https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-simd-lstm.wasm.js",
  "https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0",
  "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/tesseract-core-simd-lstm.wasm.js",
  "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/tesseract-core-lstm.wasm.js",
] as const;

/**
 * 4.0.0_fast (~2MB) loads reliably in browsers and recovers Liquidation $ / qty.
 * Full 4.0.0 (~10MB) is a fallback; 4.0.0_best_int 404s on the public CDN.
 */
const LANG_PATH_CANDIDATES = [
  "https://tessdata.projectnaptha.com/4.0.0_fast",
  "https://cdn.jsdelivr.net/gh/naptha/tessdata@gh-pages/4.0.0_fast",
  "https://tessdata.projectnaptha.com/4.0.0",
  "https://cdn.jsdelivr.net/gh/naptha/tessdata@gh-pages/4.0.0",
  "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0",
] as const;

function formatOcrAssetError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/404|failed to fetch|network|load|traineddata|wasm/i.test(message)) {
    return `Browser OCR could not load Tesseract assets (${message}). Check network/CDN access and try Scan again.`;
  }
  return `Browser OCR worker failed (${message})`;
}

async function createWorkerWithFallbacks(language: string): Promise<Worker> {
  const errors: string[] = [];
  for (const corePath of BROWSER_OCR_CORE_PATH_CANDIDATES) {
    for (const langPath of LANG_PATH_CANDIDATES) {
      try {
        const worker = await createWorker(language, OEM.LSTM_ONLY, {
          // Same-origin Vite worker; CDN core/lang for SPA-on-API deploys.
          workerPath: workerUrl,
          corePath,
          langPath,
          // Cache traineddata in IndexedDB so Free browsers do not re-download
          // multi‑MB models on every Scan.
          cacheMethod: "write",
          logger: () => undefined,
        });
        return worker;
      } catch (error) {
        errors.push(`${corePath} + ${langPath}: ${formatOcrAssetError(error)}`);
      }
    }
  }
  throw new Error(
    errors[0] ??
      "Browser OCR could not initialize Tesseract (no working CDN path).",
  );
}

export async function createBrowserTesseractWorker(
  language: string,
): Promise<Worker> {
  return createWorkerWithFallbacks(language);
}

function applyContrastBoost(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
) {
  const image = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const gray = data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114;
    const boosted =
      gray < 150 ? Math.max(0, gray * 0.72) : Math.min(255, gray * 1.15 + 12);
    data[i] = boosted;
    data[i + 1] = boosted;
    data[i + 2] = boosted;
  }
  context.putImageData(image, 0, 0);
}

type OcrCandidate = {
  text: string;
  confidence: number | null;
  segments: BrowserOcrPage["segments"];
  score: number;
};

async function recognizeOne(
  worker: Worker,
  canvas: HTMLCanvasElement,
  bitmap: ImageBitmap,
): Promise<OcrCandidate> {
  let best: OcrCandidate = {
    text: "",
    confidence: null,
    segments: [],
    score: -1,
  };
  for (const psm of BROWSER_OCR_PSM_CHAIN) {
    await worker.setParameters({
      tessedit_pageseg_mode: psm,
      preserve_interword_spaces: "1",
    });
    const result = await worker.recognize(canvas);
    const text = (result.data.text ?? "").trim();
    const score = scoreUsableOcrText(text);
    if (score > best.score) {
      best = {
        score,
        text,
        confidence:
          typeof result.data.confidence === "number"
            ? result.data.confidence / 100
            : null,
        segments:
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
          }) ?? [],
      };
    }
    // Strong schedule text: stop early to avoid Free-browser OOM/timeouts.
    if (score >= 500) break;
  }
  return best;
}

async function recognizeCanvasVariants(
  worker: Worker,
  bitmap: ImageBitmap,
): Promise<OcrCandidate> {
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) {
    throw new Error("Unable to create canvas context for OCR");
  }

  try {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0);
    let best = await recognizeOne(worker, canvas, bitmap);

    // Only spend a contrast pass when the raw render looks weak.
    if (best.score < 350) {
      try {
        applyContrastBoost(context, canvas);
        const contrasted = await recognizeOne(worker, canvas, bitmap);
        if (contrasted.score > best.score) best = contrasted;
      } catch {
        // ImageData may throw on tainted canvases; keep raw best.
      }
    }
    return best;
  } finally {
    context.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function recognizePageBitmap(
  worker: Worker,
  bitmap: ImageBitmap,
  pageNumber: number,
): Promise<BrowserOcrPage> {
  const best = await recognizeCanvasVariants(worker, bitmap);
  return {
    pageNumber,
    text: best.text,
    status: best.text ? "completed" : "failed",
    meanConfidence: best.confidence,
    pageWidth: bitmap.width,
    pageHeight: bitmap.height,
    segments: (best.segments ?? []).filter((segment) => segment.text),
  };
}

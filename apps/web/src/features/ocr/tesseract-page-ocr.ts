import { createWorker, type Worker } from "tesseract.js";
import type { BrowserOcrPage } from "./browser-ocr-types";

export async function createBrowserTesseractWorker(
  language: string,
): Promise<Worker> {
  return createWorker(language, 1, {
    // Keep worker footprint small on Free clients.
    cacheMethod: "none",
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
    const result = await worker.recognize(canvas);
    const text = (result.data.text ?? "").trim();
    const meanConfidence =
      typeof result.data.confidence === "number"
        ? result.data.confidence / 100
        : null;
    const segments =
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

    return {
      pageNumber,
      text,
      status: text ? "completed" : "failed",
      meanConfidence,
      pageWidth: bitmap.width,
      pageHeight: bitmap.height,
      segments: segments.filter((segment) => segment.text),
    };
  } finally {
    context.clearRect(0, 0, canvas.width, canvas.height);
    canvas.width = 0;
    canvas.height = 0;
  }
}

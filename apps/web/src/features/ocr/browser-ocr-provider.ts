import type {
  BrowserOcrPage,
  BrowserOcrRunOptions,
  BrowserOcrRunResult,
} from "./browser-ocr-types";
import {
  extractPdfTextPages,
  openPdfDocument,
  renderPdfPageToImageBitmap,
  shouldPreferPdfTextLayer,
} from "./pdf-page-renderer";
import { enrichPageWithNumericCellOcr } from "./numeric-cell-ocr";
import {
  createBrowserTesseractWorker,
  recognizePageBitmap,
} from "./tesseract-page-ocr";
import { scoreUsableOcrText } from "./ocr-text-score";

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    const error = new Error("Browser OCR cancelled");
    error.name = "AbortError";
    throw error;
  }
}

async function yieldToUi() {
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

async function ocrImageBlob(
  blob: Blob,
  pageNumber: number,
  language: string,
  signal?: AbortSignal,
): Promise<BrowserOcrPage> {
  throwIfAborted(signal);
  const bitmap = await createImageBitmap(blob);
  const worker = await createBrowserTesseractWorker(language);
  try {
    throwIfAborted(signal);
    return await recognizePageBitmap(worker, bitmap, pageNumber);
  } finally {
    bitmap.close();
    await worker.terminate().catch(() => undefined);
  }
}

/**
 * Free-safe browser OCR: PDF.js + Tesseract.js, one page at a time.
 * Does not invent HTS codes or confidence values beyond Tesseract output.
 */
export class BrowserOCRProvider {
  async run(options: BrowserOcrRunOptions): Promise<BrowserOcrRunResult> {
    const language = options.language?.trim() || "eng";
    const maxPages = Math.max(1, options.maxPages ?? 20);
    const signal = options.signal;
    const mime = (options.mimeType || options.blob.type || "").toLowerCase();

    try {
      throwIfAborted(signal);

      if (mime.startsWith("image/")) {
        options.onProgress?.({
          pageNumber: 1,
          pageCount: 1,
          label: "Running Browser OCR (page 1 of 1)",
        });
        const page = await ocrImageBlob(options.blob, 1, language, signal);
        return { pages: [page], cancelled: false };
      }

      if (
        mime.includes("spreadsheet") ||
        mime.includes("excel") ||
        mime === "text/csv" ||
        mime === "application/csv"
      ) {
        const error = new Error(
          "Spreadsheet files must use the server cell parser, not Browser OCR.",
        );
        error.name = "SpreadsheetNotOcrableError";
        throw error;
      }

      if (mime !== "application/pdf" && !mime.includes("pdf")) {
        return {
          pages: [
            {
              pageNumber: 1,
              text: "",
              status: "skipped",
            },
          ],
          cancelled: false,
        };
      }

      const data = await options.blob.arrayBuffer();
      throwIfAborted(signal);
      const pdf = await openPdfDocument(data);
      const pageCount = Math.min(pdf.numPages, maxPages);
      const pages: BrowserOcrPage[] = [];

      try {
        // Digital PDFs (TD Synnex export copies) have a text layer. Prefer it
        // over Tesseract — raster OCR destroys tabs and yields 0 packing lines.
        options.onProgress?.({
          pageNumber: 1,
          pageCount,
          label: "Reading PDF text layer",
        });
        const textPages = await extractPdfTextPages(pdf, pageCount);
        const combinedText = textPages.map((page) => page.text).join("\n");
        if (shouldPreferPdfTextLayer(combinedText)) {
          return {
            pages: textPages.map((page) => ({
              pageNumber: page.pageNumber,
              text: page.text,
              status: page.text.trim() ? "completed" : "failed",
            })),
            cancelled: false,
          };
        }

        const worker = await createBrowserTesseractWorker(language);
        try {
          for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
            throwIfAborted(signal);
            options.onProgress?.({
              pageNumber,
              pageCount,
              label: `Running Browser OCR (page ${pageNumber} of ${pageCount})`,
            });

            let bitmap: ImageBitmap | null = null;
            try {
              options.onProgress?.({
                pageNumber,
                pageCount,
                label: `Rendering page ${pageNumber} of ${pageCount} for Browser OCR`,
              });
              const rendered = await renderPdfPageToImageBitmap(pdf, pageNumber, {
                // ~2200px balances Liquidation glyph recovery vs Free-browser memory.
                maxEdgePx: 2200,
              });
              bitmap = rendered.bitmap;
              throwIfAborted(signal);
              options.onProgress?.({
                pageNumber,
                pageCount,
                label: `Running Browser OCR (page ${pageNumber} of ${pageCount})`,
              });
              let page = await recognizePageBitmap(
                worker,
                bitmap,
                pageNumber,
              );
              // Targeted qty/Ext.Bid crops when full-page OCR left gaps.
              try {
                options.onProgress?.({
                  pageNumber,
                  pageCount,
                  label: `Recovering numeric cells (page ${pageNumber} of ${pageCount})`,
                });
                page = await enrichPageWithNumericCellOcr(worker, bitmap, page);
              } catch {
                // Keep full-page OCR if numeric recovery fails.
              }
              // If Tesseract scored worse than the text layer for this page, keep text.
              const textLayer = textPages.find((p) => p.pageNumber === pageNumber);
              if (
                textLayer?.text &&
                scoreUsableOcrText(textLayer.text) >
                  scoreUsableOcrText(page.text ?? "")
              ) {
                pages.push({
                  pageNumber,
                  text: textLayer.text,
                  status: "completed",
                });
              } else {
                pages.push(page);
              }
            } catch (error) {
              if (signal?.aborted || (error as Error)?.name === "AbortError") {
                throw error;
              }
              pages.push({
                pageNumber,
                text: "",
                status: "failed",
              });
              options.onProgress?.({
                pageNumber,
                pageCount,
                label: `Browser OCR failed on page ${pageNumber} of ${pageCount}`,
              });
            } finally {
              bitmap?.close();
              bitmap = null;
            }

            await yieldToUi();
          }
        } finally {
          await worker.terminate().catch(() => undefined);
        }
      } finally {
        await pdf.destroy().catch(() => undefined);
      }

      return { pages, cancelled: false };
    } catch (error) {
      if (signal?.aborted || (error as Error)?.name === "AbortError") {
        return { pages: [], cancelled: true };
      }
      throw error;
    }
  }
}

export function createBrowserOcrProvider() {
  return new BrowserOCRProvider();
}

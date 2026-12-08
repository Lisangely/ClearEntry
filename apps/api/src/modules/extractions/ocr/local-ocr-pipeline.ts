import fs from "node:fs/promises";
import path from "node:path";
import { PDFParse } from "pdf-parse";
import { env } from "../../../config";
import {
  DEFAULT_OCR_PREPROCESS,
  preprocessOcrImage,
  preprocessOcrImageVariants,
} from "./image-preprocess";
import {
  OCR_STRATEGIES,
  isPoorOcrResult,
  pickBestOcrAttempt,
  type OcrStrategy,
} from "./ocr-strategies";
import {
  cleanupTempFiles,
  PdfRenderError,
  renderPdfPages,
} from "./pdf-page-renderer";
import { resolveOcrTempRoot } from "./temp-workspace";
import {
  attachPageToSegments,
  createTesseractOcr,
  normalizeOcrText,
  type LocalOcrEngine,
} from "./tesseract-ocr";
import type {
  OcrPageResult,
  OcrPreprocessOptions,
  PdfOcrPipelineResult,
} from "./types";

const MIN_USABLE_TEXT_CHARS = 40;

export interface LocalOcrPipelineOptions {
  dpi: number;
  maxPages: number;
  language?: string;
  tempRoot?: string;
  /** Skip OCR when false. */
  ocrEnabled?: boolean;
  engine?: LocalOcrEngine;
  preprocess?: Partial<OcrPreprocessOptions>;
  /** When true, try preprocess/PSM variants if first pass is poor. */
  variantFallback?: boolean;
  /** Skip dual full+sparse compare; one PSM only (safer on Free). */
  singlePass?: boolean;
  /** Fail a page if OCR exceeds this (ms). */
  pageTimeoutMs?: number;
  /** Extra yield between recognizes so health checks can run. */
  yieldMs?: number;
  /** Cap longest rendered edge (px). */
  maxEdgePx?: number;
  /** Skip TSV/blocks — text only (Free-safe). */
  textOnly?: boolean;
  /** Optional progress hook (e.g. job heartbeat). */
  onPageComplete?: (pageNumber: number, total: number) => void | Promise<void>;
}

function yieldEventLoop(ms: number) {
  if (ms <= 0) {
    return new Promise<void>((resolve) => setImmediate(resolve));
  }
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function hasUsableText(text: string) {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length < MIN_USABLE_TEXT_CHARS) {
    return false;
  }
  const alnum = normalized.replace(/[^A-Za-z0-9]/g, "");
  return alnum.length >= Math.min(20, MIN_USABLE_TEXT_CHARS / 2);
}

function emptyPageResult(
  pageNumber: number,
  method: OcrPageResult["method"],
  status: OcrPageResult["status"],
  warnings: string[],
): OcrPageResult {
  return {
    pageNumber,
    method,
    text: "",
    status,
    warnings,
    processedAt: new Date().toISOString(),
    pageWidth: null,
    pageHeight: null,
    meanConfidence: null,
    hasSpatialData: false,
    segments: [],
    preprocessApplied: [],
  };
}

async function extractEmbeddedPageTexts(buffer: Buffer) {
  const parser = new PDFParse({ data: buffer });
  try {
    const result = await parser.getText();
    const pageTexts = Array.isArray(result.pages) ? result.pages : [];
    if (pageTexts.length > 0) {
      return pageTexts.map((page, index) => ({
        pageNumber: Number(page.num ?? index + 1),
        text: String(page.text ?? "").trim(),
      }));
    }
    const combined = String(result.text ?? "").trim();
    return combined
      ? [{ pageNumber: 1, text: combined }]
      : ([] as Array<{ pageNumber: number; text: string }>);
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

/**
 * Mixed PDF text pipeline:
 * - keep reliable embedded text
 * - render + preprocess + OCR only pages that lack usable text
 */
export async function runLocalPdfOcrPipeline(
  buffer: Buffer,
  options: LocalOcrPipelineOptions,
): Promise<PdfOcrPipelineResult> {
  const warnings: string[] = [];
  const errors: string[] = [];
  const ocrEnabled = options.ocrEnabled !== false;
  const preprocessOptions: OcrPreprocessOptions = {
    ...DEFAULT_OCR_PREPROCESS,
    ...options.preprocess,
  };
  let tempDir: string | null = null;
  let tempFiles: string[] = [];

  try {
    let embedded: Array<{ pageNumber: number; text: string }> = [];
    try {
      embedded = await extractEmbeddedPageTexts(buffer);
    } catch (error) {
      warnings.push(
        error instanceof Error
          ? `Embedded PDF text extraction failed: ${error.message}`
          : "Embedded PDF text extraction failed",
      );
    }

    const pagesNeedingOcr = new Set<number>();
    const pageMap = new Map<number, OcrPageResult>();
    const stamp = () => new Date().toISOString();

    for (const page of embedded) {
      if (hasUsableText(page.text)) {
        pageMap.set(page.pageNumber, {
          pageNumber: page.pageNumber,
          method: "pdf_text",
          text: normalizeOcrText(page.text),
          status: "completed",
          warnings: [
            "Spatial OCR metadata unavailable for embedded PDF text extraction.",
          ],
          processedAt: stamp(),
          pageWidth: null,
          pageHeight: null,
          meanConfidence: null,
          hasSpatialData: false,
          segments: [],
          preprocessApplied: [],
        });
      } else {
        pagesNeedingOcr.add(page.pageNumber);
        if (page.text) {
          warnings.push(
            `Page ${page.pageNumber} has insufficient embedded text; OCR will be used.`,
          );
        }
      }
    }

    const needsRender = embedded.length === 0 || pagesNeedingOcr.size > 0;
    if (!needsRender) {
      const pages = [...pageMap.values()].sort(
        (a, b) => a.pageNumber - b.pageNumber,
      );
      return {
        pageCount: Math.max(...pageMap.keys(), 0),
        pages,
        combinedText: pages
          .map((page) => `--- Page ${page.pageNumber} ---\n${page.text}`)
          .join("\n\n"),
        extractionMethod: "pdf_text",
        warnings,
        errors,
        tempCleaned: true,
      };
    }

    // Free / OCR_SAFE_MODE: never rasterize — canvas/Tesseract OOM 512Mi.
    // Finish with embedded text only; mark scanned pages skipped.
    if (!ocrEnabled) {
      if (pagesNeedingOcr.size === 0 && embedded.length === 0) {
        pageMap.set(
          1,
          emptyPageResult(1, "skipped", "skipped", [
            "Raster OCR disabled on this host; scanned PDF page was not processed.",
          ]),
        );
      } else {
        for (const pageNumber of pagesNeedingOcr) {
          pageMap.set(
            pageNumber,
            emptyPageResult(pageNumber, "skipped", "skipped", [
              "Raster OCR disabled on this host; scanned page was not processed.",
            ]),
          );
        }
      }
      errors.push(
        "Raster OCR (pdf.js/canvas/Tesseract) is disabled on Free/safe mode; embedded PDF text only.",
      );
      const pages = [...pageMap.values()].sort(
        (a, b) => a.pageNumber - b.pageNumber,
      );
      const textPages = pages.filter((page) => page.text);
      return {
        pageCount: Math.max(...pageMap.keys(), pages.length, 0),
        pages,
        combinedText: textPages
          .map((page) => `--- Page ${page.pageNumber} ---\n${page.text}`)
          .join("\n\n"),
        extractionMethod: textPages.length > 0 ? "pdf_text" : "local_ocr",
        warnings,
        errors,
        tempCleaned: true,
      };
    }

    tempDir = await fs.mkdtemp(
      path.join(options.tempRoot ?? resolveOcrTempRoot(), "clearentry-ocr-"),
    );

    const pageNumbersToRender =
      pagesNeedingOcr.size > 0
        ? [...pagesNeedingOcr].sort((a, b) => a - b)
        : undefined;

    const renderResult = await renderPdfPages(
      buffer,
      {
        dpi: options.dpi,
        maxPages: options.maxPages,
        tempDir,
        maxEdgePx: options.maxEdgePx,
        yieldMs: options.yieldMs,
      },
      pageNumbersToRender,
    );
    tempFiles = renderResult.tempFiles;

    if (embedded.length === 0) {
      for (const rendered of renderResult.pages) {
        pagesNeedingOcr.add(rendered.pageNumber);
      }
    }

    const renderedByPage = new Map(
      renderResult.pages.map((page) => [page.pageNumber, page]),
    );

    {
      const engine =
        options.engine ?? createTesseractOcr({ language: options.language });
      const useFallback =
        options.variantFallback ?? env.ocrVariantFallback;
      const singlePass = options.singlePass === true;
      const textOnly = options.textOnly === true;
      const pageTimeoutMs = options.pageTimeoutMs ?? 0;
      const yieldMs = options.yieldMs ?? 0;
      const pagesToOcr = [...pagesNeedingOcr].sort((a, b) => a - b);
      try {
        for (let pageIndex = 0; pageIndex < pagesToOcr.length; pageIndex += 1) {
          const pageNumber = pagesToOcr[pageIndex]!;
          // Yield between pages so DELETE/health can run on Render Free.
          await yieldEventLoop(yieldMs);
          const rendered = renderedByPage.get(pageNumber);
          if (!rendered) {
            pageMap.set(
              pageNumber,
              emptyPageResult(pageNumber, "failed", "failed", [
                "Page image was not rendered for OCR.",
              ]),
            );
            continue;
          }
          try {
            // Skip decode/canvas when preprocess is off — use render dims.
            const primary = preprocessOptions.enabled
              ? await preprocessOcrImage(rendered.png, preprocessOptions)
              : {
                  buffer: rendered.png,
                  applied: [] as string[],
                  width: rendered.width,
                  height: rendered.height,
                };
            // Spreadsheet packing / liquidation sheets prefer sparse PSM;
            // full-page is better for prose. Safe mode: one pass only.
            const primaryStrategy = singlePass
              ? OCR_STRATEGIES.sparse_text
              : OCR_STRATEGIES.full_page;
            const recognizeOnce = async (
              image: Buffer,
              strategy: OcrStrategy,
            ) => {
              await yieldEventLoop(yieldMs);
              return withTimeout(
                engine.recognize(image, {
                  psm: strategy.psm,
                  strategyId: strategy.id,
                  textOnly,
                }),
                pageTimeoutMs,
                `OCR page ${pageNumber} (${strategy.id})`,
              );
            };

            let recognized = await recognizeOnce(
              primary.buffer,
              primaryStrategy,
            );
            let text = normalizeOcrText(recognized.text);
            let chosenPreprocess = primary;
            let chosenStrategy: OcrStrategy = primaryStrategy;
            const pageWarnings: string[] = [];
            if (singlePass) {
              pageWarnings.push(
                "OCR safe mode: single-pass sparse PSM (reduced CPU for Free).",
              );
            }
            if (textOnly) {
              pageWarnings.push(
                "OCR safe mode: text-only output (no spatial TSV/blocks).",
              );
            }

            // Dual compare only when not in safe single-pass mode.
            if (!singlePass) {
              const sparseStrategy = OCR_STRATEGIES.sparse_text;
              const sparseRecognized = await recognizeOnce(
                primary.buffer,
                sparseStrategy,
              );
              const sparseText = normalizeOcrText(sparseRecognized.text);
              const dualAttempts = [
                {
                  strategy: primaryStrategy,
                  text,
                  meanConfidence: recognized.confidence,
                  recognized,
                  preprocess: primary,
                },
                {
                  strategy: sparseStrategy,
                  text: sparseText,
                  meanConfidence: sparseRecognized.confidence,
                  recognized: sparseRecognized,
                  preprocess: primary,
                },
              ];
              const { bestIndex, scores } = pickBestOcrAttempt(
                dualAttempts.map(({ strategy, text, meanConfidence }) => ({
                  strategy,
                  text,
                  meanConfidence,
                })),
              );
              if (bestIndex === 1) {
                recognized = dualAttempts[1]!.recognized;
                text = dualAttempts[1]!.text;
                chosenStrategy = sparseStrategy;
                pageWarnings.push(
                  `Selected sparse OCR over full-page (usableChars=${scores[1]?.usableChars ?? 0}).`,
                );
              }
            }

            if (
              !singlePass &&
              useFallback &&
              isPoorOcrResult(text, recognized.confidence)
            ) {
              pageWarnings.push(
                "First-pass OCR quality was poor; trying limited preprocess/PSM variants.",
              );
              const variants = await preprocessOcrImageVariants(
                rendered.png,
                preprocessOptions,
              );
              const strategies: OcrStrategy[] = [
                OCR_STRATEGIES.sparse_text,
                OCR_STRATEGIES.table,
                OCR_STRATEGIES.full_page,
                OCR_STRATEGIES.single_block,
              ];
              const attempts: Array<{
                strategy: OcrStrategy;
                text: string;
                meanConfidence: number | null;
                recognized: typeof recognized;
                preprocess: typeof primary;
              }> = [
                {
                  strategy: primaryStrategy,
                  text,
                  meanConfidence: recognized.confidence,
                  recognized,
                  preprocess: primary,
                },
              ];
              let attemptCount = 0;
              for (const variant of variants.slice(0, 3)) {
                for (const strategy of strategies.slice(0, 3)) {
                  if (
                    variant.name === "default" &&
                    strategy.id === primaryStrategy.id
                  ) {
                    continue;
                  }
                  attemptCount += 1;
                  if (attemptCount > 6) break;
                  const next = await recognizeOnce(variant.buffer, strategy);
                  attempts.push({
                    strategy,
                    text: normalizeOcrText(next.text),
                    meanConfidence: next.confidence,
                    recognized: next,
                    preprocess: variant,
                  });
                }
                if (attemptCount > 6) break;
              }
              const { bestIndex, scores } = pickBestOcrAttempt(
                attempts.map(({ strategy, text, meanConfidence }) => ({
                  strategy,
                  text,
                  meanConfidence,
                })),
              );
              const best = attempts[bestIndex]!;
              recognized = best.recognized;
              text = best.text;
              chosenPreprocess = best.preprocess;
              chosenStrategy = best.strategy;
              pageWarnings.push(
                `Selected OCR attempt ${best.strategy.id}/${"name" in best.preprocess ? best.preprocess.name : "default"} (usableChars=${scores[bestIndex]?.usableChars ?? 0}).`,
              );
            }

            const segments = attachPageToSegments(
              recognized.segments,
              pageNumber,
              "local_ocr",
            );
            if (!recognized.hasSpatialData) {
              pageWarnings.push(
                "OCR engine did not supply reliable spatial metadata for this page.",
              );
            }
            if (!text) {
              pageWarnings.push("OCR returned no text for this page.");
            }
            pageMap.set(pageNumber, {
              pageNumber,
              method: "local_ocr",
              text,
              status: text ? "completed" : "failed",
              warnings: pageWarnings,
              processedAt: stamp(),
              pageWidth: chosenPreprocess.width || recognized.width,
              pageHeight: chosenPreprocess.height || recognized.height,
              meanConfidence: recognized.confidence,
              hasSpatialData: textOnly ? false : recognized.hasSpatialData,
              segments: textOnly ? [] : segments,
              preprocessApplied: chosenPreprocess.applied,
              ocrStrategyId: chosenStrategy.id,
              ocrPsm: chosenStrategy.psm,
            });
            if (!text) {
              warnings.push(`Page ${pageNumber} OCR produced no usable text.`);
            }
          } catch (error) {
            pageMap.set(
              pageNumber,
              emptyPageResult(pageNumber, "failed", "failed", [
                error instanceof Error
                  ? error.message
                  : "OCR processing failed",
              ]),
            );
            warnings.push(
              `Page ${pageNumber} OCR failed: ${
                error instanceof Error ? error.message : "unknown error"
              }`,
            );
          } finally {
            // Drop PNG ASAP so Free 512Mi does not hold render + OCR heaps together.
            renderedByPage.delete(pageNumber);
            (rendered as { png?: Buffer | null }).png = null;
          }
          await options.onPageComplete?.(pageNumber, pagesToOcr.length);
          await yieldEventLoop(yieldMs);
        }
      } finally {
        if (!options.engine) {
          await engine.terminate().catch(() => undefined);
        }
      }
    }

    const pages = [...pageMap.values()].sort(
      (a, b) => a.pageNumber - b.pageNumber,
    );
    const methods = new Set(pages.map((page) => page.method));
    const extractionMethod =
      methods.has("local_ocr") && methods.has("pdf_text")
        ? "mixed"
        : methods.has("local_ocr")
          ? "local_ocr"
          : "pdf_text";

    return {
      pageCount: renderResult.pageCount,
      pages,
      combinedText: pages
        .filter((page) => page.text)
        .map((page) => `--- Page ${page.pageNumber} ---\n${page.text}`)
        .join("\n\n"),
      extractionMethod,
      warnings,
      errors,
      tempCleaned: true,
    };
  } catch (error) {
    if (error instanceof PdfRenderError) {
      return {
        pageCount: 0,
        pages: [],
        combinedText: "",
        extractionMethod: "local_ocr",
        warnings,
        errors: [error.message],
        tempCleaned: true,
      };
    }
    throw error;
  } finally {
    await cleanupTempFiles(tempFiles);
    if (tempDir) {
      await fs
        .rm(tempDir, { recursive: true, force: true })
        .catch(() => undefined);
    }
  }
}

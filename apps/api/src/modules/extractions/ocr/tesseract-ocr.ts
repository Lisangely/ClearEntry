import { createWorker, type Worker } from "tesseract.js";
import type { OcrTextSegment } from "./types";

export interface LocalOcrRecognizeResult {
  text: string;
  confidence: number | null;
  width: number | null;
  height: number | null;
  hasSpatialData: boolean;
  segments: Omit<OcrTextSegment, "pageNumber" | "extractionMethod">[];
  /** Selected PSM when a strategy was applied. */
  psm?: number | null;
  strategyId?: string | null;
}

export interface LocalOcrRecognizeOptions {
  /** Tesseract tessedit_pageseg_mode */
  psm?: number;
  strategyId?: string;
  /** Optional character whitelist (e.g. A-Z for COO cells). */
  charWhitelist?: string;
  /**
   * Text-only output (no blocks/TSV). Much cheaper on Render Free —
   * skips spatial segment parsing and heavy structured outputs.
   */
  textOnly?: boolean;
}

export interface LocalOcrEngine {
  recognize(
    image: Buffer,
    options?: LocalOcrRecognizeOptions,
  ): Promise<LocalOcrRecognizeResult>;
  terminate(): Promise<void>;
}

export interface TesseractOcrOptions {
  language?: string;
  /** Injected engine for tests (avoids downloading traineddata). */
  engine?: LocalOcrEngine;
}

let sharedWorker: Worker | null = null;
let sharedWorkerLanguage: string | null = null;

async function getSharedWorker(language: string): Promise<Worker> {
  if (sharedWorker && sharedWorkerLanguage === language) {
    return sharedWorker;
  }
  if (sharedWorker) {
    await sharedWorker.terminate().catch(() => undefined);
    sharedWorker = null;
  }
  sharedWorker = await createWorker(language);
  sharedWorkerLanguage = language;
  return sharedWorker;
}

function normalizeBox(
  bbox: { x0: number; y0: number; x1: number; y1: number },
  width: number,
  height: number,
) {
  if (width <= 0 || height <= 0) return null;
  return {
    x: bbox.x0 / width,
    y: bbox.y0 / height,
    width: Math.max(0, (bbox.x1 - bbox.x0) / width),
    height: Math.max(0, (bbox.y1 - bbox.y0) / height),
  };
}

/**
 * Parse Tesseract TSV word rows (level 5) into spatial segments.
 * Newer tesseract.js builds no longer populate `data.words` by default.
 */
export function segmentsFromTsv(tsv: string) {
  const rows = tsv
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trimEnd())
    .filter(Boolean);
  if (rows.length === 0) {
    return {
      width: null as number | null,
      height: null as number | null,
      segments: [] as Omit<OcrTextSegment, "pageNumber" | "extractionMethod">[],
    };
  }

  let width = 0;
  let height = 0;
  const segments: Omit<OcrTextSegment, "pageNumber" | "extractionMethod">[] =
    [];

  for (const row of rows) {
    const parts = row.split("\t");
    if (parts.length < 12) continue;
    if (parts[0] === "level") continue;
    const level = Number(parts[0]);
    const left = Number(parts[6]);
    const top = Number(parts[7]);
    const w = Number(parts[8]);
    const h = Number(parts[9]);
    if (![left, top, w, h].every((value) => Number.isFinite(value))) continue;

    if (level === 1) {
      width = Math.max(width, w);
      height = Math.max(height, h);
      continue;
    }
    if (level !== 5) continue;

    const confRaw = parts[10];
    const text = parts.slice(11).join("\t").trim();
    if (!text) continue;
    const confidence = Number(confRaw);
    const bboxPixels = {
      x0: left,
      y0: top,
      x1: left + w,
      y1: top + h,
    };
    width = Math.max(width, bboxPixels.x1);
    height = Math.max(height, bboxPixels.y1);
    segments.push({
      text,
      bboxPixels,
      bbox: null,
      confidence: Number.isFinite(confidence) && confidence >= 0 ? confidence : null,
      readingOrder: segments.length,
      level: "word",
    });
  }

  const pageWidth = width > 0 ? width : null;
  const pageHeight = height > 0 ? height : null;
  return {
    width: pageWidth,
    height: pageHeight,
    segments: segments.map((segment) => ({
      ...segment,
      bbox:
        segment.bboxPixels && pageWidth && pageHeight
          ? normalizeBox(segment.bboxPixels, pageWidth, pageHeight)
          : null,
    })),
  };
}

function segmentsFromBlocks(blocks: unknown) {
  const segments: Omit<OcrTextSegment, "pageNumber" | "extractionMethod">[] =
    [];
  if (!Array.isArray(blocks)) {
    return { width: null as number | null, height: null as number | null, segments };
  }

  let maxX = 0;
  let maxY = 0;

  for (const block of blocks as Array<Record<string, unknown>>) {
    const paragraphs = Array.isArray(block.paragraphs) ? block.paragraphs : [];
    for (const paragraph of paragraphs as Array<Record<string, unknown>>) {
      const lines = Array.isArray(paragraph.lines) ? paragraph.lines : [];
      for (const line of lines as Array<Record<string, unknown>>) {
        const words = Array.isArray(line.words) ? line.words : [];
        for (const word of words as Array<Record<string, unknown>>) {
          const text = String(word.text ?? "").trim();
          if (!text) continue;
          const bbox = word.bbox as
            | { x0?: number; y0?: number; x1?: number; y1?: number }
            | undefined;
          const bboxPixels =
            bbox &&
            [bbox.x0, bbox.y0, bbox.x1, bbox.y1].every(
              (value) => typeof value === "number",
            )
              ? {
                  x0: bbox.x0!,
                  y0: bbox.y0!,
                  x1: bbox.x1!,
                  y1: bbox.y1!,
                }
              : null;
          if (bboxPixels) {
            maxX = Math.max(maxX, bboxPixels.x1);
            maxY = Math.max(maxY, bboxPixels.y1);
          }
          segments.push({
            text,
            bboxPixels,
            bbox: null,
            confidence:
              typeof word.confidence === "number" ? word.confidence : null,
            readingOrder: segments.length,
            level: "word",
          });
        }
      }
    }
  }

  const width = maxX > 0 ? maxX : null;
  const height = maxY > 0 ? maxY : null;
  return {
    width,
    height,
    segments: segments.map((segment) => ({
      ...segment,
      bbox:
        segment.bboxPixels && width && height
          ? normalizeBox(segment.bboxPixels, width, height)
          : null,
    })),
  };
}

/**
 * Tesseract OCR via tesseract.js (WASM). No system Tesseract install required.
 * Returns word-level segments with bounding boxes when the engine supplies them.
 */
export function createTesseractOcr(
  options: TesseractOcrOptions = {},
): LocalOcrEngine {
  if (options.engine) {
    return options.engine;
  }

  const language = options.language ?? "eng";

  return {
    async recognize(image: Buffer, options: LocalOcrRecognizeOptions = {}) {
      const worker = await getSharedWorker(language);
      const parameters: Record<string, string> = {};
      if (options.psm != null) {
        parameters.tessedit_pageseg_mode = String(options.psm);
      }
      if (options.charWhitelist) {
        parameters.tessedit_char_whitelist = options.charWhitelist;
      } else {
        // Clear any previous whitelist from a shared worker.
        parameters.tessedit_char_whitelist = "";
      }
      if (Object.keys(parameters).length > 0) {
        await worker.setParameters(parameters as never);
      }
      const textOnly = options.textOnly === true;
      // Free path: text only. Full path: structured outputs for spatial review.
      const result = await worker.recognize(
        image,
        {},
        textOnly
          ? { text: true, blocks: false, tsv: false }
          : { text: true, blocks: true, tsv: true },
      );
      const text = result.data.text ?? "";
      const confidence =
        typeof result.data.confidence === "number"
          ? result.data.confidence
          : null;

      if (textOnly) {
        return {
          text,
          confidence,
          width: null,
          height: null,
          hasSpatialData: false,
          segments: [],
          psm: options.psm ?? null,
          strategyId: options.strategyId ?? null,
        };
      }

      const pageData = result.data as {
        text?: string;
        confidence?: number;
        tsv?: string;
        blocks?: unknown;
        words?: Array<{
          text?: string;
          confidence?: number;
          bbox?: { x0: number; y0: number; x1: number; y1: number };
        }>;
      };

      let parsed =
        typeof pageData.tsv === "string" && pageData.tsv.trim()
          ? segmentsFromTsv(pageData.tsv)
          : segmentsFromBlocks(pageData.blocks);

      if (parsed.segments.length === 0 && Array.isArray(pageData.words)) {
        let maxX = 0;
        let maxY = 0;
        const segments = pageData.words.map((word, index) => {
          const bboxPixels = word.bbox
            ? {
                x0: word.bbox.x0,
                y0: word.bbox.y0,
                x1: word.bbox.x1,
                y1: word.bbox.y1,
              }
            : null;
          if (bboxPixels) {
            maxX = Math.max(maxX, bboxPixels.x1);
            maxY = Math.max(maxY, bboxPixels.y1);
          }
          return {
            text: String(word.text ?? ""),
            bboxPixels,
            bbox: null as ReturnType<typeof normalizeBox>,
            confidence:
              typeof word.confidence === "number" ? word.confidence : null,
            readingOrder: index,
            level: "word" as const,
          };
        });
        const width = maxX > 0 ? maxX : null;
        const height = maxY > 0 ? maxY : null;
        parsed = {
          width,
          height,
          segments: segments.map((segment) => ({
            ...segment,
            bbox:
              segment.bboxPixels && width && height
                ? normalizeBox(segment.bboxPixels, width, height)
                : null,
          })),
        };
      }

      return {
        text,
        confidence,
        width: parsed.width,
        height: parsed.height,
        hasSpatialData: parsed.segments.some((segment) => segment.bbox != null),
        segments: parsed.segments.filter((segment) => segment.text.trim()),
        psm: options.psm ?? null,
        strategyId: options.strategyId ?? null,
      };
    },
    async terminate() {
      if (sharedWorker) {
        await sharedWorker.terminate().catch(() => undefined);
        sharedWorker = null;
        sharedWorkerLanguage = null;
      }
    },
  };
}

/** Light normalization that preserves numbers, decimals, and product codes. */
export function normalizeOcrText(text: string) {
  return text
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function attachPageToSegments(
  segments: Omit<OcrTextSegment, "pageNumber" | "extractionMethod">[],
  pageNumber: number,
  method: OcrTextSegment["extractionMethod"],
): OcrTextSegment[] {
  return segments.map((segment) => ({
    ...segment,
    pageNumber,
    extractionMethod: method,
  }));
}

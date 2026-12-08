export type PageTextMethod =
  | "pdf_text"
  | "local_ocr"
  | "skipped"
  | "failed";

export interface RenderedPdfPage {
  pageNumber: number;
  width: number;
  height: number;
  png: Buffer;
}

/** Normalized page coordinates in [0, 1] relative to page width/height. */
export interface OcrBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrTextSegment {
  text: string;
  pageNumber: number;
  /** Pixel bbox from the OCR engine when available. */
  bboxPixels: { x0: number; y0: number; x1: number; y1: number } | null;
  /** Normalized bbox for preview overlays. Null when spatial data unavailable. */
  bbox: OcrBoundingBox | null;
  confidence: number | null;
  readingOrder: number;
  extractionMethod: PageTextMethod;
  level: "word" | "line" | "block" | "page";
}

export interface OcrPageResult {
  pageNumber: number;
  method: PageTextMethod;
  text: string;
  status: "completed" | "partial" | "failed" | "skipped";
  warnings: string[];
  processedAt: string;
  pageWidth: number | null;
  pageHeight: number | null;
  meanConfidence: number | null;
  /** False when engine/provider did not supply spatial metadata. */
  hasSpatialData: boolean;
  segments: OcrTextSegment[];
  preprocessApplied: string[];
  /** Selected OCR strategy / PSM when variant fallback ran. */
  ocrStrategyId?: string | null;
  ocrPsm?: number | null;
}

export interface PdfOcrPipelineResult {
  pageCount: number;
  pages: OcrPageResult[];
  combinedText: string;
  extractionMethod: "pdf_text" | "local_ocr" | "mixed";
  warnings: string[];
  errors: string[];
  /** Temporary files cleaned when true. */
  tempCleaned: boolean;
}

export interface PdfRenderOptions {
  dpi: number;
  maxPages: number;
  tempDir: string;
  /** Cap longest edge after DPI scale (0 = no cap). */
  maxEdgePx?: number;
  /** Yield between page renders so health checks can run. */
  yieldMs?: number;
}

export interface OcrPreprocessOptions {
  enabled: boolean;
  grayscale: boolean;
  contrast: boolean;
  upscaleMinWidth: number;
  threshold: boolean;
  /** When false, skip transforms if image already looks high-contrast. */
  adaptive: boolean;
}

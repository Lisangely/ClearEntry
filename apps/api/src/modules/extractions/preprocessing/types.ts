import type { ExtractionFormat } from "@clearentry/shared";

export type PreprocessStatus =
  | "ready"
  | "needs_ocr"
  | "needs_ai"
  | "unsupported"
  | "corrupted";

export interface DocumentPageInfo {
  pageNumber: number;
  hasExtractableText: boolean;
  textExcerpt: string | null;
  requiresOcr: boolean;
}

export interface ImageMeta {
  width: number | null;
  height: number | null;
  format: "jpeg" | "png" | "unknown";
}

export interface DocumentPreprocessResult {
  format: ExtractionFormat;
  status: PreprocessStatus;
  mimeType: string;
  originalFilename: string;
  byteLength: number;
  pageCount: number | null;
  pages: DocumentPageInfo[];
  combinedText: string | null;
  hasExtractableText: boolean;
  image: ImageMeta | null;
  warnings: string[];
  errors: string[];
  /** SHA-256 of file bytes for cache/dedupe keys. */
  contentHash: string;
}

import type { ExtractionFormat } from "@clearentry/shared";

/**
 * First-class input modality for adaptive extraction routing.
 * Distinct from semantic document type (invoice / packing / customs / BOL).
 */
export type DocumentModality =
  | "spreadsheet"
  | "digital_pdf"
  | "scanned_pdf"
  | "mixed_pdf"
  | "image"
  | "unknown";

export type ExtractionEngineRoute =
  | "deterministic_cells"
  | "deterministic_pdf_text"
  | "local_ocr"
  | "mixed_pdf_ocr"
  | "unsupported";

export interface DocumentModalityDecision {
  modality: DocumentModality;
  route: ExtractionEngineRoute;
  reasons: string[];
  /** True when at least one page needs raster OCR. */
  needsOcr: boolean;
  /** True when native spreadsheet / PDF text should be preferred first. */
  preferNativeText: boolean;
}

export interface ModalityDetectionInput {
  format: ExtractionFormat | string;
  hasExtractableText: boolean;
  preprocessStatus:
    | "ready"
    | "needs_ocr"
    | "needs_ai"
    | "corrupted"
    | "unsupported"
    | string;
  /** Optional per-page embedded-text flags when available. */
  pageHasText?: boolean[] | null;
  originalFilename?: string | null;
}

/**
 * Classify how the document should be read without rebuilding OCR.
 * Spreadsheets → native cells; digital PDF → text; scanned/mixed → OCR (mixed
 * keeps usable embedded text per page inside the OCR pipeline).
 */
export function detectDocumentModality(
  input: ModalityDetectionInput,
): DocumentModalityDecision {
  const reasons: string[] = [];
  const format = String(input.format ?? "unknown").toLowerCase();
  const filename = (input.originalFilename ?? "").toLowerCase();

  if (format === "csv" || format === "xlsx" || format === "xls") {
    reasons.push("spreadsheet_extension");
    return {
      modality: "spreadsheet",
      route: "deterministic_cells",
      reasons,
      needsOcr: false,
      preferNativeText: true,
    };
  }

  if (format === "image" || /\.(png|jpe?g|webp|tif{1,2})$/i.test(filename)) {
    reasons.push("image_input");
    return {
      modality: "image",
      route: "local_ocr",
      reasons,
      needsOcr: true,
      preferNativeText: false,
    };
  }

  if (format !== "pdf") {
    reasons.push("unknown_format");
    return {
      modality: "unknown",
      route: "unsupported",
      reasons,
      needsOcr: false,
      preferNativeText: false,
    };
  }

  const pages = input.pageHasText?.filter((v) => typeof v === "boolean") ?? [];
  if (pages.length >= 2) {
    const withText = pages.filter(Boolean).length;
    const withoutText = pages.length - withText;
    if (withText > 0 && withoutText > 0) {
      reasons.push("mixed_page_text_flags");
      return {
        modality: "mixed_pdf",
        route: "mixed_pdf_ocr",
        reasons,
        needsOcr: true,
        preferNativeText: true,
      };
    }
    if (withText === pages.length && input.hasExtractableText) {
      reasons.push("all_pages_have_text");
      return {
        modality: "digital_pdf",
        route: "deterministic_pdf_text",
        reasons,
        needsOcr: false,
        preferNativeText: true,
      };
    }
    if (withoutText === pages.length) {
      reasons.push("all_pages_scanned");
      return {
        modality: "scanned_pdf",
        route: "local_ocr",
        reasons,
        needsOcr: true,
        preferNativeText: false,
      };
    }
  }

  if (
    input.hasExtractableText &&
    input.preprocessStatus === "ready"
  ) {
    reasons.push("usable_pdf_text_layer");
    return {
      modality: "digital_pdf",
      route: "deterministic_pdf_text",
      reasons,
      needsOcr: false,
      preferNativeText: true,
    };
  }

  if (
    input.preprocessStatus === "needs_ocr" ||
    input.preprocessStatus === "needs_ai" ||
    !input.hasExtractableText
  ) {
    reasons.push("pdf_requires_ocr");
    return {
      modality: "scanned_pdf",
      route: "local_ocr",
      reasons,
      needsOcr: true,
      preferNativeText: false,
    };
  }

  reasons.push("pdf_default_deterministic");
  return {
    modality: "digital_pdf",
    route: "deterministic_pdf_text",
    reasons,
    needsOcr: false,
    preferNativeText: true,
  };
}

import type { ExtractionProviderResult } from "./types";
import { extractPackingListFromPdf } from "../parsers/pdf-packing-list";

export function packingLinesFromResult(
  result: ExtractionProviderResult,
): number {
  return result.packingList?.lines.length ?? 0;
}

/**
 * When Browser OCR (Tesseract) returns no packing rows for a digital PDF,
 * prefer embedded PDF text — Free Scan must still produce reviewable lines.
 */
export function shouldFallbackToEmbeddedPdfText(
  result: ExtractionProviderResult,
  mimeType: string,
): boolean {
  if (mimeType !== "application/pdf") return false;
  if (
    result.extractionKind !== "packing_list" &&
    result.extractionKind !== "customs_product_list"
  ) {
    return false;
  }
  return packingLinesFromResult(result) === 0;
}

export async function structureFromEmbeddedPdfBuffer(input: {
  buffer: Buffer;
  documentType: string;
  originalFilename: string;
  documentId?: string;
  browserResult: ExtractionProviderResult;
}): Promise<ExtractionProviderResult> {
  const parsed = await extractPackingListFromPdf(input.buffer);
  if (parsed.packingList.lines.length === 0) {
    return input.browserResult;
  }

  return {
    ...input.browserResult,
    status: "ready_for_review",
    extractionKind:
      input.browserResult.extractionKind === "customs_product_list"
        ? "customs_product_list"
        : "packing_list",
    packingList: parsed.packingList,
    warnings: [
      {
        code: "extraction_method",
        message:
          "Text source: pdf_text (browser OCR empty; embedded PDF fallback)",
      },
      ...parsed.warnings,
    ],
    errors: [],
    missingFields: parsed.missingFields,
    rawTextExcerpt: parsed.rawTextExcerpt,
    textExtractionMethod: "pdf_text",
    modelId: "pdf-text:embedded-fallback",
  };
}

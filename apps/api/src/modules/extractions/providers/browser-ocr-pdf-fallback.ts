import type { ExtractionProviderResult } from "./types";
import { shouldUseCustomsProductListExtraction } from "../parsers/extract-customs-product-list";
import { extractInvoiceFromPdf } from "../parsers/pdf-invoice";
import { extractPackingListFromPdf } from "../parsers/pdf-packing-list";

export function packingLinesFromResult(
  result: ExtractionProviderResult,
): number {
  return result.packingList?.lines.length ?? 0;
}

export function invoiceLinesFromResult(
  result: ExtractionProviderResult,
): number {
  return result.invoice?.lines.length ?? 0;
}

/**
 * When Browser OCR (Tesseract) returns no product rows for a digital PDF,
 * prefer embedded PDF text — Free Scan must still produce reviewable lines.
 * Includes commercial_invoice uploads of packing/customs bid exports.
 */
export function shouldFallbackToEmbeddedPdfText(
  result: ExtractionProviderResult,
  mimeType: string,
): boolean {
  if (mimeType !== "application/pdf") return false;
  if (
    result.extractionKind === "packing_list" ||
    result.extractionKind === "customs_product_list"
  ) {
    return packingLinesFromResult(result) === 0;
  }
  if (result.extractionKind === "commercial_invoice") {
    return invoiceLinesFromResult(result) === 0;
  }
  return false;
}

export async function structureFromEmbeddedPdfBuffer(input: {
  buffer: Buffer;
  documentType: string;
  originalFilename: string;
  documentId?: string;
  browserResult: ExtractionProviderResult;
}): Promise<ExtractionProviderResult> {
  const asInvoice =
    input.browserResult.extractionKind === "commercial_invoice" ||
    input.documentType === "commercial_invoice";

  if (asInvoice) {
    const invoiceParsed = await extractInvoiceFromPdf(input.buffer);
    if (invoiceParsed.invoice.lines.length > 0) {
      return {
        ...input.browserResult,
        status: "ready_for_review",
        extractionKind: "commercial_invoice",
        invoice: invoiceParsed.invoice,
        packingList: null,
        warnings: [
          {
            code: "extraction_method",
            message:
              "Text source: pdf_text (browser OCR empty; embedded PDF fallback)",
          },
          {
            code: "packing_columns_on_invoice",
            message:
              "Packing / bid-export product rows recovered on commercial_invoice upload.",
            severity: "warning" as const,
          },
          ...invoiceParsed.warnings,
        ],
        errors: [],
        missingFields: invoiceParsed.missingFields,
        rawTextExcerpt: invoiceParsed.rawTextExcerpt,
        textExtractionMethod: "pdf_text",
        modelId: "pdf-text:embedded-fallback",
      };
    }

    // Invoice parsers still empty — try packing/customs recovery and keep
    // product lines reviewable (prefer customs when schedule columns match).
    const packingParsed = await extractPackingListFromPdf(input.buffer);
    if (packingParsed.packingList.lines.length === 0) {
      return input.browserResult;
    }
    const useCustoms = shouldUseCustomsProductListExtraction({
      documentType: input.documentType,
      text: packingParsed.rawTextExcerpt,
      filename: input.originalFilename,
    });
    return {
      ...input.browserResult,
      status: "ready_for_review",
      extractionKind: useCustoms ? "customs_product_list" : "packing_list",
      invoice: input.browserResult.invoice,
      packingList: packingParsed.packingList,
      warnings: [
        {
          code: "extraction_method",
          message:
            "Text source: pdf_text (browser OCR empty; embedded PDF fallback)",
        },
        {
          code: "detected_packing_from_invoice_upload",
          message:
            "Commercial invoice upload contained packing/customs product rows — recovered via embedded PDF text.",
          severity: "warning" as const,
        },
        ...packingParsed.warnings,
      ],
      errors: [],
      missingFields: packingParsed.missingFields,
      rawTextExcerpt: packingParsed.rawTextExcerpt,
      textExtractionMethod: "pdf_text",
      modelId: "pdf-text:embedded-fallback",
    };
  }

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

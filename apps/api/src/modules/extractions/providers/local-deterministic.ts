import path from "node:path";
import type { ExtractionFormat } from "@clearentry/shared";
import { extractInvoiceFromCsv } from "../parsers/csv-invoice";
import { extractPackingListFromCsv } from "../parsers/csv-packing-list";
import { extractInvoiceFromPdf } from "../parsers/pdf-invoice";
import { extractPackingListFromPdf } from "../parsers/pdf-packing-list";
import { extractInvoiceFromWorkbook } from "../parsers/xlsx-invoice";
import { extractPackingListFromWorkbook } from "../parsers/xlsx-packing-list";
import type {
  ExtractionProvider,
  ExtractionProviderInput,
  ExtractionProviderResult,
} from "./types";
import { emptyInvoiceResult, emptyPackingList } from "./types";

function detectFormat(
  originalFilename: string,
  mimeType: string,
): ExtractionFormat {
  const extension = path.extname(originalFilename).replace(".", "").toLowerCase();
  if (extension === "pdf" || mimeType === "application/pdf") return "pdf";
  if (extension === "csv" || mimeType === "text/csv") return "csv";
  if (
    extension === "xlsx" ||
    mimeType ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    return "xlsx";
  }
  if (extension === "xls" || mimeType === "application/vnd.ms-excel") {
    return "xls";
  }
  if (
    extension === "png" ||
    extension === "jpg" ||
    extension === "jpeg" ||
    mimeType.startsWith("image/")
  ) {
    return "image";
  }
  return "unknown";
}

function unsupportedResult(
  format: ExtractionFormat,
  message: string,
  code: string,
  kind:
    | "commercial_invoice"
    | "packing_list"
    | "customs_product_list" = "commercial_invoice",
): ExtractionProviderResult {
  return {
    provider: "local_deterministic",
    format,
    status: "unsupported",
    extractionKind: kind,
    invoice: emptyInvoiceResult(),
    packingList:
      kind === "packing_list" || kind === "customs_product_list"
        ? emptyPackingList()
        : null,
    warnings: [],
    errors: [{ code, message }],
    missingFields: ["lines"],
    rawTextExcerpt: null,
  };
}

export function createLocalDeterministicProvider(): ExtractionProvider {
  return {
    id: "local_deterministic",

    async extract(
      input: ExtractionProviderInput,
    ): Promise<ExtractionProviderResult> {
      const format = detectFormat(input.originalFilename, input.mimeType);

      if (
        input.documentType === "packing_list" ||
        input.documentType === "customs_product_list"
      ) {
        // Scanned customs schedules need the OCR spatial path; digital sheets
        // still use the packing-list tabular parsers.
        return extractPackingList(input, format);
      }

      if (
        input.documentType === "bill_of_lading" ||
        input.documentType === "air_waybill"
      ) {
        return unsupportedResult(
          format,
          "Transport documents use the OCR scan path. Use Scan Document for Bill of Lading / Air Waybill.",
          "document_type_use_ocr",
        );
      }

      // Commercial invoice and other categories (COO, PO, other): best-effort
      // structured extraction into the invoice review shape.
      const result = await extractInvoice(input, format);
      if (
        input.documentType !== "commercial_invoice" &&
        result.status !== "unsupported"
      ) {
        const typeLabel = input.documentType.replaceAll("_", " ");
        return {
          ...result,
          warnings: [
            ...result.warnings,
            {
              code: "document_type_best_effort",
              message: `Document category is ${typeLabel}. Extracted values are best-effort for review; confirm before importing products.`,
            },
          ],
        };
      }
      return result;
    },
  };
}

async function extractInvoice(
  input: ExtractionProviderInput,
  format: ExtractionFormat,
): Promise<ExtractionProviderResult> {
  if (format === "image") {
    return unsupportedResult(
      format,
      "Image invoices are not supported by local deterministic extraction. An advanced extraction provider will be required later.",
      "image_requires_advanced_provider",
    );
  }

  if (format === "csv") {
    const parsed = extractInvoiceFromCsv(input.buffer);
    return {
      provider: "local_deterministic",
      format,
      status:
        parsed.errors.length > 0 && parsed.invoice.lines.length === 0
          ? "failed"
          : "ready_for_review",
      extractionKind: "commercial_invoice",
      invoice: {
        ...parsed.invoice,
        countryOfOrigin: parsed.invoice.countryOfOrigin ?? null,
      },
      packingList: null,
      warnings: parsed.warnings,
      errors: parsed.errors,
      missingFields: parsed.missingFields,
      rawTextExcerpt: parsed.rawTextExcerpt,
    };
  }

  if (format === "xlsx" || format === "xls") {
    const parsed = extractInvoiceFromWorkbook(input.buffer, {
      companyLayouts: input.companyLayouts,
    });
    return {
      provider: "local_deterministic",
      format,
      status:
        parsed.errors.length > 0 && parsed.invoice.lines.length === 0
          ? "failed"
          : "ready_for_review",
      extractionKind: "commercial_invoice",
      invoice: {
        ...parsed.invoice,
        countryOfOrigin: parsed.invoice.countryOfOrigin ?? null,
      },
      packingList: null,
      warnings: parsed.warnings,
      errors: parsed.errors,
      missingFields: parsed.missingFields,
      rawTextExcerpt: parsed.rawTextExcerpt,
      layoutSnapshot: parsed.layoutSnapshot ?? null,
    };
  }

  if (format === "pdf") {
    const parsed = await extractInvoiceFromPdf(input.buffer);
    if (parsed.unsupported) {
      return {
        provider: "local_deterministic",
        format,
        status: "unsupported",
        extractionKind: "commercial_invoice",
        invoice: {
          ...parsed.invoice,
          countryOfOrigin: parsed.invoice.countryOfOrigin ?? null,
        },
        packingList: null,
        warnings: parsed.warnings,
        errors: parsed.errors,
        missingFields: parsed.missingFields,
        rawTextExcerpt: parsed.rawTextExcerpt,
      };
    }

    return {
      provider: "local_deterministic",
      format,
      status:
        parsed.errors.length > 0 && parsed.invoice.lines.length === 0
          ? "failed"
          : "ready_for_review",
      extractionKind: "commercial_invoice",
      invoice: {
        ...parsed.invoice,
        countryOfOrigin: parsed.invoice.countryOfOrigin ?? null,
      },
      packingList: null,
      warnings: parsed.warnings,
      errors: parsed.errors,
      missingFields: parsed.missingFields,
      rawTextExcerpt: parsed.rawTextExcerpt,
    };
  }

  return unsupportedResult(
    format,
    `File format "${format}" is not supported by local deterministic extraction`,
    "format_unsupported",
  );
}

async function extractPackingList(
  input: ExtractionProviderInput,
  format: ExtractionFormat,
): Promise<ExtractionProviderResult> {
  if (format === "image") {
    return unsupportedResult(
      format,
      "Image packing lists are not supported by local deterministic extraction. Advanced OCR or AI extraction may be required later.",
      "image_requires_advanced_provider",
      "packing_list",
    );
  }

  if (format === "csv") {
    const parsed = extractPackingListFromCsv(input.buffer);
    return {
      provider: "local_deterministic",
      format,
      status:
        parsed.errors.length > 0 && parsed.packingList.lines.length === 0
          ? "failed"
          : "ready_for_review",
      extractionKind: "packing_list",
      invoice: emptyInvoiceResult(),
      packingList: parsed.packingList,
      warnings: parsed.warnings,
      errors: parsed.errors,
      missingFields: parsed.missingFields,
      rawTextExcerpt: parsed.rawTextExcerpt,
    };
  }

  if (format === "xlsx" || format === "xls") {
    const parsed = extractPackingListFromWorkbook(input.buffer);
    return {
      provider: "local_deterministic",
      format,
      status:
        parsed.errors.length > 0 && parsed.packingList.lines.length === 0
          ? "failed"
          : "ready_for_review",
      extractionKind: "packing_list",
      invoice: emptyInvoiceResult(),
      packingList: parsed.packingList,
      warnings: parsed.warnings,
      errors: parsed.errors,
      missingFields: parsed.missingFields,
      rawTextExcerpt: parsed.rawTextExcerpt,
    };
  }

  if (format === "pdf") {
    const parsed = await extractPackingListFromPdf(input.buffer);
    if (parsed.unsupported) {
      return {
        provider: "local_deterministic",
        format,
        status: "unsupported",
        extractionKind: "packing_list",
        invoice: emptyInvoiceResult(),
        packingList: parsed.packingList,
        warnings: parsed.warnings,
        errors: parsed.errors,
        missingFields: parsed.missingFields,
        rawTextExcerpt: parsed.rawTextExcerpt,
      };
    }

    return {
      provider: "local_deterministic",
      format,
      status:
        parsed.errors.length > 0 && parsed.packingList.lines.length === 0
          ? "failed"
          : "ready_for_review",
      extractionKind: "packing_list",
      invoice: emptyInvoiceResult(),
      packingList: parsed.packingList,
      warnings: parsed.warnings,
      errors: parsed.errors,
      missingFields: parsed.missingFields,
      rawTextExcerpt: parsed.rawTextExcerpt,
    };
  }

  return unsupportedResult(
    format,
    `File format "${format}" is not supported by local deterministic extraction`,
    "format_unsupported",
    "packing_list",
  );
}

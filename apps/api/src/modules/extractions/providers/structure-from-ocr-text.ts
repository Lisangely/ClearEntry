import path from "node:path";
import {
  browserOcrPageSchema,
  emptyPackingList,
  emptyTransportDocument,
  packingRequiredMissing,
  type ExtractionFormat,
} from "@clearentry/shared";
import type { z } from "zod";
import { env } from "../../../config";
import type { OcrTextSegment, PageTextMethod } from "../ocr/types";
import { extractInvoiceFromPdfText } from "../parsers/pdf-invoice";
import { extractPackingListFromPdfText } from "../parsers/pdf-packing-list";
import { shouldUseCustomsProductListExtraction } from "../parsers/extract-customs-product-list";
import { extractTransportFromText } from "../parsers/transport-document";
import { recoverMissingScheduleRows } from "../parsers/missing-schedule-rows";
import { recoverMissingProductCells } from "../parsers/product-cell-recovery";
import { recognizeProductTable } from "../parsers/table-recognize";
import type { ExtractionProviderResult } from "./types";
import { emptyInvoiceResult } from "./types";

type BrowserOcrPage = z.infer<typeof browserOcrPageSchema>;

function detectFormat(
  originalFilename: string,
  format?: ExtractionFormat,
): ExtractionFormat {
  if (format) return format;
  const extension = path.extname(originalFilename).replace(".", "").toLowerCase();
  if (extension === "pdf") return "pdf";
  if (extension === "png" || extension === "jpg" || extension === "jpeg") {
    return "image";
  }
  return "unknown";
}

function kindFor(documentType: string) {
  if (documentType === "packing_list") return "packing_list" as const;
  if (documentType === "customs_product_list") return "customs_product_list" as const;
  if (documentType === "bill_of_lading") return "bill_of_lading" as const;
  if (documentType === "air_waybill") return "air_waybill" as const;
  return "commercial_invoice" as const;
}

function emptyForKind(kind: ReturnType<typeof kindFor>) {
  return {
    invoice: emptyInvoiceResult(),
    packingList:
      kind === "packing_list" || kind === "customs_product_list"
        ? emptyPackingList()
        : null,
    transport:
      kind === "bill_of_lading" || kind === "air_waybill"
        ? emptyTransportDocument()
        : null,
  };
}

function mapBrowserSegments(
  page: BrowserOcrPage,
): OcrTextSegment[] {
  if (!page.segments?.length) return [];
  return page.segments.map((segment, index) => ({
    text: segment.text,
    pageNumber: page.pageNumber,
    bbox: segment.bbox
      ? {
          x: segment.bbox.x,
          y: segment.bbox.y,
          width: segment.bbox.width,
          height: segment.bbox.height,
        }
      : null,
    bboxPixels: null,
    confidence: segment.confidence ?? null,
    readingOrder: segment.readingOrder ?? index,
    extractionMethod: "local_ocr" as PageTextMethod,
    level: "line",
  }));
}

export function mapBrowserOcrPagesToProviderPages(
  pages: BrowserOcrPage[],
): NonNullable<ExtractionProviderResult["ocrPages"]> {
  const now = new Date().toISOString();
  return pages.map((page) => {
    const segments = mapBrowserSegments(page);
    return {
      pageNumber: page.pageNumber,
      method: "local_ocr" as const,
      text: page.text,
      status:
        page.status === "completed"
          ? page.text.trim()
            ? "completed"
            : "failed"
          : page.status,
      warnings:
        page.status === "skipped"
          ? ["Browser OCR skipped this page."]
          : page.status === "failed"
            ? ["Browser OCR failed on this page."]
            : [],
      processedAt: now,
      pageWidth: page.pageWidth ?? null,
      pageHeight: page.pageHeight ?? null,
      meanConfidence: page.meanConfidence ?? null,
      hasSpatialData: segments.some((segment) => segment.bbox != null),
      segments,
      preprocessApplied: [],
    };
  });
}

function combinePageText(pages: BrowserOcrPage[]): string {
  return [...pages]
    .sort((left, right) => left.pageNumber - right.pageNumber)
    .filter((page) => page.status === "completed" && page.text.trim())
    .map((page) => page.text.trim())
    .join("\n\n");
}

function enrichLiquidationHeaderFields(input: {
  text: string;
  filename?: string | null;
}) {
  const filename = (input.filename ?? "").replace(/[_-]+/g, " ");
  const text = input.text;
  const shipmentReference =
    filename.match(/liquidation[\w\s,]{0,40}/i)?.[0]?.trim() ??
    text.match(/\bLiquidation\b[\w\s,]{0,40}/i)?.[0]?.trim() ??
    null;
  const packingListNumber =
    filename.match(
      /\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s*\d{2,4}(?:\s*(?:-|to|–)\s*(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s*\d{2,4})?)/i,
    )?.[1]?.trim() ?? null;
  // Liquidation schedules rarely print Supplier/Consignee; surface schedule identity instead.
  const supplier = shipmentReference
    ? shipmentReference.replace(/\s+/g, " ").trim()
    : /liquidation/i.test(filename)
      ? "Liquidation schedule"
      : null;
  const consignee = /export/i.test(filename) || /export/i.test(text)
    ? "Export"
    : null;
  return {
    shipmentReference: shipmentReference
      ? shipmentReference.replace(/\s+/g, " ").trim()
      : packingListNumber,
    packingListNumber,
    supplier,
    consignee,
  };
}

function extractCustomsProductListFromText(
  combinedText: string,
  documentId?: string | null,
  originalFilename?: string | null,
) {
  const warnings = [] as ExtractionProviderResult["warnings"];
  const errors = [] as ExtractionProviderResult["errors"];
  const table = recognizeProductTable({
    text: combinedText,
    documentId,
    extractionMethod: "local_ocr",
    mode: "packing_list",
  });
  let lines = table.lines.map((line, index) => ({
    ...line,
    lineKey: `line-${index + 1}`,
    productName: line.productName ?? line.description,
    unitOfMeasure: null as string | null,
    unitPrice: null as number | null,
  }));
  warnings.push(...table.warnings);
  errors.push(...table.errors);

  // Second-pass cell recovery from row sourceText (qty/COO/HTS/Ext.Bid).
  const cellRecovery = recoverMissingProductCells({
    lines,
    rowTexts: lines.map(
      (line) => line.sources?.description?.sourceText ?? line.description,
    ),
  });
  lines = cellRecovery.lines;
  warnings.push(...cellRecovery.warnings);

  // Catalog / money-token missing-row detection + incomplete seeds.
  const scheduleRecovery = recoverMissingScheduleRows({
    text: combinedText,
    lines,
    seedIncompleteRows: true,
  });
  lines = scheduleRecovery.lines.map((line, index) => ({
    ...line,
    lineKey: line.lineKey?.startsWith("missing-")
      ? line.lineKey
      : `line-${index + 1}`,
  }));
  warnings.push(...scheduleRecovery.warnings);

  warnings.push({
    code: "browser_ocr_customs_text_path",
    message:
      "Structured customs product rows from browser OCR text (no server raster OCR).",
    severity: "warning",
  });

  if (
    process.env.CLEARENTRY_OCR_DIAG === "1" ||
    process.env.NODE_ENV === "development"
  ) {
    warnings.push({
      code: "ocr_diag_schedule_summary",
      message: `OCR diag: rows=${lines.length}, moneyTokens≈${scheduleRecovery.moneyTokenCount}, seeded=${scheduleRecovery.seededCount}, missingCatalog=[${scheduleRecovery.missingCatalogNames.join(", ")}]`,
      severity: "warning",
    });
  }

  const header = enrichLiquidationHeaderFields({
    text: combinedText,
    filename: originalFilename,
  });
  const packingList = {
    ...emptyPackingList(),
    packingListNumber: header.packingListNumber,
    supplier: header.supplier,
    consignee: header.consignee,
    shipmentReference: header.shipmentReference,
    lines,
    fieldStatuses: {},
  };
  if (lines.length === 0) {
    errors.push({
      code: "table_not_detected",
      message:
        "No product rows were detected on this customs product list / schedule.",
    });
  }
  return {
    packingList,
    warnings,
    errors,
    missingFields: packingRequiredMissing(packingList).filter(
      (field) =>
        !field.startsWith("supplier") && !field.startsWith("consignee"),
    ),
  };
}

export interface StructureFromOcrTextInput {
  combinedText: string;
  documentType: string;
  originalFilename: string;
  documentId?: string;
  ocrPages?: BrowserOcrPage[];
  format?: ExtractionFormat;
}

export function structureFromOcrText(
  input: StructureFromOcrTextInput,
): ExtractionProviderResult {
  const format = detectFormat(input.originalFilename, input.format);
  const kind = kindFor(input.documentType);
  const empty = emptyForKind(kind);
  const combinedText = input.combinedText.trim();
  const ocrPages = input.ocrPages
    ? mapBrowserOcrPagesToProviderPages(input.ocrPages)
    : [];

  if (!combinedText) {
    return {
      provider: "browser_ocr",
      format,
      status: "failed",
      extractionKind: kind,
      ...empty,
      warnings: [],
      errors: [
        {
          code: "browser_ocr_no_text",
          message: "Browser OCR did not supply usable text for structuring.",
        },
      ],
      missingFields: [],
      rawTextExcerpt: null,
      modelId: `browser-ocr:${env.ocrLanguage}`,
      textExtractionMethod: "local_ocr",
      ocrPages,
    };
  }

  const segments: OcrTextSegment[] = ocrPages.flatMap(
    (page) => page.segments ?? [],
  );
  const parseOptions = {
    documentId: input.documentId ?? null,
    segments,
    extractionMethod: "local_ocr",
  };
  const methodWarning = {
    code: "extraction_method",
    message: "Text source: browser_ocr",
  };
  const ocrWarnings = [methodWarning];

  if (kind === "bill_of_lading" || kind === "air_waybill") {
    const parsed = extractTransportFromText(combinedText, kind, parseOptions);
    return {
      provider: "browser_ocr",
      format,
      status: parsed.errors.length > 0 ? "failed" : "ready_for_review",
      extractionKind: kind,
      invoice: emptyInvoiceResult(),
      packingList: null,
      transport: parsed.transport,
      warnings: [...ocrWarnings, ...parsed.warnings],
      errors: parsed.errors,
      missingFields: parsed.missingFields,
      rawTextExcerpt: combinedText.slice(0, 4000),
      modelId: `browser-ocr:${env.ocrLanguage}`,
      textExtractionMethod: "local_ocr",
      ocrPages,
    };
  }

  const useCustomsSchedule = shouldUseCustomsProductListExtraction({
    documentType: input.documentType,
    text: combinedText,
    filename: input.originalFilename,
  });
  const liquidationStyleUpload =
    /liquidation|customs.?product|product.?schedule/i.test(
      input.originalFilename ?? "",
    );

  // Commercial invoice uploads of TD Synnex / bid-export PDFs must keep the
  // invoice extraction shape — Invoice Review only reads invoice.lines. Prefer
  // packing-column invoice parsers first; fall back to customs for Liquidation
  // filenames or when invoice lines stay empty.
  if (kind === "commercial_invoice" && useCustomsSchedule) {
    if (!liquidationStyleUpload) {
      const invoiceParsed = extractInvoiceFromPdfText(
        combinedText,
        parseOptions,
      );
      if (invoiceParsed.invoice.lines.length > 0) {
        const hasHeaderSignal = Boolean(
          invoiceParsed.invoice.invoiceNumber ||
            invoiceParsed.invoice.supplier ||
            invoiceParsed.invoice.consignee ||
            invoiceParsed.invoice.invoiceTotal != null ||
            invoiceParsed.invoice.purchaseOrderReference,
        );
        const blockingErrors = invoiceParsed.errors.filter(
          (issue) =>
            issue.code !== "table_not_detected" ||
            (!hasHeaderSignal && invoiceParsed.invoice.lines.length === 0),
        );
        return {
          provider: "browser_ocr",
          format,
          status:
            blockingErrors.length > 0 &&
            invoiceParsed.invoice.lines.length === 0
              ? "failed"
              : "ready_for_review",
          extractionKind: "commercial_invoice",
          invoice: invoiceParsed.invoice,
          packingList: null,
          transport: null,
          warnings: [
            ...ocrWarnings,
            {
              code: "packing_columns_on_invoice",
              message:
                "Packing / bid-export columns detected on commercial_invoice upload — product rows kept on Invoice Review.",
              severity: "warning" as const,
            },
            ...invoiceParsed.warnings,
            ...invoiceParsed.errors
              .filter((issue) => !blockingErrors.includes(issue))
              .map((issue) => ({ ...issue, severity: "warning" as const })),
          ],
          errors: blockingErrors,
          missingFields: invoiceParsed.missingFields,
          rawTextExcerpt: combinedText.slice(0, 4000),
          modelId: `browser-ocr:${env.ocrLanguage}`,
          textExtractionMethod: "local_ocr",
          ocrPages,
        };
      }
    }

    const customs = extractCustomsProductListFromText(
      combinedText,
      input.documentId,
      input.originalFilename,
    );
    const tableMisses = customs.errors.filter(
      (issue) => issue.code === "table_not_detected",
    );
    const blockingErrors = customs.errors.filter(
      (issue) => issue.code !== "table_not_detected",
    );
    return {
      provider: "browser_ocr",
      format,
      status: "ready_for_review",
      extractionKind: "customs_product_list",
      invoice: emptyInvoiceResult(),
      packingList: customs.packingList,
      transport: null,
      warnings: [
        ...ocrWarnings,
        {
          code: "detected_customs_product_list",
          message:
            "Liquidation / product schedule detected from commercial_invoice upload — using customs product list extraction.",
          severity: "warning" as const,
        },
        ...customs.warnings,
        ...tableMisses.map((issue) => ({
          ...issue,
          severity: "warning" as const,
          message:
            customs.packingList.lines.length === 0
              ? `${issue.message} Open Review to enter product rows manually.`
              : issue.message,
        })),
        ...blockingErrors.map((issue) => ({
          ...issue,
          severity: "warning" as const,
        })),
      ],
      errors: [],
      missingFields: customs.missingFields,
      rawTextExcerpt: combinedText.slice(0, 4000),
      modelId: `browser-ocr:${env.ocrLanguage}`,
      textExtractionMethod: "local_ocr",
      ocrPages,
    };
  }

  if (kind === "packing_list" || kind === "customs_product_list") {
    if (useCustomsSchedule) {
      const customs = extractCustomsProductListFromText(
        combinedText,
        input.documentId,
        input.originalFilename,
      );
      // Browser OCR always opens Review when any text exists — table misses are
      // recoverable manually. Hard-fail only when OCR produced no usable text.
      const tableMisses = customs.errors.filter(
        (issue) => issue.code === "table_not_detected",
      );
      const blockingErrors = customs.errors.filter(
        (issue) => issue.code !== "table_not_detected",
      );
      return {
        provider: "browser_ocr",
        format,
        status: "ready_for_review",
        extractionKind: "customs_product_list",
        invoice: emptyInvoiceResult(),
        packingList: customs.packingList,
        transport: null,
        warnings: [
          ...ocrWarnings,
          {
            code: "detected_customs_product_list",
            message:
              "Document treated as Customs Product List / Product Schedule (not a Packing List).",
            severity: "warning" as const,
          },
          ...customs.warnings,
          ...tableMisses.map((issue) => ({
            ...issue,
            severity: "warning" as const,
            message:
              customs.packingList.lines.length === 0
                ? `${issue.message} Open Review to enter product rows manually.`
                : issue.message,
          })),
          ...blockingErrors.map((issue) => ({
            ...issue,
            severity: "warning" as const,
          })),
        ],
        errors: [],
        missingFields: customs.missingFields,
        rawTextExcerpt: combinedText.slice(0, 4000),
        modelId: `browser-ocr:${env.ocrLanguage}`,
        textExtractionMethod: "local_ocr",
        ocrPages,
      };
    }

    const parsed = extractPackingListFromPdfText(combinedText, parseOptions);
    const tableMisses = parsed.errors.filter(
      (issue) => issue.code === "table_not_detected",
    );
    const blockingErrors = parsed.errors.filter(
      (issue) => issue.code !== "table_not_detected",
    );
    return {
      provider: "browser_ocr",
      format,
      status: "ready_for_review",
      extractionKind: "packing_list",
      invoice: emptyInvoiceResult(),
      packingList: parsed.packingList,
      transport: null,
      warnings: [
        ...ocrWarnings,
        ...parsed.warnings,
        ...tableMisses.map((issue) => ({
          ...issue,
          severity: "warning" as const,
          message:
            parsed.packingList.lines.length === 0
              ? `${issue.message} Open Review to enter product rows manually.`
              : issue.message,
        })),
        ...blockingErrors.map((issue) => ({
          ...issue,
          severity: "warning" as const,
        })),
      ],
      errors: [],
      missingFields: parsed.missingFields,
      rawTextExcerpt: combinedText.slice(0, 4000),
      modelId: `browser-ocr:${env.ocrLanguage}`,
      textExtractionMethod: "local_ocr",
      ocrPages,
    };
  }

  const invoiceParsed = extractInvoiceFromPdfText(combinedText, parseOptions);
  const hasHeaderSignal = Boolean(
    invoiceParsed.invoice.invoiceNumber ||
      invoiceParsed.invoice.supplier ||
      invoiceParsed.invoice.consignee ||
      invoiceParsed.invoice.invoiceTotal != null ||
      invoiceParsed.invoice.purchaseOrderReference,
  );
  const blockingErrors = invoiceParsed.errors.filter(
    (issue) =>
      issue.code !== "table_not_detected" ||
      (!hasHeaderSignal && invoiceParsed.invoice.lines.length === 0),
  );
  return {
    provider: "browser_ocr",
    format,
    status:
      blockingErrors.length > 0 && invoiceParsed.invoice.lines.length === 0
        ? "failed"
        : "ready_for_review",
    extractionKind: "commercial_invoice",
    invoice: invoiceParsed.invoice,
    packingList: null,
    transport: null,
    warnings: [
      ...ocrWarnings,
      ...invoiceParsed.warnings,
      ...invoiceParsed.errors
        .filter((issue) => !blockingErrors.includes(issue))
        .map((issue) => ({ ...issue, severity: "warning" as const })),
    ],
    errors: blockingErrors,
    missingFields: invoiceParsed.missingFields,
    rawTextExcerpt: combinedText.slice(0, 4000),
    modelId: `browser-ocr:${env.ocrLanguage}`,
    textExtractionMethod: "local_ocr",
    ocrPages,
  };
}

export function combineBrowserOcrText(pages: BrowserOcrPage[]): string {
  return combinePageText(pages);
}
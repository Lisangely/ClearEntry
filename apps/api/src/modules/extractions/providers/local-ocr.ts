import path from "node:path";
import {
  emptyPackingList,
  emptyTransportDocument,
  type ExtractionFormat,
  type ExtractionKind,
} from "@clearentry/shared";
import { env } from "../../../config";
import { runLocalPdfOcrPipeline } from "../ocr/local-ocr-pipeline";
import type { OcrTextSegment } from "../ocr/types";
import {
  createTesseractOcr,
  type LocalOcrEngine,
} from "../ocr/tesseract-ocr";
import { extractInvoiceFromPdfText } from "../parsers/pdf-invoice";
import { extractPackingListFromPdfText } from "../parsers/pdf-packing-list";
import {
  extractCustomsProductListFromDocument,
  shouldUseCustomsProductListExtraction,
} from "../parsers/extract-customs-product-list";
import { extractTransportFromText } from "../parsers/transport-document";
import type {
  ExtractionProvider,
  ExtractionProviderInput,
  ExtractionProviderResult,
} from "./types";
import { emptyInvoiceResult } from "./types";

function detectFormat(
  originalFilename: string,
  mimeType: string,
): ExtractionFormat {
  const extension = path.extname(originalFilename).replace(".", "").toLowerCase();
  if (extension === "pdf" || mimeType === "application/pdf") return "pdf";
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

function kindFor(documentType: string): ExtractionKind {
  if (documentType === "packing_list") return "packing_list";
  if (documentType === "customs_product_list") return "customs_product_list";
  if (documentType === "bill_of_lading") return "bill_of_lading";
  if (documentType === "air_waybill") return "air_waybill";
  return "commercial_invoice";
}

function emptyForKind(kind: ExtractionKind) {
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

/**
 * Local OCR extraction provider (Tesseract). Compatible result shape with AI providers.
 */
export function createLocalOcrProvider(options?: {
  engine?: LocalOcrEngine;
}): ExtractionProvider {
  return {
    id: "local_ocr",

    async extract(
      input: ExtractionProviderInput,
    ): Promise<ExtractionProviderResult> {
      const format = detectFormat(input.originalFilename, input.mimeType);
      const kind = kindFor(input.documentType);
      const empty = emptyForKind(kind);

      if (!env.ocrEnabled) {
        return {
          provider: "local_ocr",
          format,
          status: "unsupported",
          extractionKind: kind,
          ...empty,
          warnings: [],
          errors: [
            {
              code: "ocr_disabled",
              message: "Local OCR is disabled (OCR_ENABLED=false).",
            },
          ],
          missingFields: [],
          rawTextExcerpt: null,
        };
      }

      if (format !== "pdf" && format !== "image") {
        return {
          provider: "local_ocr",
          format,
          status: "unsupported",
          extractionKind: kind,
          ...empty,
          warnings: [],
          errors: [
            {
              code: "ocr_format_unsupported",
              message: "Local OCR supports PDF and image documents only.",
            },
          ],
          missingFields: [],
          rawTextExcerpt: null,
        };
      }

      let combinedText = "";
      let extractionMethod: "pdf_text" | "local_ocr" | "mixed" = "local_ocr";
      const pipelineWarnings: string[] = [];
      let ocrPages: ExtractionProviderResult["ocrPages"] = [];

      if (format === "pdf") {
        const { resolveOcrRuntimePolicy } = await import(
          "../ocr/ocr-runtime-policy"
        );
        const policy = resolveOcrRuntimePolicy();
        // Free: embedded PDF text only — raster OCR OOM-kills 512Mi.
        const allowRaster =
          policy.allowRasterOcr || Boolean(options?.engine);
        const pipelineOptions = {
          dpi: policy.dpi,
          maxPages: policy.maxPages,
          maxEdgePx: policy.maxEdgePx,
          language: env.ocrLanguage,
          ocrEnabled: allowRaster,
          engine: options?.engine,
          variantFallback: policy.variantFallback,
          singlePass: policy.singlePass,
          textOnly: policy.textOnly,
          pageTimeoutMs: policy.pageTimeoutMs,
          yieldMs: policy.yieldMs,
          preprocess: {
            enabled: allowRaster ? env.ocrPreprocessEnabled : false,
            threshold: env.ocrPreprocessThreshold,
            upscaleMinWidth: policy.upscaleMinWidth,
          },
        };
        const pipeline = await runLocalPdfOcrPipeline(
          input.buffer,
          pipelineOptions,
        );
        combinedText = pipeline.combinedText;
        extractionMethod = pipeline.extractionMethod;
        pipelineWarnings.push(...pipeline.warnings, ...pipeline.errors);
        if (!allowRaster) {
          pipelineWarnings.push(
            "OCR safe mode: embedded PDF text only (raster OCR disabled on Free).",
          );
        }
        ocrPages = pipeline.pages;
      } else {
        const { resolveOcrRuntimePolicy } = await import(
          "../ocr/ocr-runtime-policy"
        );
        const policy = resolveOcrRuntimePolicy();
        const allowRaster =
          policy.allowRasterOcr || Boolean(options?.engine);
        if (!allowRaster) {
          pipelineWarnings.push(
            "OCR safe mode: image OCR disabled on Free (would OOM).",
          );
          combinedText = "";
          ocrPages = [
            {
              pageNumber: 1,
              method: "skipped",
              text: "",
              status: "skipped",
              warnings: [
                "Raster OCR disabled on this host; image was not processed.",
              ],
              processedAt: new Date().toISOString(),
              pageWidth: null,
              pageHeight: null,
              meanConfidence: null,
              hasSpatialData: false,
              segments: [],
              preprocessApplied: [],
            },
          ];
        } else {
          const engine =
            options?.engine ?? createTesseractOcr({ language: env.ocrLanguage });
          try {
            const { preprocessOcrImage } = await import(
              "../ocr/image-preprocess"
            );
            const preprocessed = await preprocessOcrImage(input.buffer, {
              enabled: env.ocrPreprocessEnabled,
              grayscale: true,
              contrast: true,
              threshold: env.ocrPreprocessThreshold,
              upscaleMinWidth: env.ocrUpscaleMinWidth,
              adaptive: true,
            });
            const recognized = await engine.recognize(preprocessed.buffer);
            combinedText = recognized.text.trim();
            ocrPages = [
              {
                pageNumber: 1,
                method: "local_ocr",
                text: combinedText,
                status: combinedText ? "completed" : "failed",
                warnings: combinedText
                  ? recognized.hasSpatialData
                    ? []
                    : [
                        "OCR engine did not supply reliable spatial metadata for this image.",
                      ]
                  : ["OCR returned no text."],
                processedAt: new Date().toISOString(),
                pageWidth: preprocessed.width,
                pageHeight: preprocessed.height,
                meanConfidence: recognized.confidence,
                hasSpatialData: recognized.hasSpatialData,
                segments: recognized.segments.map((segment, index) => ({
                  ...segment,
                  pageNumber: 1,
                  extractionMethod: "local_ocr",
                  readingOrder: segment.readingOrder ?? index,
                })),
                preprocessApplied: preprocessed.applied,
              },
            ];
          } finally {
            if (!options?.engine) {
              await engine.terminate().catch(() => undefined);
            }
          }
        }
      }

      if (!combinedText) {
        const { isOcrConstrainedRuntime } = await import(
          "../ocr/ocr-runtime-policy"
        );
        const freeSafe = isOcrConstrainedRuntime();
        return {
          provider: "local_ocr",
          format,
          status: "failed",
          extractionKind: kind,
          ...empty,
          warnings: pipelineWarnings.map((message) => ({
            code: "ocr_warning",
            message,
          })),
          errors: [
            {
              code: freeSafe ? "ocr_disabled_free_scanned_pdf" : "ocr_no_text",
              message: freeSafe
                ? "Free plan: scanned PDFs without an embedded text layer cannot be OCR'd (memory limit). Upload a text-based PDF or use a larger plan."
                : "OCR/PDF text extraction produced no usable text.",
            },
          ],
          missingFields: [],
          rawTextExcerpt: null,
          modelId: `tesseract:${env.ocrLanguage}`,
          textExtractionMethod: extractionMethod,
          ocrPages,
        };
      }

      const methodWarning = {
        code: "extraction_method",
        message: `Text source: ${extractionMethod}`,
      };
      const ocrWarnings = [
        methodWarning,
        ...pipelineWarnings.map((message) => ({
          code: "ocr_warning",
          message,
        })),
      ];

      const segments = (ocrPages ?? []).flatMap(
        (page) => (page.segments ?? []) as OcrTextSegment[],
      );
      const parseOptions = {
        documentId: input.documentId ?? null,
        segments,
        extractionMethod:
          extractionMethod === "pdf_text" ? "pdf_text" : "local_ocr",
      };

      if (kind === "bill_of_lading" || kind === "air_waybill") {
        const parsed = extractTransportFromText(combinedText, kind, parseOptions);
        return {
          provider: "local_ocr",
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
          modelId: `tesseract:${env.ocrLanguage}`,
          textExtractionMethod: extractionMethod,
          ocrPages,
        };
      }

      const useCustoms = shouldUseCustomsProductListExtraction({
        documentType: input.documentType,
        text: combinedText,
        filename: input.originalFilename,
      });
      const liquidationStyleUpload =
        /liquidation|customs.?product|product.?schedule/i.test(
          input.originalFilename ?? "",
        );

      // Mislabeled commercial_invoice + packing columns: keep invoice shape so
      // Invoice Review can show product lines. Liquidation filenames still use
      // the customs schedule path (missing-row recovery).
      if (kind === "commercial_invoice" && useCustoms) {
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
              provider: "local_ocr",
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
                  .map((issue) => ({
                    ...issue,
                    severity: "warning" as const,
                  })),
              ],
              errors: blockingErrors,
              missingFields: invoiceParsed.missingFields,
              rawTextExcerpt: combinedText.slice(0, 4000),
              modelId: `tesseract:${env.ocrLanguage}`,
              textExtractionMethod: extractionMethod,
              ocrPages,
            };
          }
        }

        const customs = await extractCustomsProductListFromDocument({
          buffer: input.buffer,
          format: format === "image" ? "image" : "pdf",
          documentId: input.documentId,
          engine: options?.engine,
          pageTextHint: combinedText,
        });
        const blockingErrors = customs.errors.filter(
          (issue) =>
            issue.code !== "table_not_detected" ||
            customs.packingList.lines.length === 0,
        );
        return {
          provider: "local_ocr",
          format,
          status:
            blockingErrors.length > 0 && customs.packingList.lines.length === 0
              ? "failed"
              : "ready_for_review",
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
            ...customs.errors
              .filter((issue) => !blockingErrors.includes(issue))
              .map((issue) => ({ ...issue, severity: "warning" as const })),
          ],
          errors: blockingErrors,
          missingFields: customs.missingFields,
          rawTextExcerpt:
            customs.rawTextExcerpt ?? combinedText.slice(0, 4000),
          modelId: `tesseract:${env.ocrLanguage}`,
          textExtractionMethod: extractionMethod,
          ocrPages,
        };
      }

      if (kind === "packing_list" || kind === "customs_product_list") {
        if (useCustoms) {
          const customs = await extractCustomsProductListFromDocument({
            buffer: input.buffer,
            format: format === "image" ? "image" : "pdf",
            documentId: input.documentId,
            engine: options?.engine,
            pageTextHint: combinedText,
          });
          const blockingErrors = customs.errors.filter(
            (issue) =>
              issue.code !== "table_not_detected" ||
              customs.packingList.lines.length === 0,
          );
          return {
            provider: "local_ocr",
            format,
            status:
              blockingErrors.length > 0 && customs.packingList.lines.length === 0
                ? "failed"
                : "ready_for_review",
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
              ...customs.errors
                .filter((issue) => !blockingErrors.includes(issue))
                .map((issue) => ({ ...issue, severity: "warning" as const })),
            ],
            errors: blockingErrors,
            missingFields: customs.missingFields,
            rawTextExcerpt:
              customs.rawTextExcerpt ?? combinedText.slice(0, 4000),
            modelId: `tesseract:${env.ocrLanguage}`,
            textExtractionMethod: extractionMethod,
            ocrPages,
          };
        }

        const parsed = extractPackingListFromPdfText(combinedText, parseOptions);
        const hasHeaderSignal = Boolean(
          parsed.packingList.packingListNumber ||
            parsed.packingList.supplier ||
            parsed.packingList.consignee,
        );
        const blockingErrors = parsed.errors.filter(
          (issue) =>
            issue.code !== "table_not_detected" ||
            (!hasHeaderSignal && parsed.packingList.lines.length === 0),
        );
        return {
          provider: "local_ocr",
          format,
          status:
            blockingErrors.length > 0 && parsed.packingList.lines.length === 0
              ? "failed"
              : "ready_for_review",
          extractionKind: "packing_list",
          invoice: emptyInvoiceResult(),
          packingList: parsed.packingList,
          transport: null,
          warnings: [
            ...ocrWarnings,
            ...parsed.warnings,
            ...parsed.errors
              .filter((issue) => !blockingErrors.includes(issue))
              .map((issue) => ({ ...issue, severity: "warning" as const })),
          ],
          errors: blockingErrors,
          missingFields: parsed.missingFields,
          rawTextExcerpt: combinedText.slice(0, 4000),
          modelId: `tesseract:${env.ocrLanguage}`,
          textExtractionMethod: extractionMethod,
          ocrPages,
        };
      }

      const invoiceParsed = extractInvoiceFromPdfText(combinedText, parseOptions);
      // OCR text with header fields should still open for review even when the
      // product table cannot be reconstructed automatically.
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
      const reviewWarnings = [
        ...ocrWarnings,
        ...invoiceParsed.warnings,
        ...invoiceParsed.errors
          .filter((issue) => !blockingErrors.includes(issue))
          .map((issue) => ({
            ...issue,
            severity: "warning" as const,
          })),
      ];
      return {
        provider: "local_ocr",
        format,
        status:
          blockingErrors.length > 0 && invoiceParsed.invoice.lines.length === 0
            ? "failed"
            : "ready_for_review",
        extractionKind: "commercial_invoice",
        invoice: invoiceParsed.invoice,
        packingList: null,
        transport: null,
        warnings: reviewWarnings,
        errors: blockingErrors,
        missingFields: invoiceParsed.missingFields,
        rawTextExcerpt: combinedText.slice(0, 4000),
        modelId: `tesseract:${env.ocrLanguage}`,
        textExtractionMethod: extractionMethod,
        ocrPages,
      };
    },
  };
}

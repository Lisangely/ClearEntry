import type {
  ExtractionProvider,
  ExtractionProviderInput,
  ExtractionProviderResult,
} from "./types";
import { emptyInvoiceResult, emptyPackingList } from "./types";
import { preprocessDocument } from "../preprocessing/preprocess-document";
import type { DocumentAIProvider } from "./ai/types";
import { createLocalOcrProvider } from "./local-ocr";
import { env } from "../../../config";
import type { LocalOcrEngine } from "../ocr/tesseract-ocr";
import { detectDocumentModality } from "../detection/detect-document-modality";
import { probePaddleStructureAvailability } from "./paddle-structure";

function toProviderResult(
  result: Awaited<ReturnType<DocumentAIProvider["extractDocument"]>>,
): ExtractionProviderResult {
  return {
    provider: result.provider,
    format: result.format,
    status: result.status,
    extractionKind: result.extractionKind,
    invoice: result.invoice,
    packingList: result.packingList,
    transport: result.transport,
    warnings: result.warnings,
    errors: result.errors,
    missingFields: result.missingFields,
    rawTextExcerpt: result.rawTextExcerpt,
    modelId: result.model ?? null,
    usage: result.usage
      ? (result.usage as unknown as Record<string, unknown>)
      : null,
  };
}

/**
 * Routes extraction:
 * 1. Deterministic parsers for digital PDF/CSV/XLSX when possible.
 * 2. Local OCR for scanned PDFs/images (no paid APIs).
 * 3. Optional Vision AI when explicitly configured.
 */
export function createCompositeExtractionProvider(options: {
  deterministic: ExtractionProvider;
  ai: DocumentAIProvider | null;
  preferAi?: boolean;
  ocrEngine?: LocalOcrEngine;
}): ExtractionProvider {
  const localOcr = createLocalOcrProvider({ engine: options.ocrEngine });

  return {
    id: options.preferAi && options.ai ? options.ai.id : "local_deterministic",

    async extract(
      input: ExtractionProviderInput,
    ): Promise<ExtractionProviderResult> {
      const { resolveOcrRuntimePolicy } = await import(
        "../ocr/ocr-runtime-policy"
      );
      const ocrPolicy = resolveOcrRuntimePolicy();
      const preprocess = await preprocessDocument({
        buffer: input.buffer,
        mimeType: input.mimeType,
        originalFilename: input.originalFilename,
        maxBytes: env.maxUploadBytes,
        maxPages: ocrPolicy.maxPages,
      });

      if (preprocess.status === "corrupted") {
        return {
          provider: "local_deterministic",
          format: preprocess.format,
          status: "failed",
          extractionKind:
            input.documentType === "packing_list"
              ? "packing_list"
              : input.documentType === "customs_product_list"
                ? "customs_product_list"
                : input.documentType === "bill_of_lading"
                  ? "bill_of_lading"
                  : input.documentType === "air_waybill"
                    ? "air_waybill"
                    : "commercial_invoice",
          invoice: emptyInvoiceResult(),
          packingList:
            input.documentType === "packing_list" ||
            input.documentType === "customs_product_list"
              ? emptyPackingList()
              : null,
          warnings: preprocess.warnings.map((message) => ({
            code: "preprocess_warning",
            message,
          })),
          errors: preprocess.errors.map((message) => ({
            code: "preprocess_error",
            message,
          })),
          missingFields: [],
          rawTextExcerpt: null,
        };
      }

      const modality = detectDocumentModality({
        format: preprocess.format,
        hasExtractableText: preprocess.hasExtractableText,
        preprocessStatus: preprocess.status,
        originalFilename: input.originalFilename,
      });
      // Optional Paddle probe (never blocks; documents deferred availability).
      void probePaddleStructureAvailability();

      const isSpreadsheet = modality.modality === "spreadsheet";
      const isDigitalPdf = modality.modality === "digital_pdf";
      const needsLocalOcr =
        modality.needsOcr ||
        modality.route === "local_ocr" ||
        modality.route === "mixed_pdf_ocr";
      const isTransport =
        input.documentType === "bill_of_lading" ||
        input.documentType === "air_waybill";

      // Spreadsheets: deterministic native cells unless AI is explicitly preferred
      // (env-enabled Vision path or injected mock provider in tests).
      if (
        (isSpreadsheet || modality.route === "deterministic_cells") &&
        !options.preferAi
      ) {
        return options.deterministic.extract(input);
      }

      // Digital PDFs (invoice, packing, COO, PO, other): deterministic first.
      if (
        (isDigitalPdf || modality.route === "deterministic_pdf_text") &&
        !options.preferAi &&
        !isTransport
      ) {
        const deterministicResult = await options.deterministic.extract(input);
        if (
          deterministicResult.status === "ready_for_review" ||
          deterministicResult.status === "failed"
        ) {
          return {
            ...deterministicResult,
            warnings: [
              ...deterministicResult.warnings,
              {
                code: "modality_route",
                message: `Adaptive route: ${modality.modality} → ${modality.route} (${modality.reasons.join(", ")})`,
                severity: "warning" as const,
              },
            ],
          };
        }
        // Unsupported digital PDF text → fall through to local OCR.
      }

      // Scanned / mixed PDFs / images / transport docs: local OCR (Tesseract).
      // Mixed PDFs keep usable embedded text per page inside the OCR pipeline.
      // preferAi is decided by the jobs service (env flag or explicit test injection).
      if (needsLocalOcr || isTransport || options.preferAi) {
        const allowAi = Boolean(options.preferAi && options.ai);
        if (!allowAi) {
          const ocrResult = await localOcr.extract(input);
          if (ocrResult.status === "ready_for_review" || !options.ai) {
            return ocrResult;
          }
        }

        if (allowAi) {
          // Prefer AI path still benefits from OCR text in preprocess when available.
          const ocrAssist = needsLocalOcr
            ? await localOcr.extract(input)
            : null;
          if (ocrAssist?.rawTextExcerpt) {
            preprocess.combinedText = ocrAssist.rawTextExcerpt;
            preprocess.hasExtractableText = true;
          }

          const aiResult = await options.ai!.extractDocument({
            ...input,
            preprocess,
            timeoutMs: env.aiExtractionTimeoutMs,
            model: env.aiModel,
          });
          return toProviderResult(aiResult);
        }

        return localOcr.extract(input);
      }

      return options.deterministic.extract(input);
    },
  };
}

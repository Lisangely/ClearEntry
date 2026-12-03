import {
  emptyPackingList,
  emptyTransportDocument,
} from "@clearentry/shared";
import {
  emptyAiMapped,
  extractionKindForDocumentType,
  mapAiInvoice,
  mapAiPacking,
  mapAiTransport,
  parseAiJsonPayload,
} from "./map-ai-result";
import type {
  DocumentAIExtractionResult,
  DocumentAIProvider,
  DocumentAIProviderInput,
} from "./types";
import { emptyInvoiceResult } from "../types";

/**
 * Test-only provider. Reads a JSON fixture from the UTF-8 buffer when the
 * filename ends with `.ai.json`, or from a CLEARENTRY_MOCK_AI_JSON marker in text.
 * Never fabricates commercial document fields.
 */
export function createMockAiProvider(): DocumentAIProvider {
  return {
    id: "mock_ai",

    async extractDocument(
      input: DocumentAIProviderInput,
    ): Promise<DocumentAIExtractionResult> {
      const kind = extractionKindForDocumentType(input.documentType);
      const empty = emptyAiMapped(kind);
      const asText = input.buffer.toString("utf8");

      let payload: unknown = null;
      try {
        if (
          input.originalFilename.toLowerCase().endsWith(".ai.json") ||
          asText.trim().startsWith("{")
        ) {
          payload = parseAiJsonPayload(asText);
        } else if (input.preprocess.combinedText?.includes("CLEARENTRY_MOCK_AI_JSON:")) {
          const raw = input.preprocess.combinedText.split(
            "CLEARENTRY_MOCK_AI_JSON:",
          )[1];
          payload = parseAiJsonPayload(raw ?? "");
        }
      } catch {
        return {
          provider: "mock_ai",
          model: "mock",
          format: input.preprocess.format,
          status: "failed",
          extractionKind: kind,
          invoice: empty.invoice,
          packingList: empty.packingList,
          transport: empty.transport,
          warnings: [],
          errors: [
            {
              code: "ai_invalid_json",
              message: "Mock AI fixture contained invalid JSON.",
            },
          ],
          missingFields: [],
          rawTextExcerpt: null,
        };
      }

      if (payload == null) {
        return {
          provider: "mock_ai",
          model: "mock",
          format: input.preprocess.format,
          status: "failed",
          extractionKind: kind,
          invoice: emptyInvoiceResult(),
          packingList: kind === "packing_list" ? emptyPackingList() : null,
          transport:
            kind === "bill_of_lading" || kind === "air_waybill"
              ? emptyTransportDocument()
              : null,
          warnings: [],
          errors: [
            {
              code: "mock_fixture_missing",
              message:
                "Mock AI provider requires a .ai.json fixture or CLEARENTRY_MOCK_AI_JSON marker.",
            },
          ],
          missingFields: [],
          rawTextExcerpt: null,
        };
      }

      try {
        if (kind === "packing_list") {
          const mapped = mapAiPacking(payload);
          return {
            provider: "mock_ai",
            model: "mock",
            format: input.preprocess.format,
            status: "ready_for_review",
            extractionKind: kind,
            invoice: emptyInvoiceResult(),
            packingList: mapped.packingList,
            transport: null,
            warnings: mapped.warnings,
            errors: [],
            missingFields: mapped.missingFields,
            rawTextExcerpt: null,
            usage: { totalTokens: 0 },
          };
        }
        if (kind === "bill_of_lading" || kind === "air_waybill") {
          const mapped = mapAiTransport(payload);
          return {
            provider: "mock_ai",
            model: "mock",
            format: input.preprocess.format,
            status: "ready_for_review",
            extractionKind: kind,
            invoice: emptyInvoiceResult(),
            packingList: null,
            transport: mapped.transport,
            warnings: mapped.warnings,
            errors: [],
            missingFields: mapped.missingFields,
            rawTextExcerpt: null,
            usage: { totalTokens: 0 },
          };
        }
        const mapped = mapAiInvoice(payload);
        return {
          provider: "mock_ai",
          model: "mock",
          format: input.preprocess.format,
          status: "ready_for_review",
          extractionKind: "commercial_invoice",
          invoice: mapped.invoice,
          packingList: null,
          transport: null,
          warnings: mapped.warnings,
          errors: [],
          missingFields: mapped.missingFields,
          rawTextExcerpt: null,
          usage: { totalTokens: 0 },
        };
      } catch (error) {
        return {
          provider: "mock_ai",
          model: "mock",
          format: input.preprocess.format,
          status: "failed",
          extractionKind: kind,
          invoice: empty.invoice,
          packingList: empty.packingList,
          transport: empty.transport,
          warnings: [],
          errors: [
            {
              code: "ai_invalid_structure",
              message:
                error instanceof Error
                  ? error.message
                  : "Mock AI payload failed schema validation",
            },
          ],
          missingFields: [],
          rawTextExcerpt: null,
        };
      }
    },
  };
}

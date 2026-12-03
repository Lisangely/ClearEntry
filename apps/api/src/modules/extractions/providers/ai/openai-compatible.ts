import {
  emptyPackingList,
  emptyTransportDocument,
} from "@clearentry/shared";
import { systemPromptForDocumentType } from "./prompts";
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

export interface OpenAiCompatibleConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

function failed(
  input: DocumentAIProviderInput,
  message: string,
  code: string,
): DocumentAIExtractionResult {
  const kind = extractionKindForDocumentType(input.documentType);
  const empty = emptyAiMapped(kind);
  return {
    provider: "openai_compatible",
    model: input.model,
    format: input.preprocess.format,
    status: "failed",
    extractionKind: kind,
    invoice: empty.invoice,
    packingList: empty.packingList,
    transport: empty.transport,
    warnings: [],
    errors: [{ code, message }],
    missingFields: [],
    rawTextExcerpt: input.preprocess.combinedText?.slice(0, 2000) ?? null,
  };
}

function buildUserContent(input: DocumentAIProviderInput) {
  const parts: Array<Record<string, unknown>> = [];
  const textPages = input.preprocess.pages
    .filter((page) => page.textExcerpt)
    .map((page) => `--- Page ${page.pageNumber} ---\n${page.textExcerpt}`)
    .join("\n\n");

  parts.push({
    type: "text",
    text: [
      `Document type: ${input.documentType}`,
      `Filename: ${input.originalFilename}`,
      `MIME: ${input.mimeType}`,
      textPages
        ? `Extractable text:\n${textPages}`
        : "No extractable digital text was found. Use the attached image/document content if present.",
    ].join("\n"),
  });

  if (input.preprocess.format === "image") {
    const mediaType =
      input.mimeType === "image/png" ? "image/png" : "image/jpeg";
    parts.push({
      type: "image_url",
      image_url: {
        url: `data:${mediaType};base64,${input.buffer.toString("base64")}`,
      },
    });
  }

  return parts;
}

export function createOpenAiCompatibleProvider(
  config: OpenAiCompatibleConfig,
): DocumentAIProvider {
  return {
    id: "openai_compatible",

    async extractDocument(
      input: DocumentAIProviderInput,
    ): Promise<DocumentAIExtractionResult> {
      if (!config.apiKey) {
        return failed(
          input,
          "AI extraction is not configured. Set AI_API_KEY and AI_EXTRACTION_ENABLED=true.",
          "ai_not_configured",
        );
      }

      const kind = extractionKindForDocumentType(input.documentType);
      if (
        kind !== "commercial_invoice" &&
        kind !== "packing_list" &&
        kind !== "bill_of_lading" &&
        kind !== "air_waybill"
      ) {
        return {
          provider: "openai_compatible",
          model: config.model,
          format: input.preprocess.format,
          status: "unsupported",
          extractionKind: kind,
          invoice: emptyInvoiceResult(),
          packingList: null,
          transport: null,
          warnings: [],
          errors: [
            {
              code: "document_type_unsupported",
              message: `AI extraction does not yet support document type: ${input.documentType}`,
            },
          ],
          missingFields: [],
          rawTextExcerpt: null,
        };
      }

      if (
        input.preprocess.format === "pdf" &&
        !input.preprocess.hasExtractableText &&
        !(input.preprocess.combinedText && input.preprocess.combinedText.trim())
      ) {
        return failed(
          input,
          "Scanned PDF pages require local OCR rendering before vision extraction. Enable OCR_ENABLED or upload a JPG/PNG scan.",
          "scanned_pdf_ocr_unavailable",
        );
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), input.timeoutMs);

      try {
        const response = await fetch(
          `${config.baseUrl.replace(/\/$/, "")}/chat/completions`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${config.apiKey}`,
              "Content-Type": "application/json",
            },
            signal: controller.signal,
            body: JSON.stringify({
              model: input.model || config.model,
              temperature: 0,
              response_format: { type: "json_object" },
              messages: [
                {
                  role: "system",
                  content: systemPromptForDocumentType(input.documentType),
                },
                {
                  role: "user",
                  content: buildUserContent(input),
                },
              ],
            }),
          },
        );

        if (!response.ok) {
          const body = await response.text().catch(() => "");
          return failed(
            input,
            `AI provider returned HTTP ${response.status}${body ? `: ${body.slice(0, 300)}` : ""}`,
            "ai_provider_error",
          );
        }

        const json = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: {
            prompt_tokens?: number;
            completion_tokens?: number;
            total_tokens?: number;
          };
          model?: string;
        };

        const content = json.choices?.[0]?.message?.content;
        if (!content) {
          return failed(
            input,
            "AI provider returned an empty response.",
            "ai_empty_response",
          );
        }

        let payload: unknown;
        try {
          payload = parseAiJsonPayload(content);
        } catch {
          return failed(
            input,
            "AI provider returned invalid JSON.",
            "ai_invalid_json",
          );
        }

        const usage = json.usage
          ? {
              promptTokens: json.usage.prompt_tokens,
              completionTokens: json.usage.completion_tokens,
              totalTokens: json.usage.total_tokens,
            }
          : null;

        if (kind === "packing_list") {
          const mapped = mapAiPacking(payload);
          return {
            provider: "openai_compatible",
            model: json.model ?? config.model,
            format: input.preprocess.format,
            status: "ready_for_review",
            extractionKind: kind,
            invoice: emptyInvoiceResult(),
            packingList: mapped.packingList,
            transport: null,
            warnings: mapped.warnings,
            errors: [],
            missingFields: mapped.missingFields,
            rawTextExcerpt: input.preprocess.combinedText?.slice(0, 2000) ?? null,
            usage,
            rawProviderResponse: { model: json.model, usage: json.usage },
          };
        }

        if (kind === "bill_of_lading" || kind === "air_waybill") {
          const mapped = mapAiTransport(payload);
          return {
            provider: "openai_compatible",
            model: json.model ?? config.model,
            format: input.preprocess.format,
            status: "ready_for_review",
            extractionKind: kind,
            invoice: emptyInvoiceResult(),
            packingList: null,
            transport: mapped.transport,
            warnings: mapped.warnings,
            errors: [],
            missingFields: mapped.missingFields,
            rawTextExcerpt: input.preprocess.combinedText?.slice(0, 2000) ?? null,
            usage,
            rawProviderResponse: { model: json.model, usage: json.usage },
          };
        }

        const mapped = mapAiInvoice(payload);
        return {
          provider: "openai_compatible",
          model: json.model ?? config.model,
          format: input.preprocess.format,
          status: "ready_for_review",
          extractionKind: "commercial_invoice",
          invoice: mapped.invoice,
          packingList: null,
          transport: null,
          warnings: mapped.warnings,
          errors: [],
          missingFields: mapped.missingFields,
          rawTextExcerpt: input.preprocess.combinedText?.slice(0, 2000) ?? null,
          usage,
          rawProviderResponse: { model: json.model, usage: json.usage },
        };
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          return failed(
            input,
            `AI extraction timed out after ${input.timeoutMs}ms.`,
            "ai_timeout",
          );
        }
        return failed(
          input,
          error instanceof Error ? error.message : "AI extraction failed",
          "ai_provider_error",
        );
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export function createDisabledOpenAiProvider(): DocumentAIProvider {
  return {
    id: "openai_compatible",
    async extractDocument(input) {
      return failed(
        input,
        "AI extraction is disabled. Set AI_EXTRACTION_ENABLED=true and AI_API_KEY to enable external processing.",
        "ai_disabled",
      );
    },
  };
}

export { emptyPackingList, emptyTransportDocument };

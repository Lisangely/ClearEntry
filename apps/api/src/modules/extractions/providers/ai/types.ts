import type {
  ExtractedInvoice,
  ExtractedPackingList,
  ExtractedTransportDocument,
  ExtractionFormat,
  ExtractionIssue,
  ExtractionKind,
  ExtractionProviderId,
} from "@clearentry/shared";
import type { DocumentPreprocessResult } from "../../preprocessing/types";
import type { ExtractionProviderInput } from "../types";

export interface DocumentAIProviderInput extends ExtractionProviderInput {
  preprocess: DocumentPreprocessResult;
  documentType: string;
  timeoutMs: number;
  model: string;
}

export interface DocumentAIUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  raw?: Record<string, unknown>;
}

export interface DocumentAIExtractionResult {
  provider: ExtractionProviderId;
  model?: string;
  format: ExtractionFormat;
  status: "ready_for_review" | "failed" | "unsupported";
  extractionKind: ExtractionKind;
  invoice: ExtractedInvoice;
  packingList: ExtractedPackingList | null;
  transport: ExtractedTransportDocument | null;
  warnings: ExtractionIssue[];
  errors: ExtractionIssue[];
  missingFields: string[];
  rawTextExcerpt: string | null;
  usage?: DocumentAIUsage | null;
  /** Sanitized provider payload for audit (never includes API keys). */
  rawProviderResponse?: unknown;
}

/**
 * Extensible AI/OCR extraction provider.
 * Implementations must not invent missing fields or HTS classifications.
 */
export interface DocumentAIProvider {
  readonly id: ExtractionProviderId;
  extractDocument(
    input: DocumentAIProviderInput,
  ): Promise<DocumentAIExtractionResult>;
}

import type {
  ExtractedInvoice,
  ExtractedPackingList,
  ExtractedTransportDocument,
  ExtractionFormat,
  ExtractionIssue,
  ExtractionKind,
  ExtractionProviderId,
} from "@clearentry/shared";
import { emptyPackingList } from "@clearentry/shared";

export interface ExtractionProviderInput {
  buffer: Buffer;
  mimeType: string;
  originalFilename: string;
  documentType: string;
  documentId?: string;
  companyId?: string | null;
  companyLayouts?: Array<{
    fingerprintHash: string;
    mapping: Record<string, string>;
  }>;
}

export interface ExtractionProviderResult {
  provider: ExtractionProviderId;
  format: ExtractionFormat;
  status: "ready_for_review" | "failed" | "unsupported";
  extractionKind: ExtractionKind;
  invoice: ExtractedInvoice;
  packingList: ExtractedPackingList | null;
  transport?: ExtractedTransportDocument | null;
  warnings: ExtractionIssue[];
  errors: ExtractionIssue[];
  missingFields: string[];
  rawTextExcerpt: string | null;
  /** Optional tabular layout memory captured for company learning. */
  layoutSnapshot?: {
    headers: string[];
    fieldIndexes: Partial<Record<string, number>>;
    fingerprintHash: string;
    usedCompanyFingerprint: boolean;
  } | null;
  modelId?: string | null;
  processingDurationMs?: number | null;
  usage?: Record<string, unknown> | null;
  textExtractionMethod?: "pdf_text" | "local_ocr" | "mixed" | null;
  ocrPages?: Array<{
    pageNumber: number;
    method: "pdf_text" | "local_ocr" | "skipped" | "failed";
    text: string;
    status: "completed" | "partial" | "failed" | "skipped";
    warnings: string[];
    processedAt: string;
    pageWidth?: number | null;
    pageHeight?: number | null;
    meanConfidence?: number | null;
    hasSpatialData?: boolean;
    segments?: Array<{
      text: string;
      pageNumber: number;
      bbox: { x: number; y: number; width: number; height: number } | null;
      bboxPixels: { x0: number; y0: number; x1: number; y1: number } | null;
      confidence: number | null;
      readingOrder: number;
      extractionMethod: string;
      level: string;
    }>;
    preprocessApplied?: string[];
  }>;
}

export interface ExtractionProvider {
  readonly id: ExtractionProviderId;
  extract(input: ExtractionProviderInput): Promise<ExtractionProviderResult>;
}

export function emptyInvoiceResult(): ExtractedInvoice {
  return {
    invoiceNumber: null,
    invoiceDate: null,
    supplier: null,
    consignee: null,
    currency: null,
    countryOfOrigin: null,
    invoiceTotal: null,
    lines: [],
  };
}

export { emptyPackingList };

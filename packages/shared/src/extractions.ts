import { z } from "zod";
import { documentTypeSchema } from "./documents";
import type { ExtractedPackingList, ExtractionKind } from "./packing-lists";
import type { ExtractedTransportDocument } from "./transport-documents";
import {
  fieldReviewStatusSchema,
  sourceLocationSchema,
  type SourceLocation,
} from "./source-location";
import type { ManualSourceMapping } from "./manual-mapping";
import {
  fromMinorUnits,
  lineTotalMinor,
  parseMajorAmountToMinor,
  sumMinor,
  toMinorUnits,
} from "./money";

/**
 * Review workflow statuses (persisted).
 * Legacy values completed/imported are migrated to ready_for_review/approved.
 */
export const EXTRACTION_STATUSES = [
  "pending",
  "extracting",
  "ready_for_review",
  "in_review",
  "approved",
  "rejected",
  "failed",
  "unsupported",
] as const;
export const extractionStatusSchema = z.enum(EXTRACTION_STATUSES);
export type ExtractionStatus = z.infer<typeof extractionStatusSchema>;

export const EXTRACTION_PROVIDERS = [
  "local_deterministic",
  "local_ocr",
  "browser_ocr",
  "openai_compatible",
  "mock_ai",
] as const;
export const extractionProviderSchema = z.enum(EXTRACTION_PROVIDERS);
export type ExtractionProviderId = z.infer<typeof extractionProviderSchema>;

export const EXTRACTION_JOB_STATUSES = [
  "pending",
  "preparing",
  "extracting_text",
  "ai_processing",
  "validating",
  "completed",
  "partial",
  "failed",
  "cancelled",
] as const;
export const extractionJobStatusSchema = z.enum(EXTRACTION_JOB_STATUSES);
export type ExtractionJobStatus = z.infer<typeof extractionJobStatusSchema>;

export const DOCUMENT_DETECTION_METHODS = [
  "user_selected",
  "filename_heuristic",
  "text_heuristic",
  "ai_classifier",
  "unknown",
] as const;
export const documentDetectionMethodSchema = z.enum(DOCUMENT_DETECTION_METHODS);
export type DocumentDetectionMethod = z.infer<
  typeof documentDetectionMethodSchema
>;

export const startAiScanSchema = z.object({
  documentType: documentTypeSchema.optional(),
  force: z.boolean().optional().default(false),
});
export type StartAiScanInput = z.infer<typeof startAiScanSchema>;

export interface ExtractionJob {
  id: string;
  documentId: string;
  shipmentId: string;
  status: ExtractionJobStatus;
  provider: ExtractionProviderId | null;
  model: string | null;
  documentType: string;
  detectionMethod: DocumentDetectionMethod;
  detectionWarnings: string[];
  progressLabel: string;
  attemptCount: number;
  maxAttempts: number;
  errorMessage: string | null;
  extractionId: string | null;
  preprocessingJson: Record<string, unknown> | null;
  usageJson: Record<string, unknown> | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ExtractionJobResponse {
  data: ExtractionJob;
}

export interface AiExtractionSettings {
  enabled: boolean;
  provider: string;
  model: string | null;
  apiKeyConfigured: boolean;
  maxPagesPerJob: number;
  timeoutMs: number;
  maxAttempts: number;
  warning: string;
  /** Effective OCR execution path exposed to the web client. */
  ocrProvider: "browser" | "server";
  ocrLanguage: string;
  ocrMaxPages: number;
  browserOcrEnabled: boolean;
}

const browserOcrBBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

const browserOcrSegmentSchema = z.object({
  text: z.string(),
  bbox: browserOcrBBoxSchema.optional(),
  confidence: z.number().nullable().optional(),
  readingOrder: z.number().int().optional(),
});

export const browserOcrPageSchema = z.object({
  pageNumber: z.number().int().positive(),
  text: z.string(),
  status: z.enum(["completed", "failed", "skipped"]),
  meanConfidence: z.number().nullable().optional(),
  pageWidth: z.number().positive().optional(),
  pageHeight: z.number().positive().optional(),
  segments: z.array(browserOcrSegmentSchema).optional(),
});

/**
 * Browser-submitted OCR payload. Schema allows at most 40 pages per request;
 * the API also enforces overall JSON body size limits.
 */
export const submitBrowserOcrSchema = z.object({
  jobId: z.string().uuid().optional(),
  force: z.boolean().optional(),
  cancelled: z.boolean().optional(),
  pages: z.array(browserOcrPageSchema).max(40),
  progressLabel: z.string().trim().min(1).max(200).optional(),
});

export type SubmitBrowserOcrInput = z.infer<typeof submitBrowserOcrSchema>;

export const cancelBrowserOcrSchema = z.object({
  jobId: z.string().uuid().optional(),
  /** When true, mark the waiting browser OCR job failed (not cancelled). */
  asFailed: z.boolean().optional(),
  errorMessage: z.string().trim().min(1).max(500).optional(),
});

export type CancelBrowserOcrInput = z.infer<typeof cancelBrowserOcrSchema>;

export interface AiExtractionSettingsResponse {
  data: AiExtractionSettings;
}

export const EXTRACTION_FORMATS = [
  "pdf",
  "csv",
  "xlsx",
  "xls",
  "image",
  "unknown",
] as const;
export const extractionFormatSchema = z.enum(EXTRACTION_FORMATS);
export type ExtractionFormat = z.infer<typeof extractionFormatSchema>;

export const validationSeveritySchema = z.enum([
  "valid",
  "warning",
  "error",
  "missing",
]);
export type ValidationSeverity = z.infer<typeof validationSeveritySchema>;

export const extractionIssueSchema = z.object({
  code: z.string(),
  message: z.string(),
  field: z.string().optional(),
  lineKey: z.string().optional(),
  lineIndex: z.number().int().nonnegative().optional(),
  severity: validationSeveritySchema.optional(),
});
export type ExtractionIssue = z.infer<typeof extractionIssueSchema>;

export const lineCellSourcesSchema = z
  .object({
    sku: sourceLocationSchema.nullable().optional(),
    productName: sourceLocationSchema.nullable().optional(),
    description: sourceLocationSchema.nullable().optional(),
    quantity: sourceLocationSchema.nullable().optional(),
    unitOfMeasure: sourceLocationSchema.nullable().optional(),
    unitPrice: sourceLocationSchema.nullable().optional(),
    lineTotal: sourceLocationSchema.nullable().optional(),
    countryOfOrigin: sourceLocationSchema.nullable().optional(),
    documentHtsCode: sourceLocationSchema.nullable().optional(),
    fdaReference: sourceLocationSchema.nullable().optional(),
    sectionLabel: sourceLocationSchema.nullable().optional(),
    packages: sourceLocationSchema.nullable().optional(),
    grossWeight: sourceLocationSchema.nullable().optional(),
    netWeight: sourceLocationSchema.nullable().optional(),
    dimensions: sourceLocationSchema.nullable().optional(),
    packageReferences: sourceLocationSchema.nullable().optional(),
  })
  .optional();

export const extractedLineSchema = z.object({
  lineKey: z.string().min(1),
  sku: z.string().nullable(),
  description: z.string().nullable(),
  /** Short commercial name when the sheet has a Product Name column. */
  productName: z.string().nullable().optional(),
  /** Verbose commodity / marks / packaging text when present. */
  commoditySpecification: z.string().nullable().optional(),
  /** Raw unit weight as printed (e.g. "2.4oz", "5.3") — never invented. */
  unitWeight: z.string().nullable().optional(),
  /** HS/HTS printed on the document line; not auto-applied as confirmed HTS. */
  documentHtsCode: z.string().nullable().optional(),
  /** Punctuation-free lookup copy of the document HTS. Original string stays separate. */
  documentHtsLookup: z.string().nullable().optional(),
  /** hs for 6 digits, hts for 8 or 10 digits, otherwise other. */
  documentHtsKind: z.enum(["hs", "hts", "other"]).nullable().optional(),
  /** Chapter 98 / returned-goods HTS printed on the document; never replaces regular HTS. */
  chapter98HtsCode: z.string().nullable().optional(),
  /** Per-row document HTS values kept when detail rows are consolidated. */
  sourceHtsCodes: z
    .array(
      z.object({
        row: z.number().int().positive(),
        hts: z.string().nullable(),
      }),
    )
    .optional(),
  /**
   * FDA# / FDA reference as printed on the source document.
   * Preserved verbatim — does not assert a legal FDA role.
   */
  fdaReference: z.string().nullable().optional(),
  /** Section header associated with the row (e.g. "FEB, 26"). */
  sectionLabel: z.string().nullable().optional(),
  quantity: z.number().nullable(),
  unitOfMeasure: z.string().nullable(),
  /** Major currency units for display/editing. */
  unitPrice: z.number().nullable(),
  /** Major currency units for display/editing — extended line value, not unit price. */
  lineTotal: z.number().nullable(),
  countryOfOrigin: z.string().nullable(),
  packages: z.number().nullable().optional(),
  grossWeight: z.number().nullable().optional(),
  netWeight: z.number().nullable().optional(),
  dimensions: z.string().nullable().optional(),
  packageReferences: z.string().nullable().optional(),
  selected: z.boolean().default(true),
  manuallyEdited: z.boolean().optional(),
  reviewStatus: fieldReviewStatusSchema.optional(),
  sources: lineCellSourcesSchema,
  pageNumber: z.number().int().positive().nullable().optional(),
  /** Worksheet name from the source workbook. */
  sourceWorksheetName: z.string().nullable().optional(),
  /** Zero-based worksheet index from the source workbook. */
  sourceWorksheetIndex: z.number().int().nonnegative().nullable().optional(),
  /** Original Excel row number (1-based). */
  sourceRowNumber: z.number().int().positive().nullable().optional(),
  sourceProductName: z.string().nullable().optional(),
  sourceDescription: z.string().nullable().optional(),
  sourceQuantity: z.number().nullable().optional(),
  sourceExtendedValue: z.number().nullable().optional(),
  sourceCountryOfOrigin: z.string().nullable().optional(),
  /** Original tariff / HTS text from the source document. */
  sourceTariffCode: z.string().nullable().optional(),
  /** True when unit price was derived from extended value ÷ quantity. */
  unitPriceDerived: z.boolean().optional(),
  /** Neutral note when the same product name appears on separate source rows. */
  repeatedNameNote: z.string().nullable().optional(),
  importStatus: z.string().nullable().optional(),
  importWarnings: z.array(z.string()).optional(),
  /** product, detail, summary, consolidated, or uncertain_summary. */
  rowRole: z
    .enum(["product", "detail", "summary", "consolidated", "uncertain_summary"])
    .nullable()
    .optional(),
  sourceRowNumbers: z.array(z.number().int().positive()).optional(),
  summaryRowNumber: z.number().int().positive().nullable().optional(),
  summaryHtsCode: z.string().nullable().optional(),
  consolidationNote: z.string().nullable().optional(),
});
export type ExtractedLine = z.infer<typeof extractedLineSchema>;

export const invoiceFieldSourcesSchema = z
  .object({
    invoiceNumber: sourceLocationSchema.nullable().optional(),
    invoiceDate: sourceLocationSchema.nullable().optional(),
    supplier: sourceLocationSchema.nullable().optional(),
    consignee: sourceLocationSchema.nullable().optional(),
    currency: sourceLocationSchema.nullable().optional(),
    countryOfOrigin: sourceLocationSchema.nullable().optional(),
    invoiceTotal: sourceLocationSchema.nullable().optional(),
    incoterms: sourceLocationSchema.nullable().optional(),
    purchaseOrderReference: sourceLocationSchema.nullable().optional(),
  })
  .optional();

export const extractedInvoiceSchema = z.object({
  invoiceNumber: z.string().nullable(),
  invoiceDate: z.string().nullable(),
  supplier: z.string().nullable(),
  consignee: z.string().nullable(),
  currency: z.string().nullable(),
  countryOfOrigin: z.string().nullable().optional(),
  /** Major currency units. */
  invoiceTotal: z.number().nullable(),
  incoterms: z.string().nullable().optional(),
  purchaseOrderReference: z.string().nullable().optional(),
  lines: z.array(extractedLineSchema),
  fieldSources: invoiceFieldSourcesSchema,
  fieldStatuses: z
    .record(z.string(), fieldReviewStatusSchema)
    .optional(),
});
export type ExtractedInvoice = z.infer<typeof extractedInvoiceSchema>;
export type { SourceLocation };

export const updateExtractionDraftSchema = z.object({
  invoiceNumber: z.string().trim().nullable().optional(),
  invoiceDate: z.string().trim().nullable().optional(),
  supplier: z.string().trim().nullable().optional(),
  consignee: z.string().trim().nullable().optional(),
  currency: z
    .union([
      z
        .string()
        .trim()
        .length(3)
        .transform((value) => value.toUpperCase()),
      z.null(),
    ])
    .optional(),
  countryOfOrigin: z.string().trim().nullable().optional(),
  invoiceTotal: z.number().nullable().optional(),
  lines: z.array(extractedLineSchema).optional(),
  acknowledgeWarnings: z.boolean().optional(),
});
export type UpdateExtractionDraftInput = z.infer<
  typeof updateExtractionDraftSchema
>;

export const importExtractionSchema = z.object({
  lineKeys: z.array(z.string().min(1)).optional(),
  acknowledgeWarnings: z.boolean().optional(),
  /**
   * Reimport policy when this source document already has shipment products.
   * Omitted mode skips source rows that are already imported.
   */
  reimportMode: z
    .enum(["view_existing", "reprocess", "update_from_source"])
    .optional(),
});
export type ImportExtractionInput = z.infer<typeof importExtractionSchema>;

export const rejectExtractionSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(1, "Rejection reason is required")
    .max(500)
    .optional(),
});
export type RejectExtractionInput = z.infer<typeof rejectExtractionSchema>;

export interface DocumentExtraction {
  id: string;
  documentId: string;
  shipmentId: string;
  status: ExtractionStatus;
  provider: ExtractionProviderId;
  format: ExtractionFormat;
  extractionKind: ExtractionKind;
  documentType: string;
  originalFilename: string;
  mimeType: string;
  downloadUrl: string;
  previewable: boolean;
  /** Immutable snapshot from the extraction provider. */
  originalInvoice: ExtractedInvoice;
  /** Current reviewed values (may include manual corrections). */
  invoice: ExtractedInvoice;
  /** Immutable packing list snapshot when extractionKind is packing_list. */
  originalPackingList: ExtractedPackingList | null;
  /** Current packing list review values. */
  packingList: ExtractedPackingList | null;
  /** Transport document snapshot (BOL / AWB). */
  originalTransport: ExtractedTransportDocument | null;
  transport: ExtractedTransportDocument | null;
  modelId: string | null;
  jobId: string | null;
  detectedDocumentType: string | null;
  confirmedDocumentType: string | null;
  detectionMethod: string | null;
  detectionWarnings: string[];
  processingDurationMs: number | null;
  warnings: ExtractionIssue[];
  errors: ExtractionIssue[];
  missingFields: string[];
  validation: ExtractionIssue[];
  calculatedProductTotal: number | null;
  invoiceTotalMismatch: boolean;
  warningsAcknowledged: boolean;
  rejectedReason: string | null;
  importedProductIds: string[];
  importedAt: string | null;
  rejectedAt: string | null;
  /** Review-layer manual document mappings (original extraction remains intact). */
  manualMappings: ManualSourceMapping[];
  createdAt: string;
  updatedAt: string;
}

export interface DocumentExtractionResponse {
  data: DocumentExtraction;
}

export interface DocumentExtractionListResponse {
  data: DocumentExtraction[];
}

export interface ImportExtractionResponse {
  data: {
    extraction: DocumentExtraction;
    importedProductIds: string[];
  };
  meta: {
    productCount: number;
    totalQuantity: number;
    totalDeclaredValue: number;
    currency: string;
  };
}

export function extractionStatusLabel(status: ExtractionStatus) {
  switch (status) {
    case "pending":
      return "Pending Extraction";
    case "extracting":
      return "Extracting";
    case "ready_for_review":
      return "Ready for Review";
    case "in_review":
      return "In Review";
    case "approved":
      return "Approved";
    case "rejected":
      return "Rejected";
    case "failed":
      return "Extraction Failed";
    case "unsupported":
      return "Extraction Failed";
    default:
      return status;
  }
}

export function normalizeLegacyExtractionStatus(
  status: string,
): ExtractionStatus {
  if (status === "completed") return "ready_for_review";
  if (status === "imported") return "approved";
  if ((EXTRACTION_STATUSES as readonly string[]).includes(status)) {
    return status as ExtractionStatus;
  }
  return "failed";
}

export function recalculateLineMajor(
  quantity: number | null,
  unitPriceMajor: number | null,
): number | null {
  if (quantity == null || unitPriceMajor == null) {
    return null;
  }
  if (!Number.isFinite(quantity) || !Number.isFinite(unitPriceMajor)) {
    return null;
  }
  const minor = lineTotalMinor(quantity, toMinorUnits(unitPriceMajor));
  return fromMinorUnits(minor);
}

/**
 * Customs schedules (Liquidation) often have Ext.Bid as lineTotal without a
 * printed unit price. Preserve Ext.Bid and derive unit price when qty exists
 * so Review "Value" is not wiped by qty×unit recalculation.
 */
export function resolveExtractedLineAmounts(line: {
  quantity: number | null;
  unitPrice: number | null;
  lineTotal: number | null;
}): {
  quantity: number | null;
  unitPrice: number | null;
  lineTotal: number | null;
} {
  const quantity =
    line.quantity != null && Number.isFinite(line.quantity)
      ? line.quantity
      : null;
  let unitPrice =
    line.unitPrice != null && Number.isFinite(line.unitPrice)
      ? line.unitPrice
      : null;
  let lineTotal =
    line.lineTotal != null && Number.isFinite(line.lineTotal)
      ? line.lineTotal
      : null;

  if (unitPrice != null && quantity != null) {
    return {
      quantity,
      unitPrice,
      lineTotal: recalculateLineMajor(quantity, unitPrice),
    };
  }

  if (lineTotal != null && quantity != null && quantity > 0 && unitPrice == null) {
    unitPrice = Math.round((lineTotal / quantity) * 100) / 100;
    return { quantity, unitPrice, lineTotal };
  }

  if (lineTotal != null && unitPrice == null) {
    return { quantity, unitPrice: null, lineTotal };
  }

  return {
    quantity,
    unitPrice,
    lineTotal: recalculateLineMajor(quantity, unitPrice),
  };
}

export function calculateInvoiceProductTotalMajor(lines: ExtractedLine[]): number {
  const minors = lines
    .filter((line) => line.selected !== false)
    .map((line) => {
      if (line.quantity == null || line.unitPrice == null) {
        return 0;
      }
      return lineTotalMinor(line.quantity, toMinorUnits(line.unitPrice));
    });
  return fromMinorUnits(sumMinor(minors));
}

export function buildExtractionValidation(input: {
  invoice: ExtractedInvoice;
  shipmentCurrency?: string;
  warningsAcknowledged?: boolean;
  /** When certificate_of_origin / USMCA COO, invoice-number is expected to be absent. */
  documentType?: string | null;
}): ExtractionIssue[] {
  const issues: ExtractionIssue[] = [];
  const { invoice } = input;
  const isCertificateOfOrigin =
    input.documentType === "certificate_of_origin" ||
    input.documentType === "usmca_certificate_of_origin" ||
    looksLikeCertificateOfOriginInvoice(invoice);

  // Invoice number / supplier are optional header fields — soft warnings only.
  // Missing values must not block approve/import.
  if (!invoice.invoiceNumber?.trim()) {
    issues.push({
      code: "missing_invoice_number",
      message: isCertificateOfOrigin
        ? "Invoice number is missing (expected for certificates of origin; optional for review)."
        : "Invoice number is missing (optional — approval can continue).",
      field: "invoiceNumber",
      severity: "warning",
    });
  }

  if (!invoice.supplier?.trim()) {
    issues.push({
      code: "missing_supplier",
      message:
        "Supplier is missing (optional — products can still be imported).",
      field: "supplier",
      severity: "warning",
    });
  }

  // Absent/empty currency defaults to USD for validation; extracted values stay editable.
  const effectiveCurrency = invoice.currency?.trim() || "USD";
  if (!/^[A-Z]{3}$/i.test(effectiveCurrency)) {
    issues.push({
      code: "invalid_currency",
      message: "Currency must be a 3-letter code",
      field: "currency",
      severity: "error",
    });
  } else if (
    input.shipmentCurrency &&
    effectiveCurrency.toUpperCase() !== input.shipmentCurrency.toUpperCase()
  ) {
    issues.push({
      code: "currency_mismatch",
      message: `Invoice currency (${effectiveCurrency}) does not match shipment currency (${input.shipmentCurrency})`,
      field: "currency",
      severity: "error",
    });
  }

  if (invoice.invoiceDate?.trim()) {
    const date = invoice.invoiceDate.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isNaN(Date.parse(date))) {
      issues.push({
        code: "invalid_invoice_date",
        message: "Invoice date is invalid",
        field: "invoiceDate",
        severity: "error",
      });
    }
  }

  if (invoice.invoiceTotal != null) {
    const parsed = parseMajorAmountToMinor(invoice.invoiceTotal);
    if (parsed == null || parsed < 0) {
      issues.push({
        code: "invalid_invoice_total",
        message: "Invoice total is invalid",
        field: "invoiceTotal",
        severity: "error",
      });
    }
  }

  if (invoice.lines.length === 0) {
    issues.push({
      code: "missing_lines",
      message: "At least one product line is required",
      field: "lines",
      severity: "error",
    });
  }

  const selected = invoice.lines.filter((line) => line.selected !== false);
  selected.forEach((line, index) => {
    if (!line.description?.trim()) {
      issues.push({
        code: "missing_description",
        message: `Line ${index + 1}: description is missing`,
        field: "description",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "error",
      });
    }
    if (line.quantity == null) {
      issues.push({
        code: "missing_quantity",
        message: `Line ${index + 1}: quantity is missing`,
        field: "quantity",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "error",
      });
    } else if (!(line.quantity > 0)) {
      issues.push({
        code: "invalid_quantity",
        message: `Line ${index + 1}: quantity must be greater than 0`,
        field: "quantity",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "error",
      });
    }
    if (line.unitPrice == null) {
      issues.push({
        code: "missing_unit_price",
        message: `Line ${index + 1}: unit price is missing`,
        field: "unitPrice",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "error",
      });
    } else if (line.unitPrice < 0) {
      issues.push({
        code: "negative_unit_price",
        message: `Line ${index + 1}: unit price cannot be negative`,
        field: "unitPrice",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "error",
      });
    }
    if (!line.countryOfOrigin?.trim()) {
      issues.push({
        code: "missing_country_of_origin",
        message: `Line ${index + 1}: country of origin is missing`,
        field: "countryOfOrigin",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "error",
      });
    }
    if (!line.sku?.trim()) {
      issues.push({
        code: "missing_sku",
        message: `Line ${index + 1}: SKU is missing`,
        field: "sku",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "error",
      });
    }
    if (!line.unitOfMeasure?.trim()) {
      issues.push({
        code: "missing_uom",
        message: `Line ${index + 1}: unit of measure is missing`,
        field: "unitOfMeasure",
        lineKey: line.lineKey,
        lineIndex: index,
        severity: "error",
      });
    }
  });

  const calculated = calculateInvoiceProductTotalMajor(selected);
  if (
    invoice.invoiceTotal != null &&
    selected.length > 0 &&
    Math.abs(toMinorUnits(invoice.invoiceTotal) - toMinorUnits(calculated)) > 1
  ) {
    issues.push({
      code: "invoice_total_mismatch",
      message:
        "Invoice total differs from the sum of product line totals. This may include freight, insurance, discounts, or other charges.",
      field: "invoiceTotal",
      severity: "warning",
    });
  }

  const skuCounts = new Map<string, number>();
  for (const line of selected) {
    const sku = line.sku?.trim();
    if (!sku) continue;
    const key = sku.toLowerCase();
    skuCounts.set(key, (skuCounts.get(key) ?? 0) + 1);
  }
  const duplicateSkus = [...skuCounts.entries()]
    .filter(([, count]) => count > 1)
    .map(([sku]) => sku);
  if (duplicateSkus.length > 0) {
    issues.push({
      code: "duplicate_skus",
      message: `Duplicate product codes in selected lines (${duplicateSkus
        .slice(0, 8)
        .join(", ")}${duplicateSkus.length > 8 ? ", …" : ""}). On import, repeats will be saved as code#2, code#3, etc. You can also edit SKUs before approving.`,
      field: "sku",
      severity: "warning",
    });
  }

  return issues;
}

export function hasBlockingValidationErrors(issues: ExtractionIssue[]) {
  return issues.some(
    (issue) => issue.severity === "error" || issue.severity === "missing",
  );
}

/** Heuristic: goods lines identified by HS tariff codes rather than commercial SKUs. */
function looksLikeCertificateOfOriginInvoice(invoice: ExtractedInvoice) {
  const selected = invoice.lines.filter((line) => line.selected !== false);
  if (selected.length === 0) {
    return false;
  }
  const hsLike = selected.filter((line) =>
    Boolean(line.sku && /^\d{4}(\.\d{2}){0,3}$/.test(line.sku.replace(/\s/g, ""))),
  );
  return hsLike.length >= Math.ceil(selected.length * 0.6);
}

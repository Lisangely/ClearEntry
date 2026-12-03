import type { ExtractionIssue } from "@clearentry/shared";

export interface ExtractionQualityInput {
  documentType: string | null;
  missingFields: string[];
  warnings: ExtractionIssue[];
  errors: ExtractionIssue[];
  fieldStatuses?: Record<string, string | undefined | null>;
  lineCount?: number;
  ocrMeanConfidence?: number | null;
  hasSourceLocations?: boolean;
  invoiceTotalMismatch?: boolean;
  textExtractionMethod?: string | null;
}

export interface ExtractionQualityReport {
  /** Heuristic reliability band — not a measured accuracy percentage. */
  status: "reliable" | "needs_review" | "unreliable";
  /** 0–100 heuristic completeness score for triage only. */
  completenessScore: number;
  missingFields: string[];
  suspiciousValues: string[];
  ambiguousFields: string[];
  tableWarnings: string[];
  validationErrors: string[];
  recommendedManualReview: string[];
  notes: string[];
}

/**
 * Evaluates extraction reliability for triage.
 * Does not claim statistical accuracy; that requires golden reference data.
 */
export function evaluateExtractionQuality(
  input: ExtractionQualityInput,
): ExtractionQualityReport {
  const missingFields = [...input.missingFields];
  const suspiciousValues: string[] = [];
  const ambiguousFields: string[] = [];
  const tableWarnings: string[] = [];
  const validationErrors: string[] = [];
  const recommendedManualReview: string[] = [];
  const notes: string[] = [
    "completenessScore is a triage heuristic, not measured field accuracy.",
  ];

  for (const [key, status] of Object.entries(input.fieldStatuses ?? {})) {
    if (status === "ambiguous") {
      ambiguousFields.push(key);
      recommendedManualReview.push(key);
    } else if (status === "needs_review") {
      recommendedManualReview.push(key);
    } else if (status === "missing") {
      if (!missingFields.includes(key)) missingFields.push(key);
    }
  }

  for (const warning of input.warnings) {
    const message = `${warning.code}: ${warning.message}`;
    if (
      /table|column|row|header|line_/i.test(warning.code) ||
      /table|column|row/i.test(warning.message)
    ) {
      tableWarnings.push(message);
    } else if (/suspicious|boilerplate|mismatch/i.test(warning.message)) {
      suspiciousValues.push(message);
    }
  }

  for (const error of input.errors) {
    validationErrors.push(`${error.code}: ${error.message}`);
  }

  if (input.invoiceTotalMismatch) {
    suspiciousValues.push("invoice_total_mismatch");
    recommendedManualReview.push("invoiceTotal");
  }

  if ((input.lineCount ?? 0) === 0) {
    const expectsLines =
      input.documentType === "commercial_invoice" ||
      input.documentType === "packing_list";
    if (expectsLines) {
      tableWarnings.push("No product lines detected");
      recommendedManualReview.push("lines");
    }
  }

  if (
    input.ocrMeanConfidence != null &&
    input.ocrMeanConfidence > 0 &&
    input.ocrMeanConfidence < 55
  ) {
    notes.push(
      `Low mean OCR confidence (${input.ocrMeanConfidence.toFixed(1)}); prefer manual review.`,
    );
  }

  if (input.hasSourceLocations === false) {
    notes.push("Source coordinates unavailable for some or all fields.");
  }

  const requiredEstimate = Math.max(4, missingFields.length + 4);
  const foundEstimate = Math.max(0, requiredEstimate - missingFields.length);
  let completenessScore = Math.round((foundEstimate / requiredEstimate) * 100);
  completenessScore -= Math.min(30, validationErrors.length * 10);
  completenessScore -= Math.min(20, tableWarnings.length * 5);
  completenessScore -= Math.min(15, ambiguousFields.length * 5);
  completenessScore = Math.max(0, Math.min(100, completenessScore));

  let status: ExtractionQualityReport["status"] = "reliable";
  if (
    validationErrors.length > 0 ||
    missingFields.length >= 3 ||
    completenessScore < 45
  ) {
    status = "unreliable";
  } else if (
    missingFields.length > 0 ||
    ambiguousFields.length > 0 ||
    tableWarnings.length > 0 ||
    recommendedManualReview.length > 0 ||
    completenessScore < 75
  ) {
    status = "needs_review";
  }

  for (const field of missingFields) {
    if (!recommendedManualReview.includes(field)) {
      recommendedManualReview.push(field);
    }
  }

  return {
    status,
    completenessScore,
    missingFields,
    suspiciousValues,
    ambiguousFields,
    tableWarnings,
    validationErrors,
    recommendedManualReview: [...new Set(recommendedManualReview)],
    notes,
  };
}

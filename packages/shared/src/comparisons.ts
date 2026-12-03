import { z } from "zod";

export const COMPARISON_STATUSES = ["active", "outdated"] as const;
export const comparisonStatusSchema = z.enum(COMPARISON_STATUSES);
export type ComparisonStatus = z.infer<typeof comparisonStatusSchema>;

export const MATCH_STATUSES = [
  "matched",
  "mismatch",
  "missing",
  "unexpected",
  "requires_review",
  "not_comparable",
] as const;
export const matchStatusSchema = z.enum(MATCH_STATUSES);
export type MatchStatus = z.infer<typeof matchStatusSchema>;

export const DISCREPANCY_REVIEW_STATUSES = [
  "open",
  "reviewed",
  "resolved",
] as const;
export const discrepancyReviewStatusSchema = z.enum(
  DISCREPANCY_REVIEW_STATUSES,
);
export type DiscrepancyReviewStatus = z.infer<
  typeof discrepancyReviewStatusSchema
>;

export const createComparisonSchema = z.object({
  invoiceDocumentId: z.string().min(1),
  packingListDocumentId: z.string().min(1),
});
export type CreateComparisonInput = z.infer<typeof createComparisonSchema>;

export const updateComparisonResultSchema = z.object({
  reviewStatus: discrepancyReviewStatusSchema.optional(),
  reviewNotes: z.string().trim().max(2000).nullable().optional(),
});
export type UpdateComparisonResultInput = z.infer<
  typeof updateComparisonResultSchema
>;

export interface ComparisonSummary {
  totalCompared: number;
  matched: number;
  discrepancies: number;
  missing: number;
  unexpected: number;
  requiresReview: number;
  notComparable: number;
}

export interface DocumentComparisonResult {
  id: string;
  comparisonId: string;
  invoiceLineKey: string | null;
  packingListLineKey: string | null;
  sku: string | null;
  productLabel: string;
  invoiceQuantity: number | null;
  packingListQuantity: number | null;
  quantityDifference: number | null;
  invoiceUnitOfMeasure: string | null;
  packingListUnitOfMeasure: string | null;
  invoiceDescription: string | null;
  packingListDescription: string | null;
  invoiceCountryOfOrigin: string | null;
  packingListCountryOfOrigin: string | null;
  matchStatus: MatchStatus;
  discrepancyCodes: string[];
  details: string;
  reviewStatus: DiscrepancyReviewStatus;
  reviewNotes: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentComparison {
  id: string;
  shipmentId: string;
  invoiceDocumentId: string;
  packingListDocumentId: string;
  invoiceExtractionId: string;
  packingListExtractionId: string;
  status: ComparisonStatus;
  summary: ComparisonSummary;
  invoiceFilename: string;
  packingListFilename: string;
  invoiceApprovedAt: string | null;
  packingListApprovedAt: string | null;
  createdAt: string;
  updatedAt: string;
  results?: DocumentComparisonResult[];
}

export interface DocumentComparisonResponse {
  data: DocumentComparison;
}

export interface DocumentComparisonListResponse {
  data: DocumentComparison[];
}

export interface DocumentComparisonResultsResponse {
  data: DocumentComparisonResult[];
}

export function matchStatusLabel(status: MatchStatus) {
  switch (status) {
    case "matched":
      return "Confirmed Match";
    case "mismatch":
      return "Mismatch";
    case "missing":
      return "Missing Product";
    case "unexpected":
      return "Unexpected Product";
    case "requires_review":
      return "Requires Review";
    case "not_comparable":
      return "Not Comparable";
    default:
      return status;
  }
}

export function discrepancyReviewStatusLabel(status: DiscrepancyReviewStatus) {
  switch (status) {
    case "open":
      return "Open";
    case "reviewed":
      return "Reviewed";
    case "resolved":
      return "Resolved";
    default:
      return status;
  }
}

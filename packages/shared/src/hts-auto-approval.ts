export const HTS_AUTO_APPROVAL_METHOD = "automatic_top_match" as const;

export const HTS_AUTO_APPROVAL_EXPLANATION =
  "Original HTS code matches ClearEntry's top recommendation and passed mandatory validation checks.";

export const HTS_AUTO_APPROVAL_STATUSES = [
  "auto_approved",
  "needs_review",
  "missing_original_hts",
  "validation_error",
  "manual_preserved",
  "pending_hts_validation",
  "checking_hts",
  "hts_check_failed",
] as const;

export const HTS_CLASSIFICATION_IN_PROGRESS_STATUSES = [
  "pending_hts_validation",
  "checking_hts",
] as const;
export type HtsAutoApprovalStatus = (typeof HTS_AUTO_APPROVAL_STATUSES)[number];

export interface HtsAutoApprovalRecord {
  id: string;
  productId: string;
  shipmentId: string;
  originalHtsCode: string | null;
  recommendedHtsCode: string | null;
  alternativeHtsCode: string | null;
  validationStatus: HtsAutoApprovalStatus;
  approvalMethod: string | null;
  approvedAt: string | null;
  confidence: number | null;
  ranking: number | null;
  editionId: string | null;
  editionLabel: string | null;
  explanation: string;
  evidence: string[];
  recommendationRunId: string | null;
  manualApprovalPreserved: boolean;
  overridden: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HtsAutoApprovalHistoryRecord {
  id: string;
  productId: string;
  shipmentId: string;
  eventType: string;
  previousStatus: string | null;
  newStatus: string | null;
  snapshot: Record<string, unknown>;
  createdAt: string;
}

export interface HtsAutoApprovalBatchSummary {
  autoApproved: number;
  needsReview: number;
  missingOriginalHts: number;
  validationErrors: number;
}

export function htsAutoApprovalStatusLabel(
  status: HtsAutoApprovalStatus | string,
): string {
  switch (status) {
    case "auto_approved":
      return "Auto-Approved";
    case "needs_review":
      return "Needs Review";
    case "missing_original_hts":
      return "Missing Original HTS";
    case "validation_error":
      return "Validation Error";
    case "manual_preserved":
      return "Manually Approved";
    case "pending_hts_validation":
      return "Pending HTS Validation";
    case "checking_hts":
      return "Checking HTS";
    case "hts_check_failed":
      return "HTS Check Failed";
    default:
      return status;
  }
}

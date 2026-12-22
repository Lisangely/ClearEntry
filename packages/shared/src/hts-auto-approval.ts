import { normalizeHtsCode } from "./hts";

export const HTS_AUTO_APPROVAL_METHOD = "automatic_top_match" as const;
export const HTS_AUTO_APPROVAL_HIERARCHICAL_METHOD =
  "automatic_hierarchical_child_match" as const;

/**
 * Bump when auto-approval eligibility rules change so existing Needs Review
 * rows can be reconciled without re-running the search engine on every page view.
 * v2: soft Requires More Information labels and soft conflict flags
 * (generic_other_line, material_may_not_match_provision_text) do not block an
 * exact unique top match after shared digit normalization.
 * v3: a later displayed recommendation may auto-approve when it is a verified
 * official descendant of the unique highest-ranked parent category and matches
 * the original document HTS. Live bulk apply still requires authorization.
 * v4: a relevance tie between a parent and its verified descendant is resolved
 * by preferring the most specific candidate on that single official branch.
 * Competing branches and equally plausible children stay Needs Review.
 */
export const HTS_AUTO_APPROVAL_RULE_VERSION =
  "hierarchy-tie-resolution-v4" as const;

export const HTS_TIE_RESOLUTION_EXPLANATION =
  "Ranking tie resolved by official HTS hierarchy. The most specific candidate on a single verified branch is preferred.";

export const HTS_AUTO_APPROVAL_EXPLANATION =
  "Original HTS code matches ClearEntry's top recommendation and passed mandatory validation checks.";

export const HTS_AUTO_APPROVAL_HIERARCHICAL_EXPLANATION =
  "Original HTS matches a valid subclassification of the highest-ranked HTS category.";

export const HTS_AUTO_APPROVAL_CLIENT_REF_EXPLANATION =
  "Original HTS code matches ClearEntry's top recommendation and the client HTS reference. Client references are ranking aids only and are not legally verified.";

export const HTS_AUTO_APPROVAL_HIERARCHICAL_CLIENT_REF_EXPLANATION =
  "Original HTS matches a valid subclassification of the highest-ranked HTS category and the client HTS reference. Client references are ranking aids only and are not legally verified.";

export function htsAutoApprovalMethodLabel(
  method: string | null | undefined,
): string {
  if (method === HTS_AUTO_APPROVAL_METHOD) return "Automatic";
  if (method === HTS_AUTO_APPROVAL_HIERARCHICAL_METHOD) {
    return "Automatic hierarchical child match";
  }
  if (method === "manual") return "Manual";
  return method?.trim() || "—";
}

/**
 * Shared HTS digit normalization for auto-approval and client references.
 * Strips punctuation/spaces, preserves leading zeros and the statistical suffix,
 * and never converts the code to a number.
 */
export function normalizeHtsForApproval(
  value: string | null | undefined,
): string | null {
  return normalizeHtsCode(value == null ? value : String(value).trim());
}

/** Exact same-level match after shared normalization. Prefix equality is not a match. */
export function htsCodesMatchAtSameLevel(
  original: string | null | undefined,
  recommended: string | null | undefined,
): boolean {
  const left = normalizeHtsForApproval(original);
  const right = normalizeHtsForApproval(recommended);
  if (!left || !right) return false;
  return left === right;
}

export interface RankableHtsCandidate {
  htsCode: string;
  searchRelevanceScore: number;
}

/**
 * Rank candidates the same way the Find HTS Matches UI presents them:
 * higher search relevance first, then stable HTS digit order for ties.
 */
export function rankHtsCandidatesByRelevance<T extends RankableHtsCandidate>(
  candidates: T[],
): T[] {
  return [...candidates].sort((a, b) => {
    if (b.searchRelevanceScore !== a.searchRelevanceScore) {
      return b.searchRelevanceScore - a.searchRelevanceScore;
    }
    const left = normalizeHtsForApproval(a.htsCode) ?? a.htsCode;
    const right = normalizeHtsForApproval(b.htsCode) ?? b.htsCode;
    return left.localeCompare(right);
  });
}

/**
 * Soft retrieval / residual-line flags. These may appear on exact document-hint
 * matches (for example residual "Other" statistical lines) and must not block
 * auto-approval when the original uniquely matches the top recommendation.
 */
export const HTS_SOFT_CONFLICT_FLAGS = [
  "generic_other_line",
  "material_may_not_match_provision_text",
] as const;

export type HtsSoftConflictFlag = (typeof HTS_SOFT_CONFLICT_FLAGS)[number];

export function isSoftHtsConflictFlag(flag: string): boolean {
  return (HTS_SOFT_CONFLICT_FLAGS as readonly string[]).includes(flag);
}

export const HTS_AUTO_APPROVAL_STATUSES = [
  "auto_approved",
  "needs_review",
  "missing_original_hts",
  "validation_error",
  "manual_preserved",
  "pending_hts_validation",
  "checking_hts",
  "hts_check_failed",
  "obsolete_hts",
  "invalid_hts",
] as const;

export const HTS_CLASSIFICATION_IN_PROGRESS_STATUSES = [
  "pending_hts_validation",
  "checking_hts",
] as const;
export type HtsAutoApprovalStatus = (typeof HTS_AUTO_APPROVAL_STATUSES)[number];

/** Structured validation/error categories for logs and UI evidence. */
export const HTS_VALIDATION_ERROR_CATEGORIES = [
  "DATABASE_CONNECTION_ERROR",
  "HTS_CATALOG_UNAVAILABLE",
  "HTS_CODE_NOT_FOUND",
  "HTS_CODE_OBSOLETE",
  "INVALID_HTS_FORMAT",
  "INCOMPLETE_HTS_CODE",
  "CLASSIFICATION_AMBIGUOUS",
  "MATCHING_TIMEOUT",
  "RECOMMENDATION_FAILED",
  "JOB_INTERRUPTED",
  "UNKNOWN_VALIDATION_ERROR",
] as const;
export type HtsValidationErrorCategory =
  (typeof HTS_VALIDATION_ERROR_CATEGORIES)[number];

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
  ruleVersion: string | null;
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
    case "obsolete_hts":
      return "Obsolete HTS";
    case "invalid_hts":
      return "Invalid HTS";
    default:
      return status;
  }
}

export function htsValidationErrorCategoryLabel(
  category: HtsValidationErrorCategory | string,
): string {
  switch (category) {
    case "DATABASE_CONNECTION_ERROR":
      return "HTS validation could not be completed. Please retry.";
    case "HTS_CATALOG_UNAVAILABLE":
      return "The official HTS catalog is unavailable. Please retry.";
    case "HTS_CODE_NOT_FOUND":
      return "This HTS code was not found in the active edition.";
    case "HTS_CODE_OBSOLETE":
      return "This HTS code was not found in the active edition. Review historical classification information.";
    case "INVALID_HTS_FORMAT":
      return "The original HTS code format is invalid.";
    case "INCOMPLETE_HTS_CODE":
      return "The original HTS code is incomplete for the required statistical level.";
    case "CLASSIFICATION_AMBIGUOUS":
      return "The highest-ranked recommendation is tied or ambiguous. Manual review is required.";
    case "MATCHING_TIMEOUT":
      return "Automatic HTS matching timed out. Retry available.";
    case "RECOMMENDATION_FAILED":
      return "Automatic HTS matching failed. Retry available.";
    case "JOB_INTERRUPTED":
      return "HTS validation was interrupted. Retry available.";
    case "UNKNOWN_VALIDATION_ERROR":
      return "HTS validation could not be completed. Please retry.";
    default:
      return "HTS validation requires review.";
  }
}

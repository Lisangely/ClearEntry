export const RETURNED_GOODS_RULE_VERSION = "chapter98-returned-goods-v1";

export const CHAPTER98_RETURNED_GOODS_BASE = "9801.00.10";

export const CHAPTER98_VALIDATION_STATUSES = [
  "not_applicable",
  "pending",
  "valid",
  "invalid",
  "incomplete",
  "not_in_edition",
  "multiple_candidates",
  "regular_hts_uncertain",
] as const;
export type Chapter98ValidationStatus =
  (typeof CHAPTER98_VALIDATION_STATUSES)[number];

export const CHAPTER98_ELIGIBILITY_STATUSES = [
  "not_applicable",
  "potentially_eligible",
  "evidence_required",
  "needs_review",
  "eligible_approved",
  "not_eligible",
  "validation_failed",
] as const;
export type Chapter98EligibilityStatus =
  (typeof CHAPTER98_ELIGIBILITY_STATUSES)[number];

export const RETURNED_GOODS_STATUSES = [
  "not_returned",
  "shipment_flagged",
  "product_returned",
  "us_origin_returned",
  "foreign_origin_returned",
  "temporary_use",
  "repaired_or_altered_abroad",
  "manual_review",
] as const;
export type ReturnedGoodsStatus = (typeof RETURNED_GOODS_STATUSES)[number];

export const CHAPTER98_APPROVAL_METHODS = [
  "none",
  "catalog_mapping",
  "document_extracted",
  "manual_approval",
  "manual_rejection",
] as const;
export type Chapter98ApprovalMethod =
  (typeof CHAPTER98_APPROVAL_METHODS)[number];

export interface Chapter98MappingCandidate {
  chapter98HtsCode: string;
  officialDescription: string;
  statisticalSuffix: string | null;
  mappingEvidence: string;
  indent: number | null;
}

export interface Chapter98ClassificationRecord {
  productId: string;
  shipmentId: string;
  regularHtsCode: string | null;
  chapter98HtsCode: string | null;
  chapter98ValidationStatus: Chapter98ValidationStatus;
  chapter98EligibilityStatus: Chapter98EligibilityStatus;
  returnedGoodsStatus: ReturnedGoodsStatus;
  returnReason: string | null;
  originalExportDate: string | null;
  returnDate: string | null;
  countryOfOrigin: string | null;
  countryOfExport: string | null;
  returnedGoodsEvidence: string[];
  chapter98ReviewNotes: string | null;
  chapter98ApprovalMethod: Chapter98ApprovalMethod;
  chapter98HtsEdition: string | null;
  chapter98EditionId: string | null;
  officialDescription: string | null;
  mappingEvidence: string | null;
  alternatives: Chapter98MappingCandidate[];
  unresolvedRequirements: string[];
  documentChapter98HtsCode: string | null;
  ruleVersion: string;
  updatedAt: string;
}

export function chapter98EligibilityLabel(
  status: Chapter98EligibilityStatus | string | null | undefined,
): string {
  switch (status) {
    case "potentially_eligible":
      return "Potentially Eligible";
    case "evidence_required":
      return "Evidence Required";
    case "needs_review":
      return "Needs Review";
    case "eligible_approved":
      return "Eligible / Approved";
    case "not_eligible":
      return "Not Eligible";
    case "validation_failed":
      return "Validation Failed";
    case "not_applicable":
    default:
      return "Not Applicable";
  }
}

export function chapter98ValidationLabel(
  status: Chapter98ValidationStatus | string | null | undefined,
): string {
  switch (status) {
    case "valid":
      return "Valid Chapter 98 Code";
    case "invalid":
      return "Invalid Chapter 98 Code";
    case "incomplete":
      return "Incomplete Statistical Code";
    case "not_in_edition":
      return "Not in Active Edition";
    case "multiple_candidates":
      return "Multiple Candidates";
    case "regular_hts_uncertain":
      return "Regular HTS Uncertain";
    case "pending":
      return "Pending";
    case "not_applicable":
    default:
      return "Not Applicable";
  }
}

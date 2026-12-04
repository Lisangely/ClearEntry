import { z } from "zod";

export const HTS_ASSIGNED_VALIDATION_STATUSES = [
  "appears_appropriate",
  "plausible_review_required",
  "potential_mismatch",
  "invalid_not_found",
  "outdated_code",
  "insufficient_information",
  "manual_review_required",
  "not_yet_validated",
] as const;
export const htsAssignedValidationStatusSchema = z.enum(
  HTS_ASSIGNED_VALIDATION_STATUSES,
);
export type HtsAssignedValidationStatus = z.infer<
  typeof htsAssignedValidationStatusSchema
>;

export const HTS_ASSIGNED_VALIDATION_DECISIONS = [
  "keep_existing",
  "select_alternative",
  "request_more_information",
  "manual_review",
  "pending",
] as const;
export const htsAssignedValidationDecisionSchema = z.enum(
  HTS_ASSIGNED_VALIDATION_DECISIONS,
);
export type HtsAssignedValidationDecision = z.infer<
  typeof htsAssignedValidationDecisionSchema
>;

export const HTS_ASSIGNED_VALIDATION_ALGORITHM_VERSION =
  "assigned-hts-validation-v2";

export const htsAssignedAlternativeSchema = z.object({
  htsCode: z.string(),
  normalizedCode: z.string(),
  description: z.string(),
  hierarchyPath: z.string().nullable().optional(),
  whyMoreAppropriate: z.string(),
  supportingCharacteristics: z.array(z.string()).default([]),
  conflictingCharacteristics: z.array(z.string()).default([]),
  legalReferences: z.array(z.string()).default([]),
  missingFacts: z.array(z.string()).default([]),
  searchRelevanceScore: z.number().nullable().optional(),
});
export type HtsAssignedAlternative = z.infer<
  typeof htsAssignedAlternativeSchema
>;

export const htsAssignedValidationResultSchema = z.object({
  id: z.string(),
  productId: z.string(),
  shipmentId: z.string(),
  submittedHtsCode: z.string(),
  normalizedSubmittedCode: z.string().nullable(),
  officialDescription: z.string().nullable(),
  hierarchyPath: z.string().nullable(),
  status: htsAssignedValidationStatusSchema,
  explanation: z.string(),
  supportingEvidence: z.array(z.string()),
  conflictingCharacteristics: z.array(z.string()),
  missingInformation: z.array(z.string()),
  officialSources: z.array(z.string()),
  codeKind: z
    .enum([
      "ordinary_merchandise",
      "chapter_98",
      "chapter_99",
      "heading_only",
      "subheading_only",
      "unknown",
    ])
    .nullable()
    .optional(),
  existsInEdition: z.boolean(),
  isCompleteStatistical: z.boolean(),
  alternatives: z.array(htsAssignedAlternativeSchema),
  documentHtsCode: z.string().nullable().optional(),
  htsEditionId: z.string().nullable(),
  htsEditionLabel: z.string().nullable(),
  importDate: z.string().nullable().optional(),
  algorithmVersion: z.string(),
  decision: htsAssignedValidationDecisionSchema,
  decisionNotes: z.string().nullable().optional(),
  selectedAlternativeCode: z.string().nullable().optional(),
  validatedAt: z.string(),
  updatedAt: z.string(),
});
export type HtsAssignedValidationResult = z.infer<
  typeof htsAssignedValidationResultSchema
>;

export const htsAssignedValidationDecisionInputSchema = z.object({
  decision: htsAssignedValidationDecisionSchema,
  decisionNotes: z.string().trim().max(4000).nullable().optional(),
  selectedAlternativeCode: z.string().trim().max(20).nullable().optional(),
  /** Explicit opt-in — never applied unless true. */
  applySelectedCodeToProduct: z.boolean().optional().default(false),
});
export type HtsAssignedValidationDecisionInput = z.infer<
  typeof htsAssignedValidationDecisionInputSchema
>;

export const htsAssignedValidationBulkSummarySchema = z.object({
  totalProducts: z.number().int().nonnegative(),
  productsWithHtsCodes: z.number().int().nonnegative(),
  appearsAppropriate: z.number().int().nonnegative(),
  plausibleReviewRequired: z.number().int().nonnegative(),
  potentialMismatches: z.number().int().nonnegative(),
  invalidOrOutdated: z.number().int().nonnegative(),
  needsMoreInformation: z.number().int().nonnegative(),
  manualReviewRequired: z.number().int().nonnegative(),
  notYetValidated: z.number().int().nonnegative(),
  results: z.array(htsAssignedValidationResultSchema),
});
export type HtsAssignedValidationBulkSummary = z.infer<
  typeof htsAssignedValidationBulkSummarySchema
>;

export function htsAssignedValidationStatusLabel(
  status: HtsAssignedValidationStatus,
) {
  switch (status) {
    case "appears_appropriate":
      return "HTS Code Appears Appropriate";
    case "plausible_review_required":
      return "Plausible — Review";
    case "potential_mismatch":
      return "Potential HTS Mismatch";
    case "invalid_not_found":
      return "Invalid Code";
    case "outdated_code":
      return "Outdated Code";
    case "insufficient_information":
      return "Needs More Information";
    case "manual_review_required":
      return "Manual Review Required";
    case "not_yet_validated":
      return "Not Yet Validated";
    default:
      return status;
  }
}

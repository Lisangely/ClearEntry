import { z } from "zod";

export const VERIFIED_CLASSIFICATION_STATUSES = [
  "current_edition_reviewed",
  "new_edition_review_required",
  "code_changed",
  "code_no_longer_present",
  "historical_classification",
  "marked_for_revalidation",
] as const;
export const verifiedClassificationStatusSchema = z.enum(
  VERIFIED_CLASSIFICATION_STATUSES,
);
export type VerifiedClassificationStatus = z.infer<
  typeof verifiedClassificationStatusSchema
>;

export const VERIFIED_MATCH_LABELS = [
  "exact_verified_product_match",
  "closely_comparable_verified_product",
  "similar_product_requires_review",
  "no_verified_match",
] as const;
export const verifiedMatchLabelSchema = z.enum(VERIFIED_MATCH_LABELS);
export type VerifiedMatchLabel = z.infer<typeof verifiedMatchLabelSchema>;

export const createVerifiedClassificationSchema = z.object({
  companyId: z.string().min(1),
  productId: z.string().min(1).optional(),
  originalDescription: z.string().trim().min(1).max(2000),
  normalizedDescription: z.string().trim().min(1).max(2000).optional(),
  manufacturer: z.string().trim().max(200).nullable().optional(),
  manufacturerPartNumber: z.string().trim().max(120).nullable().optional(),
  sku: z.string().trim().max(120).nullable().optional(),
  material: z.string().trim().max(200).nullable().optional(),
  primaryFunction: z.string().trim().max(400).nullable().optional(),
  intendedUse: z.string().trim().max(400).nullable().optional(),
  technicalCharacteristics: z.string().trim().max(2000).nullable().optional(),
  confirmedHtsCode: z.string().trim().min(4).max(20),
  htsEditionId: z.string().min(1).nullable().optional(),
  classificationExplanation: z.string().trim().max(4000).nullable().optional(),
  supportingEvidenceJson: z.string().max(20000).optional(),
  cbpRulingReferencesJson: z.string().max(4000).optional(),
  reviewerIdentifier: z.string().trim().max(120).nullable().optional(),
  importToken: z.string().trim().min(1).max(200),
});
export type CreateVerifiedClassificationInput = z.infer<
  typeof createVerifiedClassificationSchema
>;

export const searchVerifiedClassificationsSchema = z.object({
  q: z.string().trim().min(1).max(200).optional(),
  htsCode: z.string().trim().min(1).max(20).optional(),
  companyId: z.string().min(1).optional(),
  status: verifiedClassificationStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type SearchVerifiedClassificationsInput = z.input<
  typeof searchVerifiedClassificationsSchema
>;

export function normalizeClassificationDescription(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9%./\-\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function verifiedMatchLabelDisplay(label: VerifiedMatchLabel): string {
  switch (label) {
    case "exact_verified_product_match":
      return "Exact Verified Product Match";
    case "closely_comparable_verified_product":
      return "Closely Comparable Verified Product";
    case "similar_product_requires_review":
      return "Similar Product — Requires Review";
    case "no_verified_match":
      return "No Verified Match";
    default:
      return label;
  }
}

export const hybridSemanticSearchSchema = z.object({
  query: z.string().trim().min(1).max(500),
  editionId: z.string().min(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type HybridSemanticSearchInput = z.infer<
  typeof hybridSemanticSearchSchema
>;

export const saveVerifiedFromConfirmationSchema = z.object({
  recommendationRunId: z.string().min(1).optional(),
  selectedHtsCode: z.string().trim().min(4).max(20),
  reviewerIdentifier: z.string().trim().max(120).nullable().optional(),
  explanation: z.string().trim().max(4000).nullable().optional(),
  importToken: z.string().trim().min(1).max(200),
});
export type SaveVerifiedFromConfirmationInput = z.infer<
  typeof saveVerifiedFromConfirmationSchema
>;

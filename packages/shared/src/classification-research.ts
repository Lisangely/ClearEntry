import { z } from "zod";
import { productClassificationAttributesSchema } from "./hts-recommendations";

export const CLASSIFICATION_EVIDENCE_TYPES = [
  "hts_hierarchy",
  "legal_note",
  "gri_consideration",
  "cbp_ruling",
  "product_attribute",
  "user_note",
] as const;
export const classificationEvidenceTypeSchema = z.enum(
  CLASSIFICATION_EVIDENCE_TYPES,
);
export type ClassificationEvidenceType = z.infer<
  typeof classificationEvidenceTypeSchema
>;

export const CLASSIFICATION_EVIDENCE_REVIEW_STATUSES = [
  "suggested",
  "accepted",
  "rejected",
  "needs_review",
] as const;
export const classificationEvidenceReviewStatusSchema = z.enum(
  CLASSIFICATION_EVIDENCE_REVIEW_STATUSES,
);
export type ClassificationEvidenceReviewStatus = z.infer<
  typeof classificationEvidenceReviewStatusSchema
>;

export const HTS_LEGAL_NOTE_TYPES = [
  "section_note",
  "chapter_note",
  "subheading_note",
  "additional_us_note",
  "general_note",
] as const;
export const htsLegalNoteTypeSchema = z.enum(HTS_LEGAL_NOTE_TYPES);
export type HtsLegalNoteType = z.infer<typeof htsLegalNoteTypeSchema>;

export const GRI_RULE_CODES = [
  "GRI1",
  "GRI2",
  "GRI3",
  "GRI4",
  "GRI5",
  "GRI6",
] as const;
export const griRuleCodeSchema = z.enum(GRI_RULE_CODES);
export type GriRuleCode = z.infer<typeof griRuleCodeSchema>;

export const productClassificationProfileSchema = z.object({
  productType: z.string().trim().max(200).nullable().optional(),
  primaryFunction: z.string().trim().max(400).nullable().optional(),
  intendedUse: z.string().trim().max(400).nullable().optional(),
  material: z.string().trim().max(200).nullable().optional(),
  construction: z.string().trim().max(400).nullable().optional(),
  composition: z.string().trim().max(400).nullable().optional(),
  capacity: z.string().trim().max(80).nullable().optional(),
  dimensions: z.string().trim().max(200).nullable().optional(),
  weight: z.string().trim().max(80).nullable().optional(),
  technicalSpecs: z.string().trim().max(1000).nullable().optional(),
  powerRating: z.string().trim().max(120).nullable().optional(),
  isCompleteUnit: z.boolean().nullable().optional(),
  articleRole: z
    .enum(["complete_article", "part", "accessory", "unknown"])
    .nullable()
    .optional(),
  verifiedAttributeKeys: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
});
export type ProductClassificationProfileInput = z.infer<
  typeof productClassificationProfileSchema
>;

export const updateProductClassificationProfileSchema =
  productClassificationProfileSchema.extend({
    mergeWithAttributes: z.boolean().optional(),
  });
export type UpdateProductClassificationProfileInput = z.infer<
  typeof updateProductClassificationProfileSchema
>;

/** Map profile fields into existing classification attributes without inventing values. */
export function profileToClassificationAttributes(
  profile: ProductClassificationProfileInput,
) {
  return productClassificationAttributesSchema.parse({
    productType: profile.productType ?? null,
    intendedUse: profile.intendedUse ?? null,
    material: profile.material ?? null,
    composition: profile.composition ?? null,
    capacityRaw: profile.capacity ?? null,
    dimensions: profile.dimensions ?? null,
    weight: profile.weight ?? null,
    technicalSpecs: profile.technicalSpecs ?? null,
    powerRating: profile.powerRating ?? null,
    isCompleteUnit: profile.isCompleteUnit ?? null,
    notes: profile.notes ?? null,
  });
}

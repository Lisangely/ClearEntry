import { z } from "zod";

export const PRODUCT_COMPLIANCE_RULE_VERSION = "local-v1" as const;

export const PRODUCT_COMPLIANCE_WARNING_TYPES = [
  "metal_worksheet",
  "fda_review",
  "usmca_origin",
] as const;
export const productComplianceWarningTypeSchema = z.enum(
  PRODUCT_COMPLIANCE_WARNING_TYPES,
);
export type ProductComplianceWarningType = z.infer<
  typeof productComplianceWarningTypeSchema
>;

export const PRODUCT_COMPLIANCE_EVIDENCE_TYPES = [
  "explicit",
  "inferred",
  "verified_rule",
  "manual",
] as const;
export const productComplianceEvidenceTypeSchema = z.enum(
  PRODUCT_COMPLIANCE_EVIDENCE_TYPES,
);
export type ProductComplianceEvidenceType = z.infer<
  typeof productComplianceEvidenceTypeSchema
>;

export const PRODUCT_COMPLIANCE_WARNING_STATUSES = [
  "potential",
  "requires_information",
  "under_review",
  "resolved",
  "not_applicable",
] as const;
export const productComplianceWarningStatusSchema = z.enum(
  PRODUCT_COMPLIANCE_WARNING_STATUSES,
);
export type ProductComplianceWarningStatus = z.infer<
  typeof productComplianceWarningStatusSchema
>;

export const METAL_CONTENT_STATUSES = [
  "confirmed",
  "suspected",
  "unknown",
  "none_indicated",
  "review_completed",
] as const;
export const metalContentStatusSchema = z.enum(METAL_CONTENT_STATUSES);
export type MetalContentStatus = z.infer<typeof metalContentStatusSchema>;

export const FDA_SUSPECTED_CATEGORIES = [
  "food",
  "drug",
  "biologic_vaccine",
  "medical_device",
  "cosmetic",
  "radiation_emitting",
  "tobacco",
  "dietary_supplement",
  "animal_feed",
  "food_contact",
  "usda_agency_review",
  "other_fda",
] as const;
export const fdaSuspectedCategorySchema = z.enum(FDA_SUSPECTED_CATEGORIES);
export type FdaSuspectedCategory = z.infer<typeof fdaSuspectedCategorySchema>;

export const USMCA_REVIEW_STATUSES = [
  "not_evaluated",
  "potentially_relevant",
  "certification_requested",
  "certification_uploaded",
  "certification_under_review",
  "eligibility_confirmed",
  "not_applicable",
] as const;
export const usmcaReviewStatusSchema = z.enum(USMCA_REVIEW_STATUSES);
export type UsmcaReviewStatus = z.infer<typeof usmcaReviewStatusSchema>;

const nullableBoolean = z.boolean().nullable().optional();
const nullablePercentage = z
  .number()
  .min(0)
  .max(100)
  .nullable()
  .optional();

export const productMaterialProfileSchema = z.object({
  materialComposition: z.string().trim().max(1000).nullable().optional(),
  containsSteel: nullableBoolean,
  containsAluminum: nullableBoolean,
  containsCopper: nullableBoolean,
  containsOtherMetal: nullableBoolean,
  steelPercentage: nullablePercentage,
  aluminumPercentage: nullablePercentage,
  copperPercentage: nullablePercentage,
  materialCompositionVerified: z.boolean().optional().default(false),
  materialEvidenceSource: z.string().trim().max(500).nullable().optional(),
  metalWeight: z.number().nonnegative().nullable().optional(),
  totalProductWeight: z.number().nonnegative().nullable().optional(),
  applicableMetalValue: z.number().nonnegative().nullable().optional(),
  countryOfMeltAndPour: z.string().trim().max(100).nullable().optional(),
  countryOfSmeltAndCast: z.string().trim().max(100).nullable().optional(),
});
export type ProductMaterialProfile = z.infer<
  typeof productMaterialProfileSchema
>;

export const updateProductMaterialProfileSchema =
  productMaterialProfileSchema.partial();
export type UpdateProductMaterialProfileInput = z.infer<
  typeof updateProductMaterialProfileSchema
>;

export const productComplianceWarningSchema = z.object({
  id: z.string(),
  productId: z.string(),
  shipmentId: z.string(),
  warningType: productComplianceWarningTypeSchema,
  fingerprint: z.string(),
  title: z.string(),
  explanation: z.string(),
  evidenceType: productComplianceEvidenceTypeSchema,
  status: productComplianceWarningStatusSchema,
  category: z.string().nullable(),
  metalStatus: metalContentStatusSchema.nullable(),
  fdaCategory: fdaSuspectedCategorySchema.nullable(),
  usmcaStatus: usmcaReviewStatusSchema.nullable(),
  missingInformation: z.array(z.string()),
  sourceReferences: z.array(z.string()),
  details: z.record(z.string(), z.unknown()).optional(),
  htsCode: z.string().nullable(),
  reviewNotes: z.string().nullable(),
  ruleVersion: z.string(),
  outdated: z.boolean(),
  generatedAt: z.string(),
  updatedAt: z.string(),
  resolvedAt: z.string().nullable(),
  productSku: z.string().optional(),
  productDescription: z.string().optional(),
});
export type ProductComplianceWarning = z.infer<
  typeof productComplianceWarningSchema
>;

export const updateComplianceWarningSchema = z.object({
  status: productComplianceWarningStatusSchema.optional(),
  reviewNotes: z.string().trim().max(2000).nullable().optional(),
  usmcaStatus: usmcaReviewStatusSchema.optional(),
  metalStatus: metalContentStatusSchema.optional(),
});
export type UpdateComplianceWarningInput = z.infer<
  typeof updateComplianceWarningSchema
>;

export const shipmentComplianceSummarySchema = z.object({
  productsScreened: z.number().int().nonnegative(),
  metalWorksheetWarnings: z.number().int().nonnegative(),
  fdaWarnings: z.number().int().nonnegative(),
  usmcaReviews: z.number().int().nonnegative(),
  unresolvedWarnings: z.number().int().nonnegative(),
  warnings: z.array(productComplianceWarningSchema),
});
export type ShipmentComplianceSummary = z.infer<
  typeof shipmentComplianceSummarySchema
>;

export function productComplianceWarningTitle(
  type: ProductComplianceWarningType,
) {
  switch (type) {
    case "metal_worksheet":
      return "May Need Steel Worksheet";
    case "fda_review":
      return "May Need FDA";
    case "usmca_origin":
      return "USMCA Review";
    default:
      return type;
  }
}

export const FDA_IMPORT_PROGRAM_URL =
  "https://www.fda.gov/industry/import-program-food-and-drug-administration-fda/importing-fda-regulated-products";

export const USMCA_CBP_FAQ_URL = "https://trade.cbp.gov/USMCA/s/faqs";

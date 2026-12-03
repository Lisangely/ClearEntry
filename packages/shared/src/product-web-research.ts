import { z } from "zod";

export const PRODUCT_WEB_RESEARCH_PROVIDERS = ["brave_search", "none"] as const;
export const productWebResearchProviderSchema = z.enum(
  PRODUCT_WEB_RESEARCH_PROVIDERS,
);
export type ProductWebResearchProvider = z.infer<
  typeof productWebResearchProviderSchema
>;

export const PRODUCT_WEB_MATCH_LEVELS = [
  "exact_product_match",
  "likely_same_product",
  "similar_name_only",
  "unrelated_or_unclear",
] as const;
export const productWebMatchLevelSchema = z.enum(PRODUCT_WEB_MATCH_LEVELS);
export type ProductWebMatchLevel = z.infer<typeof productWebMatchLevelSchema>;

export const PRODUCT_FACT_CONFIDENCE = [
  "observed_in_source",
  "inferred_from_source",
  "uncertain",
] as const;
export const productFactConfidenceSchema = z.enum(PRODUCT_FACT_CONFIDENCE);
export type ProductFactConfidence = z.infer<typeof productFactConfidenceSchema>;

export const productWebResearchSourceSchema = z.object({
  title: z.string(),
  url: z.string().url(),
  snippet: z.string(),
  matchLevel: productWebMatchLevelSchema,
  matchExplanation: z.string(),
});
export type ProductWebResearchSource = z.infer<
  typeof productWebResearchSourceSchema
>;

export const productWebResearchFactSchema = z.object({
  key: z.string(),
  label: z.string(),
  value: z.string(),
  confidence: productFactConfidenceSchema,
  sourceUrls: z.array(z.string().url()).default([]),
  notes: z.string().nullable().optional(),
});
export type ProductWebResearchFact = z.infer<
  typeof productWebResearchFactSchema
>;

export const productWebResearchInterpretationSchema = z.object({
  productType: z.string().nullable(),
  primaryFunction: z.string().nullable(),
  intendedUse: z.string().nullable(),
  material: z.string().nullable(),
  components: z.string().nullable(),
  technicalCharacteristics: z.string().nullable(),
  productCategory: z.string().nullable(),
  facts: z.array(productWebResearchFactSchema).default([]),
  caveats: z.array(z.string()).default([]),
});
export type ProductWebResearchInterpretation = z.infer<
  typeof productWebResearchInterpretationSchema
>;

export const requestProductWebResearchSchema = z.object({
  /** Force a fresh provider call, bypassing cache. */
  forceRefresh: z.boolean().optional().default(false),
  /** Optional overrides — never include shipment/customer PII. */
  productName: z.string().trim().max(200).nullable().optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  sku: z.string().trim().max(120).nullable().optional(),
  manufacturer: z.string().trim().max(200).nullable().optional(),
  brand: z.string().trim().max(200).nullable().optional(),
  modelNumber: z.string().trim().max(120).nullable().optional(),
});
export type RequestProductWebResearchInput = z.input<
  typeof requestProductWebResearchSchema
>;

export const confirmProductWebResearchSchema = z.object({
  researchId: z.string().min(1),
  acceptedSourceUrls: z.array(z.string().url()).max(20).default([]),
  confirmedFacts: z
    .array(
      z.object({
        key: z.string().min(1).max(80),
        value: z.string().trim().min(1).max(1000),
        confidence: productFactConfidenceSchema.optional(),
      }),
    )
    .max(40)
    .default([]),
  /** When true, merge confirmed facts into classification profile/attributes. */
  applyToClassificationProfile: z.boolean().optional().default(true),
  /** When true, immediately rerun HTS recommendations after save. */
  rerunRecommendations: z.boolean().optional().default(true),
  limit: z.coerce.number().int().min(1).max(25).optional(),
});
export type ConfirmProductWebResearchInput = z.input<
  typeof confirmProductWebResearchSchema
>;

export const rejectProductWebResearchSchema = z.object({
  researchId: z.string().min(1),
  reason: z.string().trim().max(1000).nullable().optional(),
});
export type RejectProductWebResearchInput = z.input<
  typeof rejectProductWebResearchSchema
>;

export function productWebMatchLevelDisplay(level: ProductWebMatchLevel): string {
  switch (level) {
    case "exact_product_match":
      return "Exact Product Match";
    case "likely_same_product":
      return "Likely Same Product";
    case "similar_name_only":
      return "Similar Name Only";
    case "unrelated_or_unclear":
      return "Unrelated or Unclear";
    default:
      return level;
  }
}

export const PRODUCT_WEB_RESEARCH_AUTO_STATUSES = [
  "pending",
  "researching",
  "completed",
  "needs_review",
  "failed",
  "not_configured",
  "skipped",
] as const;
export const productWebResearchAutoStatusSchema = z.enum(
  PRODUCT_WEB_RESEARCH_AUTO_STATUSES,
);
export type ProductWebResearchAutoStatus = z.infer<
  typeof productWebResearchAutoStatusSchema
>;

export const PRODUCT_WEB_RESEARCH_TRIGGERS = [
  "product_import",
  "product_create",
  "product_update",
  "hts_ambiguous",
  "hts_weak_candidates",
  "missing_characteristics",
  "manual_retry",
] as const;
export const productWebResearchTriggerSchema = z.enum(
  PRODUCT_WEB_RESEARCH_TRIGGERS,
);
export type ProductWebResearchTrigger = z.infer<
  typeof productWebResearchTriggerSchema
>;

export function productWebResearchAutoStatusDisplay(
  status: ProductWebResearchAutoStatus,
): string {
  switch (status) {
    case "pending":
      return "Pending";
    case "researching":
      return "Researching";
    case "completed":
      return "Completed";
    case "needs_review":
      return "Needs Review";
    case "failed":
      return "Failed";
    case "not_configured":
      return "Not Configured";
    case "skipped":
      return "Skipped";
    default:
      return status;
  }
}

export const productWebResearchAvailabilitySchema = z.object({
  available: z.boolean(),
  provider: productWebResearchProviderSchema,
  reason: z.string().nullable(),
  dailyLimit: z.number().int().positive().nullable(),
  requestsUsedToday: z.number().int().nonnegative().nullable(),
  cacheTtlHours: z.number().int().positive().nullable(),
  /** Automatic Product Research setting (Enabled / Disabled). */
  automaticResearchEnabled: z.boolean().optional().default(true),
});
export type ProductWebResearchAvailability = z.infer<
  typeof productWebResearchAvailabilitySchema
>;

export const productWebResearchAutoRunSchema = z.object({
  id: z.string(),
  productId: z.string(),
  status: productWebResearchAutoStatusSchema,
  trigger: productWebResearchTriggerSchema,
  queryFingerprint: z.string().nullable(),
  researchCacheId: z.string().nullable(),
  enrichedProfileId: z.string().nullable(),
  message: z.string().nullable(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProductWebResearchAutoRun = z.infer<
  typeof productWebResearchAutoRunSchema
>;

export const productEnrichedProfileSchema = z.object({
  id: z.string(),
  productId: z.string(),
  researchId: z.string().nullable(),
  status: z.enum(["draft", "confirmed", "rejected"]),
  productType: z.string().nullable(),
  primaryFunction: z.string().nullable(),
  intendedUse: z.string().nullable(),
  material: z.string().nullable(),
  components: z.string().nullable(),
  technicalCharacteristics: z.string().nullable(),
  productCategory: z.string().nullable(),
  confirmedFacts: z.array(productWebResearchFactSchema),
  acceptedSourceUrls: z.array(z.string().url()),
  caveats: z.array(z.string()),
  originalDescriptionSnapshot: z.string().nullable(),
  confirmedAt: z.string().nullable(),
  rejectedAt: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ProductEnrichedProfile = z.infer<
  typeof productEnrichedProfileSchema
>;

export const productWebResearchResultSchema = z.object({
  researchId: z.string(),
  productId: z.string(),
  provider: productWebResearchProviderSchema,
  status: z.enum(["completed", "failed", "unavailable"]),
  cached: z.boolean(),
  queryText: z.string(),
  sources: z.array(productWebResearchSourceSchema),
  interpretation: productWebResearchInterpretationSchema,
  message: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
  enrichedProfile: productEnrichedProfileSchema.nullable().optional(),
});
export type ProductWebResearchResult = z.infer<
  typeof productWebResearchResultSchema
>;

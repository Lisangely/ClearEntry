import { z } from "zod";

/** Source label for client refs promoted from runtime approvals/corrections. */
export const RUNTIME_APPROVAL_LEARNING_LABEL = "Runtime Approval Learning";

/** Source label for client refs promoted from product field corrections with HTS. */
export const RUNTIME_CORRECTION_LEARNING_LABEL = "Runtime Correction Learning";

export const LEARNING_TRUST_CATEGORIES = [
  "observation",
  "correction",
  "suggestion",
  "verified_approval",
  "auto_approved_outcome",
] as const;
export type LearningTrustCategory = (typeof LEARNING_TRUST_CATEGORIES)[number];

export const LEARNING_EVENT_TYPES = [
  "extraction_approved",
  "extraction_line_corrected",
  "product_fields_corrected",
  "hts_manual_confirmed",
  "hts_auto_approved",
  "hts_overridden",
  "hts_reopened",
  "candidate_rejected_scope",
] as const;
export type LearningEventType = (typeof LEARNING_EVENT_TYPES)[number];

export const learningTrustCategorySchema = z.enum(LEARNING_TRUST_CATEGORIES);
export const learningEventTypeSchema = z.enum(LEARNING_EVENT_TYPES);

export const learningEventSchema = z.object({
  id: z.string().min(1),
  companyId: z.string().min(1),
  shipmentId: z.string().nullable(),
  productId: z.string().nullable(),
  eventType: learningEventTypeSchema,
  trustCategory: learningTrustCategorySchema,
  beforeJson: z.unknown().nullable(),
  afterJson: z.unknown().nullable(),
  htsBefore: z.string().nullable(),
  htsAfter: z.string().nullable(),
  recommendationRunId: z.string().nullable(),
  sourceDocumentId: z.string().nullable(),
  sourceExtractionId: z.string().nullable(),
  actorUserId: z.string().nullable(),
  idempotencyKey: z.string().min(1),
  createdAt: z.string(),
});
export type LearningEvent = z.infer<typeof learningEventSchema>;

export const recordLearningEventInputSchema = z.object({
  companyId: z.string().trim().min(1),
  shipmentId: z.string().trim().min(1).nullable().optional(),
  productId: z.string().trim().min(1).nullable().optional(),
  eventType: learningEventTypeSchema,
  trustCategory: learningTrustCategorySchema,
  beforeJson: z.unknown().nullable().optional(),
  afterJson: z.unknown().nullable().optional(),
  htsBefore: z.string().nullable().optional(),
  htsAfter: z.string().nullable().optional(),
  recommendationRunId: z.string().nullable().optional(),
  sourceDocumentId: z.string().nullable().optional(),
  sourceExtractionId: z.string().nullable().optional(),
  actorUserId: z.string().nullable().optional(),
  idempotencyKey: z.string().trim().min(1).max(200),
});
export type RecordLearningEventInput = z.infer<
  typeof recordLearningEventInputSchema
>;

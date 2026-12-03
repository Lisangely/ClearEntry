import { z } from "zod";

export const CLASSIFICATION_QUESTION_STATUSES = [
  "pending",
  "answered",
  "skipped",
  "outdated",
] as const;
export const classificationQuestionStatusSchema = z.enum(
  CLASSIFICATION_QUESTION_STATUSES,
);
export type ClassificationQuestionStatus = z.infer<
  typeof classificationQuestionStatusSchema
>;

export const CLASSIFICATION_ANSWER_SOURCES = [
  "user",
  "imported_document",
  "system_inferred",
] as const;
export const classificationAnswerSourceSchema = z.enum(
  CLASSIFICATION_ANSWER_SOURCES,
);
export type ClassificationAnswerSource = z.infer<
  typeof classificationAnswerSourceSchema
>;

export const clarificationQuestionSchema = z.object({
  id: z.string(),
  productId: z.string(),
  recommendationRunId: z.string().nullable().optional(),
  question: z.string(),
  attributeKey: z.string(),
  explanation: z.string(),
  relatedCandidateCodes: z.array(z.string()).default([]),
  answerOptions: z.array(z.string()).default([]),
  allowFreeText: z.boolean().default(true),
  status: classificationQuestionStatusSchema,
  priority: z.number().int().default(0),
});
export type ClarificationQuestion = z.infer<typeof clarificationQuestionSchema>;

export const submitClarificationAnswersSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.string().min(1),
        answerValue: z.string().trim().min(1).max(1000),
        answerSource: classificationAnswerSourceSchema.optional().default("user"),
      }),
    )
    .min(1)
    .max(40),
  rerunRecommendations: z.boolean().optional().default(true),
  description: z.string().trim().max(1000).optional(),
  limit: z.coerce.number().int().min(1).max(25).optional(),
});
export type SubmitClarificationAnswersInput = z.input<
  typeof submitClarificationAnswersSchema
>;

import { z } from "zod";

export const DOCUMENT_LAYOUT_KINDS = [
  "commercial_invoice",
  "packing_list",
  "customs_product_list",
  "other",
] as const;
export type DocumentLayoutKind = (typeof DOCUMENT_LAYOUT_KINDS)[number];

export const documentLayoutFingerprintSchema = z.object({
  id: z.string().min(1),
  companyId: z.string().min(1),
  documentKind: z.enum(DOCUMENT_LAYOUT_KINDS),
  fingerprintHash: z.string().min(1),
  mappingJson: z.record(z.string(), z.string()),
  boundaryHintsJson: z.record(z.string(), z.unknown()).nullable(),
  version: z.number().int().positive(),
  trustCategory: z.enum(["observation", "correction", "suggestion"]),
  enabled: z.boolean(),
  sourceExtractionId: z.string().nullable(),
  disabledAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type DocumentLayoutFingerprint = z.infer<
  typeof documentLayoutFingerprintSchema
>;

export const learningRejectedScopeSchema = z.object({
  id: z.string().min(1),
  companyId: z.string().min(1),
  productFingerprint: z.string().min(1),
  rejectedHtsCode: z.string().min(1),
  normalizedRejectedHts: z.string().min(1),
  confirmedHtsCode: z.string().nullable(),
  productName: z.string().nullable(),
  sourceEventId: z.string().nullable(),
  createdAt: z.string(),
});
export type LearningRejectedScope = z.infer<typeof learningRejectedScopeSchema>;

export const learningBackfillPreviewSchema = z.object({
  companyId: z.string().trim().min(1),
});
export type LearningBackfillPreviewInput = z.infer<
  typeof learningBackfillPreviewSchema
>;

export interface LearningBackfillPreviewResult {
  companyId: string;
  dryRun: true;
  candidates: {
    confirmedReviews: number;
    autoApprovedOutcomes: number;
    productsWithWorkingHts: number;
    rejectedScopeRows: number;
    layoutFingerprintsFromExtractions: number;
  };
  wouldPromoteClientRefs: number;
  wouldRecordEvents: number;
  conflicts: number;
  message: string;
}

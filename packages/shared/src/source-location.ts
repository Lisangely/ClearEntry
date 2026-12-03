import { z } from "zod";

export const sourceBoundingBoxSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});
export type SourceBoundingBox = z.infer<typeof sourceBoundingBoxSchema>;

export const sourceLocationSchema = z.object({
  documentId: z.string().nullable().optional(),
  pageNumber: z.number().int().positive(),
  boundingBox: sourceBoundingBoxSchema.nullable(),
  coordinateSystem: z.literal("normalized").default("normalized"),
  sourceText: z.string().nullable().optional(),
  confidence: z.number().nullable().optional(),
  extractionMethod: z.string().nullable().optional(),
});
export type SourceLocation = z.infer<typeof sourceLocationSchema>;

export const fieldReviewStatusSchema = z.enum([
  "extracted",
  "needs_review",
  "missing",
  "ambiguous",
  "manually_corrected",
  "approved",
]);
export type FieldReviewStatus = z.infer<typeof fieldReviewStatusSchema>;

export function mergeBoundingBoxes(
  boxes: Array<SourceLocation["boundingBox"]>,
): SourceLocation["boundingBox"] {
  const valid = boxes.filter(
    (box): box is NonNullable<SourceLocation["boundingBox"]> => box != null,
  );
  if (valid.length === 0) return null;
  const minX = Math.min(...valid.map((box) => box.x));
  const minY = Math.min(...valid.map((box) => box.y));
  const maxX = Math.max(...valid.map((box) => box.x + box.width));
  const maxY = Math.max(...valid.map((box) => box.y + box.height));
  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

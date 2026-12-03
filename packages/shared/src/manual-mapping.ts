import { z } from "zod";
import { sourceBoundingBoxSchema, sourceLocationSchema } from "./source-location";

export const manualMappingMethodSchema = z.enum([
  "ocr_text_selection",
  "region_selection",
  "region_ocr",
  "manual_entry",
]);
export type ManualMappingMethod = z.infer<typeof manualMappingMethodSchema>;

export const manualSourceMappingSchema = z.object({
  id: z.string().min(1),
  documentId: z.string().min(1),
  extractionId: z.string().min(1),
  fieldPath: z.string().min(1).max(120),
  lineItemId: z.string().min(1).max(120).optional(),
  originalValue: z.unknown().optional(),
  selectedText: z.string().max(4000),
  correctedValue: z.union([z.string(), z.number(), z.null()]),
  sourcePage: z.number().int().positive(),
  boundingBoxes: z.array(sourceBoundingBoxSchema).max(40),
  method: manualMappingMethodSchema,
  createdAt: z.string().datetime({ offset: true }).or(z.string().min(1)),
  revertedAt: z.string().nullable().optional(),
});
export type ManualSourceMapping = z.infer<typeof manualSourceMappingSchema>;

/** Allowed header fields by extraction kind — never accept arbitrary DB columns. */
export const INVOICE_ASSIGNABLE_FIELDS = [
  "invoiceNumber",
  "invoiceDate",
  "supplier",
  "consignee",
  "currency",
  "countryOfOrigin",
  "invoiceTotal",
  "incoterms",
  "purchaseOrderReference",
] as const;

export const PACKING_ASSIGNABLE_FIELDS = [
  "packingListNumber",
  "packingListDate",
  "supplier",
  "consignee",
  "shipmentReference",
  "countryOfOrigin",
  "totalPackages",
  "totalGrossWeight",
  "totalNetWeight",
  "weightUnit",
] as const;

export const TRANSPORT_ASSIGNABLE_FIELDS = [
  "documentNumber",
  "documentDate",
  "shipper",
  "consignee",
  "notifyParty",
  "carrier",
  "vesselName",
  "voyageNumber",
  "flightNumber",
  "portOfLoading",
  "portOfDischarge",
  "placeOfDelivery",
  "grossWeight",
  "totalPackages",
  "cargoDescription",
] as const;

export const LINE_ASSIGNABLE_CELLS = [
  "sku",
  "description",
  "productName",
  "quantity",
  "unitOfMeasure",
  "unitPrice",
  "lineTotal",
  "countryOfOrigin",
  "documentHtsCode",
  "fdaReference",
  "sectionLabel",
  "packages",
  "grossWeight",
  "netWeight",
] as const;

export type InvoiceAssignableField = (typeof INVOICE_ASSIGNABLE_FIELDS)[number];
export type LineAssignableCell = (typeof LINE_ASSIGNABLE_CELLS)[number];

export const assignManualMappingSchema = z
  .object({
    fieldPath: z.string().min(1).max(120),
    lineItemId: z.string().min(1).max(120).optional(),
    selectedText: z.string().trim().min(1).max(4000),
    correctedValue: z.union([z.string(), z.number(), z.null()]).optional(),
    sourcePage: z.number().int().positive(),
    boundingBoxes: z.array(sourceBoundingBoxSchema).max(40).default([]),
    method: manualMappingMethodSchema,
  })
  .superRefine((value, ctx) => {
    if (value.fieldPath.startsWith("lines.") && !value.lineItemId) {
      ctx.addIssue({
        code: "custom",
        message: "lineItemId is required when assigning a product line cell",
        path: ["lineItemId"],
      });
    }
  });
export type AssignManualMappingInput = z.infer<typeof assignManualMappingSchema>;

export const regionOcrRequestSchema = z.object({
  pageNumber: z.number().int().positive(),
  boundingBox: sourceBoundingBoxSchema,
});
export type RegionOcrRequest = z.infer<typeof regionOcrRequestSchema>;

export const regionOcrResponseSchema = z.object({
  data: z.object({
    text: z.string(),
    pageNumber: z.number().int().positive(),
    boundingBox: sourceBoundingBoxSchema,
    method: z.literal("region_ocr"),
    confidence: z.number().nullable(),
  }),
});

export const ocrSegmentSchema = z.object({
  id: z.string(),
  text: z.string(),
  pageNumber: z.number().int().positive(),
  boundingBox: sourceBoundingBoxSchema.nullable(),
  confidence: z.number().nullable().optional(),
  readingOrder: z.number().int().nonnegative().optional(),
});
export type OcrSegmentDto = z.infer<typeof ocrSegmentSchema>;

export function isAssignableInvoiceField(
  fieldPath: string,
): fieldPath is InvoiceAssignableField {
  return (INVOICE_ASSIGNABLE_FIELDS as readonly string[]).includes(fieldPath);
}

export function parseLineFieldPath(fieldPath: string): {
  lineItemId?: string;
  cell?: LineAssignableCell;
} {
  // lines.<lineKey>.<cell>
  const match = /^lines\.([^.]+)\.([^.]+)$/.exec(fieldPath);
  if (!match) return {};
  const cell = match[2]!;
  if (!(LINE_ASSIGNABLE_CELLS as readonly string[]).includes(cell)) {
    return {};
  }
  return { lineItemId: match[1], cell: cell as LineAssignableCell };
}

export const documentSelectionSchema = z.object({
  text: z.string(),
  pageNumber: z.number().int().positive(),
  boundingBoxes: z.array(sourceBoundingBoxSchema),
  method: manualMappingMethodSchema,
  segmentIds: z.array(z.string()).optional(),
  source: sourceLocationSchema.nullable().optional(),
});
export type DocumentSelection = z.infer<typeof documentSelectionSchema>;

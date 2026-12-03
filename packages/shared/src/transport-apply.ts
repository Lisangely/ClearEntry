import { z } from "zod";

export const SHIPMENT_TRANSPORT_APPLY_FIELDS = [
  "billOfLadingNumber",
  "supplier",
  "consignee",
  "containerNumber",
  "transportationMode",
] as const;

export type ShipmentTransportApplyField =
  (typeof SHIPMENT_TRANSPORT_APPLY_FIELDS)[number];

export const transportFieldDiffStatusSchema = z.enum([
  "same",
  "different",
  "missing_extracted",
  "missing_current",
  "both_empty",
]);
export type TransportFieldDiffStatus = z.infer<
  typeof transportFieldDiffStatusSchema
>;

export const transportFieldComparisonSchema = z.object({
  field: z.enum(SHIPMENT_TRANSPORT_APPLY_FIELDS),
  label: z.string(),
  currentValue: z.string().nullable(),
  extractedValue: z.string().nullable(),
  proposedValue: z.string().nullable(),
  status: transportFieldDiffStatusSchema,
  selectedByDefault: z.boolean(),
});
export type TransportFieldComparison = z.infer<
  typeof transportFieldComparisonSchema
>;

export const applyTransportFieldsSchema = z.object({
  extractionId: z.string().min(1),
  expectedShipmentUpdatedAt: z.string().datetime(),
  fields: z
    .array(
      z.object({
        field: z.enum(SHIPMENT_TRANSPORT_APPLY_FIELDS),
        value: z.string().trim().nullable(),
      }),
    )
    .min(1, "Select at least one field to apply"),
});
export type ApplyTransportFieldsInput = z.infer<
  typeof applyTransportFieldsSchema
>;

export interface ApplyTransportFieldsResponse {
  data: {
    shipmentId: string;
    appliedFields: string[];
    previousValues: Record<string, string | null>;
    newValues: Record<string, string | null>;
    updatedAt: string;
  };
}

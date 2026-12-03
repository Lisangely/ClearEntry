import { z } from "zod";
import {
  fieldReviewStatusSchema,
  sourceLocationSchema,
} from "./source-location";

export const extractedTransportDocumentSchema = z.object({
  documentNumber: z.string().nullable(),
  documentDate: z.string().nullable(),
  shipper: z.string().nullable(),
  consignee: z.string().nullable(),
  notifyParty: z.string().nullable(),
  carrier: z.string().nullable(),
  vesselName: z.string().nullable(),
  voyageNumber: z.string().nullable(),
  flightNumber: z.string().nullable(),
  portOfLoading: z.string().nullable(),
  portOfDischarge: z.string().nullable(),
  placeOfDelivery: z.string().nullable(),
  containerNumbers: z.array(z.string()).default([]),
  sealNumbers: z.array(z.string()).default([]),
  totalPackages: z.number().nullable(),
  grossWeight: z.number().nullable(),
  weightUnit: z.string().nullable(),
  cargoDescription: z.string().nullable(),
  mode: z.enum(["ocean", "air", "unknown"]).default("unknown"),
  fieldSources: z.record(z.string(), sourceLocationSchema.nullable()).optional(),
  fieldStatuses: z.record(z.string(), fieldReviewStatusSchema).optional(),
});
export type ExtractedTransportDocument = z.infer<
  typeof extractedTransportDocumentSchema
>;

export const updateTransportDraftSchema = extractedTransportDocumentSchema
  .partial()
  .extend({
    acknowledgeWarnings: z.boolean().optional(),
    applyToShipment: z.boolean().optional().default(false),
  });
export type UpdateTransportDraftInput = z.infer<
  typeof updateTransportDraftSchema
>;

export function emptyTransportDocument(): ExtractedTransportDocument {
  return {
    documentNumber: null,
    documentDate: null,
    shipper: null,
    consignee: null,
    notifyParty: null,
    carrier: null,
    vesselName: null,
    voyageNumber: null,
    flightNumber: null,
    portOfLoading: null,
    portOfDischarge: null,
    placeOfDelivery: null,
    containerNumbers: [],
    sealNumbers: [],
    totalPackages: null,
    grossWeight: null,
    weightUnit: null,
    cargoDescription: null,
    mode: "unknown",
  };
}

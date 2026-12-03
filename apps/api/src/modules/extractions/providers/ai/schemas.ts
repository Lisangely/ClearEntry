import { z } from "zod";

const nullableString = z.string().nullable().optional();
const nullableNumber = z.number().nullable().optional();

export const aiInvoiceLineSchema = z.object({
  sku: nullableString,
  description: nullableString,
  quantity: nullableNumber,
  unitOfMeasure: nullableString,
  unitPrice: nullableNumber,
  lineTotal: nullableNumber,
  countryOfOrigin: nullableString,
  htsCode: nullableString,
  netWeight: nullableNumber,
  grossWeight: nullableNumber,
  uncertain: z.boolean().nullable().optional(),
  pageNumber: z.number().int().positive().nullable().optional(),
  sourceText: nullableString,
});

export const aiInvoiceResponseSchema = z.object({
  invoiceNumber: nullableString,
  invoiceDate: nullableString,
  supplier: nullableString,
  buyer: nullableString,
  consignee: nullableString,
  shipper: nullableString,
  currency: nullableString,
  countryOfOrigin: nullableString,
  countryOfExport: nullableString,
  incoterms: nullableString,
  invoiceTotal: nullableNumber,
  freightCharges: nullableNumber,
  insuranceCharges: nullableNumber,
  discounts: nullableNumber,
  otherCharges: nullableNumber,
  paymentTerms: nullableString,
  purchaseOrderReference: nullableString,
  lines: z.array(aiInvoiceLineSchema).default([]),
  warnings: z.array(z.string()).default([]),
  missingFields: z.array(z.string()).default([]),
});

export const aiPackingLineSchema = z.object({
  sku: nullableString,
  description: nullableString,
  quantity: nullableNumber,
  unitOfMeasure: nullableString,
  packages: nullableNumber,
  packageReferences: nullableString,
  grossWeight: nullableNumber,
  netWeight: nullableNumber,
  dimensions: nullableString,
  uncertain: z.boolean().nullable().optional(),
  pageNumber: z.number().int().positive().nullable().optional(),
  sourceText: nullableString,
});

export const aiPackingResponseSchema = z.object({
  packingListNumber: nullableString,
  packingListDate: nullableString,
  shipper: nullableString,
  consignee: nullableString,
  shipmentReference: nullableString,
  totalPackages: nullableNumber,
  totalGrossWeight: nullableNumber,
  totalNetWeight: nullableNumber,
  weightUnit: nullableString,
  lines: z.array(aiPackingLineSchema).default([]),
  warnings: z.array(z.string()).default([]),
  missingFields: z.array(z.string()).default([]),
});

export const aiTransportResponseSchema = z.object({
  documentNumber: nullableString,
  documentDate: nullableString,
  shipper: nullableString,
  consignee: nullableString,
  notifyParty: nullableString,
  carrier: nullableString,
  vesselName: nullableString,
  voyageNumber: nullableString,
  flightNumber: nullableString,
  portOfLoading: nullableString,
  portOfDischarge: nullableString,
  placeOfDelivery: nullableString,
  containerNumbers: z.array(z.string()).default([]),
  sealNumbers: z.array(z.string()).default([]),
  totalPackages: nullableNumber,
  grossWeight: nullableNumber,
  weightUnit: nullableString,
  cargoDescription: nullableString,
  mode: z.enum(["ocean", "air", "unknown"]).default("unknown"),
  warnings: z.array(z.string()).default([]),
  missingFields: z.array(z.string()).default([]),
});

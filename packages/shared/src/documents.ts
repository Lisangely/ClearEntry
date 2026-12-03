import { z } from "zod";

export const DOCUMENT_TYPES = [
  "commercial_invoice",
  "packing_list",
  "customs_product_list",
  "bill_of_lading",
  "air_waybill",
  "certificate_of_origin",
  "usmca_certificate_of_origin",
  "metal_content_worksheet",
  "fda_supporting_documentation",
  "tax_certificate",
  "purchase_order",
  "other",
] as const;

export const documentTypeSchema = z.enum(DOCUMENT_TYPES);
export type DocumentType = z.infer<typeof documentTypeSchema>;

export const ALLOWED_DOCUMENT_EXTENSIONS = [
  "pdf",
  "xlsx",
  "xls",
  "csv",
  "jpg",
  "jpeg",
  "png",
] as const;

export type AllowedDocumentExtension =
  (typeof ALLOWED_DOCUMENT_EXTENSIONS)[number];

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
  "text/plain",
  "image/jpeg",
  "image/png",
] as const;

export const createDocumentMetaSchema = z.object({
  documentType: documentTypeSchema,
  notes: z
    .string()
    .trim()
    .transform((value) => (value === "" ? null : value))
    .nullable()
    .optional(),
});

export const listShipmentDocumentsQuerySchema = z.object({
  search: z.string().trim().optional(),
  documentType: documentTypeSchema
    .or(z.literal("all"))
    .optional()
    .default("all"),
});

export const listDocumentsQuerySchema = z.object({
  search: z.string().trim().optional(),
  documentType: documentTypeSchema
    .or(z.literal("all"))
    .optional()
    .default("all"),
  companyId: z.string().trim().optional(),
  shipmentId: z.string().trim().optional(),
});

export type CreateDocumentMetaInput = z.infer<typeof createDocumentMetaSchema>;
export type ListShipmentDocumentsQuery = z.infer<
  typeof listShipmentDocumentsQuerySchema
>;
export type ListDocumentsQuery = z.infer<typeof listDocumentsQuerySchema>;

export interface DocumentShipmentSummary {
  id: string;
  reference: string;
}

export interface DocumentCompanySummary {
  id: string;
  name: string;
  code: string;
}

export interface ShipmentDocument {
  id: string;
  shipmentId: string;
  documentType: DocumentType;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  notes: string | null;
  uploadedAt: string;
  previewable: boolean;
  downloadUrl: string;
  shipment: DocumentShipmentSummary;
  company: DocumentCompanySummary;
}

export interface DocumentListResponse {
  data: ShipmentDocument[];
  meta: {
    documentCount: number;
  };
}

export interface DocumentResponse {
  data: ShipmentDocument;
  meta: {
    documentCount: number;
  };
}

export function documentTypeLabel(type: DocumentType) {
  switch (type) {
    case "commercial_invoice":
      return "Commercial Invoice";
    case "packing_list":
      return "Packing List";
    case "customs_product_list":
      return "Customs Product List";
    case "bill_of_lading":
      return "Bill of Lading";
    case "air_waybill":
      return "Air Waybill";
    case "certificate_of_origin":
      return "Certificate of Origin";
    case "usmca_certificate_of_origin":
      return "USMCA Certification of Origin";
    case "metal_content_worksheet":
      return "Steel / Metal Content Worksheet";
    case "fda_supporting_documentation":
      return "FDA Supporting Documentation";
    case "tax_certificate":
      return "Tax Certificate / Tax Documentation";
    case "purchase_order":
      return "Purchase Order";
    case "other":
      return "Other";
    default:
      return type;
  }
}

export function formatFileSize(bytes: number) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function isPreviewableMimeType(mimeType: string) {
  return (
    mimeType === "application/pdf" ||
    mimeType === "image/jpeg" ||
    mimeType === "image/png"
  );
}

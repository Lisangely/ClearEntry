/**
 * Allowed domain values for ClearEntry tables.
 * Enforced in the database with CHECK constraints where practical.
 */

export const COMPANY_STATUSES = ["active", "inactive", "archived"] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

export const SHIPMENT_STATUSES = [
  "draft",
  "in_progress",
  "under_review",
  "completed",
  "cancelled",
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const TRANSPORTATION_MODES = [
  "ocean",
  "air",
  "truck",
  "rail",
  "other",
] as const;
export type TransportationMode = (typeof TRANSPORTATION_MODES)[number];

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
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const EXTRACTION_STATUSES = [
  "pending",
  "extracting",
  "ready_for_review",
  "in_review",
  "approved",
  "rejected",
  "failed",
  "unsupported",
] as const;
export type ExtractionStatus = (typeof EXTRACTION_STATUSES)[number];
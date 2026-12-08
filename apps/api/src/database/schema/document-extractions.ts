import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { documents } from "./documents";
import { shipments } from "./shipments";

/**
 * Document extraction + review records for commercial invoices, packing lists,
 * and transport documents (BOL / AWB).
 */
export const documentExtractions = sqliteTable(
  "document_extractions",
  {
    id: text("id").primaryKey(),
    documentId: text("document_id")
      .notNull()
      .references(() => documents.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    status: text("status").notNull(),
    provider: text("provider").notNull(),
    format: text("format").notNull(),
    extractionKind: text("extraction_kind")
      .notNull()
      .default("commercial_invoice"),
    invoiceNumber: text("invoice_number"),
    invoiceDate: text("invoice_date"),
    supplier: text("supplier"),
    consignee: text("consignee"),
    currency: text("currency"),
    countryOfOrigin: text("country_of_origin"),
    invoiceTotalMinor: integer("invoice_total_minor"),
    packingListNumber: text("packing_list_number"),
    packingListDate: text("packing_list_date"),
    shipmentReference: text("shipment_reference"),
    totalPackages: real("total_packages"),
    totalGrossWeight: real("total_gross_weight"),
    totalNetWeight: real("total_net_weight"),
    weightUnit: text("weight_unit"),
    linesJson: text("lines_json").notNull(),
    originalInvoiceJson: text("original_invoice_json").notNull(),
    originalPackingJson: text("original_packing_json"),
    transportJson: text("transport_json"),
    originalTransportJson: text("original_transport_json"),
    jobId: text("job_id"),
    modelId: text("model_id"),
    detectedDocumentType: text("detected_document_type"),
    confirmedDocumentType: text("confirmed_document_type"),
    detectionMethod: text("detection_method"),
    detectionWarningsJson: text("detection_warnings_json")
      .notNull()
      .default("[]"),
    processingDurationMs: integer("processing_duration_ms"),
    textExtractionMethod: text("text_extraction_method"),
    warningsJson: text("warnings_json").notNull(),
    errorsJson: text("errors_json").notNull(),
    missingFieldsJson: text("missing_fields_json").notNull(),
    resultJson: text("result_json").notNull(),
    rawTextExcerpt: text("raw_text_excerpt"),
    /** Review-layer manual source mappings (does not overwrite original extraction). */
    manualMappingsJson: text("manual_mappings_json").notNull().default("[]"),
    warningsAcknowledged: integer("warnings_acknowledged", { mode: "boolean" })
      .notNull()
      .default(false),
    rejectedReason: text("rejected_reason"),
    importedProductIdsJson: text("imported_product_ids_json")
      .notNull()
      .default("[]"),
    importedAt: integer("imported_at", { mode: "timestamp_ms" }),
    rejectedAt: integer("rejected_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("document_extractions_document_id_idx").on(table.documentId),
    index("document_extractions_shipment_id_idx").on(table.shipmentId),
    index("document_extractions_status_idx").on(table.status),
    check(
      "document_extractions_status_check",
      sql`${table.status} in ('pending', 'extracting', 'ready_for_review', 'in_review', 'approved', 'rejected', 'failed', 'unsupported')`,
    ),
    check(
      "document_extractions_provider_check",
      sql`${table.provider} in ('local_deterministic', 'local_ocr', 'browser_ocr', 'openai_compatible', 'mock_ai')`,
    ),
    check(
      "document_extractions_format_check",
      sql`${table.format} in ('pdf', 'csv', 'xlsx', 'xls', 'image', 'unknown')`,
    ),
    check(
      "document_extractions_kind_check",
      sql`${table.extractionKind} in ('commercial_invoice', 'packing_list', 'customs_product_list', 'bill_of_lading', 'air_waybill', 'transport_document')`,
    ),
  ],
);

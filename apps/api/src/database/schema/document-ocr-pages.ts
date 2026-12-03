import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { documentExtractions } from "./document-extractions";
import { documents } from "./documents";

export const documentOcrPages = sqliteTable(
  "document_ocr_pages",
  {
    id: text("id").primaryKey(),
    documentId: text("document_id")
      .notNull()
      .references(() => documents.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    extractionId: text("extraction_id").references(() => documentExtractions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    jobId: text("job_id"),
    pageNumber: integer("page_number").notNull(),
    extractionMethod: text("extraction_method").notNull(),
    extractedText: text("extracted_text"),
    processingStatus: text("processing_status").notNull(),
    warningsJson: text("warnings_json").notNull().default("[]"),
    pageWidth: integer("page_width"),
    pageHeight: integer("page_height"),
    meanConfidence: real("mean_confidence"),
    hasSpatialData: integer("has_spatial_data", { mode: "boolean" })
      .notNull()
      .default(false),
    segmentsJson: text("segments_json").notNull().default("[]"),
    preprocessAppliedJson: text("preprocess_applied_json")
      .notNull()
      .default("[]"),
    processedAt: integer("processed_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("document_ocr_pages_document_id_idx").on(table.documentId),
    index("document_ocr_pages_extraction_id_idx").on(table.extractionId),
    check(
      "document_ocr_pages_method_check",
      sql`${table.extractionMethod} in ('pdf_text', 'local_ocr', 'skipped', 'failed')`,
    ),
    check(
      "document_ocr_pages_status_check",
      sql`${table.processingStatus} in ('completed', 'partial', 'failed', 'skipped')`,
    ),
  ],
);

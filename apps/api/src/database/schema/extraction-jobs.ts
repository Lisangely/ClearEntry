import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { documentExtractions } from "./document-extractions";
import { documents } from "./documents";
import { shipments } from "./shipments";

/**
 * Restart-safe local extraction job queue (Cloudflare Queues compatible later).
 */
export const extractionJobs = sqliteTable(
  "extraction_jobs",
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
    provider: text("provider"),
    model: text("model"),
    documentType: text("document_type").notNull(),
    detectionMethod: text("detection_method").notNull(),
    detectionWarningsJson: text("detection_warnings_json")
      .notNull()
      .default("[]"),
    progressLabel: text("progress_label").notNull().default("Pending"),
    attemptCount: integer("attempt_count").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(2),
    errorMessage: text("error_message"),
    extractionId: text("extraction_id").references(() => documentExtractions.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    preprocessingJson: text("preprocessing_json"),
    usageJson: text("usage_json"),
    force: integer("force", { mode: "boolean" }).notNull().default(false),
    startedAt: integer("started_at", { mode: "timestamp_ms" }),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("extraction_jobs_document_id_idx").on(table.documentId),
    index("extraction_jobs_status_idx").on(table.status),
    index("extraction_jobs_shipment_id_idx").on(table.shipmentId),
    check(
      "extraction_jobs_status_check",
      sql`${table.status} in ('pending', 'preparing', 'extracting_text', 'ai_processing', 'validating', 'completed', 'partial', 'failed', 'cancelled')`,
    ),
  ],
);

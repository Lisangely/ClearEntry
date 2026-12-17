import { sql } from "drizzle-orm";
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { companies } from "./companies";

/**
 * Append-only continuous-learning feedback stream.
 * Written only on save/approve paths — never drafts or page views.
 */
export const learningEvents = sqliteTable(
  "learning_events",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    shipmentId: text("shipment_id"),
    productId: text("product_id"),
    eventType: text("event_type").notNull(),
    trustCategory: text("trust_category").notNull(),
    beforeJson: text("before_json"),
    afterJson: text("after_json"),
    htsBefore: text("hts_before"),
    htsAfter: text("hts_after"),
    recommendationRunId: text("recommendation_run_id"),
    sourceDocumentId: text("source_document_id"),
    sourceExtractionId: text("source_extraction_id"),
    actorUserId: text("actor_user_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("learning_events_idempotency_uidx").on(table.idempotencyKey),
    index("learning_events_company_created_idx").on(
      table.companyId,
      table.createdAt,
    ),
    index("learning_events_company_type_idx").on(
      table.companyId,
      table.eventType,
    ),
    index("learning_events_product_idx").on(table.productId),
    index("learning_events_shipment_idx").on(table.shipmentId),
  ],
);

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
import { shipments } from "./shipments";

export const documentComparisons = sqliteTable(
  "document_comparisons",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    invoiceDocumentId: text("invoice_document_id")
      .notNull()
      .references(() => documents.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    packingListDocumentId: text("packing_list_document_id")
      .notNull()
      .references(() => documents.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    invoiceExtractionId: text("invoice_extraction_id")
      .notNull()
      .references(() => documentExtractions.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    packingListExtractionId: text("packing_list_extraction_id")
      .notNull()
      .references(() => documentExtractions.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    status: text("status").notNull().default("active"),
    summaryJson: text("summary_json").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("document_comparisons_shipment_id_idx").on(table.shipmentId),
    index("document_comparisons_pair_idx").on(
      table.invoiceDocumentId,
      table.packingListDocumentId,
    ),
    check(
      "document_comparisons_status_check",
      sql`${table.status} in ('active', 'outdated')`,
    ),
  ],
);

export const documentComparisonResults = sqliteTable(
  "document_comparison_results",
  {
    id: text("id").primaryKey(),
    comparisonId: text("comparison_id")
      .notNull()
      .references(() => documentComparisons.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    invoiceLineKey: text("invoice_line_key"),
    packingListLineKey: text("packing_list_line_key"),
    sku: text("sku"),
    productLabel: text("product_label").notNull(),
    invoiceQuantity: real("invoice_quantity"),
    packingListQuantity: real("packing_list_quantity"),
    quantityDifference: real("quantity_difference"),
    invoiceUnitOfMeasure: text("invoice_unit_of_measure"),
    packingListUnitOfMeasure: text("packing_list_unit_of_measure"),
    invoiceDescription: text("invoice_description"),
    packingListDescription: text("packing_list_description"),
    invoiceCountryOfOrigin: text("invoice_country_of_origin"),
    packingListCountryOfOrigin: text("packing_list_country_of_origin"),
    matchStatus: text("match_status").notNull(),
    discrepancyCodesJson: text("discrepancy_codes_json").notNull().default("[]"),
    details: text("details").notNull(),
    reviewStatus: text("review_status").notNull().default("open"),
    reviewNotes: text("review_notes"),
    reviewedAt: integer("reviewed_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("document_comparison_results_comparison_id_idx").on(table.comparisonId),
    index("document_comparison_results_match_status_idx").on(table.matchStatus),
    check(
      "document_comparison_results_match_status_check",
      sql`${table.matchStatus} in ('matched', 'mismatch', 'missing', 'unexpected', 'requires_review', 'not_comparable')`,
    ),
    check(
      "document_comparison_results_review_status_check",
      sql`${table.reviewStatus} in ('open', 'reviewed', 'resolved')`,
    ),
  ],
);

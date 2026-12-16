import { sql } from "drizzle-orm";
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { products } from "./products";
import { shipments } from "./shipments";

export const htsAutoApprovals = sqliteTable(
  "hts_auto_approvals",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    originalHtsCode: text("original_hts_code"),
    recommendedHtsCode: text("recommended_hts_code"),
    alternativeHtsCode: text("alternative_hts_code"),
    validationStatus: text("validation_status").notNull(),
    approvalMethod: text("approval_method"),
    approvedAt: integer("approved_at", { mode: "timestamp_ms" }),
    confidence: real("confidence"),
    ranking: integer("ranking"),
    editionId: text("edition_id"),
    editionLabel: text("edition_label"),
    explanation: text("explanation").notNull(),
    evidenceJson: text("evidence_json").notNull().default("[]"),
    recommendationRunId: text("recommendation_run_id"),
    ruleVersion: text("rule_version"),
    manualApprovalPreserved: integer("manual_approval_preserved", {
      mode: "boolean",
    })
      .notNull()
      .default(false),
    overridden: integer("overridden", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("hts_auto_approvals_product_uidx").on(table.productId),
    index("hts_auto_approvals_shipment_id_idx").on(table.shipmentId),
    index("hts_auto_approvals_rule_version_idx").on(table.ruleVersion),
  ],
);

export const htsAutoApprovalHistory = sqliteTable(
  "hts_auto_approval_history",
  {
    id: text("id").primaryKey(),
    productId: text("product_id")
      .notNull()
      .references(() => products.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    eventType: text("event_type").notNull(),
    previousStatus: text("previous_status"),
    newStatus: text("new_status"),
    snapshotJson: text("snapshot_json").notNull().default("{}"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("hts_auto_approval_history_product_id_idx").on(table.productId),
  ],
);

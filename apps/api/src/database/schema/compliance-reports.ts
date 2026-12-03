import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { shipments } from "./shipments";

export const complianceReports = sqliteTable(
  "compliance_reports",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    reportVersion: integer("report_version").notNull(),
    readinessStatus: text("readiness_status").notNull(),
    contentChecksum: text("content_checksum").notNull(),
    snapshotJson: text("snapshot_json").notNull(),
    notes: text("notes"),
    generatedAt: integer("generated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("compliance_reports_shipment_version_uidx").on(
      table.shipmentId,
      table.reportVersion,
    ),
    index("compliance_reports_shipment_id_idx").on(table.shipmentId),
    index("compliance_reports_generated_at_idx").on(table.generatedAt),
    check(
      "compliance_reports_readiness_check",
      sql`${table.readinessStatus} in ('complete_internal_review', 'pending_review', 'missing_information', 'unresolved_findings', 'calculation_incomplete')`,
    ),
  ],
);

export const auditEvents = sqliteTable(
  "audit_events",
  {
    id: text("id").primaryKey(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    shipmentId: text("shipment_id").references(() => shipments.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    actorId: text("actor_id"),
    previousValuesJson: text("previous_values_json"),
    newValuesJson: text("new_values_json"),
    metadataJson: text("metadata_json"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("audit_events_shipment_id_idx").on(table.shipmentId),
    index("audit_events_entity_idx").on(table.entityType, table.entityId),
    index("audit_events_created_at_idx").on(table.createdAt),
    index("audit_events_action_idx").on(table.action),
  ],
);

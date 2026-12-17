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
 * Company-scoped document layout / field-mapping memory.
 * Versioned and disableable — never a global hardcoded column map.
 */
export const documentLayoutFingerprints = sqliteTable(
  "document_layout_fingerprints",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    documentKind: text("document_kind").notNull(),
    fingerprintHash: text("fingerprint_hash").notNull(),
    mappingJson: text("mapping_json").notNull(),
    boundaryHintsJson: text("boundary_hints_json"),
    version: integer("version").notNull().default(1),
    trustCategory: text("trust_category").notNull().default("observation"),
    enabled: integer("enabled", { mode: "boolean" }).notNull().default(true),
    sourceExtractionId: text("source_extraction_id"),
    disabledAt: integer("disabled_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("document_layout_fingerprints_company_kind_hash_uidx").on(
      table.companyId,
      table.documentKind,
      table.fingerprintHash,
    ),
    index("document_layout_fingerprints_company_enabled_idx").on(
      table.companyId,
      table.enabled,
    ),
  ],
);

/**
 * Rejected HTS suggestions scoped to a company product fingerprint.
 * Ranking demotion aid only — never an auto-approval gate.
 */
export const learningRejectedScopes = sqliteTable(
  "learning_rejected_scopes",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    productFingerprint: text("product_fingerprint").notNull(),
    rejectedHtsCode: text("rejected_hts_code").notNull(),
    normalizedRejectedHts: text("normalized_rejected_hts").notNull(),
    confirmedHtsCode: text("confirmed_hts_code"),
    productName: text("product_name"),
    sourceEventId: text("source_event_id"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("learning_rejected_scopes_company_fp_hts_uidx").on(
      table.companyId,
      table.productFingerprint,
      table.normalizedRejectedHts,
    ),
    index("learning_rejected_scopes_company_fp_idx").on(
      table.companyId,
      table.productFingerprint,
    ),
  ],
);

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
 * Client-provided HTS reference rows (for example JT Computers workbook codes).
 * These are ranking/research aids only — never treated as legally verified.
 */
export const clientHtsReferences = sqliteTable(
  "client_hts_references",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    productName: text("product_name").notNull(),
    normalizedProductName: text("normalized_product_name").notNull(),
    countryOfOrigin: text("country_of_origin"),
    normalizedCountryOfOrigin: text("normalized_country_of_origin"),
    productCode: text("product_code"),
    normalizedProductCode: text("normalized_product_code").notNull().default(""),
    componentContents: text("component_contents"),
    parentProductCode: text("parent_product_code"),
    referenceHtsCode: text("reference_hts_code").notNull(),
    normalizedReferenceHts: text("normalized_reference_hts").notNull(),
    documentHtsCode: text("document_hts_code"),
    modifiedHtsCode: text("modified_hts_code"),
    declarationsNeeded: text("declarations_needed"),
    sourceLabel: text("source_label"),
    sourceRowNumber: integer("source_row_number"),
    hasInternalConflict: integer("has_internal_conflict", {
      mode: "boolean",
    })
      .notNull()
      .default(false),
    legallyVerified: integer("legally_verified", { mode: "boolean" })
      .notNull()
      .default(false),
    notes: text("notes"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("client_hts_references_company_product_coo_code_hts_uidx").on(
      table.companyId,
      table.normalizedProductName,
      table.normalizedCountryOfOrigin,
      table.normalizedProductCode,
      table.normalizedReferenceHts,
    ),
    index("client_hts_references_company_id_idx").on(table.companyId),
    index("client_hts_references_company_product_idx").on(
      table.companyId,
      table.normalizedProductName,
    ),
    index("client_hts_references_company_product_code_idx").on(
      table.companyId,
      table.normalizedProductCode,
    ),
  ],
);

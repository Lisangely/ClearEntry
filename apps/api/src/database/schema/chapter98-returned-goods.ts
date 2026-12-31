import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const chapter98ClassificationHistory = sqliteTable(
  "chapter98_classification_history",
  {
    id: text("id").primaryKey(),
    productId: text("product_id").notNull(),
    shipmentId: text("shipment_id").notNull(),
    companyId: text("company_id"),
    regularHtsCode: text("regular_hts_code"),
    chapter98HtsCode: text("chapter98_hts_code"),
    validationStatus: text("validation_status"),
    eligibilityStatus: text("eligibility_status"),
    approvalMethod: text("approval_method"),
    editionId: text("edition_id"),
    editionLabel: text("edition_label"),
    mappingJson: text("mapping_json"),
    notes: text("notes"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("chapter98_classification_history_product_idx").on(table.productId),
    index("chapter98_classification_history_company_idx").on(table.companyId),
  ],
);

export const chapter98CompanyReferences = sqliteTable(
  "chapter98_company_references",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id").notNull(),
    productName: text("product_name").notNull(),
    normalizedProductName: text("normalized_product_name").notNull(),
    productCode: text("product_code"),
    regularHtsCode: text("regular_hts_code").notNull(),
    chapter98HtsCode: text("chapter98_hts_code").notNull(),
    editionLabel: text("edition_label"),
    decision: text("decision").notNull(),
    rejectionReason: text("rejection_reason"),
    evidenceJson: text("evidence_json"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
  },
  (table) => [
    index("chapter98_company_references_company_idx").on(table.companyId),
  ],
);

import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { documents } from "./documents";
import { documentExtractions } from "./document-extractions";
import { shipments } from "./shipments";

/**
 * Product line items for a shipment.
 * `unit_price` stores integer minor currency units (for example cents for USD).
 * Optional source_* fields track invoice-extraction provenance for duplicate prevention.
 */
export const products = sqliteTable(
  "products",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    sku: text("sku").notNull(),
    /** Short commercial / catalog name when distinct from the long description. */
    productName: text("product_name"),
    description: text("description").notNull(),
    htsCode: text("hts_code"),
    countryOfOrigin: text("country_of_origin").notNull(),
    quantity: real("quantity").notNull(),
    unitOfMeasure: text("unit_of_measure").notNull(),
    unitPrice: integer("unit_price").notNull(),
    grossWeight: real("gross_weight"),
    netWeight: real("net_weight"),
    notes: text("notes"),
    sourceDocumentId: text("source_document_id").references(() => documents.id, {
      onDelete: "set null",
      onUpdate: "cascade",
    }),
    sourceExtractionId: text("source_extraction_id").references(
      () => documentExtractions.id,
      {
        onDelete: "set null",
        onUpdate: "cascade",
      },
    ),
    sourceLineKey: text("source_line_key"),
    sourceWorksheetName: text("source_worksheet_name"),
    sourceWorksheetIndex: integer("source_worksheet_index"),
    sourceRowNumber: integer("source_row_number"),
    sourceOriginalName: text("source_original_name"),
    sourceOriginalDescription: text("source_original_description"),
    sourceOriginalQuantity: real("source_original_quantity"),
    sourceExtendedValue: real("source_extended_value"),
    sourceCountryOfOrigin: text("source_country_of_origin"),
    sourceTariffCode: text("source_tariff_code"),
    documentHtsCode: text("document_hts_code"),
    documentHtsLookup: text("document_hts_lookup"),
    importOperationId: text("import_operation_id"),
    unitPriceDerived: integer("unit_price_derived"),
    skuGenerated: integer("sku_generated"),
    importedSnapshotJson: text("imported_snapshot_json"),
    isReturnedGoods: integer("is_returned_goods", { mode: "boolean" }),
    documentChapter98HtsCode: text("document_chapter98_hts_code"),
    chapter98HtsCode: text("chapter98_hts_code"),
    chapter98ValidationStatus: text("chapter98_validation_status"),
    returnedGoodsStatus: text("returned_goods_status"),
    returnReason: text("return_reason"),
    originalExportDate: text("original_export_date"),
    returnDate: text("return_date"),
    countryOfExport: text("country_of_export"),
    returnedGoodsEvidenceJson: text("returned_goods_evidence_json"),
    chapter98EligibilityStatus: text("chapter98_eligibility_status"),
    chapter98ReviewNotes: text("chapter98_review_notes"),
    chapter98ApprovalMethod: text("chapter98_approval_method"),
    chapter98HtsEdition: text("chapter98_hts_edition"),
    chapter98MappingJson: text("chapter98_mapping_json"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("products_shipment_sku_uidx").on(table.shipmentId, table.sku),
    uniqueIndex("products_source_extraction_line_uidx").on(
      table.sourceExtractionId,
      table.sourceLineKey,
    ),
    index("products_shipment_id_idx").on(table.shipmentId),
    index("products_hts_code_idx").on(table.htsCode),
    index("products_product_name_idx").on(table.productName),
    index("products_source_document_id_idx").on(table.sourceDocumentId),
    uniqueIndex("products_source_row_identity_uidx").on(
      table.shipmentId,
      table.sourceDocumentId,
      table.sourceWorksheetIndex,
      table.sourceRowNumber,
    ),
    check("products_quantity_nonnegative", sql`${table.quantity} >= 0`),
    check("products_unit_price_nonnegative", sql`${table.unitPrice} >= 0`),
    check(
      "products_gross_weight_nonnegative",
      sql`${table.grossWeight} is null or ${table.grossWeight} >= 0`,
    ),
    check(
      "products_net_weight_nonnegative",
      sql`${table.netWeight} is null or ${table.netWeight} >= 0`,
    ),
  ],
);

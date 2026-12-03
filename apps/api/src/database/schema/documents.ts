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

export const documents = sqliteTable(
  "documents",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipments.id, {
        onDelete: "cascade",
        onUpdate: "cascade",
      }),
    documentType: text("document_type").notNull(),
    originalFilename: text("original_filename").notNull(),
    storageKey: text("storage_key").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSize: integer("file_size").notNull(),
    notes: text("notes"),
    uploadedAt: integer("uploaded_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("documents_storage_key_uidx").on(table.storageKey),
    index("documents_shipment_id_idx").on(table.shipmentId),
    index("documents_document_type_idx").on(table.documentType),
    index("documents_shipment_type_idx").on(
      table.shipmentId,
      table.documentType,
    ),
    check("documents_file_size_nonnegative", sql`${table.fileSize} >= 0`),
    check(
      "documents_document_type_check",
      sql`${table.documentType} in ('commercial_invoice', 'packing_list', 'customs_product_list', 'bill_of_lading', 'air_waybill', 'certificate_of_origin', 'usmca_certificate_of_origin', 'metal_content_worksheet', 'fda_supporting_documentation', 'tax_certificate', 'purchase_order', 'other')`,
    ),
  ],
);

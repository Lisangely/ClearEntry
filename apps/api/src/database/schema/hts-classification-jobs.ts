import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { products } from "./products";
import { shipments } from "./shipments";

export const htsClassificationJobs = sqliteTable(
  "hts_classification_jobs",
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
    status: text("status").notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    forceReclassify: integer("force_reclassify", { mode: "boolean" })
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
    index("hts_classification_jobs_status_idx").on(table.status),
    index("hts_classification_jobs_product_id_idx").on(table.productId),
  ],
);

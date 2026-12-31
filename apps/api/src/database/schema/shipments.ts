import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { companies } from "./companies";

export const shipments = sqliteTable(
  "shipments",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id")
      .notNull()
      .references(() => companies.id, {
        onDelete: "restrict",
        onUpdate: "cascade",
      }),
    reference: text("reference").notNull(),
    description: text("description"),
    docketNumber: text("docket_number"),
    originCountry: text("origin_country").notNull(),
    destinationCountry: text("destination_country").notNull(),
    supplier: text("supplier"),
    consignee: text("consignee"),
    transportationMode: text("transportation_mode").notNull(),
    billOfLadingNumber: text("bill_of_lading_number"),
    containerNumber: text("container_number"),
    estimatedDeparture: integer("estimated_departure", {
      mode: "timestamp_ms",
    }),
    estimatedArrival: integer("estimated_arrival", { mode: "timestamp_ms" }),
    currency: text("currency").notNull().default("USD"),
    status: text("status").notNull().default("draft"),
    /** Optional shipment-level indicator. Product-level flags take precedence. */
    containsReturnedGoods: integer("contains_returned_goods", { mode: "boolean" })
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
    uniqueIndex("shipments_reference_uidx").on(table.reference),
    index("shipments_company_id_idx").on(table.companyId),
    index("shipments_status_idx").on(table.status),
    index("shipments_company_status_idx").on(table.companyId, table.status),
    check(
      "shipments_status_check",
      sql`${table.status} in ('draft', 'in_progress', 'under_review', 'completed', 'cancelled')`,
    ),
    check(
      "shipments_transportation_mode_check",
      sql`${table.transportationMode} in ('ocean', 'air', 'truck', 'rail', 'other')`,
    ),
    check(
      "shipments_currency_check",
      sql`length(${table.currency}) = 3`,
    ),
  ],
);

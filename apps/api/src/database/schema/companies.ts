import { sql } from "drizzle-orm";
import {
  check,
  index,
  sqliteTable,
  text,
  integer,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

/**
 * Tenant-facing organization records.
 * Future company-level access control can scope queries by companies.id.
 */
export const companies = sqliteTable(
  "companies",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    code: text("code").notNull(),
    contactName: text("contact_name"),
    contactEmail: text("contact_email"),
    phone: text("phone"),
    address: text("address"),
    city: text("city"),
    state: text("state"),
    country: text("country").notNull(),
    status: text("status").notNull().default("active"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    uniqueIndex("companies_code_uidx").on(table.code),
    index("companies_status_idx").on(table.status),
    index("companies_name_idx").on(table.name),
    check(
      "companies_status_check",
      sql`${table.status} in ('active', 'inactive', 'archived')`,
    ),
  ],
);

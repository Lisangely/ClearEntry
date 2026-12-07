import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

/**
 * Tester feedback for private beta. Never store secrets or document binaries.
 */
export const bugReports = sqliteTable(
  "bug_reports",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    pageUrl: text("page_url"),
    userAgent: text("user_agent"),
    reporterEmail: text("reporter_email"),
    reporterUserId: text("reporter_user_id"),
    appBuildId: text("app_build_id"),
    status: text("status").notNull().default("open"),
    adminNotes: text("admin_notes"),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (table) => [
    index("bug_reports_status_idx").on(table.status),
    index("bug_reports_created_at_idx").on(table.createdAt),
    check(
      "bug_reports_status_check",
      sql`${table.status} in ('open', 'triaged', 'in_progress', 'resolved', 'wont_fix')`,
    ),
  ],
);

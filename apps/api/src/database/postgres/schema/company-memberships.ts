import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgTable,
  text,
  bigint,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Maps Supabase Auth users to ClearEntry companies (beta tenancy).
 * Kept as a Postgres-first table; SQLite local MVP does not require it.
 */
export const companyMemberships = pgTable(
  "company_memberships",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id").notNull(),
    supabaseUserId: text("supabase_user_id").notNull(),
    email: text("email"),
    role: text("role").notNull().default("member"),
    status: text("status").notNull().default("active"),
    createdAt: bigint("created_at", { mode: "number" })
      .notNull()
      .default(sql`((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint)`),
    updatedAt: bigint("updated_at", { mode: "number" })
      .notNull()
      .default(sql`((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint)`),
  },
  (table) => [
    uniqueIndex("company_memberships_user_company_uidx").on(
      table.supabaseUserId,
      table.companyId,
    ),
    index("company_memberships_company_id_idx").on(table.companyId),
    index("company_memberships_user_id_idx").on(table.supabaseUserId),
    check(
      "company_memberships_role_check",
      sql`${table.role} in ('owner', 'admin', 'member', 'viewer')`,
    ),
    check(
      "company_memberships_status_check",
      sql`${table.status} in ('active', 'invited', 'disabled')`,
    ),
  ],
);

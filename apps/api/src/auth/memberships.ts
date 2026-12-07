import type { MembershipRole } from "./supabase-auth";
import { env } from "../config";
import { createPostgresPool } from "../database/postgres/client";

/**
 * Resolve company memberships for a Supabase user.
 * Postgres beta: reads company_memberships.
 * SQLite local: returns empty (AUTH_REQUIRED should stay false locally).
 */
export async function resolveCompanyMemberships(
  supabaseUserId: string,
): Promise<Array<{ companyId: string; role: MembershipRole; status: string }>> {
  if (env.databaseProvider !== "postgres" || !env.databaseUrl) {
    return [];
  }

  const pool = createPostgresPool(env.databaseUrl);
  try {
    const result = await pool.query<{
      company_id: string;
      role: MembershipRole;
      status: string;
    }>(
      `SELECT company_id, role, status
       FROM company_memberships
       WHERE supabase_user_id = $1`,
      [supabaseUserId],
    );
    return result.rows.map((row) => ({
      companyId: row.company_id,
      role: row.role,
      status: row.status,
    }));
  } finally {
    await pool.end();
  }
}

/** Optional helper used by admin tooling / seed scripts. */
export async function listMembershipsForCompany(companyId: string) {
  if (env.databaseProvider !== "postgres" || !env.databaseUrl) {
    return [];
  }
  const pool = createPostgresPool(env.databaseUrl);
  try {
    const result = await pool.query(
      `SELECT id, company_id, supabase_user_id, email, role, status
       FROM company_memberships
       WHERE company_id = $1
       ORDER BY created_at ASC`,
      [companyId],
    );
    return result.rows;
  } finally {
    await pool.end();
  }
}

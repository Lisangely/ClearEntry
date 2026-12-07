import type { MembershipRole } from "./supabase-auth";
import {
  getAppPostgresPool,
  isPostgresProvider,
  resetAppPostgresPoolForTests,
} from "../database/postgres/pool";

/**
 * Resolve company memberships for a Supabase user.
 * Postgres beta: reads company_memberships.
 * SQLite local: returns empty (AUTH_REQUIRED should stay false locally).
 *
 * Reuses the shared app pool — creating/ending a Pool per request breaks under
 * Supabase transaction pooler and can yield empty membership lookups.
 */

function getMembershipPool() {
  if (!isPostgresProvider()) {
    return null;
  }
  return getAppPostgresPool();
}

/** Test helper — drop the cached pool between cases. */
export function resetMembershipPoolForTests() {
  resetAppPostgresPoolForTests();
}

function normalizeStatus(status: string) {
  return status.trim().toLowerCase();
}

export async function resolveCompanyMemberships(
  supabaseUserId: string,
  email?: string | null,
): Promise<Array<{ companyId: string; role: MembershipRole; status: string }>> {
  const pool = getMembershipPool();
  if (!pool) {
    return [];
  }

  const result = await pool.query<{
    company_id: string;
    role: MembershipRole;
    status: string;
  }>(
    `SELECT company_id, role, status
     FROM company_memberships
     WHERE supabase_user_id = $1
        OR (
          $2::text IS NOT NULL
          AND email IS NOT NULL
          AND lower(email) = lower($2::text)
        )`,
    [supabaseUserId, email ?? null],
  );

  // De-dupe if both id and email match the same row twice (shouldn't, but safe).
  const byCompany = new Map<
    string,
    { companyId: string; role: MembershipRole; status: string }
  >();
  for (const row of result.rows) {
    byCompany.set(row.company_id, {
      companyId: row.company_id,
      role: row.role,
      status: normalizeStatus(row.status),
    });
  }
  return [...byCompany.values()];
}

/** Optional helper used by admin tooling / seed scripts. */
export async function listMembershipsForCompany(companyId: string) {
  const pool = getMembershipPool();
  if (!pool) {
    return [];
  }
  const result = await pool.query(
    `SELECT id, company_id, supabase_user_id, email, role, status
     FROM company_memberships
     WHERE company_id = $1
     ORDER BY created_at ASC`,
    [companyId],
  );
  return result.rows;
}

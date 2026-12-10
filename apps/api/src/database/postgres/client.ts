import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import {
  DatabaseConfigurationError,
  missingDatabaseUrlMessage,
} from "../configuration-error";

export type PostgresDatabase = NodePgDatabase<Record<string, never>>;

export interface PostgresConnection {
  pool: pg.Pool;
  db: PostgresDatabase;
  close(): Promise<void>;
}

export function createPostgresPool(databaseUrl: string) {
  if (!databaseUrl) {
    throw new DatabaseConfigurationError(missingDatabaseUrlMessage());
  }

  return new pg.Pool({
    connectionString: databaseUrl,
    // Supabase pooler / Render: keep idle connections low on Free.
    max: 5,
    idleTimeoutMillis: 20_000,
    connectionTimeoutMillis: 15_000,
  });
}

export function createPostgresDatabase(databaseUrl: string): PostgresConnection {
  const pool = createPostgresPool(databaseUrl);
  const db = drizzle(pool);

  return {
    pool,
    db,
    async close() {
      await pool.end();
    },
  };
}

export async function checkPostgresDatabase(pool: pg.Pool) {
  const result = await pool.query("SELECT 1 AS ok");
  return result.rows[0]?.ok === 1;
}

export async function checkPostgresWithDrizzle(database: PostgresDatabase) {
  const rows = await database.execute(sql`SELECT 1 AS ok`);
  const first = Array.isArray(rows)
    ? rows[0]
    : ((rows as { rows?: Array<{ ok?: number }> }).rows?.[0] ?? null);
  if (first && typeof first === "object" && "ok" in first) {
    return Number((first as { ok: number }).ok) === 1;
  }
  return false;
}

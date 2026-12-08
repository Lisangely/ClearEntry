import { env } from "../config";
import {
  checkDatabase as checkSqliteDatabase,
  createDatabase as createSqliteDatabase,
  db as defaultSqliteDb,
  type Database as SqliteDatabase,
} from "./client";
import {
  checkPostgresDatabase,
  createPostgresDatabase,
  type PostgresConnection,
  type PostgresDatabase,
} from "./postgres/client";

export type DatabaseProvider = "sqlite" | "postgres";

export type AppDatabase = SqliteDatabase | PostgresDatabase;

export interface DatabaseHandle {
  provider: DatabaseProvider;
  /** SQLite Drizzle DB when provider=sqlite; otherwise null. */
  sqliteDb: SqliteDatabase | null;
  /** Postgres Drizzle DB when provider=postgres; otherwise null. */
  postgresDb: PostgresDatabase | null;
  /** Active connection used by health checks / beta boot. */
  active: AppDatabase;
  close(): Promise<void> | void;
}

/**
 * Dual-path factory: local default remains SQLite; beta uses Postgres via env.
 * Cut-over services (companies, shipments, documents, audit, dashboard,
 * bug-reports, memberships, products, extraction-jobs, extractions,
 * transport-apply) branch on DATABASE_PROVIDER and use the shared Postgres pool.
 * Remaining modules (HTS reference, duties, comparisons, compliance, trade
 * remedies, etc.) still import the SQLite `db` export for local/tests until
 * cut over.
 */
export function getDatabaseProvider(): DatabaseProvider {
  return env.databaseProvider;
}

export function createDatabaseHandle(): DatabaseHandle {
  if (env.databaseProvider === "postgres") {
    if (!env.databaseUrl) {
      throw new Error(
        "DATABASE_URL is required when DATABASE_PROVIDER=postgres",
      );
    }
    const connection: PostgresConnection = createPostgresDatabase(
      env.databaseUrl,
    );
    return {
      provider: "postgres",
      sqliteDb: null,
      postgresDb: connection.db,
      active: connection.db,
      close: () => connection.close(),
    };
  }

  const sqlite = createSqliteDatabase(env.databasePath);
  return {
    provider: "sqlite",
    sqliteDb: sqlite.db,
    postgresDb: null,
    active: sqlite.db,
    close: () => sqlite.close(),
  };
}

export async function checkActiveDatabase(handle?: DatabaseHandle) {
  const resolved = handle ?? createDatabaseHandle();
  try {
    if (resolved.provider === "postgres") {
      if (!env.databaseUrl) return false;
      const connection = createPostgresDatabase(env.databaseUrl);
      try {
        return await checkPostgresDatabase(connection.pool);
      } finally {
        await connection.close();
      }
    }
    return checkSqliteDatabase(resolved.sqliteDb ?? defaultSqliteDb);
  } finally {
    if (!handle && resolved.provider === "sqlite") {
      // default sqlite singleton stays open
    }
  }
}

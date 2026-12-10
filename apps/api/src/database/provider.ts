import { env } from "../config";
import {
  DatabaseConfigurationError,
  missingDatabaseUrlMessage,
} from "./configuration-error";
import {
  checkDatabase as checkSqliteDatabase,
  createDatabase as createSqliteDatabase,
  type Database as SqliteDatabase,
} from "./client";
import {
  checkPostgresDatabase,
  createPostgresDatabase,
  type PostgresDatabase,
} from "./postgres/client";
import { getAppPostgresPool, isPostgresProvider } from "./postgres/pool";
import { drizzle } from "drizzle-orm/node-postgres";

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
 * When DATABASE_PROVIDER=postgres this never opens SQLite. Cut-over services use
 * the shared Postgres pool; remaining modules must dual-path or fail closed.
 */
export function getDatabaseProvider(): DatabaseProvider {
  return env.databaseProvider;
}

export function createDatabaseHandle(): DatabaseHandle {
  if (isPostgresProvider()) {
    if (!env.databaseUrl) {
      throw new DatabaseConfigurationError(missingDatabaseUrlMessage());
    }
    // Reuse the process-wide pool — do not open a second pool per handle.
    const pool = getAppPostgresPool();
    const postgresDb = drizzle(pool) as PostgresDatabase;
    return {
      provider: "postgres",
      sqliteDb: null,
      postgresDb,
      active: postgresDb,
      close: async () => {
        // Shared pool lifetime is process-scoped; callers must not end it.
      },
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
  if (isPostgresProvider()) {
    return checkPostgresDatabase(getAppPostgresPool());
  }

  if (handle?.sqliteDb) {
    return checkSqliteDatabase(handle.sqliteDb);
  }

  return checkSqliteDatabase();
}

/**
 * Fail closed at process boot when postgres is selected.
 * Never logs DATABASE_URL or other secrets.
 */
export async function assertProductionDatabaseReady() {
  if (!isPostgresProvider()) {
    return;
  }

  if (!env.databaseUrl) {
    throw new DatabaseConfigurationError(missingDatabaseUrlMessage());
  }

  try {
    const ok = await checkPostgresDatabase(getAppPostgresPool());
    if (!ok) {
      throw new DatabaseConfigurationError(
        "Postgres health check failed (SELECT 1). Refusing to start with DATABASE_PROVIDER=postgres.",
      );
    }
  } catch (error) {
    if (error instanceof DatabaseConfigurationError) {
      throw error;
    }
    const detail =
      error instanceof Error ? error.message.split("\n")[0] : "unknown error";
    // Strip accidental URL-looking substrings from driver messages.
    const safeDetail = detail.replace(/postgres(?:ql)?:\/\/\S+/gi, "[redacted]");
    throw new DatabaseConfigurationError(
      `Postgres is unreachable with DATABASE_PROVIDER=postgres (${safeDetail}). Refusing to start.`,
    );
  }
}

/**
 * Stage 5: on beta/production channels with Postgres, refuse local disk
 * document storage (Render Free filesystem is ephemeral).
 */
export function assertProductionStorageReady() {
  if (!isPostgresProvider()) {
    return;
  }

  const channel = env.appChannel;
  if (channel !== "beta" && channel !== "production") {
    return;
  }

  if (env.storageProvider !== "supabase") {
    throw new DatabaseConfigurationError(
      `STORAGE_PROVIDER=supabase is required when DATABASE_PROVIDER=postgres on ${channel} (local disk is ephemeral on Render Free).`,
    );
  }

  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) {
    throw new DatabaseConfigurationError(
      "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required when STORAGE_PROVIDER=supabase on beta/production.",
    );
  }
}

/** @deprecated Prefer createDatabaseHandle + shared pool; kept for older call sites. */
export function createPostgresHandleFromUrl(databaseUrl: string) {
  const connection = createPostgresDatabase(databaseUrl);
  return {
    provider: "postgres" as const,
    sqliteDb: null,
    postgresDb: connection.db,
    active: connection.db,
    close: () => connection.close(),
  };
}

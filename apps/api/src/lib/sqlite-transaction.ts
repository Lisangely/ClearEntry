import type { DatabaseSync } from "node:sqlite";

/**
 * Run a synchronous SQLite transaction using the underlying node:sqlite handle.
 * Drizzle's sqlite-proxy driver does not expose a first-class transaction API here.
 */
export function runSqliteTransaction<T>(
  sqlite: DatabaseSync,
  work: () => T,
): T {
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    sqlite.exec("COMMIT");
    return result;
  } catch (error) {
    sqlite.exec("ROLLBACK");
    throw error;
  }
}

export async function runSqliteTransactionAsync<T>(
  sqlite: DatabaseSync,
  work: () => Promise<T>,
): Promise<T> {
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    const result = await work();
    sqlite.exec("COMMIT");
    return result;
  } catch (error) {
    sqlite.exec("ROLLBACK");
    throw error;
  }
}

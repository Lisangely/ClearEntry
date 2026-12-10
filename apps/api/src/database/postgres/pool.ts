import type { Pool } from "pg";
import { env } from "../../config";
import {
  DatabaseConfigurationError,
  missingDatabaseUrlMessage,
} from "../configuration-error";
import { createPostgresPool } from "./client";

/**
 * Process-wide Postgres pool for beta dual-path services.
 * Reusing one pool avoids per-request open/close against the Supabase pooler
 * (fragile on Render Free / cold traffic).
 */
let appPool: Pool | null = null;

export function isPostgresProvider() {
  return env.databaseProvider === "postgres";
}

export function getAppPostgresPool(): Pool {
  if (!env.databaseUrl) {
    throw new DatabaseConfigurationError(missingDatabaseUrlMessage());
  }
  if (!appPool) {
    appPool = createPostgresPool(env.databaseUrl);
  }
  return appPool;
}

/** Test helper — drop the cached pool between cases. */
export function resetAppPostgresPoolForTests() {
  const pool = appPool;
  appPool = null;
  if (pool) {
    void pool.end().catch(() => undefined);
  }
}

export function isUniqueViolation(error: unknown) {
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return (
    message.includes("unique constraint") ||
    message.includes("duplicate key") ||
    ("code" in error && (error as { code?: string }).code === "23505")
  );
}

export function isForeignKeyViolation(error: unknown) {
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return (
    message.includes("foreign key") ||
    ("code" in error && (error as { code?: string }).code === "23503")
  );
}

export function toEpochMs(
  value: Date | number | string | null | undefined,
): number | null {
  if (value == null) return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const asNumber = Number(value);
    if (Number.isFinite(asNumber)) return asNumber;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function requireEpochMs(
  value: Date | number | string | null | undefined,
  fallback = Date.now(),
) {
  return toEpochMs(value) ?? fallback;
}

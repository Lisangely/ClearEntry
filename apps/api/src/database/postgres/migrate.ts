import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { createPostgresPool } from "./client";

interface DrizzleJournal {
  entries: Array<{
    idx: number;
    tag: string;
    when: number;
  }>;
}

const databaseDir = path.dirname(fileURLToPath(import.meta.url));
export const postgresMigrationsFolder = path.join(databaseDir, "migrations");

function readJournal(): DrizzleJournal {
  const journalPath = path.join(postgresMigrationsFolder, "meta", "_journal.json");
  if (!fs.existsSync(journalPath)) {
    throw new Error(`Postgres drizzle journal not found at ${journalPath}`);
  }
  return JSON.parse(fs.readFileSync(journalPath, "utf8")) as DrizzleJournal;
}

async function ensureMigrationsTable(client: pg.PoolClient) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
      "id" serial PRIMARY KEY,
      "hash" text NOT NULL,
      "created_at" bigint NOT NULL
    );
  `);
}

async function appliedMigrationHashes(client: pg.PoolClient) {
  const result = await client.query<{ hash: string }>(
    `SELECT hash FROM "__drizzle_migrations" ORDER BY created_at`,
  );
  return new Set(result.rows.map((row) => row.hash));
}

function isDuplicateSchemaError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String((error as { code?: string }).code) : "";
  // 42P07 duplicate_table, 42710 duplicate_object, 42701 duplicate_column
  return code === "42P07" || code === "42710" || code === "42701";
}

async function safeRollback(client: pg.PoolClient) {
  try {
    await client.query("ROLLBACK");
  } catch {
    // No open transaction — ignore.
  }
}

async function recordMigration(
  client: pg.PoolClient,
  entry: { tag: string; when: number },
) {
  await client.query(
    `INSERT INTO "__drizzle_migrations" (hash, created_at)
     SELECT $1, $2
     WHERE NOT EXISTS (
       SELECT 1 FROM "__drizzle_migrations" WHERE hash = $1
     )`,
    [entry.tag, entry.when],
  );
}

/**
 * Beta DBs may already have 0001_init applied outside this journal.
 * Detect the core domain table so we can skip re-running the huge bootstrap SQL.
 */
async function isBootstrapSchemaPresent(client: pg.PoolClient) {
  const result = await client.query<{ present: boolean }>(
    `SELECT to_regclass('public.shipments') IS NOT NULL AS present`,
  );
  return Boolean(result.rows[0]?.present);
}

export async function migratePostgres(pool: pg.Pool) {
  const client = await pool.connect();
  try {
    await ensureMigrationsTable(client);
    const journal = readJournal();
    const applied = await appliedMigrationHashes(client);

    for (const entry of journal.entries) {
      if (applied.has(entry.tag)) {
        continue;
      }

      // Skip re-applying bootstrap when the schema already exists but the
      // journal row is missing (common after manual/partial Supabase setup).
      if (entry.tag === "0001_init" && (await isBootstrapSchemaPresent(client))) {
        console.warn(
          `Postgres migration ${entry.tag} skipped: shipments table already present; recording journal.`,
        );
        await recordMigration(client, entry);
        applied.add(entry.tag);
        continue;
      }

      const sqlPath = path.join(postgresMigrationsFolder, `${entry.tag}.sql`);
      if (!fs.existsSync(sqlPath)) {
        throw new Error(`Postgres migration SQL missing: ${sqlPath}`);
      }

      const sqlContent = fs.readFileSync(sqlPath, "utf8");
      try {
        // Bootstrap files may include their own BEGIN/COMMIT; run as a single script.
        await client.query(sqlContent);
        await client.query(
          `INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES ($1, $2)`,
          [entry.tag, entry.when],
        );
        console.log(`Applied postgres migration ${entry.tag}`);
        applied.add(entry.tag);
      } catch (error) {
        // Multi-statement scripts leave the session in an aborted transaction
        // after a duplicate-object error — ROLLBACK before recording.
        await safeRollback(client);

        if (isDuplicateSchemaError(error)) {
          const code =
            error && typeof error === "object" && "code" in error
              ? String((error as { code?: string }).code)
              : "duplicate";
          console.warn(
            `Postgres migration ${entry.tag} already present (${code}); recording and continuing.`,
          );
          await recordMigration(client, entry);
          applied.add(entry.tag);
          continue;
        }
        throw error;
      }
    }
  } finally {
    client.release();
  }
}

export async function initializePostgresDatabase(databaseUrl: string) {
  const pool = createPostgresPool(databaseUrl);
  try {
    await migratePostgres(pool);
  } finally {
    // Caller that needs a live pool should create its own; CLI closes here.
  }
  return pool;
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error("DATABASE_URL is required for postgres migrations.");
    process.exit(1);
  }

  const pool = createPostgresPool(databaseUrl);
  try {
    console.log("Applying ClearEntry Postgres migrations...");
    await migratePostgres(pool);
    console.log("Postgres migrations are up to date.");
  } finally {
    await pool.end();
  }
}

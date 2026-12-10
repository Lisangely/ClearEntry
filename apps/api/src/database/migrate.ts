import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { DatabaseSync } from "node:sqlite";
import { createDatabase, openSqlite, resolveDatabasePath } from "./client";
import { env } from "../config";

interface DrizzleJournal {
  entries: Array<{
    idx: number;
    tag: string;
    when: number;
  }>;
}

const databaseDir = path.dirname(fileURLToPath(import.meta.url));
export const migrationsFolder = path.join(databaseDir, "migrations");

function readJournal(): DrizzleJournal {
  const journalPath = path.join(migrationsFolder, "meta", "_journal.json");

  if (!fs.existsSync(journalPath)) {
    throw new Error(
      `Drizzle journal not found at ${journalPath}. Run db:generate first.`,
    );
  }

  return JSON.parse(fs.readFileSync(journalPath, "utf8")) as DrizzleJournal;
}

function ensureMigrationsTable(sqlite: DatabaseSync) {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS __drizzle_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
  `);
}

function appliedMigrationHashes(sqlite: DatabaseSync) {
  const rows = sqlite
    .prepare("SELECT hash FROM __drizzle_migrations ORDER BY created_at")
    .all() as unknown as Array<{ hash: string } | string[]>;

  return new Set(
    rows.map((row) => {
      if (Array.isArray(row)) {
        return String(row[0]);
      }

      return row.hash;
    }),
  );
}

function splitSqlStatements(sqlContent: string) {
  return sqlContent
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(Boolean);
}

export function migrateSqlite(sqlite: DatabaseSync) {
  ensureMigrationsTable(sqlite);
  const journal = readJournal();
  const applied = appliedMigrationHashes(sqlite);

  for (const entry of journal.entries) {
    if (applied.has(entry.tag)) {
      continue;
    }

    const sqlPath = path.join(migrationsFolder, `${entry.tag}.sql`);
    if (!fs.existsSync(sqlPath)) {
      throw new Error(`Migration SQL file missing: ${sqlPath}`);
    }

    const sqlContent = fs.readFileSync(sqlPath, "utf8");
    const statements = splitSqlStatements(sqlContent);

    // Table rebuilds may require toggling foreign_keys, which SQLite
    // does not allow inside an open transaction.
    sqlite.exec("PRAGMA foreign_keys = OFF;");
    try {
      for (const statement of statements) {
        sqlite.exec(statement);
      }

      sqlite
        .prepare(
          "INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)",
        )
        .run(entry.tag, entry.when);

      console.log(`Applied migration ${entry.tag}`);
    } finally {
      sqlite.exec("PRAGMA foreign_keys = ON;");
    }
  }
}

export function initializeDatabase(databasePath = env.databasePath) {
  const resolvedPath = resolveDatabasePath(databasePath);
  const { sqlite, db, close } = createDatabase(resolvedPath);

  migrateSqlite(sqlite);

  return { sqlite, db, close, databasePath: resolvedPath };
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }

  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  if (env.databaseProvider === "postgres") {
    console.error(
      "DATABASE_PROVIDER=postgres — refuse SQLite migrate. Use: npm run db:migrate:postgres",
    );
    process.exit(1);
  }

  const databasePath = resolveDatabasePath(env.databasePath);
  console.log(`Initializing ClearEntry database at ${databasePath}`);

  // Ensure we open a dedicated connection for CLI usage.
  const sqlite = openSqlite(databasePath);
  try {
    migrateSqlite(sqlite);
    console.log("Database migrations are up to date.");
  } finally {
    sqlite.close();
  }
}

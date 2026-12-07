/**
 * Safe SQLite → Postgres data migration for ClearEntry beta prep.
 *
 * Features:
 * - dry-run (default) — no writes
 * - batch inserts
 * - preserves text UUID primary keys
 * - skips FTS5 virtual table (rebuild via search_vector trigger)
 * - refuses destructive overwrite unless --allow-overwrite is set
 * - writes a JSON report
 *
 * Usage:
 *   npx tsx src/database/migrate-sqlite-to-postgres.ts --dry-run
 *   npx tsx src/database/migrate-sqlite-to-postgres.ts --execute --allow-overwrite
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import { env } from "../config";
import { resolveDatabasePath } from "./client";

const SKIP_TABLES = new Set([
  "hts_codes_fts",
  "hts_codes_fts_config",
  "hts_codes_fts_data",
  "hts_codes_fts_docsize",
  "hts_codes_fts_idx",
  "__drizzle_migrations",
  "sqlite_sequence",
]);

interface CliOptions {
  dryRun: boolean;
  allowOverwrite: boolean;
  batchSize: number;
  sqlitePath: string;
  databaseUrl: string | null;
  reportPath: string;
}

interface TableReport {
  table: string;
  sourceRows: number;
  insertedRows: number;
  skipped: boolean;
  reason?: string;
}

interface MigrationReport {
  startedAt: string;
  finishedAt: string;
  dryRun: boolean;
  allowOverwrite: boolean;
  sqlitePath: string;
  tables: TableReport[];
  totals: {
    sourceRows: number;
    insertedRows: number;
    tablesMigrated: number;
    tablesSkipped: number;
  };
  warnings: string[];
}

function parseArgs(argv: string[]): CliOptions {
  const dryRun = !argv.includes("--execute");
  const allowOverwrite = argv.includes("--allow-overwrite");
  const batchIdx = argv.indexOf("--batch-size");
  const batchSize =
    batchIdx >= 0 && argv[batchIdx + 1]
      ? Number(argv[batchIdx + 1])
      : 200;
  const sqliteIdx = argv.indexOf("--sqlite");
  const sqlitePath =
    sqliteIdx >= 0 && argv[sqliteIdx + 1]
      ? argv[sqliteIdx + 1]!
      : env.databasePath;
  const urlIdx = argv.indexOf("--database-url");
  const databaseUrl =
    urlIdx >= 0 && argv[urlIdx + 1]
      ? argv[urlIdx + 1]!
      : process.env.DATABASE_URL ?? env.databaseUrl ?? null;
  const reportIdx = argv.indexOf("--report");
  const reportPath =
    reportIdx >= 0 && argv[reportIdx + 1]
      ? argv[reportIdx + 1]!
      : path.resolve(
          env.repoRoot,
          "storage/migrate-sqlite-to-postgres-report.json",
        );

  return {
    dryRun,
    allowOverwrite,
    batchSize: Number.isFinite(batchSize) && batchSize > 0 ? batchSize : 200,
    sqlitePath,
    databaseUrl,
    reportPath,
  };
}

function listUserTables(sqlite: DatabaseSync) {
  const rows = sqlite
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
       ORDER BY name`,
    )
    .all() as unknown as Array<{ name: string } | string[]>;

  return rows
    .map((row) => (Array.isArray(row) ? String(row[0]) : row.name))
    .filter((name) => !SKIP_TABLES.has(name));
}

function readTableRows(sqlite: DatabaseSync, table: string) {
  const rows = sqlite.prepare(`SELECT * FROM "${table}"`).all() as unknown as
    | Array<Record<string, unknown>>
    | unknown[][];

  // node:sqlite returnArrays may yield arrays; prefer object mode via pragma.
  if (rows.length === 0) return [] as Array<Record<string, unknown>>;

  const first = rows[0];
  if (first && !Array.isArray(first)) {
    return rows as Array<Record<string, unknown>>;
  }

  const columns = (
    sqlite.prepare(`PRAGMA table_info("${table}")`).all() as unknown as Array<
      | { name: string }
      | unknown[]
    >
  ).map((col) => (Array.isArray(col) ? String(col[1]) : col.name));

  return (rows as unknown[][]).map((values) => {
    const record: Record<string, unknown> = {};
    columns.forEach((column, index) => {
      record[column] = values[index] ?? null;
    });
    return record;
  });
}

async function countPostgresRows(client: pg.PoolClient, table: string) {
  const result = await client.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM "${table}"`,
  );
  return Number(result.rows[0]?.count ?? 0);
}

async function insertBatch(
  client: pg.PoolClient,
  table: string,
  rows: Array<Record<string, unknown>>,
) {
  if (rows.length === 0) return 0;
  const columns = Object.keys(rows[0]!);
  const colList = columns.map((c) => `"${c}"`).join(", ");

  let inserted = 0;
  for (const row of rows) {
    const values = columns.map((column) => row[column] ?? null);
    const placeholders = values.map((_, index) => `$${index + 1}`).join(", ");
    await client.query(
      `INSERT INTO "${table}" (${colList}) VALUES (${placeholders})
       ON CONFLICT DO NOTHING`,
      values,
    );
    inserted += 1;
  }
  return inserted;
}

export async function migrateSqliteToPostgres(options: CliOptions) {
  const warnings: string[] = [];
  const startedAt = new Date().toISOString();
  const absoluteSqlite = resolveDatabasePath(options.sqlitePath);

  if (!fs.existsSync(absoluteSqlite) && absoluteSqlite !== ":memory:") {
    throw new Error(`SQLite database not found: ${absoluteSqlite}`);
  }

  const sqlite = new DatabaseSync(absoluteSqlite, { returnArrays: false });
  const tables = listUserTables(sqlite);
  const reports: TableReport[] = [];

  let pool: pg.Pool | null = null;
  let client: pg.PoolClient | null = null;

  if (!options.dryRun) {
    if (!options.databaseUrl) {
      throw new Error(
        "DATABASE_URL is required for --execute (or pass --database-url).",
      );
    }
    pool = new pg.Pool({ connectionString: options.databaseUrl, max: 3 });
    client = await pool.connect();
  }

  try {
    for (const table of tables) {
      const rows = readTableRows(sqlite, table);
      if (!client) {
        reports.push({
          table,
          sourceRows: rows.length,
          insertedRows: 0,
          skipped: false,
          reason: "dry-run",
        });
        continue;
      }

      const existing = await countPostgresRows(client, table);
      if (existing > 0 && !options.allowOverwrite) {
        warnings.push(
          `Refused to overwrite non-empty table "${table}" (${existing} rows). Re-run with --allow-overwrite.`,
        );
        reports.push({
          table,
          sourceRows: rows.length,
          insertedRows: 0,
          skipped: true,
          reason: "target-not-empty",
        });
        continue;
      }

      if (existing > 0 && options.allowOverwrite) {
        warnings.push(
          `Truncating "${table}" before reload (--allow-overwrite).`,
        );
        await client.query(`TRUNCATE TABLE "${table}" CASCADE`);
      }

      let insertedRows = 0;
      for (let offset = 0; offset < rows.length; offset += options.batchSize) {
        const batch = rows.slice(offset, offset + options.batchSize);
        insertedRows += await insertBatch(client, table, batch);
      }

      reports.push({
        table,
        sourceRows: rows.length,
        insertedRows,
        skipped: false,
      });
    }
  } finally {
    sqlite.close();
    client?.release();
    await pool?.end();
  }

  const finishedAt = new Date().toISOString();
  const report: MigrationReport = {
    startedAt,
    finishedAt,
    dryRun: options.dryRun,
    allowOverwrite: options.allowOverwrite,
    sqlitePath: absoluteSqlite,
    tables: reports,
    totals: {
      sourceRows: reports.reduce((sum, row) => sum + row.sourceRows, 0),
      insertedRows: reports.reduce((sum, row) => sum + row.insertedRows, 0),
      tablesMigrated: reports.filter((row) => !row.skipped && !options.dryRun)
        .length,
      tablesSkipped: reports.filter((row) => row.skipped).length,
    },
    warnings,
  };

  fs.mkdirSync(path.dirname(options.reportPath), { recursive: true });
  fs.writeFileSync(options.reportPath, JSON.stringify(report, null, 2));
  return report;
}

function isMainModule() {
  const entry = process.argv[1];
  if (!entry) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  const options = parseArgs(process.argv.slice(2));
  console.log(
    `SQLite→Postgres migration (${options.dryRun ? "dry-run" : "EXECUTE"})`,
  );
  const report = await migrateSqliteToPostgres(options);
  console.log(
    `Done. sourceRows=${report.totals.sourceRows} insertedRows=${report.totals.insertedRows}`,
  );
  console.log(`Report: ${options.reportPath}`);
  if (report.warnings.length) {
    for (const warning of report.warnings) {
      console.warn(`WARN: ${warning}`);
    }
  }
}

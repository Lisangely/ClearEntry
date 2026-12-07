import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { migrateSqliteToPostgres } from "./migrate-sqlite-to-postgres";

describe("migrateSqliteToPostgres dry-run", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports source rows without writing when dry-run", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clearentry-migrate-"));
    tempDirs.push(dir);
    const sqlitePath = path.join(dir, "source.sqlite");
    const reportPath = path.join(dir, "report.json");

    const sqlite = new DatabaseSync(sqlitePath);
    sqlite.exec(`
      CREATE TABLE companies (
        id text PRIMARY KEY NOT NULL,
        name text NOT NULL,
        code text NOT NULL,
        country text NOT NULL,
        status text NOT NULL DEFAULT 'active',
        created_at integer NOT NULL,
        updated_at integer NOT NULL
      );
      INSERT INTO companies (id, name, code, country, status, created_at, updated_at)
      VALUES ('c1', 'Acme', 'ACME', 'US', 'active', 1, 1);
    `);
    sqlite.close();

    const report = await migrateSqliteToPostgres({
      dryRun: true,
      allowOverwrite: false,
      batchSize: 50,
      sqlitePath,
      databaseUrl: null,
      reportPath,
    });

    expect(report.dryRun).toBe(true);
    expect(report.totals.sourceRows).toBeGreaterThanOrEqual(1);
    expect(report.totals.insertedRows).toBe(0);
    expect(fs.existsSync(reportPath)).toBe(true);
    const companies = report.tables.find((table) => table.table === "companies");
    expect(companies?.sourceRows).toBe(1);
    expect(companies?.reason).toBe("dry-run");
  });
});

/**
 * Convert ClearEntry SQLite schema dump into a Postgres bootstrap migration.
 * Keeps millisecond epoch integers for timestamp compatibility with the current app.
 */
import fs from "node:fs";
import path from "node:path";

const inputPath = process.argv[2] ?? "scripts/sqlite-schema-dump.sql";
const outputPath =
  process.argv[3] ??
  "apps/api/src/database/postgres/migrations/0001_init.sql";

const raw = fs.readFileSync(inputPath, "utf8");

const skipName = (name) =>
  name === "hts_codes_fts" ||
  name.startsWith("hts_codes_fts_") ||
  name.includes("sqlite_autoindex");

function unquoteIdent(value) {
  return String(value).replaceAll("`", "").replaceAll('"', "");
}

function convertCreateTable(sql) {
  const foreignKeys = [];
  let body = sql
    .replace(/^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?`([^`]+)`/i, (_, name) => {
      return `CREATE TABLE IF NOT EXISTS "${unquoteIdent(name)}"`;
    })
    .replaceAll("`", '"')
    // Catch any CREATE TABLE "name" that lost IF NOT EXISTS during quoting.
    .replace(
      /^CREATE TABLE (?!IF NOT EXISTS)"([^"]+)"/im,
      'CREATE TABLE IF NOT EXISTS "$1"',
    )
    .replace(/\binteger\b/gi, "bigint")
    .replace(/\breal\b/gi, "double precision")
    .replace(/\btext\b/gi, "text")
    .replace(
      /DEFAULT\s*\(unixepoch\(\)\s*\*\s*1000\)/gi,
      "DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint)",
    )
    .replace(/DEFAULT\s+true\b/gi, "DEFAULT 1")
    .replace(/DEFAULT\s+false\b/gi, "DEFAULT 0");

  const tableNameMatch = body.match(
    /CREATE TABLE IF NOT EXISTS "([^"]+)"/,
  );
  const tableName = tableNameMatch?.[1] ?? "unknown";

  body = body.replace(
    /,\s*FOREIGN KEY\s*\("([^"]+)"\)\s*REFERENCES\s*"([^"]+)"\s*\("([^"]+)"\)\s*(ON UPDATE \w+\s*)?(ON DELETE \w+\s*)?/gi,
    (
      _match,
      column,
      refTable,
      refColumn,
      onUpdate = "ON UPDATE NO ACTION ",
      onDelete = "ON DELETE NO ACTION ",
    ) => {
      const constraint = `${tableName}_${column}_fkey`;
      foreignKeys.push(
        `ALTER TABLE "${tableName}" ADD CONSTRAINT "${constraint}" FOREIGN KEY ("${column}") REFERENCES "${refTable}" ("${refColumn}") ${onUpdate.trim()} ${onDelete.trim()};`,
      );
      return "";
    },
  );

  // Clean trailing commas before closing paren / constraints.
  body = body.replace(/,\s*CONSTRAINT/gi, ",\n\tCONSTRAINT");
  body = body.replace(/,\s*\)/g, "\n)");

  return { sql: body, foreignKeys };
}

function convertCreateIndex(sql) {
  return sql
    .replace(/^CREATE\s+(UNIQUE\s+)?INDEX\s+`([^`]+)`\s+ON\s+`([^`]+)`/i, (_, unique, name, table) => {
      const u = unique ? "UNIQUE " : "";
      return `CREATE ${u}INDEX IF NOT EXISTS "${unquoteIdent(name)}" ON "${unquoteIdent(table)}"`;
    })
    .replaceAll("`", '"');
}

const blocks = raw.split(/\n(?=-- )/);
const tables = [];
const foreignKeys = [];
const indexes = [];
const skipped = [];

for (const block of blocks) {
  const trimmed = block.trim();
  if (!trimmed) continue;
  const header = trimmed.match(/^--\s+(\w+):\s+(.+)$/m);
  if (!header) continue;
  const type = header[1];
  const name = header[2].trim();
  if (skipName(name)) {
    skipped.push(`${type}:${name}`);
    continue;
  }
  const sqlMatch = trimmed.match(/CREATE[\s\S]+;/i);
  if (!sqlMatch) continue;
  const sql = sqlMatch[0];
  if (type === "table") {
    if (/VIRTUAL TABLE/i.test(sql)) {
      skipped.push(`${type}:${name}`);
      continue;
    }
    const converted = convertCreateTable(sql);
    tables.push(converted.sql);
    foreignKeys.push(...converted.foreignKeys);
  } else if (type === "index") {
    indexes.push(convertCreateIndex(sql));
  } else {
    skipped.push(`${type}:${name}`);
  }
}

const membershipSql = `
CREATE TABLE IF NOT EXISTS "company_memberships" (
  "id" text PRIMARY KEY NOT NULL,
  "company_id" text NOT NULL REFERENCES "companies"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  "supabase_user_id" text NOT NULL,
  "email" text,
  "role" text DEFAULT 'member' NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" bigint DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint) NOT NULL,
  "updated_at" bigint DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint) NOT NULL,
  CONSTRAINT "company_memberships_role_check" CHECK ("role" in ('owner', 'admin', 'member', 'viewer')),
  CONSTRAINT "company_memberships_status_check" CHECK ("status" in ('active', 'invited', 'disabled'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "company_memberships_user_company_uidx"
  ON "company_memberships" ("supabase_user_id", "company_id");
CREATE INDEX IF NOT EXISTS "company_memberships_company_id_idx"
  ON "company_memberships" ("company_id");
CREATE INDEX IF NOT EXISTS "company_memberships_user_id_idx"
  ON "company_memberships" ("supabase_user_id");
`.trim();

const ftsSql = `
-- HTS full-text search (Postgres replacement for SQLite FTS5)
ALTER TABLE "hts_codes" ADD COLUMN IF NOT EXISTS "search_vector" tsvector;
CREATE INDEX IF NOT EXISTS "hts_codes_search_vector_gin"
  ON "hts_codes" USING GIN ("search_vector");

CREATE OR REPLACE FUNCTION clearentry_hts_codes_search_vector_update()
RETURNS trigger AS $$
BEGIN
  NEW.search_vector :=
    setweight(to_tsvector('english', coalesce(NEW.hts_code, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.normalized_code, '')), 'A') ||
    setweight(to_tsvector('english', coalesce(NEW.description, '')), 'B');
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS hts_codes_search_vector_trigger ON "hts_codes";
CREATE TRIGGER hts_codes_search_vector_trigger
BEFORE INSERT OR UPDATE OF hts_code, normalized_code, description
ON "hts_codes"
FOR EACH ROW
EXECUTE FUNCTION clearentry_hts_codes_search_vector_update();

UPDATE "hts_codes"
SET "search_vector" =
  setweight(to_tsvector('english', coalesce(hts_code, '')), 'A') ||
  setweight(to_tsvector('english', coalesce(normalized_code, '')), 'A') ||
  setweight(to_tsvector('english', coalesce(description, '')), 'B')
WHERE "search_vector" IS NULL;
`.trim();

const header = `-- ClearEntry Postgres bootstrap (generated from SQLite schema)
-- Timestamps remain epoch milliseconds (bigint) for dual-path compatibility.
-- FTS5 virtual table hts_codes_fts is replaced by search_vector + GIN below.
-- company_memberships supports Supabase Auth company scoping.
`;

const body = [
  header,
  "BEGIN;",
  ...tables,
  membershipSql,
  ...foreignKeys,
  ...indexes,
  ftsSql,
  `CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
  "id" serial PRIMARY KEY,
  "hash" text NOT NULL,
  "created_at" bigint NOT NULL
);`,
  "COMMIT;",
  "",
  `-- Skipped SQLite-only objects: ${skipped.join(", ") || "(none)"}`,
].join("\n\n");

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, body);
console.log(
  `Wrote ${outputPath} (${tables.length} tables, ${foreignKeys.length} fks, ${indexes.length} indexes, skipped ${skipped.length})`,
);

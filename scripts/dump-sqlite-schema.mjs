import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";

const dbPath = process.argv[2] ?? "storage/clearentry.sqlite";
const db = new DatabaseSync(dbPath);
const rows = db
  .prepare(
    `SELECT type, name, sql FROM sqlite_master
     WHERE name NOT LIKE 'sqlite_%'
       AND name NOT LIKE '__drizzle%'
     ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END, name`,
  )
  .all();

const out = rows
  .map((row) => {
    const type = Array.isArray(row) ? row[0] : row.type;
    const name = Array.isArray(row) ? row[1] : row.name;
    const sql = Array.isArray(row) ? row[2] : row.sql;
    return `-- ${type}: ${name}\n${sql ?? ""};`;
  })
  .join("\n\n");

fs.writeFileSync("scripts/sqlite-schema-dump.sql", out);
console.log(`Wrote scripts/sqlite-schema-dump.sql (${rows.length} objects)`);
db.close();

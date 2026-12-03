import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const configuredPath = process.env.DATABASE_PATH ?? "storage/clearentry.sqlite";
const databasePath = path.isAbsolute(configuredPath)
  ? configuredPath
  : path.resolve(repoRoot, configuredPath);

const db = new DatabaseSync(databasePath);
db.exec("PRAGMA foreign_keys = ON;");

const objects = db
  .prepare(
    `SELECT type, name FROM sqlite_master
     WHERE type IN ('table', 'index')
     AND name NOT LIKE 'sqlite_%'
     ORDER BY type, name`,
  )
  .all();

console.log(`Database: ${databasePath}`);
console.log(`foreign_keys=${db.prepare("PRAGMA foreign_keys").get().foreign_keys}`);
console.log(objects);

db.close();

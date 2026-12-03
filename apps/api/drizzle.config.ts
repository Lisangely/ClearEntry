import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "drizzle-kit";

const apiRoot = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(apiRoot, "../..");

const configuredPath = process.env.DATABASE_PATH ?? "storage/clearentry.sqlite";
const absoluteDatabasePath = path.isAbsolute(configuredPath)
  ? configuredPath
  : path.resolve(repoRoot, configuredPath);

fs.mkdirSync(path.dirname(absoluteDatabasePath), { recursive: true });

export default defineConfig({
  schema: "./src/database/schema.ts",
  out: "./src/database/migrations",
  dialect: "sqlite",
  dbCredentials: {
    url: `file:${absoluteDatabasePath}`,
  },
  strict: true,
  verbose: true,
});

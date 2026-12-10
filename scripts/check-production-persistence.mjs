#!/usr/bin/env node
/**
 * Stage 8 (partial) / Stage 2 guardrail: fail CI when production persistence
 * regresses to silent SQLite under DATABASE_PROVIDER=postgres.
 *
 * This is a static scaffold — expand as more modules cut over.
 * Never prints secrets; only reads source files.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const failures = [];
const warnings = [];

function read(relPath) {
  return fs.readFileSync(path.join(repoRoot, relPath), "utf8");
}

function mustContain(relPath, pattern, message) {
  const source = read(relPath);
  if (!pattern.test(source)) {
    failures.push(`${relPath}: ${message}`);
  }
}

function mustNotContain(relPath, pattern, message) {
  const source = read(relPath);
  if (pattern.test(source)) {
    failures.push(`${relPath}: ${message}`);
  }
}

function warnIfContains(relPath, pattern, message) {
  const source = read(relPath);
  if (pattern.test(source)) {
    warnings.push(`${relPath}: ${message}`);
  }
}

// --- Stage 2 central provider ---
mustContain(
  "apps/api/src/database/client.ts",
  /assertSqliteProviderAllowed/,
  "missing assertSqliteProviderAllowed — SQLite must fail closed under postgres",
);
mustNotContain(
  "apps/api/src/database/client.ts",
  /const\s+defaultDatabase\s*=\s*createDatabase\s*\(/,
  "eager createDatabase() singleton must not run at module load (silent SQLite on beta)",
);
mustContain(
  "apps/api/src/database/client.ts",
  /createLazyProxy|getDefaultSqliteHandle/,
  "default db/sqlite exports must be lazy under postgres",
);
mustContain(
  "apps/api/src/config.ts",
  /superRefine[\s\S]*DATABASE_PROVIDER[\s\S]*DATABASE_URL|DATABASE_URL[\s\S]*superRefine/,
  "config must validate DATABASE_URL when DATABASE_PROVIDER=postgres",
);
mustContain(
  "apps/api/src/database/provider.ts",
  /assertProductionDatabaseReady/,
  "missing assertProductionDatabaseReady startup guard",
);
mustContain(
  "apps/api/src/index.ts",
  /assertProductionDatabaseReady/,
  "API boot must call assertProductionDatabaseReady",
);
mustContain(
  "apps/api/src/modules/health/health.routes.ts",
  /getAppPostgresPool/,
  "health probe must reuse shared Postgres pool (no per-request open/close)",
);

// --- Known residual risk (warn until Stage 3/4 cutover) ---
warnIfContains(
  "apps/api/src/modules/hts/hybrid-semantic-search.service.ts",
  /hts_codes_fts|bm25\s*\(/,
  "HTS hybrid FTS still SQLite-oriented (Stage 4 follow-up)",
);

const packageJson = JSON.parse(read("package.json"));
if (!packageJson.scripts?.["check:production-persistence"]) {
  failures.push(
    'package.json: missing "check:production-persistence" script',
  );
}

if (failures.length > 0) {
  console.error("check:production-persistence FAILED:");
  for (const item of failures) {
    console.error(`  - ${item}`);
  }
  if (warnings.length > 0) {
    console.error("Warnings:");
    for (const item of warnings) {
      console.error(`  - ${item}`);
    }
  }
  process.exit(1);
}

console.log("check:production-persistence OK");
if (warnings.length > 0) {
  console.log("Warnings (non-blocking):");
  for (const item of warnings) {
    console.log(`  - ${item}`);
  }
}

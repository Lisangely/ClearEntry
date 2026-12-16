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

// --- Stage 4 hybrid search must dual-path Postgres ---
mustContain(
  "apps/api/src/modules/hts/hybrid-semantic-search.service.ts",
  /isPostgresProvider/,
  "hybrid semantic search must branch on isPostgresProvider (no silent SQLite FTS on beta)",
);
mustContain(
  "apps/api/src/modules/hts/hybrid-semantic-search.service.ts",
  /HTS_PG_SEARCH_SQL|buildHtsTsQuery/,
  "hybrid semantic search must use Postgres tsvector helpers under postgres",
);
mustContain(
  "apps/api/src/modules/hts/classification-profile.service.ts",
  /isPostgresProvider/,
  "classification-profile must dual-path Postgres",
);
mustContain(
  "apps/api/src/modules/hts/clarification-questions.service.ts",
  /isPostgresProvider/,
  "clarification-questions must dual-path Postgres",
);
mustContain(
  "apps/api/src/modules/hts/cbp-rulings.service.ts",
  /isPostgresProvider/,
  "cbp-rulings must dual-path Postgres",
);
mustContain(
  "apps/api/src/modules/hts/verified-classifications.service.ts",
  /isPostgresProvider/,
  "verified-classifications must dual-path Postgres",
);
mustContain(
  "apps/api/src/modules/hts/client-hts-references.service.ts",
  /isPostgresProvider/,
  "client HTS references must dual-path Postgres (no silent SQLite on beta)",
);
mustContain(
  "apps/api/src/database/postgres/migrations/0009_client_hts_references.sql",
  /CREATE TABLE IF NOT EXISTS "client_hts_references"/,
  "Postgres migration must create client_hts_references",
);
mustContain(
  "apps/api/src/database/postgres/migrations/0009_client_hts_references.sql",
  /docket_number/,
  "Postgres migration must add shipments.docket_number",
);
mustContain(
  "apps/api/src/database/postgres/migrations/0010_client_hts_product_code.sql",
  /normalized_product_code/,
  "Postgres migration must add client HTS product_code columns",
);
mustContain(
  "apps/api/src/modules/hts/client-hts-references.ts",
  /resolveDbImportsCompanyMapping/,
  "DB Imports company mapping must reuse client HTS reference helpers",
);
mustContain(
  "apps/api/src/modules/hts/hts-legal-notes.service.ts",
  /isPostgresProvider/,
  "hts-legal-notes must dual-path Postgres",
);
mustContain(
  "apps/api/src/modules/hts/product-web-research.service.ts",
  /isPostgresProvider/,
  "product-web-research must dual-path Postgres",
);

const htsReviewsPostgresPath =
  "apps/api/src/modules/hts/hts-reviews.postgres.ts";
if (!fs.existsSync(path.join(repoRoot, htsReviewsPostgresPath))) {
  failures.push(`${htsReviewsPostgresPath}: missing Postgres helper for HTS reviews`);
}
mustContain(
  "apps/api/src/modules/hts/hts.service.ts",
  /hts-reviews\.postgres/,
  "hts.service must import HTS reviews Postgres helpers",
);

// Residual SQLite FTS usage is OK only behind the sqlite provider branch.
warnIfContains(
  "apps/api/src/modules/hts/hybrid-semantic-search.service.ts",
  /hts_codes_fts/,
  "SQLite FTS5 still present for local/dev path (expected until full SQLite removal)",
);

mustContain(
  "Dockerfile",
  /db:migrate:postgres/,
  "Docker boot must run Postgres migrations when DATABASE_PROVIDER=postgres",
);
mustContain(
  "apps/api/src/database/migrate.ts",
  /DATABASE_PROVIDER=postgres/,
  "SQLite migrate CLI must refuse to run under DATABASE_PROVIDER=postgres",
);
mustContain(
  "apps/api/src/database/postgres/migrate.ts",
  /isDuplicateSchemaError|42710/,
  "Postgres migrate must tolerate already-applied schema (duplicate objects) for beta boot",
);
mustContain(
  "apps/api/src/database/postgres/migrate.ts",
  /ROLLBACK/,
  "Postgres migrate must ROLLBACK aborted txn before recording skipped migrations (25P02)",
);
mustContain(
  "apps/api/src/database/postgres/migrate.ts",
  /to_regclass|isBootstrapSchemaPresent|shipments/,
  "Postgres migrate must skip 0001_init when bootstrap schema already present",
);

// --- Stage 5 storage: supabase path must be fail-closed ---
mustContain(
  "apps/api/src/storage/index.ts",
  /STORAGE_PROVIDER=supabase|storageProvider === ["']supabase["']/,
  "document storage must branch on STORAGE_PROVIDER=supabase",
);
mustContain(
  "apps/api/src/storage/index.ts",
  /SUPABASE_URL|supabaseUrl/,
  "supabase storage must require SUPABASE_URL / service role",
);
mustContain(
  "apps/api/src/storage/supabase-object-storage.ts",
  /createSupabaseObjectStorage|storage\.from/,
  "supabase object storage module must exist",
);

// Stage 6: extraction jobs already dual-path; keep the guard.
mustContain(
  "apps/api/src/modules/extractions/extraction-jobs.service.ts",
  /isPostgresProvider/,
  "extraction jobs must dual-path Postgres (no durable job state on SQLite in beta)",
);

mustContain(
  "apps/api/src/modules/extractions/diagnostics/diagnostics.service.ts",
  /isPostgresProvider/,
  "diagnostics must dual-path Postgres (no silent SQLite reads on beta)",
);
mustContain(
  "apps/api/src/database/provider.ts",
  /assertProductionStorageReady/,
  "missing assertProductionStorageReady (Stage 5 supabase fail-closed)",
);
mustContain(
  "apps/api/src/index.ts",
  /assertProductionStorageReady/,
  "API boot must call assertProductionStorageReady on beta/production",
);
mustContain(
  "apps/api/src/database/migrate-sqlite-to-postgres.ts",
  /allow-overwrite|dryRun|dry-run/,
  "SQLite→Postgres migrate tool must default dry-run / require allow-overwrite",
);
mustNotContain(
  "Dockerfile",
  /db:migrate:sqlite-to-pg|migrate-sqlite-to-postgres/,
  "Docker boot must never auto-run SQLite→Postgres data copy against Supabase",
);

// --- CCP-65 business modules must dual-path Postgres ---
const ccp65Modules = [
  [
    "apps/api/src/modules/comparisons/comparisons.service.ts",
    "comparisons",
  ],
  ["apps/api/src/modules/duties/duties.service.ts", "duties"],
  [
    "apps/api/src/modules/trade-remedies/adcvd-review.service.ts",
    "adcvd-review",
  ],
  [
    "apps/api/src/modules/trade-remedies/additional-tariff.service.ts",
    "additional-tariff",
  ],
  [
    "apps/api/src/modules/product-compliance/product-compliance.service.ts",
    "product-compliance",
  ],
  [
    "apps/api/src/modules/reports/compliance-report.service.ts",
    "compliance-report",
  ],
  [
    "apps/api/src/modules/extractions/manual-mapping.service.ts",
    "manual-mapping",
  ],
];

for (const [relPath, label] of ccp65Modules) {
  mustContain(
    relPath,
    /isPostgresProvider/,
    `${label} must dual-path Postgres (isPostgresProvider)`,
  );
}

const ccp65PostgresHelpers = [
  "apps/api/src/modules/comparisons/comparisons.postgres.ts",
  "apps/api/src/modules/duties/duties.postgres.ts",
  "apps/api/src/modules/trade-remedies/adcvd-review.postgres.ts",
  "apps/api/src/modules/trade-remedies/additional-tariff.postgres.ts",
  "apps/api/src/modules/product-compliance/product-compliance.postgres.ts",
  "apps/api/src/modules/reports/compliance-report.postgres.ts",
];

for (const relPath of ccp65PostgresHelpers) {
  if (!fs.existsSync(path.join(repoRoot, relPath))) {
    failures.push(`${relPath}: missing Postgres helper module for CCP-65`);
  }
}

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

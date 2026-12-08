# Phase 3.0 — Dual-path database & beta workflow

Spanish overview lives in the Project store result doc. This file is the
engineering workflow for local vs beta.

## Local (default)

```bash
DATABASE_PROVIDER=sqlite
STORAGE_PROVIDER=local
AUTH_REQUIRED=false
npm run db:migrate
npm run dev
```

- SQLite file: `storage/clearentry.sqlite` (kept; not deleted by Phase 3).
- Documents: `storage/documents` via `LocalObjectStorage`.
- Existing Vitest suite continues to use the SQLite Drizzle client.

## Beta (Supabase Postgres + Storage + Auth)

```bash
DATABASE_PROVIDER=postgres
DATABASE_URL=postgresql://...   # Supabase pooler
STORAGE_PROVIDER=supabase
SUPABASE_URL=...
SUPABASE_SERVICE_ROLE_KEY=...   # server only
SUPABASE_STORAGE_BUCKET=clearentry-documents
AUTH_REQUIRED=true
HOST=0.0.0.0
```

### Schema / migrate

```bash
# Apply versioned Postgres SQL (apps/api/src/database/postgres/migrations)
npm run db:migrate:postgres -w @clearentry/api

# Dry-run SQLite → Postgres copy (preserves UUID text IDs)
npm run db:migrate:sqlite-to-pg -w @clearentry/api -- --dry-run

# Execute only with explicit confirmation flag
npm run db:migrate:sqlite-to-pg -w @clearentry/api -- --execute --allow-overwrite
```

### HTS search

| Local SQLite | Beta Postgres |
|--------------|---------------|
| FTS5 `hts_codes_fts` + `bm25()` | `hts_codes.search_vector` + GIN / `ts_rank_cd` |

Helpers: `apps/api/src/database/postgres/hts-search.ts`. Hybrid search service
still uses FTS5 on SQLite; wire PG SQL when cutting services over to Postgres.

### Cut-over services (shared pool)

When `DATABASE_PROVIDER=postgres`, these routes use `getAppPostgresPool()`:

- companies, shipments, documents, audit, dashboard, bug-reports, memberships, health
- products, extraction-jobs (Scan), document_extractions, document_ocr_pages (via jobs), transport-apply

Still SQLite on beta until a later cutover: HTS reference/search, duties, comparisons,
compliance reports, product compliance, trade remedies, manual-mapping OCR reads,
and related classification caches.

Local/tests keep the SQLite Drizzle client (`DATABASE_PROVIDER=sqlite`).

### Why not a fragile dual ORM abstraction?

Route services keep the battle-tested SQLite Drizzle schema for local/tests.
Postgres gets its own versioned SQL migrations + client factory selected by
`DATABASE_PROVIDER`. Shared domain logic stays in services; cut-over modules
branch to raw SQL against the shared pool.

## Render Free notes (OCR)

- Ephemeral disk: always use Supabase Storage for binaries; OCR temps under
  `OCR_TEMP_DIR` / `/tmp`, cleaned after each job.
- Spin-down after ~15 minutes idle; cold starts + tesseract.js WASM load add
  latency.
- Free RAM/CPU can OOM on large multi-page PDFs at 300 DPI — lower
  `OCR_DPI` / `OCR_MAX_PAGES` for beta if needed.
- Prefer **one** Web Service (API). Host the Vite web build as a Static Site
  or same origin with CORS — do not create paid instances without approval.

## Auth

- JWT validated **server-side** with Supabase Admin `auth.getUser(token)`.
- Valid Supabase JWT is enough for access when `AUTH_REQUIRED=true`.
- `company_memberships` stays available for optional company scoping later.
- `/api/health` stays public for Render health checks.

# ClearEntry private beta — env checklist (no secret values)

Paste values **only** in the Render Dashboard (or Supabase dashboard).  
Never commit `.env`. Never paste secrets into chat, PRs, or bug reports.

## Required for Free Render Web Service `clearentry-beta`

| Key | Where it comes from | Notes |
|-----|---------------------|-------|
| `HOST` | `0.0.0.0` | Required on Render |
| `PORT` | Render sets automatically | Do not hardcode in dashboard unless needed |
| `APP_URL` | `https://<clearentry-beta>.onrender.com` | Public service URL |
| `CORS_ORIGIN` | Same as `APP_URL` (single-service) | Or tester web origin if split |
| `SERVE_WEB` | `true` | Dockerfile default; API serves Vite `dist` |
| `APP_CHANNEL` | `beta` | Version badge |
| `APP_BUILD_ID` | CI SHA or Render deploy id | Soft-update comparison |
| `APP_BUILD_DATE` | `YYYY.MM.DD` | Badge label |
| `DATABASE_PROVIDER` | `postgres` (target) or `sqlite` (smoke) | See note below |
| `DATABASE_URL` | Supabase **transaction pooler** URI | Required when provider=`postgres` |
| `STORAGE_PROVIDER` | `supabase` | Ephemeral Render disk |
| `SUPABASE_URL` | Supabase project URL | Server only |
| `SUPABASE_ANON_KEY` | Supabase anon key | Required for web login (`GET /api/auth/config`); safe for browser |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role | **Server only — never `VITE_`** |
| `SUPABASE_STORAGE_BUCKET` | `clearentry-documents` | Private bucket |
| `AUTH_REQUIRED` | `true` once Auth users exist | Keep `false` for first smoke if needed |
| `OCR_TEMP_DIR` | `/tmp` | Cleanup after jobs |
| `OCR_ENABLED` | `true` | Local Tesseract; watch Free RAM |

## Optional

| Key | Notes |
|-----|-------|
| `AI_EXTRACTION_ENABLED` | Keep `false` unless paying for a provider |
| `AI_API_KEY` | Backend only |
| `BRAVE_SEARCH_API_KEY` | Backend only |
| `HTS_IMPORT_TOKEN` | Change from local default on beta |

## Supabase Free project steps (dashboard / MCP when connected)

1. Create **Free** project (no paid add-ons).
2. Apply migrations: `DATABASE_URL=... npm run db:migrate:postgres -w @clearentry/api`  
   (`0001_init` + `0002_bug_reports`, non-destructive).
3. Storage → create private bucket `clearentry-documents` (no public policies).
4. Auth → create admin + tester users. `company_memberships` is optional (valid credentials alone grant API access).
5. Copy URL / anon / service role into **Render env only**.

## Database provider note (Phase 3.1)

Most business routes still use the SQLite Drizzle client (Phase 3.0 dual-path).  
For a functional private-beta smoke on Free Render before full Postgres cutover:

- Set `DATABASE_PROVIDER=sqlite` and accept **ephemeral** data across restarts, **or**
- Set `DATABASE_PROVIDER=postgres` after wiring route cutover (follow-up).

Health, version, memberships lookup, and bug reports already support Postgres when `DATABASE_PROVIDER=postgres` + `DATABASE_URL` are set.

## Render service settings

- Repo: `Lisangely/ClearEntry` (public OK per Lisangely)
- Branch: `beta`
- Runtime: Docker (`Dockerfile` at repo root)
- Plan: **Free**
- Health check: `/api/health`
- Auto-Deploy: **After CI Checks Pass**

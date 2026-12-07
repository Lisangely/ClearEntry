# Render deploy prep (private beta — do not run until authorized)

ClearEntry Phase 3.0 prepares Docker + env + CI. **No public deploy** and
**no paid Render resources** without Lisangely approval.

## Exact future steps (when authorized)

1. Create a **Supabase** free project (Postgres + Auth + Storage).
2. Create private Storage bucket `clearentry-documents` (no public policies).
3. Apply Postgres migrations:
   `DATABASE_URL=... npm run db:migrate:postgres -w @clearentry/api`
4. Optionally migrate local data:
   `npm run db:migrate:sqlite-to-pg -w @clearentry/api -- --dry-run`
   then `--execute` only after reviewing the report.
5. Create one Supabase Auth user (tester) and insert `company_memberships`.
6. In Render Dashboard (Free Web Service only if approved):
   - Connect repo `Lisangely/ClearEntry`
   - Branch: `beta` (prepare branch; do not auto-deploy unfinished `main` work)
   - Runtime: Docker (`Dockerfile` at repo root)
   - Health check path: `/api/health`
   - Env: `HOST=0.0.0.0`, `PORT` (Render sets), `DATABASE_PROVIDER=postgres`,
     `DATABASE_URL`, `STORAGE_PROVIDER=supabase`, `SUPABASE_*`,
     `AUTH_REQUIRED=true`, `CORS_ORIGIN`, `APP_URL`
7. Optional Static Site for `apps/web` build with `VITE_API_URL` pointing at
   the private API URL.
8. Confirm spin-down / OCR limits acceptable for beta testers.

## CI

GitHub Actions runs typecheck, tests, and Docker build on `main` / `beta` /
`cursor/**`. It does **not** deploy.

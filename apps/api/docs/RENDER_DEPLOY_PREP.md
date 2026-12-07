# Render deploy prep (private beta — do not run until authorized)

ClearEntry Phase 3.0 prepares Docker + env + CI. **No public deploy** and
**no paid Render resources** without Lisangely approval.

## Exact steps (Free only — authorized)

See also `BETA_ENV_CHECKLIST.md` for the full env key list (**no secret values**).

1. Create a **Supabase Free** project (Postgres + Auth + Storage).
2. Create private Storage bucket `clearentry-documents` (no public policies).
3. Apply Postgres migrations (non-destructive):
   `DATABASE_URL=... npm run db:migrate:postgres -w @clearentry/api`
4. Optionally migrate local data:
   `npm run db:migrate:sqlite-to-pg -w @clearentry/api -- --dry-run`
   then `--execute` only after reviewing the report.
5. Create Supabase Auth users (admin + tester). Membership rows are optional for beta access.
6. In Render Dashboard (**Free** Web Service `clearentry-beta`):
   - Connect repo `Lisangely/ClearEntry` (public OK per Lisangely)
   - Branch: `beta`
   - Runtime: Docker (`Dockerfile` at repo root) — serves API **and** Vite web
   - Health check path: `/api/health`
   - Auto-Deploy: **After CI Checks Pass**
   - Paste env keys from `BETA_ENV_CHECKLIST.md` in the Render dashboard only
7. Confirm spin-down / OCR limits acceptable for beta testers. If Free OOMs on OCR, stop and ask before any paid plan.

## CI

GitHub Actions runs typecheck, tests, and Docker build on `main` / `beta` /
`cursor/**`. Deploy is owned by Render auto-deploy after CI on `beta`.

# ClearEntry

ClearEntry is a **local MVP** for customs compliance workflows. It helps teams organize importer companies, import shipments, product line items, and shipping documents before deeper compliance automation is added.

This repository is intended for local demonstration and development. It is **not production-ready**: authentication, multi-tenant isolation, and hardened security controls are future work.

## Technology stack

- **Web:** React 19, Vite, Tailwind CSS, React Router
- **API:** Hono on Node.js
- **Validation / shared types:** Zod (`packages/shared`)
- **Database:** SQLite via Drizzle ORM
- **Document storage:** Local filesystem with an abstraction prepared for future Cloudflare R2 migration
- **Testing:** Vitest

## Requirements

- Node.js 22 or newer
- npm 10 or newer

No paid cloud services or API keys are required.

## Installation

```bash
npm install
```

## Environment configuration

Local defaults are provided in:

- `apps/api/.env`
- `apps/web/.env`

Recreate them from the examples if needed:

- `apps/api/.env.example`
- `apps/web/.env.example`

### API (`apps/api/.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3001` | API port |
| `HOST` | `127.0.0.1` | API bind address |
| `DATABASE_PATH` | `storage/clearentry.sqlite` | SQLite file path (relative to repo root) |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed web origin |
| `DOCUMENTS_PATH` | `storage/documents` | Local document storage root |
| `MAX_UPLOAD_BYTES` | `15728640` | Max upload size (15 MB) |

### Web (`apps/web/.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_PROXY_TARGET` | `http://127.0.0.1:3001` | Vite proxy target for `/api` |

## Database commands

Initialize or apply migrations:

```bash
npm run db:init
```

Equivalent migration command:

```bash
npm run db:migrate
```

Generate a new Drizzle migration after schema changes:

```bash
npm run db:generate
npm run db:migrate
```

Inspect tables and indexes:

```bash
npm run db:inspect -w @clearentry/api
```

SQLite data lives at `storage/clearentry.sqlite` (gitignored). Uploaded files live under `storage/documents/` (also gitignored).

## Development startup

```bash
npm run db:init
npm run dev
```

- Web UI: http://localhost:5173
- API health: http://127.0.0.1:3001/api/health

The Vite dev server proxies `/api` to the API.

Run apps individually if needed:

```bash
npm run dev:api
npm run dev:web
```

## Optional demo seed

Load clearly labeled fictional demo data for manager walkthroughs:

```bash
npm run db:seed
```

The seed creates:

- 3 demo companies (`DEMO-ATLAS`, `DEMO-PACIFIC`, `DEMO-MERIDIAN`)
- 5 demo shipments (`DEMO-SHP-001` … `DEMO-SHP-005`)
- Several product lines per shipment
- Mixed shipment statuses

It does **not** create uploaded documents. Upload PDFs/images during the live demo.

Demo records are labeled with `[DEMO]` / `DEMO-*` and can be re-seeded safely (previous demo rows are replaced).

## Testing commands

```bash
npm test
npm run typecheck
npm run build
```

Workspace-specific:

```bash
npm run test -w @clearentry/api
npm run test -w @clearentry/web
```

No separate ESLint config is present in this MVP; TypeScript (`typecheck`) is the primary static gate.

## Current features

- **Dashboard:** live totals, recent shipments, status distribution, recent activity, quick actions
- **Companies:** create, edit, detail view, activate/deactivate, search/filter
- **Shipments:** create (linked to company), edit, status changes, filters, detail workspace
- **Products:** add/edit/delete line items; line totals and shipment totals (money stored as minor units)
- **Documents:** upload/list/preview/download/delete; type/size/signature checks; local filesystem storage
- **Settings:** local API/database health view

## Future features

- User authentication and authorization
- True multi-tenant isolation
- Customs compliance automation (HTS validation, duty analysis, AD/CVD)
- OCR / AI document extraction
- Cloudflare R2 (or equivalent) object storage
- Production hardening, audit logging, and deployment tooling

## Known limitations

- Local single-user MVP with **no authentication**
- No tenant isolation beyond company records in one shared database
- Compliance Review tab is intentionally a placeholder
- Settings preferences are display-only
- Document storage is local disk only
- Not hardened for public internet exposure

## Project structure

```text
apps/api        Hono API, Drizzle schema/migrations, document storage
apps/web        React UI
packages/shared Shared Zod schemas and TypeScript types
storage/        Local SQLite DB and uploaded documents (gitignored)
```

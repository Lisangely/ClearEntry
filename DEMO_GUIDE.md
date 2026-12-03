# ClearEntry Demo Guide

A short script for demonstrating the **local ClearEntry MVP** to a manager.

**Important framing:** this is a local demonstration build. It is useful for workflow review, but it is not a production customs platform yet (no login, no tenant isolation, no automated compliance).

## Before you start (5 minutes)

1. Install dependencies (once):

```bash
npm install
```

2. Initialize the database:

```bash
npm run db:init
```

3. Load fictional demo data (optional but recommended):

```bash
npm run db:seed
```

4. Start the app:

```bash
npm run dev
```

5. Open http://localhost:5173

6. Keep one small sample PDF and one image (JPG/PNG) ready for the document upload step. Do not rely on pre-seeded documents — the seed intentionally leaves documents empty.

## Talking points to set expectations

- ClearEntry organizes companies, shipments, products, and shipping documents locally.
- Dashboard numbers come from SQLite, not hardcoded sample cards.
- Compliance automation (HTS checks, duty analysis, AD/CVD) is reserved for a later phase.
- Authentication and multi-tenant security are future requirements.

## Demo flow (12–15 minutes)

### 1. Dashboard (2 minutes)

1. Open **Dashboard**.
2. Point out the five summary cards:
   - Total Companies
   - Total Shipments
   - Active Shipments (`In Progress`)
   - Shipments Under Review
   - Total Documents
3. Show **Recent Shipments**, the **Shipment Status Overview** chart, and **Recent Activity**.
4. Use a Quick Action (**Create Shipment** or **Add Company**) to prove navigation works.

If you used `npm run db:seed`, call out that company names include `[DEMO]` so the audience knows the data is fictional.

### 2. Companies (2 minutes)

1. Open **Companies**.
2. Search for `DEMO` or `Atlas`.
3. Open **[DEMO] Atlas Import Partners**.
4. Show company details, shipment count, and recent shipments.
5. Optionally **Deactivate** / **Activate** Meridian (`DEMO-MERIDIAN`) to show status control without deleting history.
6. Create a tiny new company if you want to prove live writes (for example `Demo Walkthrough Co`).

### 3. Shipments (3 minutes)

1. Open **Shipments**.
2. Filter by company and status.
3. Open `DEMO-SHP-001` (In Progress) and `DEMO-SHP-002` (Under Review).
4. Show Overview fields: company association, route, transportation mode, dates.
5. Change status on a draft shipment (for example `DEMO-SHP-004`) to **In Progress**, then return to Dashboard later to show the active count update.

### 4. Products (3 minutes)

1. Inside a shipment detail page, open the **Products** tab.
2. Point out existing demo line items and totals.
3. Add one product quickly (SKU, description, origin, quantity, unit price).
4. Highlight:
   - Line total calculation
   - Shipment totals updating in the products panel / overview cards
5. Edit or delete the product you added to show full CRUD.

### 5. Documents (3 minutes)

1. Stay on the same shipment and open the **Documents** tab.
2. Choose a category (for example Commercial Invoice).
3. Upload your sample PDF via drag-and-drop.
4. Show the table fields: filename, category, size, upload date.
5. Preview the PDF, download it, then optionally upload a PNG/JPG.
6. Open the global **Documents** page and filter by company/shipment/type.
7. Delete one uploaded file to show controlled removal.

Mention security basics briefly:

- Only allowed file types are accepted
- Upload size is limited
- Files are stored on local disk, not in SQLite blobs
- Downloads go through API endpoints (not a public static folder)

### 6. Persistence check (1 minute)

1. Stop the `npm run dev` processes.
2. Start again with `npm run dev`.
3. Confirm the dashboard counts, shipment products, and uploaded documents are still present.

### 7. Close with roadmap (1 minute)

Show the **Compliance Review** tab and say it is intentionally reserved.

Recommended next investments:

1. Authentication and authorization
2. Tenant isolation
3. Compliance automation
4. Cloud object storage (for example R2)
5. Production hardening

## Suggested Q&A answers

**Is this production-ready?**  
No. It is a local MVP for workflow validation.

**Where is the data stored?**  
Local SQLite (`storage/clearentry.sqlite`) and local files (`storage/documents`).

**Can multiple users use it securely today?**  
Not yet. There is no authentication or tenant isolation.

**Does it analyze customs documents with AI?**  
Not in this phase. Document management is secure upload/storage only.

## Reset / re-seed

To refresh fictional data without touching manually created non-demo records that do not use `DEMO-*` codes:

```bash
npm run db:seed
```

To fully reset local storage, stop the app, delete `storage/clearentry.sqlite` and `storage/documents/*` (keep the folder), then run:

```bash
npm run db:init
npm run db:seed
npm run dev
```

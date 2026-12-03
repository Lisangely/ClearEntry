# HTS Reference Data Import (Local MVP)

ClearEntry validates product HTS codes and duty expressions against **official U.S. Harmonized Tariff Schedule** data published by the [United States International Trade Commission (USITC)](https://hts.usitc.gov/).

This MVP stores locally imported editions in SQLite. Presence of a code in an imported edition does **not** prove correct product classification, and a published General rate is **not** automatically equal to total applicable import duty.

## Official sources

Prefer downloadable official datasets over scraping:

- Primary site: https://hts.usitc.gov/
- Tariff information: https://www.usitc.gov/harmonized_tariff_information
- Edition archive: https://www.usitc.gov/harmonized_tariff_information/hts/archive/list

Supported import formats (in preference order):

1. Official USITC **JSON** array exports (`htsno`, `indent`, `description`, `units`, `general`, `special`, `other`, …)
2. Official USITC **CSV** exports (`HTS Number`, `Description`, duty rate columns, …)

ClearEntry does **not** invent undocumented REST APIs and does not scrape HTML when downloadable files are available.

## Download and preserve provenance

1. Download the desired edition/revision from the official USITC archive or HTS pages.
2. Keep the original filename, edition label, revision, publication date, and source URL.
3. Import into ClearEntry (manual upload is supported when automatic download is unavailable).

Example archive-backed revision used for local fixtures (subject to USITC updates):

`2026 HTS Revision 23` (published around 2026-11-10)

The application does **not** hardcode any edition as permanently current. Administrators select the active edition after import.

## Import into ClearEntry

Local import is gated by `HTS_IMPORT_TOKEN` (default: `local-hts-import`). This is a development control, not production authentication.

```bash
curl -X POST http://127.0.0.1:3001/api/hts/editions/import \
  -F "file=@hts_2026_revision_23.json" \
  -F "editionLabel=2026 HTS Revision 23" \
  -F "revisionNumber=23" \
  -F "publicationDate=2026-11-10" \
  -F "source=USITC Harmonized Tariff Schedule" \
  -F "sourceUrl=https://www.usitc.gov/harmonized_tariff_information/hts/archive/list" \
  -F "sourceFilename=hts_2026_revision_23.json" \
  -F "activateOnImport=true" \
  -F "importToken=local-hts-import"
```

CSV remains supported via the same endpoint (`/api/hts/import` alias also works).

Imports are **idempotent** by SHA-256 file checksum. Re-uploading the same bytes returns the existing edition summary.

If rejected rows are present, ClearEntry reports them and refuses to activate a silent partial load unless `confirmPartialImport=true` is supplied.

Activate a previously imported edition:

```bash
curl -X POST http://127.0.0.1:3001/api/hts/editions/<edition-id>/activate
```

Or use Settings / HTS Reference import UI in the local app.

## Fixtures used by automated tests

- `apps/api/src/modules/hts/fixtures/usitc-hts-2026-revision-23-sample.json` — subset extracted from the official 2026 Revision 23 JSON (includes `9617.00.10.00`).
- `apps/api/src/modules/hts/fixtures/usitc-hts-2026-revision-23-sample.csv` — CSV projection of the same official subset.
- `apps/api/src/modules/hts/fixtures/usitc-hts-2025-basic-sample.csv` — earlier Phase 2.4 CSV subset (still valid for regression).

These fixtures are not invented tariff data.

## Important limitations

- Presence in the imported edition ≠ correct classification for a shipment.
- Effective-date applicability must still be reviewed by a human against the import/entry date and the relevant revision.
- Automatic duty calculation is limited to supported Free / ad valorem General expressions.
- Specific, compound, special/conditional, Chapter 99, Section 301/232, and AD/CVD measures require additional review and are never invented.

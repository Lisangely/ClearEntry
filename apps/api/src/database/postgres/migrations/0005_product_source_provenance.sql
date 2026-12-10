-- Additive provenance and idempotency columns. Does not rewrite historical rows.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "source_worksheet_name" text;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "source_worksheet_index" integer;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "source_row_number" integer;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "source_original_name" text;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "source_original_description" text;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "source_original_quantity" double precision;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "source_extended_value" double precision;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "source_country_of_origin" text;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "source_tariff_code" text;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "document_hts_code" text;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "import_operation_id" text;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "unit_price_derived" integer;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "sku_generated" integer;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "imported_snapshot_json" text;

-- Source identity only. Never unique on name, SKU, quantity, or HTS alone.
CREATE UNIQUE INDEX IF NOT EXISTS "products_source_row_identity_uidx"
  ON "products" ("shipment_id", "source_document_id", "source_worksheet_index", "source_row_number")
  WHERE "source_document_id" IS NOT NULL
    AND "source_row_number" IS NOT NULL
    AND "source_worksheet_index" IS NOT NULL;

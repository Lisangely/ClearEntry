ALTER TABLE "shipments"
  ADD COLUMN IF NOT EXISTS "contains_returned_goods" integer NOT NULL DEFAULT 0;

ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "is_returned_goods" integer;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "document_chapter98_hts_code" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "chapter98_hts_code" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "chapter98_validation_status" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "returned_goods_status" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "return_reason" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "original_export_date" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "return_date" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "country_of_export" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "returned_goods_evidence_json" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "chapter98_eligibility_status" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "chapter98_review_notes" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "chapter98_approval_method" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "chapter98_hts_edition" text;
ALTER TABLE "products"
  ADD COLUMN IF NOT EXISTS "chapter98_mapping_json" text;

CREATE INDEX IF NOT EXISTS "products_chapter98_hts_code_idx"
  ON "products" ("chapter98_hts_code");
CREATE INDEX IF NOT EXISTS "products_returned_goods_status_idx"
  ON "products" ("returned_goods_status");

CREATE TABLE IF NOT EXISTS "chapter98_classification_history" (
  "id" text PRIMARY KEY,
  "product_id" text NOT NULL,
  "shipment_id" text NOT NULL,
  "company_id" text,
  "regular_hts_code" text,
  "chapter98_hts_code" text,
  "validation_status" text,
  "eligibility_status" text,
  "approval_method" text,
  "edition_id" text,
  "edition_label" text,
  "mapping_json" text,
  "notes" text,
  "created_at" bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS "chapter98_classification_history_product_idx"
  ON "chapter98_classification_history" ("product_id");
CREATE INDEX IF NOT EXISTS "chapter98_classification_history_company_idx"
  ON "chapter98_classification_history" ("company_id");

CREATE TABLE IF NOT EXISTS "chapter98_company_references" (
  "id" text PRIMARY KEY,
  "company_id" text NOT NULL,
  "product_name" text NOT NULL,
  "normalized_product_name" text NOT NULL,
  "product_code" text,
  "regular_hts_code" text NOT NULL,
  "chapter98_hts_code" text NOT NULL,
  "edition_label" text,
  "decision" text NOT NULL,
  "rejection_reason" text,
  "evidence_json" text,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS "chapter98_company_references_company_idx"
  ON "chapter98_company_references" ("company_id");

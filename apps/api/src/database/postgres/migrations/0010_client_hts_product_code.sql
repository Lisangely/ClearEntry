-- Additive: product codes + kit component linkage for client HTS references.
-- Preserves distinct Nylon Case / Lock Parts rows without assigning parent set HTS.
-- Does not rewrite products, approvals, or existing reference HTS values.

ALTER TABLE "client_hts_references" ADD COLUMN IF NOT EXISTS "product_code" text;
ALTER TABLE "client_hts_references" ADD COLUMN IF NOT EXISTS "normalized_product_code" text NOT NULL DEFAULT '';
ALTER TABLE "client_hts_references" ADD COLUMN IF NOT EXISTS "component_contents" text;
ALTER TABLE "client_hts_references" ADD COLUMN IF NOT EXISTS "parent_product_code" text;

DROP INDEX IF EXISTS "client_hts_references_company_product_coo_hts_uidx";

CREATE UNIQUE INDEX IF NOT EXISTS "client_hts_references_company_product_coo_code_hts_uidx"
  ON "client_hts_references" (
    "company_id",
    "normalized_product_name",
    "normalized_country_of_origin",
    "normalized_product_code",
    "normalized_reference_hts"
  );

CREATE INDEX IF NOT EXISTS "client_hts_references_company_product_code_idx"
  ON "client_hts_references" ("company_id", "normalized_product_code");

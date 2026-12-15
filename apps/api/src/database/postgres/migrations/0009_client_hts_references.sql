-- Additive client HTS reference library + shipment docket number.
-- References are client-provided research aids, not legally verified classifications.
-- Does not rewrite products, approvals, or existing shipment rows.

CREATE TABLE IF NOT EXISTS "client_hts_references" (
  "id" text PRIMARY KEY NOT NULL,
  "company_id" text NOT NULL REFERENCES "companies" ("id") ON UPDATE cascade ON DELETE cascade,
  "product_name" text NOT NULL,
  "normalized_product_name" text NOT NULL,
  "country_of_origin" text,
  "normalized_country_of_origin" text,
  "reference_hts_code" text NOT NULL,
  "normalized_reference_hts" text NOT NULL,
  "document_hts_code" text,
  "modified_hts_code" text,
  "declarations_needed" text,
  "source_label" text,
  "source_row_number" integer,
  "has_internal_conflict" integer NOT NULL DEFAULT 0,
  "legally_verified" integer NOT NULL DEFAULT 0,
  "notes" text,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "client_hts_references_company_product_coo_hts_uidx"
  ON "client_hts_references" (
    "company_id",
    "normalized_product_name",
    "normalized_country_of_origin",
    "normalized_reference_hts"
  );

CREATE INDEX IF NOT EXISTS "client_hts_references_company_id_idx"
  ON "client_hts_references" ("company_id");

CREATE INDEX IF NOT EXISTS "client_hts_references_company_product_idx"
  ON "client_hts_references" ("company_id", "normalized_product_name");

ALTER TABLE "shipments" ADD COLUMN IF NOT EXISTS "docket_number" text;

CREATE TABLE IF NOT EXISTS "document_layout_fingerprints" (
  "id" text PRIMARY KEY NOT NULL,
  "company_id" text NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "document_kind" text NOT NULL,
  "fingerprint_hash" text NOT NULL,
  "mapping_json" text NOT NULL,
  "boundary_hints_json" text,
  "version" integer NOT NULL DEFAULT 1,
  "trust_category" text NOT NULL DEFAULT 'observation',
  "enabled" integer NOT NULL DEFAULT 1,
  "source_extraction_id" text,
  "disabled_at" bigint,
  "created_at" bigint NOT NULL DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint),
  "updated_at" bigint NOT NULL DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint)
);

CREATE UNIQUE INDEX IF NOT EXISTS "document_layout_fingerprints_company_kind_hash_uidx"
  ON "document_layout_fingerprints" ("company_id", "document_kind", "fingerprint_hash");
CREATE INDEX IF NOT EXISTS "document_layout_fingerprints_company_enabled_idx"
  ON "document_layout_fingerprints" ("company_id", "enabled");

CREATE TABLE IF NOT EXISTS "learning_rejected_scopes" (
  "id" text PRIMARY KEY NOT NULL,
  "company_id" text NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "product_fingerprint" text NOT NULL,
  "rejected_hts_code" text NOT NULL,
  "normalized_rejected_hts" text NOT NULL,
  "confirmed_hts_code" text,
  "product_name" text,
  "source_event_id" text,
  "created_at" bigint NOT NULL DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint)
);

CREATE UNIQUE INDEX IF NOT EXISTS "learning_rejected_scopes_company_fp_hts_uidx"
  ON "learning_rejected_scopes" ("company_id", "product_fingerprint", "normalized_rejected_hts");
CREATE INDEX IF NOT EXISTS "learning_rejected_scopes_company_fp_idx"
  ON "learning_rejected_scopes" ("company_id", "product_fingerprint");

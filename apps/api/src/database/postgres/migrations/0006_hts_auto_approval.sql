CREATE TABLE IF NOT EXISTS "hts_auto_approvals" (
  "id" text PRIMARY KEY NOT NULL,
  "product_id" text NOT NULL REFERENCES "products" ("id") ON UPDATE cascade ON DELETE cascade,
  "shipment_id" text NOT NULL REFERENCES "shipments" ("id") ON UPDATE cascade ON DELETE cascade,
  "original_hts_code" text,
  "recommended_hts_code" text,
  "alternative_hts_code" text,
  "validation_status" text NOT NULL,
  "approval_method" text,
  "approved_at" bigint,
  "confidence" double precision,
  "ranking" integer,
  "edition_id" text,
  "edition_label" text,
  "explanation" text NOT NULL,
  "evidence_json" text NOT NULL DEFAULT '[]',
  "recommendation_run_id" text,
  "manual_approval_preserved" integer NOT NULL DEFAULT 0,
  "overridden" integer NOT NULL DEFAULT 0,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "hts_auto_approvals_product_uidx" ON "hts_auto_approvals" ("product_id");
CREATE INDEX IF NOT EXISTS "hts_auto_approvals_shipment_id_idx" ON "hts_auto_approvals" ("shipment_id");

CREATE TABLE IF NOT EXISTS "hts_auto_approval_history" (
  "id" text PRIMARY KEY NOT NULL,
  "product_id" text NOT NULL REFERENCES "products" ("id") ON UPDATE cascade ON DELETE cascade,
  "shipment_id" text NOT NULL REFERENCES "shipments" ("id") ON UPDATE cascade ON DELETE cascade,
  "event_type" text NOT NULL,
  "previous_status" text,
  "new_status" text,
  "snapshot_json" text NOT NULL DEFAULT '{}',
  "created_at" bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS "hts_auto_approval_history_product_id_idx" ON "hts_auto_approval_history" ("product_id");

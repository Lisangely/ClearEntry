CREATE TABLE IF NOT EXISTS "hts_classification_jobs" (
  "id" text PRIMARY KEY NOT NULL,
  "product_id" text NOT NULL REFERENCES "products" ("id") ON UPDATE cascade ON DELETE cascade,
  "shipment_id" text NOT NULL REFERENCES "shipments" ("id") ON UPDATE cascade ON DELETE cascade,
  "status" text NOT NULL,
  "attempts" integer NOT NULL DEFAULT 0,
  "last_error" text,
  "force_reclassify" integer NOT NULL DEFAULT 0,
  "created_at" bigint NOT NULL,
  "updated_at" bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS "hts_classification_jobs_status_idx" ON "hts_classification_jobs" ("status");
CREATE INDEX IF NOT EXISTS "hts_classification_jobs_product_id_idx" ON "hts_classification_jobs" ("product_id");

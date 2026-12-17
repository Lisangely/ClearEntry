CREATE TABLE IF NOT EXISTS "learning_events" (
  "id" text PRIMARY KEY NOT NULL,
  "company_id" text NOT NULL REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "shipment_id" text,
  "product_id" text,
  "event_type" text NOT NULL,
  "trust_category" text NOT NULL,
  "before_json" text,
  "after_json" text,
  "hts_before" text,
  "hts_after" text,
  "recommendation_run_id" text,
  "source_document_id" text,
  "source_extraction_id" text,
  "actor_user_id" text,
  "idempotency_key" text NOT NULL,
  "created_at" bigint NOT NULL DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint)
);

CREATE UNIQUE INDEX IF NOT EXISTS "learning_events_idempotency_uidx"
  ON "learning_events" ("idempotency_key");
CREATE INDEX IF NOT EXISTS "learning_events_company_created_idx"
  ON "learning_events" ("company_id", "created_at");
CREATE INDEX IF NOT EXISTS "learning_events_company_type_idx"
  ON "learning_events" ("company_id", "event_type");
CREATE INDEX IF NOT EXISTS "learning_events_product_idx"
  ON "learning_events" ("product_id");
CREATE INDEX IF NOT EXISTS "learning_events_shipment_idx"
  ON "learning_events" ("shipment_id");

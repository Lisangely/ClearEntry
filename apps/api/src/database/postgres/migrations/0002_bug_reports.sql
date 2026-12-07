-- Non-destructive: add bug_reports for private beta feedback.
BEGIN;

CREATE TABLE IF NOT EXISTS "bug_reports" (
  "id" text PRIMARY KEY NOT NULL,
  "title" text NOT NULL,
  "description" text NOT NULL,
  "page_url" text,
  "user_agent" text,
  "reporter_email" text,
  "reporter_user_id" text,
  "app_build_id" text,
  "status" text DEFAULT 'open' NOT NULL,
  "admin_notes" text,
  "created_at" bigint DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint) NOT NULL,
  "updated_at" bigint DEFAULT ((EXTRACT(EPOCH FROM NOW()) * 1000)::bigint) NOT NULL,
  CONSTRAINT "bug_reports_status_check" CHECK ("status" in ('open', 'triaged', 'in_progress', 'resolved', 'wont_fix'))
);

CREATE INDEX IF NOT EXISTS "bug_reports_status_idx" ON "bug_reports" ("status");
CREATE INDEX IF NOT EXISTS "bug_reports_created_at_idx" ON "bug_reports" ("created_at");

COMMIT;

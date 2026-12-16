ALTER TABLE "hts_auto_approvals"
  ADD COLUMN IF NOT EXISTS "rule_version" text;
CREATE INDEX IF NOT EXISTS "hts_auto_approvals_rule_version_idx"
  ON "hts_auto_approvals" ("rule_version");

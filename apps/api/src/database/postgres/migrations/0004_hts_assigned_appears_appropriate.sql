-- Align assigned-validation status check with SQLite migration 0025.
ALTER TABLE "hts_assigned_code_validations"
  DROP CONSTRAINT IF EXISTS "hts_assigned_code_validations_status_check";
ALTER TABLE "hts_assigned_code_validations"
  ADD CONSTRAINT "hts_assigned_code_validations_status_check"
  CHECK ("status" in (
    'appears_appropriate',
    'plausible_review_required',
    'potential_mismatch',
    'invalid_not_found',
    'outdated_code',
    'insufficient_information',
    'manual_review_required',
    'not_yet_validated'
  ));

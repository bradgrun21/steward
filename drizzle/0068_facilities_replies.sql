-- Existing messages keep their original attribution. Only an owner can
-- reclassify a historic shared-number reply after checking the request.
ALTER TABLE "contractor_replies"
  ADD COLUMN "facility_candidates" jsonb,
  ADD COLUMN "verification" text CHECK ("verification" IN ('verified', 'unresolved'));

-- =====================================================================
-- YAML generator: target specifications (OpenAPI / Swagger / API documents), build type (pass-through or standard)
-- and confirmation of the resources by the designer when no target specification was shared.
--   status    PROCESSING | AWAITING_CONFIRMATION | COMPLETED | FAILED
--   doc_type  adds TARGET_SPEC
-- =====================================================================
ALTER TABLE spec_generation_jobs
  ADD COLUMN targets       jsonb NOT NULL DEFAULT '[]',   -- [{api, context}]: the target APIs read from the uploaded specifications
  ADD COLUMN confirmed_by  uuid REFERENCES users(id),
  ADD COLUMN confirmed_at  timestamptz;

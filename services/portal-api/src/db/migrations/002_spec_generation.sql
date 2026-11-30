-- =====================================================================
-- YAML generator: designers upload requirement documents and the portal
-- generates one guideline-compliant OpenAPI YAML per integration point.
-- =====================================================================
CREATE TABLE spec_generation_jobs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id      uuid NOT NULL REFERENCES users(id),
  title         text NOT NULL,
  status        text NOT NULL DEFAULT 'PROCESSING', -- PROCESSING | COMPLETED | FAILED
  input         jsonb NOT NULL,                     -- consumer type, classification, contact, gateway host…
  analyzer      text,                               -- anthropic | heuristic
  blueprint     jsonb,                              -- structured analysis (APIs, resources, operations)
  results       jsonb NOT NULL DEFAULT '[]',        -- [{apiName,title,yaml,lint,designId,edited,traceability}]
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX spec_generation_jobs_owner ON spec_generation_jobs(owner_id, created_at DESC);

CREATE TABLE spec_generation_documents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id          uuid NOT NULL REFERENCES spec_generation_jobs(id) ON DELETE CASCADE,
  file_name       text NOT NULL,
  doc_type        text NOT NULL,      -- BRD | USER_STORIES | SOLUTION_DESIGN | TARGET_DESIGN | OTHER
  mime_type       text,
  size_bytes      integer NOT NULL,
  sha256          text NOT NULL,
  content         bytea NOT NULL,     -- original file kept for traceability / audit
  extracted_text  text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX spec_generation_documents_job ON spec_generation_documents(job_id);

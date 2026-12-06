-- API publishing with approval (task: publishing page + PUBLISHER role).
-- A publication is one spec version offered on the developer portal (API Catalog) for an audience:
--   INTERNAL  -> internal (staff) developers      PUBLIC -> public developers (consumers) and staff      BOTH -> everyone
-- It is created as a request (PENDING) by a designer, from an approved design or from an uploaded YAML (API-first or a
-- modified spec), and is only visible in the catalog after a PUBLISHER approves it.
CREATE TABLE api_publications (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  api_name         text NOT NULL,                 -- kebab-case API name from the spec (x-api-metadata.apiName)
  version          text NOT NULL,
  major_version    text NOT NULL,                 -- v1, v2 ... a newer approved spec of the same major version replaces the older
  title            text NOT NULL,
  description      text,
  domain           text,
  consumer_type    text NOT NULL,
  data_classification text,
  design_id        uuid REFERENCES api_designs(id),  -- null for an uploaded (API-first) spec with no design
  source           text NOT NULL,                 -- DESIGN | UPLOAD
  audience         text NOT NULL,                 -- INTERNAL | PUBLIC | BOTH
  spec_yaml        text NOT NULL,
  spec_json        jsonb NOT NULL,
  resources        jsonb NOT NULL DEFAULT '[]',
  lint_report      jsonb,
  status           text NOT NULL DEFAULT 'PENDING', -- PENDING | APPROVED | REJECTED | SUPERSEDED
  request_notes    text,
  requested_by     uuid NOT NULL REFERENCES users(id),
  reviewed_by      uuid REFERENCES users(id),
  review_comments  text,
  reviewed_at      timestamptz,
  published_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX api_publications_status ON api_publications(status);
CREATE INDEX api_publications_name ON api_publications(api_name, major_version);
-- at most one live (approved) and one pending publication per API major version
CREATE UNIQUE INDEX api_publications_one_live ON api_publications(api_name, major_version) WHERE status = 'APPROVED';
CREATE UNIQUE INDEX api_publications_one_pending ON api_publications(api_name, major_version) WHERE status = 'PENDING';

-- APIs already published to the developer portal before this change stay published, for internal developers.
INSERT INTO api_publications(api_name, version, major_version, title, description, domain, consumer_type, data_classification, design_id,
                             source, audience, spec_yaml, spec_json, resources, lint_report, status, requested_by, reviewed_by,
                             review_comments, reviewed_at, published_at)
SELECT DISTINCT ON (d.name, 'v' || split_part(d.version, '.', 1))
       d.name, d.version, 'v' || split_part(d.version, '.', 1), d.title, d.description, d.domain, d.consumer_type, d.data_classification, d.id,
       'DESIGN', 'INTERNAL', d.spec_yaml, d.spec_json, d.resources, d.lint_report, 'APPROVED', COALESCE(d.published_by, d.owner_id),
       COALESCE(d.published_by, d.owner_id), 'Published before publisher approval was introduced',
       COALESCE(d.published_at, d.approved_at, now()), COALESCE(d.published_at, d.approved_at, now())
  FROM api_designs d
 WHERE 'DEV_PORTAL' = ANY(d.published_targets) AND d.status IN ('APPROVED', 'DEPRECATED')
 ORDER BY d.name, 'v' || split_part(d.version, '.', 1), d.approved_at DESC NULLS LAST;

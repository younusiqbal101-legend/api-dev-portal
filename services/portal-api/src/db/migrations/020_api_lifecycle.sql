-- F10 API lifecycle, versioning & deprecation framework: the compatibility check of every design version against the
-- latest approved version below it (ci/scripts/oas-diff.js), planned APIs (the "Planned" lifecycle state, owned by the
-- product owner) and the retirement tasks of OPS and DATA.
-- The lifecycle state of an API version is derived (journey phase + plans) – it is not stored.

-- Compatibility with the baseline version: {baselineId, baselineVersion, oldVersion, newVersion, requiredBump,
-- actualBump, ok, problems:[{rule, severity, message}], counts, findings:[{rule, level, operation, at, detail}], checkedAt}
ALTER TABLE api_designs ADD COLUMN compat jsonb;

-- An API the product owner plans (stage 1 of the lifecycle). It becomes STARTED when a design with the same name is
-- uploaded, or is CANCELLED.
CREATE TABLE api_plans (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name              text NOT NULL CHECK (name ~ '^[a-z][a-z0-9-]*[a-z0-9]$'),
  title             text NOT NULL,
  purpose           text NOT NULL,
  domain            text,
  consumer_type     text NOT NULL CHECK (consumer_type IN ('INTERNAL','EXTERNAL','PARTNER','BROWSER_APP')),
  target_date       date,
  product_owner_id  uuid NOT NULL REFERENCES users(id),
  status            text NOT NULL DEFAULT 'PLANNED' CHECK (status IN ('PLANNED','STARTED','CANCELLED')),
  design_id         uuid REFERENCES api_designs(id),
  created_by        uuid REFERENCES users(id),
  cancel_reason     text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX api_plans_one_open ON api_plans (name) WHERE status = 'PLANNED';

-- Retirement runbook tasks created when an API version is retired: OPS undeploys and revokes, DATA checks retention
-- and closes the data entries. One task per kind and version.
CREATE TABLE lifecycle_tasks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id   uuid NOT NULL REFERENCES api_designs(id),
  kind        text NOT NULL CHECK (kind IN ('OPS_RETIRE','DATA_RETIRE')),
  role        text NOT NULL,
  title       text NOT NULL,
  detail      text,
  status      text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','DONE')),
  note        text,
  done_by     uuid REFERENCES users(id),
  done_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (design_id, kind)
);
CREATE INDEX lifecycle_tasks_open ON lifecycle_tasks (status, role);

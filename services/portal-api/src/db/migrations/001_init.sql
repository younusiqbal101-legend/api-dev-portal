-- =====================================================================
-- API Developer Portal - initial schema
-- =====================================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------- Identity & access ----------
CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text,                       -- null when SSO-only
  roles         text[] NOT NULL DEFAULT '{}',-- DESIGNER, DEVELOPER, REVIEWER, APPROVER, SECURITY, ADMIN, CONSUMER
  team          text,
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------- Governance ----------
-- Rule configuration owned by the design/security governance team.
CREATE TABLE rulesets (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  rules       jsonb NOT NULL DEFAULT '{}',  -- { "PATH-001": { "enabled": true, "severity": "error" } }
  active      boolean NOT NULL DEFAULT false,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, version)
);
CREATE UNIQUE INDEX rulesets_one_active ON rulesets (active) WHERE active;

-- Standard templates (Confluence northbound / mediation / southbound, README) editable by governance.
CREATE TABLE doc_templates (
  key         text PRIMARY KEY,              -- confluence.northbound | confluence.mediation | confluence.southbound | readme
  content     text NOT NULL,
  updated_by  uuid REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------- API design ----------
CREATE TABLE api_designs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,              -- kebab-case api name, e.g. customer-accounts
  version         text NOT NULL,              -- semver from info.version
  title           text NOT NULL,
  description     text,
  domain          text,
  consumer_type   text NOT NULL,              -- INTERNAL | EXTERNAL | PARTNER | BROWSER_APP
  data_classification text,
  status          text NOT NULL DEFAULT 'DRAFT', -- DRAFT | SUBMITTED | CHANGES_REQUESTED | APPROVED | REJECTED | DEPRECATED
  spec_yaml       text NOT NULL,
  spec_json       jsonb NOT NULL,
  resources       jsonb NOT NULL DEFAULT '[]',-- [{path, verb, operationId, summary}]
  lint_report     jsonb,
  ruleset_id      uuid REFERENCES rulesets(id),
  confluence      jsonb,                      -- { rootPageId, url, pages: [{title,id,url}] }
  owner_id        uuid NOT NULL REFERENCES users(id),
  approved_by     uuid REFERENCES users(id),
  approved_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, version)
);
CREATE INDEX api_designs_status ON api_designs(status);

CREATE TABLE design_reviews (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id   uuid NOT NULL REFERENCES api_designs(id) ON DELETE CASCADE,
  reviewer_id uuid NOT NULL REFERENCES users(id),
  decision    text NOT NULL,                  -- APPROVED | CHANGES_REQUESTED | REJECTED
  comments    text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------- Development ----------
CREATE TABLE dev_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id     uuid NOT NULL REFERENCES api_designs(id),
  assignee_id   uuid NOT NULL REFERENCES users(id),
  assigned_by   uuid NOT NULL REFERENCES users(id),
  status        text NOT NULL DEFAULT 'ASSIGNED',
  -- ASSIGNED | IN_PROGRESS | SUBMITTED | CHANGES_REQUESTED | APPROVED | PROVISIONING | DEPLOYED_DEV | FAILED
  config        jsonb,                        -- proxy configuration captured by the developer
  due_date      date,
  notes         text,
  submitted_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dev_requests_status ON dev_requests(status);
CREATE INDEX dev_requests_assignee ON dev_requests(assignee_id);

CREATE TABLE dev_reviews (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dev_request_id  uuid NOT NULL REFERENCES dev_requests(id) ON DELETE CASCADE,
  reviewer_id     uuid NOT NULL REFERENCES users(id),
  decision        text NOT NULL,              -- APPROVED | CHANGES_REQUESTED
  comments        text,
  checklist       jsonb,                      -- security/dev governance checklist answers
  created_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------- Provisioning (orchestrated automation) ----------
CREATE TABLE provisioning_runs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind            text NOT NULL,              -- DEV_REQUEST | ONBOARDING
  subject_id      uuid NOT NULL,              -- dev_requests.id or onboarding_requests.id
  status          text NOT NULL DEFAULT 'PENDING', -- PENDING | RUNNING | SUCCEEDED | FAILED
  context         jsonb NOT NULL DEFAULT '{}',-- variables shared between steps (clientIds, commit sha, revisions...)
  error           text,
  started_at      timestamptz,
  finished_at     timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX provisioning_runs_subject ON provisioning_runs(subject_id);

CREATE TABLE provisioning_steps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id      uuid NOT NULL REFERENCES provisioning_runs(id) ON DELETE CASCADE,
  seq         integer NOT NULL,
  step_key    text NOT NULL,
  title       text NOT NULL,
  status      text NOT NULL DEFAULT 'PENDING', -- PENDING | RUNNING | SUCCEEDED | FAILED | SKIPPED
  attempts    integer NOT NULL DEFAULT 0,
  output      jsonb,
  error       text,
  started_at  timestamptz,
  finished_at timestamptz,
  UNIQUE (run_id, step_key)
);

-- ---------- Consumers & credentials ----------
CREATE TABLE onboarding_requests (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id      uuid NOT NULL REFERENCES users(id),
  org_name          text NOT NULL,
  consumer_type     text NOT NULL,            -- INTERNAL | EXTERNAL | PARTNER | BROWSER_APP
  contact           jsonb NOT NULL,           -- {firstName,lastName,email,phone}
  app_name          text NOT NULL,
  requested_products text[] NOT NULL,
  environment       text NOT NULL DEFAULT 'sandbox',
  callback_urls     text[] DEFAULT '{}',
  allowed_origins   text[] DEFAULT '{}',
  ip_allowlist      text[] DEFAULT '{}',
  mtls_cert_pem     text,
  cert_fingerprint  text,
  cert_subject      text,
  cert_not_after    timestamptz,
  justification     text,
  status            text NOT NULL DEFAULT 'SUBMITTED', -- SUBMITTED | APPROVED | REJECTED | PROVISIONING | ACTIVE | FAILED
  reviewer_id       uuid REFERENCES users(id),
  review_comments   text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE consumer_credentials (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source          text NOT NULL,              -- DEV_REQUEST | ONBOARDING
  source_id       uuid NOT NULL,
  owner_user_id   uuid REFERENCES users(id),
  consumer_name   text NOT NULL,
  developer_email text,
  app_group       text,
  app_name        text NOT NULL,
  environment     text NOT NULL,
  client_id       text NOT NULL,
  secret_ref      text,                       -- reference into Secret Manager; never the secret itself
  api_products    text[] NOT NULL DEFAULT '{}',
  status          text NOT NULL DEFAULT 'ACTIVE',
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consumer_credentials_owner ON consumer_credentials(owner_user_id);

CREATE TABLE api_deployments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  design_id       uuid NOT NULL REFERENCES api_designs(id),
  dev_request_id  uuid REFERENCES dev_requests(id),
  proxy_name      text NOT NULL,
  base_path       text NOT NULL,
  environment     text NOT NULL,
  revision        text,
  product_name    text,
  git_commit      text,
  deployed_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proxy_name, environment)
);

-- ---------- Notifications & audit ----------
CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL,
  body        text,
  link        text,
  read        boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user ON notifications(user_id, read);

CREATE TABLE audit_log (
  id          bigserial PRIMARY KEY,
  actor_id    uuid REFERENCES users(id),
  action      text NOT NULL,
  entity_type text NOT NULL,
  entity_id   text,
  details     jsonb,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity ON audit_log(entity_type, entity_id);

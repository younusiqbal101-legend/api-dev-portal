-- Error framework: error systems, error catalogue (KVM key = SYSTEM.CODE), change history per APIM task,
-- deployments of selected errors to an environment's "error-catalog" KVM, and what is live in each environment.

CREATE TABLE error_systems (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code         text NOT NULL UNIQUE CHECK (code ~ '^[A-Z][A-Z0-9_-]{1,29}$'),   -- e.g. PAYMENTS
  name         text NOT NULL,
  description  text,
  owner_team   text,
  active       boolean NOT NULL DEFAULT true,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE error_definitions (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  system_id         uuid NOT NULL REFERENCES error_systems(id),
  system_code       text NOT NULL,                       -- copy of error_systems.code (immutable once used)
  error_code        text NOT NULL CHECK (error_code ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  error_key         text NOT NULL,                       -- SYSTEM.CODE = KVM key
  http_status       integer NOT NULL CHECK (http_status BETWEEN 400 AND 599),
  default_language  text NOT NULL DEFAULT 'en',
  messages          jsonb NOT NULL,                      -- {"en":{"reason":"…","message":"…"},"hi":{…}}
  proxies           text[] NOT NULL DEFAULT '{}',        -- proxies that raise this error
  tags              text[] NOT NULL DEFAULT '{}',
  apim_task         text NOT NULL,                       -- task of the latest change
  notes             text,
  status            text NOT NULL DEFAULT 'DRAFT',       -- DRAFT | SUBMITTED | APPROVED | REJECTED | DEPRECATED
  version           integer NOT NULL DEFAULT 1,
  approved_version  integer,                             -- last approved version (deployable)
  approved_snapshot jsonb,                               -- definition as approved; deployments always use this
  review_comment    text,
  reviewed_by       uuid REFERENCES users(id),
  reviewed_at       timestamptz,
  search_text       text NOT NULL DEFAULT '',            -- lower-cased key, reasons, messages, notes, tags, proxies
  created_by        uuid REFERENCES users(id),
  updated_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT error_key_matches CHECK (error_key = system_code || '.' || error_code)
);
-- no duplicates: one definition per KVM key
CREATE UNIQUE INDEX error_definitions_key ON error_definitions(error_key);
CREATE INDEX error_definitions_system ON error_definitions(system_id);
CREATE INDEX error_definitions_status ON error_definitions(status);
CREATE INDEX error_definitions_proxies ON error_definitions USING gin(proxies);
CREATE INDEX error_definitions_tags ON error_definitions USING gin(tags);
CREATE INDEX error_definitions_task ON error_definitions(apim_task);

-- every change, with the APIM task it belongs to (tracking: what each task introduced / modified)
CREATE TABLE error_definition_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  error_id    uuid NOT NULL REFERENCES error_definitions(id) ON DELETE CASCADE,
  error_key   text NOT NULL,
  version     integer NOT NULL,
  action      text NOT NULL,   -- CREATED | UPDATED | SUBMITTED | APPROVED | REJECTED | DEPRECATED | DEPLOYED
  apim_task   text,
  snapshot    jsonb NOT NULL,
  changes     jsonb,           -- field-level diff for UPDATED
  comment     text,
  actor_id    uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX error_history_error ON error_definition_history(error_id, created_at);
CREATE INDEX error_history_task ON error_definition_history(apim_task);

CREATE TABLE error_deployments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  set_name      text NOT NULL CHECK (set_name ~ '^[a-z0-9][a-z0-9-]{1,60}$'),   -- e.g. proxy-orders-v1, task-apim-1234
  selection     jsonb NOT NULL,     -- criteria used (proxies, tasks, tags, systems, keys, q)
  environment   text NOT NULL,
  entries       jsonb NOT NULL,     -- [{key, version, value}] frozen at request time (approved versions only)
  removals      text[] NOT NULL DEFAULT '{}',   -- deprecated keys deleted from the KVM
  status        text NOT NULL DEFAULT 'PENDING', -- PENDING | RUNNING | SUCCEEDED | AWAITING_MANUAL | FAILED
  branch        text,
  commit_sha    text,
  pr_url        text,
  job_name      text,
  build_url     text,
  manual_job    text,               -- production: job to run by hand
  error         text,
  comment       text,
  requested_by  uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
CREATE INDEX error_deployments_env ON error_deployments(environment, created_at DESC);

-- which version of each error is live in which environment (updated after a pipeline run or a verification)
CREATE TABLE error_environment_state (
  error_id       uuid NOT NULL REFERENCES error_definitions(id) ON DELETE CASCADE,
  environment    text NOT NULL,
  version        integer,            -- NULL = removed from the KVM
  deployment_id  uuid REFERENCES error_deployments(id),
  verified_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (error_id, environment)
);

-- GLOBAL system and the global default error (last fallback before the shared flow's built-in error)
INSERT INTO error_systems(code, name, description) VALUES
  ('GLOBAL', 'Global', 'Platform-wide errors and the global default error');
INSERT INTO error_definitions(system_id, system_code, error_code, error_key, http_status, messages, apim_task, status,
                              approved_version, approved_snapshot, search_text, notes)
SELECT id, 'GLOBAL', 'DEFAULT', 'GLOBAL.DEFAULT', 500,
       '{"en":{"reason":"INTERNAL_ERROR","message":"An unexpected error occurred. Please try again later."}}'::jsonb,
       'PLATFORM-SETUP', 'APPROVED', 1,
       '{"system_code":"GLOBAL","error_code":"DEFAULT","http_status":500,"default_language":"en","messages":{"en":{"reason":"INTERNAL_ERROR","message":"An unexpected error occurred. Please try again later."}},"version":1}'::jsonb,
       'global.default internal_error an unexpected error occurred. please try again later.',
       'Returned when neither SYSTEM.CODE nor SYSTEM.DEFAULT exists in the error-catalog KVM.'
FROM error_systems WHERE code = 'GLOBAL';
INSERT INTO error_definition_history(error_id, error_key, version, action, apim_task, snapshot, comment)
SELECT id, error_key, 1, 'CREATED', apim_task, approved_snapshot, 'Seeded by migration 009'
FROM error_definitions WHERE error_key = 'GLOBAL.DEFAULT';

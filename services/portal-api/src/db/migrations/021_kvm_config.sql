-- Configuration management framework: KVM configuration catalogue (environment KVM entries with approval) and its
-- deployments. Entries are committed to the F7 KVM files kvms/<env>/<kvm>.json and applied by the F7 configuration
-- pipeline (config_changes source KVM_CATALOGUE). Secret values are never stored here: only Secret Manager references.

ALTER TABLE config_changes DROP CONSTRAINT IF EXISTS config_changes_source_check;
ALTER TABLE config_changes ADD CONSTRAINT config_changes_source_check
  CHECK (source IN ('EDITOR','DRIFT_REVERT','DRIFT_TO_GIT','KVM_CATALOGUE'));

CREATE TABLE kvm_entries (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment       text NOT NULL,                       -- portal environment name (non-prod env or the prod config folder)
  kvm_name          text NOT NULL CHECK (kvm_name ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$'),
  key_name          text NOT NULL CHECK (key_name ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$'),
  description       text,
  apim_task         text NOT NULL,                       -- APIM task / ticket of the latest change
  secret            boolean NOT NULL DEFAULT false,
  value             text,                                -- plain values only; NULL for secrets
  secret_ref        text,                                -- Secret Manager version of a secret (the value is never stored)
  version           integer NOT NULL DEFAULT 1,
  status            text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','REJECTED','REMOVED')),
  change_type       text NOT NULL DEFAULT 'UPSERT' CHECK (change_type IN ('UPSERT','REMOVE')),
  approved_version  integer,
  approved_snapshot jsonb,                               -- {version, secret, value|null, secretRef|null, removed?} – what is deployed
  created_by        uuid REFERENCES users(id),
  updated_by        uuid REFERENCES users(id),
  reviewed_by       uuid REFERENCES users(id),
  reviewed_at       timestamptz,
  review_comment    text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT kvm_entries_secret_value CHECK (NOT secret OR value IS NULL),
  UNIQUE (environment, kvm_name, key_name)
);
CREATE INDEX kvm_entries_env_kvm ON kvm_entries(environment, kvm_name);
CREATE INDEX kvm_entries_status ON kvm_entries(status);
CREATE INDEX kvm_entries_task ON kvm_entries(apim_task);

-- every change, review and deployment of an entry (snapshots hold secret references, never secret values)
CREATE TABLE kvm_entry_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id    uuid NOT NULL REFERENCES kvm_entries(id) ON DELETE CASCADE,
  version     integer NOT NULL,
  action      text NOT NULL,                             -- CREATED | UPDATED | COPIED | SUBMITTED | APPROVED | REJECTED | REMOVAL_REQUESTED | DEPLOYED | PREPARED_FOR_PRODUCTION
  apim_task   text,
  comment     text,
  snapshot    jsonb,
  user_id     uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kvm_entry_history_entry ON kvm_entry_history(entry_id, created_at DESC);
CREATE INDEX kvm_entry_history_task ON kvm_entry_history(apim_task);

CREATE TABLE kvm_deployments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment       text NOT NULL,
  selection         jsonb NOT NULL,                      -- {kvms, tasks, ids}
  entries           jsonb NOT NULL DEFAULT '[]',         -- [{id, kvm, key, version, secret, removed}] – no values
  kvms              text[] NOT NULL DEFAULT '{}',
  config_change_id  uuid REFERENCES config_changes(id),
  comment           text,
  requested_by      uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kvm_deployments_env ON kvm_deployments(environment, created_at DESC);
CREATE UNIQUE INDEX kvm_deployments_change ON kvm_deployments(config_change_id);

-- which approved version of an entry is live in its environment (after a successful non-production deployment)
CREATE TABLE kvm_entry_live (
  entry_id       uuid PRIMARY KEY REFERENCES kvm_entries(id) ON DELETE CASCADE,
  version        integer NOT NULL,
  deployment_id  uuid REFERENCES kvm_deployments(id),
  deployed_at    timestamptz NOT NULL DEFAULT now()
);

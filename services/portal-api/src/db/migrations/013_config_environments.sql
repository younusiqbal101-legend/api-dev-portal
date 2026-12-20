-- F7 Configuration, Environments & Secrets framework: environment matrix metadata, configuration changes (per-environment
-- target server / KVM / property set files committed to the APIM repo and applied by Jenkins apigee-config-platform),
-- and drift checks (what is live in Apigee compared with git) with their findings.
-- Roles: SECURITY (accountable: secret rules, rotation policy), OPS + DEVELOPER (responsible), ARCHITECT (consulted).
-- Secret VALUES are never stored here: only Secret Manager references.
-- Forward-only. No existing data is changed.

CREATE TABLE environment_settings (
  environment          text PRIMARY KEY CHECK (environment ~ '^[a-z0-9][a-z0-9-]{0,62}$'),  -- non-prod env or "prod"
  stage                text NOT NULL DEFAULT 'other' CHECK (stage IN ('dev','sit','uat','preprod','prod','sandbox','perf','other')),
  region               text CHECK (region IS NULL OR region ~ '^[a-z0-9-]{2,40}$'),
  owner_team           text,
  description          text,
  drift_check_enabled  boolean NOT NULL DEFAULT true,
  -- SECURITY: secret versions older than this are reported by the drift check (rotation policy)
  secret_max_age_days  integer NOT NULL DEFAULT 180 CHECK (secret_max_age_days BETWEEN 1 AND 3650),
  version              integer NOT NULL DEFAULT 1,
  updated_by           uuid REFERENCES users(id),
  updated_at           timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE config_changes (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment    text NOT NULL,
  proxy_name     text,                              -- API the change belongs to (null for drift reverts of shared items)
  source         text NOT NULL DEFAULT 'EDITOR' CHECK (source IN ('EDITOR','DRIFT_REVERT','DRIFT_TO_GIT')),
  files          jsonb NOT NULL DEFAULT '[]',        -- [{path, content}] committed; secrets only as Secret Manager references
  items          jsonb NOT NULL DEFAULT '[]',        -- [{kind, name}] applied by the pipeline (CONFIG_SCOPE)
  secret_refs    text[] NOT NULL DEFAULT '{}',       -- Secret Manager references added or changed (security is informed)
  prune          boolean NOT NULL DEFAULT false,     -- KVM: delete entries that are not in the file
  apply          boolean NOT NULL DEFAULT true,      -- false = commit only (bring live into git)
  status         text NOT NULL DEFAULT 'PENDING',    -- PENDING | RUNNING | SUCCEEDED | AWAITING_MANUAL | FAILED
  branch         text,
  commit_sha     text,
  pr_url         text,
  job_name       text,
  build_url      text,
  manual_jobs    text[] NOT NULL DEFAULT '{}',
  readback       jsonb,
  error          text,
  comment        text,
  task_ref       text,                               -- APIM task / ticket
  drift_finding_id uuid,
  requested_by   uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  finished_at    timestamptz
);
CREATE INDEX config_changes_env ON config_changes(environment, created_at DESC);
CREATE INDEX config_changes_proxy ON config_changes(proxy_name, created_at DESC);

CREATE TABLE config_drift_runs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment   text NOT NULL,
  trigger       text NOT NULL DEFAULT 'MANUAL' CHECK (trigger IN ('MANUAL','SCHEDULED')),
  git_ref       text NOT NULL,
  status        text NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING','SUCCEEDED','FAILED')),
  summary       jsonb,                               -- counts per kind / issue, items compared
  error         text,
  requested_by  uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
CREATE INDEX config_drift_runs_env ON config_drift_runs(environment, created_at DESC);

CREATE TABLE config_drift_findings (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id       uuid NOT NULL REFERENCES config_drift_runs(id) ON DELETE CASCADE,
  environment  text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('TARGET_SERVER','KVM','KVM_ENTRY','PROPERTY_SET','FLOW_HOOK','SECRET')),
  name         text NOT NULL,
  issue        text NOT NULL CHECK (issue IN ('MISSING_LIVE','EXTRA_LIVE','DIFFERENT','PLACEHOLDER','SECRET_MISSING','SECRET_OLD')),
  severity     text NOT NULL CHECK (severity IN ('HIGH','MEDIUM','LOW')),
  detail       text NOT NULL DEFAULT '',
  fields       text[] NOT NULL DEFAULT '{}',          -- differing field / key NAMES (never values)
  fingerprint  text NOT NULL,                         -- kind:name:issue, carries a decision to the next run
  status       text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','RESOLVING','RESOLVED','ACCEPTED')),
  resolution   text CHECK (resolution IS NULL OR resolution IN ('REVERTED','BROUGHT_INTO_GIT','ACCEPTED')),
  note         text,
  change_id    uuid REFERENCES config_changes(id),
  resolved_by  uuid REFERENCES users(id),
  resolved_at  timestamptz
);
CREATE INDEX config_drift_findings_run ON config_drift_findings(run_id);
CREATE INDEX config_drift_findings_fp ON config_drift_findings(environment, fingerprint);

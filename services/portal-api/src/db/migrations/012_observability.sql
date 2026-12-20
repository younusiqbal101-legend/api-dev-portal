-- F5 Observability & Logging framework: observability settings per environment, observability deployments (settings,
-- data collectors, log metrics, dashboards and alerts committed to the APIM repo and applied by Jenkins
-- apigee-observability-platform) and a runbook link per error code (error catalogue).
-- Roles: ARCHITECT (accountable: log standard, shared flows, flow hooks), OPS (new role, responsible: settings,
-- deployments, dashboards, alert routing), DEVELOPER / SECURITY / PRODUCT_OWNER (read, Find a call).
-- Forward-only. No existing data is changed.

CREATE TABLE observability_settings (
  environment            text PRIMARY KEY CHECK (environment ~ '^[a-z0-9][a-z0-9-]{0,62}$'),  -- non-prod env or "prod"
  flow_hook_mode         text NOT NULL DEFAULT 'ATTACH' CHECK (flow_hook_mode IN ('ATTACH','DETACH','LEAVE')),
  trace_sampling_rate    numeric(4,3) CHECK (trace_sampling_rate IS NULL OR (trace_sampling_rate >= 0 AND trace_sampling_rate <= 1)),
  -- Secret Manager REFERENCE of the client IP hash salt (never the value)
  ip_salt_secret         text CHECK (ip_salt_secret IS NULL OR ip_salt_secret ~ '^projects/[a-z0-9-]+/secrets/[A-Za-z0-9_-]+/versions/([0-9]+|latest)$'),
  monitoring_project     text CHECK (monitoring_project IS NULL OR monitoring_project ~ '^[a-z][a-z0-9-]{4,29}$'),
  notification_channels  text[] NOT NULL DEFAULT '{}',
  error_rate_pct         numeric(5,2) NOT NULL DEFAULT 5 CHECK (error_rate_pct > 0 AND error_rate_pct <= 100),
  latency_p95_ms         integer NOT NULL DEFAULT 3000 CHECK (latency_p95_ms > 0),
  auth_failures_per_min  integer NOT NULL DEFAULT 60 CHECK (auth_failures_per_min > 0),
  traffic_429_per_min    integer NOT NULL DEFAULT 120 CHECK (traffic_429_per_min > 0),
  version                integer NOT NULL DEFAULT 1,
  updated_by             uuid REFERENCES users(id),
  updated_at             timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE observability_deployments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment   text NOT NULL,
  settings      jsonb NOT NULL,                  -- settings frozen at request time
  proxies       text[] NOT NULL DEFAULT '{}',    -- proxies whose dashboards / alerts were (re)generated
  status        text NOT NULL DEFAULT 'PENDING', -- PENDING | RUNNING | SUCCEEDED | AWAITING_MANUAL | FAILED
  branch        text,
  commit_sha    text,
  pr_url        text,
  job_name      text,
  build_url     text,
  manual_job    text,
  readback      jsonb,                           -- flow hooks / data collectors / trace config read back after the run
  error         text,
  comment       text,
  requested_by  uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
CREATE INDEX observability_deployments_env ON observability_deployments(environment, created_at DESC);

-- Runbook per error code (F5: alerts and dashboards link to the error catalogue). Operational metadata: changing it does
-- not change the error's version, status or KVM content.
ALTER TABLE error_definitions ADD COLUMN runbook_url text CHECK (runbook_url IS NULL OR runbook_url ~ '^https?://');

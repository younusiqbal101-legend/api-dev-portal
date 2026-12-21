-- F8 CI/CD & release management: release policy, release records, promotion and rollback requests.

-- One release policy for the platform (architect; Security owns the security gate). Versioned for optimistic locking.
CREATE TABLE release_policy (
  id              int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  policy          jsonb NOT NULL,
  version         int NOT NULL DEFAULT 1,
  updated_by      uuid REFERENCES users(id),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  -- the gate settings are published to the APIM repo as ci/quality-gates.json (commit + PR)
  published_version int,
  published_pr_url  text,
  published_at      timestamptz
);

-- A release = one bundle (content hash) of a proxy. The same release is promoted from environment to environment.
CREATE TABLE releases (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proxy_name      text NOT NULL,
  kind            text NOT NULL DEFAULT 'proxy',          -- proxy | sharedflow
  bundle_hash     text NOT NULL,                          -- sha256:… (ci/scripts/quality-gates.js)
  design_id       uuid REFERENCES api_designs(id),
  dev_request_id  uuid REFERENCES dev_requests(id),
  spec_version    text,
  git_commit      text,
  gates           jsonb,                                  -- gate report summary of the first build
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (proxy_name, bundle_hash)
);
CREATE INDEX releases_proxy ON releases(proxy_name, created_at DESC);

-- Where a release (revision) was deployed. Revisions are per org; prod may be another org.
CREATE TABLE release_deployments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  release_id      uuid REFERENCES releases(id),           -- NULL: deployed outside the pipelines, bundle unknown
  proxy_name      text NOT NULL,
  environment     text NOT NULL,                          -- portal environment name ("prod" for production)
  revision        text NOT NULL,
  source          text NOT NULL,                          -- PROVISIONING | PIPELINE | PROMOTION | ROLLBACK | OUTSIDE_PIPELINE
  action          text,                                   -- deploy | promote | rollback (release record)
  build_url       text,
  gates           text,                                   -- pass | warn (release record)
  request_id      uuid,
  status          text NOT NULL DEFAULT 'LIVE',           -- LIVE | REPLACED | ROLLED_BACK
  record_key      text NOT NULL UNIQUE,                   -- de-duplication: build URL, or observed:<env>:<rev>
  deployed_by     uuid REFERENCES users(id),
  deployed_at     timestamptz NOT NULL DEFAULT now(),
  replaced_at     timestamptz
);
CREATE INDEX release_deployments_env ON release_deployments(proxy_name, environment, deployed_at DESC);
CREATE INDEX release_deployments_window ON release_deployments(environment, deployed_at);

-- Promotion and rollback requests.
CREATE TABLE release_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  type            text NOT NULL CHECK (type IN ('PROMOTION', 'ROLLBACK')),
  proxy_name      text NOT NULL,
  kind            text NOT NULL DEFAULT 'proxy',
  release_id      uuid REFERENCES releases(id),
  source_env      text,                                   -- promotion: environment the revision comes from
  target_env      text NOT NULL,
  revision        text,                                   -- revision to deploy (promotion: the tested one; rollback: the earlier one)
  from_revision   text,                                   -- revision live in the target before
  status          text NOT NULL,                          -- PENDING_APPROVAL | RUNNING | AWAITING_MANUAL | DEPLOYED | FAILED | REJECTED | CANCELLED
  change_ticket   text,
  notes           text,
  evidence        jsonb NOT NULL DEFAULT '[]',            -- [{label, url, addedBy, addedAt}]
  required_approvals jsonb NOT NULL DEFAULT '[]',         -- roles, from the policy at request time
  policy_version  int,
  sensitive       boolean NOT NULL DEFAULT false,
  checks          jsonb,                                  -- pre-checks at request time (configuration, bundle on the default branch …)
  job_name        text,
  build_url       text,
  manual_job      text,
  manual_params   jsonb,
  readback        jsonb,
  error           text,
  requested_by    uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  approved_at     timestamptz,
  started_at      timestamptz,
  finished_at     timestamptz
);
CREATE INDEX release_requests_proxy ON release_requests(proxy_name, created_at DESC);
CREATE INDEX release_requests_status ON release_requests(status);
CREATE UNIQUE INDEX release_requests_one_open ON release_requests(proxy_name, target_env)
  WHERE status IN ('PENDING_APPROVAL', 'RUNNING', 'AWAITING_MANUAL');

CREATE TABLE release_approvals (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id      uuid NOT NULL REFERENCES release_requests(id) ON DELETE CASCADE,
  role            text NOT NULL,
  user_id         uuid NOT NULL REFERENCES users(id),
  decision        text NOT NULL CHECK (decision IN ('APPROVED', 'REJECTED')),
  comment         text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, role)
);

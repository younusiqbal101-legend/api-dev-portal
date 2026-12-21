-- F9 API testing & quality framework: test runs read back from the pipelines, business scenarios (tester writes,
-- product owner accepts) and the defect register (escaped defects, contract / security / mediation defects).
-- The test suite itself is generated from the approved contract by ci/scripts/api-tests.js (one implementation for the
-- portal and the pipelines) and committed as tests/api/<proxy>.json; nothing about it is stored here.
-- Runs, failures and defects hold test ids, status codes and violation paths / rules – never response bodies or values.

-- One run of the generated suite against one environment, from the "apim-tests" line of a pipeline build description.
CREATE TABLE test_runs (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proxy_name           text NOT NULL,
  environment          text NOT NULL,
  revision             text,
  suite_hash           text,
  profile              text,
  result               text NOT NULL CHECK (result IN ('pass','fail','none','off')),
  passed               integer NOT NULL DEFAULT 0,
  failed               integer NOT NULL DEFAULT 0,
  skipped              integer NOT NULL DEFAULT 0,
  contract_violations  integer NOT NULL DEFAULT 0,
  security_failures    integer NOT NULL DEFAULT 0,
  coverage_pct         integer,
  -- failed tests only: [{id, kind, category, httpStatus, violations: [{path, rule}]}] from api-tests-report.json
  failures             jsonb NOT NULL DEFAULT '[]',
  job                  text,
  build_url            text,
  record_key           text NOT NULL UNIQUE,
  ran_at               timestamptz NOT NULL DEFAULT now(),
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX test_runs_api ON test_runs (proxy_name, environment, ran_at DESC);
CREATE INDEX test_runs_time ON test_runs (ran_at DESC);

-- A business scenario of an API (Given / When / Then), written by the tester and accepted by the API's product owner.
-- The executable version lives in the APIM repo (tests/functional/<proxy>/…, apickli feature or Newman collection).
CREATE TABLE test_scenarios (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proxy_name      text NOT NULL,
  title           text NOT NULL,
  steps           text NOT NULL,
  operations      jsonb NOT NULL DEFAULT '[]',
  feature_path    text,
  status          text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBMITTED','ACCEPTED','REJECTED')),
  created_by      uuid REFERENCES users(id),
  decided_by      uuid REFERENCES users(id),
  decision_comment text,
  decided_at      timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX test_scenarios_api ON test_scenarios (proxy_name, status);

-- Defects found in an API. Found in production = escaped. Fixed by the developer, verified (closed) by the tester.
CREATE TABLE defects (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proxy_name      text NOT NULL,
  title           text NOT NULL,
  description     text,
  category        text NOT NULL CHECK (category IN ('FUNCTIONAL','CONTRACT','SECURITY','PERFORMANCE','MEDIATION')),
  severity        text NOT NULL CHECK (severity IN ('CRITICAL','HIGH','MEDIUM','LOW')),
  found_in        text NOT NULL,
  escaped         boolean NOT NULL DEFAULT false,
  revision        text,
  test_id         text,
  link            text,
  status          text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','FIXED','CLOSED','REJECTED')),
  fixed_revision  text,
  reported_by     uuid REFERENCES users(id),
  fixed_by        uuid REFERENCES users(id),
  fixed_at        timestamptz,
  closed_by       uuid REFERENCES users(id),
  closed_at       timestamptz,
  resolution      text,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX defects_api ON defects (proxy_name, status);
CREATE INDEX defects_time ON defects (created_at DESC);

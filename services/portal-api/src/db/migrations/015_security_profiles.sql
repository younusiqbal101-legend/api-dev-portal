-- F2 API Security Profiles framework: approved security profiles (structure fixed in code, parameters owned by SECURITY),
-- security settings per environment, exceptions with expiry, security deployments (the environment file committed to the
-- APIM repo and applied to the KVM "security-profiles" by Jenkins apigee-security-platform) and the AUTH error system
-- raised by sf-security-baseline-v1 / sf-authz-claim-match-v1.
-- Roles: SECURITY (accountable: profiles, settings, exceptions), ARCHITECT / OPS (deployments), DEVELOPER (chooses the
-- profile, requests exceptions), everybody on the API team reads.
-- Forward-only. No existing data is changed.

CREATE TABLE security_profiles (
  name        text PRIMARY KEY CHECK (name IN ('internal-apikey','internal-jwt','partner-mtls-oauth','public-pkce','system-gcp')),
  status      text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DEPRECATED','RETIRED')),
  -- {jwt:{algorithms[], issuer:{env:url}, jwksUri:{env:url}}, threat:{maxPayloadKb, json, xml, regex}} – never secrets
  params      jsonb NOT NULL,
  notes       text,
  version     integer NOT NULL DEFAULT 1,
  updated_by  uuid REFERENCES users(id),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

INSERT INTO security_profiles(name, params) VALUES
  ('internal-apikey',    '{"jwt":{"algorithms":["RS256"],"issuer":{},"jwksUri":{}},"threat":{"maxPayloadKb":1024,"json":true,"xml":true,"regex":true}}'),
  ('internal-jwt',       '{"jwt":{"algorithms":["RS256"],"issuer":{},"jwksUri":{}},"threat":{"maxPayloadKb":1024,"json":true,"xml":true,"regex":true}}'),
  ('partner-mtls-oauth', '{"jwt":{"algorithms":["RS256"],"issuer":{},"jwksUri":{}},"threat":{"maxPayloadKb":1024,"json":true,"xml":true,"regex":true}}'),
  ('public-pkce',        '{"jwt":{"algorithms":["RS256"],"issuer":{},"jwksUri":{}},"threat":{"maxPayloadKb":256,"json":true,"xml":true,"regex":true}}'),
  ('system-gcp',         '{"jwt":{"algorithms":["RS256"],"issuer":{},"jwksUri":{}},"threat":{"maxPayloadKb":1024,"json":true,"xml":true,"regex":true}}');

CREATE TABLE security_profile_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  profile     text NOT NULL REFERENCES security_profiles(name),
  version     integer NOT NULL,
  status      text NOT NULL,
  params      jsonb NOT NULL,
  changed     text[] NOT NULL DEFAULT '{}',
  comment     text,
  actor_id    uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX security_profile_history_profile ON security_profile_history(profile, version DESC);

INSERT INTO security_profile_history(profile, version, status, params, comment)
SELECT name, 1, status, params, 'Seeded by migration 015 (security profiles framework)' FROM security_profiles;

CREATE TABLE security_settings (
  environment                  text PRIMARY KEY CHECK (environment ~ '^[a-z0-9][a-z0-9-]{0,62}$'),  -- non-prod env or "prod"
  require_profile              boolean NOT NULL DEFAULT false,
  unregistered_threat          boolean NOT NULL DEFAULT false,
  unregistered_max_payload_kb  integer NOT NULL DEFAULT 10240 CHECK (unregistered_max_payload_kb BETWEEN 1 AND 10240),
  version                      integer NOT NULL DEFAULT 1,
  updated_by                   uuid REFERENCES users(id),
  updated_at                   timestamptz NOT NULL DEFAULT now()
);

-- A deviation from the standard for one proxy, decided by SECURITY, always with an end date (max 180 days).
CREATE TABLE security_exceptions (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proxy_name             text NOT NULL CHECK (proxy_name ~ '^[a-z][a-z0-9-]{2,62}$'),
  rule                   text NOT NULL CHECK (rule IN ('NO_PROFILE','OWN_AUTH','OTHER')),
  environments           text[] NOT NULL,                 -- where it applies (non-prod envs and/or "prod")
  justification          text NOT NULL,
  compensating_controls  text NOT NULL,
  apim_task              text NOT NULL,
  valid_to               date NOT NULL,
  status                 text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','APPROVED','REJECTED','REVOKED','EXPIRED')),
  decision_comment       text,
  decided_by             uuid REFERENCES users(id),
  decided_at             timestamptz,
  requested_by           uuid REFERENCES users(id),
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX security_exceptions_proxy ON security_exceptions(proxy_name, status);

CREATE TABLE security_deployments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment     text NOT NULL,
  scope           text NOT NULL DEFAULT 'all',      -- all | proxy:<name> (registration of one proxy by its dev request)
  file_path       text NOT NULL,                    -- security/environments/<env>.json | security/registrations/<env>/<proxy>.json
  content         jsonb NOT NULL,                   -- the file, frozen at request time (no secrets: issuer / JWKS URLs only)
  proxies         text[] NOT NULL DEFAULT '{}',     -- proxies with a profile entry
  skipped         jsonb NOT NULL DEFAULT '[]',      -- [{proxy, reason}] not registered (they fail closed: 503 AUTH.BASELINE_NOT_APPLIED)
  dev_request_id  uuid REFERENCES dev_requests(id),
  status          text NOT NULL DEFAULT 'PENDING',  -- PENDING | RUNNING | SUCCEEDED | AWAITING_MANUAL | FAILED
  branch          text,
  commit_sha      text,
  pr_url          text,
  job_name        text,
  build_url       text,
  manual_job      text,
  readback        jsonb,                            -- KVM entries read back after the run (keys and versions)
  error           text,
  comment         text,
  requested_by    uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz
);
CREATE INDEX security_deployments_env ON security_deployments(environment, created_at DESC);

-- Error system AUTH (sf-security-baseline-v1, sf-authz-claim-match-v1, proxy guard). Same pattern as TRAFFIC (011).
INSERT INTO error_systems(code, name, description, owner_team)
VALUES ('AUTH', 'Authentication & authorization', 'Errors of the security baseline, the object / scope checks and the proxy guard (F2 security profiles)', 'API Security')
ON CONFLICT (code) DO NOTHING;

WITH codes(code, status, reason, message) AS (VALUES
  ('MISSING_CREDENTIALS',  401, 'UNAUTHORIZED',        'No credentials were sent. Send the API key or the access token the API requires.'),
  ('INVALID_API_KEY',      401, 'UNAUTHORIZED',        'The API key is not valid.'),
  ('INVALID_TOKEN',        401, 'UNAUTHORIZED',        'The access token is not valid.'),
  ('TOKEN_EXPIRED',        401, 'UNAUTHORIZED',        'The access token has expired. Get a new token and try again.'),
  ('CERT_REQUIRED',        401, 'UNAUTHORIZED',        'A client certificate (mTLS) is required for this API.'),
  ('FORBIDDEN',            403, 'FORBIDDEN',           'Your application is not allowed to call this API or resource.'),
  ('INSUFFICIENT_SCOPE',   403, 'FORBIDDEN',           'The access token does not have the scope this operation requires.'),
  ('OBJECT_FORBIDDEN',     403, 'FORBIDDEN',           'You are not allowed to access this object.'),
  ('PROFILE_MISSING',      403, 'FORBIDDEN',           'This API has no security profile in this environment. Contact the API team.'),
  ('PAYLOAD_TOO_LARGE',    413, 'PAYLOAD_TOO_LARGE',   'The request payload is larger than this API allows.'),
  ('THREAT_DETECTED',      400, 'BAD_REQUEST',         'The request was rejected by the threat protection (structure or content not allowed).'),
  ('BASELINE_NOT_APPLIED', 503, 'SERVICE_UNAVAILABLE', 'The security baseline is not active for this API in this environment. Contact the API team.')
)
INSERT INTO error_definitions(system_id, system_code, error_code, error_key, http_status, messages, proxies, tags, apim_task, status,
                              approved_version, approved_snapshot, search_text, notes)
SELECT s.id, 'AUTH', c.code, 'AUTH.' || c.code, c.status,
       jsonb_build_object('en', jsonb_build_object('reason', c.reason, 'message', c.message)),
       '{}', '{security}', 'PLATFORM-SETUP', 'APPROVED', 1,
       jsonb_build_object('system_code', 'AUTH', 'error_code', c.code, 'http_status', c.status, 'default_language', 'en',
                          'messages', jsonb_build_object('en', jsonb_build_object('reason', c.reason, 'message', c.message)), 'version', 1),
       lower('auth.' || c.code || ' ' || c.reason || ' ' || c.message || ' security platform-setup'),
       'Returned by sf-security-baseline-v1 / sf-authz-claim-match-v1 (F2 API Security Profiles framework).'
FROM codes c JOIN error_systems s ON s.code = 'AUTH'
ON CONFLICT (error_key) DO NOTHING;

INSERT INTO error_definition_history(error_id, error_key, version, action, apim_task, snapshot, comment)
SELECT e.id, e.error_key, 1, 'CREATED', e.apim_task, e.approved_snapshot, 'Seeded by migration 015 (security profiles framework)'
FROM error_definitions e
WHERE e.system_code = 'AUTH' AND NOT EXISTS (SELECT 1 FROM error_definition_history h WHERE h.error_id = e.id);

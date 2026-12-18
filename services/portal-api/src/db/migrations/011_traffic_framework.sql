-- F4 Traffic & Consumption framework: tier catalogue, proxy / resource defaults with ceilings, consumer limits
-- (overrides at product, proxy or resource level with validity window, suspension and approvals), limit-set
-- deployments into the environment KVM "traffic-limits" (read by sf-traffic-policy-v1) and what is live where.
-- Roles: PRODUCT_OWNER (tiers, consumer limits), ARCHITECT (ceilings, above-ceiling approvals, proxy limits approval),
-- DEVELOPER (proxy / resource defaults, deployments), SECURITY (emergency suspension), CONSUMER (requests, own limits).

CREATE TABLE traffic_tiers (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code           text NOT NULL UNIQUE CHECK (code ~ '^[A-Z][A-Z0-9_]{1,29}$'),   -- e.g. GOLD
  name           text NOT NULL,
  description    text,
  quota_limit    integer NOT NULL CHECK (quota_limit > 0),
  quota_interval integer NOT NULL DEFAULT 1 CHECK (quota_interval > 0),
  quota_unit     text NOT NULL CHECK (quota_unit IN ('minute','hour','day','month')),
  spike          text CHECK (spike ~ '^[1-9][0-9]{0,6}(ps|pm)$'),
  max_payload_kb integer CHECK (max_payload_kb > 0),
  support_level  text,
  price          text,                     -- optional commercial note (monetization is separate)
  sort_order     integer NOT NULL DEFAULT 100,
  active         boolean NOT NULL DEFAULT true,
  created_by     uuid REFERENCES users(id),
  updated_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

INSERT INTO traffic_tiers(code, name, description, quota_limit, quota_interval, quota_unit, spike, max_payload_kb, support_level, sort_order) VALUES
  ('BRONZE',   'Bronze',   'Entry tier for trials and low-volume consumers', 10000,   1, 'day',   '10ps',  256,  'Business hours, best effort', 10),
  ('SILVER',   'Silver',   'Standard production tier',                       100000,  1, 'day',   '50ps',  512,  'Business hours, 8h response', 20),
  ('GOLD',     'Gold',     'High-volume partners',                           1000000, 1, 'month', '200ps', 1024, '24x7, 1h response',           30),
  ('INTERNAL', 'Internal', 'Internal consumers of the organisation',         5000000, 1, 'month', '500ps', 1024, 'Internal support',            40);

-- Defaults (and ceilings) per proxy and per operation. Edited by developers; ceilings by architects; approved by an architect.
CREATE TABLE traffic_proxy_limits (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  proxy_name        text NOT NULL UNIQUE CHECK (proxy_name ~ '^[a-z][a-z0-9-]{2,62}$'),
  limits            jsonb NOT NULL DEFAULT '{}',   -- {backend:{spike}, proxy:{default,ceiling}, resources:{op:{default,ceiling,heavy}}}
  apim_task         text NOT NULL,
  notes             text,
  status            text NOT NULL DEFAULT 'DRAFT', -- DRAFT | SUBMITTED | APPROVED | REJECTED
  version           integer NOT NULL DEFAULT 1,
  approved_version  integer,
  approved_snapshot jsonb,                         -- limits as approved; deployments always use this
  review_comment    text,
  reviewed_by       uuid REFERENCES users(id),
  reviewed_at       timestamptz,
  created_by        uuid REFERENCES users(id),
  updated_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Consumer limits: one override of one consumer app at product, proxy or resource level.
CREATE TABLE traffic_consumer_limits (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_name          text NOT NULL,
  consumer_name     text NOT NULL,
  developer_email   text,
  app_group         text,
  owner_user_id     uuid REFERENCES users(id),     -- the consumer user who owns the app (sees the limit)
  level             text NOT NULL CHECK (level IN ('PRODUCT','PROXY','RESOURCE')),
  product_name      text,
  proxy_name        text,
  operation_id      text,
  target_key        text NOT NULL,                 -- product:<p> | proxy:<p> | resource:<proxy>:<operationId>
  quota             jsonb,                         -- {limit, interval, unit}; limit 0 = suspended
  spike             text CHECK (spike IS NULL OR spike ~ '^[1-9][0-9]{0,6}(ps|pm)$'),
  temporary         boolean NOT NULL DEFAULT false,
  valid_from        timestamptz,
  valid_to          timestamptz,
  reason            text NOT NULL,
  apim_task         text NOT NULL,                 -- APIM task or ticket
  source            text NOT NULL DEFAULT 'PORTAL',-- PORTAL | CONSUMER_REQUEST | EMERGENCY
  source_request_id uuid,
  status            text NOT NULL DEFAULT 'DRAFT', -- DRAFT | SUBMITTED | APPROVED | REJECTED | ENDED
  version           integer NOT NULL DEFAULT 1,
  approved_version  integer,
  approved_snapshot jsonb,
  above_ceiling     text[] NOT NULL DEFAULT '{}',  -- reasons; non-empty = an architect must approve too
  warnings          text[] NOT NULL DEFAULT '{}',  -- consistency warnings shown to the reviewers
  approver_user_id  uuid REFERENCES users(id),     -- the API's product owner (null = any product owner)
  po_approved_by    uuid REFERENCES users(id),
  po_approved_at    timestamptz,
  arch_approved_by  uuid REFERENCES users(id),
  arch_approved_at  timestamptz,
  review_comment    text,
  expiry_notified   text,                          -- SOON | EXPIRED: last expiry notice sent
  ended_at          timestamptz,
  created_by        uuid REFERENCES users(id),
  updated_by        uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT traffic_target_fields CHECK (
    (level = 'PRODUCT'  AND product_name IS NOT NULL) OR
    (level = 'PROXY'    AND proxy_name IS NOT NULL) OR
    (level = 'RESOURCE' AND proxy_name IS NOT NULL AND operation_id IS NOT NULL)),
  CONSTRAINT traffic_limit_present CHECK (quota IS NOT NULL OR spike IS NOT NULL)
);
-- one override per app and target that is not ENDED (end or withdraw it to make room for a new one)
CREATE UNIQUE INDEX traffic_consumer_limits_open ON traffic_consumer_limits(app_name, target_key) WHERE status <> 'ENDED';
CREATE INDEX traffic_consumer_limits_status ON traffic_consumer_limits(status);
CREATE INDEX traffic_consumer_limits_proxy ON traffic_consumer_limits(proxy_name);
CREATE INDEX traffic_consumer_limits_product ON traffic_consumer_limits(product_name);
CREATE INDEX traffic_consumer_limits_task ON traffic_consumer_limits(apim_task);

-- every change of tiers, proxy limits and consumer limits, with its APIM task
CREATE TABLE traffic_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,    -- TIER | PROXY_LIMITS | CONSUMER_LIMIT
  entity_id   uuid NOT NULL,
  ref         text NOT NULL,    -- tier code, proxy name, or <app> <target>
  version     integer,
  action      text NOT NULL,    -- CREATED | UPDATED | SUBMITTED | APPROVED | PARTLY_APPROVED | REJECTED | ENDED | SUSPENDED | DEPLOYED
  apim_task   text,
  snapshot    jsonb,
  changes     jsonb,
  comment     text,
  actor_id    uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX traffic_history_entity ON traffic_history(entity_type, entity_id, created_at);
CREATE INDEX traffic_history_task ON traffic_history(apim_task);

CREATE TABLE traffic_deployments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  set_name      text NOT NULL CHECK (set_name ~ '^[a-z0-9][a-z0-9-]{1,60}$'),  -- consumer-<app>, proxy-<proxy>, product-<p>, task-<id>, all
  selection     jsonb NOT NULL,
  environment   text NOT NULL,
  entries       jsonb NOT NULL,     -- [{key, version, value}] frozen at request time (approved data only)
  lookups       jsonb NOT NULL DEFAULT '[]',  -- [{app, owner, version, value}] client IDs resolved by the pipeline
  removals      text[] NOT NULL DEFAULT '{}', -- C.<client_id> of revoked keys / apps without limits
  status        text NOT NULL DEFAULT 'PENDING', -- PENDING | RUNNING | SUCCEEDED | AWAITING_MANUAL | FAILED
  branch        text,
  commit_sha    text,
  pr_url        text,
  job_name      text,
  build_url     text,
  manual_job    text,
  error         text,
  comment       text,
  requested_by  uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz
);
CREATE INDEX traffic_deployments_env ON traffic_deployments(environment, created_at DESC);

-- which version (content hash) of each KVM entry is live in which environment
CREATE TABLE traffic_environment_state (
  entry_key      text NOT NULL,      -- C.<client_id> or X.<proxy>
  environment    text NOT NULL,
  version        text,
  deployment_id  uuid REFERENCES traffic_deployments(id),
  verified_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entry_key, environment)
);

-- consumer quota requests (My Apps) become consumer limits when the product owner approves them
ALTER TABLE consumer_change_requests
  ADD COLUMN valid_to timestamptz,
  ADD COLUMN traffic_limit_id uuid REFERENCES traffic_consumer_limits(id);

-- error framework: TRAFFIC system and the codes returned by sf-traffic-policy-v1 (approved, ready to deploy)
INSERT INTO error_systems(code, name, description, owner_team)
VALUES ('TRAFFIC', 'Traffic & consumption', 'Quota, spike arrest and suspension errors returned by sf-traffic-policy-v1 (F4)', 'API Platform')
ON CONFLICT (code) DO NOTHING;

WITH codes(code, status, reason, message) AS (VALUES
  ('QUOTA_PRODUCT',  429, 'QUOTA_EXCEEDED',      'The quota of your API product is used up. Try again after the time in the Retry-After header.'),
  ('QUOTA_PROXY',    429, 'QUOTA_EXCEEDED',      'The quota for this API is used up. Try again after the time in the Retry-After header.'),
  ('QUOTA_RESOURCE', 429, 'QUOTA_EXCEEDED',      'The quota for this operation is used up. Try again after the time in the Retry-After header.'),
  ('SPIKE',          429, 'RATE_LIMIT_EXCEEDED', 'Too many requests in a short time. Slow down and try again.'),
  ('SUSPENDED',      403, 'CONSUMER_SUSPENDED',  'Access of your application to this API is suspended. Contact the API team.')
)
INSERT INTO error_definitions(system_id, system_code, error_code, error_key, http_status, messages, proxies, tags, apim_task, status,
                              approved_version, approved_snapshot, search_text, notes)
SELECT s.id, 'TRAFFIC', c.code, 'TRAFFIC.' || c.code, c.status,
       jsonb_build_object('en', jsonb_build_object('reason', c.reason, 'message', c.message)),
       '{}', '{traffic}', 'PLATFORM-SETUP', 'APPROVED', 1,
       jsonb_build_object('system_code', 'TRAFFIC', 'error_code', c.code, 'http_status', c.status, 'default_language', 'en',
                          'messages', jsonb_build_object('en', jsonb_build_object('reason', c.reason, 'message', c.message)), 'version', 1),
       lower('traffic.' || c.code || ' ' || c.reason || ' ' || c.message || ' traffic platform-setup'),
       'Returned by sf-traffic-policy-v1 (F4 Traffic & Consumption framework).'
FROM codes c JOIN error_systems s ON s.code = 'TRAFFIC'
ON CONFLICT (error_key) DO NOTHING;

INSERT INTO error_definition_history(error_id, error_key, version, action, apim_task, snapshot, comment)
SELECT e.id, e.error_key, 1, 'CREATED', e.apim_task, e.approved_snapshot, 'Seeded by migration 011 (traffic framework)'
FROM error_definitions e
WHERE e.system_code = 'TRAFFIC' AND NOT EXISTS (SELECT 1 FROM error_definition_history h WHERE h.error_id = e.id);

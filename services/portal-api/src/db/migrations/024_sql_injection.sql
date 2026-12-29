-- SQL injection protection (sf-sqli-protection-v1): patterns, general settings and settings per API with approval,
-- and their deployments. The approved state is written to kvms/<env>/sqli-protection.json and applied by the F7
-- configuration pipeline (config_changes source SQLI). Nothing here holds request content or secrets.

ALTER TABLE config_changes DROP CONSTRAINT IF EXISTS config_changes_source_check;
ALTER TABLE config_changes ADD CONSTRAINT config_changes_source_check
  CHECK (source IN ('EDITOR','DRIFT_REVERT','DRIFT_TO_GIT','KVM_CATALOGUE','SQLI'));

CREATE TABLE sqli_items (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind              text NOT NULL CHECK (kind IN ('PATTERN','GENERAL','PROXY')),
  key               text NOT NULL,                       -- pattern id | GENERAL | proxy name
  title             text NOT NULL,
  description       text,
  body              jsonb NOT NULL,                      -- the version being worked on (sqli.schema.ts)
  version           integer NOT NULL DEFAULT 1,
  status            text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','REJECTED')),
  approved_version  integer,
  approved_body     jsonb,                               -- what is deployed
  built_in          boolean NOT NULL DEFAULT false,      -- pattern delivered with the shared flow
  wired             boolean NOT NULL DEFAULT true,       -- PROXY: the deployed proxy calls sf-sqli-protection-v1
  created_by        uuid REFERENCES users(id),
  updated_by        uuid REFERENCES users(id),
  reviewed_by       uuid REFERENCES users(id),
  reviewed_at       timestamptz,
  review_comment    text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, key)
);
CREATE INDEX sqli_items_status ON sqli_items(status);

CREATE TABLE sqli_item_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id     uuid NOT NULL REFERENCES sqli_items(id) ON DELETE CASCADE,
  version     integer NOT NULL,
  action      text NOT NULL,                             -- CREATED | UPDATED | SUBMITTED | APPROVED | REJECTED | DISCARDED | PROVISIONED | DEPLOYED | PREPARED_FOR_PRODUCTION
  comment     text,
  body        jsonb,
  user_id     uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sqli_item_history_item ON sqli_item_history(item_id, created_at DESC);

CREATE TABLE sqli_deployments (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment       text NOT NULL,
  items             jsonb NOT NULL DEFAULT '[]',         -- [{id, kind, key, version}]
  config_change_id  uuid REFERENCES config_changes(id),
  comment           text,
  requested_by      uuid REFERENCES users(id),
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sqli_deployments_env ON sqli_deployments(environment, created_at DESC);
CREATE UNIQUE INDEX sqli_deployments_change ON sqli_deployments(config_change_id);

-- which approved version is live in a (non-production) environment
CREATE TABLE sqli_live (
  item_id        uuid NOT NULL REFERENCES sqli_items(id) ON DELETE CASCADE,
  environment    text NOT NULL,
  version        integer NOT NULL,
  deployment_id  uuid REFERENCES sqli_deployments(id),   -- NULL: written by the development request
  deployed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, environment)
);

-- The patterns built into the shared flow (BUILT_IN in sqli-scan.js, tested) and the general settings.
WITH seed(kind, key, title, description, body) AS (VALUES
  ('PATTERN', 'union-select', 'UNION SELECT', 'Appends the rows of another query: UNION [ALL] SELECT …',
   '{"re": "\\bunion\\b[ (]{1,10}(?:all\\b|distinct\\b)?[ (]{0,10}select\\b", "locations": [], "enabled": true}'::jsonb),
  ('PATTERN', 'quote-boolean', 'Quote followed by a condition', 'Closes a text value and adds a condition: '' OR ''1''=''1',
   '{"re": "[''\"] ?\\)? ?(?:\\b(?:or|and|xor)\\b|\\|\\||&&) ?\\(? ?(?:not )?[''\"]?[\\w.@-]{0,64}[''\"]? ?(?:=|<>|!=|<|>|like ?[''\"(]|in ?\\( ?(?:[''\"\\d]|select\\b)|between ?[''\"\\d]|is (?:not )?null\\b)|[''\"] ?\\)? ?\\b(?:or|and|xor) (?:true|false|\\d{1,10}) ?(?:--|#|/\\*|;|$)", "locations": [], "enabled": true}'::jsonb),
  ('PATTERN', 'boolean-tautology', 'Always-true condition', 'A condition on constants: OR 1=1, AND ''a'' LIKE ''a''',
   '{"re": "\\b(?:or|and|xor)\\b ?\\(? ?(?:[''\"][\\w ]{0,64}[''\"]|[''\"]?\\d{1,10}[''\"]?) ?(?:=|<>|!=|<|>|like\\b) ?[''\"\\d]", "locations": [], "enabled": true}'::jsonb),
  ('PATTERN', 'stacked-query', 'Second statement', 'A second SQL statement after a semicolon: ; DROP TABLE …',
   '{"re": "; ?(?:drop (?:table|database|schema|view|index|user|procedure|function)\\b|delete from\\b|insert into\\b|update [\\w.\"\\[\\]`]{1,128} set\\b|alter (?:table|database|user|login|role)\\b|create (?:table|database|user|login|role|function|procedure)\\b|truncate (?:table )?\\w|exec(?:ute)?\\b[ (]|shutdown\\b|grant \\w{1,64} (?:on|to)\\b|select\\b[ (*]|declare @)", "locations": [], "enabled": true}'::jsonb),
  ('PATTERN', 'data-statement', 'Complete SQL statement', 'SELECT … FROM, INSERT INTO, UPDATE … SET, DELETE FROM … WHERE, DROP / TRUNCATE, or a subquery',
   '{"re": "\\b(?:select (?:\\*|top \\d|count ?\\(|distinct \\w)[^;]{0,200}? from\\b|insert into [\\w.\"\\[\\]`]{1,128} ?(?:\\([^)]{0,500}\\) ?)?(?:values ?\\(|select\\b)|delete from [\\w.\"\\[\\]`]{1,128} where\\b|update [\\w.\"\\[\\]`]{1,128} set [\\w.\"\\[\\]`]{1,128} ?=|(?:drop|truncate) (?:table|database|schema)\\b)|\\( ?select\\b", "locations": [], "enabled": true}'::jsonb),
  ('PATTERN', 'comment-terminator', 'Comment that cuts off the query', 'A quote, semicolon or number followed by a SQL comment: '' --, 1; --',
   '{"re": "'' ?\\)? ?(?:--|/\\*|# ?$)|\" ?\\)? ?-- ?$|; ?--|\\b\\d{1,10} ?-- ?-? ?$", "locations": [], "enabled": true}'::jsonb),
  ('PATTERN', 'time-delay', 'Time delay', 'Blind injection through a delay: SLEEP(5), WAITFOR DELAY, pg_sleep(), BENCHMARK()',
   '{"re": "\\b(?:pg_sleep|benchmark|dbms_pipe\\.receive_message|dbms_lock\\.sleep) ?\\(|\\bsleep ?\\( ?\\d{1,6}(?:\\.\\d{1,6})? ?\\)|\\bwaitfor (?:delay|time)\\b", "locations": [], "enabled": true}'::jsonb),
  ('PATTERN', 'system-catalogue', 'System catalogue', 'Names of system tables: information_schema, sys.objects, pg_catalog, sqlite_master',
   '{"re": "\\binformation_schema\\b|\\bsys(?:objects|columns|databases|users)\\b|\\bsys\\.(?:tables|objects|columns|databases|user\\$)|\\bpg_(?:catalog|shadow|user|tables)\\b|\\bsqlite_(?:master|schema)\\b|\\bmysql\\.user\\b|\\b(?:all|user|dba)_(?:tables|tab_columns)\\b|\\bdba_users\\b", "locations": [], "enabled": true}'::jsonb),
  ('PATTERN', 'dangerous-function', 'Dangerous function or procedure', 'xp_cmdshell, sp_executesql, LOAD_FILE(), INTO OUTFILE, EXTRACTVALUE()',
   '{"re": "\\bxp_\\w{3,40}|\\bsp_(?:executesql|oacreate|configure|addlogin)\\b|\\bload_file ?\\(|\\binto (?:out|dump)file\\b|\\b(?:extractvalue|updatexml|group_concat|utl_http\\.request|utl_inaddr\\.get_host_address) ?\\(", "locations": [], "enabled": true}'::jsonb),
  ('PATTERN', 'char-encoding', 'Text built from character codes', 'Hides text from filters: CHAR(39)+CHAR(97), CONCAT(0x27, …)',
   '{"re": "\\b(?:n?char|chr) ?\\( ?(?:0x[0-9a-f]{2,8}|\\d{1,6}) ?\\) ?(?:\\+|\\|\\||,)|\\bconcat(?:_ws)? ?\\( ?(?:0x|n?char ?\\(|chr ?\\(|\\( ?select\\b)", "locations": [], "enabled": true}'::jsonb),
  ('PATTERN', 'order-group-probe', 'Probing the query', 'Finds the number of columns: '' ORDER BY 5, HAVING 1=1',
   '{"re": "[''\"] ?\\)? ?(?:order|group) by \\d|\\bhaving \\d{1,10} ?(?:=|<|>)", "locations": [], "enabled": true}'::jsonb),
  ('GENERAL', 'GENERAL', 'General settings', 'Used by every API that switched the protection on without settings of its own',
   '{"action": "BLOCK", "query": {"scan": true, "names": []}, "path": {"scan": true}, "headers": {"scan": false, "names": []}, "payload": {"scan": true, "names": []}}'::jsonb)
)
INSERT INTO sqli_items(kind, key, title, description, body, status, approved_version, approved_body, built_in)
SELECT kind, key, title, description, body, 'APPROVED', 1, body, kind = 'PATTERN' FROM seed
ON CONFLICT (kind, key) DO NOTHING;

INSERT INTO sqli_item_history(item_id, version, action, comment, body)
SELECT id, 1, 'CREATED', 'Delivered with the SQL injection protection (migration 024)', body FROM sqli_items;

-- Error system SQLI. Same pattern as AUTH (015).
INSERT INTO error_systems(code, name, description, owner_team)
VALUES ('SQLI', 'SQL injection protection', 'Errors of the SQL injection check (sf-sqli-protection-v1)', 'API Security')
ON CONFLICT (code) DO NOTHING;

WITH codes(code, status, reason, message) AS (VALUES
  ('INJECTION_DETECTED', 400, 'BAD_REQUEST',           'The request contains content that is not allowed.'),
  ('PAYLOAD_TOO_LARGE',  413, 'PAYLOAD_TOO_LARGE',     'The request payload is larger than this API can check.'),
  ('SCAN_FAILED',        500, 'INTERNAL_SERVER_ERROR', 'The request could not be checked. Try again or contact the API team.')
)
INSERT INTO error_definitions(system_id, system_code, error_code, error_key, http_status, messages, proxies, tags, apim_task, status,
                              approved_version, approved_snapshot, search_text, notes)
SELECT s.id, 'SQLI', c.code, 'SQLI.' || c.code, c.status,
       jsonb_build_object('en', jsonb_build_object('reason', c.reason, 'message', c.message)),
       '{}', '{security}', 'PLATFORM-SETUP', 'APPROVED', 1,
       jsonb_build_object('system_code', 'SQLI', 'error_code', c.code, 'http_status', c.status, 'default_language', 'en',
                          'messages', jsonb_build_object('en', jsonb_build_object('reason', c.reason, 'message', c.message)), 'version', 1),
       lower('sqli.' || c.code || ' ' || c.reason || ' ' || c.message || ' security platform-setup'),
       'Returned by sf-sqli-protection-v1 (SQL injection protection). The answer never names the pattern or the field.'
FROM codes c JOIN error_systems s ON s.code = 'SQLI'
ON CONFLICT (error_key) DO NOTHING;

INSERT INTO error_definition_history(error_id, error_key, version, action, apim_task, snapshot, comment)
SELECT e.id, e.error_key, 1, 'CREATED', e.apim_task, e.approved_snapshot, 'Seeded by migration 024 (SQL injection protection)'
FROM error_definitions e
WHERE e.system_code = 'SQLI' AND NOT EXISTS (SELECT 1 FROM error_definition_history h WHERE h.error_id = e.id);

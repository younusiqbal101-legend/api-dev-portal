-- Target response handling (sf-target-response-v1): error system of the backends' errors. It is the default of the development
-- request (Targets -> Backend response); teams can choose their own system there. BACKEND.DEFAULT answers codes that are not in
-- the catalogue (status, code and the description named in the rules come from the backend's answer).
INSERT INTO error_systems(code, name, description, owner_team)
VALUES ('BACKEND', 'Backend', 'Errors reported by a backend (sf-target-response-v1) without an error system of their own', 'API Platform')
ON CONFLICT (code) DO NOTHING;

WITH codes(code, status, reason, message) AS (VALUES
  ('DEFAULT',             502, 'BACKEND_ERROR', 'The backend service returned an error.'),
  ('UNEXPECTED_RESPONSE', 502, 'BACKEND_ERROR', 'The backend service returned an answer that could not be processed.')
)
INSERT INTO error_definitions(system_id, system_code, error_code, error_key, http_status, messages, proxies, tags, apim_task, status,
                              approved_version, approved_snapshot, search_text, notes)
SELECT s.id, 'BACKEND', c.code, 'BACKEND.' || c.code, c.status,
       jsonb_build_object('en', jsonb_build_object('reason', c.reason, 'message', c.message)),
       '{}', '{backend}', 'PLATFORM-SETUP', 'APPROVED', 1,
       jsonb_build_object('system_code', 'BACKEND', 'error_code', c.code, 'http_status', c.status, 'default_language', 'en',
                          'messages', jsonb_build_object('en', jsonb_build_object('reason', c.reason, 'message', c.message)), 'version', 1),
       lower('backend.' || c.code || ' ' || c.reason || ' ' || c.message || ' backend platform-setup'),
       'Returned through sf-target-response-v1 (target response handling).'
FROM codes c JOIN error_systems s ON s.code = 'BACKEND'
ON CONFLICT (error_key) DO NOTHING;

INSERT INTO error_definition_history(error_id, error_key, version, action, apim_task, snapshot, comment)
SELECT e.id, e.error_key, 1, 'CREATED', e.apim_task, e.approved_snapshot, 'Seeded by migration 026 (target response handling)'
FROM error_definitions e
WHERE e.system_code = 'BACKEND' AND NOT EXISTS (SELECT 1 FROM error_definition_history h WHERE h.error_id = e.id);

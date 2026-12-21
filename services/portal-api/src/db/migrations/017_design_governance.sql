-- F1 API design governance: rule waivers (exceptions register) and the mandatory design review checklist.
-- The shared schema library lives in templates/api-standards (git, owned by the architects) and needs no table.

-- Approved deviations from one governance rule for one API (all its versions), optionally limited to a location prefix.
-- Decided by the owner of the rule (ARCHITECT: design / documentation rules, SECURITY: security rules, DATA: DATA-*),
-- never by the requester; at most 180 days; expired by the scheduler.
CREATE TABLE rule_waivers (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  api_name              text NOT NULL,
  rule_id               text NOT NULL,
  path_prefix           text,
  justification         text NOT NULL,
  compensating_controls text,
  status                text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','APPROVED','REJECTED','REVOKED','EXPIRED')),
  owner_role            text NOT NULL CHECK (owner_role IN ('ARCHITECT','SECURITY','DATA')),
  valid_to              date NOT NULL,
  requested_by          uuid REFERENCES users(id),
  decided_by            uuid REFERENCES users(id),
  decision_comment      text,
  decided_at            timestamptz,
  revoked_by            uuid REFERENCES users(id),
  revoked_at            timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now()
);
-- one open request / approved waiver per API, rule and location
CREATE UNIQUE INDEX rule_waivers_open ON rule_waivers (api_name, rule_id, coalesce(path_prefix, '')) WHERE status IN ('REQUESTED','APPROVED');
CREATE INDEX rule_waivers_api ON rule_waivers (api_name, status);

-- the checklist items the design reviewer confirmed with the decision ({"items": [...], "version": 1})
ALTER TABLE design_reviews ADD COLUMN checklist jsonb;

-- US-908: certificate expiry reminders (30 / 14 / 7 days before, and on expiry). One row per credential, certificate
-- and threshold, so a reminder is sent once even when the daily job runs on several instances or is re-run.
CREATE TABLE cert_expiry_reminders (
  credential_id  uuid NOT NULL REFERENCES consumer_credentials(id),
  fingerprint    text NOT NULL,
  threshold_days integer NOT NULL,            -- 30 | 14 | 7 | 0 (expired)
  sent_at        timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (credential_id, fingerprint, threshold_days)
);

-- Portal usage analytics (admin "Portal analytics" page): page views, API page views, searches.
-- Paths are stored with ids replaced by :id; search terms are cut to 100 characters. Kept 180 days.
CREATE TABLE portal_events (
  id         bigserial PRIMARY KEY,
  user_id    uuid REFERENCES users(id),
  kind       text NOT NULL,                  -- PAGE_VIEW | API_VIEW | SEARCH
  path       text,
  ref        text,                           -- API_VIEW: catalog id; SEARCH: the search term
  meta       jsonb NOT NULL DEFAULT '{}',    -- SEARCH: { results }
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX portal_events_kind_time ON portal_events(kind, created_at);

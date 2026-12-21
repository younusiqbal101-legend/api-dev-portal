-- F6 reusable mediation & integration patterns: requests for new catalogue patterns.
-- The catalogue itself is code (modules/patterns/patterns.standard.ts) and the shared flows live in
-- templates/apim-repo/sharedflows (owned by the architects); usage is computed from the development requests.

-- A proposal for a new pattern (or a new major version of one). ARCHITECT accepts or rejects it (never their own);
-- a pattern that touches credentials needs SECURITY's sign-off and one that touches classified data DATA's sign-off
-- before ARCHITECT marks it AVAILABLE (built, tested and published in the catalogue).
CREATE TABLE pattern_requests (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                  text NOT NULL CHECK (name ~ '^sf-[a-z0-9-]+-v[0-9]+$'),
  title                 text NOT NULL,
  problem               text NOT NULL,
  attach_point          text NOT NULL,
  inputs                text,
  example_apis          text,
  touches_credentials   boolean NOT NULL DEFAULT false,
  touches_data          boolean NOT NULL DEFAULT false,
  status                text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED','ACCEPTED','REJECTED','AVAILABLE')),
  requested_by          uuid REFERENCES users(id),
  decided_by            uuid REFERENCES users(id),
  decision_comment      text,
  decided_at            timestamptz,
  security_signoff_by   uuid REFERENCES users(id),
  security_signoff_at   timestamptz,
  data_signoff_by       uuid REFERENCES users(id),
  data_signoff_at       timestamptz,
  published_by          uuid REFERENCES users(id),
  published_at          timestamptz,
  created_at            timestamptz NOT NULL DEFAULT now()
);
-- one open proposal per shared flow name
CREATE UNIQUE INDEX pattern_requests_open ON pattern_requests (name) WHERE status IN ('REQUESTED','ACCEPTED');
CREATE INDEX pattern_requests_status ON pattern_requests (status, created_at DESC);

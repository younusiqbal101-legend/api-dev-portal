-- Role guide RG10 steps 8-9 (operate / offboard) and RG07 (incident response):
--   * rotate a client secret: a new key on the same app (overlap), then revoke the old key
--   * revoke a credential; delete an app (offboarding)
--   * request a higher quota (approved by the API's product owner; the API team applies the limit)
--   * renew a partner client certificate (approved by Security; old and new are trusted during the overlap)
-- consumer_credentials.status: ACTIVE | REVOKED | DELETED
ALTER TABLE consumer_credentials ADD COLUMN rotated_from uuid REFERENCES consumer_credentials(id);
ALTER TABLE consumer_credentials ADD COLUMN revoked_at timestamptz;
ALTER TABLE consumer_credentials ADD COLUMN revoked_by uuid REFERENCES users(id);

CREATE TABLE consumer_change_requests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind             text NOT NULL,                   -- QUOTA | CERT_RENEWAL
  credential_id    uuid NOT NULL REFERENCES consumer_credentials(id),
  app_name         text NOT NULL,
  environment      text NOT NULL,
  requester_id     uuid NOT NULL REFERENCES users(id),
  -- QUOTA: SUBMITTED -> APPROVED | REJECTED
  -- CERT_RENEWAL: SUBMITTED -> PROVISIONING -> OVERLAP (old + new trusted) -> FINISHING -> COMPLETED, or REJECTED / FAILED
  status           text NOT NULL DEFAULT 'SUBMITTED',
  api_product      text,                            -- QUOTA
  requested_limit  integer,                         -- QUOTA: requests per time unit
  time_unit        text,                            -- QUOTA: minute | hour | day | month
  expected_volume  text,                            -- QUOTA
  justification    text,
  approver_user_id uuid REFERENCES users(id),       -- QUOTA: the API's product owner (null = any product owner)
  cert_pem         text,                            -- CERT_RENEWAL: the new certificate
  cert_fingerprint text,
  cert_subject     text,
  cert_not_after   timestamptz,
  old_fingerprint  text,                            -- CERT_RENEWAL: certificate being replaced
  decided_by       uuid REFERENCES users(id),
  comments         text,
  decided_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX consumer_change_requests_credential ON consumer_change_requests(credential_id);

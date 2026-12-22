-- F5 target / service callout logging (sf-target-logging-v1, sf-callout-log-v1): payload logging per environment.
-- Decided by SECURITY or DATA only (separate endpoint); OPS / ARCHITECT keep the other settings.
-- payload_logging NULL = the environment default: on in non-production, off in production (resolved by the portal).
-- Payloads are always masked (credentials baseline + the API's F3 mask set), capped at payload_max_bytes and never
-- logged for RESTRICTED APIs; the pipeline writes {"enabled":…,"maxBytes":…} to KVM observability-config / payloadLogging.
ALTER TABLE observability_settings
  ADD COLUMN payload_logging    boolean,
  ADD COLUMN payload_max_bytes  integer NOT NULL DEFAULT 8192 CHECK (payload_max_bytes BETWEEN 256 AND 32768),
  ADD COLUMN payload_reason     text CHECK (payload_reason IS NULL OR length(payload_reason) <= 500),
  ADD COLUMN payload_updated_by uuid REFERENCES users(id),
  ADD COLUMN payload_updated_at timestamptz;

-- Error framework: per error definition, whether sf-error-handler-v1 returns the error code / error description that
-- was passed to it (e.g. the backend's own code and description) instead of the catalogue's. Written into the KVM value
-- as returnActualCode / returnActualMessage. Existing errors keep today's behaviour (false).
ALTER TABLE error_definitions
  ADD COLUMN return_actual_code    boolean NOT NULL DEFAULT false,
  ADD COLUMN return_actual_message boolean NOT NULL DEFAULT false;

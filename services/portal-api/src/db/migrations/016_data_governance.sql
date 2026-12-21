-- F3 Data Governance & Privacy framework: class policies (log retention, DATA review, caching) and the field catalogue
-- owned by DATA, the DATA review of designs with confidential / restricted data, and data deployments (mask sets: the
-- environment's Apigee debug mask + KVM "data-governance" entries A.<proxy>, applied by Jenkins apigee-datagov-platform).
-- Roles: DATA (accountable: catalogue, classes, review), DESIGNER (marks fields in the spec), OPS / ARCHITECT (deploy).

-- DATA review: snapshot when the design is submitted (class policy + restricted fields at that moment)
ALTER TABLE api_designs ADD COLUMN data_review_required boolean NOT NULL DEFAULT false;
-- DATA reviews are stored as design_reviews with decision DATA_OK | DATA_CONCERNS

CREATE TABLE data_class_policies (
  class               text PRIMARY KEY CHECK (class IN ('PUBLIC','INTERNAL','CONFIDENTIAL','RESTRICTED')),
  title               text NOT NULL,
  description         text NOT NULL,
  log_retention_days  integer NOT NULL CHECK (log_retention_days BETWEEN 1 AND 3650),
  data_review         boolean NOT NULL,
  cache               text NOT NULL CHECK (cache IN ('ALLOWED','PRIVATE','NEVER')),
  version             integer NOT NULL DEFAULT 1,
  updated_by          uuid REFERENCES users(id),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
INSERT INTO data_class_policies(class, title, description, log_retention_days, data_review, cache) VALUES
  ('PUBLIC', 'Public', 'May be published without restriction', 365, false, 'ALLOWED'),
  ('INTERNAL', 'Internal', 'For the company and contracted partners; no personal data', 90, false, 'ALLOWED'),
  ('CONFIDENTIAL', 'Confidential', 'Personal or commercially sensitive data; need to know', 30, true, 'PRIVATE'),
  ('RESTRICTED', 'Restricted', 'Special categories, national ids, card data, credentials; DPO agreement and DATA approval', 30, true, 'NEVER');

CREATE TABLE data_terms (
  name            text PRIMARY KEY,                 -- business term, e.g. customer.email (x-data-term in the spec)
  title           text NOT NULL,
  description     text NOT NULL,
  class           text NOT NULL CHECK (class IN ('PUBLIC','INTERNAL','CONFIDENTIAL','RESTRICTED')),
  pii             boolean NOT NULL DEFAULT false,
  category        text NOT NULL,
  purposes        text[] NOT NULL DEFAULT '{}',     -- allowed purposes of processing
  retention_days  integer,                          -- record retention of the business data; NULL = relationship
  owner_team      text NOT NULL,
  aliases         text[] NOT NULL DEFAULT '{}',     -- property names the portal suggests the term for
  status          text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DEPRECATED')),
  version         integer NOT NULL DEFAULT 1,
  updated_by      uuid REFERENCES users(id),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
INSERT INTO data_terms(name, title, description, class, pii, category, purposes, retention_days, owner_team, aliases) VALUES
  ('customer.id', 'Customer id', 'Pseudonymous customer number (not personal data on its own)', 'INTERNAL', false, 'identity', ARRAY['service-delivery']::text[], NULL, 'Data Governance', ARRAY['customerId', 'clientNumber']::text[]),
  ('customer.name', 'Customer name', 'Name of a natural person', 'CONFIDENTIAL', true, 'identity', ARRAY['service-delivery']::text[], NULL, 'Data Governance', ARRAY['firstName', 'lastName', 'fullName', 'givenName', 'familyName', 'surname']::text[]),
  ('customer.email', 'E-mail address', 'Personal e-mail address', 'CONFIDENTIAL', true, 'contact', ARRAY['service-delivery', 'customer-contact']::text[], NULL, 'Data Governance', ARRAY['email', 'emailAddress']::text[]),
  ('customer.phone', 'Phone number', 'Personal phone / mobile number', 'CONFIDENTIAL', true, 'contact', ARRAY['service-delivery', 'customer-contact']::text[], NULL, 'Data Governance', ARRAY['phone', 'phoneNumber', 'mobile', 'mobileNumber', 'msisdn']::text[]),
  ('customer.address', 'Postal address', 'Home or postal address', 'CONFIDENTIAL', true, 'contact', ARRAY['service-delivery']::text[], NULL, 'Data Governance', ARRAY['address', 'street', 'addressLine1', 'addressLine2', 'postcode', 'postalCode', 'zipCode']::text[]),
  ('customer.dateOfBirth', 'Date of birth', 'Date of birth of a natural person', 'CONFIDENTIAL', true, 'identity', ARRAY['service-delivery', 'regulatory-reporting']::text[], NULL, 'Data Governance', ARRAY['dateOfBirth', 'dob', 'birthDate']::text[]),
  ('customer.nationalId', 'National identifier', 'National id, social security or tax number', 'RESTRICTED', true, 'identity', ARRAY['regulatory-reporting', 'fraud-prevention']::text[], 3650, 'Data Governance', ARRAY['nationalId', 'ssn', 'socialSecurityNumber', 'nino', 'taxId', 'tin']::text[]),
  ('customer.passportNumber', 'Passport number', 'Passport or identity document number', 'RESTRICTED', true, 'identity', ARRAY['regulatory-reporting']::text[], 3650, 'Data Governance', ARRAY['passportNumber', 'passportNo']::text[]),
  ('device.ipAddress', 'IP address', 'IP address of a person’s device', 'CONFIDENTIAL', true, 'device', ARRAY['fraud-prevention']::text[], 90, 'Data Governance', ARRAY['ipAddress', 'clientIp']::text[]),
  ('location.geo', 'Geolocation', 'Precise location of a person', 'CONFIDENTIAL', true, 'location', ARRAY['service-delivery']::text[], NULL, 'Data Governance', ARRAY['latitude', 'longitude', 'geoLocation']::text[]),
  ('account.iban', 'Account number', 'Bank account number of a person', 'CONFIDENTIAL', true, 'financial', ARRAY['service-delivery', 'payments']::text[], NULL, 'Data Governance', ARRAY['iban', 'accountNumber', 'bban']::text[]),
  ('account.balance', 'Account balance', 'Balance of an account', 'CONFIDENTIAL', false, 'financial', ARRAY['service-delivery']::text[], NULL, 'Data Governance', ARRAY['balance', 'availableBalance']::text[]),
  ('payment.cardNumber', 'Card number (PAN)', 'Payment card number – PCI DSS', 'RESTRICTED', true, 'financial', ARRAY['payments']::text[], NULL, 'Data Governance', ARRAY['cardNumber', 'pan', 'primaryAccountNumber']::text[]),
  ('payment.cardSecurityCode', 'Card security code', 'CVV / CVC – must never be stored', 'RESTRICTED', false, 'credential', ARRAY['payments']::text[], 0, 'Data Governance', ARRAY['cvv', 'cvc', 'securityCode']::text[]),
  ('auth.password', 'Password / PIN', 'Secret of a user – never returned by an API', 'RESTRICTED', false, 'credential', ARRAY['service-delivery']::text[], 0, 'Data Governance', ARRAY['password', 'passcode', 'pin']::text[]);

-- history of catalogue and class-policy changes (kind TERM | POLICY)
CREATE TABLE data_history (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('TERM','POLICY')),
  key         text NOT NULL,
  version     integer NOT NULL,
  content     jsonb NOT NULL,
  comment     text,
  changed_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX data_history_key ON data_history(kind, key, version DESC);
INSERT INTO data_history(kind, key, version, content, comment)
SELECT 'POLICY', class, 1, to_jsonb(p) - 'updated_by' - 'updated_at', 'Seeded by migration 016 (data governance framework)' FROM data_class_policies p;
INSERT INTO data_history(kind, key, version, content, comment)
SELECT 'TERM', name, 1, to_jsonb(t) - 'updated_by' - 'updated_at', 'Seeded by migration 016 (data governance framework)' FROM data_terms t;

CREATE TABLE data_deployments (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment     text NOT NULL,
  scope           text NOT NULL DEFAULT 'all',      -- all | proxy:<name> (registration of one API by its dev request)
  file_path       text NOT NULL,                    -- data/environments/<env>.json | data/registrations/<env>/<proxy>.json
  content         jsonb NOT NULL,                   -- the file, frozen at request time (paths and classes only, never data)
  apis            text[] NOT NULL DEFAULT '{}',     -- proxies with an A.<proxy> entry
  masked          integer NOT NULL DEFAULT 0,       -- paths + variables in the debug mask of the file
  dev_request_id  uuid REFERENCES dev_requests(id),
  status          text NOT NULL DEFAULT 'PENDING',  -- PENDING | RUNNING | SUCCEEDED | AWAITING_MANUAL | FAILED
  branch          text,
  commit_sha      text,
  pr_url          text,
  job_name        text,
  build_url       text,
  manual_job      text,
  readback        jsonb,
  error           text,
  comment         text,
  requested_by    uuid REFERENCES users(id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz
);
CREATE INDEX data_deployments_env ON data_deployments(environment, created_at DESC);

-- Role guide RG01 "Deprecation and retirement": the product owner (or a design reviewer) deprecates an approved API with a
-- sunset date, the replacement and a reason; consumers are notified. After the sunset date (or when no consumer is left)
-- the API is retired: hidden from the API Catalog and no longer offered in consumer onboarding.
-- Status flow of a design: ... APPROVED -> DEPRECATED -> RETIRED
ALTER TABLE api_designs ADD COLUMN sunset_date date;
ALTER TABLE api_designs ADD COLUMN replacement_design_id uuid REFERENCES api_designs(id);
ALTER TABLE api_designs ADD COLUMN deprecation_reason text;
ALTER TABLE api_designs ADD COLUMN deprecated_at timestamptz;
ALTER TABLE api_designs ADD COLUMN deprecated_by uuid REFERENCES users(id);
ALTER TABLE api_designs ADD COLUMN retired_at timestamptz;
ALTER TABLE api_designs ADD COLUMN retired_by uuid REFERENCES users(id);

-- Role guides RG01, RG03, RG07, RG10:
--   * every API has a Product Owner (PRODUCT_OWNER role), chosen on the design by the designer (the reviewer can change it)
--   * Security records a security review on Confidential / Restricted / partner designs before the design reviewer approves
--   * consumer onboarding is approved by the people the data classification requires:
--       CONFIDENTIAL            -> the product owner
--       RESTRICTED              -> the product owner + Security (Security confirms the DPO approval and the contract)
--       PARTNER / EXTERNAL      -> the product owner + Security
--       anything else           -> one review by Security or a design approver (as before; nothing is approved automatically)
ALTER TABLE api_designs ADD COLUMN product_owner_id uuid REFERENCES users(id);
ALTER TABLE api_designs ADD COLUMN submitted_at timestamptz;
UPDATE api_designs SET submitted_at = updated_at WHERE status = 'SUBMITTED';

-- security reviews are stored as design_reviews with decision SECURITY_OK | SECURITY_CONCERNS
ALTER TABLE design_reviews ADD COLUMN dpo_reference text;

ALTER TABLE onboarding_requests ADD COLUMN data_classification text;           -- strictest classification of the requested APIs
ALTER TABLE onboarding_requests ADD COLUMN dpo_required boolean DEFAULT false;  -- true when any requested API is RESTRICTED

CREATE TABLE onboarding_approvals (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  onboarding_id    uuid NOT NULL REFERENCES onboarding_requests(id) ON DELETE CASCADE,
  step             text NOT NULL,                  -- GOVERNANCE | PRODUCT_OWNER | SECURITY
  product_names    text[] NOT NULL DEFAULT '{}',   -- PRODUCT_OWNER: the products this owner approves
  assigned_user_id uuid REFERENCES users(id),      -- PRODUCT_OWNER: the API's product owner (null = any product owner)
  status           text NOT NULL DEFAULT 'PENDING', -- PENDING | APPROVED | REJECTED
  decided_by       uuid REFERENCES users(id),
  comments         text,
  dpo_reference    text,                           -- SECURITY on RESTRICTED data: DPO approval / contract reference
  decided_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX onboarding_approvals_request ON onboarding_approvals(onboarding_id);

-- requests already waiting keep the single review they had before (Security or a design approver)
INSERT INTO onboarding_approvals(onboarding_id, step) SELECT id, 'GOVERNANCE' FROM onboarding_requests WHERE status = 'SUBMITTED';
-- requests already decided keep their decision in the approvals history
INSERT INTO onboarding_approvals(onboarding_id, step, status, decided_by, comments, decided_at)
SELECT id, 'GOVERNANCE', CASE WHEN status = 'REJECTED' THEN 'REJECTED' ELSE 'APPROVED' END, reviewer_id, review_comments, updated_at
  FROM onboarding_requests WHERE status <> 'SUBMITTED' AND reviewer_id IS NOT NULL;

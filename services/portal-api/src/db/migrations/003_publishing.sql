-- Publishing an approved API design (task: "Publish" with a choice of targets).
--   DEV_PORTAL  -> listed in the portal's API Catalog with all details
--   CONFLUENCE  -> Confluence pages created / kept up to date
-- Before this, every approved design was listed in the catalog automatically and Confluence pages were created at
-- submission. Designs approved before this migration keep what they had: catalog listing, plus Confluence if pages exist.
ALTER TABLE api_designs ADD COLUMN published_targets text[] NOT NULL DEFAULT '{}';
ALTER TABLE api_designs ADD COLUMN published_at timestamptz;
ALTER TABLE api_designs ADD COLUMN published_by uuid REFERENCES users(id);

UPDATE api_designs
   SET published_targets = CASE WHEN confluence IS NOT NULL THEN ARRAY['DEV_PORTAL', 'CONFLUENCE'] ELSE ARRAY['DEV_PORTAL'] END,
       published_at = approved_at
 WHERE status IN ('APPROVED', 'DEPRECATED');

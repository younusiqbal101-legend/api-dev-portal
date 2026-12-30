-- Confluence: designer pages and developer pages of an API in two folders. The portal remembers what it wrote on each page,
-- so that a new publish can be merged with what people changed there.
CREATE TABLE confluence_folders (
  area       text PRIMARY KEY CHECK (area IN ('DESIGN','DEVELOPER')),
  page_id    text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE confluence_pages (
  design_id  uuid NOT NULL REFERENCES api_designs(id) ON DELETE CASCADE,
  area       text NOT NULL CHECK (area IN ('DESIGN','DEVELOPER')),
  page_key   text NOT NULL,
  page_id    text NOT NULL UNIQUE,
  title      text NOT NULL,
  -- the content the portal generated at the last publish (without people's changes)
  base_body  text NOT NULL,
  -- version of the page after the portal wrote it
  version    int  NOT NULL,
  -- true: the page held people's changes when the portal wrote it last
  edited     boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (design_id, area, page_key)
);

-- confluence = designer pages, confluence_dev = developer pages ({ url, rootPageId, pages, publishedAt })
ALTER TABLE api_designs ADD COLUMN confluence_dev jsonb;

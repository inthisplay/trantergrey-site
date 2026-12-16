-- Keep retry/audit evidence and reserve issued URLs even after a page is removed.
CREATE TABLE mux_short_url_assignments (
  project_id TEXT PRIMARY KEY,
  asset_id TEXT,
  slug TEXT NOT NULL UNIQUE,
  previous_slug TEXT,
  assigned_by TEXT NOT NULL,
  assigned_at TEXT NOT NULL
);

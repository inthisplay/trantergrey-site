CREATE TABLE IF NOT EXISTS website_video_migrations (
  id TEXT PRIMARY KEY,
  manifest TEXT NOT NULL,
  lease_owner TEXT,
  lease_until TEXT,
  updated_at TEXT NOT NULL
);

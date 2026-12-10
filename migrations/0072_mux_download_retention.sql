-- Only newly created or explicitly regenerated download MP4s are managed.
CREATE TABLE IF NOT EXISTS mux_download_policy (
  id TEXT PRIMARY KEY CHECK(id='downloads'),
  enabled_at TEXT NOT NULL
);
INSERT OR IGNORE INTO mux_download_policy VALUES('downloads',strftime('%Y-%m-%dT%H:%M:%fZ','now'));
CREATE TABLE IF NOT EXISTS mux_download_renditions (
  asset_id TEXT NOT NULL,
  resolution TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  rendition_id TEXT,
  requested_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','active','deleting','deleted')),
  lease_until TEXT,
  PRIMARY KEY(asset_id,resolution)
);
CREATE INDEX IF NOT EXISTS mux_download_expiration ON mux_download_renditions(status,expires_at);
CREATE TABLE IF NOT EXISTS mux_download_embed_pins (
  asset_id TEXT NOT NULL,
  resolution TEXT NOT NULL,
  pinned_at TEXT NOT NULL,
  PRIMARY KEY(asset_id,resolution)
);
CREATE TABLE IF NOT EXISTS mux_download_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id TEXT NOT NULL,
  action TEXT NOT NULL,
  actor TEXT NOT NULL,
  recorded_at TEXT NOT NULL,
  UNIQUE(request_id,action)
);

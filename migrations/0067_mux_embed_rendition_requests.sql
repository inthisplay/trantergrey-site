-- One durable preparation intent and actor audit per asset/resolution.
CREATE TABLE IF NOT EXISTS mux_embed_rendition_requests (
  asset_id TEXT NOT NULL,
  resolution TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested',
  PRIMARY KEY (asset_id, resolution)
);

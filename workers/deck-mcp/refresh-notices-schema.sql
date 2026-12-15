CREATE TABLE IF NOT EXISTS mcp_refresh_notice_receipts (
  actor_id TEXT NOT NULL,
  release_id TEXT NOT NULL,
  returned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (actor_id, release_id)
);

-- Dedicated microsite database only; contains no Deck/client/OAuth data.
CREATE TABLE IF NOT EXISTS microsite_pages (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
  creator TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  revision TEXT NOT NULL, version TEXT NOT NULL, published INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS microsite_versions (
  id TEXT PRIMARY KEY, page_id TEXT NOT NULL, manifest TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS microsite_requests (
  actor TEXT NOT NULL, request_id TEXT NOT NULL, digest TEXT NOT NULL, result TEXT NOT NULL,
  PRIMARY KEY(actor, request_id)
);
CREATE TABLE IF NOT EXISTS microsite_audit (
  id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, page_id TEXT NOT NULL, occurred_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS microsite_guards (id TEXT PRIMARY KEY, ok INTEGER NOT NULL CHECK(ok=1));

CREATE TABLE IF NOT EXISTS microsite_drafts (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, slug TEXT NOT NULL,
 revision TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, page_id TEXT
);
CREATE TABLE IF NOT EXISTS microsite_draft_versions (
 id TEXT PRIMARY KEY, draft_id TEXT NOT NULL, files_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS microsite_draft_versions_page ON microsite_draft_versions(draft_id);
CREATE TABLE IF NOT EXISTS microsite_draft_tickets (
 hash TEXT PRIMARY KEY, draft_id TEXT NOT NULL, revision TEXT NOT NULL,
 channel TEXT NOT NULL, session_id TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS microsite_draft_ticket_expiry ON microsite_draft_tickets(expires_at);
CREATE INDEX IF NOT EXISTS microsite_draft_ticket_session ON microsite_draft_tickets(session_id);

-- Shared by the API and MCP Worker; never stores payloads, tokens or raw IPs.
CREATE TABLE IF NOT EXISTS integration_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  hits INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS integration_rate_limits_expiry ON integration_rate_limits(expires_at);
CREATE TABLE IF NOT EXISTS integration_events (
  id TEXT PRIMARY KEY,
  occurred_at TEXT NOT NULL,
  surface TEXT NOT NULL,
  operation TEXT NOT NULL,
  category TEXT NOT NULL,
  status INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS integration_events_time ON integration_events(occurred_at);

-- Dedicated microsite database only. Additive; preserves all draft source and published pages.
CREATE TABLE IF NOT EXISTS microsite_draft_trash (draft_id TEXT PRIMARY KEY, trashed_at TEXT NOT NULL, actor TEXT NOT NULL);

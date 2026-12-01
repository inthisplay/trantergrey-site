-- Apply only to the isolated microsite test data database.
CREATE TABLE IF NOT EXISTS poc_drafts (
 id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, slug TEXT NOT NULL,
 revision TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS poc_draft_versions (
 id TEXT PRIMARY KEY, draft_id TEXT NOT NULL, files_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS poc_draft_versions_page ON poc_draft_versions(draft_id);
CREATE TABLE IF NOT EXISTS poc_draft_tickets (
 hash TEXT PRIMARY KEY, draft_id TEXT NOT NULL, revision TEXT NOT NULL,
 channel TEXT NOT NULL, session_id TEXT NOT NULL, expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS poc_draft_ticket_expiry ON poc_draft_tickets(expires_at);
CREATE INDEX IF NOT EXISTS poc_draft_ticket_session ON poc_draft_tickets(session_id);

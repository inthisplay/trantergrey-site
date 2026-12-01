-- LOCAL PROOF ONLY. Not a production migration.
CREATE TABLE IF NOT EXISTS poc_pages (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
  creator TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  revision TEXT NOT NULL, version TEXT NOT NULL, published INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS poc_versions (
  id TEXT PRIMARY KEY, page_id TEXT NOT NULL, manifest TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS poc_requests (
  actor TEXT NOT NULL, request_id TEXT NOT NULL, digest TEXT NOT NULL, result TEXT NOT NULL,
  PRIMARY KEY(actor, request_id)
);
CREATE TABLE IF NOT EXISTS poc_audit (
  id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, page_id TEXT NOT NULL, occurred_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS poc_guards (id TEXT PRIMARY KEY, ok INTEGER NOT NULL CHECK(ok=1));

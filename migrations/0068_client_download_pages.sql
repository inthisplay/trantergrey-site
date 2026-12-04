CREATE TABLE client_download_pages (
 id TEXT PRIMARY KEY,
 client_id TEXT NOT NULL REFERENCES client_directory(id) ON DELETE CASCADE,
 share_token TEXT NOT NULL UNIQUE,
 title TEXT NOT NULL,
 message TEXT NOT NULL DEFAULT '',
 files_json TEXT NOT NULL,
 expires_at TEXT,
 disabled INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL,
 version TEXT NOT NULL
);
CREATE INDEX client_download_pages_client ON client_download_pages(client_id,created_at DESC,id);
-- Retain retry/audit evidence even after a workspace is deleted.
CREATE TABLE client_download_requests (
 actor_id TEXT NOT NULL,
 request_id TEXT NOT NULL,
 client_id TEXT NOT NULL,
 payload TEXT NOT NULL,
 page_id TEXT NOT NULL,
 operation_id TEXT NOT NULL UNIQUE,
 created_at TEXT NOT NULL,
 PRIMARY KEY(actor_id,request_id)
);

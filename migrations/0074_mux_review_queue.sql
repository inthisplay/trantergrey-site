-- Disabled until Dot explicitly chooses an activation cutoff. No backfill/triggers.
CREATE TABLE mux_review_policy (
 id TEXT PRIMARY KEY CHECK(id='ready-review'),
 activation_cutoff INTEGER, configured_by TEXT, configured_at INTEGER,
 request_id TEXT UNIQUE
);
INSERT INTO mux_review_policy(id) VALUES('ready-review');

CREATE TABLE mux_review_queue (
 asset_id TEXT PRIMARY KEY COLLATE BINARY,
 event_id TEXT NOT NULL,
 ready_at INTEGER NOT NULL, due_at INTEGER NOT NULL,
 next_attempt_at INTEGER NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','claimed','completed')),
 notification_id TEXT NOT NULL UNIQUE,
 notification_actor TEXT, notification_json TEXT,
 claim_token TEXT, claim_actor TEXT, lease_until INTEGER,
 attempts INTEGER NOT NULL DEFAULT 0,
 retry_reason TEXT,
 completed_at INTEGER, outcome TEXT, receipt_json TEXT,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 CHECK(due_at=ready_at+86400000),
 CHECK((notification_actor IS NULL)=(notification_json IS NULL))
);
CREATE INDEX mux_review_due ON mux_review_queue(state,next_attempt_at,asset_id);

-- Claim request receipts survive lease expiry; an ambiguous claim retry must not
-- silently acquire a new lease. Tokens are returned only to their owning actor.
CREATE TABLE mux_review_claims (
 asset_id TEXT NOT NULL REFERENCES mux_review_queue(asset_id),
 request_id TEXT NOT NULL, actor_id TEXT NOT NULL,
 token TEXT NOT NULL UNIQUE, lease_seconds INTEGER NOT NULL,
 lease_until INTEGER NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(asset_id,request_id)
);

CREATE TABLE mux_review_requests (
 asset_id TEXT NOT NULL REFERENCES mux_review_queue(asset_id),
 request_id TEXT NOT NULL, actor_id TEXT NOT NULL, operation TEXT NOT NULL,
 fingerprint TEXT NOT NULL, mutation_id TEXT NOT NULL UNIQUE,
 result_json TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(asset_id,request_id)
);

-- Immutable actor/request audit; no claim tokens or notification bodies here.
CREATE TABLE mux_review_audit (
 id TEXT PRIMARY KEY, asset_id TEXT, operation TEXT NOT NULL,
 actor_id TEXT NOT NULL, request_id TEXT NOT NULL, created_at INTEGER NOT NULL,
 UNIQUE(asset_id,operation,request_id)
);

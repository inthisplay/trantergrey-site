-- Dedicated microsite database only. Additive; preserves all draft source and published pages.
CREATE TABLE IF NOT EXISTS microsite_draft_trash (draft_id TEXT PRIMARY KEY, trashed_at TEXT NOT NULL, actor TEXT NOT NULL);

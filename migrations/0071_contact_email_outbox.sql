-- New submissions only: existing inquiries are not automatically emailed.
CREATE TABLE contact_email_outbox (
  inquiry_id TEXT PRIMARY KEY REFERENCES contact_inquiries(id),
  created_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  retry_at TEXT NOT NULL,
  lease_token TEXT,
  sent_at TEXT,
  provider_message_id TEXT
);
CREATE INDEX contact_email_pending ON contact_email_outbox(sent_at, retry_at);

-- Retain the original bearer link when assigning a compact canonical link.
ALTER TABLE client_download_pages ADD COLUMN legacy_share_token TEXT;
CREATE UNIQUE INDEX client_download_legacy_token ON client_download_pages(legacy_share_token) WHERE legacy_share_token IS NOT NULL;

-- Revisions fence off builds started before a local edit or Mux invalidation.
CREATE TABLE mux_catalog_control (
 id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0,
 refresh_token TEXT, refresh_until INTEGER NOT NULL DEFAULT 0,
 reconciled_at INTEGER NOT NULL DEFAULT 0
);
INSERT INTO mux_catalog_control(id) VALUES('library');
ALTER TABLE mux_library_browse_state ADD COLUMN revision INTEGER NOT NULL DEFAULT -1;
CREATE TABLE mux_asset_deletions (
 asset_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL
);
CREATE TRIGGER mux_asset_metadata_catalog_insert AFTER INSERT ON mux_asset_metadata
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_asset_metadata_catalog_update AFTER UPDATE ON mux_asset_metadata
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_asset_metadata_catalog_delete AFTER DELETE ON mux_asset_metadata
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_video_projects_catalog_insert AFTER INSERT ON mux_video_projects
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_video_projects_catalog_update AFTER UPDATE ON mux_video_projects
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_video_projects_catalog_delete AFTER DELETE ON mux_video_projects
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_video_collections_catalog_insert AFTER INSERT ON mux_video_collections
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_video_collections_catalog_update AFTER UPDATE ON mux_video_collections
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_video_collections_catalog_delete AFTER DELETE ON mux_video_collections
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_asset_deletions_catalog_insert AFTER INSERT ON mux_asset_deletions
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_asset_deletions_catalog_update AFTER UPDATE ON mux_asset_deletions
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_asset_deletions_catalog_delete AFTER DELETE ON mux_asset_deletions
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER client_directory_catalog_insert AFTER INSERT ON client_directory
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER client_directory_catalog_update AFTER UPDATE ON client_directory
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER client_directory_catalog_delete AFTER DELETE ON client_directory
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_snapshot_catalog_update AFTER UPDATE ON mux_library_snapshot_state
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_snapshot_catalog_insert AFTER INSERT ON mux_library_snapshot_state
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
END;
-- Upload status checks can add/update a known asset without rescanning Mux.
-- Writes to an unpublished generation must not invalidate their own build.
CREATE TRIGGER mux_active_asset_insert AFTER INSERT ON mux_library_assets
WHEN NEW.refresh_id=(SELECT refresh_id FROM mux_library_snapshot_state WHERE id='library')
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_active_asset_update AFTER UPDATE ON mux_library_assets
WHEN NEW.refresh_id=(SELECT refresh_id FROM mux_library_snapshot_state WHERE id='library')
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
-- Newly observed uploads/replacements can precede Mux's paginated listing.
CREATE TABLE mux_asset_observations(asset_id TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TRIGGER mux_observation_insert AFTER INSERT ON mux_asset_observations
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;
CREATE TRIGGER mux_observation_update AFTER UPDATE ON mux_asset_observations
WHEN NEW.value<>OLD.value
BEGIN
 UPDATE mux_catalog_control SET revision=revision+1 WHERE id='library';
 UPDATE mux_library_browse_state SET refreshed_at=NULL WHERE id='library';
END;

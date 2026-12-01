-- Every board input advances the revision in the same transaction as its write.
-- This includes imported data and mutations made through website, API and MCP.
CREATE TABLE deck_board_state (
 id TEXT PRIMARY KEY,
 revision INTEGER NOT NULL DEFAULT 0
);
INSERT INTO deck_board_state(id) VALUES('board');
CREATE TRIGGER production_columns_deck_revision_insert AFTER INSERT ON production_columns
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_columns_deck_revision_update AFTER UPDATE ON production_columns
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_columns_deck_revision_delete AFTER DELETE ON production_columns
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_column_overrides_deck_revision_insert AFTER INSERT ON production_column_overrides
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_column_overrides_deck_revision_update AFTER UPDATE ON production_column_overrides
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_column_overrides_deck_revision_delete AFTER DELETE ON production_column_overrides
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_cards_deck_revision_insert AFTER INSERT ON production_cards
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_cards_deck_revision_update AFTER UPDATE ON production_cards
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_cards_deck_revision_delete AFTER DELETE ON production_cards
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_card_overrides_deck_revision_insert AFTER INSERT ON production_card_overrides
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_card_overrides_deck_revision_update AFTER UPDATE ON production_card_overrides
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_card_overrides_deck_revision_delete AFTER DELETE ON production_card_overrides
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_card_signals_deck_revision_insert AFTER INSERT ON production_card_signals
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_card_signals_deck_revision_update AFTER UPDATE ON production_card_signals
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_card_signals_deck_revision_delete AFTER DELETE ON production_card_signals
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_comments_deck_revision_insert AFTER INSERT ON production_comments
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_comments_deck_revision_update AFTER UPDATE ON production_comments
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_comments_deck_revision_delete AFTER DELETE ON production_comments
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_local_comments_deck_revision_insert AFTER INSERT ON production_local_comments
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_local_comments_deck_revision_update AFTER UPDATE ON production_local_comments
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_local_comments_deck_revision_delete AFTER DELETE ON production_local_comments
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_gallery_deck_revision_insert AFTER INSERT ON production_gallery
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_gallery_deck_revision_update AFTER UPDATE ON production_gallery
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER production_gallery_deck_revision_delete AFTER DELETE ON production_gallery
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER client_directory_deck_revision_insert AFTER INSERT ON client_directory
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER client_directory_deck_revision_update AFTER UPDATE ON client_directory
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER client_directory_deck_revision_delete AFTER DELETE ON client_directory
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER admin_team_directory_deck_revision_insert AFTER INSERT ON admin_team_directory
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER admin_team_directory_deck_revision_update AFTER UPDATE ON admin_team_directory
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;
CREATE TRIGGER admin_team_directory_deck_revision_delete AFTER DELETE ON admin_team_directory
BEGIN
 UPDATE deck_board_state SET revision=revision+1 WHERE id='board';
END;

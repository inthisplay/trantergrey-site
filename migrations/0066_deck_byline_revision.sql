-- Attribution reads these sources too; invalidate atomically with their changes.
CREATE TRIGGER production_attachments_deck_revision_insert AFTER INSERT ON production_attachments
BEGIN UPDATE deck_board_state SET revision=revision+1 WHERE id='board'; END;
CREATE TRIGGER production_attachments_deck_revision_update AFTER UPDATE ON production_attachments
BEGIN UPDATE deck_board_state SET revision=revision+1 WHERE id='board'; END;
CREATE TRIGGER production_attachments_deck_revision_delete AFTER DELETE ON production_attachments
BEGIN UPDATE deck_board_state SET revision=revision+1 WHERE id='board'; END;
CREATE TRIGGER production_card_edit_log_deck_revision_insert AFTER INSERT ON production_card_edit_log
BEGIN UPDATE deck_board_state SET revision=revision+1 WHERE id='board'; END;
CREATE TRIGGER production_card_edit_log_deck_revision_update AFTER UPDATE ON production_card_edit_log
BEGIN UPDATE deck_board_state SET revision=revision+1 WHERE id='board'; END;
CREATE TRIGGER production_card_edit_log_deck_revision_delete AFTER DELETE ON production_card_edit_log
BEGIN UPDATE deck_board_state SET revision=revision+1 WHERE id='board'; END;

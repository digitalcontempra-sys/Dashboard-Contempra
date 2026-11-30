-- Production Board ETag, review fixes (spec 2026-11-30-production-board-areas-design.md).
--
-- 1. A card field save bumps the card's version without bumping data_version. The board's ETag
--    used the newest updated_at of the active cards, but updated_at is taken when the request
--    starts: a save that commits after a later one leaves the newest value unchanged and the board
--    would keep the old version (409 on the next save). A counter bumped by the save itself is
--    always monotonic. Only active cards can have their fields saved.
CREATE TABLE board_version (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  v INTEGER NOT NULL
);
INSERT INTO board_version (id, v) VALUES (1, 0);
CREATE TRIGGER board_version_cards_update AFTER UPDATE OF fields_json, version, updated_at ON cards
WHEN NEW.status = 'active'
BEGIN UPDATE board_version SET v = v + 1 WHERE id = 1; END;
DROP INDEX idx_cards_status_updated;

-- 2. The board (now an ETag'd polled view) shows team names: teams bump data_version too.
CREATE TRIGGER data_version_teams_insert AFTER INSERT ON teams BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_teams_update AFTER UPDATE ON teams BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_teams_delete AFTER DELETE ON teams BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;

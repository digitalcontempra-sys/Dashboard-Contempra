-- Docket note notices (spec 2026-12-16-sticky-notes-b-design.md): a note can sit on a docket that exists
-- only in the sheet, so card_notices.work_order no longer requires a virtual docket. Same columns, index and
-- data_version triggers as 0019; the Trash purge deletes a docket's notices itself.
CREATE TABLE card_notices_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  work_order TEXT NOT NULL,
  text TEXT NOT NULL,
  at TEXT NOT NULL,
  seen_at TEXT
);
INSERT INTO card_notices_new (id, user_id, work_order, text, at, seen_at) SELECT id, user_id, work_order, text, at, seen_at FROM card_notices;
DROP TABLE card_notices;
ALTER TABLE card_notices_new RENAME TO card_notices;
CREATE INDEX idx_card_notices_user ON card_notices (user_id, seen_at);
CREATE INDEX idx_card_notices_wo ON card_notices (work_order);

CREATE TRIGGER data_version_card_notices_insert AFTER INSERT ON card_notices BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_card_notices_update AFTER UPDATE ON card_notices BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_card_notices_delete AFTER DELETE ON card_notices BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;

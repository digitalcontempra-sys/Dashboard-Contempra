-- Now with (spec 2026-12-08-now-with-reassign-design.md): managers reassign or take back a card
-- from Edit Docket.

-- A taken-back card is finished ('done') and marked withdrawn. The status CHECK is not changed:
-- rebuilding cards would cascade-delete card_photos and card_seen.
ALTER TABLE cards ADD COLUMN withdrawn_at TEXT;
ALTER TABLE cards ADD COLUMN withdrawn_by INTEGER REFERENCES users (id);

-- card_events gets the new actions (SQLite cannot change a CHECK in place; nothing references it).
CREATE TABLE card_events_new (
  id INTEGER PRIMARY KEY,
  card_id INTEGER NOT NULL,
  role_id TEXT NOT NULL,
  work_order TEXT NOT NULL REFERENCES virtual_dockets (work_order) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('activated', 'claimed', 'field', 'continued', 'sent_back', 'completed', 'removed',
    'done', 'proof_sent', 'sample_sent', 'approved', 'closed', 'restored', 'reassigned', 'taken_back')),
  detail_json TEXT NOT NULL DEFAULT '{}',
  user_id INTEGER REFERENCES users (id),
  at TEXT NOT NULL
);
INSERT INTO card_events_new (id, card_id, role_id, work_order, action, detail_json, user_id, at)
  SELECT id, card_id, role_id, work_order, action, detail_json, user_id, at FROM card_events;
DROP TABLE card_events;
ALTER TABLE card_events_new RENAME TO card_events;
CREATE INDEX idx_card_events_wo ON card_events (work_order, at);
CREATE INDEX idx_card_events_card ON card_events (card_id);

-- "#<WO> was reassigned to <name>": shown to whoever lost the card, until they press Got it.
CREATE TABLE card_notices (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  work_order TEXT NOT NULL REFERENCES virtual_dockets (work_order) ON DELETE CASCADE,
  text TEXT NOT NULL,
  at TEXT NOT NULL,
  seen_at TEXT
);
CREATE INDEX idx_card_notices_user ON card_notices (user_id, seen_at);

-- The alerts summary is a polled ETag route: notices bump data_version.
CREATE TRIGGER data_version_card_notices_insert AFTER INSERT ON card_notices BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_card_notices_update AFTER UPDATE ON card_notices BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_card_notices_delete AFTER DELETE ON card_notices BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;

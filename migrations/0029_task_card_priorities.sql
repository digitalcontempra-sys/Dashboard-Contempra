-- Task Cards get Priority and Low Priority. SQLite cannot change a CHECK, so the table is rebuilt
-- with the same columns, indexes and triggers (nothing references task_cards).
CREATE TABLE task_cards_new (
  id INTEGER PRIMARY KEY,
  from_user INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  to_user INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  note TEXT NOT NULL,
  due_kind TEXT NOT NULL DEFAULT 'none' CHECK (due_kind IN ('none', 'low_priority', 'priority', 'rush', 'today', 'date')),
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done')),
  created_at TEXT NOT NULL,
  seen_at TEXT,
  done_at TEXT,
  done_seen_at TEXT,
  work_order TEXT,
  edited_at TEXT,
  schedule_id INTEGER REFERENCES scheduled_tasks (id) ON DELETE SET NULL
);
INSERT INTO task_cards_new (id, from_user, to_user, note, due_kind, due_date, status, created_at, seen_at, done_at, done_seen_at, work_order, edited_at, schedule_id)
  SELECT id, from_user, to_user, note, due_kind, due_date, status, created_at, seen_at, done_at, done_seen_at, work_order, edited_at, schedule_id FROM task_cards;
DROP TABLE task_cards;
ALTER TABLE task_cards_new RENAME TO task_cards;
CREATE INDEX idx_task_cards_to ON task_cards (to_user, status);
CREATE INDEX idx_task_cards_from ON task_cards (from_user, created_at);
CREATE INDEX idx_task_cards_docket ON task_cards (to_user, work_order, status) WHERE work_order IS NOT NULL;
CREATE INDEX idx_task_cards_wo_status ON task_cards (work_order, status) WHERE work_order IS NOT NULL;
CREATE INDEX idx_task_cards_schedule ON task_cards (schedule_id, due_date) WHERE schedule_id IS NOT NULL;
CREATE TRIGGER data_version_task_cards_insert AFTER INSERT ON task_cards BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_task_cards_update AFTER UPDATE ON task_cards BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_task_cards_delete AFTER DELETE ON task_cards BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;

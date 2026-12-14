-- Scheduled tasks (spec 2026-12-14-scheduled-tasks-design.md): Task Cards that repeat by themselves.
-- The 5-minute cron creates one Task Card per recipient on each day the schedule applies.
CREATE TABLE scheduled_tasks (
  id INTEGER PRIMARY KEY,
  created_by INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  to_user_ids TEXT NOT NULL,            -- JSON array of user ids
  note TEXT NOT NULL,
  repeat TEXT NOT NULL CHECK (repeat IN ('weekday', 'weekly', 'monthly')),
  starts_on TEXT NOT NULL,              -- YYYY-MM-DD (Winnipeg); also gives the weekly / monthly day
  ends_on TEXT,                         -- YYYY-MM-DD or NULL
  time TEXT NOT NULL DEFAULT '07:00',   -- HH:MM Winnipeg
  last_date TEXT,                       -- last Winnipeg day the cron handled (cards made, or not a day it applies)
  paused_at TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- The cron reads only live, unpaused schedules not handled today: ~0 rows once the day is done.
CREATE INDEX idx_scheduled_tasks_due ON scheduled_tasks (last_date) WHERE deleted_at IS NULL AND paused_at IS NULL;
CREATE INDEX idx_scheduled_tasks_creator ON scheduled_tasks (created_by) WHERE deleted_at IS NULL;

-- Each generated card points to its schedule (its history and its "Repeats" tag).
ALTER TABLE task_cards ADD COLUMN schedule_id INTEGER REFERENCES scheduled_tasks (id) ON DELETE SET NULL;
CREATE INDEX idx_task_cards_schedule ON task_cards (schedule_id, due_date) WHERE schedule_id IS NOT NULL;

-- Polled views read task cards with their schedule's label: user edits bump data_version (the cron's
-- daily last_date stamp does not; the cards it inserts already do).
CREATE TRIGGER data_version_scheduled_tasks_insert AFTER INSERT ON scheduled_tasks BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_scheduled_tasks_update AFTER UPDATE OF to_user_ids, note, repeat, starts_on, ends_on, time, paused_at, deleted_at ON scheduled_tasks
BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_scheduled_tasks_delete AFTER DELETE ON scheduled_tasks BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;

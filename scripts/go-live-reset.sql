-- Go-live reset: deletes every docket, card and note made while testing on the sheet
-- "Workorder Books TEST", and the sheet-tied state, so the real "Workorder Books" starts clean.
--
-- KEEPS: users, roles, user_roles, user_codes (Initials), teams, team_members, sessions,
-- login_attempts, oauth_states, the Google connection (email + encrypted refresh token, status,
-- legacy Drive folder), app_settings drive_dockets_folder / drive_photos_folder, d1_migrations.
--
-- IRREVERSIBLE. Before running it on production:
--   npx wrangler d1 time-travel info dashboard-contempra          (note the bookmark)
--   node scripts/go-live-reset-r2.mjs collect <keys.json>          (R2 keys come from these rows)
-- Then:
--   npx wrangler d1 execute dashboard-contempra --remote --file scripts/go-live-reset.sql
--   node scripts/go-live-reset-r2.mjs delete <keys.json>
-- Publish migration 0021 before the first sync of the real sheet (its batched writes need it). Safe to run again. Tested by test/worker/goLiveReset.test.ts (schema must come back identical).

-- 1. Sheet mirror. dockets has ~12k rows, five indexes and per-row triggers: a DELETE would write
--    ~8 rows per docket (~95k, the free plan allows 100k a day). Dropping the table writes none.
--    It comes back exactly as migrations 0001 / 0015 / 0016 / 0021 left it (the test compares
--    sqlite_master): table, indexes, triggers. Keep this in step with any new migration on dockets.
DELETE FROM sync_blocks;
DROP TABLE IF EXISTS dockets;
CREATE TABLE dockets (
  work_order TEXT PRIMARY KEY,
  sheet_row INTEGER NOT NULL,
  date_iso TEXT,
  date_raw TEXT,
  due_iso TEXT,
  due_raw TEXT,
  due_rush INTEGER NOT NULL DEFAULT 0,
  comp INTEGER NOT NULL,
  hold INTEGER NOT NULL,
  seq TEXT,
  customer TEXT,
  project TEXT,
  address TEXT,
  account_manager TEXT,
  role_note TEXT,
  inv INTEGER NOT NULL,
  inv_date_raw TEXT,
  quote_po TEXT,
  notes TEXT,
  link TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'on_hold', 'completed', 'cancelled')),
  billing TEXT NOT NULL CHECK (billing IN ('billed', 'no_charge', 'not_billed', 'cancelled')),
  row_hash TEXT NOT NULL,
  synced_at TEXT NOT NULL
);
CREATE INDEX idx_dockets_billing ON dockets (billing);
CREATE INDEX idx_dockets_status_cover ON dockets (status, due_iso, due_rush, date_iso, work_order);
CREATE INDEX idx_dockets_status_date ON dockets (status, date_iso, CAST(work_order AS INTEGER), work_order, due_iso, due_rush);
CREATE INDEX idx_dockets_am_cover ON dockets (account_manager, status, date_iso, CAST(work_order AS INTEGER), work_order, due_iso, due_rush);
CREATE INDEX idx_dockets_wo_num ON dockets (CAST(work_order AS INTEGER));
CREATE TRIGGER dockets_delete_forgets_blocks AFTER DELETE ON dockets BEGIN
  DELETE FROM sync_blocks;
END;
CREATE TRIGGER data_version_dockets_delete AFTER DELETE ON dockets BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER dockets_insert_forgets_block AFTER INSERT ON dockets BEGIN
  DELETE FROM sync_blocks
  WHERE NEW.work_order GLOB '*[^0-9]*' OR NEW.work_order = ''
     OR block = CAST(NEW.work_order AS INTEGER) / 50;
END;
CREATE TRIGGER dockets_update_forgets_block AFTER UPDATE ON dockets BEGIN
  DELETE FROM sync_blocks
  WHERE NEW.work_order GLOB '*[^0-9]*' OR NEW.work_order = ''
     OR block = CAST(NEW.work_order AS INTEGER) / 50;
END;
CREATE TRIGGER data_version_dockets_insert AFTER INSERT ON dockets
WHEN NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'sync_batch')
BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_dockets_update AFTER UPDATE ON dockets
WHEN NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'sync_batch')
BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
DELETE FROM review_items;

-- 2. Cards and everything that hangs from them (children first; FKs to cards / virtual_dockets).
DELETE FROM card_seen;
DELETE FROM card_photos;
DELETE FROM card_notices;
DELETE FROM card_events;
DELETE FROM card_sheet_queue;
DELETE FROM cards;

-- 3. Virtual dockets (form, labour fills, PDF keys, Drive file ids and copy queue live in the row).
DELETE FROM job_steps;
DELETE FROM docket_jobs;
DELETE FROM docket_photo_folders;
DELETE FROM virtual_dockets;
DELETE FROM locks;

-- 4. Task cards (and docket notes), My List.
DELETE FROM task_cards;
DELETE FROM docket_follows;

-- 5. Sheet-tied settings. Set up production columns writes production_columns, status_column and notes_column
--    again on the real sheet; account_managers is a cache of the mirror. Drive folders stay.
DELETE FROM app_settings WHERE key IN ('production_columns', 'status_column', 'notes_column', 'account_managers', 'sync_batch');

-- 6. Forget the TEST sheet (the cron would copy it back within 5 minutes). Account, token and
--    status stay: Admin -> Google connection asks only for the real sheet URL.
UPDATE google_connection SET sheet_id = NULL, sheet_gid = NULL WHERE id = 1;

-- 7. Sync starts from scratch.
UPDATE sync_state SET last_run_at = NULL, last_success_at = NULL, last_error = NULL,
  rows_seen = 0, rows_changed = 0, rows_deleted = 0, page_cursor = NULL, last_full_at = NULL
  WHERE id = 1;

-- 8. Move the polling counters forward (never back: browsers hold ETags of old values).
UPDATE data_version SET v = v + 1 WHERE id = 1;
UPDATE board_version SET v = v + 1 WHERE id = 1;

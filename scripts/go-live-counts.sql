-- Row counts of every app table (go-live reset: before / after). Read-only.
-- npx wrangler d1 execute dashboard-contempra --remote --file scripts/go-live-counts.sql
-- (One row with one column per table: D1 rejects a long UNION ALL.)
SELECT
  (SELECT count(*) FROM dockets) AS dockets,
  (SELECT count(*) FROM review_items) AS review_items,
  (SELECT count(*) FROM sync_blocks) AS sync_blocks,
  (SELECT count(*) FROM sync_state) AS sync_state,
  (SELECT count(*) FROM virtual_dockets) AS virtual_dockets,
  (SELECT count(*) FROM docket_jobs) AS docket_jobs,
  (SELECT count(*) FROM job_steps) AS job_steps,
  (SELECT count(*) FROM cards) AS cards,
  (SELECT count(*) FROM card_events) AS card_events,
  (SELECT count(*) FROM card_seen) AS card_seen,
  (SELECT count(*) FROM card_photos) AS card_photos,
  (SELECT count(*) FROM card_sheet_queue) AS card_sheet_queue,
  (SELECT count(*) FROM card_notices) AS card_notices,
  (SELECT count(*) FROM docket_photo_folders) AS docket_photo_folders,
  (SELECT count(*) FROM docket_follows) AS docket_follows,
  (SELECT count(*) FROM task_cards) AS task_cards,
  (SELECT count(*) FROM locks) AS locks,
  (SELECT count(*) FROM app_settings) AS app_settings,
  (SELECT count(*) FROM users) AS users,
  (SELECT count(*) FROM roles) AS roles,
  (SELECT count(*) FROM user_roles) AS user_roles,
  (SELECT count(*) FROM user_codes) AS user_codes,
  (SELECT count(*) FROM teams) AS teams,
  (SELECT count(*) FROM team_members) AS team_members,
  (SELECT count(*) FROM sessions) AS sessions,
  (SELECT count(*) FROM login_attempts) AS login_attempts,
  (SELECT count(*) FROM oauth_states) AS oauth_states,
  (SELECT count(*) FROM google_connection) AS google_connection,
  (SELECT v FROM data_version WHERE id = 1) AS data_version,
  (SELECT v FROM board_version WHERE id = 1) AS board_version;

-- Which settings exist (values of Drive folders kept; sheet-tied ones shown only as present).
SELECT key, CASE WHEN key LIKE 'drive_%' THEN value ELSE length(value) || ' chars' END AS value FROM app_settings ORDER BY key;

-- Google connection without the token.
SELECT email, status, sheet_id, sheet_gid, drive_folder_id IS NOT NULL AS has_legacy_drive_folder,
       length(refresh_token_enc) > 0 AS has_token FROM google_connection;

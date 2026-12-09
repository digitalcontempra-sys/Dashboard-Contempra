-- D1 free plan: 100k rows written a day. A sync writes hundreds of dockets in one batch (the first
-- load of a sheet ~12k); bumping data_version once per docket added one written row each. While the
-- app_settings key 'sync_batch' exists (only inside a sync's own atomic batch, which bumps
-- data_version once at its end), the docket insert/update triggers skip the bump. Every other write
-- to dockets still bumps it per row.
DROP TRIGGER data_version_dockets_insert;
DROP TRIGGER data_version_dockets_update;
CREATE TRIGGER data_version_dockets_insert AFTER INSERT ON dockets
WHEN NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'sync_batch')
BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;
CREATE TRIGGER data_version_dockets_update AFTER UPDATE ON dockets
WHEN NOT EXISTS (SELECT 1 FROM app_settings WHERE key = 'sync_batch')
BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;

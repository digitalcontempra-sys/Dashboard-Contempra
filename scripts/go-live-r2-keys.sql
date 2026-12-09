-- R2 objects of the test data (go-live reset). Run BEFORE scripts/go-live-reset.sql: the keys come from its rows.
SELECT pdf_key AS key FROM virtual_dockets WHERE pdf_key IS NOT NULL UNION SELECT 'dockets/' || work_order || '.pdf' FROM virtual_dockets UNION SELECT 'photo-thumbs/' || id || '.jpg' FROM card_photos ORDER BY key;

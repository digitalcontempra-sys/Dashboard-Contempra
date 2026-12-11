-- Shared docket sticky notes (spec 2026-12-09-docket-sticky-notes-design.md).
-- A Task Card can be edited by its creator while it is open.
ALTER TABLE task_cards ADD COLUMN edited_at TEXT;
-- Every note of one docket (any author, open or done) without a scan: detail list, tile count, sheet cell.
CREATE INDEX idx_task_cards_wo_status ON task_cards (work_order, status) WHERE work_order IS NOT NULL;
-- task_cards already bumps data_version on insert/update/delete (0015): edits and Done refresh the dashboard ETag.

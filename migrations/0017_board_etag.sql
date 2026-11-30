-- Production Board ETag (spec 2026-11-30-production-board-areas-design.md): a card field save bumps
-- the card's version and updated_at but not data_version, so the board's ETag also carries the
-- newest updated_at of the active cards. This index answers it with one entry instead of a walk.
CREATE INDEX idx_cards_status_updated ON cards (status, updated_at);

-- Card DTOs read every card of the board's dockets (a job's earlier and next steps): covered by
-- this index instead of one table row each. It starts with work_order, so it replaces idx_cards_wo.
CREATE INDEX idx_cards_wo_job ON cards (work_order, job_sort, step, role_id);
DROP INDEX idx_cards_wo;

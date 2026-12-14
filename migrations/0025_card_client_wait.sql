-- Proof sent / Sample sent keep the card with whoever has it, waiting for the client
-- ('proof' | 'sample'; NULL = not waiting). The creator's card is no longer involved.
ALTER TABLE cards ADD COLUMN waiting_client TEXT;

-- Tiles show the wait and the designer's file name: both bump data_version (same trigger as 0015 plus these).
DROP TRIGGER data_version_cards_update;
CREATE TRIGGER data_version_cards_update AFTER UPDATE ON cards
WHEN OLD.work_order IS NOT NEW.work_order
  OR OLD.job_sort IS NOT NEW.job_sort
  OR OLD.job_name IS NOT NEW.job_name
  OR OLD.step IS NOT NEW.step
  OR OLD.role_id IS NOT NEW.role_id
  OR OLD.assignee_ids IS NOT NEW.assignee_ids
  OR OLD.status IS NOT NEW.status
  OR OLD.claimed_by IS NOT NEW.claimed_by
  OR OLD.returned_reason IS NOT NEW.returned_reason
  OR OLD.returned_by IS NOT NEW.returned_by
  OR OLD.activated_at IS NOT NEW.activated_at
  OR OLD.done_at IS NOT NEW.done_at
  OR OLD.done_by IS NOT NEW.done_by
  OR OLD.instruction IS NOT NEW.instruction
  OR OLD.from_user_id IS NOT NEW.from_user_id
  OR OLD.from_card_id IS NOT NEW.from_card_id
  OR OLD.stage IS NOT NEW.stage
  OR OLD.handoff IS NOT NEW.handoff
  OR OLD.team_id IS NOT NEW.team_id
  OR OLD.waiting_client IS NOT NEW.waiting_client
  OR json_extract(OLD.fields_json, '$.vendorPickup') IS NOT json_extract(NEW.fields_json, '$.vendorPickup')
  OR json_extract(OLD.fields_json, '$.packaged') IS NOT json_extract(NEW.fields_json, '$.packaged')
  OR (NEW.role_id = 'designer' AND json_extract(OLD.fields_json, '$.file') IS NOT json_extract(NEW.fields_json, '$.file'))
BEGIN UPDATE data_version SET v = v + 1 WHERE id = 1; END;

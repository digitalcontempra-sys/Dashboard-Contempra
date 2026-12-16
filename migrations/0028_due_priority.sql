-- Priorities in Due Date (column B): dockets.due_rush now keeps a level.
-- 0 nothing, 1 Rush (also the old ASAP / NOW), 2 Priority, 3 Low Priority. Close to dueLevel() in src/shared/rules.ts (whole word, then a space or the end); the sync applies the exact rule on the next change.
UPDATE dockets SET due_rush = 3
  WHERE due_iso IS NULL AND due_rush != 3 AND (lower(trim(due_raw)) = 'low priority' OR lower(trim(due_raw)) LIKE 'low priority %');
UPDATE dockets SET due_rush = 2
  WHERE due_iso IS NULL AND due_rush != 2 AND (lower(trim(due_raw)) = 'priority' OR lower(trim(due_raw)) LIKE 'priority %');
UPDATE dockets SET due_rush = 1
  WHERE due_rush != 1 AND (lower(trim(due_raw)) IN ('rush', 'asap', 'now')
    OR lower(trim(due_raw)) LIKE 'rush %' OR lower(trim(due_raw)) LIKE 'asap %' OR lower(trim(due_raw)) LIKE 'now %');

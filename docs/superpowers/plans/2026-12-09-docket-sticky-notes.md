# Plan: shared docket sticky notes + Sticky Notes sheet column (L)

Spec: `docs/superpowers/specs/2026-12-09-docket-sticky-notes-design.md`. Branch `feature/docket-sticky-notes`.
TDD for every task: failing test first, then code, then the whole suite. One commit per task.

## 1. Migration 0022
- `migrations/0022_docket_sticky_notes.sql`: `task_cards.edited_at TEXT`; index
  `idx_task_cards_wo_status ON task_cards (work_order, status) WHERE work_order IS NOT NULL`.
- `task_cards` already has the three `data_version` triggers (0015): nothing more needed.
- Test: `test/worker/schema.test.ts` (column + index exist); `goLiveReset.test.ts` keeps passing.

## 2. Layout: a list of inserted columns (`src/worker/sheet/layout.ts`)
- `Layout = readonly InsertedKey[]` in physical order after K: `[]`, `["STATUS"]` (v5–v7),
  `["STICKY_NOTES", "STATUS"]` (v8). Inserted column i sits at index 11 + i; logical L… shift by length.
- `physicalRange(a1, layout)` returns `{ range, drop, width }` (rows of a range spanning K|L lose `width`
  columns at `drop`); `physicalCells(cells, layout)` maps `STATUS` / `STICKY_NOTES` to their physical column
  or drops them. `true` / `false` still accepted (= `["STATUS"]` / `[]`).
- `sheetLayout(db)`: settings `status_column` and `notes_column` (= connected sheet id), one query.
  `markNotesColumn(db)`. `statusColumnOn` stays.
- Gateway: `insertStatusColumn()` → `insertColumn(index, header)` (real + fake), one request each.
- Tests: `statusColumn.test.ts` (two inserted columns: reads, writes, ranges crossing L/M).

## 3. Sticky Notes cell + queue + set up v8
- Pure `stickyNotesCell(notes)` in `src/shared/stickyNotes.ts`: open first (newest first), then done
  (latest Done first); `JB: text` / `✓ JB: text`; code = author's main code, else first name; newlines → spaces.
- `flushCardSheet` writes `STICKY_NOTES` always; a docket without cards that is not a New Order gets only
  that cell (its Q–AD are never touched).
- `queueCardSheet` + `flushCardSheet` (in `waitUntil`) after creating, editing, Done or deleting a docket note.
- `PRODUCTION_COLUMNS_VERSION = "v8"`. Set up: inserts STATUS if missing, then Sticky Notes at L if missing
  (v7 sheet: only L), marks both settings, queues every docket with cards **or notes**.
- `productionColumnsReady` / `boardStamp` need both columns. `go-live-reset.sql` also clears `notes_column`.
- Tests: `stickyNotes.test.ts` (shared), new `test/worker/stickyNotes.test.ts` (fresh setup, v7 → v8 upgrade,
  flush text, docket without cards).

## 4. Task card API
- `GET /api/task-cards?workOrder=`: every note of the docket (open + done, any author; Admin/Manager only),
  open newest first then done latest first.
- Docket notes: Done / Delete / Edit only by `from_user`, 403 `This note is not yours.`
- `PUT /api/task-cards/:id` `{ note, dueKind, dueDate }`: creator only (403), open only (409
  `Only open tasks can be edited.`), same validation as POST; to someone else → `seen_at = NULL`; sets `edited_at`.
- DTO: `editedAt`. Docket list/detail: `openNotes` (all authors) replaces `myOpenNotes`.
- Tests: `taskCards.test.ts`, `myList.test.ts`.

## 5. Web
- Tokens `--note-done-bg/-ink` (light + dark), AA contrast test.
- `DocketNotes`: "Notes" section with every note (author · date · due), done ones gray-green with
  `Done · <name> · <date>`; Edit / Done / Delete only for the author. Tile count = `openNotes`.
- `NewTaskCardDialog` with `edit` prop: title `Edit Task Card`, prefilled, `Save` → PUT.
- `Edit` in TaskView (open task I created) and Sent by me (open). `Edited` tag on tile / view / note.
- Tests: `test/web/` (docket notes, edit dialog). Preview at 375 px.

## 6. Docs + review
- CLAUDE.md sections 2, 5 (layout v8 table), 4 directory map (0022), 12; test count.
- Fresh reviewer on the whole branch; fix what matters.

# Plan: Now with (reassign, take back, send to someone else)

Spec: `docs/superpowers/specs/2026-12-08-now-with-reassign-design.md`. TDD in every task; whole suite green before each commit.

1. **Pure rules** (`src/shared/handoff.ts`, `test/shared/handoff.test.ts`): `reassignOptions(people, teams, roleId, current)` (people in the area, General = no home areas; teams of the area; minus the current holder). `holderLabel` / `holderState` shared by the sheet and the Now with list.
2. **Migration 0019** (`migrations/0019_now_with.sql`): `cards.withdrawn_at`, `cards.withdrawn_by`; rebuild `card_events` with actions `reassigned`, `taken_back`; table `card_notices` + index + 3 data_version triggers. Schema test.
3. **Worker actions** (`src/worker/cards/nowWith.ts`, `test/worker/nowWith.test.ts`): `listNowWith`, `reassignCard`, `takeBackCard`, `sendMore`. Permissions (403 Staff), 409 stale version, 400 wrong area / same person / creator card, notices, events. Routes in `routes/cards.ts`.
4. **Sheet + history**: `trackingText` lines (`reassigned to`, `took back from`), `describe` lines, Production tab `Taken back`, area cell `Taken back`, K/STATUS (tests in `test/worker/nowWith.test.ts` with the fake sheet). Restore clears `withdrawn_*`.
5. **Alerts**: summary `notices` + `newCount`; `POST /api/card-notices/seen`; My Cards banner (`test/web/myCards.test.tsx`).
6. **Web panel** (`src/web/docket/NowWith.tsx`, `test/web/nowWith.test.tsx`): list, Reassign dialog with search, Take back confirm, Send to someone else (HandoffPicker), errors (409 text), refresh after each action. Docket Production tab shows `Taken back`.
7. Docs: CLAUDE.md (routes, migration 0019, test count). Typecheck, suite, preview 1440/375. Fresh reviewer. Ask "¿Hago merge a main y publico?".

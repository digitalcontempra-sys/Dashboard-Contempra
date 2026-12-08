# Plan: Labour autofill

Spec: `docs/superpowers/specs/2026-12-08-labour-autofill-design.md`

1. **Pure rules** (`src/shared/labour.ts`, test `test/shared/labour.test.ts`): `isEmptyLabourRow`, `nextEmptyLabourRow`, `labourWork`, `firstName`, `mergeLabourFills`.
2. **Migration** `0020_labour_fills.sql`: `virtual_dockets.labour_fills TEXT NOT NULL DEFAULT '[]'`; apply locally.
3. **Worker autofill** (`src/worker/cards/labour.ts`, used by `continueTo` / `finishCard`; test `test/worker/labourAutofill.test.ts`): each move fills or not, never overwrites manual rows, full table → `Labour table full` in History, team card → member who took it, sheet-born docket → nothing, version bump marks the PDF stale.
4. **Worker save merge** (`updateDocket`): stale version with only fills in between → merge; human change → 409; guarded final write. DTO gets `labourFills`.
5. **Web**: Restore draft merges fills and takes the current version (test in `docketEditor.test.tsx`); stale stored PDF → Download / View PDF uploads the fresh render (editors).
6. Suite, typecheck, preview 1440 / 375, CLAUDE.md, fresh review.

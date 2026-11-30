# Plan: Non Billed Jobs table + Export to Excel

Spec: `docs/superpowers/specs/2026-11-30-non-billed-table-design.md`. Branch `feature/non-billed-table`. TDD: each step starts with a failing test.

1. **Worker.** `listNonBilled` returns every filtered row plus `counts` for both tabs; items carry `quotePo`. Route wrapped in `cachedJson` (extra: Winnipeg date). Tests in `test/worker/dockets.test.ts`; keep `rowsRead` green.
2. **Shared rules** `src/shared/nonBilledTable.ts`: `sortRows`, `nextSort`, `DEFAULT_SORT`, `pageCount`, `pageItems`, `pageRange`, `headerCheck`, `toggleAll`, `rowsToExport`, `exportFileName`, `statusLabel`. Tests in `test/shared/nonBilledTable.test.ts`.
3. **Pill tokens** `--pill-{ok,hold,open}-{bg,ink}` in `index.css` (light + dark) with a contrast test.
4. **Export** `src/web/billing/exportXlsx.ts` (lazy `import("exceljs")`, `saveBlob`) and `src/web/download.ts`. Tested through the page with `exceljs` and `download` mocked.
5. **Page** `src/web/pages/NonBilled.tsx` + `src/web/billing/NonBilledTable.tsx`: table, sort headers, selection, pagination, export button, phone columns. Tests in `test/web/nonBilled.test.tsx`.
6. Full suite, typecheck, build; preview at 1440 and 375 px, light and dark; click Export in the preview.
7. Docs: CLAUDE.md (Non Billed bullet, test count). Fresh reviewer over the branch; fix what matters.

# Plan: Production Board por áreas

Spec: `docs/superpowers/specs/2026-11-30-production-board-areas-design.md`. TDD en cada paso; suite verde antes de cada commit.

1. **Reglas puras** `src/shared/boardAreas.ts` (+ `test/shared/boardAreas.test.ts`):
   - `cardUrgency(card, todayIso)`: `rush_today | overdue | dated | none`.
   - `sortAreaCards(cards, todayIso)`: Rush/Today, Overdue, Due Date asc, sin fecha; empate `activatedAt`, WO.
   - `summarizeArea(roleId, cards, names, todayIso, now)`: total, rushToday, overdue, waiting, inProgress, sentBack, oldest {days, workOrder}, people.
   - `oldestLabel`, `peopleLabel` (máx. 5 + `+N`).
2. **Color General**: `--area-general` / `--area-general-ink` (claro y oscuro), `AREA_TOKEN.general`; `areaContrast.test.ts` cubre General.
3. **Worker**: `test/worker/rowsRead.test.ts` mide el board completo (sin `area`) en el seed de producción: `EXPLAIN QUERY PLAN` sin `SCAN cards` / `SCAN dockets`; índice si hace falta.
4. **AreaMenu seleccionable**: props `selected`, `onSelect`, `storageKey`, `withGeneral`, `listClassName`; botón All areas; en modo link (Main Dashboard) nada cambia.
5. **ProductionBoard**: URL `?area=` como fuente; dropdown + menú + tarjetas; vista All areas (`AreaSummaryCard`), vista de área (`CARD_GRID` + orden), vacío, esqueleto; quitar `BoardScrollbar` y el resaltado; `.board-head` en `index.css`.
6. **Tests web** (`test/web/productionBoard.test.tsx`): resumen por área, partes en cero omitidas, General gris al final, elegir área desde tarjeta / menú / dropdown / URL, All areas, orden, vacío, esqueleto, búsqueda afecta conteos, menú plegado en teléfono.
7. Suite, typecheck, build; preview 1440 / 1024 / 375, claro y oscuro; actualizar CLAUDE.md; revisor fresco.

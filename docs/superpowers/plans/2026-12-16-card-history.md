# Card history (delivery C): plan

Spec: `docs/superpowers/specs/2026-12-16-card-history-design.md`.

1. Worker test `test/worker/cardHistory.test.ts` (whole docket, no `field`, `thisCard`, 404 for a Staff who cannot open the card).
2. `docketHistory(env, wo, { cardId })` + `cardHistory` in `src/worker/cards/read.ts`; route `GET /api/cards/:id/history`; `CardEventDTO.thisCard?`.
3. Web test `test/web/cardHistory.test.tsx` (closed, no request until tapped, rows, red Send back, `This card`).
4. `src/web/cards/CardHistory.tsx` at the end of the `CardView` body; `eventTime` shared from `DocketHistory`.
5. Suite, typecheck, 375 px check, CLAUDE.md.

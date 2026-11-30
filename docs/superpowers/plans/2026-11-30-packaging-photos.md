# Plan: fotos en Finishing / Packaging

Spec: `docs/superpowers/specs/2026-11-30-packaging-photos-design.md`.

1. Shared (TDD): `CARD_FIELDS.finishing` gets `photos` right after `leftAt`; blocker test stays green; `photos` never blocks.
2. Worker (TDD):
   - Finishing staff upload photos on their card (200), Continue/Done return 400 without `leftAt`.
   - `src/worker/cards/packed.ts` `packedAt(db, wo)`; `packed` in `getVirtualDocket` and `GET /api/dockets/:wo`.
   - `GET /api/virtual-dockets/:wo/photos/:photoId/thumb`.
   - History: `leftAt` value in the field event; photo add/remove logs a `field` event with the count.
3. Web (TDD): Photos field in the Finishing card; Read Docket "Packed at" group with thumbnails; docket detail "Packed at" section.
4. Suite, typecheck, preview 1440/375, CLAUDE.md, fresh reviewer.

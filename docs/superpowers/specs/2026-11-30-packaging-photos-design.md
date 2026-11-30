# Fotos en Finishing / Packaging: diseño

Fecha: 2026-11-30. Rama `feature/packaging-photos`.

## Objetivo

Quien recoja un trabajo empacado ve dónde quedó: el texto de "I left this job at…" y fotos.

## Lo que ya existía (no cambia)

- Campo `leftAt` "I left this job at… ★" (texto, celda Y vía `fieldsSummary`/Production tab). `continueBlocker` ya lo exige para Continue y Done (`Fill in "I left this job at…" to continue`), servidor y UI con el mismo mensaje. Kind, Trimmed, Mounted, Ready for vendor pickup y Packaged no cambian.
- Las rutas de fotos (`/api/cards/:id/photos`) no filtran por rol: cualquier card que la persona pueda mover (`canAct`) acepta fotos. Staff de Finishing ya puede subir en sus cards.

## Cambios

1. **Card Finishing:** campo `photos` (kind `photos`, opcional) justo debajo de `leftAt`. Mismo `PhotoField`, resize, carpeta Drive del docket, miniaturas R2, AD "Photos (n)". Nombre del archivo: `<WO> Finishing / Packaging <fecha>.jpg` (regla actual: `AREA_LABEL`). Layout v7 sin cambios.
2. **"Packed at"** (`packed: PackedDTO[]` en `VirtualDocketDTO` y en el detalle `/api/dockets/:wo`): una entrada por card de Finishing con `leftAt` o fotos, la más reciente primero: `leftAt`, quién (`done_by`, si no `claimed_by`), cuándo (`done_at`, si no `updated_at`), fotos `{ id, name, link, thumbUrl }`.
   - Miniatura por docket: `GET /api/virtual-dockets/:wo/photos/:photoId/thumb` (cualquier usuario con sesión, igual que leer el docket; la foto debe ser de ese docket y de una card de Finishing).
   - **Read Docket:** grupo "Packed at" (Location, By, Photos con miniaturas que abren la foto en Drive). Sigue sin precios.
   - **Detalle del docket (Details):** sección "Packed at" igual.
3. **Historial (pestaña History):** el evento `field` guarda el valor de `leftAt` → `Updated I left this job at… (Rack 3)`. Subir o quitar una foto registra un evento `field` con `photos` → `Updated Photos (2)`.

## D1 rows read

- `/api/dockets/:wo` y `/api/virtual-dockets/:wo` no usan ETag ni se sondean; los tiles no muestran estos campos. No hacen falta triggers nuevos.
- `packed` lee solo las cards de Finishing del docket (`idx` por `work_order`) y sus fotos.

## Decisiones

- Varias cards de Finishing en un docket: se muestran todas las que tengan datos.
- Sin migraciones.

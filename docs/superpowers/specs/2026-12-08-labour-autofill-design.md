# Labour autofill (tabla LABOUR del docket)

Fecha: 2026-12-08 · Rama: `feature/labour-autofill`

## Qué

En papel, quien termina su parte escribe en la tabla LABOUR del docket su nombre, qué hizo y la fecha. El dashboard lo hace solo: cuando una card de producción termina su parte, el servidor llena la siguiente fila vacía de `labour[]` (`LABOUR_ROWS = 8`) del formulario del virtual docket.

## Cuándo llena una fila

- Sí: `Done`, `Continue →`, `Proof sent`, `Sample sent` de una card de producción (`stage IS NULL`, cualquier área incl. General y equipos).
- No: `← Send back`, `Reassign`, `Take back`, `Close docket`, `Approved → Continue` y cualquier movimiento de la card del creador.
- Docket sin virtual docket (nacido en la hoja): no hace nada.

## Contenido de la fila

- `name`: primer nombre de quien pulsó `I'm on it` (`claimed_by`; en card de equipo es el miembro que la tomó); si nadie, quien hizo el movimiento.
- `work`: etiqueta del área (`ROLE_LABEL`, ej. `Printer Roll`, `Finishing / Packaging`, `General`). En Printer Roll y Printer FB, si el campo `machine` de la card está lleno: `Printer Roll · <machine>`. (Printer FB no tiene campo Machine hoy: queda `Printer FB`.)
- `hrs`: vacío.
- `date`: fecha Winnipeg del momento (YYYY-MM-DD).

## Reglas

- Una fila está vacía solo si `name`, `work`, `hrs` y `date` están vacíos (espacios cuentan como vacío). Nunca se sobrescribe una fila escrita a mano.
- 8 filas llenas: no se agrega nada y el History de la card muestra `… · Labour table full` (flag `labourFull` en el detalle del evento del movimiento; sin migración del CHECK de `card_events`).
- Misma escritura: el `UPDATE virtual_dockets` va en el mismo `db.batch` que el evento del movimiento, guardado por `version` (si otro guardado ganó en medio, se reintenta la fila sola, hasta 3 veces).
- Cada llenado sube `virtual_dockets.version` (el trigger existente sube `data_version`, así las vistas polled se invalidan) y anota `{ version, index, row }` en la nueva columna `labour_fills` (JSON, últimas 16; migración `0020_labour_fills.sql`).

## Edit Docket (borrador local / editor abierto)

- **Servidor (`PUT /api/virtual-dockets/:wo`)**: si `version` del cliente es vieja y **todas** las versiones entre la del cliente y la actual son llenados de labour (`labour_fills`), no da 409: combina. Por cada fila llenada después de la versión del cliente: si el cliente ya tiene una fila idéntica, nada; si su fila en ese índice está vacía, va ahí; si no, en la siguiente vacía; si no hay vacías, se descarta (manda lo escrito a mano). Si hubo otro cambio humano, sigue el 409 de siempre.
- El `UPDATE` final del guardado queda guardado por versión: si un llenado entra mientras se escribe la hoja, se vuelve a combinar y escribir.
- **Web**: al pulsar `Restore` en un borrador viejo, el editor aplica la misma combinación con `labourFills` del DTO, muestra las filas nuevas y toma la versión actual. Aviso: `Labour rows added by production since this draft were kept.`
- Las filas siguen editables a mano.

## PDF

- El PDF guardado en R2 ya se considera viejo cuando `pdf_version != version` (`pdf.stored = false`); subir `version` basta para marcarlo.
- Hoy, con PDF viejo, `Download PDF` / `View PDF` de un editor renderiza uno nuevo pero no lo sube. Cambio: además lo sube en segundo plano (`afterDocketSaved`, que también actualiza la copia de Drive). El editor ya regenera al abrir un docket sin PDF vigente.
- `PUT /api/virtual-dockets/:wo/pdf?version=N` con N distinto de la versión actual → 409 `This PDF is out of date.` (una copia en caché nunca reemplaza una más nueva).
- Staff: sin cambios (PDF fresco sin precios; labour no tiene precios).

## Decisiones

- Un fallo del llenado (formulario guardado mal formado) nunca bloquea el movimiento: se hace sin la fila.
- Dos llenados idénticos (misma persona, área y día) cuentan como dos filas.
- Edit Docket escribe el formulario (guardado por versión) antes de las rutas viejas (`jobs`).

- Merge en servidor (sirve para editor abierto y para borradores viejos de antes de este cambio) + merge en cliente al restaurar (el usuario ve las filas antes de guardar). Una sola regla pura en `src/shared/labour.ts`.
- Nombre = primer token de `full_name`.
- `labour_fills` no lo lee ninguna vista polled; la escritura ya sube `data_version` por trigger.

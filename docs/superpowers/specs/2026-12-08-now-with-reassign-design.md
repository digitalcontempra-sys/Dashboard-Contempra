# Now with: reasignar, retirar y enviar a más gente desde Edit Docket

Fecha: 2026-12-08. Rama `feature/now-with-reassign`. Diseño aprobado por el dueño en el chat (incluye decisiones razonables tomadas sin preguntar; ver "Decisiones").

## Problema

En Edit Docket (`/dockets/:wo`), cuando el docket ya está en producción, el panel "Send to" solo dice "In production: it moves from card to card." El dueño necesita redistribuir el trabajo desde el docket sin abrir cada card.

## UI (Edit Docket, docket en producción, Admin/Manager)

```
Send to
Now with:
  ● Ira · Print FB · In progress       [Reassign] [Take back]
  ● Team A · Install · Starting        [Reassign] [Take back]
[+ Send to someone else]
```

- La lista son las cards **activas** de hand-off del docket, sin la card del creador (la que tiene `stage`). Cada fila: punto con el color del área, quién la tiene (quien pulsó `I'm on it`, si no el equipo, si no las personas), área y estado (`In progress`, `Starting`, `Returned`, igual que STATUS).
- Sin cards activas: "Nobody has it right now."
- Staff no ve nada de esto (ya no ve el panel; el servidor responde 403).

### Reassign

Diálogo "Reassign #<WO>": la card pasa a otra persona o equipo **de la misma área**.
- Selector "Search people" (el mismo patrón de búsqueda de New Task Card): personas que tienen esa área (para una card `General`, personas sin área propia) y, donde aplica (Install), los equipos de esa área. Sin la persona o el equipo que ya la tiene.
- Nota opcional "Note (optional)": si se escribe, queda como nuevo `What to do`; si no, se conserva el anterior.
- La card conserva campos, fotos e historial; se limpia el claim (`I'm on it`) y el "Returned"; queda `Starting` para el nuevo dueño (`activated_at` = ahora, así le llega como card nueva: badge + chime).
- `from_user_id` / `from_card_id` no cambian (Send back sigue volviendo a quien se la dio).

### Take back

Confirmación: "Take this card back from <name>?". La card se retira: `status = 'done'` con `withdrawn_at` / `withdrawn_by` (ya no aparece en My Cards ni en el Board; en la pestaña Production del docket dice `Taken back`). El trabajo vuelve a la card del creador, que se reactiva (`Ready to close`, o mantiene una aprobación pendiente, como Done). Si el creador aún no tenía card, se crea.

### Send to someone else

Abre el mismo `HandoffPicker` de Send to (persona/equipo + What to do, varias filas) y "Send". Crea cards nuevas desde la card del creador (`from_card_id` = card del creador si existe, `from_user_id` = quien envía), igual que un Continue. Reusa una card aparcada de esa persona y área (como Continue).

## Servidor

| Ruta | Qué hace |
|---|---|
| `GET /api/virtual-dockets/:wo/now-with` | Cards activas de hand-off sin la del creador: `{ id, version, roleId, holder, status, teamId, assigneeIds }` |
| `POST /api/cards/:id/reassign` | `{ to: { userId } \| { teamId }, note?, version }` |
| `POST /api/cards/:id/take-back` | `{ version }` |
| `POST /api/virtual-dockets/:wo/send` | `{ to: HandoffTarget[] }` (mismo formato que `handoff`) |

- Solo Admin y Manager: 403 `Only a manager can reassign a card.` / `Only a manager can take a card back.` / `Only a manager can send this docket.`
- Docket cancelado o en Trash: 409 (regla actual `assertLive`). Docket sin cards: 409 `This docket is not in production yet.`
- Card del creador o card de ruta vieja: 400 `This card can't be reassigned.` / `This card can't be taken back.`
- Concurrencia: `version` + `guardedUpdate`; si alguien la movió: 409 `This card was already moved by <name>.`
- Misma persona/equipo: 400 `<name> already has this card.` Otra área: 400 `Choose someone in <Area>.`

## Registro

- `card_events` nuevas acciones (migración 0019, se reconstruye la tabla como en 0009):
  - `reassigned` `{ fromAssignees, fromTeam?, to: { userId \| team }, note? }`
  - `taken_back` `{ fromAssignees, fromTeam? }`
  - Send to someone else registra `continued` `{ to }` en la card del creador (o en la primera card nueva si el creador no tiene card) y `activated` en cada card nueva (como Continue).
- History (card y docket): `Reassigned to <name> · <note>`, `Taken back from <name>`.
- Docket Tracking: `<who> - reassigned to <name> (<note>)`, `<who> - took back from <name>`, `<who> - sent to <name> (<what to do>)` + `received from`.
- Production tab: la card retirada dice `Taken back`. Columna del área: `Taken back`. K + STATUS: regla actual (la card retirada ya no está activa; el creador aparece con `Ready to close`).
- Todo por `card_sheet_queue` (`queueCardSheet` + `flushCardSheet` en `waitUntil`).

## Aviso a quien pierde la card

Tabla `card_notices (id, user_id, work_order, text, at, seen_at)` con los tres triggers de `data_version` (el resumen de alertas es un polled route con ETag).
- Reassign: a quien la tenía (quien pulsó `I'm on it`; si nadie, todas las personas asignadas que no siguen asignadas) → `#<WO> was reassigned to <name>`.
- Take back: igual → `#<WO> was taken back by <name>`.
- `GET /api/my-cards/summary` suma los avisos no vistos a `newCount` (badge + chime + título) y devuelve `notices: { id, workOrder, text, at }[]`.
- My Cards muestra los avisos arriba con `Got it` → `POST /api/card-notices/seen` (marca todos los míos).
- Quien recibe la card: aviso normal de card nueva (`activated_at` nuevo).

## Decisiones (tomadas sin preguntar)

1. **Estado "retirada" sin cambiar el CHECK de `cards.status`.** Reconstruir `cards` borraría en cascada `card_photos` y `card_seen` (FK `ON DELETE CASCADE`). Se usa `status = 'done'` + columnas nuevas `withdrawn_at`, `withdrawn_by` (`ALTER TABLE ADD COLUMN`, migración 0019). Restore (Admin) de una card retirada la reabre y limpia `withdrawn_*`.
2. Send to no tenía búsqueda; para Reassign se usa el selector con búsqueda de New Task Card. Send to someone else usa el `HandoffPicker` de siempre.
3. Reassign no escribe una línea `received from` aparte: la línea `reassigned to` ya lo dice.
4. Solo cards de hand-off (`handoff = 1`). Las de rutas viejas quedan como están.
5. Los avisos de pérdida no tienen chime propio: suman a `newCount`, que ya suena al subir.

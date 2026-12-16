# Entrega B: Task Cards a varias personas + avisos de notas de docket

Fecha: 2026-12-16. Pedido del dueño del 2026-12-14 (punto 2 y 3), respuestas del 2026-12-16.

## Por qué

- Hoy una Task Card va a **una** persona; para avisar a tres hay que crear tres.
- Una nota de docket (sticky note) es una nota a uno mismo: nadie se entera cuando se crea o se edita, salvo que abra el docket.
- La edición de persona a persona **ya existe** (la card vuelve a llegar como nueva, tag `Edited`): no cambia.

## 1. Task Card a varias personas

- New Task Card con Repeat `Never`: To acepta **varias personas** (los mismos chips que Scheduled; `Me` puede estar entre ellas).
- Al enviar se crea **una copia por persona**; cada una es una Task Card normal: su propio Done, Edit y Delete (el creador edita o borra cada copia por separado).
- Sent by me muestra una línea por copia (como hoy).
- Mi copia (si me incluyo) se crea vista, como una nota a mí mismo.
- Toast: `Task sent to Ana` (una), `Task sent to 3 people` (varias), `Note saved` (solo yo).
- API: `POST /api/task-cards` acepta `toUserIds` (1–20, sin repetidos, usuarios activos) y responde la lista de cards creadas; `toUserId` sigue funcionando (una card, como hoy).
- Nota de docket: sigue siendo solo para mí (sin cambios).

## 2. Aviso al crear o editar una nota de docket

- Al **crear** o **editar** una nota de docket, cada **involucrado** recibe un aviso en el banner de My Cards (el mismo de Reassign / Take back: badge + sonido, se quita con `Got it`).
- **Involucrados** del docket (sin repetir, solo usuarios activos, nunca el autor de la nota):
  - quien tiene o tuvo una card del docket (`cards.assignee_ids`, cualquier estado; en una card de equipo, sus miembros);
  - el creador del docket (`virtual_dockets.created_by`);
  - el Account Manager: el dueño del código de la columna J (`user_codes`).
- Texto: `#92440 · New note from Ana: <nota>` / `#92440 · Note edited by Ana: <nota>` (nota cortada a 140 caracteres con `…`).
- Done y Delete de una nota no avisan.
- Sin cambios en la hoja (la columna L ya se actualiza).

## Técnico

- Migración `0027`: `card_notices.work_order` hoy exige un `virtual_docket`, pero una nota puede estar en un docket que solo existe en la hoja. Se recrea `card_notices` sin esa referencia (mismos datos, mismo índice, mismos tres triggers de `data_version`). La purga de Trash borra los avisos del docket a mano.
- Los avisos se insertan en el mismo batch que la nota (un `INSERT … SELECT` con la lista de involucrados; nada de un parámetro por persona).

## Enfoques considerados

1. **Banner de avisos existente (elegido):** ya suena, cuenta en el badge y tiene `Got it`; cero UI nueva.
2. Mandar una Task Card a cada involucrado: llenaría My Cards de cards para marcar Done; descartado.
3. Marca "nuevo" en la nota del docket: solo se ve al abrir el docket; no avisa; descartado.

## Decisiones mías (corregibles)

- Cada copia se edita aparte (no hay "editar todas").
- Máximo 20 personas por envío (igual que Scheduled).
- El aviso incluye el texto de la nota (cortado).

## Aprobación

Aprobada por el dueño el 2026-12-16: los avisos van también a Staff involucrado (leen el texto en el banner aunque no vean las notas del docket).

# Sticky notes de docket: compartidas, historial y columna en el Sheet

Fecha: 2026-12-09 · Estado: aprobado por el dueño

## Por qué

El equipo usa mucho las sticky notes pegadas a un docket (Main Dashboard → botón de nota). Hoy son
privadas (nota a uno mismo), desaparecen al dar Done y no se ven en el Sheet. Quieren:

1. verlas en el Sheet "Workorder Books", en una columna justo después de K (ROLE);
2. que al dar Done se queden en el docket con otro color (historial);
3. que el creador pueda editar cualquier sticky note.

## Alcance

- **Sticky note de docket** = `task_cards` con `work_order` no nulo (hoy siempre `from_user = to_user`).
- **Task Card personal** = sin `work_order`. Solo le aplica el punto 3 (editar). Nunca va al Sheet.

## Diseño

### 1. Notas de docket visibles para todos
- Cualquiera que abre el docket en el portal (Admin/Manager: Main Dashboard → detalle) ve **todas** las
  notas del docket, de cualquier autor. Cada nota muestra autor, fecha y cuándo vence.
- El número del tile (marca amarilla) cuenta las notas **abiertas de todos** (`openNotes`, reemplaza a
  `myOpenNotes`).
- Crear una nota de docket sigue igual (nota a uno mismo, Admin/Manager, docket debe existir).
- Solo el autor (`from_user`) puede editar, marcar Done o borrar una nota de docket. A los demás no se les
  muestran esos botones; el servidor responde 403 `This note is not yours.`
- My Cards del autor sigue igual (la nota aparece como hoy con `#WO`).
- Staff no tienen Main Dashboard: no ven las notas (sin cambio).

### 2. Done = se queda, en otro color
- Al dar Done la nota **no desaparece** del docket: pasa a la lista de hechas, en gris/verde (tokens
  nuevos `--note-done-bg/-ink`, test de contraste AA en ambos temas), con `Done · <nombre> · <fecha>`.
- Orden en el detalle: abiertas primero (más nuevas arriba), luego hechas (Done más reciente arriba).
- Una nota hecha no se edita ni se borra.

### 3. Editar sticky notes (todas)
- El creador (`from_user`) puede editar texto y vencimiento (`No date / Rush / Today / Date`) de cualquier
  Task Card suya **mientras esté abierta**: de docket, a sí mismo o a otra persona.
- UI: botón `Edit` en la nota abierta (detalle del docket, My Cards, Sent by me) que abre el mismo modal
  de New Task Card con los valores y título `Edit Task Card`; `Save` guarda.
- Ruta nueva `PUT /api/task-cards/:id` `{ note, dueKind, dueDate }`: 403 si no es el creador, 409
  `Only open tasks can be edited.` si ya está hecha, mismas validaciones que el POST (fecha de calendario).
- Si la tarjeta es para otra persona, se le vuelve a marcar como nueva (`seen_at = NULL`) para que la vea
  actualizada (badge + chime como una nueva). Columna `edited_at`; la tarjeta muestra `Edited`.

### 4. Columna `Sticky Notes` en el Sheet (L)
- Se inserta una columna real **L = `Sticky Notes`** después de K (ROLE). Todo lo que está a la derecha
  se corre una letra: STATUS → M, Inv → N, Inv/Date → O, Quote/PO/Deposit → P, Notes → Q, LINK → R,
  Stage…Photos → S–AF.
- La columna existente **Notes** (escrita a mano) no cambia de contenido; por eso el nombre distinto.
- La escribe solo el portal. Contenido: una línea por nota del docket, abiertas primero y luego hechas:
  - abierta: `<código>: <texto>` (ej. `JB: waiting for install location`)
  - hecha: `✓ <código>: <texto>`
  - `<código>` = código principal (Initials) del autor; sin código, su primer nombre.
  - Sin notas: celda vacía.
- Se reescribe al crear, editar, marcar Done o borrar una nota del docket, por la misma cola que K/STATUS
  (`card_sheet_queue`: D1 primero, flush en `waitUntil`, el cron reintenta). Funciona también para dockets
  sin cards.
- **Layout:** el código sigue usando letras lógicas (A–P, Q–AD). `src/worker/sheet/layout.ts` pasa de "una
  columna insertada (STATUS)" a una lista de columnas insertadas: `Sticky Notes` en L y STATUS en M cuando
  ambas existen. Clave lógica nueva `STICKY_NOTES`. Setting `notes_column` = id del sheet, como
  `status_column`.
- `PRODUCTION_COLUMNS_VERSION` → `v8`. **Set up production columns** en una hoja v7 inserta la columna L
  (STATUS ya existe y se corre sola), escribe el encabezado y llena L para todos los dockets con notas.
  En una hoja nueva inserta ambas. Hasta presionarlo, las escrituras quedan en cola (como hoy).
- El sync (lectura A–P) ignora L igual que ignora STATUS.

## Datos

- Migración `0022_docket_sticky_notes.sql`: `task_cards.edited_at TEXT`; índice
  `(work_order, status)` para leer las notas de un docket sin escanear; triggers `data_version` si hace
  falta para que el ETag del dashboard cambie al editar/Done.
- `GET /api/task-cards?workOrder=` devuelve todas las notas del docket (abiertas + hechas, con autor).
- `go-live-reset.sql` no toca `task_cards` de forma distinta (sin cambio en `dockets`).

## Fuera de alcance
- Notas de docket para Staff.
- Escribir a mano en L (el portal la sobrescribe).
- Avisos a otros cuando alguien agrega una nota de docket.

## Verificación
- Tests: layout con dos columnas insertadas (lectura y escritura, rangos que cruzan L/M), upgrade v7 → v8,
  texto de la celda, permisos (editar/Done/borrar solo el autor), edición de Task Card a otra persona
  (vuelve a nueva), nota hecha visible en el detalle.
- Preview local a 375 px.
- Después de publicar: el dueño presiona **Admin → Set up production columns**.

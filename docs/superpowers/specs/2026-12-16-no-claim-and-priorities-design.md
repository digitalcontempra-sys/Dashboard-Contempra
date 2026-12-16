# Entrega D: sin "I'm on it" + prioridades

Fecha: 2026-12-16. Pedido del dueño del 2026-12-14 (entrega D), respuestas en chat del 2026-12-14 y 2026-12-16.

## 1. Quitar `I'm on it`

El botón desaparece en todas partes. Una tarjeta es de la persona (o del equipo) a quien se envió; nadie tiene que "tomarla".

- **CardView / CardTile:** sin botón `I'm on it`, sin `You're on it` ni `<name> is working on it`.
- **API:** se borra `POST /api/cards/:id/claim` (404). La columna `cards.claimed_by` queda en la base (sin migración que la borre), pero **nada la lee ni la escribe**: datos viejos con `claimed_by` se ignoran.
- **Tarjetas de equipo (Installer teams):** cualquier miembro puede guardar campos y mover la tarjeta; **el primero que la mueve** (Continue, Done, Send back, Sample/Proof sent) se la queda: el guardado por versión ya da a los demás 409 `This card was already moved by <name>.` Se borra `assertTaken` y el 409 `<name> is already on it.`.
- **Columna K + STATUS:** por tarjeta activa, sus personas (o el nombre del equipo), STATUS `Starting`, o `Returned` tras un send back. `In progress` deja de existir. Lo demás igual (creador, `Done`).
- **Labour autofill:** nombre = primer nombre de **la persona a quien se envió la tarjeta** (`assignee_ids`, la primera). En una tarjeta de equipo (o una sin personas, rutas viejas) = quien la movió.
- **Now with / Reassign / Packed at / History del docket / Production Board:** "quién la tiene" = sus personas o el equipo (ya no el que la tomó).
- **Production Board, tarjeta de área:** se quita la línea `waiting / in progress` (ya no hay diferencia); quedan total, Rush/Today, Overdue, sent back, oldest, people.
- **Dashboard header "Waiting on you":** las tarjetas devueltas a mí se buscan solo por mis personas (`assignee_ids`).
- **Historiales viejos:** los eventos `claimed` ya guardados se siguen mostrando (`I'm on it` en el historial de la tarjeta, `started` en Docket Tracking). No se crean nuevos.
- Admin → Teams: el texto pasa a `…; the first to move it takes it.`

## 2. Prioridades

Cuatro niveles: **Low Priority**, **Priority**, **Rush**, **Today** (Today = se necesita hoy).

### Dockets (Due Date, columna B)

- El campo Due Date del editor (Virtual Docket) ofrece: una fecha, o `Low Priority` / `Priority` / `Rush` / `Today`. **Reemplazan** RUSH / ASAP / NOW.
- Lo que se escribe en B: `Low Priority`, `Priority`, `Rush`; **Today escribe la fecha de hoy** (Winnipeg), así al día siguiente aparece vencido como cualquier fecha.
- Lectura de la hoja (sync): texto `low priority` → Low Priority; `priority` → Priority; `rush`, `asap`, `now` (como hoy, empieza por) → Rush. Mayúsculas y espacios no importan. Los ASAP / NOW viejos se muestran y ordenan como Rush; la hoja no se toca, pero si alguien edita y guarda el docket se escribe `Rush`.
- **Main Dashboard:**
  - Rush / Today: igual que hoy (Rush + fecha de hoy o vencida).
  - **Upcoming:** fechas futuras primero (la más próxima arriba), luego **Priority**, luego **Low Priority** (cada grupo, el más nuevo primero).
  - No Due Date: solo los que no tienen nada.
- El tile y el detalle muestran la etiqueta (`Low Priority`, `Priority`, `Rush`) donde hoy dice RUSH o la fecha.
- En las tarjetas de producción (My Cards, Board), Priority / Low Priority cuentan como "con fecha" (después de Rush/Today y Overdue, antes de las sin fecha).
- WhatsApp Assistant: el contrato RPC no cambia (`due_date` acepta `RUSH` / `ASAP` / `NOW`, que se guardan como `Rush`).
- Detalle técnico: `dockets.due_rush` pasa a guardar el nivel (0 nada, 1 Rush, 2 Priority, 3 Low Priority), sin tocar los índices. Migración 0028 recalcula las filas ya cargadas cuyo `due_raw` dice priority.

### Task Cards

- "When" en New Task Card: `Low Priority` / `Priority` / `Rush` / `Today` / `Date` (se quita `No date`; **por defecto Priority**).
- Grupos en My Cards: Rush y Today en Rush / Today (como hoy); Priority y Low Priority como Upcoming, Priority primero.
- Las tarjetas viejas con "No date" siguen funcionando y se muestran como hoy. Al editarlas, el formulario abre con Priority marcado (ya no hay No date).
- Tareas programadas: sin cambio (siempre llevan su fecha).

## 3. Fuera de alcance

- Borrar la columna `claimed_by` (queda para una limpieza futura).
- Cambiar el contrato del WhatsApp Assistant.
- Prioridad separada de la fecha (un docket tiene una fecha **o** una prioridad).

## 4. Pruebas

- Worker: claim da 404; un miembro de equipo mueve sin claim y el segundo recibe 409 `already moved`; K/STATUS sin `In progress`; Labour con el nombre de la persona enviada (y del que movió en equipo); sync lee Low Priority / Priority / ASAP; dashboard ordena Upcoming; editor escribe `Low Priority` / `Rush` / fecha para Today; task cards con `priority` / `low_priority`.
- Web: sin botón `I'm on it`; editor y New Task Card con las opciones nuevas; Board sin `in progress`.
- 375 px sin scroll horizontal en el editor (Due Date) y New Task Card.

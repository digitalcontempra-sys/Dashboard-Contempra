# Tareas programadas (E): Task Cards que se repiten solas

Fecha: 2026-12-14. Entrega E del pedido del dueño del 2026-12-14 (orden A → E → B → C → D).
Incluye además un ajuste pedido el mismo día: los botones habilitados muestran que se pueden presionar (hover).

## Por qué

Hay tareas del taller que se repiten: barrer (cada semana), agitar la tinta blanca (cada día hábil).
Hoy alguien tiene que acordarse y mandar una Task Card cada vez. Queremos que la tarjeta aparezca sola,
a la hora elegida, y que si no se hace siga ahí, avisando, hasta que alguien le dé Done.

## Lo que decidió el dueño

- **Quién crea:** cualquiera (Admin, Manager o Staff).
- **Para quién:** igual que las Task Cards: para mí, para una persona o para varias (una tarjeta para cada uno; cada uno da su Done).
- **Frecuencia:** diaria (solo días hábiles, lunes a viernes), semanal o mensual.
- **Fechas:** fecha de inicio y fecha de fin (opcional) elegidas en un calendario.
- **Hora:** la elige quien la crea; por defecto 7:00 AM (Winnipeg).
- **Aviso:** al aparecer titila como una tarjeta nueva (badge, chime), igual que hoy.
- **Si no la hicieron:** se **acumulan** (cada una queda abierta hasta su Done) y la que ya venció titila **despacio**, como advertencia.
- **Registro:** historial de quién la hizo y cuándo.

## Diseño

### Cómo se programa (formulario)

New Task Card gana un selector **Repeat**: `Never` (como hoy) · `Every weekday` · `Weekly` · `Monthly`.
Con Repeat distinto de Never aparecen:
- **Starts** (calendario, requerido; por defecto hoy) y **Ends** (calendario, opcional);
- **Time** (`type="time"`, por defecto 07:00);
- To: uno o varios destinatarios (incluido "Me").

El día lo da la fecha de inicio (decisión mía, así se elige todo en el calendario):
- `Weekly`: el mismo día de la semana que Starts (ej. Starts lunes → todos los lunes). La etiqueta lo dice: `Every Monday`.
- `Monthly`: el mismo día del mes que Starts (ej. 15 → el 15 de cada mes). Si el mes no tiene ese día (31), el último día del mes.
- Semanal o mensual que cae en sábado o domingo: pasa al **lunes siguiente** (decisión mía: nadie la vería el fin de semana).

El campo Due de la Task Card normal no se muestra en una programada: cada tarjeta vence el mismo día en que aparece.

### Cómo aparecen

- Una tabla nueva `scheduled_tasks` (migración 0026): creador, destinatarios (JSON de ids), texto, repeat, starts, ends, time, `last_date` (último día generado, Winnipeg), `deleted_at`, `created_at`, `updated_at`.
- El cron de cada 5 minutos (ya existe) genera las tarjetas que tocan: para cada programación activa cuyo día de hoy corresponde y cuya hora ya pasó, y que no se generó hoy (`last_date < hoy`), crea **una Task Card por destinatario** (`task_cards.schedule_id`, `due_kind = 'date'`, `due_date = hoy`) y marca `last_date = hoy`, todo en un batch.
  - Si el Worker no corrió a esa hora (caída), la genera en la siguiente corrida del mismo día. Días ya pasados no se recuperan (decisión mía: evita una avalancha de tarjetas viejas).
  - Llegan **nuevas** (badge + chime) aunque sean para mí mismo: es el aviso que se busca (a diferencia de una nota a mí mismo normal).
- Son Task Cards normales: se ven en My Cards (filtro Task cards), con Done. Llevan una etiqueta `Repeats` con la frecuencia (ej. `Every weekday`).
- **Vencida** (`due_date` < hoy y abierta): titila despacio (animación suave, ~3 s, respeta `prefers-reduced-motion`) y muestra `Overdue · Mon Dec 14`. Cada día queda su propia tarjeta abierta.
- El Done de una programada no manda alerta de "done" al creador (decisión mía: sería ruido diario); el creador lo ve en el registro.

### Administrar

- My Cards gana el filtro **Scheduled**: las programaciones que creé (y, para Admin, todas). Cada una muestra texto, frecuencia, hora, destinatarios, Starts/Ends y **Next: <fecha>**.
- Abrirla permite **Edit** (texto, destinatarios, frecuencia, fechas, hora; cambia solo las tarjetas futuras), **Pause / Resume** y **Delete** (deja de generar; las tarjetas ya creadas quedan).
- **History** (registro) dentro de cada programación: una línea por tarjeta generada, la más nueva primero: fecha · persona · `Done Mon 9:40 AM` o `Open` (vencidas en rojo). 50 por página con Show more.
- Quién ve y administra una programación: su creador y los Admin. Los destinatarios solo ven sus tarjetas.

### Datos y costos (plan gratis)

- El cron revisa solo las programaciones activas (pocas filas; índice por `deleted_at`/pausa). Las tarjetas se crean con los triggers de `task_cards` que ya mueven `data_version`, así que My Cards se entera por su polling normal.
- Rows written: una fila por tarjeta generada + 1 por programación; despreciable.
- Sin cambios en el sheet.

## Botones (ajuste incluido)

- Todo botón habilitado muestra la mano al pasar el mouse; uno deshabilitado, el cursor "no permitido".
- `btn`, `btn-primary` y `btn-ghost` habilitados se elevan un poco con sombra al pasar el mouse; `btn-ghost` además muestra un borde rojo suave. Deshabilitados no reaccionan.
- (Ya implementado en la rama `feature/scheduled-tasks`, commit aparte.)

## Fuera de alcance

- Notificaciones push (con el teléfono bloqueado).
- Horarios por hora dentro del día (ej. cada 2 horas) y días hábiles personalizados (ej. lunes y jueves).
- Feriados.

## Pruebas (TDD)

- `test/shared`: cálculo del próximo día (weekday, weekly, monthly, día 31, fin de semana → lunes, Ends), hora Winnipeg.
- `test/worker`: crear / editar / pausar / borrar (permisos: creador y Admin), cron genera una tarjeta por destinatario una sola vez por día, no antes de la hora, respeta Ends y pausa, no recupera días pasados; tarjeta llega nueva (incluso para mí); Done sin alerta al creador; History.
- `test/web`: formulario Repeat (campos, etiqueta `Every Monday`), filtro Scheduled, History, tarjeta vencida con clase de titilar lento.
- Revisión en vista previa a 375 px.

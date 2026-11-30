# Production Board por áreas (sin scroll lateral)

Fecha: 2026-11-30. Rama `feature/production-board-areas`. Página `/production` (Admin y Manager).

## Objetivo

Hoy el board es una fila de columnas (una por área) con scroll lateral. Se reemplaza por:

1. una vista **All areas**: una tarjeta resumen por área;
2. una vista **de un área**: las cards de esa área en cuadrícula que crece hacia abajo.

Nunca hay scroll horizontal, a ningún ancho.

## Encabezado

- `PageHeader` "Production Board", subtítulo "Every active card, by area".
- Debajo, el `Clock` del Main Dashboard (mismo componente).
- Izquierda: los filtros actuales sin cambios (Area, Person, Search, chips All / Rush / Today / Upcoming / No Due Date).
- Derecha: el `AreaMenu` del Main Dashboard ("Areas · Open board", colores y conteos). En el board:
  - tocar un área la **selecciona** (botón con `aria-pressed`, anillo visible), no navega;
  - primer botón **All areas** (total de cards);
  - incluye **General** al final, en gris (también en el dropdown Area: hoy no se podía elegir).
- Rejilla `.board-head`: teléfono = reloj, filtros, áreas (apilados); desde 1024 px = reloj y filtros a la izquierda, menú a la derecha.
- En teléfono el menú se pliega (cerrado por defecto, `localStorage` `production.areasOpen`, clave propia para no mezclarse con el Main Dashboard).

## Sincronía área ↔ dropdown ↔ menú ↔ URL

- La fuente de verdad es `?area=<roleId>` (incluye `general`). Un valor desconocido = All areas.
- Dropdown, menú y tarjetas resumen escriben la URL (entrada nueva en el historial: Atrás vuelve a All areas); los tres leen de ella.
- El link del Main Dashboard (`/production?area=printer_fb`) aterriza en esa área.
- Se quitan el scroll-y-resaltado de columna y la barra `BoardScrollbar` (ya no hay columnas).

## Vista All areas

Cuadrícula de tarjetas, una por área en `ROLE_ORDER` y **General** al final (gris). Tinte y tinta del área (`--area-*`, `--area-*-ink`; nuevos `--area-general*`, contraste AA en claro y oscuro, cubierto por `areaContrast.test.ts`).

```
Print FB                    5      total de cards activas
● 2 Rush/Today  ● 1 Overdue
3 waiting to start · 2 in progress
1 sent back
Oldest: 3 days · #9123             card más antigua (activatedAt) y su WO
People: Mike, Ira                  quién tiene cards ahí
```

- Se omiten las partes en cero, salvo el total. Área vacía: solo nombre y `0`.
- **Overdue** = `dueIso` < hoy (Winnipeg). **Rush/Today** = bucket `rush_today` y no overdue (sin doble conteo).
- **Waiting to start** = sin `claimedBy`; **in progress** = con `claimedBy`; **sent back** = `returned` no nulo (subconjunto, línea aparte).
- **Oldest**: días enteros desde `activatedAt` (`today` si es 0, `1 day`, `N days`).
- **People**: por card, quien la tomó; si nadie, sus asignados; una card de equipo sin tomar muestra el nombre del equipo. Primer nombre, sin repetir, orden de aparición; más de 5 → `+N`.
- Toda la tarjeta es un botón que elige el área (`aria-label` "Open <Area>: N cards").
- Person, Search y chips afectan los conteos (y los del menú): todo sale de la misma lista filtrada.

## Vista de un área

- Solo las cards de esa área, con el `CardTile` actual, en la cuadrícula de My Cards (`CARD_GRID`: 2 columnas en teléfono, crece hacia abajo).
- Orden: Rush/Today, luego Overdue, luego Due Date (más próxima primero), sin fecha al final; empate por `activatedAt` y WO.
- Encabezado de la vista: nombre del área con su punto de color, conteo y botón "All areas".
- Vacía: "No active cards in <Area>." (+ "Try clearing the filters." si hay filtros).

## Carga

Mientras llega la primera respuesta: esqueleto (tarjetas grises animadas, `aria-busy`), no página vacía.

## D1 (plan free)

- Decisión: **cero consultas nuevas**. El cliente siempre pide el board completo (sin `area`), igual que la vista por defecto de hoy; los resúmenes y el filtrado por área se calculan en el navegador con reglas puras (`src/shared/boardAreas.ts`). Cambiar de área no hace refetch.
- La consulta del board va por `idx_cards_status_role` (`status = 'active'`); el test de rows read comprueba con `EXPLAIN QUERY PLAN` que no hay `SCAN cards` ni `SCAN dockets`.
- El servidor sigue aceptando `?area=` (otros usos y compatibilidad).
- **ETag** en `/api/production-board` (`cachedJson`): `data_version` + fecha Winnipeg + `board_version` (contador que sube un trigger al guardar campos de una card activa, migración 0018) + estado del setup de columnas. Guardar campos sube `version` sin tocar `data_version`; sin el contador el board entregaría un `version` viejo (409 al guardar). Revisión: `max(updated_at)` no servía (se toma al empezar el request, un guardado que termina tarde no lo movía). `teams` ahora también sube `data_version` (el board muestra nombres de equipo). Mientras nada cambie, cada poll de 20 s es un 304 de ~3 filas.
- **Límite de D1: 100 parámetros por consulta.** `toCardDTOs` pasaba un `?` por card/docket; con más de ~99 cards activas el board fallaba ("too many SQL variables"). Ahora pasa listas como un arreglo JSON (`json_each(?) j CROSS JOIN tabla`).
- Las cards hermanas (pasos anteriores / siguiente) se leen con el índice cubriente `idx_cards_wo_job` (reemplaza `idx_cards_wo`) y se ordenan en JS. Medido en el seed de producción (533 cards activas): 8.5k → ~6.9k filas por 200.

## Decisiones anotadas

- Conteos en el cliente en vez de un agregado SQL: Search es texto libre en el cliente, así que el agregado SQL no podría reflejarlo; y la lista completa ya se lee.
- General se agrega al menú y al dropdown del board (el Main Dashboard no cambia).
- En teléfono las tarjetas resumen van en una columna; los tiles de card, en dos (como My Cards).
- `CardTile` muestra **Overdue** (no "Rush / Today") cuando la fecha ya pasó, también en My Cards: coincide con el orden y el resumen.
- Los chips de bucket del board se envuelven en vez de desplazarse de lado (`BucketFilter wrap`).

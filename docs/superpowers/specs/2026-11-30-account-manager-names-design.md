# Filtro de Account Manager por nombre

## Qué cambia
El filtro "All Account Managers" (Main Dashboard y Non-Billed) muestra personas en vez de códigos de la columna J.

- Cada usuario con códigos (`user_codes`) aparece una vez con su nombre (`full_name`), A-Z sin distinguir mayúsculas. Al elegirlo filtra por **todos** sus códigos (Ali = AR + ALI).
- Los códigos de J sin dueño (CF, MN…) van al final dentro de `<optgroup label="Other">`, mostrando el código, A-Z.
- El filtro se combina igual que antes con All dockets / My Dockets / My List, Active / On Hold / History, la búsqueda y los focus filters.

## API
- `GET /api/account-managers` → `{ people: [{ id, name, codes }], other: [code] }`.
  - `other` sale de la caché diaria de códigos (`app_settings.account_managers`, 1 fila leída) menos los códigos con dueño.
  - Las personas salen de `user_codes JOIN users` (tablas chicas).
  - Se listan todos los usuarios con códigos, activos o no: sus códigos siguen en los dockets.
- `am` en `/api/dockets` y `/api/non-billed`: `u:<userId>` = todos los códigos de esa persona (id desconocido o sin códigos → nada); cualquier otro valor = un código suelto (como antes). Un link viejo `?am=DB` filtra solo por DB y el select muestra "DB".

## D1
- Varios códigos = `account_manager IN (…)`. Sin ayuda, el planner recorría todos los dockets activos por fecha leyendo filas completas (~600 filas); con `INDEXED BY idx_dockets_am_cover` lee una entrada de índice por docket que coincide (~450 con 3 códigos en el seed de producción).
- `u:<id>` se resuelve dentro de `cachedJson`: un 304 no lee `user_codes`. Cambiar códigos sube `data_version` (trigger de `user_codes`), así que el ETag cambia.

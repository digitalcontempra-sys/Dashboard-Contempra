# Plan: Account Manager por nombre

1. Tests worker: `listDockets` con lista de códigos (unión, lista vacía = nada, con `codes` de My Dockets); ruta `/api/account-managers` (personas A-Z con códigos, Other); `am=u:<id>`, código suelto, id desconocido, con `mine=1`, búsqueda y Non-Billed; rows read con 3 códigos (Active) y 2 (History), sin `SCAN dockets`.
2. Worker: `am?: string | string[]` en `commonFilters` (`IN` con `:amN`), `INDEXED BY idx_dockets_am_cover` para listas, `accountManagerOptions`, `resolveAm`; rutas.
3. Tests web: opciones en orden (All, personas, optgroup Other), elegir persona manda `am=u:<id>`, código de Other manda el código, link viejo conserva el código.
4. Web: `AccountManagerSelect`, hook con el tipo nuevo; mocks.
5. Suite, typecheck, preview a 1440 y 375 px.

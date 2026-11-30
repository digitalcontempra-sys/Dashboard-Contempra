# Non Billed Jobs como tabla + Export to Excel

Fecha: 2026-11-30. Rama `feature/non-billed-table`.

## Objetivo

`/non-billed` deja los tiles y pasa a una tabla tipo lista (estilo light glass): encabezados pequeños, filas con separadores suaves, píldoras de estado, paginación abajo. Se añade selección de filas y **Export to Excel** (.xlsx real, generado en el navegador).

## Se queda igual

Título, pestañas `Ready to Bill` / `Open – Not Billed` con conteos, texto de ayuda, buscador, filtro `All Account Managers` (nombres), orden por defecto (oldest first = Days descendente), solo Admin/Manager.

## Datos (decisión)

- `GET /api/non-billed?tab=&am=&q=` devuelve **todas** las filas filtradas de la pestaña (sin páginas) + los conteos de las dos pestañas: `{ items, counts: { ready, open } }`. Antes eran dos peticiones (página de esta pestaña + página 1 de la otra para su conteo).
- Cada item añade `quotePo` (columna N, Quote/PO/Deposit).
- Respuesta con `cachedJson` (ETag de `data_version` + fecha Winnipeg, porque `ageDays` cambia con el día): el refresco de 60 s es un 304 mientras nada cambie.
- Coste D1: el conteo y el `ORDER BY` de hoy ya visitaban todas las filas filtradas; ahora se leen una vez y el refresco cuesta 1 fila. El orden, la paginación, la selección y el export ocurren en el navegador: **cero** peticiones extra.

## Tabla

- Columnas: checkbox | WO | Customer | Project | AM | Date | Due Date | Status | Days | Quote/PO/Deposit.
- Ordenables: WO, Customer, Date, Due Date, Days (botón en el encabezado con ↕/↑/↓ y `aria-sort` en el `th`). Primer clic: Days descendente, el resto ascendente; segundo clic invierte. Vacíos siempre al final; desempate por WO descendente. Por defecto Days descendente (= orden de hoy).
- Status en píldora: `Completed` verde, `On Hold` ámbar, `Open` gris (tokens `--pill-*`, AA en claro y oscuro, con test de contraste).
- Clic en la fila (no en el checkbox) abre el detalle del docket. La fila es enfocable (Tab) y abre con Enter o Espacio.
- Paginación: `Showing 1–50 of 554`, Prev / números (con …) / Next, selector `Show 25 / 50 / 100` (recordado en `localStorage` `nonBilled.pageSize`, por defecto 50). Cambiar pestaña, filtro, búsqueda, orden o tamaño vuelve a la página 1.
- Selección: checkbox por fila; el del encabezado marca **todo lo filtrado** (no solo la página), con estado indeterminado si hay parte. Con selección se ve `N selected` y `Clear`. La selección se borra al cambiar de pestaña, buscador o AM (decisión: nunca hay filas marcadas ocultas). Si un refresco quita una fila marcada (ya facturada), deja de contar.

## Export to Excel

- Botón junto al filtro de AM. Con filas marcadas exporta esas; sin marcar, todo lo filtrado de la pestaña actual, en el orden de la tabla.
- Librería `exceljs` **4.4.0** (versión fija), cargada con `import()` solo al exportar (chunk aparte). Nada de servidor.
- Archivo: `ready-to-bill-YYYY-MM-DD.xlsx` / `not-billed-YYYY-MM-DD.xlsx` (fecha Winnipeg). Hoja `Ready to Bill` / `Open - Not Billed`.
- Columnas = tabla sin checkbox. Encabezados en negrita, fila 1 congelada, Date y Due Date como fechas de Excel (`yyyy-mm-dd`; un Due Date de texto, p. ej. `ASAP`, sale como texto), WO y Days como números, anchos razonables.
- Error al generar: mensaje bajo la barra (`Export failed. Try again.`).

## Teléfono (375 px)

La misma tabla oculta columnas por CSS: quedan checkbox, WO, Customer, AM, Days y Status. Customer se recorta con `…`. Sin scroll lateral. Date y Due Date aparecen desde `md`, Project y Quote/PO/Deposit desde `xl`. Export visible en la barra.

## Tests

- `test/shared/nonBilledTable.test.ts`: orden (vacíos al final, desempate), ciclo de orden, páginas y rango con …, estado del checkbox de encabezado, marcar/desmarcar todo lo filtrado, filas a exportar, nombre del archivo (fecha Winnipeg).
- `test/worker/dockets.test.ts`: sin páginas, `counts`, `quotePo`, ETag 304.
- `test/web/nonBilled.test.tsx`: tabla, orden con `aria-sort`, paginación y tamaño, seleccionar todo lo filtrado (indeterminado, `N selected`, `Clear`), clic en fila abre detalle y el checkbox no, teclado, export (exceljs mockeado): filas, nombre, negrita, congelado, fechas.
- Contraste de las píldoras en claro y oscuro.

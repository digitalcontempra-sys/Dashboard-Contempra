# Ajustes rápidos de cards (A): Designed/Exported, Regular Mesh, selector con sugerencias, nombre de archivo

Fecha: 2026-12-14. Primera de cinco entregas pedidas por el dueño el 2026-12-14
(A ajustes rápidos, B sticky notes, C historial en la card, D proceso sin "I'm on it" y prioridades,
E tareas programadas). Esta spec cubre solo A.

## Por qué

En el piso de producción:
- el diseñador quiere dejar constancia de "ya lo diseñé" y "ya lo exporté";
- falta un material de impresión en rollo;
- los selectores de Machine / Material funcionan raro (hay que hacer clic en el espacio para que salga la lista);
- y, lo más importante, quien imprime o corta no ve a primera vista **el nombre del archivo**, que es lo primero que busca.

## 1. Designer: casillas Designed y Exported

- Dos casillas nuevas en la card de Designer: `Designed` y `Exported`, antes de `Sent proof`.
- Son solo constancia: **no** bloquean Continue ni Done (decisión mía; el dueño las describió como "ya lo diseñé / ya lo exporté").
- Van al sheet como el resto de campos (texto de la celda Design, columna Q–AD lógica), sin cambio de layout.

## 2. Print Roll: material `Regular Mesh`

- Agregar `{ "name": "Regular Mesh", "favorite": false }` a `data/catalogs/roll-print-materials.json`, en orden alfabético.

## 3. Selector con flecha y sugerencias (campos `catalog`)

Hoy los campos `catalog` (Machine, Material) son un `<input list>` con `<datalist>` nativo: la lista solo aparece al hacer clic o escribir dentro, y en iPhone se ve distinto.

Nuevo componente combobox (propio, sin librerías):
- Input de texto con un **botón de flecha ▾ a la derecha** que abre / cierra la lista.
- Al escribir, la lista se filtra (coincidencia en cualquier parte del nombre, sin distinguir mayúsculas); favoritos primero, luego A–Z.
- Se puede escribir un valor que no está en la lista (como hoy).
- Teclado: ↓/↑ mueven, Enter elige, Escape cierra. Clic fuera cierra. Accesible (`role="combobox"`, `aria-expanded`, `listbox` / `option`).
- La lista no desborda la card en 375 px (sin scroll horizontal) y tiene alto máximo con scroll propio.
- Se usa en todos los campos `catalog` (Printer Roll, Printer FB, Laminate Roll).

## 4. Nombre de archivo visible en todas las cards

- El campo `File` de la card de Designer pasa a llamarse **`File name`**, obligatorio (★): sin él, Continue / Done / Proof sent / Sample sent quedan bloqueados con `Enter the file name to continue`.
  (Proof sent / Sample sent hoy no aplican blockers; este sí aplica, porque el cliente aprueba ese archivo.)
- Se **prellena** con el `SAVED AS` del docket (`form.savedAs`, lo escribe quien crea el docket) mientras el diseñador no haya escrito nada. El diseñador lo confirma o lo cambia.
- **Se muestra arriba en todas las cards del docket** (cabecera de la card abierta y en el tile), en letra destacada: `File: <nombre>`.
  - Fuente: el `File name` de la card de Designer más reciente del docket con valor; si no hay, el `SAVED AS` del docket; si no hay ninguno, no se muestra nada.
  - Se ve también en Read Docket (grupo Work).
- El valor de la card no se copia de vuelta al `SAVED AS` del docket (decisión mía: evita choques de versión con la edición del docket). El PDF sigue mostrando el `SAVED AS`.
- Staff lo ven (no es un precio).

## Fuera de alcance

- Las entregas B–E.
- Cambiar el layout del sheet (no hace falta: Designed/Exported van en la celda Design).

## Pruebas (TDD)

- `test/shared`: campos Designer nuevos, blocker de `File name`, texto de celda Design con Designed/Exported.
- `test/worker`: card DTO trae el nombre de archivo del docket (card de Designer → SAVED AS → nada); Proof sent bloqueado sin nombre.
- `test/web`: combobox (abrir con la flecha, filtrar al escribir, Enter, Escape, valor libre); cabecera `File:` en las cards; prellenado desde SAVED AS.
- Revisión en vista previa local a 375 px.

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
- Son **obligatorias** (★): son lo principal del trabajo del diseñador.
  - Continue y Done piden las dos: `Mark "Designed" to continue`, `Mark "Exported" to continue`.
  - Proof sent pide solo `Designed` (la prueba sale antes de exportar el archivo final; decisión mía).
- Van al sheet como el resto de campos (texto de la celda Design, columna Q–AD lógica), sin cambio de layout.

## 2. Print Roll: material `Regular Mesh`

- Agregar `{ "name": "Regular Mesh", "favorite": false }` a `data/catalogs/roll-print-materials.json`, en orden alfabético.

## 3. Selector con flecha y sugerencias (campos `catalog`)

Hoy los campos `catalog` (Machine, Material) son un `<input list>` con `<datalist>` nativo: la lista solo aparece al hacer clic o escribir dentro, y en iPhone se ve distinto.

Nuevo componente combobox (propio, sin librerías):
- Input de texto con un **botón de flecha a la derecha, siempre visible** (círculo con chevron, como la imagen de referencia del dueño: ⌄ cerrado, ⌃ abierto), que abre / cierra la lista. Área de toque mínima 44 px.
- Al escribir, la lista se filtra (coincidencia en cualquier parte del nombre, sin distinguir mayúsculas); favoritos primero, luego A–Z.
- Se puede escribir un valor que no está en la lista (como hoy).
- Teclado: ↓/↑ mueven, Enter elige, Escape cierra. Clic fuera cierra. Accesible (`role="combobox"`, `aria-expanded`, `listbox` / `option`).
- La lista no desborda la card en 375 px (sin scroll horizontal) y tiene alto máximo con scroll propio.
- Se usa en todos los campos `catalog` (Printer Roll, Printer FB, Laminate Roll).

## 4. Nombre de archivo visible en todas las cards

- El campo `File` de la card de Designer pasa a llamarse **`File name`**, obligatorio (★): sin él, Continue / Done / Proof sent quedan bloqueados con `Fill in "File name" to continue` (Sample sent no aplica a Designer).
  (Proof sent / Sample sent hoy no aplican blockers; este sí aplica, porque el cliente aprueba ese archivo.)
- Se **prellena**: al crear una card de Designer se copia el `SAVED AS` del docket (`form.savedAs`, lo escribe quien crea el docket) en `File name`. El diseñador lo confirma o lo cambia.
- **Se muestra arriba en todas las cards del docket** (cabecera de la card abierta y en el tile), en letra destacada: `File: <nombre>`.
  - Fuente: el `File name` de la card de Designer más reciente del docket con valor; si no hay, el `SAVED AS` del docket; si no hay ninguno, no se muestra nada.
  - Se ve también en Read Docket (grupo Work).
- El valor de la card no se copia de vuelta al `SAVED AS` del docket (decisión mía: evita choques de versión con la edición del docket). El PDF sigue mostrando el `SAVED AS`.
- Staff lo ven (no es un precio).

## 5. Proof sent / Sample sent: la card se queda con quien la tiene

Hoy `Proof sent` / `Sample sent` dejan la card en `waiting` y reactivan la card del creador con
`Waiting for design approval` / `Waiting for sample approval`. Pero el cliente responde a quien
mandó la prueba o la muestra, no al creador. Nuevo flujo (Designer y las áreas de muestra:
Printer Roll, Printer FB, Laminate Roll, Liquid Lam):

- `Proof sent` / `Sample sent` **no** tocan la card del creador. La card sigue activa, con la misma
  persona, marcada **en espera del cliente** (columna nueva `cards.waiting_client` = `proof` | `sample`,
  migración 0025; no se usa `stage`, que identifica la card del creador).
  - My Cards, Board y Now with: etiqueta `Waiting for client`.
  - Columna K = esa persona; STATUS = `Waiting for design approval` / `Waiting for sample approval`.
  - History y Docket Tracking: `proof sent to client` / `sample sent to client` (las líneas viejas `proof sent, back to …` no cambian).
  - No llena la fila de LABOUR (la card no terminó; se llena con Done / Continue como siempre).
- Proof sent pide `Designed` y `File name` (Sample sent no pide nada, como hoy).
- En espera, la card ofrece:
  - `Approved`: quita la espera (History `approved`); en Designer marca también `Proof approved`.
  - `Proof sent` / `Sample sent` de nuevo (otra versión): sigue en espera, línea nueva en History.
  - Editar campos y `← Send back` (quita la espera).
- Continue y Done en espera: bloqueados con `Waiting for the client. Press Approved first.` (decisión mía: queda registro de la aprobación).
- Reassign mantiene la espera; Take back la quita.
- Los dockets que hoy ya tienen la card del creador en `Waiting for design/sample approval` terminan con el flujo viejo (no se migran; `Approved → Continue` del creador sigue existiendo).

## Fuera de alcance

- Las entregas B–E.
- Cambiar el layout del sheet (no hace falta: Designed/Exported van en la celda Design).

## Pruebas (TDD)

- `test/worker`: Proof sent deja la card del diseñador en espera, no reactiva la del creador; `Approved` quita la espera; K/STATUS/Tracking.
- `test/shared`: campos Designer nuevos (obligatorios), blocker de `File name`, texto de celda Design con Designed/Exported.
- `test/worker`: card DTO trae el nombre de archivo del docket (card de Designer → SAVED AS → nada); Proof sent bloqueado sin nombre.
- `test/web`: combobox (abrir con la flecha, filtrar al escribir, Enter, Escape, valor libre); cabecera `File:` en las cards; prellenado desde SAVED AS.
- Revisión en vista previa local a 375 px.

## Corrección del dueño (2026-12-14, después de publicar)

`Designed` y `Exported` no son las dos obligatorias: basta con **una** de las dos (algunos trabajos solo se diseñan, otros solo se exportan).
Continue, Done y Proof sent piden al menos una: `Mark "Designed" or "Exported" to continue` / `… to send a proof`. Las dos llevan ★.

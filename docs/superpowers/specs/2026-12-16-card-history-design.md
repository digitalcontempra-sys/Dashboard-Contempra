# Historial en la tarjeta (entrega C) — diseño

Fecha: 2026-12-16. Pedido del dueño (2026-12-14): ver en la propia tarjeta de producción cada paso anterior del docket: quién, qué área, qué hizo y cuándo.

## Decisiones del dueño

1. **Alcance:** todo el docket (todas las áreas), del más viejo al más nuevo, como la pestaña History del docket. Los pasos de esta tarjeta se marcan.
2. **Vista:** cerrada; un botón `History` en la tarjeta la abre y recién ahí se carga.
3. **Quién la ve:** todos los que pueden abrir la tarjeta, Staff incluido. Nunca hay precios.
4. **Detalle:** solo movimientos. Se dejan fuera los cambios de campos (`Updated …`, evento `field`).

## Servidor

- Ruta nueva `GET /api/cards/:id/history` (cualquier usuario con sesión).
  - La tarjeta debe ser visible para el usuario (misma regla que `GET /api/cards/:id`: `canAct`); si no, 404 `Card not found`.
  - Devuelve `CardEventDTO[]` de todo el docket de la tarjeta, orden `at, id`, sin eventos `field`.
  - Cada evento lleva `thisCard: boolean` (el evento es de esta tarjeta).
  - Mismo texto que la pestaña History (`describe` + `· Labour table full`), hora en Winnipeg en el navegador.
- Se reutiliza `docketHistory` con opciones (`movesOnly`, `cardId`); la ruta de managers `GET /api/virtual-dockets/:wo/history` no cambia.
- **Lecturas D1:** solo al tocar `History`: los eventos de un docket (índice `idx_card_events_wo`) + la tabla `users`. Abrir la tarjeta no cuesta nada más. Sin polling.

## Web (`CardView`)

- Al final del cuerpo de la tarjeta, un botón de despliegue `History` (`aria-expanded`), cerrado al abrir la tarjeta.
- Abierto: `Loading…`, luego una lista vertical (línea a la izquierda, como DocketHistory):
  `Dec 14, 9:37 AM · Designer · Ana Pérez · Continue → Mike`
  - `Sent back` en rojo y negrita (igual que la pestaña History).
  - Los pasos de esta tarjeta llevan marca de acento (borde/punto) y el texto `This card` para lectores de pantalla.
  - Vacío: `No history yet.` Error: el mensaje en rojo.
- 375 px: el texto hace salto de línea, sin scroll lateral.
- Query `["card-history", id]`, sin `staleTime` (se recarga al volver a abrir).

## Pruebas

- Worker: Staff con su tarjeta ve el historial de todo el docket, sin `field`, con `thisCard` correcto; Staff sin la tarjeta → 404; manager ve cualquiera.
- Web: `History` cerrado no pide nada; al tocar pide `/api/cards/:id/history` y muestra las filas; `Sent back` en rojo; marca `This card`.

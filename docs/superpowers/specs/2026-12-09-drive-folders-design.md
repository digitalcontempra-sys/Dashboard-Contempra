# Carpetas de Drive elegidas por el dueño

Fecha: 2026-12-09. Rama `feature/drive-folders`. Aprobado de antemano por el dueño (chat).

## Qué

El dueño quiere que la app guarde en dos carpetas que ya existen en la cuenta conectada (`digitalcontempra@gmail.com`):

- PDFs de dockets → carpeta "DOCKETS PORTAL".
- Fotos de cards → carpeta "Photos Portal".

Con el scope `drive.file` la app sólo puede escribir en carpetas que creó o que el usuario abrió con el **Google Picker**. Elegir la carpeta en el Picker le da a la app acceso `drive.file` a esa carpeta.

## Cómo

- **Admin → Google connection:** dos filas, "Dockets folder" y "Photos folder". Cada una muestra la carpeta elegida (nombre con link a Drive) o "Default: Contempra Dockets", y un botón **Choose folder** que abre el Picker (sólo carpetas, cuenta conectada). Si hay carpeta, un botón **Use default** la quita.
- **Picker:** el navegador pide `GET /api/google/picker` (admin) = `{ apiKey, appId, accessToken }`. El access token se genera nuevo en el Worker con el refresh token guardado, **limitado a `drive.file`** (sin acceso a Sheets; nunca el token en caché del Worker), 1 h, misma cuenta conectada, sin login extra. Desconectado → 409 `Connect Google first.`; fallo de Google → 502. Sin API key / App ID configurados → 503 `The folder picker isn't set up yet.` y el botón muestra ese mensaje.
- **Guardar:** `PUT /api/google/folders` `{ kind: "dockets" | "photos", id: string | null }` (admin). El Worker comprueba con Drive (`files.get`) que la app puede abrir la carpeta, que es una carpeta, que no está en una unidad compartida y que se pueden añadir archivos (`canAddChildren`); si no, 400 `The app can't open that folder. Choose it again with Choose folder.` Guarda `{ id, name }` en `app_settings` (`drive_dockets_folder`, `drive_photos_folder`). `id: null` lo borra.
- **Estado:** `GET /api/google/status` añade `folders: { dockets, photos }` (cada uno `{ id, name, link } | null`) y `pickerReady`.

## Layout

- Con carpetas: `<Dockets folder>/<year>/<WO> - <FOR>.pdf` y `<Photos folder>/<year>/<WO> - <FOR> Photos/`. La app crea las carpetas de año dentro (con `drive.file` sólo ve las suyas: si ya existe una "2026" hecha a mano dentro, la app crea otra "2026").
- Sin carpetas: el layout actual `Contempra Dockets/<year>/…`. Nada cambia.

## Decisiones

1. **Lo ya subido no se mueve.** Un PDF que ya tiene archivo en Drive se actualiza en su sitio (mismo archivo, historial de versiones). Sólo los PDFs nuevos (o cuyo archivo se borró a mano) van a la carpeta configurada.
2. **Fotos:** un docket que ya tiene carpeta de fotos la sigue usando (todas sus fotos juntas, el link de AD no cambia). Los dockets sin carpeta de fotos la crean en la carpeta configurada, y AD (`Photos (n)`) apunta a esa carpeta nueva.
3. **Reintentos:** la carpeta se lee en el momento de cada subida, así que la cola de Drive usa la carpeta configurada en el momento del reintento.
4. **Sin caída silenciosa:** si la carpeta configurada deja de ser accesible, la subida falla (la cola reintenta; la foto muestra `Upload failed. Try again.`) en vez de mandar archivos a otro sitio. El arreglo es elegirla de nuevo o pulsar Use default.
5. **Disconnect no borra las carpetas.** Reconectar la misma cuenta las mantiene (el permiso `drive.file` sigue). Con otra cuenta hay que elegirlas de nuevo.

## Configuración en Google Cloud (proyecto `contempra-dashboard`)

1. APIs & Services → Library → **Google Picker API** → Enable.
2. Credentials → Create credentials → **API key**. Restricciones: Application restrictions = Websites, `https://dashboard-contempra.digitalcontempra.workers.dev/*` (y `http://localhost:5173/*` para pruebas locales); API restrictions = Google Picker API.
3. App ID = **Project number** (IAM & Admin → Settings, o la portada del proyecto).
4. `powershell -ExecutionPolicy Bypass -File scripts/set-google-picker.ps1` pide los dos valores (la key sin eco) y los guarda como secrets `GOOGLE_PICKER_API_KEY` y `GOOGLE_APP_ID`.

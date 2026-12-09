# Plan: Drive folders chosen by the owner

Spec: `docs/superpowers/specs/2026-12-09-drive-folders-design.md`.

1. **Gateway** (`src/worker/google/drive.ts`): `upload(…, existingId, parentId?)` and `createPhotoFolder(…, parentId?)` put the year folder under `parentId` (else the `Contempra Dockets` root); new `folderInfo(id)` (`files.get`, 404 → `DriveFileNotFoundError`, not a folder → error). Tests in `test/worker/gateways.test.ts`; fake in `test/worker/fakeGoogle.ts` records each file's / folder's parent.
2. **Settings** (`src/worker/google/driveFolders.ts`): `getDriveFolders(db)`, `setDriveFolder(db, kind, folder | null)` over `app_settings` keys `drive_dockets_folder`, `drive_photos_folder` (JSON `{ id, name }`).
3. **Uploads:** `syncDocketPdfToDrive` and `photoFolder` read the setting at upload time and pass it as `parentId`. Tests `test/worker/driveFolders.test.ts`: default layout, configured layout, in-place update untouched, retry uses the folder set at retry time, existing photo folder kept, new photo folder link.
4. **Routes** (`src/worker/routes/google.ts`): `GET /google/status` + `folders`, `pickerReady`; `GET /google/picker`; `PUT /google/folders`. Env `GOOGLE_PICKER_API_KEY?`, `GOOGLE_APP_ID?`.
5. **Web:** `src/web/google/picker.ts` (loads `apis.google.com/js/api.js`, folder-only DocsView, `setAppId`), two rows in `GoogleConnection.tsx`. Test `test/web/googleConnection.test.tsx` mocks the picker module.
6. **Script** `scripts/set-google-picker.ps1`; CLAUDE.md section 3 + Pending owner.
7. Suite, typecheck, preview at 375 px, fresh reviewer.

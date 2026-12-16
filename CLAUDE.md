# Dashboard Contempra: guide for Claude Code

Read this whole file before doing anything. It is the project's memory: what it is, how it is built, how changes are made, tested, published and pushed, and what is still pending. Keep it up to date when something here changes.

---

## 1. Ground rules (non-negotiable)

1. **Language.**
   - **Talk to the owner in Spanish, always.** Every chat reply is in Spanish, even when tools return English.
   - **Everything that ships in the project is in English.** That covers UI text, labels, errors shown to users, sheet headers, code, comments, commit messages and docs like this one.
   - The owner insisted on this repeatedly. Never reply in English.
2. **The owner approves outward actions.** Ask in chat and wait for a clear yes before each of these:
   - merging to `main`;
   - publishing to Cloudflare;
   - pushing to GitHub;
   - any one-time action on the Google Sheet.

   An approval covers that one action only. The usual flow: finish the work, show the result, ask "¿Hago merge a main y publico?", then do merge + publish + push on a yes.
3. **Free plans only.** Everything runs on the free tiers of Cloudflare Workers, D1, R2 and the Google APIs. No paid features, no Durable Objects, no WebSockets. Keep polling light.
4. **Test-driven.** Write the failing test first, watch it fail, then implement, then run the whole suite. The suite must be green before any commit.
5. **Never commit or print secrets.**
   - `.dev.vars`, `.prod.vars`, `.env*` and `fixtures/local/` are git-ignored; keep them that way.
   - Never echo token, key or password values in chat.
6. **Save tokens.**
   - One conversation per topic. Start a new chat for each new change.
   - Read only what you need: grep and read line ranges, not whole files.
   - Keep replies short.

---

## 2. What this project is

A production dashboard for **Contempra Signs** (a sign shop in Winnipeg). It sits on top of the shop's Google Sheet "Workorder Books", the work-order book everyone already uses, and adds the following:

- **Main Dashboard.** Every work order (docket), in one section each: Rush / Today, Upcoming, **New Orders**, No Due Date, **Daily Complete** (spec `2026-11-24-dashboard-sections-design.md`).
  - **New Orders:** saved with **Save as New Order** (editor, only while not in production): customer + a note in the description, nobody in Send to. Flag `virtual_dockets.new_order`; sheet K = creator, STATUS `Waiting for more info`. Its tile opens the editor. It leaves New Orders when it is handed to people.
  - **Daily Complete:** the creator's card is `Ready to close` with nobody else on the docket (done, waiting for delivery). `Close docket` (= delivered) moves it to History.
  - Order: All by creation date (newest first); Rush and Upcoming by Due Date (soonest first); New Orders and No Due Date newest first; Daily Complete longest waiting first. Coming no longer exists anywhere (`TimeBucket` = `rush_today | upcoming | no_due_date`).
  - **All dockets | My Dockets** (selector above the views, remembered per user in `localStorage` `dashboard.scope.<id>`): My Dockets = dockets whose J (Account Manager) is one of my codes (`GET /api/dockets?mine=1`). Same sections, orders and counts. Without codes: "Ask an admin to set your initials." Spec `2026-11-26-my-dockets-design.md`.
  - **My List** (third scope, `GET /api/dockets?list=1`): dockets I follow (table `docket_follows`). Bookmark button on each tile and in the docket header (`PUT`/`DELETE /api/dockets/:wo/follow`, one tap, `Add to My List` / `Remove from My List`). Personal, no alerts, no sheet writes; a closed docket stays and shows in History. List and detail carry `followed` (viewer) + `openNotes` (open notes on the docket, anyone's). Spec `2026-11-26-my-list-and-notes-design.md`.
  - **Docket notes (sticky notes)** (spec `2026-12-09-docket-sticky-notes-design.md`): the note button on a tile / docket header opens New Task Card as a note to self pinned to the docket (`task_cards.work_order`; server: self only, admin/manager only, docket must exist). They are **shared**: the yellow mark counts every open note (`openNotes`), and the detail ("Notes") lists every note of the docket, any author (`GET /api/task-cards?workOrder=`, admin/manager only): open ones newest first, then done ones (gray-green, `--note-done-*` tokens, `Done · <name> · <date>`), latest Done first. Done keeps the note. Edit / Done / Delete only for its author (server 403 `This note is not yours.`). Each docket's notes are written to the sheet's **Sticky Notes** column (L, see section 5). My Cards shows `#WO`; the opened note has `Docket #WO`. Staff have neither (no Main Dashboard).
  - **Header** (spec `2026-11-27-dashboard-header-design.md`): Winnipeg clock, three personal cards (Overdue task cards → `/my-cards?show=task`; At risk and Waiting on you → `?focus=risk|waiting`, a personal filter that replaces the scope, with a dismissible chip) and **Areas · Open board** (open cards per area → `/production?area=<roleId>`, which scrolls to and flashes that column). Data: `GET /api/dashboard/summary` (30 s, with the list); rules in `src/worker/dashboard/rules.ts`, shared by the summary and `/api/dockets?focus=`. Grid `.dash-head` in `index.css`: 5 blocks from 1680 px, areas under the cards below that, collapsible areas on phones.
  - Each tile (and the docket header, "Now with") shows who has it now, per area. It also has On Hold and History views, an account-manager filter and search. The **Account Manager filter** lists only "All Account Managers" and each person with codes once by name (A-Z; `am=u:<userId>` = all their codes). Codes in J nobody owns (CF, MN) get no option; their dockets show under All. `am=<code>` is still accepted (old links). `GET /api/account-managers` = `{ people }`. Spec `2026-11-30-account-manager-names-design.md`. The docket detail links to the editor with **Edit Docket** (pencil icon) and offers **Download PDF**; it has no Drive button (the Drive copy stays as a backup).
- **Non Billed Jobs** (`/non-billed`, Admin/Manager; spec `2026-11-30-non-billed-table-design.md`): tabs Ready to Bill / Open – Not Billed, search, Account Manager filter, then a table (checkbox | WO | Customer | Project | AM | Date | Due Date | Status pill | Days | Quote/PO/Deposit). `GET /api/non-billed?tab=&am=&q=` returns **every** filtered row of the tab plus both tab counts (`{ items, counts }`, ETag → 304); sort (WO, Customer, Date, Due Date, Days; default Days desc = oldest first), pages (25/50/100, `localStorage` `nonBilled.pageSize`), selection (header checkbox = all filtered rows; cleared on tab/filter change) and **Export to Excel** all run in the browser (rules in `src/shared/nonBilledTable.ts`). Export: marked rows, else every filtered row of the tab; `exceljs` 4.4.0 pinned, lazy chunk (`src/web/billing/exportXlsx.ts`); `ready-to-bill-YYYY-MM-DD.xlsx` / `not-billed-…` (Winnipeg date). Phones: WO above Customer; Date/Due from `md`, Project/Quote from `xl`. Pill tokens `--pill-{ok,hold,open}-{bg,ink}` (AA test).
- **Virtual Docket.** A replica of the paper docket form that writes the docket's row to the sheet, renders a PDF in the browser and stores it in R2 and Google Drive. Dockets can be cancelled, moved to Trash and restored.
- **Production cards (hand to hand, like the paper docket).** The creator sends the new docket to one or more people, each with a `What to do` note. Each card belongs to one person, in one area (or `General` for people without one), with:
  - required fields (★);
  - no `I'm on it` (removed 2026-12-16, spec `2026-12-16-no-claim-and-priorities-design.md`: a card is already its person's; `POST /api/cards/:id/claim` is gone, `cards.claimed_by` is ignored); `Continue →` (to one or more people, each with `What to do`), `Done` (back to the creator), `← Send back` (with a reason, to whoever handed it over);
  - `Proof sent` (Designer) / `Sample sent` (Printer Roll, Printer FB, Laminate Roll, Liquid Lam): the card **stays with its person**, waiting for the client (`cards.waiting_client` = `proof` | `sample`, tag `Waiting for client`; K = that person, STATUS `Waiting for design/sample approval`; Tracking `proof sent to client`). `Approved` (`POST /api/cards/:id/approved`) ends the wait (Designer: also `Proof approved`); Continue / Done are blocked until then; no LABOUR row. Proof sent needs `Designed` or `Exported` + `File name`. Old dockets whose creator's card waits (`waiting_design` / `waiting_sample`) still finish with `Approved → Continue`. Spec `2026-12-14-quick-fixes-design.md`;
  - **Designer** has `Designed` or `Exported` (one is enough, `oneOf` in `FieldSpec`) and `File name` ★ (prefilled from the docket's SAVED AS on a new designer card). Every card, its tile and Read Docket show `File: <name>` (`header.fileName` / `fileName`: newest designer card's File name, else SAVED AS);
  - Material fields use `Combobox` (`src/web/components/Combobox.tsx`): round arrow always visible, typing filters, free text allowed;
  - on the creator's card: `Close docket` (when `Ready to close`) or `Approved → Continue`;
  - Admin `Restore` (Production tab of a docket; it also reopens a taken-back card);
  - **Now with** (Edit Docket, docket in production, Admin/Manager; spec `2026-12-08-now-with-reassign-design.md`): the active hand-off cards (not the creator's) with **Reassign** (same area, people/teams found with "Search people", optional note = new What to do; fields kept, Starting for the new owner), **Take back** (confirm; the card becomes `done` + `withdrawn_at`, shown as `Taken back`; the creator's card reactivates) and **Send to someone else** (HandoffPicker, cards from the creator's card). Routes `GET /api/virtual-dockets/:wo/now-with`, `POST /api/virtual-dockets/:wo/send`, `POST /api/cards/:id/reassign`, `POST /api/cards/:id/take-back` (403 Staff, 409 stale version). Whoever loses the card gets a notice (`card_notices`, in `/api/my-cards/summary` `notices` + `newCount`; My Cards banner, `Got it` → `POST /api/card-notices/seen`);
  - a full history; **History on the card** (spec `2026-12-16-card-history-design.md`): a `History` disclosure at the end of every card, closed by default, loads `GET /api/cards/:id/history` only when opened (anyone who can open the card, Staff included; else 404): the whole docket's moves oldest first, no field updates (`field` events), `thisCard` marks this card's steps (accent dot), Send back in red.
  - **Labour autofill** (spec `2026-12-08-labour-autofill-design.md`): Done / Continue / Proof sent / Sample sent on a production card (not the creator's) fill the docket's next empty LABOUR row (name = first name of the person the card was sent to; a team card: the member who moved it; work = area label, `Printer Roll · <machine>`; hrs empty; Winnipeg date) in the same batch as the move, guarded by `virtual_dockets.version`. A row is empty only when all four cells are; hand-written rows are never touched; a full table adds `· Labour table full` to the move's History line (`labourFull` in the event detail). Each fill bumps `version` (stale PDF) and logs `{ version, index, row }` in `virtual_dockets.labour_fills` (last 16). `PUT /api/virtual-dockets/:wo` with an older version merges those rows instead of a 409 when only fills happened since (`mergeLabourFills`, `src/shared/labour.ts`); Restore draft merges them too. A manager's Download / View PDF of a stale PDF uploads the fresh render (R2 + Drive); `PUT …/pdf?version=` of a version other than the docket's is refused (409), so a cached copy never replaces a newer one.
  - **Read Docket** (button in the card header): a read-only panel with the docket grouped (Customer, Dates, Work, Address & service, Order, Notes from the sheet, **Packed at**; no Link: the dashboard shows no Drive links, column P keeps it in the sheet) and **View PDF**. It never shows prices; Staff get a fresh price-free PDF. Spec `2026-11-24-read-docket-design.md`.
- **Production Board** (managers; spec `2026-11-30-production-board-areas-design.md`): no side scroll. Header = Clock, filters (Area, Person, Search, bucket chips) and the `AreaMenu` in select mode (All areas, every area, General; folded on phones, `production.areasOpen`). **All areas** = one summary card per area (General last, gray): total, Rush/Today, Overdue, waiting / in progress, sent back, oldest, people (`src/shared/boardAreas.ts`, computed in the browser from the one board list, so filters change the counts). **One area** (`?area=<roleId>`, the source of truth for dropdown + menu; Back returns to All areas) = its cards in the My Cards grid, Rush/Today → Overdue → due date → undated. Skeleton while loading.
- **Notifications.** A chime, a pulsing badge and the tab title. On iPhone, sound needs a tap first, so the app shows "Tap anywhere to turn on sound".
- **Task Cards.** Yellow sticky notes from one person to another, with Done. My Cards has the filter All / Docket cards / Task cards / Sent by me / History.
  - **Several people** (spec `2026-12-16-sticky-notes-b-design.md`): To takes chips; `POST /api/task-cards` with `toUserIds` (1–20, active, no repeats) makes **one copy each** (own Done / Edit / Delete) and answers the list; `toUserId` still makes one card. Toast `Task sent to 3 people`.
  - **Docket note notices:** creating or editing a docket note puts a `card_notices` line (My Cards banner, badge, chime, `Got it`) for everyone involved except the author: anyone with a card on the docket (`cards.assignee_ids`, any status), its creator and the owner of J's code; Staff included. Text `#WO · New note from Ana: …` / `#WO · Note edited by Ana: …` (note cut to 140). Done / Delete tell nobody. Migration 0027 dropped `card_notices`' reference to `virtual_dockets` (notes can sit on sheet-only dockets); the Trash purge deletes a docket's notices itself.
  - A person can write a **note to self** ("Me" first in the To list). It is seen from the start and sets `done_seen_at` on Done, so it raises no badge, chime or done alert. It is left out of Sent by me.
  - **Edit:** the creator edits text and due date of an open Task Card (`PUT /api/task-cards/:id` `{ note, dueKind, dueDate }`; 403 not the creator, 409 `Only open tasks can be edited.`): `Edit` in the task view, Sent by me and docket notes opens the same form titled `Edit Task Card`. One for someone else becomes new again for them (`seen_at = NULL`: badge + chime). `edited_at` → `Edited` tag.
  - **History** lists every finished Task Card I sent or received (labels `Sent by me`, `Sent by <name>`, `Note to self`), newest `done_at` first, 50 per page with Show more (`GET /api/task-cards?box=history&page=N`).
  - **Scheduled tasks** (spec `2026-12-14-scheduled-tasks-design.md`, migration 0026): New Task Card → **Repeat** `Never` · `Every weekday` (Mon–Fri) · `Weekly` · `Monthly`, with Starts / Ends (calendar) / Time (default 07:00 Winnipeg) and one or more people (chips). Weekly = Starts' weekday, Monthly = Starts' day of month (last day in shorter months); a Saturday/Sunday moves to Monday (label says so: `Every Monday`). Table `scheduled_tasks` (`to_user_ids` JSON, `last_date` = last Winnipeg day the cron handled, `paused_at`, `deleted_at`); rules in `src/shared/scheduledTasks.ts`. The 5-minute cron runs `generateScheduledTasks` (`src/worker/tasks/scheduled.ts`) **before** the sheet check: one Task Card per active recipient (`task_cards.schedule_id`, `due_kind 'date'`, `due_date` = that day, new: badge + chime even for myself), once a day after its time; missed past days are never made; a deactivated creator's schedules make none. Cards show `Repeats · <label>`; open after their day = `overdue` (DTO) → `Overdue · Mon Dec 14` and a slow 3 s blink (`animate-blink-slow`, none with reduced motion); no Edit/Delete on them. Done gives the creator no alert; scheduled cards are left out of the creator's Sent by me and History. My Cards → **Scheduled** (`?show=scheduled`): my schedules (Admin: all, `By <name>`) with `Next: <day>`; open one for Edit (title `Edit Scheduled Task`; future cards only), Pause / Resume, Delete (soft; cards stay) and its History (`<day> · <name> · Done Mon 9:40 AM` / `Open`, red when overdue; 50 per page). Routes `GET/POST /api/scheduled-tasks`, `PUT/DELETE /api/scheduled-tasks/:id`, `POST …/:id/pause|resume`, `GET …/:id/history?page=N` (creator or Admin; 403 `This schedule is not yours.`).
- **Card photos** (Installer, Measure, Finishing / Packaging). Taken with the phone camera, resized in the browser, uploaded to one Drive folder per docket. Thumbnails are kept in R2. Adding or removing one logs `Updated Photos (n)` in History.
  - **Packed at** (spec `2026-11-30-packaging-photos-design.md`): Finishing's Photos sit under "I left this job at… ★" (unchanged; it still blocks Continue/Done). `packed` (`src/worker/cards/packed.ts`) in `GET /api/virtual-dockets/:wo` and `GET /api/dockets/:wo` lists each Finishing card with a location or photos; Read Docket and the docket detail (Details) show it as "Packed at" with thumbnails from `GET /api/virtual-dockets/:wo/photos/:id/thumb` (any signed-in user, Finishing photos only). History shows `Updated I left this job at… (<text>)`.
- **Area colors** with a legend, current-area chips on the Main Dashboard, and white cards even in dark mode.
- **User codes (Initials)** = the codes people type in sheet column J (table `user_codes`, one owner per code, the first is the main one; Admin → Users → Initials). A docket created in the portal gets SALESPERSON (J) = the creator's main code (read-only; 400 `Ask an admin to set your initials first.` without one). Editing never changes SALESPERSON.
- **Staff accounts** with three access levels:
  - Admin: everything, including users.
  - Manager: all work orders and billing.
  - Staff: only their own cards.
- **Production roles:** Designer, Printer Roll, Printer FB, Laminate Roll, Contour Cut, Liquid Lam, Colex, Finishing / Packaging, Installer, Measure (site measurements; fields like Installer, photos too), Sub Contract (work sent out: Subcontractor ★, Work sent ★, Sent out, Expected back, Received back ★, Notes).
  - **Sub Contract:** all admins and managers have it; only an admin or manager can send work to it (server 403, hidden in Send to for Staff). It is not anyone's "own" area: a manager who only has it still gets a General card by default (`homeAreas`).
- **Installer teams** (Team A, Team B…): Admin → Teams (`/api/teams`, tables `teams` + `team_members`). Send to → a team gives **one** Installer card to all members (`cards.team_id`, members copied into `assignee_ids`); any member can save fields and move it; the first move takes it (the others get 409 `This card was already moved by <name>.`). Sheet K / Assigned / Install cell and Docket Tracking show the team name while it is active. Spec `2026-11-24-subcontract-and-teams-design.md`.
- **WhatsApp Assistant** (Contempra Assistant, live pilot since 2026-12-11; see section 5 "WhatsApp Assistant"): an employee sends a WhatsApp text or voice note, a separate Worker (`contempra-assistant`) transcribes and interprets it, shows a draft, and on explicit confirmation calls this Worker's private RPC `AssistantService.createDocket`. The docket is created by the same `createDocket` engine as the portal, saved as a **New Order** (no Send to) with J = the sender's main code. Handoff report: `docs/whatsapp-assistant-handoff-2026-12-11.md`.

---

## 3. Where things are

| What | Where |
|---|---|
| Project folder (Windows) | `C:\Users\meinrad\Documents\GitHub\Dashboard Contempra` |
| Same folder in Git Bash | `/c/Users/meinrad/Documents/GitHub/Dashboard Contempra` |
| GitHub repo | `https://github.com/digitalcontempra-sys/Dashboard-Contempra` (branch `main`, git user `digitalcontempra-sys`) |
| Live app | `https://dashboard-contempra.digitalcontempra.workers.dev` |
| Cloudflare Worker | `dashboard-contempra` (account of `digitalcontempra@gmail.com`) |
| D1 database | `dashboard-contempra`, id `fecb7963-b1d0-4519-8760-75b3bd214e91` |
| R2 bucket | `contempra-dockets` (binding `DOCKETS_BUCKET`): docket PDFs `dockets/<WO>.pdf`, photo thumbnails `photo-thumbs/<id>.jpg` |
| Google account (sheet owner) | `digitalcontempra@gmail.com`, connected through OAuth in Admin → Google connection |
| Google Cloud project | "Contempra Dashboard" (`contempra-dashboard`), OAuth app "In production" (unverified) |
| Connected sheet **today** | The real **Workorder Books** (connected 2026-12-09, production columns set up, first load done). Before it: **Workorder Books TEST** (id `11hwLecfxLJsnxqYddXubic6x8baThKgcDY1SBEFtrtM`), whose data was deleted from D1 and R2 in the go-live reset. D1 Time Travel bookmark taken just before the reset: `000008de-00000016-0000513c-6ff693cb9e5a886de21776e54e6d1820` |
| WhatsApp Assistant Worker | `contempra-assistant` (edited in the Cloudflare editor, **not in this repo**; v0.5). Own D1 `contempra-assistant-db` (`pending_dockets`, `processed_messages`), Workers AI (Whisper + Llama 3.3), Meta WhatsApp Cloud API (Graph v27.0). Bindings: `DASHBOARD` (service `dashboard-contempra`, default entrypoint) and `ASSISTANT` (service `dashboard-contempra`, named entrypoint `AssistantService`): never swap them. Its secrets/vars (`META_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ALLOWED_PHONE`, `ASSISTANT_WRITE_ENABLED`) live in Cloudflare only |
| Go-live reset | `scripts/go-live-reset.sql` (D1; keeps users, codes, teams, sessions, the Google token and the chosen Drive folders), `scripts/go-live-reset-r2.mjs collect` / `delete` (R2 keys from `scripts/go-live-r2-keys.sql`, collected before the D1 reset), `scripts/go-live-counts.sql` (row counts). It drops and recreates `dockets` (no written rows per docket); keep it in step with any migration on `dockets` (`test/worker/goLiveReset.test.ts` compares `sqlite_master`) |
| Drive layout | Folders chosen in Admin → Google connection (Google Picker; `app_settings` `drive_dockets_folder` / `drive_photos_folder` = `{ id, name }`): `<Dockets folder>/<year>/<WO> - <FOR>.pdf` and `<Photos folder>/<year>/<WO> - <FOR> Photos/`. Without a chosen folder: the app's own `Contempra Dockets/<year>/…`. The folder is read at upload time (queue retries use the current one). Files already in Drive are never moved: a PDF is updated in place, a docket with a photo folder keeps it (AD links it). Owner's targets: "DOCKETS PORTAL" and "Photos Portal". Spec `2026-12-09-drive-folders-design.md` |
| Google Picker | Worker secrets `GOOGLE_PICKER_API_KEY` (browser API key, Picker API only, referrer-restricted) + `GOOGLE_APP_ID` (project number), set with `scripts/set-google-picker.ps1`. `GET /api/google/picker` (admin, no-store) hands the browser `{ apiKey, appId, accessToken }`: a fresh token minted from the stored refresh token **limited to `drive.file`** (`mintScopedAccessToken`, never the Worker's cached full-scope token). `PUT /api/google/folders` checks with Drive `files.get` that it is a folder, not in a shared drive, and `canAddChildren` before saving. Photo-folder creation runs under the `drive` lock (no duplicate year folders); only a 404 on upload replaces a docket's photo folder |
| Specs (design docs, in Spanish) | `docs/superpowers/specs/` |
| Implementation plans | `docs/superpowers/plans/` |

---

## 4. Stack and architecture

- **One Cloudflare Worker** serves both the API and the web app:
  - Hono API under `/api/*`, entry `src/worker/index.ts`.
  - React SPA through Workers Static Assets (`run_worker_first: ["/api/*"]`, SPA fallback).
- **Web:** React 18, React Router 6, TanStack Query 5, Tailwind v4, built with Vite (`@cloudflare/vite-plugin`).
  - Design: "light glass", Apple-style, square tiles. Brand red is `#CC1428`.
  - Tokens live in `src/web/index.css`: primitives → semantic → component.
  - Custom utilities use `@utility`, not `@apply` of custom classes.
- **Data:** D1 (SQLite) holds the app's own data plus a mirror of the sheet (`dockets` table).
  - The Google Sheet stays the shop's source of truth for columns A–P, except K (ROLE), which the dashboard writes for dockets with cards.
  - Columns Q–AD are written only by the dashboard.
- **Google:** OAuth with the sheet owner's Gmail.
  - Scopes: `openid email spreadsheets drive.file`.
  - The refresh token is AES-GCM encrypted with the `TOKEN_KEY` secret.
  - Gateways: `src/worker/google/{sheets,drive,oauth,gateways}.ts`; chosen Drive folders + Picker config in `driveFolders.ts`. Tests swap in fakes with `__setTestGateways`.
  - `drive.file` only lets the app see files it created or that the owner picked in the Google Picker (`src/web/google/picker.ts`). A "2026" folder made by hand inside a chosen folder is invisible to the app, so it makes its own.
- **Crons** (`wrangler.jsonc`):
  - `*/5 * * * *`: scheduled Task Cards (always, even with no sheet), then incremental sheet sync, retries for Drive PDF copies, retries for card → sheet writes.
  - `0 8 * * *` (3 AM Winnipeg): nightly reconcile and Trash purge.
- **PDF:** rendered in the browser with `@react-pdf/renderer` (lazy chunk) and uploaded with `PUT /api/virtual-dockets/:wo/pdf`. The Drive copy happens in the background, with retries.

### Directory map

```
src/shared/            pure rules shared by worker + web
  rules.ts             status, billing, time buckets, Winnipeg dates
  docketForm.ts        docket form model, totals, sheet cell mapping, money format
  cards.ts             roles, areas, colors, card fields per role, Continue blockers, normalizeJob, sheet cell text
  labour.ts            LABOUR autofill rules: empty row, work text, merge of server fills into a draft
  taskCards.ts         task card due → time bucket
  scheduledTasks.ts    scheduled tasks: occurs-on / next day (weekend → Monday), labels, Winnipeg clock
  stickyNotes.ts       docket notes order + the sheet's Sticky Notes cell text
  staffRoster.ts       approved staff list for the Admin "Import staff" tool
  types.ts             DTOs
src/worker/
  index.ts             routes mount order + cron handler
  routes/              auth, users, staffImport, dockets, virtualDockets, cards, cardPhotos, taskCards, scheduledTasks, google, sync
  tasks/scheduled.ts   cron: makes the day's scheduled Task Cards
  assistant/service.ts WhatsApp Assistant: AssistantService (RPC entrypoint, exported from index.ts), resolveAssistantUser, createAssistantDocket
  cards/               service (reconcile route → cards), actions (fields/continue/send back), read (My Cards, Board, history), dto, sheetSync (Q–AD + Production tab + queue)
  dockets/             service (create/edit/cancel/trash), pdf, lock (D1 lease), errors
  google/              oauth, sheets gateway, drive gateway
  sheet/               raw sheet reading + row mapping (A–P)
  sync/                incremental + nightly sync
  users/codes.ts       user codes (sheet J initials): normalize, check owner, replace
src/web/
  pages/               Dashboard, MyCards, ProductionBoard, DocketEditor, AdminUsers, ImportStaff, ProductionColumns, ChangePassword, NonBilled, NeedsReview, Trash, Login, GoogleConnection
  cards/               CardTile, CardView, fields, PhotoField, resizePhoto, chime, useCardAlerts
  tasks/               NewTaskCard (incl. Repeat), TaskCards (tile, view, Sent by me), ScheduledTasks (Scheduled list, view, history)
  components/          Layout (nav, badge, sound toggle), DocketList, DocketDetail (tabs), DocketHistory, AreaChip/AreaLegend, BucketChip
  billing/             NonBilledTable, Pagination, exportXlsx (Non Billed Jobs)
  docket/              DocketPaper (paper replica), ProductionPanel (route editor), DocketPdf, afterSave
migrations/            0001–0029 (D1; 0022–0023 = WhatsApp Assistant, 0024 = docket sticky notes, 0025 = cards.waiting_client + cards trigger, 0026 = scheduled_tasks + task_cards.schedule_id, 0027 = card_notices without the virtual_dockets reference, 0028 = due levels in dockets.due_rush, 0029 = task_cards rebuilt for priority / low_priority). Add new ones as 0030_*.sql; never edit an applied one
data/catalogs/         material lists: roll-print, flatbed (Print FB), laminate (Laminate Roll)
scripts/               publish.ps1, set-google-secrets.ps1, set-google-picker.ps1, dev-setup.mjs, create-admin.mjs, import-fixture.mjs, xlsx_to_values.py, go-live-reset.sql / go-live-reset-r2.mjs / go-live-r2-keys.sql / go-live-counts.sql
test/                  shared/ (pure), worker/ (vitest-pool-workers + fakes), web/ (jsdom + mockApi)
```

---

## 5. Key domain rules (do not break)

- **Sheet columns A–P (tab `Contempra`):** Date, Due Date, Work Order, COMP, HOLD, #, Customer, Project, Address, Account Manager, ROLE, Inv, Inv/Date, Quote/PO/Deposit, Notes, LINK.
  - Rows are always located by Work Order (column C), never by a cached row number.
  - Every app write to the sheet runs inside `withLock(db, "sheet")`. The row is re-read before writing.
- **Columns Q–AD** (written only by the dashboard). Layout version `v8` (v6 added Measure, v7 Sub Contract, v8 the Sticky Notes column in L), stored in `app_settings.production_columns`:

  | Q | R | S | T | U | V | W | X | Y | Z | AA | AB | AC | AD |
  |---|---|---|---|---|---|---|---|---|---|---|---|---|
  | Stage | Design | Print Roll | Print FB | Laminate | Contour Cut | Liquid Lam | Colex | Finishing | Install | Measure | Sub Contract | Assigned | Photos |

  - AD holds `=HYPERLINK(folder,"Photos (n)")`, written with USER_ENTERED.
  - **If you change this layout:** bump `PRODUCTION_COLUMNS_VERSION` in `src/worker/cards/sheetSync.ts` and keep the in-place upgrade path. After publishing, the owner must press **Admin → Set up production columns** again; until then, sheet writes stay queued.
  - The first setup copies the old Q–Y to the tab `Legacy Q-Y`.
- **Inserted columns after ROLE (v5 STATUS, v8 Sticky Notes).** Set up inserts real columns after K: **L = Sticky Notes**, **M = STATUS**; Inv…LINK move to N–R and Stage…Photos to S–AF. A v5–v7 sheet (STATUS in L) only gets L inserted (STATUS moves to M by itself; Q–AD cells stay). The code still uses the original letters (A–P, Q–AD): `src/worker/sheet/layout.ts` keeps the layout as a list of inserted columns (`[]`, `["STATUS"]`, `["STICKY_NOTES", "STATUS"]`) and translates when the connected sheet has them (`app_settings.status_column` / `notes_column` = that sheet's id). `getGateways(env).sheet` and the sync reader (`readContempra`) translate; `getRawGateways` does not (only for inserting columns). Logical cell keys `STICKY_NOTES` and `STATUS` write their column (dropped while it does not exist). Never hard-code the shifted letters; tests use `FakeSheet.logical()` / `cell(wo, header)`.
- **Sticky Notes (L)** is written only by the portal: one line per docket note, open ones first (`JB: text`, JB = the author's main code, else first name), then done ones (`✓ JB: text`). Creating, editing, Done or deleting a docket note queues the docket (`card_sheet_queue`); a docket without cards that is not a New Order gets only that cell.
- **Column K (ROLE) + STATUS** show who has the docket now and in what state, in the same order: per active card, its team or assignees, else its area label (`Starting`, or `Returned` after a send back). The creator's card shows `Ready to close`, `Waiting for design approval` or `Waiting for sample approval`. All cards done (closed) → K is whoever closed it, STATUS `Done`. A docket without cards keeps its K. Staff no longer type in K.
- **`Production` tab:** one row per card (Work Order, Job, Step, Role, Assigned To, Status, Fields, Returned Reason, Updated By, Updated At).
- **`Docket Tracking` tab** (from `v4`): one row per docket (Work Order, Customer, Tracking). Tracking is one cell, one line per event, Winnipeg time, e.g. `Ira - received from Mike - November 23 2026 - 9:37 AM`. Lines: `created` (from `virtual_dockets`), `received from <name>` (`activated`), `started` (`claimed`, old events only), `sent to <name> (<what to do>)` (`continued`), `returned to <name> (<reason>)` (`sent_back`), `done, back to <creator>`, `proof sent, back to …`, `sample sent, back to …`, `approved`, `closed`, `restored`, `reassigned to <name> (<note>)` (`reassigned`), `took back from <name>` (`taken_back`). Old-route events keep their old text (`received`, `sent to <area>`, `done`). `Legacy Q-Y` is never touched again.
- **Card → sheet writes go through a queue (`card_sheet_queue`).** D1 commits first. Then `flushCardSheet` runs in `waitUntil`, and the cron retries failures. Google being down never blocks production.
- **Hand-off rules** (`src/worker/cards/handoff.ts`, pure rules in `src/shared/handoff.ts`, spec `2026-11-23-docket-handoff-flow-design.md`):
  - Hand-off cards have `handoff = 1`, one person in `assignee_ids`, `from_user_id` / `from_card_id` (who handed it over) and `instruction`. New cards use `job_sort = 0`, `step = max + 1`.
  - One **creator card** per docket (`stage` not null, role `general`, assigned to `virtual_dockets.created_by`): Done / Proof sent / Sample sent reactivate it. `ready_to_close` never hides a waiting approval.
  - Send back parks my card (`waiting`) and reopens the `from_card`; a later Continue to the same person + area reuses the parked card (fields kept).
  - Close docket: only on `ready_to_close`, only when no other card is active; sets COMP. Restore (Admin) reopens a done card; on a closed docket it clears COMP (`queue comp: 0`).
  - A card naming people is theirs whatever their areas (`canAct`, `visibleTo`); a team card (`[]`, old routes) is for the area's people.
  - Every move bumps the card's `version`. A second concurrent move gets 409 `This card was already moved by <name>.`
  - **Old routes:** the API still accepts `jobs` (route cards, `handoff = 0`), only for old data and tests; the app sends `handoff` instead. Editing a docket without `jobs` leaves its cards alone. Old `waiting` route cards are dropped at the first hand-off move.
- **Continue blockers** live in `src/shared/cards.ts` (`continueBlocker`). The server enforces them on Continue and Done (not on the creator's card); Proof sent has its own `approvalBlocker` (`src/shared/handoff.ts`); the UI shows the same message.
- **Priorities** (spec `2026-12-16-no-claim-and-priorities-design.md`): REQUIRED / Due Date (B) = a date or `Low Priority` / `Priority` / `Rush`; the editor's `Today` writes today's date. `dueLevel()` (`src/shared/rules.ts`) reads B: rush/asap/now → 1 (Rush), priority → 2, low priority → 3, kept in `dockets.due_rush` (0 = nothing). Rush → Rush / Today; Priority and Low Priority → Upcoming after the dated ones (Priority first, each newest first). Old RUSH / ASAP / NOW show and save as `Rush`. Task Cards: When = Low Priority / Priority (default) / Rush / Today / Date (old `none` cards still work); Priority and Low Priority group as Upcoming, after dated tasks.
- **Docket completion:** only `Close docket` sets COMP (column D). Designer `On hold` sets HOLD (column E).
- **Field saves** are debounced 1 s in the UI. They reach the sheet on the 5-minute cron; moves (continue, send back) write at once.
- **Dates:** always calendar inputs (`type="date"`, stored as YYYY-MM-DD). The server rejects free-text dates.
- **Passwords:** PBKDF2-SHA256 hashes in D1 `users.password_hash`. Nobody can read them.
  - Imported or reset accounts have `must_change_password = 1`. Until it is cleared, every API call except `/api/auth/me`, `/api/auth/change-password` and `/api/auth/logout` returns 403.
- **Prices never reach Staff** (form costs, totals, the PDF with prices).

### WhatsApp Assistant (do not break)

- **Every deploy must keep `export { AssistantService } from "./assistant/service"` in `src/worker/index.ts`.** Without it the assistant's `ASSISTANT` binding breaks. Check the built output exports it before publishing.
- **RPC contract** (`src/worker/assistant/service.ts`, `class AssistantService extends WorkerEntrypoint<Env>`). Change it only together with the WhatsApp Worker:
  - `health()` → `{ ok, service, version, writeEnabled }`;
  - `authorize(phone)` → `{ authorized: true, fullName, accountManager }` | `{ authorized: false, message }`;
  - `createDocket(phone, { requestId, customer?, project, order_date, due_date?, address? })` → `{ ok: true, workOrder }` | `{ ok: false, status, message }`. Expected failures are returned, never thrown.
  - Dates are calendar `YYYY-MM-DD`; `due_date` also accepts `RUSH`, `ASAP`, `NOW` (written as `Rush`) or blank. `requestId` 1–128 of `[A-Za-z0-9_-]` (the draft UUID; retries keep it). Limits: customer 300, project 3500, address 500.
- **Authorization** (`resolveAssistantUser`, checked again at creation): digits-only international phone, an enabled row in `assistant_users`, an active user without a forced password change, Admin or Manager, and at least one code in `user_codes` (the first becomes sheet J). The caller never chooses the user or the Account Manager.
- **Write switch:** Worker variable `ASSISTANT_WRITE_ENABLED` (set in the Cloudflare dashboard, both Workers). Only the exact string `true` allows writes. `publish.ps1` deploys with `--keep-vars` so a publish never drops it; after any deploy check both flags with `test assistant` on WhatsApp (read-only). To pause: turn the WhatsApp Worker flag off first, then this one. Never disable normal portal creation.
- **Creation path:** `createDocket(env, user, { form, newOrder: true }, { allowMissingCustomer: true, onWorkOrderReserved })`. `allowMissingCustomer` exists only for the RPC; no HTTP route may pass it. `onWorkOrderReserved` records the number in `assistant_requests` before Google is called; on a failed or ambiguous sheet write the `saving` reservation is kept and the request becomes `needs_review` (never reuse the number, never retry with a new `requestId`). Then `flushCardSheet` runs. No PDF is rendered by the assistant.
- **Idempotency** (`assistant_requests`, migration 0023): `request_id` primary key, SHA-256 of the cleaned payload, `status` `processing | created | needs_review`, unique `work_order`. Same id + same user + same payload → same Work Order; anything else → 409.
- **Phone mappings** (`assistant_users`, migration 0022): add a row only after the owner approves the phone-to-user pairing. The WhatsApp Worker still has its own single-number allowlist (`WHATSAPP_ALLOWED_PHONE`); multi-user needs its v0.6 change (`WHATSAPP_ALLOWED_PHONES`). Never put phone numbers, tokens or customer data in this repo.

---

## 6. Workflow for any change

1. **Small fix** (a copy tweak, one component):
   1. Confirm the behavior with the owner in one or two lines (Spanish).
   2. Write the test first, implement, run the whole suite.
   3. Commit, then ask to publish.
2. **New feature:**
   1. Ask the owner focused questions one at a time.
   2. Write a short spec in `docs/superpowers/specs/YYYY-MM-DD-<topic>-design.md` (Spanish; UI strings in English) and get the owner's approval.
   3. Write the plan in `docs/superpowers/plans/`.
   4. Implement on a branch `feature/<name>` with TDD, committing as you go.
   5. Have a fresh reviewer check the whole branch, and fix what it finds that matters.
   6. Ask "¿Hago merge a main y publico?"
3. **Verification before saying "done":**
   - `npx vitest run` passes (today 870 tests).
   - `npm run typecheck` is clean.
   - For UI changes, check the page in the local preview, including phone width 375 px: no horizontal scroll.
4. **Commit messages:**
   - English, conventional style (`feat: …`, `fix: …`, `docs: …`, `chore: …`).
   - End every commit message with:

     ```
     Co-Authored-By: Claude <noreply@anthropic.com>
     ```

---

## 7. Commands

Run these from the project folder. In Git Bash: `cd "/c/Users/meinrad/Documents/GitHub/Dashboard Contempra"`.

```bash
npm install                 # once, or after dependency changes
npx vitest run              # whole test suite (worker + web + shared projects)
npx vitest run test/web/myCards.test.tsx   # one file
npm run typecheck           # tsc for worker + web
npm run build               # typecheck + vite build
npm run dev                 # local dev server (Vite + local Worker + local D1), http://localhost:5173
```

**Local development notes:**
- `.dev.vars` (git-ignored) holds local secrets: `SETUP_TOKEN`, `DEV_ADMIN_USER`, `DEV_ADMIN_PASSWORD`, `TOKEN_KEY`.
- Apply migrations to the local DB with `npx wrangler d1 migrations apply dashboard-contempra --local`.
- Google is **not** connected locally, so anything that writes to the sheet or Drive fails locally. Saving a docket and uploading a photo only work online. To check card UI locally, seed rows with `npx wrangler d1 execute dashboard-contempra --local --file <sql>`.
- If a new API route returns 404 locally, restart the dev server: the Worker does not always hot-reload new route files.

---

## 8. Publishing (Cloudflare): exact flow

**Only after the owner says yes.** Always from `main`, with the suite green.

```powershell
powershell -ExecutionPolicy Bypass -File scripts/publish.ps1
```

What `scripts/publish.ps1` does:
1. **TOKEN_KEY.** Uploads it only the first time. The backup is in the git-ignored `.prod.vars`. Never regenerate it: that breaks the stored Google token. `-ResendKey` re-uploads the saved one.
2. **Migrations.** Applies pending D1 migrations to production (`wrangler d1 migrations apply dashboard-contempra --remote`).
3. **Deploy.** Runs `npm run build` + `wrangler deploy --keep-vars` (keeps `ASSISTANT_WRITE_ENABLED` and any other variable set in the Cloudflare dashboard).

Each network step is retried 3 times.

**Known issues and fixes:**
- **"fetch failed" / ETIMEDOUT / "auth token has expired and could not be refreshed".**
  - On slow connections, Node gives up on each connection attempt after 250 ms. The script already sets `NODE_OPTIONS=--dns-result-order=ipv4first --network-family-autoselection-attempt-timeout=3000`. If you run wrangler by hand, set the same variable.
  - When Claude Code runs the script, it may need to run **outside the sandbox**, because the sandbox can block Node's network.
  - If wrangler says you are not logged in, run `npx wrangler login` (the owner signs in in the browser), then publish again.
- **Output noise.** PowerShell prints `NativeCommandError` lines for wrangler's stderr. They are harmless. Look for `Done: https://dashboard-contempra…` and `exit 0`.
- **Check after publishing:** `GET /api/health` returns 200. New routes return 401 (not 404) without a session. Then `test assistant` on WhatsApp must answer Connected / Enabled / Enabled / Authorized.
- **Never deploy a branch that lacks `AssistantService`** (any branch cut from main before 2026-12-11). Rebase it on main first.

After a publish that changed the sheet layout (Q–AD), remind the owner to press **Admin → Set up production columns**.

---

## 9. Pushing to GitHub: exact flow

**Only after the owner says yes** (usually together with "merge y publica").

```bash
git checkout main
git merge --no-edit feature/<name>     # if work was on a branch
npx vitest run                          # must be green on main
git branch -d feature/<name>
git push origin main
```

- Credentials are already stored on this PC. If a push asks for them, stop and ask the owner; never guess.
- Never force-push. Never rewrite published history.
- `CRLF will be replaced by LF` warnings are normal on Windows.

**Usual order after a yes:** merge → tests on main → publish → push → tell the owner what to check (in Spanish).

---

## 10. Testing tips (learned the hard way)

- **Worker tests** (`test/worker/`) run in the Workers runtime (`@cloudflare/vitest-plugin`) with migrations applied, and use the Google fakes in `test/worker/fakeGoogle.ts`.
  - Helpers: `test/worker/helpers.ts` (`createUser`, `login`, `api`) and `test/worker/cardHelpers.ts` (`setupCards`, `newDocket`, `route`, `step`, `cardsOf`).
- **Requests to `SELF` can start `waitUntil` work that races with the test.** For sheet-flush tests, create the docket before marking the columns ready, or call `flushCardSheet` directly.
- **Web tests** (`test/web/`) use jsdom.
  - `mockApi` stubs `fetch`. Unmocked routes return 404, except `/api/auth/me`, which returns 401.
  - Mock `src/web/cards/chime` and `src/web/cards/resizePhoto` (no audio or canvas in jsdom).
- **Bash heredocs** with large inline Python or TS sometimes fail to parse in this environment. Write a script file in the scratchpad and run it instead, or use the Edit and Write tools.

---

## 11. Gotchas (UI)

- **iPhone Safari:**
  - Date inputs and fieldsets keep a min-content width. Global CSS sets `min-width: 0`, and the card bodies use `overflow-x-hidden`. Keep it that way: no card may scroll sideways.
  - Web Audio needs a tap. `chime.ts` unlocks on tap and sets `navigator.audioSession.type = "playback"` so sound plays even in silent mode. The chime cannot play with the phone locked or the app closed; that would need push notifications, which do not exist yet.
- **Cards stay white in dark mode.** They carry the `.force-light` class, which reapplies the light tokens.
- **Area chip text uses per-area `--area-*-ink` tokens.** A test enforces AA contrast in both themes.
- **Modals keep `onClose` in a ref.** A parent refresh (the dashboard refetches every 30 s, the alerts poll every 20 s) must not steal focus or repeat side effects.
- **Winnipeg time zone:** Manitoba moved to permanent UTC-5 on 2026-11-01 (tzdata 2026e; workerd, Chrome and Windows have it). Older tz data (Node 24.18 ships 2026b) still says UTC-6 in winter. Always use `America/Winnipeg` through Intl, never a fixed offset; in tests derive it from `businessClock` (see `test/worker/scheduledTasks.test.ts` `local()`), or use July dates.
- **Polling:** the alerts poll (`/api/my-cards/summary`) runs every 20 s for every signed-in user (anyone can receive Task Cards), every 60 s in a hidden tab. The dashboard list and header refetch every 30 s (History every 5 min), the Production Board every 20 s (always the whole board; its ETag adds `board_version`, bumped by a trigger on active-card field saves, which do not bump `data_version`); all pause in a hidden tab (TanStack default).
- **D1 allows 100 bound parameters per statement.** Pass lists as one JSON array (`json_each(?) j CROSS JOIN t ON t.id = j.value`), never one `?` per item (`toCardDTOs` broke with >99 active cards).
- **D1 rows read (free plan: 5M/day).** Spec `2026-11-27-d1-rows-read-design.md`. D1 counts every index entry, table row and temp-table (sort, GROUP BY) row visited. Rules:
  - Polled routes go through `cachedJson` (`src/worker/http/etag.ts`): ETag from `data_version` (bumped by triggers, migration 0015) → 304 while nothing changed. A new table a polled view reads needs the same three triggers; a new card column a tile shows goes in the `cards` UPDATE trigger's WHEN.
  - Hot-path queries must use the covering indexes (`idx_dockets_status_cover`, `_status_date`, `_am_cover`, `_wo_num`): select only their columns before the page, full rows for the page alone. `test/worker/rowsRead.test.ts` measures them on a production-sized seed and fails on `SCAN dockets`.
  - No `GROUP BY` / `IN (SELECT value FROM json_each(?))` over dockets on hot paths: use `sum(x = …)` and `json_each(?) j CROSS JOIN dockets d`.
  - **Rows written (free plan: 100k/day, whole account, resets 00:00 UTC = 7 PM Winnipeg).** A new docket costs 7 (row, primary key, five index entries). Sync batches go through `runSyncBatches` (`src/worker/sync/syncDockets.ts`): the `app_settings` flag `sync_batch` (only inside the atomic batch) makes the docket insert/update triggers skip their per-row `data_version` bump (migration 0021); the batch bumps it once. A first load of ~12k dockets ≈ 83k written rows: start it so it crosses 7 PM Winnipeg. `test/worker/syncWrites.test.ts` measures it.
  - The incremental sync skips unchanged work-order blocks (`sync_blocks`); account managers are cached a day in `app_settings`. Any write to `dockets` forgets its block (triggers, migration 0016), so only the incremental sync may stamp `sync_blocks`.

---

## 12. Status (2026-12-09)

Everything below is live and pushed to `main`:
- Main Dashboard, sync, Virtual Docket (Edit Docket, Download PDF, cancel, Trash), PDF / Drive backup;
- production cards by hand-off with all 11 areas (incl. Measure and Sub Contract), Installer teams, Read Docket, Board, history, notifications;
- sheet layout `v7`: STATUS column (L), Stage…Photos in Q–AD (logical letters), column K holder, `Production` and `Docket Tracking` tabs (v8 with Sticky Notes in L: branch `feature/docket-sticky-notes`, migration 0024, not live yet; after publishing, press **Admin → Set up production columns**);
- Task Cards (notes to self, History), installer photos (AD link), area colors;
- calendar-only dates; material lists per area (Roll, Print FB, Laminate Roll);
- staff accounts (imported; the owner's account has Printer Roll, Designer and Contour Cut).
- WhatsApp Assistant pilot: `feature/whatsapp-assistant` deployed by the owner on 2026-12-11 (migrations 0022–0023, Hono 4.13.24, React Router 7.18.7), merged into `main` afterwards. One authorized sender; first real order seen in the sheet (WO 92433).

- Main Dashboard sections (New Orders, Daily Complete, Upcoming), Save as New Order, migration 0012 (live 2026-11-24; no sheet layout change).
- My Dockets + user codes (Initials), migration 0013 (live 2026-11-26; no sheet layout change). Codes `CF` and `MN` in J belong to nobody.
- Segmented controls with a solid active pill (`Segmented`, `--seg-*` tokens; live 2026-11-26).

### Pending: owner

- **WhatsApp Assistant** (handoff `docs/whatsapp-assistant-handoff-2026-12-11.md`, sections 8–9):
  - Meta System User token (long-lived, rotation reminders) instead of the temporary token; later a company WhatsApp Business number.
  - Multi-user: WhatsApp Worker v0.6 (`WHATSAPP_ALLOWED_PHONES`) + `assistant_users` rows for Jeff and Meinrad, after approval.
  - Put the WhatsApp Worker source in a private repository; dependency/health alerts on a channel other than WhatsApp.

0. **Drive folders (Picker)** after the `feature/drive-folders` publish:
   1. Google Cloud Console, project `contempra-dashboard`: enable **Google Picker API**; create an **API key** restricted to Websites `https://dashboard-contempra.digitalcontempra.workers.dev/*` and to the Google Picker API; note the **Project number**.
   2. `powershell -ExecutionPolicy Bypass -File scripts/set-google-picker.ps1` (asks for both; the key is typed hidden).
   3. Admin → Google connection → **Choose folder** for Dockets ("DOCKETS PORTAL") and Photos ("Photos Portal").
1. **Go live on the real "Workorder Books"** (test data deleted on 2026-12-09; no sheet connected, the dashboard is empty and the sync idle until then):
   1. First publish `feature/go-live-reset` (migration 0021 + batched sync writes), so the first load costs ~83k rows written, not ~94k.
   2. At about **5:00–5:15 PM Winnipeg** (the load takes ~90 min: 1 200 dockets on the first run, 600 per 5-minute run; it then spans two daily D1 counters): Admin → Google connection → paste the real sheet URL.
   3. Press **Set up production columns** on it (inserts STATUS in L, copies Q–Y to `Legacy Q-Y`, writes the Q–AD headers), then **Sync now**.
   4. Check the dashboard fills up and the Drive folders still show DOCKETS PORTAL / Photos Portal.
3. **Security:**
   - Delete the sheet tab `USERS`. It holds plaintext passwords from an old experiment; the dashboard does not use it.
   - Rotate the Google OAuth client secret. It was once pasted in chat:
     1. Google Cloud Console → Credentials → the OAuth client → **Add secret**, and download the JSON.
     2. Run `powershell -ExecutionPolicy Bypass -File scripts/set-google-secrets.ps1`.
     3. Check **Sync now** in Admin.
     4. Disable the old secret.

### Pending: technical (do only when the owner asks)

- **Jeff's prepared rows** (agreed 2026-12-11, spec to write): the portal and the assistant fill the lowest **completely empty** prepared row above the data instead of inserting a new one; a row with a Work Order Jeff typed is his and is never used or renumbered; column F (#) is never touched; no empty row → insert at the top as today. Rows with a WO but no Customer and no Project are not shown as dockets. Needs one allocator for both writers under `withLock("sheet")`, re-read before write, and the mirror updated with the real row (not `2`).
- `npm audit --omit=dev`: 8 findings (mostly ExcelJS 4.4.0, used only to write in the browser). Do not run `npm audit fix --force` (it downgrades ExcelJS).

- **Push notifications** (sound with the phone locked or the app closed).
- **Deferred minors:**
  - Deleting a Task Card that was just finished fails silently.
  - "Sent by me" does not refresh while open.
  - The tab title says "New cards" for done-only alerts.
  - Overdue dated tasks show "Rush / Today" instead of "Overdue".
  - Escape discards a draft in New Task Card.
  - Rare races: route edit vs. card action, and the two-step continue / send-back writes.
  - Hand-off moves are several D1 writes after the guarded update (not one batch): a crash mid-move can leave a done card with no receiver.
  - Rare hand-off races: Close vs. a concurrent Continue on another branch; two Continues to the same person reusing one parked card; a send back onto a target card that is already active.
  - A newer `waiting_*` approval replaces an older one on the creator's card (latest wins).
  - Production-tab rows are keyed by job name.
  - Queue rows of purged dockets are never cleaned.
  - There is an import cycle `dockets/service ↔ cards/service ↔ cards/sheetSync`.
  - A cancelled New Order keeps `new_order = 1` and its sheet K / STATUS (`Waiting for more info`); History hides the section, and Inv/Date says CANCEL.
  - Daily Complete "waiting since" restarts when another branch finishes later (`activated_at` of the creator's card).
- **D1 rows read, still open:** History counts every closed docket (~11k rows) on each refresh while it is open and data changed; any data change invalidates every viewer's ETag. Race: the account-manager cache can be rewritten stale right after a sync dropped it (a new code then shows up to a day late).
- My Cards reads `?show=` only on mount (a link to it from My Cards itself would keep the old filter; no such link today).
- **Optional:** auto-deploy from GitHub through Cloudflare.

---

## 13. Starting a new chat

1. Read this file.
2. Run `git status -sb` and `git log --oneline -5` to see where things stand.
3. Ask the owner (in Spanish) what they want to change. Then follow section 6.

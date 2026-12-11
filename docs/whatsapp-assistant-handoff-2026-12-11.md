# Contempra Assistant v0.5 — Engineering handoff to Claude Code

**Date:** December 11, 2026 · Winnipeg, Manitoba  
**Status:** Live controlled pilot; first real Google Sheets work order observed; single authorized WhatsApp sender.  
**Audience:** Dashboard engineering / Claude Code.  
**Owner:** Sebastián.  
**Purpose:** Preserve the production integration, reconcile the Git history, and safely evolve the shared work-order engine and operations. This document supplements `CLAUDE.md`; it is not authorization to merge, push, deploy, migrate, change credentials, or edit production Sheets.

## 1. Executive summary and immediate stop condition

The WhatsApp assistant was designed, implemented, tested and deployed against the existing Dashboard. It accepts text and voice messages, transcribes audio with Workers AI, interprets a work-order request, presents a draft, and only writes after explicit confirmation and server-side authorization. It uses the original Dashboard creation engine, not a separate Google Sheets writer.

**Do not deploy from the current `main` until the integration has been reconciled.** The repository `digitalcontempra-sys/Dashboard-Contempra` contains a published `feature/whatsapp-assistant` branch. On December 11, the owner deployed that branch directly via Wrangler, with a clean working tree. A live inspection of the GitHub files confirmed that `main:src/worker/index.ts` still lacks the named `AssistantService` export, while the feature branch contains it. Deploying old `main` could remove the RPC endpoint and revert the security updates.

First fetch both branches, inspect the graph/diff, reconcile any new main commits without force-pushing, run the complete suite and build, and request explicit owner approval for merge, push and any deployment. If the code already running matches the merged result, a second deployment may be unnecessary; verify this rather than assuming it. Update `CLAUDE.md` after approval. Preserve the owner's Spanish communication / English product and engineering documentation convention, free-tier preference, test-first process and explicit approval rules.

## 2. Verified evidence and limitations

- Dashboard local final candidate: `66ecfdc` on `feature/whatsapp-assistant`; 777/777 tests, 84/84 files, typecheck and Vite build passed. Initial baseline was 748 tests / 81 files; 29 new tests (9 authorization, 12 creation, 8 service). All 777 passed after the Hono and React Router upgrades and the navigation-test adjustment. These are automated tests with simulated Google gateways, not exhaustive production tests.
- The separately generated WhatsApp v0.5 JS passed syntax validation and ten local simulated scenarios, as reported during the build session. The source file was inspected again for this handoff; the tests were not rerun for this report.
- Wrangler applied migrations 0022 and 0023 remotely with success; subsequent migration list: `No migrations to apply!`.
- Dashboard deployment succeeded and the owner reported the portal worked normally. Build-deploy version `fac9b40b-d869-4495-a2f6-c5c617d00f3e`; later environment edits created newer active versions, so query actual versions before rollback or deployment.
- Named RPC binding confirmed in Cloudflare UI. `test assistant` returned Connected / Enabled / Enabled / Authorized with no work order created after both write flags were enabled.
- A real row for Work Order **92433** was observed in the initial Google Sheets screenshot: customer Contempra, project Internal System Test, order date Dec 11 2026, due-date serial 46370 (Dec 14 2026). Owner subsequently reported a test that used a higher number (~92438) and left prepared rows unused. The later screenshot shows rows 4–6 with blank A/B/C/G/H in the visible area and rows 7–11 with numbers 92435 through 92431; some have dates and daily # values but blank customer/project. The full columns, D1 state, actual later test ID and concurrent manual actions have not been inspected. Do not infer missing orders, duplicates, deletions or exact allocation from screenshots alone.
- The first real Sheets insertion is verified visually. The full WhatsApp success receipt, D1 audit state and New Orders card for that exact order have not been independently verified in this report. Confirm before declaring the pilot fully accepted.
- Current residual dependency audit: 8 findings (6 moderate, 2 high), primarily ExcelJS and its transitive chain; not zero risk. No general security certification or availability SLA has been performed.

## 3. Source control and deployment record

Repository: https://github.com/digitalcontempra-sys/Dashboard-Contempra  
Feature: https://github.com/digitalcontempra-sys/Dashboard-Contempra/tree/feature/whatsapp-assistant

Local commits subsequently pushed to the feature branch:

| Commit | Purpose |
|---|---|
| `469536f` | Add WhatsApp user authorization and tests |
| `2d1c880` | Add WhatsApp docket creation with idempotency and failure recovery |
| `025d6ed` | Add private assistant RPC service with write safety switch and urgent deadlines |
| `c97b6d4` | Update Hono to address security vulnerabilities |
| `66ecfdc` | Update React Router to v7 and stabilize navigation test |

Earlier feature commits introduced the named service skeleton, its export, and migration 0022. Check the actual graph rather than assuming a specific number of commits relative to main.

The owner cloned into `C:\Users\meinrad\Contempra-Assistant-Dev`. Validation: `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npx wrangler deploy --dry-run`. Wrangler 4.151.2 was used. Deployment: `npx wrangler deploy --keep-vars`, using Vite-generated `dist/dashboard_contempra/wrangler.json`. The Dashboard production branch was not merged into main during this session. No GitHub Actions workflow files and no connected Cloudflare Git build were visible, but external automation is not ruled out.

Do not store credentials, employee phone numbers, or live customer data in the public repository. The WhatsApp Worker is currently maintained separately in the Cloudflare editor; its v0.5 source and local test file were delivered to the owner. Establish a controlled, private source-controlled home for the Worker, migrations/config/runbook and tests (without secrets), subject to approval. Record deployed code hash/version and use reviewable diffs.

## 4. Architecture and runtime configuration

```text
Employee WhatsApp text / voice / buttons
  -> Meta WhatsApp Cloud API -> signed POST /webhook
  -> contempra-assistant (Workers AI + D1 conversation state)
  -> private binding ASSISTANT -> dashboard-contempra / AssistantService
  -> shared createDocket engine -> Dashboard D1 + Workorder Books (Contempra tab)
  -> card-sheet synchronization / D1 mirror -> Dashboard New Orders
  -> confirmation via Meta WhatsApp messages API
```

### WhatsApp Worker (`contempra-assistant`)

- Code version constant `0.5`; Graph API `v27.0`; timezone `America/Winnipeg`; audio input cap 1 MiB. Whisper `@cf/openai/whisper-large-v3-turbo` and language model `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. Current implementation includes sign-industry vocabulary, date interpretation, draft modification and cancellation, and confirmation buttons.
- `GET /` is a liveness response only; `GET /webhook` handles Meta verification, `POST /webhook` validates `X-Hub-Signature-256` with `META_APP_SECRET`, expected WhatsApp phone-number ID, and sender allowlist. It queues processing with `ctx.waitUntil` and acknowledges the webhook with HTTP 200.
- Bindings: `AI` (Workers AI); `DB` (D1 `contempra-assistant-db`); `DASHBOARD` (service `dashboard-contempra`, default entrypoint); `ASSISTANT` (service `dashboard-contempra`, named entrypoint `AssistantService`). Do not replace the default binding with the RPC binding or vice versa.
- Configuration names: `META_APP_SECRET`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ALLOWED_PHONE`, `ASSISTANT_WRITE_ENABLED`. Values remain in Cloudflare only. Meta application is subscribed to the WhatsApp Business Account (WABA); test sender currently in use.
- **The current `WHATSAPP_ALLOWED_PHONE` gate is single-number equality:** `message.from !== env.WHATSAPP_ALLOWED_PHONE`. Adding multiple numbers in D1 alone will not work. See section 8.

### Dashboard Worker (`dashboard-contempra`)

- Existing public HTTP API unchanged in purpose; private `AssistantService` exported from `src/worker/index.ts`. `DB` -> D1 `dashboard-contempra`; `DOCKETS_BUCKET` -> R2 `contempra-dockets`; `CF_VERSION_METADATA`; `ENVIRONMENT=production`.
- Six existing secret names: `GOOGLE_APP_ID`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_PICKER_API_KEY`, `SETUP_TOKEN`, `TOKEN_KEY`. Never reset `TOKEN_KEY` casually: it is required to decrypt the stored Google refresh token.
- Existing triggers preserved: `*/5 * * * *` and `0 8 * * *` UTC. Existing synchronization, role/status columns, PDFs, Drive folders and jobs must remain intact.
- `ASSISTANT_WRITE_ENABLED` optional string in `src/worker/env.ts`. Both Workers currently report `true` in production. A missing value, `false` or any value other than exact string `true` disables the relevant write path. Keep runtime flags when deploying; check both after any deployment. To pause writes, turn off WhatsApp flag first (and Dashboard flag for defense in depth). Do not disable regular Dashboard work-order creation.

## 5. RPC contract — compatibility requirements

File: `src/worker/assistant/service.ts`. Named class extends `WorkerEntrypoint<Env>`. Methods called remotely:

```ts
health(): Promise<{
  ok: boolean; service: string; version: string; writeEnabled: boolean
}>
authorize(phone: string): Promise<
  { authorized: true; fullName: string; accountManager: string } |
  { authorized: false; message: string }
>
createDocket(phone: string, input: {
  requestId: string;
  customer?: string;
  project: string;
  order_date: string;
  due_date?: string | null;
  address?: string;
}): Promise<
  { ok: true; workOrder: string } |
  { ok: false; status: number; message: string }
>
```

Dates use valid calendar `YYYY-MM-DD`; due date additionally accepts `RUSH`, `ASAP`, `NOW` or blank. Customer/address optional for assistant creation; project mandatory. Bounds: request ID 1–128 ASCII alphanumeric/underscore/hyphen, customer 300, project 3500, address 500. Actual `requestId` is the draft UUID; retries must preserve it. No direct public write endpoint. RPC errors are structured, not thrown for expected failures; an earlier throwing RPC test generated an unhandled rejection and was corrected.

`resolveAssistantUser` checks normalized digits-only international phone, enabled D1 mapping, active Dashboard user, no forced password change, admin/manager access, and at least one Account Manager code from `user_codes` ordered by sort. The first code becomes Sheet J. Reauthorize at creation, not just at draft preparation; never accept a caller-provided manager identity. Preserve this rule unless owner explicitly approves a different role model.

The assistant delegates `createDocket(env, identity.user, { form, newOrder: true }, { allowMissingCustomer: true, onWorkOrderReserved })`. Form uses `emptyForm`, `forName`, `body`, `address`, `salesperson`, and typed required date. `newOrder:true` means saved without production handoff; job description remains in the full form even if Sheet H is a summary (`summarizeBody`). The normal Dashboard customer requirement is unchanged. Do not expose the optional validation bypass through HTTP request input.

The shared engine reserves Work Order in D1, invokes the reservation callback before the Sheet write, saves virtual docket/jobs, queues status/role sheet updates and upserts D1 mirror. RPC then calls `flushCardSheet` (existing retry path handles pending synchronization). The API response does not mean a PDF is already rendered/stored or that all auxiliary tabs have finished syncing; the assistant does not invoke browser PDF rendering. Preserve normal Dashboard PDF flow.

## 6. Persistence and failure safety

Dashboard migrations already applied remotely:

- `0022_whatsapp_users.sql`: `assistant_users(phone TEXT PRIMARY KEY, user_id REFERENCES users(id) ON DELETE CASCADE, enabled CHECK 0/1, created_at, updated_at)`; index on user_id.
- `0023_assistant_requests.sql`: `assistant_requests(request_id TEXT PRIMARY KEY, user_id, payload_hash, status CHECK processing/created/needs_review, work_order TEXT UNIQUE, created_at, updated_at)`; index on status/updated_at.

`createAssistantDocket` computes SHA-256 over canonical cleaned customer/project/orderDate/dueDate/address, atomically inserts request ID, and validates same user and payload on reuse. Already-created request returns the same Work Order; mismatched payload, in-progress and review states return 409. The reservation callback records Work Order before calling Google. If write/response is ambiguous, preserve the virtual reservation and mark review; do not reuse or blindly retry the work order. Existing normal Dashboard path deletes failed 'saving' reservation when the callback is absent. Existing `findRow(wo)` recovery after insert failure should be strengthened for any preallocated-slot implementation: presence alone is insufficient when that number already existed before the write.

Separate WhatsApp D1 (`contempra-assistant-db`), no new migrations required for v0.5:

- `pending_dockets`: ID, phone, customer, project, order_date, due_date, address, extra_data JSON, status (`pending`, `editing`, `processing`, `created`, `cancelled`, `expired`), revision, nullable unique work_order, created_at, updated_at, expires_at. Active drafts expire after 30 minutes; modifications refresh expiry. Queries scoped by sender.
- `processed_messages`: message_id PK, phone, message_type, status (`processing`, `completed`, `failed`), docket_id, timestamps. Duplicate message IDs are ignored; even failed messages are not automatically replayed. Since webhook HTTP 200 precedes completion, add durable recovery/alerting as needed; delivery is not guaranteed merely because Meta received 200.

Real confirmation atomically claims the draft with guarded status/revision/expiry, uses terminal `status='created'` plus `extra_data.creation_state='processing'`, then RPC. JSON state changes to `created` with verified work_order or `needs_review`. `extra_data.test_mode` distinguishes old test drafts, which must never turn into real orders on flag activation. The current JS writes the verified work order into JSON, not the dedicated `pending_dockets.work_order` column; any diagnostics or maintenance must account for that. `unresolvedDraft` blocks further orders for the same sender if a prior confirmation is processing/needs_review. Do not clear it manually before reconciling both D1 databases and Sheet.

A response-delivery failure may occur after the order has been saved. Never request a fresh draft or new UUID to recover an ambiguous write. Investigate by request ID first, compare expected content/creator and the full Sheet, and resolve both databases consistently. Future work: implement admin-only read-only request status/reconciliation tools, safe state transitions, audit trail, timeouts, sanitized logs and retention. Any recovery write requires owner approval; do not restore D1 wholesale while other users are working (it will not restore Sheets).

## 7. New business requirement: consume prepared Google Sheets rows safely

The owner reports that Jeff manually pre-creates blank work slots above the used area in Workorder Books, sometimes with Work Order numbers/date/daily # already assigned. Desired behavior: use the next appropriate prepared row (e.g. row 6 when rows 4–6 are prepared, bottom-to-top), rather than skipping the block and inserting above it. Confirm the precise business convention with Jeff: whether he wants shared slots, exclusively reserved manual slots, or separate manual/automatic lanes; how daily # column F is calculated; whether a number on a placeholder is already considered reserved; and what happens when the block runs out.

Current code explains the result:

- `src/worker/dockets/service.ts::nextWorkOrder` returns 1 + maximum from D1 `dockets`, `virtual_dockets` and the first 50 Sheet C cells (`Contempra!C2:C51`). It does not distinguish prepared rows from completed orders.
- `createDocket` reserves a new Work Order by PK (up to 5 attempts) and writes under `SHEET_LOCK` using `sheet.insertTopRow(cells)`.
- `src/worker/google/sheets.ts::insertTopRow` inserts at row 2 and writes values via a batch, inheriting formatting from the row below (`inheritFromBefore: false`). `upsertMirror(..., 2)` currently hardcodes the new row position. `findRow(wo)` returns the first matching C cell; a preallocated number already exists, so lost-response recovery must change if slots are reused.
- `src/worker/sheet/mapRows.ts` maps rows with a valid Work Order even if customer/project are blank; invalid/duplicate WO goes to review. Blank customer is permitted by the assistant; therefore **customer blank is not a safe availability predicate**. Even blank customer and project may be an in-progress manual entry. Do not infer available state solely from screenshot/visible columns or date/checkboxes.

Recommended solution (proposal, not implemented): one allocation service used by portal and WhatsApp. Separate allocation of identity (WO) from allocation of physical row. Inventory prepared rows with explicit marker or reservation registry, agreed by owner and Jeff; decide bottom-most eligible row and exact work-order/numbering semantics. Preserve existing actual numbers and daily #, formulas, formats, checkbox validations, hidden fields, production columns and notes. Never overwrite an existing real Docket, reserved number, virtual 'saving' request, or manually started entry. Never renumber existing live work orders or fill gaps solely because they look unused.

For safe shared-slot allocation, all writers must cooperate. D1 lock coordinates program writes only, not direct human edits; Sheets API batch atomicity does not provide a general compare-and-swap against manual edits. Use an explicit reservation/claim protocol or non-overlapping protected/manual versus assistant slots. If Jeff insists on editing directly without participating in reservations, do not claim absolute race safety; safest interim is separate lanes / original top insertion and no simultaneous slot reuse. Re-read candidate immediately before write, resolve actual row at commit, preserve prefilled cells, verify resulting values/identity and detect duplicates; on conflict stop or fall back only according to an approved policy. Update mirror with actual row, not fixed `2`. Ensure incremental and nightly sync reconcile row shifts, prepared placeholders, Needs Review, deleted/restored records and status/role synchronization. Preview next WO and actual commit must use same allocation policy. Document recovery of already-existing placeholder WO and partial failures.

Tests before rollout: empty block, pre-numbered slot, blank C, date/# only, legitimate blank-customer order, partial manual row, reserved/manual slot, D1-only reservation, duplicate WO, simultaneous portal+WhatsApp confirmations, manual edit/row insertion during read/write, lost response before/after applied write, failed final D1 write, no slots left, formulas and checkbox preservation, correct row mirror, no phantom orders, due-date formatting, New Orders/role/status, restore and sync. Use fake Google and a separate staging Sheet/D1 or sanitized copy, not actual production orders. Owner approval required before changing layout or workflow.

## 8. Multi-user onboarding: Jeff and Meinrad

The owner has their phone numbers but has not authorized actual additions in this report. Do not invent or expose them. There are three layers:

1. Meta test sender must have each recipient added and verified in the app's test setup. For routine operations use a company-owned WhatsApp Business API number, complete the appropriate production setup and verification, and confirm messaging policies/pricing.
2. Current WhatsApp Worker checks `WHATSAPP_ALLOWED_PHONE` as a single string. Proposed v0.6 change: support a new secret e.g. `WHATSAPP_ALLOWED_PHONES` (strict comma-separated international digits, trim entries, exact matches, fail closed; use legacy single value only if the new variable is absent). Keep signature and phone-number ID validation. Check backend authorization before sending employee data to AI and again before writes. Alternatively design centralized authorization with a strict pre-AI gate, explicitly reviewed; never remove all allowlisting. Add multi-sender isolation and revocation tests; do not just paste a comma-separated list into the old variable.
3. In Dashboard, confirm each person's account exists, is active, admin/manager, no forced password change, and owns their real initials/AM code. Assign codes through existing Admin → Users UI, not by granting unnecessary admin privileges. Insert enabled mappings into `assistant_users` only after owner approves phone-to-user pairing. Example read-only query (no credentials/phone output):

```sql
SELECT u.id, u.full_name, u.active, u.access_level,
       u.must_change_password, c.code AS account_manager
FROM users u LEFT JOIN user_codes c ON c.user_id = u.id
WHERE LOWER(u.full_name) LIKE '%jeff%' OR LOWER(u.full_name) LIKE '%meinrad%'
ORDER BY u.id, c.sort;
```

Test each user with `test assistant` (authorized, no writes). Then controlled text/voice draft and cancel, followed by one owner-approved live creation per employee; verify own AM, D1 audit, Sheet and Dashboard. Test cross-sender draft button isolation, duplicate clicks, revoked mapping, unknown sender, and simultaneous confirmations. Keep both switches disabled during any risky change; first enable Dashboard then WhatsApp and verify. Revocation: remove from WhatsApp allowlist and disable D1 mapping (plus ordinary Dashboard access revocation if required).

## 9. Reliability and credential lifecycle (priority)

Meta temporary token failed on December 11 with HTTP 401 / Graph error 190. Webhook incoming still worked but replies failed. Owner regenerated test token and updated only `WHATSAPP_ACCESS_TOKEN` in Cloudflare, restoring diagnostics. This is not a stable long-term credential. Create a dedicated System User in the Contempra Business Portfolio, assign only necessary app/WABA assets and permissions (`whatsapp_business_messaging`, `whatsapp_business_management` only when required). Generate a long-lived System User token, preferably 60-day renewable with documented rotation (Meta recommends expiring tokens; non-expiring may be available but remains revocable). Use Access Token Debugger privately to verify scopes, app, validity and expiry. Set reminders/monitoring well before expiry (e.g. days 30/45/55, rotate by day 45). Replace secret in WhatsApp Worker, verify text/audio and diagnostic; revoke old token only after success. No token in logs, Git, tickets, messages or screenshots. Do not alter app secret/verify token casually. Register the production business number separately; verify WABA webhook subscription, phone-number ID, recipients, token permissions and actual production number before changing the live sender. Test sender is not long-term production infrastructure.

Google OAuth is already centralized in Dashboard `src/worker/google/oauth.ts`: encrypted refresh token, access-token cache, auto-refresh ahead of expiry, and disconnected state on `invalid_grant`. WhatsApp does not need its own Google credential. `CLAUDE.md` says Google OAuth app was In production (unverified); verify current Console state, granted scopes, owner account and Drive/Sheet access. External Testing mode can expire refresh tokens in seven days. Reconnection via Admin → Google connection if revoked. Preserve TOKEN_KEY and existing OAuth secrets. Existing CLAUDE.md records a prior Google client-secret exposure and an old USERS sheet tab with plaintext passwords; verify remediation separately with owner, rotate/revoke if still outstanding, never read/copy password values.

Monitoring: distinguish webhook receipt, signature/allowlist rejection, AI failure, Meta send 401/190 or 429, D1/RPC errors, Google token refresh/permission errors, Sheet write uncertainty, and background sync backlog. `GET /` only confirms Worker alive, `test connection` default API health only, `test assistant` RPC health+flags+authorization only; none proves end-to-end write or Meta token validity unless response delivered. Add low-impact scheduled/read-only dependency health checks and alerting to a separate channel (email or approved service) so a Meta outage cannot silence its own alarm. Monitor free-plan Worker, Workers AI, D1 and R2 quotas and Google API limits. Avoid unnecessary AI calls before authorization, keep retry backoff bounded and never auto-retry creation with a new ID. The `waitUntil` path and dedup require a documented recovery policy if processing ends after ack. Add retention for old messages/drafts and minimize customer data in logs. No paid plan without approval; if quotas threaten reliability, show cost/benefit first. Review Meta Graph API version deprecation and Cloudflare model availability periodically.

## 10. Dependency changes and due-date formatting

Hono upgraded 4.13.13 -> 4.13.24. React Router 6 -> `react-router-dom@7.18.7`. Initial full run after Router update had a single test failure caused by two `role=status` nodes (save toast and loading indicator); updated assertion in `test/web/docketEditor.test.tsx` selects exact toast text with `[role="status"]`. Full tests then passed. `npm audit --omit=dev`: 11 -> 10 -> 8 findings. Do not force audit fix: npm proposed downgrading ExcelJS 4.4.0 to 1.7.0. Current `src/web/billing/exportXlsx.ts` uses ExcelJS on-demand only to write a workbook in browser, no external ZIP extraction observed. This reduces exposure for specific advisories but is not a security guarantee. Track updates and evaluate build/dev risks separately.

`src/shared/docketForm.ts::toSheetCells` writes numeric date serials for A/B; text urgent dates stay text. `46370` is Dec 14 2026. Existing insert inherits below-row formatting. Owner was advised to use Sheets custom date format `mmm d yyyy` for B (e.g. Dec 14 2026), preserving text entries; future inheritance remains to be verified. When implementing slot allocation ensure A/B numeric dates retain correct date formatting without converting all text or modifying historical content. Consider explicit numberFormat for numeric date cells if needed; preserve data validation, existing text and conditional formatting. Do not assume change was applied to production.

## 11. Safe release and rollback checklist

1. Freeze any deployment from old main. Fetch, inspect feature/main, test merge locally and obtain owner approval for merge/push. Confirm production flags, named binding, secrets and current active versions. Record fresh D1 bookmark before any database change. Existing migrations must remain in repository; do not reapply manually or remove tables.
2. Tests: `npm run typecheck`, `npm test`, `npm run build`, `npm audit --omit=dev`, `npx wrangler deploy --dry-run`. Validate built export `AssistantService`. No secret values in output. Add new tests rather than lowering previous guarantees.
3. Prefer isolated test resources; do not point dev/test writes at Workorder Books. Production changes in approved low-activity window; pause assistant writes if necessary, confirm existing Dashboard works, then RPC and both flags. `test assistant` is read-only. Perform a deliberately labeled and authorized live order only once, verify receipt/WO, Sheet row, New Orders, correct date/AM, `assistant_requests` and WhatsApp metadata, no duplicate. Record rollback/recovery result.
4. Historical versions before initial assistant release: Dashboard `d08dd03a-65ef-4f7b-ae07-76e0ad371585`; WhatsApp `0d84af64-e1fb-4077-aae4-fec9e66367fb`. They are not guaranteed safe current rollback points (flags, bindings and token may differ or expire). Query actual version IDs; rollback code/bindings only after checking compatibility and owner approval. Never restore entire D1 or reinsert a Sheet row merely to roll back application code. Disable writes and reconcile first.

## 12. Proposed work ownership and acceptance

| Priority | Work | Suggested owner |
|---|---|---|
| P0 | Reconcile feature into main, update CLAUDE.md and keep RPC stable | Claude / Dashboard |
| P0 | Confirm actual pilot row, audit and latest numbering; align with Jeff on prepared slots | Owner + Claude |
| P0 | System User token, production sender, safe rotation and monitoring | WhatsApp engineering + owner |
| P1 | Multi-number gate and individual mappings, isolated drafts and onboarding | WhatsApp engineering + owner |
| P1 | Shared safe allocator and prepared-row policy; no overwrites or duplicate WO | Claude / Dashboard |
| P1 | Reconciliation UI/runbook and durable recovery for uncertain outcomes | Both |
| P2 | Date format inheritance, code versioning for WhatsApp, ExcelJS audit, retention and operational metrics | Both |

The pilot is working but not a completed multi-user production release. Acceptance requires no regressions, stable credentials, no bypass of authorization, no blind retries or overwritten manual work, consistent Sheet/D1/portal state, and explicit owner approval. Avoid independent changes to the RPC contract without coordinating both Workers.

## References

Repository sources (feature branch):
- https://github.com/digitalcontempra-sys/Dashboard-Contempra/blob/feature/whatsapp-assistant/src/worker/assistant/service.ts
- https://github.com/digitalcontempra-sys/Dashboard-Contempra/blob/feature/whatsapp-assistant/src/worker/dockets/service.ts
- https://github.com/digitalcontempra-sys/Dashboard-Contempra/blob/feature/whatsapp-assistant/src/worker/google/sheets.ts
- https://github.com/digitalcontempra-sys/Dashboard-Contempra/blob/feature/whatsapp-assistant/src/worker/google/oauth.ts
- https://github.com/digitalcontempra-sys/Dashboard-Contempra/blob/feature/whatsapp-assistant/src/worker/sheet/mapRows.ts
- https://github.com/digitalcontempra-sys/Dashboard-Contempra/blob/feature/whatsapp-assistant/src/shared/docketForm.ts
- https://github.com/digitalcontempra-sys/Dashboard-Contempra/blob/main/src/worker/index.ts
- Owner-provided `CLAUDE.md`, deployment/test outputs, production screenshots, `contempra-assistant-v0.5.js`, `test-contempra-assistant-v0.5.mjs`.

Vendor guidance reviewed Dec 11, 2026:
- Meta System Users / token lifecycle: https://developers.facebook.com/docs/business-management-apis/system-users/install-apps-and-generate-tokens/
- Meta WhatsApp platform: https://developers.facebook.com/documentation/business-messaging/whatsapp/overview/
- Google OAuth lifecycle: https://developers.google.com/identity/protocols/oauth2
- Cloudflare Workers Logs: https://developers.cloudflare.com/workers/observability/logs/workers-logs/
- Cloudflare Workers AI errors: https://developers.cloudflare.com/workers-ai/platform/errors/
- Cloudflare Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/

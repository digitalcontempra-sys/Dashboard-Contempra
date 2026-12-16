import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";
import { PRODUCTION_COLUMNS_VERSION } from "../../src/worker/cards/sheetSync";
import { __setTestGateways } from "../../src/worker/google/gateways";
import { layoutReader, sheetLayout } from "../../src/worker/sheet/layout";
import { runIncrementalSync } from "../../src/worker/sync/incremental";
import { cardOf, handDocket, post, setupCards, teardownCards } from "./cardHelpers";
import { fakeGateways } from "./fakeGoogle";
import { row } from "./fixtures";
import { api, seedConnection } from "./helpers";

/** scripts/go-live-reset.sql (and its R2 key list) before the switch from the TEST sheet to the real one. */
const RESET = env.SCRIPT_SQL["go-live-reset.sql"];
const R2_KEYS = env.SCRIPT_SQL["go-live-r2-keys.sql"];

const DELETED = [
  "dockets", "review_items", "sync_blocks", "virtual_dockets", "docket_jobs", "job_steps", "cards", "card_events",
  "card_seen", "card_photos", "card_sheet_queue", "card_notices", "docket_photo_folders", "docket_follows",
  "task_cards", "locks",
];
const KEPT = [
  "users", "roles", "user_roles", "user_codes", "teams", "team_members", "sessions", "login_attempts", "oauth_states",
  "d1_migrations",
];

const all = async (sql: string) => (await env.DB.prepare(sql).all<Record<string, unknown>>()).results;
const count = async (t: string) => Number((await env.DB.prepare(`SELECT count(*) AS n FROM ${t}`).first<{ n: number }>())!.n);
const schema = () => all("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name");
const one = async (sql: string) => (await env.DB.prepare(sql).first<Record<string, unknown>>())!;

afterEach(teardownCards);

describe("go-live reset", () => {
  it("deletes the test data, keeps accounts, teams and the Google connection, and the real sheet sets up and syncs", async () => {
    // --- Test-phase data on the TEST sheet ---
    const s = await setupCards();
    await seedConnection({ sheetId: "test-sheet" });
    expect((await post("/api/admin/production-columns", s.admin, { confirm: "SET UP" })).status).toBe(200);

    const ira = await s.staffWith("ira", "designer");
    const { workOrder: wo } = await handDocket(s.manager, [{ userId: s.ids.ira, instruction: "Design it" }]);
    const card = await cardOf(wo, s.ids.ira);
    expect((await api(`/api/cards/${card.id}/fields`, { method: "PUT", cookie: ira, json: { fields: { file: "logo.ai" }, version: card.version } })).status).toBe(200);
    await env.DOCKETS_BUCKET.put(`dockets/${wo}.pdf`, "pdf");
    await env.DB.prepare("UPDATE virtual_dockets SET pdf_key = ?, drive_file_id = 'f1', drive_status = 'pending' WHERE work_order = ?")
      .bind(`dockets/${wo}.pdf`, wo)
      .run();
    const photo = await one(
      `INSERT INTO card_photos (card_id, work_order, drive_file_id, link, name, created_at)
       VALUES (${card.id}, '${wo}', 'p1', 'l', 'n.jpg', 't') RETURNING id`,
    );
    await env.DOCKETS_BUCKET.put(`photo-thumbs/${photo.id}.jpg`, "jpg");
    await env.DB.batch([
      env.DB.prepare(`INSERT OR IGNORE INTO card_seen (user_id, card_id, seen_at) VALUES (${s.ids.ira}, ${card.id}, 't')`),
      env.DB.prepare(`INSERT INTO card_notices (user_id, work_order, text, at) VALUES (${s.ids.ira}, '${wo}', 'x', 't')`),
      env.DB.prepare(`INSERT OR REPLACE INTO card_sheet_queue (work_order, queued_at) VALUES ('91487', 't')`),
      env.DB.prepare(`INSERT INTO docket_photo_folders (work_order, folder_id, link) VALUES ('${wo}', 'fold', 'l')`),
      // Old fixed-route data.
      env.DB.prepare(`INSERT INTO docket_jobs (id, work_order, name, sort) VALUES (9001, '${wo}', 'Whole docket', 0)`),
      env.DB.prepare("INSERT INTO job_steps (job_id, step, role_id) VALUES (9001, 0, 'designer')"),
      env.DB.prepare("INSERT INTO locks (name, holder, expires_at) VALUES ('go-live-test', 'h', 't')"),
      env.DB.prepare(`INSERT INTO task_cards (from_user, to_user, note, created_at, work_order) VALUES (${s.ids.mgr}, ${s.ids.mgr}, 'n', 't', '${wo}')`),
      env.DB.prepare(`INSERT INTO docket_follows (user_id, work_order, added_at) VALUES (${s.ids.mgr}, '91487', 't')`),
      env.DB.prepare("INSERT INTO review_items (kind, work_order, sheet_row, raw_json, detected_at) VALUES ('invalid_work_order', 'x', 9, '[]', 't')"),
      env.DB.prepare("INSERT OR REPLACE INTO sync_blocks (block, hash) VALUES (1, 'h')"),
      env.DB.prepare(`INSERT INTO teams (name, created_at) VALUES ('Team A', 't')`),
      env.DB.prepare(`INSERT INTO team_members (team_id, user_id) SELECT id, ${s.ids.ira} FROM teams WHERE name = 'Team A'`),
      env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('account_managers', '{}')"),
      env.DB.prepare(`INSERT INTO app_settings (key, value) VALUES ('drive_dockets_folder', '{"id":"d1","name":"DOCKETS PORTAL"}')`),
      env.DB.prepare(`INSERT INTO app_settings (key, value) VALUES ('drive_photos_folder', '{"id":"p1","name":"Photos Portal"}')`),
      env.DB.prepare("INSERT INTO login_attempts (username, attempted_at) VALUES ('x', 't')"),
      env.DB.prepare("INSERT INTO oauth_states (state, user_id, created_at) VALUES ('st', 1, 't')"),
      env.DB.prepare("UPDATE google_connection SET drive_folder_id = 'legacy' WHERE id = 1"),
      // A production-sized mirror slice (the real one has ~12k rows).
      env.DB.prepare(
        `WITH RECURSIVE n(i) AS (SELECT 100000 UNION ALL SELECT i + 1 FROM n WHERE i < 101999)
         INSERT INTO dockets (work_order, sheet_row, comp, hold, inv, status, billing, row_hash, synced_at, account_manager)
         SELECT i, i, 0, 0, 0, 'active', 'not_billed', 'h', 't', 'JB' FROM n`,
      ),
    ]);
    for (const t of DELETED) expect(await count(t), t).toBeGreaterThan(0);
    expect(await one("SELECT count(*) AS n FROM app_settings WHERE key IN ('production_columns', 'status_column')")).toEqual({ n: 2 });

    // The R2 key list covers every object of the test data.
    const keys = (await env.DB.prepare(R2_KEYS[0]).all<{ key: string }>()).results.map((r) => r.key);
    const objects = (await env.DOCKETS_BUCKET.list()).objects.map((o) => o.key);
    expect(objects.length).toBeGreaterThan(0);
    for (const k of objects) expect(keys).toContain(k);

    const schemaBefore = await schema();
    const kept: Record<string, unknown> = {};
    for (const t of KEPT) kept[t] = await all(`SELECT * FROM ${t} ORDER BY 1, 2`);
    const drive = await all("SELECT * FROM app_settings WHERE key LIKE 'drive_%' ORDER BY key");
    const conn = await one("SELECT email, refresh_token_enc, status, drive_folder_id, connected_at, connected_by FROM google_connection");
    const dv = await one("SELECT (SELECT v FROM data_version) AS d, (SELECT v FROM board_version) AS b");

    // --- Reset ---
    expect(await count("dockets")).toBeGreaterThan(2_000);
    const results = await env.DB.batch(RESET.map((q) => env.DB.prepare(q)));
    const written = results.reduce((n, r) => n + (r.meta.rows_written ?? 0), 0);
    // D1 free plan: 100k rows written a day. A DELETE of the mirror costs ~8 written rows per docket
    // (~95k for the real ~12k); dropping and recreating the table costs none per docket.
    expect(written).toBeLessThan(200);

    for (const t of DELETED) expect(await count(t), t).toBe(0);
    for (const t of KEPT) expect(await all(`SELECT * FROM ${t} ORDER BY 1, 2`), t).toEqual(kept[t]);
    expect(await all("SELECT * FROM app_settings WHERE key LIKE 'drive_%' ORDER BY key")).toEqual(drive);
    expect(await count("app_settings")).toBe(2);
    expect(await one("SELECT email, refresh_token_enc, status, drive_folder_id, connected_at, connected_by FROM google_connection")).toEqual(conn);
    expect(await one("SELECT sheet_id, sheet_gid FROM google_connection")).toEqual({ sheet_id: null, sheet_gid: null });
    expect(await one("SELECT last_run_at, last_success_at, last_error, rows_seen, page_cursor, last_full_at FROM sync_state")).toEqual({
      last_run_at: null, last_success_at: null, last_error: null, rows_seen: 0, page_cursor: null, last_full_at: null,
    });
    const after = await one("SELECT (SELECT v FROM data_version) AS d, (SELECT v FROM board_version) AS b");
    expect(Number(after.d)).toBeGreaterThan(Number(dv.d));
    expect(Number(after.b)).toBeGreaterThan(Number(dv.b));
    // Indexes and triggers came back exactly as the migrations made them.
    expect(await schema()).toEqual(schemaBefore);
    // Running it again is harmless.
    await env.DB.batch(RESET.map((q) => env.DB.prepare(q)));
    expect(await schema()).toEqual(schemaBefore);

    // Sessions survive: the admin is still signed in.
    expect((await api("/api/auth/me", { cookie: s.admin })).status).toBe(200);
    // Without a sheet, the cron sync does nothing (it cannot copy the TEST sheet back).
    const idle = (await (await post("/api/sync/run", s.admin)).json()) as { ok: boolean; error: string };
    expect(idle).toMatchObject({ ok: false, error: "Google Sheet is not connected yet" });
    expect(await count("dockets")).toBe(0);

    // --- The real sheet: Google connection -> URL, Set up production columns, Sync now ---
    const real = fakeGateways();
    real.sheet.rows.push(row(92001, { 6: "Real Customer" }), row(92002));
    __setTestGateways(real);
    await env.DB.prepare("UPDATE google_connection SET sheet_id = 'real-sheet', sheet_gid = 0 WHERE id = 1").run();
    expect((await post("/api/admin/production-columns", s.admin, { confirm: "SET UP" })).status).toBe(200);
    expect(await one("SELECT value FROM app_settings WHERE key = 'production_columns'")).toEqual({ value: PRODUCTION_COLUMNS_VERSION });
    expect(await one("SELECT value FROM app_settings WHERE key = 'status_column'")).toEqual({ value: "real-sheet" });
    expect(real.sheet.rows[0].slice(11, 13)).toEqual(["Sticky Notes", "STATUS"]);
    // Sync now (the route reads Google directly; same reader over the fake sheet, inserted columns dropped).
    const synced = await runIncrementalSync(env, layoutReader((a1) => real.sheet.readRange(a1), () => sheetLayout(env.DB)));
    expect(synced.ok).toBe(true);
    expect(await all("SELECT work_order, customer FROM dockets ORDER BY work_order")).toEqual([
      { work_order: "92001", customer: "Real Customer" },
      { work_order: "92002", customer: "Acme" },
    ]);
    const list = await api("/api/dockets", { cookie: s.manager });
    expect(list.status).toBe(200);
    // The Drive folders are still chosen.
    const g = (await (await api("/api/google/status", { cookie: s.admin })).json()) as Record<string, unknown>;
    expect(JSON.stringify(g)).toContain("DOCKETS PORTAL");
    expect(JSON.stringify(g)).toContain("Photos Portal");
  });
});

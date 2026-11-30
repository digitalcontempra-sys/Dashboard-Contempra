import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import {
  getDocket,
  listAccountManagers,
  listDockets,
  listNonBilled,
  listReview,
} from "../../src/worker/db/dockets";
import { runSync } from "../../src/worker/sync/syncDockets";
import { HEADER, row } from "./fixtures";
import { api, createUser, login, resetAuthTables } from "./helpers";

// 2026-10-19 (Monday) at noon Winnipeg time. Serial 46314 = 2026-10-19.
const NOW = new Date("2026-10-19T17:00:00Z");
const S = (iso: string) => (Date.parse(`${iso}T00:00:00Z`) / 86_400_000) + 25569;

beforeAll(async () => {
  await env.DB.prepare("DELETE FROM dockets").run();
  await runSync(env, ROWS);
});

const ROWS = [
    HEADER,
    row(100, { 1: "RUSH", 6: "Rush Co", 9: "MB" }),
    row(101, { 1: S("2026-10-15"), 6: "Late Co", 9: "JB" }),
    row(102, { 1: S("2026-10-22"), 6: "Week Co", 9: "JB" }),
    row(103, { 1: S("2026-10-26"), 6: "Next Monday Co", 9: "JB" }),
    row(104, { 1: "in production", 6: "No Date Co", 9: "DB" }),
    row(105, { 4: true, 6: "Held Co" }),
    row(106, { 3: true, 0: S("2026-10-01"), 6: "Done Unbilled", 13: "PO 4471" }),
    row(107, { 3: true, 12: "151409 8-AUG-25", 6: "Done Billed" }),
    row(108, { 3: true, 12: "NO CHARGE 6-OCT-26", 6: "No Charge Co" }),
    row(109, { 1: "CANCEL 1-DEC-25", 6: "Cancelled Co" }),
    row(91487, { 6: "Tartan Towing", 7: "Blockout Decals" }),
    row(200, { 6: "Dup A" }),
    row(200, { 6: "Dup B" }),
];

const ids = (items: { workOrder: string }[]) => items.map((i) => i.workOrder).sort();

describe("listDockets", () => {
  it("rush_today has RUSH text and overdue rows, not next week", async () => {
    const r = await listDockets(env.DB, { view: "active", bucket: "rush_today" }, NOW);
    expect(ids(r.items)).toEqual(["100", "101"]);
    expect(r.items.find((i) => i.workOrder === "101")?.overdue).toBe(true);
    expect(r.items[0].workOrder).toBe("100"); // rush first
  });

  it("upcoming and no_due_date split correctly", async () => {
    expect(ids((await listDockets(env.DB, { view: "active", bucket: "upcoming" }, NOW)).items)).toEqual(["102", "103"]);
    const none = await listDockets(env.DB, { view: "active", bucket: "no_due_date" }, NOW);
    expect(ids(none.items)).toEqual(["104", "200", "91487"]);
    expect(none.items.find((i) => i.workOrder === "104")?.dueRaw).toBe("in production");
  });

  it("counts cover all buckets and sum to the unfiltered total", async () => {
    const r = await listDockets(env.DB, { view: "active" }, NOW);
    const sum = Object.values(r.counts).reduce((a, b) => a + b, 0);
    expect(sum).toBe(r.total);
    expect(r.counts).toEqual({ rush_today: 2, upcoming: 2, new_orders: 0, no_due_date: 3, daily_complete: 0 });
  });

  it("on_hold and history views", async () => {
    expect(ids((await listDockets(env.DB, { view: "on_hold" }, NOW)).items)).toEqual(["105"]);
    expect(ids((await listDockets(env.DB, { view: "history", history: "cancelled" }, NOW)).items)).toEqual(["109"]);
    expect(ids((await listDockets(env.DB, { view: "history", history: "completed" }, NOW)).items)).toEqual([
      "106", "107", "108",
    ]);
    // A section filter on History (API only) keeps items and total consistent.
    const sec = await listDockets(env.DB, { view: "history", bucket: "upcoming" }, NOW);
    expect(sec.items).toHaveLength(sec.total);
    const all = await listDockets(env.DB, { view: "history" }, NOW);
    expect(all.items.map((i) => i.workOrder)).toEqual(["109", "108", "107", "106"]); // WO desc
  });

  it("filters by several account-manager codes (a person) or none", async () => {
    expect(ids((await listDockets(env.DB, { view: "active", am: ["JB", "db"] }, NOW)).items)).toEqual([
      "101", "102", "103", "104", "200", "91487",
    ]);
    // A person without codes matches nothing.
    expect((await listDockets(env.DB, { view: "active", am: [] }, NOW)).total).toBe(0);
    // With My Dockets codes too: both apply.
    expect(ids((await listDockets(env.DB, { view: "active", am: ["JB", "DB"], codes: ["DB"] }, NOW)).items)).toEqual(["104"]);
    expect((await listDockets(env.DB, { view: "history", am: [] }, NOW)).items).toEqual([]);
  });

  it("filters by account manager and search", async () => {
    expect(ids((await listDockets(env.DB, { view: "active", am: "jb" }, NOW)).items)).toEqual(["101", "102", "103", "200", "91487"]);
    expect(ids((await listDockets(env.DB, { view: "active", q: "914" }, NOW)).items)).toEqual(["91487"]);
    expect(ids((await listDockets(env.DB, { view: "active", q: "blockout" }, NOW)).items)).toEqual(["91487"]);
  });
});

describe("listNonBilled", () => {
  it("ready = completed and not billed; excludes billed, no charge and cancelled", async () => {
    const r = await listNonBilled(env.DB, { tab: "ready" }, NOW);
    expect(ids(r.items)).toEqual(["106"]);
    expect(r.items[0].ageDays).toBe(18);
  });
  it("open = active or on hold and not billed", async () => {
    const r = await listNonBilled(env.DB, { tab: "open" }, NOW);
    expect(ids(r.items)).toEqual(["100", "101", "102", "103", "104", "105", "200", "91487"]);
  });
  it("returns every filtered row (no pages), both tab counts and Quote/PO/Deposit", async () => {
    const r = await listNonBilled(env.DB, { tab: "ready" }, NOW);
    expect(r.counts).toEqual({ ready: 1, open: 8 });
    expect(r.items[0].quotePo).toBe("PO 4471");
    expect(r).not.toHaveProperty("page");
    // Search and account manager apply to both counts.
    expect((await listNonBilled(env.DB, { tab: "open", q: "Tartan" }, NOW)).counts).toEqual({ ready: 0, open: 1 });
  });
});

describe("detail, review, account managers", () => {
  it("returns full detail or null", async () => {
    const d = await getDocket(env.DB, "91487", NOW);
    expect(d).toMatchObject({ workOrder: "91487", project: "Blockout Decals", bucket: "no_due_date", comp: false });
    expect(await getDocket(env.DB, "nope", NOW)).toBeNull();
  });
  it("groups review rows by work order", async () => {
    const r = await listReview(env.DB);
    expect(r).toEqual([
      expect.objectContaining({ kind: "duplicate_work_order", workOrder: "200", rows: expect.any(Array) }),
    ]);
    expect(r[0].rows.map((x) => x.sheetRow)).toEqual([13, 14]);
  });
  it("lists account managers by count", async () => {
    const r = await listAccountManagers(env.DB);
    expect(r[0]).toEqual({ accountManager: "JB", count: 10 });
  });
  it("caches account managers (D1 rows read); a sync that brings a new code refreshes them", async () => {
    await listAccountManagers(env.DB);
    // A docket written behind the cache's back does not show: the list is served from the cache.
    await env.DB.prepare(
      `INSERT INTO dockets (work_order, sheet_row, account_manager, comp, hold, inv, status, billing, row_hash, synced_at)
       VALUES ('999', 99, 'ZZ', 0, 0, 0, 'active', 'not_billed', 'h', 't')`,
    ).run();
    expect((await listAccountManagers(env.DB)).map((a) => a.accountManager)).not.toContain("ZZ");
    // A sync bringing a code the cache has never seen refreshes it.
    await runSync(env, [...ROWS, row(300, { 6: "New AM Co", 9: "QQ" })]);
    const codes = (await listAccountManagers(env.DB)).map((a) => a.accountManager);
    expect(codes).toContain("QQ");
    await runSync(env, ROWS);
  });
});

describe("docket routes", () => {
  it("staff are forbidden, managers allowed", async () => {
    await resetAuthTables();
    await createUser("ana", "staff");
    await createUser("mgr", "manager");
    expect((await api("/api/dockets?view=active", { cookie: await login("ana") })).status).toBe(403);
    const mgr = await login("mgr");
    expect((await api("/api/dockets?view=active&bucket=coming", { cookie: mgr })).status).toBe(400);
    const res = await api("/api/dockets?view=active&bucket=daily_complete", { cookie: mgr });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ page: 1, pageSize: 50 });
    expect((await api("/api/dockets/nope", { cookie: mgr })).status).toBe(404);
    const nb = await api("/api/non-billed?tab=ready", { cookie: mgr });
    expect(nb.status).toBe(200);
    // Polled every minute: unchanged data answers 304.
    const tag = nb.headers.get("etag");
    expect(tag).toBeTruthy();
    expect((await api("/api/non-billed?tab=ready", { cookie: mgr, headers: { "if-none-match": tag! } })).status).toBe(304);
    expect((await api("/api/needs-review", { cookie: mgr })).status).toBe(200);
    expect((await api("/api/account-managers", { cookie: mgr })).status).toBe(200);
  });
  it("account managers: only people, by name, with all their codes (unowned codes get no option)", async () => {
    await resetAuthTables();
    const danni = await createUser("danni", "manager");
    const ali = await createUser("ali", "manager");
    await createUser("nocodes", "manager");
    await env.DB.prepare("UPDATE users SET full_name = 'Danni' WHERE id = ?").bind(danni).run();
    await env.DB.prepare("UPDATE users SET full_name = 'ali' WHERE id = ?").bind(ali).run();
    await env.DB.batch([
      env.DB.prepare("DELETE FROM user_codes"),
      env.DB.prepare("DELETE FROM app_settings WHERE key = 'account_managers'"),
      env.DB.prepare("INSERT INTO user_codes (code, user_id, sort) VALUES ('DB', ?, 1), ('DA', ?, 0)").bind(danni, danni),
      env.DB.prepare("INSERT INTO user_codes (code, user_id, sort) VALUES ('ALI', ?, 0)").bind(ali),
    ]);
    const mgr = await login("danni");
    const res = await api("/api/account-managers", { cookie: mgr });
    expect(await res.json()).toEqual({
      people: [
        { id: ali, name: "ali", codes: ["ALI"] },
        { id: danni, name: "Danni", codes: ["DA", "DB"] },
      ],
    });

    // A person filters by all their codes; a single code still works.
    const wos = async (am: string, extra = "") =>
      ((await (await api(`/api/dockets?view=active&am=${encodeURIComponent(am)}${extra}`, { cookie: mgr })).json()) as {
        items: { workOrder: string }[];
      }).items.map((i) => i.workOrder).sort();
    expect(await wos(`u:${danni}`)).toEqual(["104"]);
    expect(await wos("JB")).toEqual(["101", "102", "103", "200", "91487"]);
    expect(await wos(`u:${ali}`)).toEqual([]);
    expect(await wos("u:99999")).toEqual([]);
    // With My Dockets (my codes DA + DB) and search.
    expect(await wos(`u:${danni}`, "&mine=1")).toEqual(["104"]);
    expect(await wos(`u:${danni}`, "&q=nothing")).toEqual([]);
    const nb = await api(`/api/non-billed?tab=open&am=u:${danni}`, { cookie: mgr });
    expect(((await nb.json()) as { items: { workOrder: string }[] }).items.map((i) => i.workOrder)).toEqual(["104"]);
  });

  it("rejects an unknown view", async () => {
    await resetAuthTables();
    await createUser("mgr", "manager");
    const res = await api("/api/dockets?view=weird", { cookie: await login("mgr") });
    expect(res.status).toBe(400);
  });
});

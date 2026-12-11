/**
 * D1 free plan: 5M rows read per day. These tests seed a production-sized mirror (11,648 dockets,
 * 533 active, one account manager with about 45% of them) and check what the hot paths read:
 * the dashboard list, the header summary and the account managers. Before migration 0015 the
 * list read about 2.7k rows per call, My Dockets 17.7k, the summary 6.8k, the account managers 11.6k.
 */
import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { board, boardStamp } from "../../src/worker/cards/read";
import { dashboardSummary } from "../../src/worker/dashboard/summary";
import { listAccountManagers, listDockets, listNonBilled, type DocketQuery } from "../../src/worker/db/dockets";
import { meter, queryPlan } from "./d1Meter";

const NOW = new Date("2026-11-27T18:00:00Z");
const AMS = ["JS", "KL", "RT", "AP", "DW", "SC", "LM", "TG", "HN", "PB", "EF", "QZ"];
let userId = 0;

beforeAll(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM dockets"),
    env.DB.prepare("DELETE FROM app_settings"),
    env.DB.prepare("DELETE FROM user_codes"),
    env.DB.prepare("DELETE FROM users"),
  ]);
  // The first 533 rows active, then 120 on hold, 384 cancelled, the rest completed; every tenth has a due date.
  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 11648)
     INSERT INTO dockets (work_order, sheet_row, date_iso, due_iso, due_rush, comp, hold, account_manager, customer, inv,
       status, billing, row_hash, synced_at)
     SELECT CAST(100000 - i AS TEXT), i + 1, date('2026-11-27', '-' || (i / 20) || ' days'),
       CASE WHEN i % 10 = 0 THEN '2026-11-2' || (i % 9) ELSE NULL END, 0, 0, 0,
       CASE WHEN i % 20 < 9 THEN 'MB' ELSE (SELECT value FROM json_each(?1) WHERE key = i % 12) END, 'Customer ' || i, 0,
       CASE WHEN i <= 533 THEN 'active' WHEN i <= 653 THEN 'on_hold' WHEN i <= 1037 THEN 'cancelled' ELSE 'completed' END,
       'billed', 'h' || i, 't' FROM n`,
  )
    .bind(JSON.stringify(AMS))
    .run();
  const u = await env.DB.prepare(
    "INSERT INTO users (username, full_name, access_level, password_hash, created_at) VALUES ('mb', 'MB', 'manager', 'x', 't') RETURNING id",
  ).first<{ id: number }>();
  userId = u!.id;
  await env.DB.prepare("INSERT INTO user_codes (code, user_id, sort) VALUES ('MB', ?, 0)").bind(userId).run();
});

afterAll(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM dockets"),
    env.DB.prepare("DELETE FROM app_settings"),
    env.DB.prepare("DELETE FROM user_codes"),
    env.DB.prepare("DELETE FROM users"),
  ]);
});

async function measureList(q: Omit<DocketQuery, "viewerId">) {
  const m = meter(env.DB);
  const r = await listDockets(m.db, { ...q, viewerId: userId }, NOW);
  return { rows: m.read(), sqls: [...m.sqls], r };
}

/** The plan of every statement must search dockets through an index, never walk the table. */
async function expectNoDocketScan(sqls: string[]) {
  for (const q of sqls) {
    const plan = await queryPlan(q);
    expect(plan, q).not.toMatch(/^SCAN (dockets|d)$/m);
    expect(plan, q).not.toMatch(/^SCAN (dockets|d) USING (?!COVERING )/m);
  }
}

describe("D1 rows read on the hot paths", () => {
  it("All dockets (the default view): one index entry per active docket, full rows for one page", async () => {
    const { rows, sqls, r } = await measureList({ view: "active" });
    expect(r.total).toBe(533);
    expect(r.items).toHaveLength(50);
    expect(rows).toBeLessThan(900);
    await expectNoDocketScan(sqls);
  });

  it("My Dockets reads only my active dockets", async () => {
    const { rows, sqls, r } = await measureList({ view: "active", codes: ["MB"] });
    expect(r.total).toBe(242);
    expect(rows).toBeLessThan(600);
    await expectNoDocketScan(sqls);
  });

  it("a section, an account manager, On Hold", async () => {
    expect((await measureList({ view: "active", bucket: "upcoming" })).rows).toBeLessThan(1300);
    expect((await measureList({ view: "active", am: "JS" })).rows).toBeLessThan(300);
    // A person with several codes: one index range per code, never the whole table.
    const several = await measureList({ view: "active", am: ["JS", "KL", "RT"] });
    expect(several.rows).toBeLessThan(400);
    await expectNoDocketScan(several.sqls);
    const people = await measureList({ view: "history", am: ["JS", "KL"] });
    // About 1k closed dockets match: each is counted and sorted once (History refreshes every 5 min).
    expect(people.rows).toBeLessThan(3_200);
    await expectNoDocketScan(people.sqls);
    expect((await measureList({ view: "on_hold" })).rows).toBeLessThan(400);
  });

  it("Non-Billed with a person's codes searches the account-manager index", async () => {
    for (const tab of ["open", "ready"] as const) {
      const m = meter(env.DB);
      await listNonBilled(m.db, { tab, am: ["JS", "KL", "RT"] }, NOW);
      expect(m.read(), tab).toBeLessThan(tab === "open" ? 400 : 3_200);
      await expectNoDocketScan(m.sqls);
    }
  });

  it("Non-Billed returns every filtered row in two statements without walking the table", async () => {
    // 554 completed and 60 active dockets still to invoice (production: about 554 Ready to Bill).
    await env.DB.prepare(
      `UPDATE dockets SET billing = 'not_billed'
       WHERE work_order IN (SELECT work_order FROM dockets WHERE status = 'completed' ORDER BY sheet_row LIMIT 554)
          OR work_order IN (SELECT work_order FROM dockets WHERE status = 'active' ORDER BY sheet_row LIMIT 60)`,
    ).run();
    try {
      const m = meter(env.DB);
      const r = await listNonBilled(m.db, { tab: "ready" }, NOW);
      expect(r.items).toHaveLength(554);
      expect(r.counts).toEqual({ ready: 554, open: 60 });
      expect(m.sqls).toHaveLength(2);
      expect(m.read()).toBeLessThan(2_500);
      await expectNoDocketScan(m.sqls);
    } finally {
      await env.DB.prepare("UPDATE dockets SET billing = 'billed'").run();
    }
  });

  it("History walks the newest work orders instead of sorting every closed docket", async () => {
    const { rows, r } = await measureList({ view: "history" });
    expect(r.items.map((i) => i.workOrder).slice(0, 2)).toEqual(["99346", "99345"]);
    expect(r.total).toBe(10995);
    expect(rows).toBeLessThan(12_500); // the count still reads one index entry per closed docket
  });

  it("the header summary", async () => {
    const m = meter(env.DB);
    await dashboardSummary(m.db, userId, NOW);
    expect(m.read()).toBeLessThan(400);
    await expectNoDocketScan(m.sqls);
  });

  describe("the Production Board (managers poll every 20 s)", () => {
    // Saved dockets for the newest 3,000 work orders: each active docket has one active card and two
    // done ones, each closed docket three done cards (about 9k cards, 533 active).
    const ROLES = ["designer", "printer_roll", "printer_fb", "laminate_roll", "contour_cut", "installer", "general"];
    beforeAll(async () => {
      await env.DB.prepare(
        `INSERT INTO virtual_dockets (work_order, state, form_json, created_at, updated_at)
         SELECT work_order, 'saved', '{}', 't', 't' FROM dockets WHERE CAST(work_order AS INTEGER) > 97000`,
      ).run();
      await env.DB.prepare(
        `WITH RECURSIVE s(k) AS (SELECT 0 UNION ALL SELECT k + 1 FROM s WHERE k < 2)
         INSERT INTO cards (work_order, job_sort, job_name, step, role_id, status, activated_at, updated_at, handoff)
         SELECT v.work_order, 0, 'Whole docket', s.k, (SELECT value FROM json_each(?1) WHERE key = (CAST(v.work_order AS INTEGER) + s.k) % 7),
           CASE WHEN s.k = 2 AND d.status = 'active' THEN 'active' ELSE 'done' END, '2026-11-2' || (s.k + 1) || 'T12:00:00Z', 't', 1
         FROM virtual_dockets v JOIN dockets d ON d.work_order = v.work_order CROSS JOIN s`,
      )
        .bind(JSON.stringify(ROLES))
        .run();
    });
    afterAll(async () => {
      await env.DB.batch([env.DB.prepare("DELETE FROM cards"), env.DB.prepare("DELETE FROM virtual_dockets")]);
    });

    it("the whole board reads the active cards through the index, in statements D1 accepts", async () => {
      const m = meter(env.DB);
      const viewer = { id: userId, username: "mb", fullName: "MB", accessLevel: "manager", roles: [] } as const;
      const b = await board({ ...env, DB: m.db } as never, { ...viewer, roles: [] }, {});
      expect(b.columns.reduce((n, c) => n + c.cards.length, 0)).toBe(533);
      expect(m.maxParams()).toBeLessThanOrEqual(100);
      // Per active card (about 13): its index entry, row, sort and live check (4), its docket header (3),
      // its job's cards through the covering index (5), whether I saw it (1). Only when something
      // changed: otherwise the poll is a 304 (see etag.test.ts).
      expect(m.read()).toBeLessThan(7_200);
      for (const q of m.sqls) {
        const plan = await queryPlan(q);
        expect(plan, q).not.toMatch(/^SCAN (cards|c|dockets|d|virtual_dockets|v)$/m);
      }
    });

    it("the board's ETag stamp reads a few single rows, not the cards", async () => {
      const m = meter(env.DB);
      expect(await boardStamp(m.db)).toMatch(/^\d+\/\/$/); // board_version, no setup yet, no inserted columns
      expect(m.read()).toBeLessThanOrEqual(4);
      for (const q of m.sqls) expect(await queryPlan(q), q).not.toMatch(/^SCAN cards/m);
    });
  });

  it("account managers come from the cache after the first call", async () => {
    await env.DB.prepare("DELETE FROM app_settings WHERE key = 'account_managers'").run();
    const first = await listAccountManagers(env.DB, NOW);
    expect(first[0]).toEqual({ accountManager: "MB", count: 5246 });
    const m = meter(env.DB);
    expect(await listAccountManagers(m.db, NOW)).toEqual(first);
    expect(m.read()).toBeLessThanOrEqual(1);
    // A day later it is counted again.
    const m2 = meter(env.DB);
    await listAccountManagers(m2.db, new Date(NOW.getTime() + 25 * 3_600_000));
    expect(m2.read()).toBeGreaterThan(10_000);
  });
});

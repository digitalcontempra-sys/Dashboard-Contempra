import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { runIncrementalSync, type SheetReader } from "../../src/worker/sync/incremental";
import { meter } from "./d1Meter";
import { HEADER, row } from "./fixtures";

/**
 * D1 free plan: 100k rows written a day. The first sync of the real sheet inserts ~12k dockets; each
 * costs the row, its primary key and five index entries (7). The data_version triggers must not add
 * an eighth per docket: a sync bumps it once per batch instead.
 */
const reader =
  (sheet: unknown[][]): SheetReader =>
  async (range) => {
    const m = /!([A-Z])(\d+):([A-Z])(\d*)$/.exec(range)!;
    const r2 = m[4] ? Number(m[4]) : sheet.length;
    return sheet.slice(Number(m[2]) - 1, r2).map((r) => r.slice(m[1].charCodeAt(0) - 65, m[3].charCodeAt(0) - 64));
  };
const sheetOf = (n: number, extra: Partial<Record<number, unknown>> = {}) => [
  HEADER,
  ...Array.from({ length: n }, (_, i) => row(200000 + n - i, { 6: `Customer ${i}`, ...extra })),
];
const version = async () => Number((await env.DB.prepare("SELECT v FROM data_version WHERE id = 1").first<{ v: number }>())!.v);
const opts = { topRows: 600, pageRows: 600 };

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM dockets"),
    env.DB.prepare("DELETE FROM sync_blocks"),
    env.DB.prepare("DELETE FROM review_items"),
    env.DB.prepare("UPDATE sync_state SET page_cursor = NULL, last_error = NULL, last_full_at = NULL WHERE id = 1"),
  ]);
});

describe("sync rows written", () => {
  it("a first load writes at most 7 rows per docket and bumps data_version once per batch", async () => {
    const m = meter(env.DB);
    const before = await version();
    const r = await runIncrementalSync({ ...env, DB: m.db }, reader(sheetOf(1200)), opts);
    expect(r).toMatchObject({ ok: true, rowsChanged: 1200 });
    expect(Number((await env.DB.prepare("SELECT count(*) AS n FROM dockets").first<{ n: number }>())!.n)).toBe(1200);
    // 7 per docket plus a few per batch (flag, bump, sync blocks, sync state).
    expect(m.written()).toBeLessThanOrEqual(1200 * 7 + 200);
    const bumps = (await version()) - before;
    expect(bumps).toBeGreaterThan(0);
    expect(bumps).toBeLessThan(30);
    // The batch flag never outlives its batch.
    expect(await env.DB.prepare("SELECT 1 FROM app_settings WHERE key = 'sync_batch'").first()).toBeNull();
  });

  it("an edited docket bumps data_version; an unchanged sheet does not", async () => {
    await runIncrementalSync(env, reader(sheetOf(5)), opts);
    const v1 = await version();
    await runIncrementalSync(env, reader(sheetOf(5)), opts);
    expect(await version()).toBe(v1);
    await runIncrementalSync(env, reader(sheetOf(5, { 7: "New project" })), opts);
    expect(await version()).toBeGreaterThan(v1);
  });

  it("writes outside a sync still bump data_version per row", async () => {
    const v = await version();
    await env.DB.prepare(
      "INSERT INTO dockets (work_order, sheet_row, comp, hold, inv, status, billing, row_hash, synced_at) VALUES ('7', 2, 0, 0, 0, 'active', 'not_billed', 'h', 't')",
    ).run();
    await env.DB.prepare("UPDATE dockets SET customer = 'X' WHERE work_order = '7'").run();
    expect(await version()).toBe(v + 2);
  });
});

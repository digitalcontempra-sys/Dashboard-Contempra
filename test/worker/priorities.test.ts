import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { TaskCardDTO } from "../../src/shared/types";
import { listDockets } from "../../src/worker/db/dockets";
import { runSync } from "../../src/worker/sync/syncDockets";
import { HEADER, row } from "./fixtures";
import { api, createUser, login, resetAuthTables } from "./helpers";

// 2026-10-19 (Monday) at noon Winnipeg time.
const NOW = new Date("2026-10-19T17:00:00Z");
const S = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000 + 25569;

describe("docket priorities on the Main Dashboard", () => {
  beforeAll(async () => {
    for (const t of ["card_events", "cards", "docket_jobs", "virtual_dockets", "dockets"]) await env.DB.prepare(`DELETE FROM ${t}`).run();
    await runSync(env, [
      HEADER,
      row(400, { 0: S("2026-10-10"), 1: S("2026-10-25"), 6: "Dated later" }),
      row(401, { 0: S("2026-10-11"), 1: S("2026-10-21"), 6: "Dated sooner" }),
      row(402, { 0: S("2026-10-12"), 1: "Low Priority", 6: "Low" }),
      row(403, { 0: S("2026-10-13"), 1: "priority", 6: "Priority new" }),
      row(404, { 0: S("2026-10-05"), 1: "PRIORITY", 6: "Priority old" }),
      row(405, { 0: S("2026-10-06"), 1: "ASAP", 6: "Old ASAP" }),
      row(406, { 0: S("2026-10-07"), 1: "Rush", 6: "Rush" }),
      row(407, { 0: S("2026-10-08"), 6: "Nothing" }),
    ]);
  });

  const wos = async (bucket: Parameters<typeof listDockets>[1]["bucket"]) =>
    (await listDockets(env.DB, { view: "active", bucket }, NOW)).items.map((i) => i.workOrder);

  it("Upcoming: dates first (soonest first), then Priority, then Low Priority, each newest first", async () => {
    expect(await wos("upcoming")).toEqual(["401", "400", "403", "404", "402"]);
  });

  it("Rush / Today keeps Rush and the old ASAP / NOW; No Due Date only has the rest", async () => {
    expect(await wos("rush_today")).toEqual(["406", "405"]);
    expect(await wos("no_due_date")).toEqual(["407"]);
    const r = await listDockets(env.DB, { view: "active" }, NOW);
    expect(r.counts).toMatchObject({ rush_today: 2, upcoming: 5, no_due_date: 1 });
    expect(r.items.find((i) => i.workOrder === "402")).toMatchObject({ bucket: "upcoming", section: "upcoming", dueRaw: "Low Priority" });
  });

  it("migration 0028 sets the level of dockets already loaded", async () => {
    await env.DB.prepare("UPDATE dockets SET due_rush = 0 WHERE work_order IN ('402', '403', '406')").run();
    const m = env.TEST_MIGRATIONS.find((x) => x.name.startsWith("0028_"))!;
    for (const q of m.queries) await env.DB.prepare(q).run();
    const { results } = await env.DB.prepare("SELECT work_order, due_rush FROM dockets WHERE work_order IN ('402', '403', '406') ORDER BY work_order").all();
    expect(results).toEqual([
      { work_order: "402", due_rush: 3 },
      { work_order: "403", due_rush: 2 },
      { work_order: "406", due_rush: 1 },
    ]);
  });
});

describe("task card priorities", () => {
  let ana = "";
  const ids: Record<string, number> = {};
  beforeEach(async () => {
    await env.DB.prepare("DELETE FROM task_cards").run();
    await resetAuthTables();
    ids.ana = await createUser("ana", "staff");
    ids.erin = await createUser("erin", "staff");
    ana = await login("ana");
  });

  const send = (due: unknown) => api("/api/task-cards", { method: "POST", cookie: ana, json: { toUserId: ids.erin, note: "Call the vendor", due } });

  it("takes Priority and Low Priority, grouped as Upcoming", async () => {
    for (const kind of ["priority", "low_priority"]) {
      const res = await send({ kind });
      expect(res.status).toBe(200);
      expect((await res.json()) as TaskCardDTO).toMatchObject({ due: { kind }, bucket: "upcoming" });
    }
  });

  it("an edit can set a priority", async () => {
    const t = (await (await send({ kind: "today" })).json()) as TaskCardDTO;
    const res = await api(`/api/task-cards/${t.id}`, { method: "PUT", cookie: ana, json: { note: "x", dueKind: "low_priority" } });
    expect(res.status).toBe(200);
    expect((await res.json()) as TaskCardDTO).toMatchObject({ due: { kind: "low_priority" }, bucket: "upcoming" });
  });
});

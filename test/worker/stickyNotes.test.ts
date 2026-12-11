import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { flushCardSheet, PRODUCTION_COLUMNS_VERSION, STAGE_HEADERS } from "../../src/worker/cards/sheetSync";
import { sheetLayout } from "../../src/worker/sheet/layout";
import { runSync } from "../../src/worker/sync/syncDockets";
import { cardOf, handDocket, post, put, setupCards, teardownCards } from "./cardHelpers";
import { HEADER, row } from "./fixtures";
import { api } from "./helpers";

let s: Awaited<ReturnType<typeof setupCards>>;
beforeEach(async () => {
  s = await setupCards();
  await env.DB.prepare("DELETE FROM task_cards").run();
  await runSync(env, [HEADER, row(91487, { 6: "Tartan Towing" })]);
  await env.DB.prepare("DELETE FROM user_codes").run();
  await env.DB.prepare("INSERT INTO user_codes (code, user_id, sort) VALUES ('JB', ?, 0), ('JX', ?, 1)").bind(s.ids.mgr, s.ids.mgr).run();
});
afterEach(teardownCards);

const setup = () => post("/api/admin/production-columns", s.admin, { confirm: "SET UP" });
const sheetRow = (wo: string) => s.g.sheet.rowOf(wo)!;
const note = async (cookie: string, wo: string, text: string, meId: number) => {
  const res = await post("/api/task-cards", cookie, { toUserId: meId, note: text, workOrder: wo });
  expect(res.status).toBe(200);
  return ((await res.json()) as { id: number }).id;
};

describe("Sticky Notes column (L)", () => {
  it("set up on a new sheet inserts Sticky Notes in L and STATUS in M", async () => {
    expect((await setup()).status).toBe(200);
    const head = s.g.sheet.rows[0];
    expect(head.slice(10, 14)).toEqual(["ROLE", "Sticky Notes", "STATUS", "Inv"]);
    expect(head[17]).toBe("LINK");
    expect(head.slice(18, 32)).toEqual(STAGE_HEADERS);
    expect(sheetRow("91487")[6]).toBe("Tartan Towing");
    const flag = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'production_columns'").first();
    expect(flag).toEqual({ value: PRODUCTION_COLUMNS_VERSION });
    expect(PRODUCTION_COLUMNS_VERSION).toBe("v8");
    // Again: nothing more to insert.
    expect((await setup()).status).toBe(409);
    expect(s.g.sheet.rows[0].filter((h) => h === "Sticky Notes" || h === "STATUS")).toHaveLength(2);
  });

  it("a failure between the two insertions keeps the layout true to the sheet; pressing again finishes", async () => {
    const insert = s.g.sheet.insertColumn.bind(s.g.sheet);
    let calls = 0;
    s.g.sheet.insertColumn = async (i, h) => {
      if (++calls === 2) throw new Error("Google Sheets write failed (503)");
      return insert(i, h);
    };
    expect((await setup()).status).toBeGreaterThanOrEqual(500);
    // STATUS is in the sheet (L) and remembered; Sticky Notes is not, so logical writes still land right.
    expect(s.g.sheet.rows[0].slice(10, 13)).toEqual(["ROLE", "STATUS", "Inv"]);
    expect(await sheetLayout(env.DB)).toEqual(["STATUS"]);
    expect((await setup()).status).toBe(200);
    expect(s.g.sheet.rows[0].slice(10, 14)).toEqual(["ROLE", "Sticky Notes", "STATUS", "Inv"]);
    expect(await sheetLayout(env.DB)).toEqual(["STICKY_NOTES", "STATUS"]);
  });

  it("upgrades a v7 sheet in place: inserts L only, keeps Q–AD, fills L for dockets with notes", async () => {
    // A v7 sheet: STATUS in L, Stage…Photos in R–AE, one stage cell filled.
    await s.g.sheet.insertColumn(11, "STATUS");
    const head = s.g.sheet.rows[0];
    STAGE_HEADERS.forEach((h, i) => (head[17 + i] = h));
    const r = s.g.sheet.rows.findIndex((x) => String(x[2]) === "91487");
    s.g.sheet.rows[r][11] = "Starting";
    s.g.sheet.rows[r][19] = "Design: Ira";
    await env.DB.batch([
      env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('production_columns', 'v7')"),
      env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('status_column', '')"),
    ]);
    await note(s.manager, "91487", "waiting for install location", s.ids.mgr);

    expect((await setup()).status).toBe(200);
    expect(s.g.sheet.inserted.map((i) => i.header)).toEqual(["STATUS", "Sticky Notes"]);
    expect(s.g.sheet.rows[0].slice(10, 14)).toEqual(["ROLE", "Sticky Notes", "STATUS", "Inv"]);
    expect(s.g.sheet.rows[0].filter((h) => h === "STATUS")).toHaveLength(1);
    expect(sheetRow("91487")[12]).toBe("Starting");
    expect(sheetRow("91487")[20]).toBe("Design: Ira");
    const queued = await env.DB.prepare("SELECT work_order FROM card_sheet_queue").all<{ work_order: string }>();
    expect(queued.results.map((q) => q.work_order)).toContain("91487");
    await flushCardSheet(env, "91487");
    expect(sheetRow("91487")[11]).toBe("JB: waiting for install location");
    // A docket without cards: only L is written (its stage cells stay as they were).
    expect(sheetRow("91487")[20]).toBe("Design: Ira");
    expect(sheetRow("91487")[12]).toBe("Starting");
  });

  it("rewrites the cell on create, edit, Done and delete", async () => {
    await setup();
    const a = await note(s.manager, "91487", "call the client", s.ids.mgr);
    await flushCardSheet(env, "91487");
    expect(sheetRow("91487")[11]).toBe("JB: call the client");

    const b = await note(s.admin, "91487", "check vinyl", s.ids.boss);
    await flushCardSheet(env, "91487");
    expect(sheetRow("91487")[11]).toBe("boss: check vinyl\nJB: call the client");

    expect((await put(`/api/task-cards/${a}`, s.manager, { note: "call the client today", dueKind: "none" })).status).toBe(200);
    await flushCardSheet(env, "91487");
    expect(sheetRow("91487")[11]).toBe("boss: check vinyl\nJB: call the client today");

    expect((await post(`/api/task-cards/${a}/done`, s.manager)).status).toBe(200);
    await flushCardSheet(env, "91487");
    expect(sheetRow("91487")[11]).toBe("boss: check vinyl\n✓ JB: call the client today");

    expect((await api(`/api/task-cards/${b}`, { method: "DELETE", cookie: s.admin })).status).toBe(200);
    await flushCardSheet(env, "91487");
    expect(sheetRow("91487")[11]).toBe("✓ JB: call the client today");
  });

  it("a docket with cards gets its notes next to K and STATUS", async () => {
    await setup();
    await s.staffWith("ira", "designer");
    const d = await handDocket(s.manager, [{ userId: s.ids.ira, instruction: "Logo" }]);
    await note(s.manager, d.workOrder, "rush proof", s.ids.mgr);
    await flushCardSheet(env, d.workOrder);
    expect(sheetRow(d.workOrder).slice(10, 13)).toEqual(["ira", "JB: rush proof", "Starting"]);
    expect((await cardOf(d.workOrder, s.ids.ira)).status).toBe("active");
  });
});

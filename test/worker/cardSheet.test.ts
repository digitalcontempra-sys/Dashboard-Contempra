import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  flushCardSheet,
  PRODUCTION_COLUMNS_VERSION,
  PRODUCTION_HEADERS,
  queueCardSheet,
  retryCardSheet,
  STAGE_HEADERS,
  stageRowCells,
  TRACKING_HEADERS,
  TRACKING_TAB,
  trackingLine,
} from "../../src/worker/cards/sheetSync";
import {
  cardOf,
  cardsOf,
  docketForm,
  errorOf,
  handDocket,
  move,
  newDocket,
  post,
  put,
  route,
  setupCards,
  setDesignFields,
  DESIGN_READY,
  step,
  teardownCards,
} from "./cardHelpers";

let s: Awaited<ReturnType<typeof setupCards>>;
const OLD = ["SUB", "QC", "Design", "Print", "Lam", "Cut", "Fin", "Inst", "Notes2"];

beforeEach(async () => {
  s = await setupCards();
  // The live sheet has old headers in Q..Y and some legacy values.
  s.g.sheet.rows[0].push(...OLD);
  s.g.sheet.rows[1].push("x", "", "", "", "", "", "", "", "old");
});
afterEach(teardownCards);

const setup = () => post("/api/admin/production-columns", s.admin, { confirm: "SET UP" });
/** A row as the code sees it (A–P, Q–AD), without the inserted Sticky Notes / STATUS columns. */
const logical = (r: unknown[]) => s.g.sheet.logical(r);
const sheetRow = (wo: string) => logical(s.g.sheet.rowOf(wo)!);
const stageCells = (wo: string) => sheetRow(wo).slice(16, 30);
const today = new Intl.DateTimeFormat("en-US", { timeZone: "America/Winnipeg", month: "2-digit", day: "2-digit" }).format(new Date());

describe("Set up production columns", () => {
  it("archives Q–Y, clears them and writes the new headers", async () => {
    const res = await setup();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ archivedRows: 1 });
    expect(s.g.sheet.tabs["Legacy Q-Y"]).toEqual([
      ["Work Order", ...OLD],
      [91487, "x", "", "", "", "", "", "", "", "old"],
    ]);
    expect(logical(s.g.sheet.rows[0]).slice(16, 30)).toEqual(STAGE_HEADERS);
    expect(logical(s.g.sheet.rows[1]).slice(16, 25).every((v) => v === "")).toBe(true);
    expect(s.g.sheet.tabs.Production).toEqual([PRODUCTION_HEADERS]);
    const flag = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'production_columns'").first();
    expect(flag).toEqual({ value: PRODUCTION_COLUMNS_VERSION });
  });

  it("runs once, needs confirmation, and is for admins only", async () => {
    expect((await post("/api/admin/production-columns", s.admin, {})).status).toBe(400);
    expect((await post("/api/admin/production-columns", s.manager, { confirm: "SET UP" })).status).toBe(403);
    expect((await setup()).status).toBe(200);
    const again = await setup();
    expect(again.status).toBe(409);
    expect(await errorOf(again)).toBe("Production columns are already set up.");
  });
});

describe("Photos column", () => {
  it("a sheet on the Q–AA layout gets the Photos header in AC", async () => {
    expect((await setup()).status).toBe(200);
    s.g.sheet.rows[0].splice(18, 14, ...STAGE_HEADERS.slice(0, 10), "Assigned");
    await env.DB.prepare("UPDATE app_settings SET value = 'v2' WHERE key = 'production_columns'").run();
    const res = await setup();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ archivedRows: 0, updated: true });
    expect(logical(s.g.sheet.rows[0])[29]).toBe("Photos");
  });

  it("links the docket's photo folder from column AC", async () => {
    await setup();
    const d = await newDocket(s.manager, route("installer"));
    const [c] = await cardsOf(d.workOrder);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO docket_photo_folders (work_order, folder_id, link) VALUES (?, 'f1', 'https://drive.google.com/drive/folders/f1')").bind(d.workOrder),
      env.DB.prepare("INSERT INTO card_photos (card_id, work_order, drive_file_id, link, name, created_at) VALUES (?, ?, 'p1', 'l', 'n', 't')").bind(c.id, d.workOrder),
      env.DB.prepare("INSERT INTO card_photos (card_id, work_order, drive_file_id, link, name, created_at) VALUES (?, ?, 'p2', 'l', 'n', 't')").bind(c.id, d.workOrder),
    ]);
    await queueCardSheet(env.DB, d.workOrder);
    await flushCardSheet(env, d.workOrder);
    expect(sheetRow(d.workOrder)[29]).toBe('=HYPERLINK("https://drive.google.com/drive/folders/f1","Photos (2)")');
  });
});

describe("Contour Cut column", () => {
  it("a sheet set up before Contour Cut existed gets the new headers, keeping its legacy tab", async () => {
    expect((await setup()).status).toBe(200);
    // Simulate the first layout (Q–Z, no Contour Cut) and its settings value.
    s.g.sheet.rows[0].splice(18, 11, "Stage", "Design", "Print Roll", "Print FB", "Laminate", "Liquid Lam", "Colex", "Finishing", "Install", "Assigned");
    await env.DB.prepare("UPDATE app_settings SET value = 'ready' WHERE key = 'production_columns'").run();
    const legacy = s.g.sheet.tabs["Legacy Q-Y"];
    const res = await setup();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ archivedRows: 0, updated: true });
    expect(logical(s.g.sheet.rows[0]).slice(16, 30)).toEqual(STAGE_HEADERS);
    expect(STAGE_HEADERS[5]).toBe("Contour Cut");
    expect(STAGE_HEADERS[10]).toBe("Measure");
    expect(STAGE_HEADERS[11]).toBe("Sub Contract");
    expect(STAGE_HEADERS[12]).toBe("Assigned");
    expect(STAGE_HEADERS[13]).toBe("Photos");
    expect(s.g.sheet.tabs["Legacy Q-Y"]).toBe(legacy);
    const flag = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'production_columns'").first();
    expect(flag).toEqual({ value: PRODUCTION_COLUMNS_VERSION });
  });

  it("a Contour Cut step shows in column V", async () => {
    await setup();
    const d = await newDocket(s.manager, route("contour_cut"));
    await flushCardSheet(env, d.workOrder);
    expect(stageCells(d.workOrder)[0]).toBe("Contour Cut");
    expect(stageCells(d.workOrder)[5]).toBe("Active · Team");
  });
});

describe("Measure column", () => {
  it("a Measure card shows in its column, after Install", async () => {
    await setup();
    await s.staffWith("gary", "measure");
    const d = await handDocket(s.manager, [{ userId: s.ids.gary, instruction: "Measure the wall" }]);
    await flushCardSheet(env, d.workOrder);
    expect(stageCells(d.workOrder)[0]).toBe("Measure");
    expect(stageCells(d.workOrder)[10]).toBe("Active · gary");
    expect(stageCells(d.workOrder)[12]).toBe("gary");
  });

  it("a sheet on the v5 layout is updated to the current layout", async () => {
    expect((await setup()).status).toBe(200);
    s.g.sheet.rows[0].splice(18, 14, ...STAGE_HEADERS.slice(0, 10), "Assigned", "Photos");
    await env.DB.prepare("UPDATE app_settings SET value = 'v5' WHERE key = 'production_columns'").run();
    const res = await setup();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ archivedRows: 0, updated: true });
    expect(logical(s.g.sheet.rows[0]).slice(16, 30)).toEqual(STAGE_HEADERS);
  });
});

describe("Sub Contract column", () => {
  it("a Sub Contract card shows in its column, after Measure", async () => {
    await setup();
    await env.DB.prepare("INSERT INTO user_roles (user_id, role_id) VALUES (?, 'subcontract')").bind(s.ids.mgr).run();
    const d = await handDocket(s.manager, [{ userId: s.ids.mgr, roleId: "subcontract", instruction: "Channel letters" }]);
    await flushCardSheet(env, d.workOrder);
    expect(stageCells(d.workOrder)[0]).toBe("Sub Contract");
    expect(stageCells(d.workOrder)[11]).toBe("Active · mgr");
    expect(stageCells(d.workOrder)[12]).toBe("mgr");
  });

  it("a sheet on the v6 layout is updated in place to the current layout, rewriting the cells from the cards", async () => {
    await setup();
    await s.staffWith("gary", "measure");
    const d = await handDocket(s.manager, [{ userId: s.ids.gary, instruction: "Measure the wall" }]);
    // v6: Measure, then Assigned and Photos (no Sub Contract).
    s.g.sheet.rows[0].splice(18, 14, ...STAGE_HEADERS.slice(0, 11), "Assigned", "Photos");
    await env.DB.prepare("UPDATE app_settings SET value = 'v6' WHERE key = 'production_columns'").run();
    const res = await setup();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ archivedRows: 0, updated: true });
    expect(PRODUCTION_COLUMNS_VERSION).toBe("v8");
    expect(logical(s.g.sheet.rows[0]).slice(16, 30)).toEqual(STAGE_HEADERS);
    await retryCardSheet(env);
    expect(stageCells(d.workOrder)[10]).toBe("Active · gary");
    expect(stageCells(d.workOrder)[11]).toBe("—");
    expect(stageCells(d.workOrder)[12]).toBe("gary");
  });
});

describe("Stage columns", () => {
  it("stay untouched (but queued) until the columns are set up", async () => {
    const d = await newDocket(s.manager, route("designer", "printer_roll"));
    const [c] = await cardsOf(d.workOrder);
    await post(`/api/cards/${c.id}/continue`, s.manager, { version: c.version });
    await flushCardSheet(env, d.workOrder);
    expect(sheetRow(d.workOrder).length).toBe(16);
    const q = await env.DB.prepare("SELECT work_order FROM card_sheet_queue WHERE work_order = ?").bind(d.workOrder).first();
    expect(q).toEqual({ work_order: d.workOrder });
  });

  it("show the stage of every area and the Production tab rows", async () => {
    await setup();
    const ira = await s.staffWith("ira", "designer");
    const erin = await s.staffWith("erin", "printer_roll");
    const lee = await s.staffWith("lee", "laminate_roll");
    const d = await handDocket(s.manager, [{ userId: s.ids.ira, instruction: "Logo" }]);
    await setDesignFields(d.workOrder, DESIGN_READY);
    await move(await cardOf(d.workOrder, s.ids.ira), "continue", ira, { to: [{ userId: s.ids.erin, instruction: "Print" }] });
    let c = await cardOf(d.workOrder, s.ids.erin);
    await put(`/api/cards/${c.id}/fields`, erin, { fields: { printed: true, file: "ok" }, version: c.version });
    await move({ ...c, version: c.version + 1 }, "continue", erin, { to: [{ userId: s.ids.lee, instruction: "Laminate" }] });
    await flushCardSheet(env, d.workOrder);
    expect(stageCells(d.workOrder)).toEqual([
      "Laminate",
      `✓ ira ${today}`,
      `✓ erin ${today}`,
      "—",
      "Active · lee",
      "—",
      "—",
      "—",
      "—",
      "—",
      "—",
      "—",
      "lee",
      "",
    ]);
    const prod = s.g.sheet.tabs.Production.slice(1);
    expect(prod.map((r) => [r[0], r[2], r[3], r[5]])).toEqual([
      [d.workOrder, 1, "Designer", "Done"],
      [d.workOrder, 2, "Printer Roll", "Done"],
      [d.workOrder, 3, "Laminate Roll", "Active"],
    ]);
    expect(prod[1][6]).toBe("Printed ✓ · File: OK");
    expect(await env.DB.prepare("SELECT count(*) AS n FROM card_sheet_queue").first()).toEqual({ n: 0 });

    // A second flush updates rows in place.
    c = await cardOf(d.workOrder, s.ids.lee);
    await move(c, "send-back", lee, { reason: "New logo" });
    await flushCardSheet(env, d.workOrder);
    expect(s.g.sheet.tabs.Production).toHaveLength(4);
    expect(stageCells(d.workOrder)[2]).toBe("Returned · New logo");
    expect(s.g.sheet.tabs.Production[2][5]).toBe("Returned");
  });

  it("a failed write stays queued and the cron retries it", async () => {
    // Create before the columns are ready, so no background flush races this test; then mark them ready.
    const d = await newDocket(s.manager, route("printer_roll"));
    await new Promise((r) => setTimeout(r, 100)); // let the save's background flush finish (it is a no-op: not ready)
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('production_columns', ?)").bind(PRODUCTION_COLUMNS_VERSION).run();
    s.g.sheet.tabs.Production = [[...PRODUCTION_HEADERS]];
    s.g.sheet.tabs[TRACKING_TAB] = [[...TRACKING_HEADERS]];
    await queueCardSheet(env.DB, d.workOrder);
    s.g.sheet.failNext("updateCells");
    await flushCardSheet(env, d.workOrder);
    const q = await env.DB.prepare("SELECT attempts, last_error FROM card_sheet_queue WHERE work_order = ?").bind(d.workOrder).first<{
      attempts: number;
      last_error: string;
    }>();
    expect(q?.attempts).toBe(1);
    expect(q?.last_error).toContain("503");
    await retryCardSheet(env);
    expect(stageCells(d.workOrder)[0]).toBe("Print Roll");
    expect(await env.DB.prepare("SELECT count(*) AS n FROM card_sheet_queue").first()).toEqual({ n: 0 });
  });

  it("column K shows who has the docket now: the person, the creator, or who closed it", async () => {
    await setup();
    const ira = await s.staffWith("ira", "designer");
    const erin = await s.staffWith("erin", "printer_roll");
    const d = await handDocket(s.manager, [{ userId: s.ids.ira, instruction: "Logo" }]);
    await setDesignFields(d.workOrder, DESIGN_READY);
    await flushCardSheet(env, d.workOrder);
    expect(sheetRow(d.workOrder)[10]).toBe("ira");

    await move(await cardOf(d.workOrder, s.ids.ira), "continue", ira, { to: [{ userId: s.ids.erin, instruction: "Print" }] });
    await post(`/api/cards/${(await cardOf(d.workOrder, s.ids.erin)).id}/claim`, erin);
    await flushCardSheet(env, d.workOrder);
    expect(sheetRow(d.workOrder)[10]).toBe("erin");

    const p = await cardOf(d.workOrder, s.ids.erin);
    await put(`/api/cards/${p.id}/fields`, erin, { fields: { printed: true, file: "ok" }, version: p.version });
    await move({ ...p, version: p.version + 1 }, "done", erin);
    await flushCardSheet(env, d.workOrder);
    expect(sheetRow(d.workOrder)[10]).toBe("mgr"); // back with its creator

    await move(await cardOf(d.workOrder, s.ids.mgr, { creator: true }), "close", s.manager);
    await flushCardSheet(env, d.workOrder);
    expect(sheetRow(d.workOrder)[10]).toBe("mgr"); // whoever closed it
  });

  it("column K lists parallel holders once each, comma separated", async () => {
    await setup();
    await s.staffWith("ira", "designer");
    const d = await newDocket(s.manager, [
      { name: "Banner", steps: [step("designer", [s.ids.ira])] },
      { name: "Decals", steps: [step("designer", [s.ids.ira])] },
      { name: "Signs", steps: [step("colex")] },
    ]);
    await flushCardSheet(env, d.workOrder);
    expect(sheetRow(d.workOrder)[10]).toBe("ira, Colex");
  });

  it("column K is cleared when no card is active and not all are done", () => {
    const card = { status: "waiting", role_id: "colex", role_label: "Colex", assignee_ids: "[]", fields_json: "{}", claimed_name: null };
    const cells = stageRowCells([card] as unknown as Parameters<typeof stageRowCells>[0], new Map(), { hold: null, comp: null });
    expect(cells.K).toBe("");
  });

  it("a docket without cards keeps its column K", async () => {
    await setup();
    s.g.sheet.rows[1][10] = "IN ship room";
    await queueCardSheet(env.DB, "91487");
    await flushCardSheet(env, "91487");
    expect(sheetRow("91487")[10]).toBe("IN ship room");
  });

  it("Close docket marks COMP and Restore clears it; designer On hold marks HOLD", async () => {
    await setup();
    const col = await s.staffWith("cole", "colex");
    const a = await handDocket(s.manager, [{ userId: s.ids.cole, instruction: "Cut" }]);
    const c = await cardOf(a.workOrder, s.ids.cole);
    await put(`/api/cards/${c.id}/fields`, col, { fields: { completed: true }, version: c.version });
    await move({ ...c, version: c.version + 1 }, "done", col);
    const creator = await cardOf(a.workOrder, s.ids.mgr, { creator: true });
    await move(creator, "close", s.manager);
    await flushCardSheet(env, a.workOrder);
    expect(sheetRow(a.workOrder)[3]).toBe(true);
    expect(stageCells(a.workOrder)[0]).toBe("Done");
    await post(`/api/cards/${creator.id}/restore`, s.admin);
    await flushCardSheet(env, a.workOrder);
    expect(sheetRow(a.workOrder)[3]).toBe(false);

    const b = await newDocket(s.manager, route("designer"));
    const [dc] = await cardsOf(b.workOrder);
    await put(`/api/cards/${dc.id}/fields`, s.manager, { fields: { onHold: true }, version: dc.version });
    await flushCardSheet(env, b.workOrder);
    expect(sheetRow(b.workOrder)[4]).toBe(true);
  });
});

describe("Docket Tracking tab", () => {
  const WHEN = /^(.+?) - (.+) - [A-Z][a-z]+ \d{1,2} \d{4} - \d{1,2}:\d{2} (AM|PM)$/;
  const lines = (wo: string) => {
    const r = s.g.sheet.tabs[TRACKING_TAB].find((x) => String(x[0]) === wo)!;
    return String(r[2]).split("\n").map((l) => l.match(WHEN)!.slice(1, 3));
  };

  it("formats a line in Winnipeg time", () => {
    // Summer dates: Winnipeg is UTC-5 then.
    expect(trackingLine("Ira", "received", "2026-07-23T14:37:00.000Z")).toBe("Ira - received - July 23 2026 - 9:37 AM");
    expect(trackingLine("Erin", "started", "2026-07-24T18:05:00.000Z")).toBe("Erin - started - July 24 2026 - 1:05 PM");
    // Owner-confirmed on 2026-11-23: Winnipeg clocks read 10:32 at 15:36 UTC (UTC-5 in November).
    expect(trackingLine("Ira", "received", "2026-11-23T15:36:00.000Z")).toBe("Ira - received - November 23 2026 - 10:36 AM");
  });

  it("set up creates the tab with its headers; an older layout gets it too, keeping Legacy Q-Y", async () => {
    await setup();
    expect(s.g.sheet.tabs[TRACKING_TAB]).toEqual([TRACKING_HEADERS]);
    delete s.g.sheet.tabs[TRACKING_TAB];
    await env.DB.prepare("UPDATE app_settings SET value = 'v3' WHERE key = 'production_columns'").run();
    const legacy = s.g.sheet.tabs["Legacy Q-Y"];
    expect((await setup()).status).toBe(200);
    expect(s.g.sheet.tabs[TRACKING_TAB]).toEqual([TRACKING_HEADERS]);
    expect(s.g.sheet.tabs["Legacy Q-Y"]).toBe(legacy);
  });

  it("stamps every hand-off, one row per docket updated in place", async () => {
    await setup();
    const ira = await s.staffWith("ira", "designer");
    const erin = await s.staffWith("erin", "printer_roll");
    const d = await handDocket(s.manager, [{ userId: s.ids.ira, instruction: "Logo" }]);
    await setDesignFields(d.workOrder, DESIGN_READY);
    const wo = d.workOrder;
    await post(`/api/cards/${(await cardOf(wo, s.ids.ira)).id}/claim`, ira);
    await move(await cardOf(wo, s.ids.ira), "continue", ira, { to: [{ userId: s.ids.erin, instruction: "Print 2 banners 3x6" }] });
    await post(`/api/cards/${(await cardOf(wo, s.ids.erin)).id}/claim`, erin);
    await flushCardSheet(env, wo);
    await flushCardSheet(env, wo);
    const rows = s.g.sheet.tabs[TRACKING_TAB].filter((x) => String(x[0]) === wo);
    expect(rows).toHaveLength(1);
    expect(rows[0][1]).toBe(sheetRow(wo)[6]);
    expect(lines(wo)).toEqual([
      ["mgr", "created"],
      ["ira", "received from mgr"],
      ["ira", "started"],
      ["ira", "sent to erin (Print 2 banners 3x6)"],
      ["erin", "received from ira"],
      ["erin", "started"],
    ]);

    await move(await cardOf(wo, s.ids.erin), "send-back", erin, { reason: "Wrong size" });
    await setDesignFields(wo, DESIGN_READY);
    await move(await cardOf(wo, s.ids.ira), "proof-sent", ira);
    await move(await cardOf(wo, s.ids.ira), "approved", ira);
    await move(await cardOf(wo, s.ids.ira), "continue", ira, { to: [{ userId: s.ids.erin, instruction: "Print" }] });
    const p = await cardOf(wo, s.ids.erin);
    await put(`/api/cards/${p.id}/fields`, erin, { fields: { printed: true, file: "ok" }, version: p.version });
    await move({ ...p, version: p.version + 1 }, "sample-sent", erin);
    await move(await cardOf(wo, s.ids.erin), "approved", erin);
    await move(await cardOf(wo, s.ids.erin), "done", erin);
    const creator = await cardOf(wo, s.ids.mgr, { creator: true });
    await move(creator, "close", s.manager);
    await post(`/api/cards/${creator.id}/restore`, s.admin);
    await flushCardSheet(env, wo);
    expect(lines(wo).slice(6)).toEqual([
      ["erin", "returned to ira (Wrong size)"],
      ["ira", "proof sent to client"],
      ["ira", "approved"],
      ["ira", "sent to erin (Print)"],
      ["erin", "received from ira"],
      ["erin", "sample sent to client"],
      ["erin", "approved"],
      ["erin", "done, back to mgr"],
      ["mgr", "closed"],
      ["boss", "restored"],
    ]);
  });

  it("a missing tab is created on the fly instead of blocking the docket's sheet writes", async () => {
    await setup();
    delete s.g.sheet.tabs[TRACKING_TAB];
    const d = await newDocket(s.manager, route("colex"));
    await queueCardSheet(env.DB, d.workOrder);
    await flushCardSheet(env, d.workOrder);
    expect(s.g.sheet.tabs[TRACKING_TAB][0]).toEqual(TRACKING_HEADERS);
    expect(lines(d.workOrder)).toEqual([
      ["mgr", "created"],
      ["Colex", "received"],
    ]);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM card_sheet_queue").first()).toEqual({ n: 0 });
  });

  it("reassigning an active card in the route editor counts as received", async () => {
    await setup();
    await s.staffWith("ira", "designer");
    await s.staffWith("ana", "designer");
    const d = await newDocket(s.manager, [{ name: "Whole docket", steps: [step("designer", [s.ids.ira])] }]);
    const res = await put(`/api/virtual-dockets/${d.workOrder}`, s.manager, {
      form: docketForm(),
      jobs: [{ name: "Whole docket", steps: [step("designer", [s.ids.ana])] }],
      version: d.version,
    });
    expect(res.status).toBe(200);
    await flushCardSheet(env, d.workOrder);
    expect(lines(d.workOrder)).toEqual([
      ["mgr", "created"],
      ["ira", "received"],
      ["ana", "received"],
    ]);
  });
});

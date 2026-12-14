import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LABOUR_ROWS, type DocketForm } from "../../src/shared/docketForm";
import { todayInBusinessTz } from "../../src/shared/rules";
import type { CardEventDTO, VirtualDocketDTO } from "../../src/shared/types";
import { planLabourFill } from "../../src/worker/cards/labour";
import { allCards, cardOf, docketForm, handDocket, move, post, put, setupCards, teardownCards } from "./cardHelpers";
import { api } from "./helpers";

let t: Awaited<ReturnType<typeof setupCards>>;
beforeEach(async () => {
  t = await setupCards();
});
afterEach(teardownCards);

type Row = DocketForm["labour"][number];
const today = () => todayInBusinessTz(new Date());
const docket = async (wo: string) => (await (await api(`/api/virtual-dockets/${wo}`, { cookie: t.manager })).json()) as VirtualDocketDTO;
const labour = async (wo: string) => (await docket(wo)).form.labour;
const names = (rows: Row[]) => rows.map((r) => r.name);
const history = async (wo: string) => (await (await api(`/api/virtual-dockets/${wo}/history`, { cookie: t.manager })).json()) as CardEventDTO[];
const card = async (id: number) => (await allCards(await woOf(id))).find((c) => c.id === id)!;
const woOf = async (id: number) => (await env.DB.prepare("SELECT work_order FROM cards WHERE id = ?").bind(id).first<{ work_order: string }>())!.work_order;
const setFields = (id: number, fields: Record<string, unknown>) =>
  env.DB.prepare("UPDATE cards SET fields_json = ? WHERE id = ?").bind(JSON.stringify(fields), id).run();

/** A docket handed to Ira (no area: a General card). */
async function toIra(form = docketForm()) {
  const ira = await t.staffWith("ira");
  const d = await handDocket(t.manager, [{ userId: t.ids.ira, instruction: "Cut vinyl" }], form);
  return { ira, wo: d.workOrder };
}

describe("labour autofill on a production move", () => {
  it("Done fills the next empty row: who started it, the area, Winnipeg date, no hours", async () => {
    const { ira, wo } = await toIra();
    const before = await docket(wo);
    await post(`/api/cards/${(await cardOf(wo, t.ids.ira)).id}/claim`, ira);
    expect((await move(await cardOf(wo, t.ids.ira), "done", ira)).status).toBe(200);
    const after = await docket(wo);
    expect(after.form.labour[0]).toEqual({ name: "ira", work: "General", hrs: "", date: today() });
    expect(after.form.labour.slice(1).every((r) => !r.name && !r.work)).toBe(true);
    expect(after.version).toBe(before.version + 1);
  });

  it("without I'm on it, the row names whoever moved the card", async () => {
    const { wo } = await toIra();
    expect((await move(await cardOf(wo, t.ids.ira), "done", t.manager)).status).toBe(200);
    expect((await labour(wo))[0].name).toBe("mgr");
  });

  it("a manager finishing a card someone started writes the person who started it", async () => {
    const { ira, wo } = await toIra();
    await post(`/api/cards/${(await cardOf(wo, t.ids.ira)).id}/claim`, ira);
    await move(await cardOf(wo, t.ids.ira), "done", t.manager);
    expect((await labour(wo))[0].name).toBe("ira");
  });

  it("Proof sent and Sample sent fill nothing (the card stays); Continue fills a row (with the machine)", async () => {
    const ira = await t.staffWith("ira", "designer");
    const seb = await t.staffWith("seb", "printer_roll");
    const kim = await t.staffWith("kim");
    const d = await handDocket(t.manager, [
      { userId: t.ids.ira, roleId: "designer", instruction: "Proof" },
      { userId: t.ids.seb, instruction: "Print" },
      { userId: t.ids.kim, instruction: "Call" },
    ]);
    const i = await cardOf(d.workOrder, t.ids.ira);
    await setFields(i.id, { designed: true, exported: true, file: "Logo.pdf" });
    expect((await move(await card(i.id), "proof-sent", ira)).status).toBe(200);
    const s = await cardOf(d.workOrder, t.ids.seb);
    await setFields(s.id, { machine: "Mimaki 1", printed: true, file: "ok" });
    expect((await move(await card(s.id), "sample-sent", seb)).status).toBe(200);
    expect(names(await labour(d.workOrder)).filter(Boolean)).toEqual([]);
    expect((await move(await card(i.id), "approved", ira)).status).toBe(200);
    expect((await move(await card(i.id), "continue", ira, { to: [{ userId: t.ids.kim, instruction: "Check" }] })).status).toBe(200);
    expect((await move(await card(s.id), "approved", seb)).status).toBe(200);
    expect((await move(await card(s.id), "done", seb)).status).toBe(200);
    expect((await move(await cardOf(d.workOrder, t.ids.kim), "continue", kim, { to: [{ userId: t.ids.ira, instruction: "Final" }] })).status).toBe(200);
    const rows = await labour(d.workOrder);
    expect(rows.slice(0, 3).map((r) => [r.name, r.work])).toEqual([
      ["ira", "Designer"],
      ["seb", "Printer Roll · Mimaki 1"],
      ["kim", "General"],
    ]);
  });

  it("Send back, Reassign, Take back, the creator's card and Close docket fill nothing", async () => {
    const ira = await t.staffWith("ira", "designer");
    await t.staffWith("ana", "designer");
    const d = await handDocket(t.manager, [
      { userId: t.ids.ira, roleId: "designer", instruction: "Proof" },
      { userId: t.ids.ana, roleId: "designer", instruction: "Other" },
    ]);
    const wo = d.workOrder;
    // Send back from Ira: the creator's card opens (Returned).
    expect((await move(await cardOf(wo, t.ids.ira), "send-back", ira, { reason: "Missing logo" })).status).toBe(200);
    // Reassign Ana's card, then take it back.
    const ana = await cardOf(wo, t.ids.ana);
    expect((await move(ana, "reassign", t.manager, { to: { userId: t.ids.ira } })).status).toBe(200);
    expect((await move(await card(ana.id), "take-back", t.manager)).status).toBe(200);
    // The creator's card: Continue back to Ira (Approved → Continue path is the same action), then Close.
    const creator = await cardOf(wo, t.ids.mgr, { creator: true });
    expect((await move(creator, "continue", t.manager, { to: [{ userId: t.ids.ira, roleId: "designer", instruction: "Again" }] })).status).toBe(200);
    expect((await labour(wo)).every((r) => !r.name && !r.work && !r.date)).toBe(true);
    // Ira finishes (1 row), then the creator closes (no row).
    await setFields((await cardOf(wo, t.ids.ira)).id, { designed: true, exported: true, proofApproved: true, file: "Logo.pdf" });
    expect((await move(await card((await cardOf(wo, t.ids.ira)).id), "done", ira)).status).toBe(200);
    expect((await move(await cardOf(wo, t.ids.mgr, { creator: true }), "close", t.manager)).status).toBe(200);
    expect(names(await labour(wo)).filter(Boolean)).toEqual(["ira"]);
  });

  it("never overwrites a hand-written row", async () => {
    const form = docketForm();
    form.labour[0] = { name: "", work: "", hrs: "2", date: "" };
    form.labour[1] = { name: "Bob", work: "Weld", hrs: "", date: "" };
    const { wo } = await toIra(form);
    await move(await cardOf(wo, t.ids.ira), "done", t.manager);
    const rows = await labour(wo);
    expect(rows[0]).toEqual({ name: "", work: "", hrs: "2", date: "" });
    expect(rows[1]).toEqual({ name: "Bob", work: "Weld", hrs: "", date: "" });
    expect(rows[2].name).toBe("mgr");
  });

  it("a full table adds nothing and notes 'Labour table full' in the card's History", async () => {
    const form = docketForm();
    form.labour = Array.from({ length: LABOUR_ROWS }, (_, i) => ({ name: `P${i}`, work: "", hrs: "", date: "" }));
    const { wo } = await toIra(form);
    const before = await docket(wo);
    expect((await move(await cardOf(wo, t.ids.ira), "done", t.manager)).status).toBe(200);
    const after = await docket(wo);
    expect(after.form.labour).toEqual(form.labour);
    expect(after.version).toBe(before.version);
    const done = (await history(wo)).find((e) => e.action === "done")!;
    expect(done.detail).toBe("Done, back to mgr · Labour table full");
  });

  it("a team card writes the member who took it", async () => {
    const gary = await t.staffWith("gary", "installer");
    await t.staffWith("dennis", "installer");
    const team = (await (await post("/api/teams", t.admin, { name: "Team B", memberIds: [t.ids.gary, t.ids.dennis] })).json()) as { id: number };
    const d = await handDocket(t.manager, [{ teamId: team.id, instruction: "Install" } as never]);
    const c = (await allCards(d.workOrder)).find((x) => x.role_id === "installer")!;
    await post(`/api/cards/${c.id}/claim`, gary);
    await setFields(c.id, { installed: true });
    expect((await move(await card(c.id), "done", t.manager)).status).toBe(200);
    expect((await labour(d.workOrder))[0]).toMatchObject({ name: "gary", work: "Installer" });
  });

  it("marks the stored PDF as stale so it is generated again", async () => {
    const { wo } = await toIra();
    await env.DB.prepare("UPDATE virtual_dockets SET pdf_key = 'dockets/x.pdf', pdf_version = version WHERE work_order = ?").bind(wo).run();
    expect((await docket(wo)).pdf.stored).toBe(true);
    await move(await cardOf(wo, t.ids.ira), "done", t.manager);
    expect((await docket(wo)).pdf.stored).toBe(false);
  });

  it("Approved → Continue on the creator's card fills nothing", async () => {
    const ira = await t.staffWith("ira", "designer");
    await t.staffWith("seb");
    const d = await handDocket(t.manager, [{ userId: t.ids.ira, roleId: "designer", instruction: "Proof" }]);
    // A docket from before proofs stayed with the designer: the creator's card waits for approval.
    await setFields((await cardOf(d.workOrder, t.ids.ira)).id, { designed: true, exported: true, file: "Logo.pdf" });
    await move(await cardOf(d.workOrder, t.ids.ira), "done", ira);
    await env.DB.prepare("UPDATE cards SET stage = 'waiting_design' WHERE work_order = ? AND stage IS NOT NULL").bind(d.workOrder).run();
    const creator = await cardOf(d.workOrder, t.ids.mgr, { creator: true });
    expect(creator.stage).toBe("waiting_design");
    expect((await move(creator, "continue", t.manager, { to: [{ userId: t.ids.seb, instruction: "Print" }] })).status).toBe(200);
    expect(names(await labour(d.workOrder)).filter(Boolean)).toEqual(["ira"]);
  });

  it("a labour problem never blocks the move", async () => {
    const { wo } = await toIra();
    await env.DB.prepare("UPDATE virtual_dockets SET labour_fills = 'not json' WHERE work_order = ?").bind(wo).run();
    expect((await move(await cardOf(wo, t.ids.ira), "done", t.manager)).status).toBe(200);
    expect((await cardOf(wo, t.ids.mgr, { creator: true })).stage).toBe("ready_to_close");
  });

  it("a docket without a virtual docket (born in the sheet) gets nothing", async () => {
    const plan = await planLabourFill(env.DB, { work_order: "91487", stage: null, claimed_by: null, role_id: "general", fields_json: "{}" }, t.ids.mgr, new Date());
    expect(plan).toBeNull();
  });
});

describe("Edit Docket save vs. labour autofill", () => {
  it("saving with the version from before the autofill keeps the new rows", async () => {
    const { wo } = await toIra();
    const opened = await docket(wo);
    await move(await cardOf(wo, t.ids.ira), "done", t.manager);
    // The editor (or an old draft) still has the version and rows from before, plus a hand-typed row.
    const form = { ...opened.form, body: "Changed", labour: opened.form.labour.map((r, i) => (i === 0 ? { ...r, name: "Bob", work: "Weld" } : r)) };
    const res = await put(`/api/virtual-dockets/${wo}`, t.manager, { form, version: opened.version });
    expect(res.status).toBe(200);
    const saved = (await res.json()) as VirtualDocketDTO;
    expect(saved.form.body).toBe("Changed");
    expect(saved.form.labour.slice(0, 2).map((r) => r.name)).toEqual(["Bob", "mgr"]);
    expect(saved.version).toBe(opened.version + 2);
  });

  it("a real edit by someone else still gets the conflict", async () => {
    const { wo } = await toIra();
    const opened = await docket(wo);
    expect((await put(`/api/virtual-dockets/${wo}`, t.manager, { form: { ...opened.form, body: "A" }, version: opened.version })).status).toBe(200);
    await move(await cardOf(wo, t.ids.ira), "done", t.manager);
    const res = await put(`/api/virtual-dockets/${wo}`, t.manager, { form: { ...opened.form, body: "B" }, version: opened.version });
    expect(res.status).toBe(409);
  });

  it("a fill landing while the save writes the sheet is kept too", async () => {
    const { wo } = await toIra();
    const opened = await docket(wo);
    const updateCells = t.g.sheet.updateCells.bind(t.g.sheet);
    let once = false;
    t.g.sheet.updateCells = async (...args: Parameters<typeof updateCells>) => {
      if (!once) {
        once = true;
        expect((await move(await cardOf(wo, t.ids.ira), "done", t.manager)).status).toBe(200);
      }
      return updateCells(...args);
    };
    const res = await put(`/api/virtual-dockets/${wo}`, t.manager, { form: { ...opened.form, body: "Mid-save" }, version: opened.version });
    expect(res.status).toBe(200);
    const after = await docket(wo);
    expect(after.form.body).toBe("Mid-save");
    expect(after.form.labour[0].name).toBe("mgr");
    expect(after.version).toBe(opened.version + 2);
  });

  it("the DTO lists the recent fills for the editor", async () => {
    const { wo } = await toIra();
    const v = (await docket(wo)).version;
    await move(await cardOf(wo, t.ids.ira), "done", t.manager);
    expect((await docket(wo)).labourFills).toEqual([{ version: v + 1, index: 0, row: { name: "mgr", work: "General", hrs: "", date: today() } }]);
  });
});

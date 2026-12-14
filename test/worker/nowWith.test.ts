import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CardDTO, CardEventDTO, MyCardsSummary, NowWithDTO } from "../../src/shared/types";
import { flushCardSheet, TRACKING_TAB } from "../../src/worker/cards/sheetSync";
import { allCards, cardOf, errorOf, handDocket, move, post, setupCards, teardownCards } from "./cardHelpers";
import { api } from "./helpers";

let t: Awaited<ReturnType<typeof setupCards>>;
beforeEach(async () => {
  t = await setupCards();
});
afterEach(teardownCards);

const nowWith = async (wo: string, cookie = t.manager) => (await (await api(`/api/virtual-dockets/${wo}/now-with`, { cookie })).json()) as NowWithDTO;
const myCards = async (cookie: string) => (await (await api("/api/my-cards", { cookie })).json()) as CardDTO[];
const summary = async (cookie: string) => (await (await api("/api/my-cards/summary", { cookie })).json()) as MyCardsSummary;
const history = async (wo: string) => (await (await api(`/api/virtual-dockets/${wo}/history`, { cookie: t.manager })).json()) as CardEventDTO[];
const card = async (id: number) => (await allCards((await env.DB.prepare("SELECT work_order FROM cards WHERE id = ?").bind(id).first<{ work_order: string }>())!.work_order)).find((c) => c.id === id)!;

async function team(name: string, roleId: string, members: number[]) {
  const r = await env.DB.prepare("INSERT INTO teams (name, role_id, created_at) VALUES (?, ?, ?) RETURNING id").bind(name, roleId, new Date().toISOString()).first<{ id: number }>();
  for (const m of members) await env.DB.prepare("INSERT INTO team_members (team_id, user_id) VALUES (?, ?)").bind(r!.id, m).run();
  return r!.id;
}

/** A docket handed by the manager to Ira (Print FB), who started it. */
async function started() {
  const ira = await t.staffWith("ira", "printer_fb");
  const seb = await t.staffWith("seb", "printer_fb");
  await t.staffWith("dan", "designer");
  const d = await handDocket(t.manager, [{ userId: t.ids.ira, instruction: "Print 2 banners" }]);
  await post(`/api/cards/${(await cardOf(d.workOrder, t.ids.ira)).id}/claim`, ira);
  return { wo: d.workOrder, ira, seb, c: await cardOf(d.workOrder, t.ids.ira) };
}

describe("Now with", () => {
  it("a card waiting for the client says so; Reassign keeps the wait, Take back ends it", async () => {
    const { wo, ira, c } = await started();
    expect((await move(c, "sample-sent", ira)).status).toBe(200);
    expect((await nowWith(wo)).cards.map((x) => [x.holder, x.state])).toEqual([["ira", "Waiting for client"]]);
    const w = await cardOf(wo, t.ids.ira);
    expect((await move(w, "reassign", t.manager, { to: { userId: t.ids.seb } })).status).toBe(200);
    const moved = await cardOf(wo, t.ids.seb);
    expect(moved.waiting_client).toBe("sample");
    expect((await move(moved, "take-back", t.manager)).status).toBe(200);
    expect((await allCards(wo)).find((x) => x.id === moved.id)!.waiting_client).toBeNull();
  });

  it("lists the active hand-off cards, not the creator's card, with who has them and their state", async () => {
    const { wo, c } = await started();
    await t.staffWith("gary", "installer");
    const crew = await team("Team A", "installer", [t.ids.gary]);
    await post(`/api/virtual-dockets/${wo}/send`, t.manager, { to: [{ teamId: crew, instruction: "Install" }] });
    const list = await nowWith(wo);
    expect(list.cards.map((x) => [x.holder, x.roleId, x.state])).toEqual([
      ["ira", "printer_fb", "In progress"],
      ["Team A", "installer", "Starting"],
    ]);
    expect(list.cards[0]).toMatchObject({ id: c.id, version: c.version, teamId: null, assigneeIds: [t.ids.ira] });
    expect(list.cards[1].teamId).toBe(crew);
  });

  it("is for admins and managers only", async () => {
    const { wo, ira } = await started();
    expect((await api(`/api/virtual-dockets/${wo}/now-with`, { cookie: ira })).status).toBe(403);
  });
});

describe("Reassign", () => {
  it("hands the card to someone else in the same area: fields kept, claim cleared, Starting for the new owner", async () => {
    const { wo, ira, seb, c } = await started();
    await api(`/api/cards/${c.id}/fields`, { method: "PUT", cookie: ira, json: { fields: { sheetSize: "4x8" }, version: c.version } });
    const before = await card(c.id);
    const res = await move(before, "reassign", t.manager, { to: { userId: t.ids.seb }, note: "Ira is out today" });
    expect(res.status).toBe(200);
    const after = await card(c.id);
    expect(JSON.parse(after.assignee_ids)).toEqual([t.ids.seb]);
    expect(after.status).toBe("active");
    expect(after.instruction).toBe("Ira is out today");
    expect(JSON.parse(after.fields_json).sheetSize).toBe("4x8");
    expect(after.version).toBeGreaterThan(before.version);
    expect((await env.DB.prepare("SELECT claimed_by FROM cards WHERE id = ?").bind(c.id).first())!.claimed_by).toBeNull();
    expect(await myCards(ira)).toHaveLength(0);
    const theirs = await myCards(seb);
    expect(theirs.map((x) => [x.id, x.isNew])).toEqual([[c.id, true]]);
    expect((await nowWith(wo)).cards.map((x) => [x.holder, x.state])).toEqual([["seb", "Starting"]]);
  });

  it("keeps What to do when no note is written", async () => {
    const { c } = await started();
    await move(c, "reassign", t.manager, { to: { userId: t.ids.seb } });
    expect((await card(c.id)).instruction).toBe("Print 2 banners");
  });

  it("goes to a team of the same area, and back to one person", async () => {
    await t.staffWith("gary", "installer");
    await t.staffWith("dennis", "installer");
    const crew = await team("Team B", "installer", [t.ids.gary, t.ids.dennis]);
    const d = await handDocket(t.manager, [{ userId: t.ids.gary, instruction: "Install" }]);
    const c = await cardOf(d.workOrder, t.ids.gary);
    expect((await move(c, "reassign", t.manager, { to: { teamId: crew } })).status).toBe(200);
    let row = await env.DB.prepare("SELECT team_id, assignee_ids FROM cards WHERE id = ?").bind(c.id).first<{ team_id: number; assignee_ids: string }>();
    expect(row).toEqual({ team_id: crew, assignee_ids: JSON.stringify([t.ids.gary, t.ids.dennis].sort((a, b) => a - b)) });
    expect((await move(await card(c.id), "reassign", t.manager, { to: { userId: t.ids.dennis } })).status).toBe(200);
    row = await env.DB.prepare("SELECT team_id, assignee_ids FROM cards WHERE id = ?").bind(c.id).first<{ team_id: number; assignee_ids: string }>();
    expect(row).toEqual({ team_id: null, assignee_ids: JSON.stringify([t.ids.dennis]) });
  });

  it("refuses another area, the same person, Staff, and a stale version", async () => {
    const { ira, c } = await started();
    expect(await errorOf(await move(c, "reassign", t.manager, { to: { userId: t.ids.dan } }))).toBe("Choose someone in Print FB.");
    expect(await errorOf(await move(c, "reassign", t.manager, { to: { userId: t.ids.ira } }))).toBe("ira already has this card.");
    const staff = await move(c, "reassign", ira, { to: { userId: t.ids.seb } });
    expect(staff.status).toBe(403);
    expect(await errorOf(staff)).toBe("Only a manager can reassign a card.");
    expect((await move(c, "reassign", t.manager, { to: { userId: t.ids.seb } })).status).toBe(200);
    const stale = await move(c, "reassign", t.admin, { to: { userId: t.ids.ira } });
    expect(stale.status).toBe(409);
    expect(await errorOf(stale)).toBe("This card was already moved by mgr.");
  });

  it("refuses the creator's card", async () => {
    const { wo, ira, c } = await started();
    expect((await move(c, "send-back", ira, { reason: "Wrong size" })).status).toBe(200);
    const creator = await cardOf(wo, t.ids.mgr, { creator: true });
    expect(await errorOf(await move(creator, "reassign", t.manager, { to: { userId: t.ids.seb } }))).toBe("This card can't be reassigned.");
  });

  it("tells whoever lost it (badge), logs History and Docket Tracking", async () => {
    const { wo, ira, c } = await started();
    await move(c, "reassign", t.manager, { to: { userId: t.ids.seb }, note: "Ira is out" });
    const s = await summary(ira);
    expect(s.newCount).toBe(1); // no card left, one notice
    expect(s.notices?.map((n) => n.text)).toEqual([`#${wo} was reassigned to seb`]);
    expect((await history(wo)).at(-1)).toMatchObject({ user: "mgr", action: "reassigned", detail: "Reassigned to seb · Ira is out" });

    expect((await post("/api/card-notices/seen", ira)).status).toBe(200);
    const seen = await summary(ira);
    expect(seen.notices).toEqual([]);
    expect(seen.newCount).toBe(0);
  });
});

describe("Take back", () => {
  it("withdraws the card and reactivates the creator's card", async () => {
    const { wo, ira, c } = await started();
    const res = await move(c, "take-back", t.manager);
    expect(res.status).toBe(200);
    const row = await env.DB.prepare("SELECT status, withdrawn_at, withdrawn_by FROM cards WHERE id = ?").bind(c.id).first<{ status: string; withdrawn_at: string | null; withdrawn_by: number }>();
    expect(row!.status).toBe("done");
    expect(row!.withdrawn_at).not.toBeNull();
    expect(row!.withdrawn_by).toBe(t.ids.mgr);
    expect(await myCards(ira)).toHaveLength(0);
    const creator = await cardOf(wo, t.ids.mgr, { creator: true });
    expect(creator.stage).toBe("ready_to_close");
    expect((await nowWith(wo)).cards).toEqual([]);
    const board = (await (await api(`/api/production-board`, { cookie: t.manager })).json()) as { columns: { cards: CardDTO[] }[] };
    expect(board.columns.flatMap((col) => col.cards).map((x) => x.id)).not.toContain(c.id);
    const s = await summary(ira);
    expect(s.notices?.map((n) => n.text)).toEqual([`#${wo} was taken back by mgr`]);
    expect((await history(wo)).at(-2)).toMatchObject({ action: "taken_back", detail: "Taken back from ira" });
  });

  it("is for managers, and refuses a stale version", async () => {
    const { ira, c } = await started();
    const staff = await move(c, "take-back", ira);
    expect(staff.status).toBe(403);
    expect(await errorOf(staff)).toBe("Only a manager can take a card back.");
    await move(c, "reassign", t.manager, { to: { userId: t.ids.seb } });
    const stale = await move(c, "take-back", t.admin);
    expect(stale.status).toBe(409);
    expect(await errorOf(stale)).toBe("This card was already moved by mgr.");
  });

  it("Restore reopens a taken-back card and clears the mark", async () => {
    const { c } = await started();
    await move(c, "take-back", t.manager);
    expect((await post(`/api/cards/${c.id}/restore`, t.admin)).status).toBe(200);
    expect(await env.DB.prepare("SELECT status, withdrawn_at FROM cards WHERE id = ?").bind(c.id).first()).toEqual({ status: "active", withdrawn_at: null });
  });
});

describe("Send to someone else", () => {
  it("adds cards from the creator's card, like Send to", async () => {
    const { wo, ira, c } = await started();
    const res = await post(`/api/virtual-dockets/${wo}/send`, t.manager, { to: [{ userId: t.ids.dan, instruction: "New logo" }] });
    expect(res.status).toBe(200);
    const dan = (await allCards(wo)).find((x) => JSON.parse(x.assignee_ids).includes(t.ids.dan))!;
    expect(dan).toMatchObject({ role_id: "designer", status: "active", instruction: "New logo", from_user_id: t.ids.mgr });
    expect((await card(c.id)).status).toBe("active");
    expect(((await res.json()) as NowWithDTO).cards.map((x) => x.holder)).toEqual(["ira", "dan"]);
    expect((await post(`/api/virtual-dockets/${wo}/send`, ira, { to: [{ userId: t.ids.dan }] })).status).toBe(403);
  });

  it("refuses a docket not in production yet", async () => {
    await t.staffWith("dan", "designer");
    const d = await api("/api/virtual-dockets", { method: "POST", cookie: t.manager, json: { form: (await import("./cardHelpers")).docketForm() } });
    const wo = ((await d.json()) as { workOrder: string }).workOrder;
    const res = await post(`/api/virtual-dockets/${wo}/send`, t.manager, { to: [{ userId: t.ids.dan }] });
    expect(res.status).toBe(409);
    expect(await errorOf(res)).toBe("This docket is not in production yet.");
  });
});

describe("sheet", () => {
  const setup = () => post("/api/admin/production-columns", t.admin, { confirm: "SET UP" });
  const WHEN = / - [A-Z][a-z]+ \d{1,2} \d{4} - \d{1,2}:\d{2} (AM|PM)$/;
  const lines = (wo: string) =>
    String(t.g.sheet.tabs[TRACKING_TAB].find((x) => String(x[0]) === wo)![2])
      .split("\n")
      .map((l) => l.replace(WHEN, ""));
  const status = (wo: string) => [t.g.sheet.rowOf(wo)![10], t.g.sheet.cell(wo, "STATUS")];

  it("Docket Tracking, K + STATUS and the Production tab follow reassign, take back and send", async () => {
    await setup();
    const { wo, c } = await started();
    await move(c, "reassign", t.manager, { to: { userId: t.ids.seb }, note: "Ira is out" });
    await flushCardSheet(env, wo);
    expect(status(wo)).toEqual(["seb", "Starting"]);

    await post(`/api/virtual-dockets/${wo}/send`, t.manager, { to: [{ userId: t.ids.dan, instruction: "New logo" }] });
    await move(await card(c.id), "take-back", t.admin);
    await flushCardSheet(env, wo);
    expect(status(wo)).toEqual(["dan, mgr", "Starting, Ready to close"]);
    expect(lines(wo).slice(3)).toEqual([
      "mgr - reassigned to seb (Ira is out)",
      "mgr - sent to dan (New logo)",
      "dan - received from mgr",
      "boss - took back from seb",
    ]);
    const prod = t.g.sheet.tabs["Production"].find((r) => String(r[0]) === wo && r[3] === "Printer FB")!;
    expect(prod[5]).toBe("Taken back");
    expect(t.g.sheet.logical(t.g.sheet.rowOf(wo)!)[19]).toBe("Taken back");
  });
});

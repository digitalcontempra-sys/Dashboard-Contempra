import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MyCardsSummary, TaskCardDTO } from "../../src/shared/types";
import { runSync } from "../../src/worker/sync/syncDockets";
import { errorOf, handDocket, post, put, setupCards, teardownCards } from "./cardHelpers";
import { HEADER, row } from "./fixtures";
import { api, createUser, login } from "./helpers";

let s: Awaited<ReturnType<typeof setupCards>>;
let ira: string;
let amy: string;
beforeEach(async () => {
  s = await setupCards();
  await env.DB.prepare("DELETE FROM task_cards").run();
  await env.DB.prepare("DELETE FROM card_notices").run();
  // 91487 lives only in the sheet (no virtual docket): its Account Manager is AY.
  await runSync(env, [HEADER, row(91487, { 6: "Tartan Towing", 9: "AY" })]);
  ira = await s.staffWith("ira", "designer");
  s.ids.amy = await createUser("amy", "manager");
  amy = await login("amy");
  await env.DB.prepare("DELETE FROM user_codes").run();
  await env.DB.prepare("INSERT INTO user_codes (code, user_id, sort) VALUES ('JB', ?, 0), ('AY', ?, 0)").bind(s.ids.mgr, s.ids.amy).run();
});
afterEach(teardownCards);

const summary = async (cookie: string) => (await (await api("/api/my-cards/summary", { cookie })).json()) as MyCardsSummary;
const noticeTexts = async (cookie: string) => (await summary(cookie)).notices?.map((n) => n.text) ?? [];

describe("Task Card to several people", () => {
  it("one copy each; mine is seen from the start, the others arrive new", async () => {
    const res = await post("/api/task-cards", s.manager, { toUserIds: [s.ids.ira, s.ids.mgr, s.ids.amy], note: "Team meeting at 3", due: { kind: "none" } });
    expect(res.status).toBe(200);
    const cards = (await res.json()) as TaskCardDTO[];
    expect(cards.map((c) => c.to.name)).toEqual(["ira", "mgr", "amy"]);
    expect(new Set(cards.map((c) => c.id)).size).toBe(3);
    expect((await summary(ira)).newTasks).toBe(1);
    expect((await summary(amy)).newTasks).toBe(1);
    expect((await summary(s.manager)).newTasks).toBe(0);
    // Each copy is its own card: Done on one leaves the others open.
    expect((await post(`/api/task-cards/${cards[0].id}/done`, ira)).status).toBe(200);
    const left = await env.DB.prepare("SELECT count(*) AS n FROM task_cards WHERE status = 'open'").first<{ n: number }>();
    expect(left?.n).toBe(2);
  });

  it("rejects an empty list, repeats, more than 20 people and inactive people", async () => {
    const send = (toUserIds: unknown) => post("/api/task-cards", s.manager, { toUserIds, note: "n", due: { kind: "none" } });
    await env.DB.prepare("UPDATE users SET active = 0 WHERE id = ?").bind(s.ids.amy).run();
    for (const ids of [[], [s.ids.ira, s.ids.ira], Array.from({ length: 21 }, (_, i) => i + 1), [s.ids.ira, s.ids.amy], ["x"]]) {
      const res = await send(ids);
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toBe("Choose someone to send it to.");
    }
    expect((await env.DB.prepare("SELECT count(*) AS n FROM task_cards").first<{ n: number }>())?.n).toBe(0);
  });

  it("a docket note still goes to me only", async () => {
    const res = await post("/api/task-cards", s.manager, { toUserIds: [s.ids.mgr, s.ids.ira], note: "n", due: { kind: "none" }, workOrder: "91487" });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe("A docket note is a note to self.");
  });
});

describe("docket note notices", () => {
  const addNote = async (cookie: string, meId: number, wo: string, note: string) => {
    const res = await post("/api/task-cards", cookie, { toUserId: meId, note, due: { kind: "none" }, workOrder: wo });
    expect(res.status).toBe(200);
    return (await res.json()) as TaskCardDTO;
  };

  it("creating and editing a note tells everyone involved, never its author; Done and Delete tell nobody", async () => {
    // mgr creates the docket (J = JB = mgr) and hands it to ira.
    const { workOrder: wo } = await handDocket(s.manager, [{ userId: s.ids.ira, roleId: "designer", instruction: "Design it" }]);
    const n = await addNote(s.admin, s.ids.boss, wo, "Use the blue vinyl");
    expect(await noticeTexts(ira)).toEqual([`#${wo} · New note from boss: Use the blue vinyl`]);
    expect(await noticeTexts(s.manager)).toEqual([`#${wo} · New note from boss: Use the blue vinyl`]);
    expect(await noticeTexts(s.admin)).toEqual([]);
    expect(await noticeTexts(amy)).toEqual([]);
    expect((await summary(ira)).newCount).toBeGreaterThanOrEqual(1);

    expect((await put(`/api/task-cards/${n.id}`, s.admin, { note: "Use the red vinyl", dueKind: "none", dueDate: null })).status).toBe(200);
    expect(await noticeTexts(ira)).toEqual([
      `#${wo} · New note from boss: Use the blue vinyl`,
      `#${wo} · Note edited by boss: Use the red vinyl`,
    ]);

    await post("/api/card-notices/seen", ira);
    expect((await post(`/api/task-cards/${n.id}/done`, s.admin)).status).toBe(200);
    const other = await addNote(s.manager, s.ids.mgr, wo, "Call the client");
    // mgr wrote this one: ira and boss? boss has no card and is not creator or AM, so only ira hears.
    expect(await noticeTexts(ira)).toEqual([`#${wo} · New note from mgr: Call the client`]);
    expect(await noticeTexts(s.admin)).toEqual([]);
    await post("/api/card-notices/seen", ira);
    expect((await api(`/api/task-cards/${other.id}`, { method: "DELETE", cookie: s.manager })).status).toBe(200);
    expect(await noticeTexts(ira)).toEqual([]);
  });

  it("a docket only in the sheet tells its Account Manager; inactive people hear nothing", async () => {
    await addNote(s.manager, s.ids.mgr, "91487", "Deliver Friday");
    expect(await noticeTexts(amy)).toEqual(["#91487 · New note from mgr: Deliver Friday"]);
    await post("/api/card-notices/seen", amy);
    await env.DB.prepare("UPDATE users SET active = 0 WHERE id = ?").bind(s.ids.amy).run();
    await addNote(s.manager, s.ids.mgr, "91487", "Deliver Monday");
    const unseen = await env.DB.prepare("SELECT count(*) AS n FROM card_notices WHERE seen_at IS NULL").first<{ n: number }>();
    expect(unseen?.n).toBe(0);
  });

  it("a long note is cut to 140 characters", async () => {
    const long = "x".repeat(200);
    await addNote(s.manager, s.ids.mgr, "91487", long);
    expect(await noticeTexts(amy)).toEqual([`#91487 · New note from mgr: ${"x".repeat(139)}…`]);
  });
});

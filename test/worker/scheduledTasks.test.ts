import { env } from "cloudflare:workers";
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { businessClock } from "../../src/shared/scheduledTasks";
import type { MyCardsSummary, ScheduledTaskDTO, ScheduleHistoryPage, TaskCardDTO, TaskHistoryPage } from "../../src/shared/types";
import worker from "../../src/worker/index";
import { generateScheduledTasks } from "../../src/worker/tasks/scheduled";
import { api, clearConnection, createUser, login, resetAuthTables } from "./helpers";

const ids: Record<string, number> = {};
const cookie: Record<string, string> = {};

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM task_cards"), env.DB.prepare("DELETE FROM scheduled_tasks")]);
  await resetAuthTables();
  for (const [name, level] of [
    ["ana", "staff"],
    ["erin", "staff"],
    ["finn", "staff"],
    ["boss", "admin"],
  ] as const) {
    ids[name] = await createUser(name, level);
    cookie[name] = await login(name);
  }
});

const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;
const body = (over: Record<string, unknown> = {}) => ({
  note: "Shake the white ink",
  toUserIds: [ids.erin],
  repeat: "weekday",
  startsOn: "2026-12-14",
  endsOn: null,
  time: "07:00",
  ...over,
});
async function create(over: Record<string, unknown> = {}, who = "ana") {
  const res = await api("/api/scheduled-tasks", {
    method: "POST",
    cookie: cookie[who],
    json: body(over),
  });
  expect(res.status).toBe(200);
  return (await res.json()) as ScheduledTaskDTO;
}
const list = async (who: string) => (await (await api("/api/scheduled-tasks", { cookie: cookie[who] })).json()) as ScheduledTaskDTO[];

describe("scheduled tasks: management", () => {
  it("creates a schedule and lists it for its creator only", async () => {
    const s = await create({
      repeat: "weekly",
      toUserIds: [ids.erin, ids.ana],
    });
    expect(s).toMatchObject({
      note: "Shake the white ink",
      repeat: "weekly",
      label: "Every Monday",
      startsOn: "2026-12-14",
      endsOn: null,
      time: "07:00",
      paused: false,
      createdBy: { id: ids.ana, name: "ana" },
    });
    expect(s.to.map((t) => t.name).sort()).toEqual(["ana", "erin"]);
    expect(s.next).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect((await list("ana")).map((x) => x.id)).toEqual([s.id]);
    expect(await list("erin")).toEqual([]);
    expect((await list("boss")).map((x) => x.id)).toEqual([s.id]);
  });

  it("rejects bad input", async () => {
    const post = (over: Record<string, unknown>) =>
      api("/api/scheduled-tasks", {
        method: "POST",
        cookie: cookie.ana,
        json: body(over),
      });
    const cases: [Record<string, unknown>, string][] = [
      [{ note: " " }, "Write a note (up to 1000 characters)."],
      [{ toUserIds: [] }, "Choose someone to send it to."],
      [{ toUserIds: [999999] }, "Choose someone to send it to."],
      [{ toUserIds: [ids.erin, ids.erin] }, "Choose someone to send it to."],
      [{ repeat: "hourly" }, "Choose how often it repeats."],
      [{ startsOn: "2026-02-30" }, "Choose a start date."],
      [{ endsOn: "2026-12-01" }, "The end date must be on or after the start date."],
      [{ time: "7am" }, "Choose a valid time."],
    ];
    for (const [over, msg] of cases) {
      const res = await post(over);
      expect(res.status, msg).toBe(400);
      expect(await errorOf(res)).toBe(msg);
    }
  });

  it("only the creator or an admin edits, pauses, resumes and deletes", async () => {
    const s = await create();
    const put = (who: string) =>
      api(`/api/scheduled-tasks/${s.id}`, {
        method: "PUT",
        cookie: cookie[who],
        json: body({ note: "Sweep", repeat: "monthly" }),
      });
    expect(await errorOf(await put("erin"))).toBe("This schedule is not yours.");
    const edited = (await (await put("ana")).json()) as ScheduledTaskDTO;
    expect(edited).toMatchObject({
      note: "Sweep",
      repeat: "monthly",
      label: "Monthly on the 14th",
    });

    expect(
      (
        await api(`/api/scheduled-tasks/${s.id}/pause`, {
          method: "POST",
          cookie: cookie.erin,
        })
      ).status,
    ).toBe(403);
    const paused = (await (
      await api(`/api/scheduled-tasks/${s.id}/pause`, {
        method: "POST",
        cookie: cookie.boss,
      })
    ).json()) as ScheduledTaskDTO;
    expect(paused).toMatchObject({ paused: true, next: null });
    const resumed = (await (
      await api(`/api/scheduled-tasks/${s.id}/resume`, {
        method: "POST",
        cookie: cookie.ana,
      })
    ).json()) as ScheduledTaskDTO;
    expect(resumed.paused).toBe(false);

    expect(
      (
        await api(`/api/scheduled-tasks/${s.id}`, {
          method: "DELETE",
          cookie: cookie.erin,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(`/api/scheduled-tasks/${s.id}`, {
          method: "DELETE",
          cookie: cookie.ana,
        })
      ).status,
    ).toBe(200);
    expect(await list("ana")).toEqual([]);
    const gone = await api(`/api/scheduled-tasks/${s.id}`, {
      method: "PUT",
      cookie: cookie.ana,
      json: body(),
    });
    expect(gone.status).toBe(404);
    expect(await errorOf(gone)).toBe("Schedule not found");
  });

  it("history: one line per generated card, newest first, 50 per page, open past days overdue", async () => {
    const s = await create({ toUserIds: [ids.erin] });
    const today = businessClock(new Date()).date;
    const stmts = Array.from({ length: 51 }, (_, i) => {
      const d = new Date(Date.parse(`${today}T00:00:00Z`) - i * 86_400_000).toISOString().slice(0, 10);
      const done = i % 2 === 1;
      return env.DB.prepare(
        `INSERT INTO task_cards (from_user, to_user, note, due_kind, due_date, status, created_at, done_at, schedule_id)
         VALUES (?, ?, 'x', 'date', ?, ?, ?, ?, ?)`,
      ).bind(ids.ana, ids.erin, d, done ? "done" : "open", `${d}T13:00:00Z`, done ? `${d}T15:40:00Z` : null, s.id);
    });
    await env.DB.batch(stmts);
    const get = async (who: string, page: number) =>
      api(`/api/scheduled-tasks/${s.id}/history?page=${page}`, {
        cookie: cookie[who],
      });
    expect((await get("erin", 1)).status).toBe(403);
    const p1 = (await (await get("ana", 1)).json()) as ScheduleHistoryPage;
    expect(p1.items).toHaveLength(50);
    expect(p1.hasMore).toBe(true);
    expect(p1.items[0]).toMatchObject({
      date: today,
      to: { id: ids.erin, name: "erin" },
      status: "open",
      overdue: false,
    });
    expect(p1.items[1]).toMatchObject({ status: "done", overdue: false });
    expect(p1.items[1].doneAt).toBeTruthy();
    expect(p1.items[2]).toMatchObject({ status: "open", overdue: true });
    const p2 = (await (await get("boss", 2)).json()) as ScheduleHistoryPage;
    expect(p2).toMatchObject({ hasMore: false });
    expect(p2.items).toHaveLength(1);
  });
});

/** The instant it is `hhmm` in Winnipeg on `date` (from the runtime's own time-zone data). */
function local(date: string, hhmm: string): string {
  const noon = businessClock(new Date(`${date}T12:00:00Z`));
  const offsetH = 12 - Number(noon.time.slice(0, 2));
  return new Date(Date.parse(`${date}T${hhmm}:00Z`) + offsetH * 3_600_000).toISOString();
}
const MON_0705 = local("2026-12-14", "07:05");
const MON_0655 = local("2026-12-14", "06:55");
const gen = (at: string) => generateScheduledTasks(env, new Date(at));
const cardsOf = async (scheduleId: number) =>
  (
    await env.DB.prepare("SELECT to_user, from_user, due_kind, due_date, seen_at, status FROM task_cards WHERE schedule_id = ? ORDER BY to_user")
      .bind(scheduleId)
      .all<{
        to_user: number;
        from_user: number;
        due_kind: string;
        due_date: string;
        seen_at: string | null;
        status: string;
      }>()
  ).results;
const inbox = async (who: string) => (await (await api("/api/task-cards?box=inbox", { cookie: cookie[who] })).json()) as TaskCardDTO[];
const summary = async (who: string) => (await (await api("/api/my-cards/summary", { cookie: cookie[who] })).json()) as MyCardsSummary;

describe("scheduled tasks: the cron makes the cards", () => {
  it("one card per recipient, once a day, new for them", async () => {
    const s = await create({
      toUserIds: [ids.erin, ids.finn],
      startsOn: "2026-12-01",
    });
    expect(await gen(MON_0705)).toBe(2);
    expect(await gen(MON_0705)).toBe(0);
    const cards = await cardsOf(s.id);
    expect(cards).toEqual([
      {
        to_user: ids.erin,
        from_user: ids.ana,
        due_kind: "date",
        due_date: "2026-12-14",
        seen_at: null,
        status: "open",
      },
      {
        to_user: ids.finn,
        from_user: ids.ana,
        due_kind: "date",
        due_date: "2026-12-14",
        seen_at: null,
        status: "open",
      },
    ]);
  });

  it("not before its time; a schedule made after its time still gives today's card", async () => {
    const s = await create({ startsOn: "2026-12-14", time: "07:00" });
    expect(await gen(MON_0655)).toBe(0);
    expect(await gen(local("2026-12-14", "09:00"))).toBe(1);
    expect((await cardsOf(s.id)).map((c) => c.due_date)).toEqual(["2026-12-14"]);
  });

  it("skips weekends, days after Ends, paused and deleted schedules", async () => {
    await create({ startsOn: "2026-12-01" });
    expect(await gen(local("2026-12-12", "09:00"))).toBe(0);
    await env.DB.prepare("DELETE FROM scheduled_tasks").run();
    await create({ startsOn: "2026-12-01", endsOn: "2026-12-11" });
    const paused = await create({ startsOn: "2026-12-01" });
    await api(`/api/scheduled-tasks/${paused.id}/pause`, {
      method: "POST",
      cookie: cookie.ana,
    });
    const deleted = await create({ startsOn: "2026-12-01" });
    await api(`/api/scheduled-tasks/${deleted.id}`, {
      method: "DELETE",
      cookie: cookie.ana,
    });
    expect(await gen(MON_0705)).toBe(0);
  });

  it("missed days are not made later", async () => {
    const s = await create({ startsOn: "2026-12-01" });
    await env.DB.prepare("UPDATE scheduled_tasks SET last_date = '2026-12-09' WHERE id = ?").bind(s.id).run();
    expect(await gen(MON_0705)).toBe(1);
    expect((await cardsOf(s.id)).map((c) => c.due_date)).toEqual(["2026-12-14"]);
  });

  it("a deactivated recipient gets nothing, the others still do", async () => {
    const s = await create({
      toUserIds: [ids.erin, ids.finn],
      startsOn: "2026-12-01",
    });
    await env.DB.prepare("UPDATE users SET active = 0 WHERE id = ?").bind(ids.finn).run();
    expect(await gen(MON_0705)).toBe(1);
    expect((await cardsOf(s.id)).map((c) => c.to_user)).toEqual([ids.erin]);
  });

  it("a deactivated creator's schedules stop making cards", async () => {
    const s = await create({ toUserIds: [ids.erin], startsOn: "2026-12-01" });
    await env.DB.prepare("UPDATE users SET active = 0 WHERE id = ?").bind(ids.ana).run();
    expect(await gen(MON_0705)).toBe(0);
    expect(await cardsOf(s.id)).toEqual([]);
  });

  it("an edit keeps today handled only when today's cards exist", async () => {
    const s = await create({ startsOn: "2026-12-01" });
    const today = businessClock(new Date()).date;
    const lastDate = async () =>
      (await env.DB.prepare("SELECT last_date FROM scheduled_tasks WHERE id = ?").bind(s.id).first<{ last_date: string | null }>())!.last_date;
    await env.DB.prepare("UPDATE scheduled_tasks SET last_date = ? WHERE id = ?").bind(today, s.id).run();
    await api(`/api/scheduled-tasks/${s.id}`, {
      method: "PUT",
      cookie: cookie.ana,
      json: body({ note: "Edited" }),
    });
    expect(await lastDate()).toBeNull();
    await env.DB.prepare(
      "INSERT INTO task_cards (from_user, to_user, note, due_kind, due_date, created_at, schedule_id) VALUES (?, ?, 'x', 'date', ?, 't', ?)",
    )
      .bind(ids.ana, ids.erin, today, s.id)
      .run();
    await api(`/api/scheduled-tasks/${s.id}`, {
      method: "PUT",
      cookie: cookie.ana,
      json: body({ note: "Edited again" }),
    });
    expect(await lastDate()).toBe(today);
  });

  it("a card for myself arrives new, with its Repeats label; overdue once its day has passed", async () => {
    await create({ toUserIds: [ids.ana], startsOn: "2026-12-01" });
    expect(await gen(local("2026-12-07", "08:00"))).toBe(1);
    const [t] = await inbox("ana");
    expect(t).toMatchObject({
      isNew: true,
      repeatLabel: "Every weekday",
      overdue: true,
      due: { kind: "date", date: "2026-12-07" },
    });
    expect((await summary("ana")).newTasks).toBe(1);
    const plain = await api("/api/task-cards", {
      method: "POST",
      cookie: cookie.ana,
      json: {
        toUserId: ids.erin,
        note: "n",
        due: { kind: "date", date: "2026-12-01" },
      },
    });
    expect((await plain.json()) as TaskCardDTO).toMatchObject({
      repeatLabel: null,
      overdue: false,
    });
  });

  it("a scheduled card cannot be edited or deleted as a Task Card (edit or delete the schedule)", async () => {
    await create({ toUserIds: [ids.ana], startsOn: "2026-12-01" });
    await gen(MON_0705);
    const [t] = await inbox("ana");
    const put = await api(`/api/task-cards/${t.id}`, {
      method: "PUT",
      cookie: cookie.ana,
      json: { note: "changed", dueKind: "none", dueDate: null },
    });
    expect(put.status).toBe(409);
    expect(await errorOf(put)).toBe("Edit the schedule instead.");
    const del = await api(`/api/task-cards/${t.id}`, { method: "DELETE", cookie: cookie.ana });
    expect(del.status).toBe(409);
    expect(await errorOf(del)).toBe("Edit the schedule instead.");
    expect((await inbox("ana"))[0]).toMatchObject({ id: t.id, note: "Shake the white ink" });
  });

  it("Done raises no alert for the creator and stays out of their Sent by me and History", async () => {
    await create({ toUserIds: [ids.erin], startsOn: "2026-12-01" });
    await gen(MON_0705);
    const [t] = await inbox("erin");
    expect(
      (
        await api(`/api/task-cards/${t.id}/done`, {
          method: "POST",
          cookie: cookie.erin,
        })
      ).status,
    ).toBe(200);
    expect((await summary("ana")).doneTasks).toBe(0);
    expect(await (await api("/api/task-cards?box=sent", { cookie: cookie.ana })).json()).toEqual([]);
    const history = async (who: string) =>
      ((await (await api("/api/task-cards?box=history", { cookie: cookie[who] })).json()) as TaskHistoryPage).items;
    expect(await history("ana")).toEqual([]);
    expect((await history("erin")).map((x) => x.id)).toEqual([t.id]);
  });

  it("the 5-minute cron makes them even with no Google Sheet connected", async () => {
    const s = await create({ startsOn: "2026-01-01", time: "00:00" });
    await clearConnection();
    const ctx = createExecutionContext();
    await worker.scheduled!(createScheduledController({ cron: "*/5 * * * *" }), env, ctx);
    await waitOnExecutionContext(ctx);
    const row = await env.DB.prepare("SELECT last_date FROM scheduled_tasks WHERE id = ?").bind(s.id).first<{ last_date: string | null }>();
    expect(row?.last_date).toBe(businessClock(new Date()).date);
  });
});

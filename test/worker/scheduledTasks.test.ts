import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { businessClock } from "../../src/shared/scheduledTasks";
import type { ScheduledTaskDTO, ScheduleHistoryPage } from "../../src/shared/types";
import { api, createUser, login, resetAuthTables } from "./helpers";

const ids: Record<string, number> = {};
const cookie: Record<string, string> = {};

beforeEach(async () => {
  await env.DB.batch([env.DB.prepare("DELETE FROM task_cards"), env.DB.prepare("DELETE FROM scheduled_tasks")]);
  await resetAuthTables();
  for (const [name, level] of [["ana", "staff"], ["erin", "staff"], ["finn", "staff"], ["boss", "admin"]] as const) {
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
  const res = await api("/api/scheduled-tasks", { method: "POST", cookie: cookie[who], json: body(over) });
  expect(res.status).toBe(200);
  return (await res.json()) as ScheduledTaskDTO;
}
const list = async (who: string) => (await (await api("/api/scheduled-tasks", { cookie: cookie[who] })).json()) as ScheduledTaskDTO[];

describe("scheduled tasks: management", () => {
  it("creates a schedule and lists it for its creator only", async () => {
    const s = await create({ repeat: "weekly", toUserIds: [ids.erin, ids.ana] });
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
    const post = (over: Record<string, unknown>) => api("/api/scheduled-tasks", { method: "POST", cookie: cookie.ana, json: body(over) });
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
    const put = (who: string) => api(`/api/scheduled-tasks/${s.id}`, { method: "PUT", cookie: cookie[who], json: body({ note: "Sweep", repeat: "monthly" }) });
    expect(await errorOf(await put("erin"))).toBe("This schedule is not yours.");
    const edited = (await (await put("ana")).json()) as ScheduledTaskDTO;
    expect(edited).toMatchObject({ note: "Sweep", repeat: "monthly", label: "Monthly on the 14th" });

    expect((await api(`/api/scheduled-tasks/${s.id}/pause`, { method: "POST", cookie: cookie.erin })).status).toBe(403);
    const paused = (await (await api(`/api/scheduled-tasks/${s.id}/pause`, { method: "POST", cookie: cookie.boss })).json()) as ScheduledTaskDTO;
    expect(paused).toMatchObject({ paused: true, next: null });
    const resumed = (await (await api(`/api/scheduled-tasks/${s.id}/resume`, { method: "POST", cookie: cookie.ana })).json()) as ScheduledTaskDTO;
    expect(resumed.paused).toBe(false);

    expect((await api(`/api/scheduled-tasks/${s.id}`, { method: "DELETE", cookie: cookie.erin })).status).toBe(403);
    expect((await api(`/api/scheduled-tasks/${s.id}`, { method: "DELETE", cookie: cookie.ana })).status).toBe(200);
    expect(await list("ana")).toEqual([]);
    const gone = await api(`/api/scheduled-tasks/${s.id}`, { method: "PUT", cookie: cookie.ana, json: body() });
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
    const get = async (who: string, page: number) => api(`/api/scheduled-tasks/${s.id}/history?page=${page}`, { cookie: cookie[who] });
    expect((await get("erin", 1)).status).toBe(403);
    const p1 = (await (await get("ana", 1)).json()) as ScheduleHistoryPage;
    expect(p1.items).toHaveLength(50);
    expect(p1.hasMore).toBe(true);
    expect(p1.items[0]).toMatchObject({ date: today, to: { id: ids.erin, name: "erin" }, status: "open", overdue: false });
    expect(p1.items[1]).toMatchObject({ status: "done", overdue: false });
    expect(p1.items[1].doneAt).toBeTruthy();
    expect(p1.items[2]).toMatchObject({ status: "open", overdue: true });
    const p2 = (await (await get("boss", 2)).json()) as ScheduleHistoryPage;
    expect(p2).toMatchObject({ hasMore: false });
    expect(p2.items).toHaveLength(1);
  });
});

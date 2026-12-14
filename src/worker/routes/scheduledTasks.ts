import { Hono, type Context } from "hono";
import {
  addDays,
  businessClock,
  isTime,
  nextOccurrence,
  REPEATS,
  repeatLabel,
  type Repeat,
} from "../../shared/scheduledTasks";
import { TASK_NOTE_MAX } from "../../shared/taskCards";
import type {
  ScheduledTaskDTO,
  ScheduleHistoryItem,
  ScheduleHistoryPage,
} from "../../shared/types";
import type { AppEnv } from "../app";
import { requireAuth } from "../auth/sessions";
import { isIsoDate } from "./taskCards";

type Row = {
  id: number;
  created_by: number;
  creator_name: string;
  to_user_ids: string;
  note: string;
  repeat: Repeat;
  starts_on: string;
  ends_on: string | null;
  time: string;
  last_date: string | null;
  paused_at: string | null;
};

const MAX_RECIPIENTS = 20;
const HISTORY_PAGE = 50;
const SELECT = `SELECT s.*, u.full_name AS creator_name FROM scheduled_tasks s JOIN users u ON u.id = s.created_by`;

export const scheduledTaskRoutes = new Hono<AppEnv>();
scheduledTaskRoutes.use("/scheduled-tasks", requireAuth);
scheduledTaskRoutes.use("/scheduled-tasks/*", requireAuth);

/** DTOs for these rows: recipient names in one query (a JSON list, not one parameter per id). */
async function toDtos(
  db: D1Database,
  rows: Row[],
  today: string,
): Promise<ScheduledTaskDTO[]> {
  const allIds = [
    ...new Set(rows.flatMap((r) => JSON.parse(r.to_user_ids) as number[])),
  ];
  const { results: people } = await db
    .prepare(
      "SELECT u.id, u.full_name FROM json_each(?) j CROSS JOIN users u ON u.id = j.value",
    )
    .bind(JSON.stringify(allIds))
    .all<{ id: number; full_name: string }>();
  const name = new Map(people.map((p) => [p.id, p.full_name]));
  return rows.map((r) => {
    const rule = { repeat: r.repeat, startsOn: r.starts_on, endsOn: r.ends_on };
    // Today's cards already made (or today handled): the next one is from tomorrow.
    const from =
      r.last_date && r.last_date >= today ? addDays(today, 1) : today;
    return {
      id: r.id,
      note: r.note,
      repeat: r.repeat,
      label: repeatLabel(r.repeat, r.starts_on),
      startsOn: r.starts_on,
      endsOn: r.ends_on,
      time: r.time,
      to: (JSON.parse(r.to_user_ids) as number[])
        .filter((id) => name.has(id))
        .map((id) => ({ id, name: name.get(id)! })),
      createdBy: { id: r.created_by, name: r.creator_name },
      paused: r.paused_at !== null,
      next: r.paused_at ? null : nextOccurrence(rule, from),
    };
  });
}

type Input = {
  note: string;
  toUserIds: number[];
  repeat: Repeat;
  startsOn: string;
  endsOn: string | null;
  time: string;
};

/** The schedule's fields, or the 400 message. */
async function readInput(
  db: D1Database,
  b: Record<string, unknown>,
): Promise<Input | string> {
  const note = typeof b.note === "string" ? b.note.trim() : "";
  if (!note || note.length > TASK_NOTE_MAX)
    return "Write a note (up to 1000 characters).";
  const ids = Array.isArray(b.toUserIds) ? b.toUserIds : [];
  const unique = new Set(ids);
  if (
    ids.length === 0 ||
    ids.length > MAX_RECIPIENTS ||
    unique.size !== ids.length ||
    !ids.every((x) => Number.isInteger(x))
  ) {
    return "Choose someone to send it to.";
  }
  const found = await db
    .prepare(
      "SELECT count(*) AS n FROM json_each(?) j CROSS JOIN users u ON u.id = j.value WHERE u.active = 1",
    )
    .bind(JSON.stringify(ids))
    .first<{ n: number }>();
  if (found?.n !== ids.length) return "Choose someone to send it to.";
  if (!REPEATS.includes(b.repeat as Repeat))
    return "Choose how often it repeats.";
  if (!isIsoDate(b.startsOn)) return "Choose a start date.";
  const endsOn =
    b.endsOn === null || b.endsOn === undefined || b.endsOn === ""
      ? null
      : b.endsOn;
  if (endsOn !== null && (!isIsoDate(endsOn) || endsOn < b.startsOn))
    return "The end date must be on or after the start date.";
  if (!isTime(b.time)) return "Choose a valid time.";
  return {
    note,
    toUserIds: ids as number[],
    repeat: b.repeat as Repeat,
    startsOn: b.startsOn,
    endsOn,
    time: b.time,
  };
}

const bodyOf = (c: Context<AppEnv>) =>
  c.req
    .json<Record<string, unknown>>()
    .catch(() => ({}) as Record<string, unknown>);
const today = () => businessClock(new Date()).date;

async function one(c: Context<AppEnv>, id: number): Promise<ScheduledTaskDTO> {
  const row = await c.env.DB.prepare(`${SELECT} WHERE s.id = ?`)
    .bind(id)
    .first<Row>();
  return (await toDtos(c.env.DB, [row!], today()))[0];
}

/** The live schedule the viewer may manage (its creator or an admin), or the error response. */
async function mine(c: Context<AppEnv>): Promise<Row | Response> {
  const id = Number(c.req.param("id"));
  const row = Number.isInteger(id)
    ? await c.env.DB.prepare(
        `${SELECT} WHERE s.id = ? AND s.deleted_at IS NULL`,
      )
        .bind(id)
        .first<Row>()
    : null;
  if (!row) return c.json({ error: "Schedule not found" }, 404);
  const me = c.get("user");
  if (row.created_by !== me.id && me.accessLevel !== "admin")
    return c.json({ error: "This schedule is not yours." }, 403);
  return row;
}

scheduledTaskRoutes.get("/scheduled-tasks", async (c) => {
  const me = c.get("user");
  const stmt =
    me.accessLevel === "admin"
      ? c.env.DB.prepare(
          `${SELECT} WHERE s.deleted_at IS NULL ORDER BY s.created_at DESC, s.id DESC`,
        )
      : c.env.DB.prepare(
          `${SELECT} WHERE s.created_by = ? AND s.deleted_at IS NULL ORDER BY s.created_at DESC, s.id DESC`,
        ).bind(me.id);
  const { results } = await stmt.all<Row>();
  return c.json(await toDtos(c.env.DB, results, today()));
});

scheduledTaskRoutes.post("/scheduled-tasks", async (c) => {
  const input = await readInput(c.env.DB, await bodyOf(c));
  if (typeof input === "string") return c.json({ error: input }, 400);
  const now = new Date().toISOString();
  const row = await c.env.DB.prepare(
    `INSERT INTO scheduled_tasks (created_by, to_user_ids, note, repeat, starts_on, ends_on, time, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  )
    .bind(
      c.get("user").id,
      JSON.stringify(input.toUserIds),
      input.note,
      input.repeat,
      input.startsOn,
      input.endsOn,
      input.time,
      now,
      now,
    )
    .first<{ id: number }>();
  return c.json(await one(c, row!.id));
});

/** Changes only future cards. Today stays handled only if today's cards were already made. */
scheduledTaskRoutes.put("/scheduled-tasks/:id", async (c) => {
  const row = await mine(c);
  if (row instanceof Response) return row;
  const input = await readInput(c.env.DB, await bodyOf(c));
  if (typeof input === "string") return c.json({ error: input }, 400);
  const t = today();
  await c.env.DB.prepare(
    `UPDATE scheduled_tasks SET to_user_ids = ?1, note = ?2, repeat = ?3, starts_on = ?4, ends_on = ?5, time = ?6, updated_at = ?7,
       last_date = CASE WHEN EXISTS (SELECT 1 FROM task_cards WHERE schedule_id = ?8 AND due_date = ?9) THEN ?9 ELSE NULL END
     WHERE id = ?8`,
  )
    .bind(
      JSON.stringify(input.toUserIds),
      input.note,
      input.repeat,
      input.startsOn,
      input.endsOn,
      input.time,
      new Date().toISOString(),
      row.id,
      t,
    )
    .run();
  return c.json(await one(c, row.id));
});

for (const action of ["pause", "resume"] as const) {
  scheduledTaskRoutes.post(`/scheduled-tasks/:id/${action}`, async (c) => {
    const row = await mine(c);
    if (row instanceof Response) return row;
    const now = new Date().toISOString();
    await c.env.DB.prepare(
      "UPDATE scheduled_tasks SET paused_at = ?, updated_at = ? WHERE id = ?",
    )
      .bind(action === "pause" ? (row.paused_at ?? now) : null, now, row.id)
      .run();
    return c.json(await one(c, row.id));
  });
}

/** Stops it for good; cards already made stay. */
scheduledTaskRoutes.delete("/scheduled-tasks/:id", async (c) => {
  const row = await mine(c);
  if (row instanceof Response) return row;
  const now = new Date().toISOString();
  await c.env.DB.prepare(
    "UPDATE scheduled_tasks SET deleted_at = ?, updated_at = ? WHERE id = ?",
  )
    .bind(now, now, row.id)
    .run();
  return c.json({ ok: true });
});

scheduledTaskRoutes.get("/scheduled-tasks/:id/history", async (c) => {
  const row = await mine(c);
  if (row instanceof Response) return row;
  const asked = Number(c.req.query("page"));
  const page = Number.isSafeInteger(asked) && asked >= 1 ? asked : 1;
  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.due_date, t.to_user, u.full_name, t.status, t.done_at FROM task_cards t JOIN users u ON u.id = t.to_user
     WHERE t.schedule_id = ? ORDER BY t.due_date DESC, t.id DESC LIMIT ? OFFSET ?`,
  )
    .bind(row.id, HISTORY_PAGE + 1, (page - 1) * HISTORY_PAGE)
    .all<{
      id: number;
      due_date: string;
      to_user: number;
      full_name: string;
      status: "open" | "done";
      done_at: string | null;
    }>();
  const t = today();
  const items: ScheduleHistoryItem[] = results
    .slice(0, HISTORY_PAGE)
    .map((r) => ({
      id: r.id,
      date: r.due_date,
      to: { id: r.to_user, name: r.full_name },
      status: r.status,
      doneAt: r.done_at,
      overdue: r.status === "open" && r.due_date < t,
    }));
  const out: ScheduleHistoryPage = {
    items,
    hasMore: results.length > HISTORY_PAGE,
  };
  return c.json(out);
});

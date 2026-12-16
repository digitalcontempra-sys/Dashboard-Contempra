import { Hono, type Context } from "hono";
import { repeatLabel, type Repeat } from "../../shared/scheduledTasks";
import { TASK_NOTE_MAX, taskBucket, type TaskDue, type TaskDueKind } from "../../shared/taskCards";
import { todayInBusinessTz } from "../../shared/rules";
import { orderNotes } from "../../shared/stickyNotes";
import { firstName } from "../../shared/labour";
import type { TaskCardDTO, TaskHistoryPage } from "../../shared/types";
import type { AppEnv } from "../app";
import { requireAuth } from "../auth/sessions";
import { flushCardSheet, queueCardSheet } from "../cards/sheetSync";

type Row = {
  id: number;
  from_user: number;
  to_user: number;
  from_name: string;
  to_name: string;
  note: string;
  due_kind: TaskDueKind;
  due_date: string | null;
  status: "open" | "done";
  created_at: string;
  seen_at: string | null;
  done_at: string | null;
  done_seen_at: string | null;
  work_order: string | null;
  edited_at: string | null;
  schedule_id: number | null;
  repeat: Repeat | null;
  starts_on: string | null;
};

const SELECT = `SELECT t.*, uf.full_name AS from_name, ut.full_name AS to_name, s.repeat, s.starts_on FROM task_cards t
  JOIN users uf ON uf.id = t.from_user JOIN users ut ON ut.id = t.to_user
  LEFT JOIN scheduled_tasks s ON s.id = t.schedule_id`;
const SENT_DAYS = 30;
const HISTORY_PAGE = 50;
const KINDS: TaskDueKind[] = ["none", "low_priority", "priority", "rush", "today", "date"];

function toDto(r: Row, viewer: { id: number; accessLevel: string }, today: string): TaskCardDTO {
  const due: TaskDue = r.due_kind === "date" ? { kind: "date", date: r.due_date ?? undefined } : { kind: r.due_kind };
  const inbox = r.to_user === viewer.id;
  // Only people who can open a docket get the link (a manager moved to Staff keeps the note, not the link).
  const seesDockets = viewer.accessLevel === "admin" || viewer.accessLevel === "manager";
  return {
    id: r.id,
    from: { id: r.from_user, name: r.from_name },
    to: { id: r.to_user, name: r.to_name },
    note: r.note,
    due,
    bucket: taskBucket({ kind: r.due_kind, date: r.due_date }, r.created_at, today),
    status: r.status,
    createdAt: r.created_at,
    doneAt: r.done_at,
    isNew: inbox ? r.status === "open" && !r.seen_at : r.status === "done" && !r.done_seen_at,
    workOrder: seesDockets ? (r.work_order ?? null) : null,
    editedAt: r.edited_at ?? null,
    repeatLabel: r.repeat && r.starts_on ? repeatLabel(r.repeat, r.starts_on) : null,
    // A scheduled card left open after its day: it blinks slowly until someone presses Done.
    overdue: r.schedule_id !== null && r.status === "open" && r.due_date !== null && r.due_date < today,
  };
}

export const isIsoDate = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

export const taskCardRoutes = new Hono<AppEnv>();
taskCardRoutes.use("/task-cards", requireAuth);
taskCardRoutes.use("/task-cards/*", requireAuth);

const bad = (c: Context<AppEnv>, msg: string) => c.json({ error: msg }, 400);
const isManager = (u: { accessLevel: string }) => u.accessLevel === "admin" || u.accessLevel === "manager";

/** A docket note changed: rewrite the docket's Sticky Notes cell (D1 queue first, Google in the background). */
async function queueNotes(c: Context<AppEnv>, wo: string | null): Promise<void> {
  if (!wo) return;
  await queueCardSheet(c.env.DB, wo);
  c.executionCtx.waitUntil(flushCardSheet(c.env, wo));
}

const NOTICE_NOTE_MAX = 140;
const MAX_RECIPIENTS = 20;

/**
 * A docket note was created or edited: a notice (My Cards banner, badge, chime) for everyone involved in the
 * docket except its author: whoever has or had a card on it, its creator and its Account Manager (J's code owner).
 */
async function noticeNote(c: Context<AppEnv>, wo: string | null, verb: "New note from" | "Note edited by", note: string): Promise<void> {
  if (!wo) return;
  const me = c.get("user");
  const short = note.length > NOTICE_NOTE_MAX ? `${note.slice(0, NOTICE_NOTE_MAX - 1)}…` : note;
  await c.env.DB.prepare(
    `INSERT INTO card_notices (user_id, work_order, text, at)
     SELECT u.id, ?1, ?2, ?3 FROM users u WHERE u.active = 1 AND u.id <> ?4 AND u.id IN (
       SELECT j.value FROM cards k CROSS JOIN json_each(k.assignee_ids) j WHERE k.work_order = ?1
       UNION SELECT created_by FROM virtual_dockets WHERE work_order = ?1
       UNION SELECT uc.user_id FROM dockets d JOIN user_codes uc ON uc.code = d.account_manager WHERE d.work_order = ?1)`,
  )
    .bind(wo, `#${wo} · ${verb} ${firstName(me.fullName)}: ${short}`, new Date().toISOString(), me.id)
    .run();
}

/** Text and due date of a new or edited Task Card, or the 400 message. */
function readNote(note: unknown, kindIn: unknown, dateIn: unknown): { note: string; kind: TaskDueKind; date: string | null } | string {
  const text = typeof note === "string" ? note.trim() : "";
  if (!text || text.length > TASK_NOTE_MAX) return "Write a note (up to 1000 characters).";
  const kind = KINDS.includes(kindIn as TaskDueKind) ? (kindIn as TaskDueKind) : "none";
  if (kind === "date" && !isIsoDate(dateIn)) return "Choose a valid date.";
  return { note: text, kind, date: kind === "date" ? (dateIn as string) : null };
}

taskCardRoutes.post("/task-cards", async (c) => {
  const me = c.get("user");
  const b = await c.req
    .json<{ toUserId?: unknown; toUserIds?: unknown; note?: unknown; due?: { kind?: unknown; date?: unknown }; workOrder?: unknown }>()
    .catch(() => ({}) as Record<string, never>);
  const input = readNote(b.note, b.due?.kind, b.due?.date);
  if (typeof input === "string") return bad(c, input);
  // `toUserIds`: one copy per person (answers a list); `toUserId`: one card (answers that card).
  const many = b.toUserIds !== undefined;
  const ids = many ? (Array.isArray(b.toUserIds) ? b.toUserIds : []) : [b.toUserId];
  if (ids.length === 0 || ids.length > MAX_RECIPIENTS || new Set(ids).size !== ids.length || !ids.every((x) => Number.isInteger(x))) {
    return bad(c, "Choose someone to send it to.");
  }
  const found = await c.env.DB.prepare("SELECT count(*) AS n FROM json_each(?) j CROSS JOIN users u ON u.id = j.value WHERE u.active = 1")
    .bind(JSON.stringify(ids))
    .first<{ n: number }>();
  if (found?.n !== ids.length) return bad(c, "Choose someone to send it to.");
  const toIds = ids as number[];
  // A note pinned to a docket: only to self, only for people who see the Main Dashboard.
  if (b.workOrder !== undefined && b.workOrder !== null && (typeof b.workOrder !== "string" || !b.workOrder.trim())) {
    return bad(c, "Invalid work order.");
  }
  const workOrder = typeof b.workOrder === "string" ? b.workOrder.trim() : null;
  if (workOrder) {
    if (toIds.length !== 1 || toIds[0] !== me.id) return bad(c, "A docket note is a note to self.");
    if (!isManager(me)) return c.json({ error: "Only managers can add notes to a docket." }, 403);
    const exists = await c.env.DB.prepare("SELECT 1 FROM dockets WHERE work_order = ?").bind(workOrder).first();
    if (!exists) return c.json({ error: "Work order not found" }, 404);
  }
  const now = new Date().toISOString();
  // A note to self is seen from the start: no NEW tag, no badge, no chime.
  const insert = c.env.DB.prepare(
    `INSERT INTO task_cards (from_user, to_user, note, due_kind, due_date, created_at, seen_at, work_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
  );
  const out = await c.env.DB.batch(
    toIds.map((to) => insert.bind(me.id, to, input.note, input.kind, input.date, now, to === me.id ? now : null, workOrder)),
  );
  const newIds = out.map((r) => (r.results[0] as { id: number }).id);
  await queueNotes(c, workOrder);
  await noticeNote(c, workOrder, "New note from", input.note);
  const { results } = await c.env.DB.prepare(`${SELECT} WHERE t.id IN (SELECT value FROM json_each(?)) ORDER BY t.id`)
    .bind(JSON.stringify(newIds))
    .all<Row>();
  const today = todayInBusinessTz(new Date());
  const dtos = results.map((r) => toDto(r, me, today));
  return c.json(many ? dtos : dtos[0]);
});

taskCardRoutes.get("/task-cards", async (c) => {
  const me = c.get("user");
  const today = todayInBusinessTz(new Date());
  const wo = c.req.query("workOrder");
  if (wo) {
    // Every note pinned to one docket, any author: open ones first, then done ones.
    if (!isManager(me)) return c.json({ error: "Only managers can see docket notes." }, 403);
    const { results } = await c.env.DB.prepare(`${SELECT} WHERE t.work_order = ?`).bind(wo).all<Row>();
    return c.json(orderNotes(results.map((r) => toDto(r, me, today))));
  }
  if (c.req.query("box") === "sent") {
    const since = new Date(Date.now() - SENT_DAYS * 86_400_000).toISOString();
    const { results } = await c.env.DB.prepare(
      // Scheduled cards are followed in their schedule's History, not here (a daily card would flood it).
      `${SELECT} WHERE t.from_user = ? AND t.to_user <> t.from_user AND t.schedule_id IS NULL AND (t.status = 'open' OR t.done_at >= ?)
       ORDER BY t.created_at DESC`,
    )
      .bind(me.id, since)
      .all<Row>();
    return c.json(results.map((r) => toDto(r, me, today)));
  }
  if (c.req.query("box") === "history") {
    const asked = Number(c.req.query("page"));
    const page = Number.isSafeInteger(asked) && asked >= 1 ? asked : 1;
    const { results } = await c.env.DB.prepare(
      `${SELECT} WHERE (t.to_user = ?1 OR (t.from_user = ?1 AND t.schedule_id IS NULL)) AND t.status = 'done'
       ORDER BY t.done_at DESC, t.id DESC LIMIT ?2 OFFSET ?3`,
    )
      .bind(me.id, HISTORY_PAGE + 1, (page - 1) * HISTORY_PAGE)
      .all<Row>();
    const page_: TaskHistoryPage = {
      items: results.slice(0, HISTORY_PAGE).map((r) => toDto(r, me, today)),
      hasMore: results.length > HISTORY_PAGE,
    };
    return c.json(page_);
  }
  const { results } = await c.env.DB.prepare(`${SELECT} WHERE t.to_user = ? AND t.status = 'open' ORDER BY t.created_at`)
    .bind(me.id)
    .all<Row>();
  return c.json(results.map((r) => toDto(r, me, today)));
});

// Registered before /:id routes so "sent" is never read as an id.
taskCardRoutes.post("/task-cards/sent/seen", async (c) => {
  await c.env.DB.prepare("UPDATE task_cards SET done_seen_at = ? WHERE from_user = ? AND status = 'done' AND done_seen_at IS NULL")
    .bind(new Date().toISOString(), c.get("user").id)
    .run();
  return c.json({ ok: true });
});

async function load(c: Context<AppEnv>): Promise<Row | null> {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return null;
  return c.env.DB.prepare("SELECT * FROM task_cards WHERE id = ?").bind(id).first<Row>();
}

taskCardRoutes.post("/task-cards/:id/seen", async (c) => {
  const t = await load(c);
  if (!t) return c.json({ error: "Task not found" }, 404);
  if (t.to_user !== c.get("user").id) return c.json({ error: "This task is not yours." }, 403);
  await c.env.DB.prepare("UPDATE task_cards SET seen_at = coalesce(seen_at, ?) WHERE id = ?").bind(new Date().toISOString(), t.id).run();
  return c.json({ ok: true });
});

/** 403 unless the viewer may act on this task: a docket note only by its author. */
function notYours(c: Context<AppEnv>, t: Row, owner: number) {
  const me = c.get("user").id;
  if (t.work_order && t.from_user !== me) return c.json({ error: "This note is not yours." }, 403);
  if (owner !== me) return c.json({ error: "This task is not yours." }, 403);
  return null;
}

taskCardRoutes.post("/task-cards/:id/done", async (c) => {
  const t = await load(c);
  if (!t) return c.json({ error: "Task not found" }, 404);
  const denied = notYours(c, t, t.to_user);
  if (denied) return denied;
  const now = new Date().toISOString();
  const r = await c.env.DB.prepare(
    // A note to self raises no "done" alert: the sender is the one who finished it. Nor does a scheduled
    // card (a daily alert would be noise); its creator sees it in the schedule's History.
    `UPDATE task_cards SET status = 'done', done_at = ?1, seen_at = coalesce(seen_at, ?1),
       done_seen_at = CASE WHEN from_user = to_user OR schedule_id IS NOT NULL THEN ?1 ELSE done_seen_at END
     WHERE id = ?2 AND status = 'open'`,
  )
    .bind(now, t.id)
    .run();
  if (r.meta.changes === 0) return c.json({ error: "This task is already done." }, 409);
  await queueNotes(c, t.work_order);
  return c.json({ ok: true });
});

taskCardRoutes.delete("/task-cards/:id", async (c) => {
  const t = await load(c);
  if (!t) return c.json({ error: "Task not found" }, 404);
  const denied = notYours(c, t, t.from_user);
  if (denied) return denied;
  // A scheduled card belongs to its schedule: change or stop the schedule instead.
  if (t.schedule_id !== null) return c.json({ error: "Edit the schedule instead." }, 409);
  const r = await c.env.DB.prepare("DELETE FROM task_cards WHERE id = ? AND status = 'open'").bind(t.id).run();
  if (r.meta.changes === 0) return c.json({ error: "Only open tasks can be deleted." }, 409);
  await queueNotes(c, t.work_order);
  return c.json({ ok: true });
});

/** The creator edits an open Task Card. One for someone else becomes new again for them. */
taskCardRoutes.put("/task-cards/:id", async (c) => {
  const t = await load(c);
  if (!t) return c.json({ error: "Task not found" }, 404);
  const denied = notYours(c, t, t.from_user);
  if (denied) return denied;
  // A scheduled card belongs to its schedule: change or stop the schedule instead.
  if (t.schedule_id !== null) return c.json({ error: "Edit the schedule instead." }, 409);
  const b = await c.req.json<{ note?: unknown; dueKind?: unknown; dueDate?: unknown }>().catch(() => ({}) as Record<string, never>);
  const input = readNote(b.note, b.dueKind, b.dueDate);
  if (typeof input === "string") return bad(c, input);
  const now = new Date().toISOString();
  const r = await c.env.DB.prepare(
    `UPDATE task_cards SET note = ?1, due_kind = ?2, due_date = ?3, edited_at = ?4,
       seen_at = CASE WHEN from_user = to_user THEN seen_at ELSE NULL END WHERE id = ?5 AND status = 'open'`,
  )
    .bind(input.note, input.kind, input.date, now, t.id)
    .run();
  if (r.meta.changes === 0) return c.json({ error: "Only open tasks can be edited." }, 409);
  await queueNotes(c, t.work_order);
  await noticeNote(c, t.work_order, "Note edited by", input.note);
  const me = c.get("user");
  const full = await c.env.DB.prepare(`${SELECT} WHERE t.id = ?`).bind(t.id).first<Row>();
  return c.json(toDto(full!, me, todayInBusinessTz(new Date())));
});

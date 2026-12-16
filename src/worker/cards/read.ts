import { sheetLayout } from "../sheet/layout";
import { LIVE_CARD } from "../dashboard/rules";
import { AREA_LABEL, CARD_FIELDS, ROLE_ORDER } from "../../shared/cards";
import { GENERAL_ROLE } from "../../shared/handoff";
import type { TimeBucket } from "../../shared/rules";
import type { BoardDTO, CardDTO, CardEventDTO, MyCardsSummary, SessionUser } from "../../shared/types";
import { ServiceError } from "../dockets/errors";
import type { Env } from "../env";
import { canAct } from "./actions";
import { toCardDTOs } from "./dto";
import { holderName, PRODUCTION_COLUMNS_VERSION } from "./sheetSync";
import type { CardRow } from "./service";

/** Cards of live dockets only: not in the Trash and not cancelled. */
const LIVE = LIVE_CARD;

/** The card names the user, or it is a team card of one of the user's areas (same rule as canAct). */
const visibleTo = (p: string) => `(EXISTS (SELECT 1 FROM json_each(c.assignee_ids) WHERE value = ${p})
  OR (c.assignee_ids = '[]' AND c.role_id IN (SELECT role_id FROM user_roles WHERE user_id = ${p})))`;
const VISIBLE_TO = visibleTo("?1");

export async function listMyCards(env: Env, user: SessionUser): Promise<CardDTO[]> {
  // "Up next" is for old route cards only; a hand-off card parked after a send back stays hidden.
  const { results } = await env.DB.prepare(
    `SELECT c.* FROM cards c WHERE (c.status = 'active' OR (c.status = 'waiting' AND c.handoff = 0)) AND ${VISIBLE_TO} AND ${LIVE}
     ORDER BY c.status, c.activated_at, c.work_order, c.job_sort, c.step`,
  )
    .bind(user.id)
    .all<CardRow>();
  return toCardDTOs(env.DB, user.id, results);
}

export async function myCardsSummary(env: Env, user: SessionUser): Promise<MyCardsSummary> {
  const counts = await env.DB.prepare(
    `SELECT count(*) AS active,
       sum(CASE WHEN NOT EXISTS (SELECT 1 FROM card_seen s WHERE s.user_id = ?1 AND s.card_id = c.id AND s.seen_at >= c.activated_at)
           THEN 1 ELSE 0 END) AS fresh
     FROM cards c WHERE c.status = 'active' AND ${VISIBLE_TO} AND ${LIVE}`,
  )
    .bind(user.id)
    .first<{ active: number; fresh: number | null }>();
  const u = await env.DB.prepare("SELECT sound_on FROM users WHERE id = ?").bind(user.id).first<{ sound_on: number }>();
  const tasks = await env.DB.prepare(
    `SELECT sum(CASE WHEN to_user = ?1 AND status = 'open' AND seen_at IS NULL THEN 1 ELSE 0 END) AS fresh,
            sum(CASE WHEN to_user = ?1 AND status = 'open' THEN 1 ELSE 0 END) AS open,
            sum(CASE WHEN from_user = ?1 AND status = 'done' AND done_seen_at IS NULL THEN 1 ELSE 0 END) AS done
     FROM task_cards WHERE to_user = ?1 OR from_user = ?1`,
  )
    .bind(user.id)
    .first<{ fresh: number | null; open: number | null; done: number | null }>();
  const newTasks = tasks?.fresh ?? 0;
  // Cards a manager reassigned or took back from me: they ring like a new card until Got it.
  const { results: notices } = await env.DB.prepare(
    "SELECT id, work_order AS workOrder, text, at FROM card_notices WHERE user_id = ? AND seen_at IS NULL ORDER BY id",
  )
    .bind(user.id)
    .all<{ id: number; workOrder: string; text: string; at: string }>();
  return {
    newCount: (counts?.fresh ?? 0) + newTasks + notices.length,
    activeCount: (counts?.active ?? 0) + (tasks?.open ?? 0),
    soundOn: u?.sound_on !== 0,
    newTasks,
    doneTasks: tasks?.done ?? 0,
    notices,
  };
}

export async function getCard(env: Env, user: SessionUser, id: number): Promise<CardDTO> {
  const row = await env.DB.prepare("SELECT * FROM cards WHERE id = ?").bind(id).first<CardRow>();
  if (!row || !canAct(row, user)) throw new ServiceError(404, "Card not found");
  return (await toCardDTOs(env.DB, user.id, [row]))[0];
}

export async function markSeen(env: Env, user: SessionUser, id: number): Promise<void> {
  await getCard(env, user, id);
  await env.DB.prepare(
    `INSERT INTO card_seen (user_id, card_id, seen_at) VALUES (?, ?, ?)
     ON CONFLICT (user_id, card_id) DO UPDATE SET seen_at = excluded.seen_at`,
  )
    .bind(user.id, id, new Date().toISOString())
    .run();
}

export async function setSound(env: Env, user: SessionUser, on: unknown): Promise<void> {
  if (typeof on !== "boolean") throw new ServiceError(400, "on must be true or false");
  await env.DB.prepare("UPDATE users SET sound_on = ? WHERE id = ?").bind(on ? 1 : 0, user.id).run();
}

export async function productionColumnsSetUp(db: D1Database): Promise<boolean> {
  return (await db.prepare("SELECT 1 FROM app_settings WHERE key = 'production_columns'").first()) !== null;
}

export async function productionColumnsReady(db: D1Database): Promise<boolean> {
  const r = await db.prepare("SELECT value FROM app_settings WHERE key = 'production_columns'").first<{ value: string }>();
  // A newly connected sheet without the Sticky Notes and STATUS columns needs the setup again.
  return r?.value === PRODUCTION_COLUMNS_VERSION && (await sheetLayout(db)).length === 2;
}

/**
 * What the board's ETag adds to data_version: a field save changes a card's version (the board must
 * not hand out a stale one) without bumping data_version, so it bumps board_version (migration 0018);
 * the sheet setup changes the banner. Reads a few single rows.
 */
export async function boardStamp(db: D1Database): Promise<string> {
  const r = await db
    .prepare(
      `SELECT (SELECT v FROM board_version WHERE id = 1) AS cards,
              (SELECT value FROM app_settings WHERE key = 'production_columns') AS cols`,
    )
    .first<{ cards: number | null; cols: string | null }>();
  return [r?.cards ?? 0, r?.cols ?? "", (await sheetLayout(db)).join("+")].join("/");
}

export async function board(
  env: Env,
  viewer: SessionUser,
  f: { area?: string; userId?: number; bucket?: TimeBucket; wo?: string },
): Promise<BoardDTO> {
  const db = env.DB;
  const where = [LIVE];
  const params: unknown[] = [];
  if (f.wo) {
    where.push("c.work_order = ?");
    params.push(f.wo);
  } else where.push("c.status = 'active'");
  if (f.area) {
    where.push("c.role_id = ?");
    params.push(f.area);
  }
  if (f.userId) {
    where.push(visibleTo("?"));
    params.push(f.userId, f.userId);
  }
  const { results } = await db
    .prepare(`SELECT c.* FROM cards c WHERE ${where.join(" AND ")} ORDER BY c.activated_at, c.work_order, c.job_sort, c.step`)
    .bind(...params)
    .all<CardRow>();
  const { results: staffed } = await db
    .prepare("SELECT DISTINCT r.role_id FROM user_roles r JOIN users u ON u.id = r.user_id WHERE u.active = 1")
    .all<{ role_id: string }>();
  const hasMembers = new Set(staffed.map((r) => r.role_id));
  let cards = await toCardDTOs(db, viewer.id, results);
  if (f.bucket) cards = cards.filter((c) => c.header.bucket === f.bucket);
  return {
    // Last column: cards of people without an area and the creators' cards.
    columns: [...ROLE_ORDER, GENERAL_ROLE].map((roleId) => ({
      roleId,
      area: AREA_LABEL[roleId],
      cards: cards.filter((c) => c.roleId === roleId).map((c) => ({ ...c, noMembers: c.team && !hasMembers.has(roleId) })),
    })),
    productionColumnsReady: await productionColumnsReady(db),
    productionColumnsSetUp: await productionColumnsSetUp(db),
  };
}

const TIME = new Intl.DateTimeFormat("en-US", { timeZone: "America/Winnipeg", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const formatEventTime = (iso: string) => TIME.format(new Date(iso));

function describe(action: string, roleId: string, d: Record<string, unknown>, names: Map<number, string>): string {
  const name = (id: unknown) => names.get(Number(id)) ?? "?";
  switch (action) {
    case "activated":
      return "Arrived";
    case "claimed":
      return "I'm on it";
    case "continued":
      // Hand-off: the people it went to. Old route: the next area.
      if (Array.isArray(d.to)) return `Continue → ${(d.to as { userId: number; team?: { name: string } }[]).map((t) => t.team?.name ?? name(t.userId)).join(", ")}`;
      return `${roleId === "designer" ? "Send to production →" : "Continue →"} ${String(d.to ?? "")}`;
    case "sent_back":
      return `Sent back to ${d.toUser !== undefined ? name(d.toUser) : String(d.to ?? "")} · ${String(d.reason ?? "")}`;
    case "done":
      return `Done, back to ${name(d.back)}`;
    case "proof_sent":
      return d.toClient ? "Proof sent to client" : "Proof sent";
    case "sample_sent":
      return d.toClient ? "Sample sent to client" : "Sample sent";
    case "approved":
      return "Approved";
    case "closed":
      return "Docket closed";
    case "restored":
      return "Restored";
    case "reassigned": {
      const to = d.toTeam !== undefined ? String(d.toTeam) : name(d.toUser);
      return `Reassigned to ${to}${d.note ? ` · ${String(d.note)}` : ""}`;
    }
    case "taken_back":
      return `Taken back from ${holderName(d, names)}`;
    case "completed":
      return "Docket completed";
    case "removed":
      return `Removed ${String(d.removedArea ?? "")} from the route`;
    case "field": {
      const keys = Array.isArray(d.keys) ? (d.keys as string[]) : [];
      const labels = keys.map((k) => {
        const label = CARD_FIELDS[roleId]?.find((f) => f.key === k)?.label ?? k;
        if (k === "photos" && typeof d.photos === "number") return `${label} (${d.photos})`;
        if (k === "leftAt" && typeof d.leftAt === "string" && d.leftAt.trim()) return `${label} (${d.leftAt.trim()})`;
        return label;
      });
      return `Updated ${labels.join(", ")}`;
    }
    default:
      return action;
  }
}

/** A move that found the LABOUR table full says so (labour autofill). */
function withLabourNote(action: string, roleId: string, d: Record<string, unknown>, names: Map<number, string>): string {
  const text = describe(action, roleId, d, names);
  return d.labourFull === true ? `${text} · Labour table full` : text;
}

/**
 * The docket's events, oldest first. Card history (`cardId`) leaves out field updates
 * and marks the events of that card.
 */
export async function docketHistory(env: Env, wo: string, opts: { cardId?: number } = {}): Promise<CardEventDTO[]> {
  const movesOnly = opts.cardId !== undefined;
  const { results } = await env.DB.prepare(
    `SELECT e.card_id, e.action, e.detail_json, e.at, e.role_id, u.full_name FROM card_events e
     LEFT JOIN users u ON u.id = e.user_id
     WHERE e.work_order = ?${movesOnly ? " AND e.action <> 'field'" : ""} ORDER BY e.at, e.id`,
  )
    .bind(wo)
    .all<{ card_id: number; action: string; detail_json: string; at: string; role_id: string; full_name: string | null }>();
  const { results: people } = await env.DB.prepare("SELECT id, full_name FROM users").all<{ id: number; full_name: string }>();
  const names = new Map(people.map((u) => [u.id, u.full_name]));
  return results.map((r) => ({
    at: r.at,
    area: AREA_LABEL[r.role_id] ?? r.role_id,
    user: r.full_name,
    action: r.action,
    detail: withLabourNote(r.action, r.role_id, JSON.parse(r.detail_json) as Record<string, unknown>, names),
    ...(movesOnly ? { thisCard: r.card_id === opts.cardId } : {}),
  }));
}

/** History on the card itself: the whole docket's moves, for whoever can open the card. */
export async function cardHistory(env: Env, user: SessionUser, id: number): Promise<CardEventDTO[]> {
  const row = await env.DB.prepare("SELECT work_order, role_id, assignee_ids FROM cards WHERE id = ?")
    .bind(id)
    .first<Pick<CardRow, "work_order" | "role_id" | "assignee_ids">>();
  if (!row || !canAct(row, user)) throw new ServiceError(404, "Card not found");
  return docketHistory(env, row.work_order, { cardId: id });
}

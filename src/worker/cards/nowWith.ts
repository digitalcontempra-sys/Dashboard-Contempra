import { AREA_LABEL } from "../../shared/cards";
import { canWorkIn, GENERAL_ROLE } from "../../shared/handoff";
import type { CardDTO, NowWithCardDTO, NowWithDTO, SessionUser } from "../../shared/types";
import { ServiceError } from "../dockets/errors";
import type { Env } from "../env";
import { assertFresh, assertLive, guardedUpdate } from "./actions";
import { cardDTO } from "./dto";
import { creatorCard, creatorOf, giveCard, hasCards, loadPeople, loadTeams, parseHandoff, returnToCreator } from "./handoff";
import { eventStmt, type CardRow } from "./service";
import { queueCardSheet } from "./sheetSync";

/**
 * Edit Docket "Now with" (spec 2026-12-08-now-with-reassign-design.md): managers see who has the
 * docket and reassign a card, take it back to the creator, or send the docket to more people.
 */

const isManager = (u: SessionUser) => u.accessLevel === "admin" || u.accessLevel === "manager";

function requireManager(u: SessionUser, message: string): void {
  if (!isManager(u)) throw new ServiceError(403, message);
}

export async function listNowWith(env: Env, user: SessionUser, wo: string): Promise<NowWithDTO> {
  requireManager(user, "Only a manager can see who has this docket.");
  const db = env.DB;
  const { results } = await db
    .prepare(
      `SELECT c.id, c.version, c.role_id, c.assignee_ids, c.team_id, c.returned_reason, c.waiting_client, uc.full_name AS claimed_name,
         tm.name AS team_name
       FROM cards c LEFT JOIN users uc ON uc.id = c.claimed_by LEFT JOIN teams tm ON tm.id = c.team_id
       WHERE c.work_order = ? AND c.status = 'active' AND c.handoff = 1 AND c.stage IS NULL ORDER BY c.activated_at, c.id`,
    )
    .bind(wo)
    .all<{
      id: number;
      version: number;
      role_id: string;
      assignee_ids: string;
      team_id: number | null;
      returned_reason: string | null;
      waiting_client: string | null;
      claimed_name: string | null;
      team_name: string | null;
    }>();
  const ids = [...new Set(results.flatMap((r) => JSON.parse(r.assignee_ids) as number[]))];
  const names = await nameMap(db, ids);
  const cards: NowWithCardDTO[] = results.map((r) => {
    const assigneeIds = JSON.parse(r.assignee_ids) as number[];
    return {
      id: r.id,
      version: r.version,
      roleId: r.role_id,
      holder:
        r.claimed_name ?? r.team_name ?? (assigneeIds.length ? assigneeIds.map((id) => names.get(id) ?? "?").join(", ") : (AREA_LABEL[r.role_id] ?? r.role_id)),
      state: r.waiting_client ? "Waiting for client" : r.claimed_name ? "In progress" : r.returned_reason ? "Returned" : "Starting",
      teamId: r.team_id,
      assigneeIds,
    };
  });
  return { cards };
}

async function nameMap(db: D1Database, ids: number[]): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  const { results } = await db
    .prepare("SELECT u.id, u.full_name FROM json_each(?1) j CROSS JOIN users u ON u.id = j.value")
    .bind(JSON.stringify(ids))
    .all<{ id: number; full_name: string }>();
  return new Map(results.map((u) => [u.id, u.full_name]));
}

/** A card a manager can move from Now with: an active hand-off card that is not the creator's. */
async function loadMovable(db: D1Database, id: number, refuse: string): Promise<CardRow> {
  const card = await db.prepare("SELECT * FROM cards WHERE id = ?").bind(id).first<CardRow>();
  if (!card) throw new ServiceError(404, "Card not found");
  await assertLive(db, card.work_order);
  if (card.stage !== null || card.handoff !== 1) throw new ServiceError(400, refuse);
  return card;
}

/** Who loses the card: whoever started it, else every person it named (a team: its name too). */
async function holdersOf(db: D1Database, card: CardRow): Promise<{ ids: number[]; team: string | null }> {
  if (card.claimed_by !== null) return { ids: [card.claimed_by], team: null };
  const team = card.team_id !== null ? await db.prepare("SELECT name FROM teams WHERE id = ?").bind(card.team_id).first<{ name: string }>() : null;
  return { ids: JSON.parse(card.assignee_ids) as number[], team: team?.name ?? null };
}

const noticeStmt = (db: D1Database, userId: number, wo: string, text: string, at: string) =>
  db.prepare("INSERT INTO card_notices (user_id, work_order, text, at) VALUES (?, ?, ?, ?)").bind(userId, wo, text, at);

/** Reassign: the card goes to someone else in its area; fields, photos and history stay. */
export async function reassignCard(env: Env, user: SessionUser, id: number, to: unknown, note: unknown, version: unknown): Promise<CardDTO> {
  requireManager(user, "Only a manager can reassign a card.");
  const db = env.DB;
  const card = await loadMovable(db, id, "This card can't be reassigned.");
  await assertFresh(db, card, version);
  const area = AREA_LABEL[card.role_id] ?? card.role_id;
  const pick = (to && typeof to === "object" ? to : {}) as { userId?: unknown; teamId?: unknown };
  const people = await loadPeople(db);
  let target: { assignees: number[]; teamId: number | null; name: string; userId?: number; team?: string };
  if (pick.teamId !== undefined) {
    const team = (await loadTeams(db)).find((x) => x.id === pick.teamId);
    const members = team ? team.memberIds.filter((m) => people.some((p) => p.id === m)).sort((a, b) => a - b) : [];
    if (!team || members.length === 0) throw new ServiceError(400, "Choose a person or a team.");
    if (team.roleId !== card.role_id) throw new ServiceError(400, `Choose someone in ${area}.`);
    if (card.team_id === team.id) throw new ServiceError(400, `${team.name} already has this card.`);
    target = { assignees: members, teamId: team.id, name: team.name, team: team.name };
  } else {
    const person = people.find((p) => p.id === pick.userId);
    if (!person) throw new ServiceError(400, "Choose a person or a team.");
    if (!canWorkIn(person.roles, card.role_id)) throw new ServiceError(400, `Choose someone in ${area}.`);
    if (card.team_id === null && card.assignee_ids === JSON.stringify([person.id])) throw new ServiceError(400, `${person.name} already has this card.`);
    target = { assignees: [person.id], teamId: null, name: person.name, userId: person.id };
  }
  const text = typeof note === "string" ? note.trim().slice(0, 300) : "";
  const holders = await holdersOf(db, card);
  const now = new Date().toISOString();
  // activated_at moves: the card is new for its new owner (badge + chime).
  await guardedUpdate(
    db,
    card,
    `assignee_ids = ?, team_id = ?, claimed_by = NULL, returned_reason = NULL, returned_by = NULL, instruction = coalesce(?, instruction),
     activated_at = ?, updated_at = ?`,
    JSON.stringify(target.assignees),
    target.teamId,
    text || null,
    now,
    now,
  );
  const lost = holders.ids.filter((u) => !target.assignees.includes(u));
  await db.batch([
    eventStmt(db, card, card.work_order, "reassigned", user.id, now, {
      holders: holders.ids,
      ...(holders.team ? { holderTeam: holders.team } : {}),
      ...(target.userId !== undefined ? { toUser: target.userId } : { toTeam: target.team }),
      ...(text ? { note: text } : {}),
    }),
    ...lost.map((u) => noticeStmt(db, u, card.work_order, `#${card.work_order} was reassigned to ${target.name}`, now)),
  ]);
  await queueCardSheet(db, card.work_order);
  return cardDTO(db, user.id, id);
}

/** Take back: the card is withdrawn and the docket returns to its creator's card. */
export async function takeBackCard(env: Env, user: SessionUser, id: number, version: unknown): Promise<CardDTO> {
  requireManager(user, "Only a manager can take a card back.");
  const db = env.DB;
  const card = await loadMovable(db, id, "This card can't be taken back.");
  await assertFresh(db, card, version);
  // Before the card is withdrawn: without a creator to return to, it must stay open.
  await creatorOf(db, card.work_order);
  const holders = await holdersOf(db, card);
  const now = new Date().toISOString();
  await guardedUpdate(
    db,
    card,
    `status = 'done', done_by = ?, done_at = ?, withdrawn_at = ?, withdrawn_by = ?, claimed_by = NULL, returned_reason = NULL, waiting_client = NULL,
     returned_by = NULL, updated_at = ?`,
    user.id,
    now,
    now,
    user.id,
    now,
  );
  await db.batch([
    eventStmt(db, card, card.work_order, "taken_back", user.id, now, { holders: holders.ids, ...(holders.team ? { holderTeam: holders.team } : {}) }),
    ...holders.ids.map((u) => noticeStmt(db, u, card.work_order, `#${card.work_order} was taken back by ${user.fullName}`, now)),
  ]);
  await returnToCreator(db, card.work_order, "ready_to_close", { userId: user.id, cardId: card.id }, now);
  await queueCardSheet(db, card.work_order);
  return cardDTO(db, user.id, id);
}

/** Send to someone else: new cards from the creator's card, like Send to (or the creator's Continue). */
export async function sendMore(env: Env, user: SessionUser, wo: string, to: unknown): Promise<NowWithDTO> {
  requireManager(user, "Only a manager can send this docket.");
  const db = env.DB;
  await assertLive(db, wo);
  if (!(await hasCards(db, wo))) throw new ServiceError(409, "This docket is not in production yet.");
  const creator = await creatorCard(db, wo);
  const open = await db.prepare("SELECT 1 FROM cards WHERE work_order = ? AND status = 'active' LIMIT 1").bind(wo).first();
  if (!open && creator?.status === "done") throw new ServiceError(409, "This docket is closed. Restore it first.");
  const targets = await parseHandoff(db, to, user);
  const now = new Date().toISOString();
  // Logged before the cards are given, so Docket Tracking reads "sent to" then "received from".
  // Without a creator's card yet, it is a docket-level event (card 0).
  await eventStmt(db, creator ?? { id: 0, role_id: GENERAL_ROLE }, wo, "continued", user.id, now, { to: targets }).run();
  for (const t of targets) await giveCard(db, wo, t, { userId: user.id, cardId: creator?.id ?? null }, now);
  await queueCardSheet(db, wo);
  return listNowWith(env, user, wo);
}

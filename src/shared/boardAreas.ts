import { firstName, wholeDaysSince } from "./dashboard";
import { todayInBusinessTz } from "./rules";
import type { CardDTO } from "./types";

/**
 * Production Board rules (spec 2026-11-30-production-board-areas-design.md): the summary of each
 * area and the order of an area's cards. Pure, computed in the browser from the board list it
 * already has, so the summaries cost no extra D1 query and follow the Person / Search / chip filters.
 */

/** Overdue is split out of Rush / Today so a card is counted once. */
export type Urgency = "rush_today" | "overdue" | "dated" | "none";

export function cardUrgency(card: Pick<CardDTO, "header">, todayIso: string): Urgency {
  const { bucket, dueIso } = card.header;
  if (dueIso !== null && dueIso < todayIso) return "overdue";
  if (bucket === "rush_today") return "rush_today";
  return dueIso === null ? "none" : "dated";
}

const RANK: Record<Urgency, number> = { rush_today: 0, overdue: 1, dated: 2, none: 3 };

/** Rush / Today, then Overdue, then the nearest due date, undated last; ties by the oldest card. */
export function sortAreaCards<T extends CardDTO>(cards: T[], todayIso: string): T[] {
  const keyed = cards.map((c) => ({ c, rank: RANK[cardUrgency(c, todayIso)] }));
  keyed.sort(
    (a, b) =>
      a.rank - b.rank ||
      cmpNullLast(a.c.header.dueIso, b.c.header.dueIso) ||
      cmpNullLast(a.c.activatedAt, b.c.activatedAt) ||
      Number(a.c.workOrder) - Number(b.c.workOrder) ||
      a.c.id - b.c.id,
  );
  return keyed.map((k) => k.c);
}

function cmpNullLast(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

export type AreaSummary = {
  roleId: string;
  total: number;
  rushToday: number;
  overdue: number;
  /** Nobody pressed I'm on it yet. */
  waiting: number;
  inProgress: number;
  sentBack: number;
  /** The card that arrived first, and how many whole days ago. */
  oldest: { days: number; workOrder: string } | null;
  /** First names of who has cards there (or the team's name), once each, in order. */
  people: string[];
};

export function summarizeArea(roleId: string, cards: CardDTO[], names: Map<number, string>, now: Date): AreaSummary {
  const today = todayInBusinessTz(now);
  const s: AreaSummary = { roleId, total: cards.length, rushToday: 0, overdue: 0, waiting: 0, inProgress: 0, sentBack: 0, oldest: null, people: [] };
  let oldestAt: string | null = null;
  const people = new Set<string>();
  for (const c of cards) {
    const u = cardUrgency(c, today);
    if (u === "rush_today") s.rushToday++;
    else if (u === "overdue") s.overdue++;
    if (c.claimedBy) s.inProgress++;
    else s.waiting++;
    if (c.returned) s.sentBack++;
    if (c.activatedAt && (oldestAt === null || c.activatedAt < oldestAt)) {
      oldestAt = c.activatedAt;
      s.oldest = { days: wholeDaysSince(c.activatedAt, now), workOrder: c.workOrder };
    }
    for (const p of holders(c, names)) people.add(p);
  }
  s.people = [...people];
  return s;
}

/** Same rule as column K: whoever took it, else a crew's name, else the people it was sent to. */
function holders(c: CardDTO, names: Map<number, string>): string[] {
  if (c.claimedBy) return [firstName(c.claimedBy.name)];
  if (c.teamName) return [c.teamName];
  return c.assigneeIds.map((id) => firstName(names.get(id))).filter(Boolean);
}

export function oldestLabel(o: { days: number; workOrder: string }): string {
  const age = o.days === 0 ? "today" : `${o.days} ${o.days === 1 ? "day" : "days"}`;
  return `Oldest: ${age} · #${o.workOrder}`;
}

export function peopleLabel(people: string[], max = 5): string {
  const more = people.length - max;
  return `People: ${people.slice(0, max).join(", ")}${more > 0 ? ` +${more}` : ""}`;
}

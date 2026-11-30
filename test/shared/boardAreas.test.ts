import { describe, expect, it } from "vitest";
import { cardUrgency, oldestLabel, peopleLabel, sortAreaCards, summarizeArea } from "../../src/shared/boardAreas";
import type { CardDTO } from "../../src/shared/types";
import { makeCard } from "../web/cardFixtures";

const TODAY = "2026-11-30";
// 10:00 AM in Winnipeg.
const NOW = new Date("2026-11-30T16:00:00Z");
const card = (id: number, header: Partial<CardDTO["header"]>, over: Partial<CardDTO> = {}): CardDTO => {
  const base = makeCard();
  return makeCard({ id, workOrder: String(9000 + id), header: { ...base.header, ...header }, ...over });
};

describe("cardUrgency", () => {
  it("splits overdue from rush / today", () => {
    expect(cardUrgency(card(1, { bucket: "rush_today", dueIso: "2026-11-29" }), TODAY)).toBe("overdue");
    expect(cardUrgency(card(2, { bucket: "rush_today", dueIso: TODAY }), TODAY)).toBe("rush_today");
    expect(cardUrgency(card(3, { bucket: "rush_today", dueIso: "2026-12-04" }), TODAY)).toBe("rush_today");
    expect(cardUrgency(card(4, { bucket: "rush_today", dueIso: null }), TODAY)).toBe("rush_today");
    expect(cardUrgency(card(5, { bucket: "upcoming", dueIso: "2026-12-04" }), TODAY)).toBe("dated");
    expect(cardUrgency(card(6, { bucket: "no_due_date", dueIso: null }), TODAY)).toBe("none");
  });
});

describe("sortAreaCards", () => {
  it("puts Rush / Today first, then Overdue, then the nearest due date, undated last", () => {
    const cards = [
      card(1, { bucket: "no_due_date", dueIso: null }),
      card(2, { bucket: "upcoming", dueIso: "2026-12-10" }),
      card(3, { bucket: "rush_today", dueIso: "2026-11-20" }),
      card(4, { bucket: "upcoming", dueIso: "2026-12-02" }),
      card(5, { bucket: "rush_today", dueIso: TODAY }),
      card(6, { bucket: "rush_today", dueIso: "2026-11-28" }),
    ];
    expect(sortAreaCards(cards, TODAY).map((c) => c.id)).toEqual([5, 3, 6, 4, 2, 1]);
  });

  it("breaks ties by the oldest card, then the work order, and does not change the input", () => {
    const cards = [
      card(3, { bucket: "upcoming", dueIso: "2026-12-02" }, { activatedAt: "2026-11-29T10:00:00Z" }),
      card(2, { bucket: "upcoming", dueIso: "2026-12-02" }, { activatedAt: "2026-11-28T10:00:00Z" }),
      card(1, { bucket: "upcoming", dueIso: "2026-12-02" }, { activatedAt: "2026-11-29T10:00:00Z" }),
    ];
    expect(sortAreaCards(cards, TODAY).map((c) => c.id)).toEqual([2, 1, 3]);
    expect(cards.map((c) => c.id)).toEqual([3, 2, 1]);
  });
});

describe("summarizeArea", () => {
  const names = new Map([
    [5, "Mike Stone"],
    [6, "Ira Bell"],
    [7, "Ana Ruiz"],
  ]);

  it("counts each part of the area", () => {
    const cards = [
      card(1, { bucket: "rush_today", dueIso: TODAY }, { claimedBy: { id: 5, name: "Mike Stone" }, activatedAt: "2026-11-29T12:00:00Z" }),
      card(2, { bucket: "rush_today", dueIso: null }, { assigneeIds: [6], activatedAt: "2026-11-27T12:00:00Z", workOrder: "9123" }),
      card(3, { bucket: "rush_today", dueIso: "2026-11-25" }, { assigneeIds: [5], returned: { reason: "Wrong size", by: "Ira" }, activatedAt: "2026-11-30T12:00:00Z" }),
      card(4, { bucket: "upcoming", dueIso: "2026-12-12" }, { claimedBy: { id: 6, name: "Ira Bell" }, activatedAt: "2026-11-30T15:00:00Z" }),
      card(5, { bucket: "no_due_date", dueIso: null }, { assigneeIds: [], activatedAt: null }),
    ];
    expect(summarizeArea("printer_fb", cards, names, NOW)).toEqual({
      roleId: "printer_fb",
      total: 5,
      rushToday: 2,
      overdue: 1,
      waiting: 3,
      inProgress: 2,
      sentBack: 1,
      oldest: { days: 3, workOrder: "9123" },
      people: ["Mike", "Ira"],
    });
  });

  it("an empty area is only its total", () => {
    expect(summarizeArea("colex", [], names, NOW)).toEqual({
      roleId: "colex",
      total: 0,
      rushToday: 0,
      overdue: 0,
      waiting: 0,
      inProgress: 0,
      sentBack: 0,
      oldest: null,
      people: [],
    });
  });

  it("names whoever took the card, else its people, else the team", () => {
    const cards = [
      card(1, {}, { teamName: "Team B", assigneeIds: [5, 6] }),
      card(2, {}, { teamName: "Team B", assigneeIds: [5, 6], claimedBy: { id: 7, name: "Ana Ruiz" } }),
      card(3, {}, { assigneeIds: [99, 6] }),
    ];
    expect(summarizeArea("installer", cards, names, NOW).people).toEqual(["Team B", "Ana", "Ira"]);
  });
});

describe("labels", () => {
  it("oldest card", () => {
    expect(oldestLabel({ days: 0, workOrder: "9123" })).toBe("Oldest: today · #9123");
    expect(oldestLabel({ days: 1, workOrder: "9123" })).toBe("Oldest: 1 day · #9123");
    expect(oldestLabel({ days: 3, workOrder: "9123" })).toBe("Oldest: 3 days · #9123");
  });

  it("people, five at most", () => {
    expect(peopleLabel(["Mike", "Ira"])).toBe("People: Mike, Ira");
    expect(peopleLabel(["A", "B", "C", "D", "E", "F", "G"])).toBe("People: A, B, C, D, E +2");
  });
});

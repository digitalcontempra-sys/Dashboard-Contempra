import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CardDTO } from "../../src/shared/types";
import { playChime } from "../../src/web/cards/chime";
import { makeCard } from "./cardFixtures";
import { managerUser, mockApi, staffUser } from "./mockApi";
import { renderApp } from "./render";

const audio = vi.hoisted(() => ({ ready: true, listeners: [] as (() => void)[] }));
vi.mock("../../src/web/cards/chime", () => ({
  playChime: vi.fn(),
  armChime: vi.fn(),
  isAudioReady: () => audio.ready,
  onAudioReady: (fn: () => void) => {
    audio.listeners.push(fn);
    return () => undefined;
  },
}));

beforeEach(() => vi.mocked(playChime).mockClear());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.title = "Contempra Dashboard";
});

function app(opts: { user?: object; cards?: CardDTO[]; summaries?: { newCount: number; soundOn?: boolean }[] } = {}) {
  const summaries = opts.summaries ?? [{ newCount: 0 }];
  let n = 0;
  return mockApi({
    "GET /api/auth/me": () => opts.user ?? staffUser,
    "GET /api/my-cards": () => opts.cards ?? [],
    "GET /api/task-cards": () => [],
    "GET /api/my-cards/summary": () => {
      const s = summaries[Math.min(n++, summaries.length - 1)];
      return { activeCount: s.newCount, soundOn: true, ...s };
    },
    "POST /api/cards/7/seen": () => ({ ok: true }),
    "PUT /api/me/sound": () => ({ ok: true }),
  });
}

describe("sound unlock", () => {
  afterEach(() => {
    audio.ready = true;
    audio.listeners = [];
  });

  it("asks for a tap until the browser allows sound, then rings for cards already waiting", async () => {
    audio.ready = false;
    app({ summaries: [{ newCount: 2 }] });
    renderApp("/my-cards");
    expect(await screen.findByText("Tap anywhere to turn on sound")).toBeInTheDocument();
    expect(playChime).not.toHaveBeenCalled();
    audio.ready = true;
    act(() => audio.listeners.forEach((fn) => fn()));
    expect(screen.queryByText("Tap anywhere to turn on sound")).toBeNull();
    expect(playChime).toHaveBeenCalledTimes(1);
  });

  it("does not ask when sound is off", async () => {
    audio.ready = false;
    app({ summaries: [{ newCount: 0, soundOn: false }] });
    renderApp("/my-cards");
    await screen.findByRole("heading", { name: "My Cards" });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("Tap anywhere to turn on sound")).toBeNull();
  });
});

describe("card alerts", () => {
  it("rings, shows a badge and changes the tab title when cards arrive", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    app({ summaries: [{ newCount: 0 }, { newCount: 2 }] });
    renderApp("/my-cards");
    await screen.findByRole("heading", { name: "My Cards" });
    expect(playChime).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    const badges = await screen.findAllByLabelText("2 new cards");
    expect(badges.length).toBeGreaterThan(0);
    expect(badges[0].className).toContain("animate-pulse-badge");
    expect(playChime).toHaveBeenCalledTimes(1);
    expect(document.title).toBe("(2) New cards · Contempra");
  });

  it("stays silent when sound is off", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    app({ summaries: [{ newCount: 0, soundOn: false }, { newCount: 1, soundOn: false }] });
    renderApp("/my-cards");
    await screen.findByRole("heading", { name: "My Cards" });
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    await screen.findAllByLabelText("1 new card");
    expect(playChime).not.toHaveBeenCalled();
  });

  it("polls for everyone, even with no production roles (anyone can receive task cards)", async () => {
    const { calls } = mockApi({
      "GET /api/auth/me": () => managerUser,
      "GET /api/my-cards": () => [],
      "GET /api/my-cards/summary": () => ({ newCount: 0, activeCount: 0, soundOn: true }),
    });
    renderApp("/my-cards");
    await screen.findByRole("heading", { name: "My Cards" });
    await new Promise((r) => setTimeout(r, 50));
    expect(calls.some((c) => c.url.pathname === "/api/my-cards/summary")).toBe(true);
  });

  it("the sound toggle saves the setting", async () => {
    const { calls } = app();
    renderApp("/my-cards");
    const toggle = (await screen.findAllByRole("button", { name: "Sound on" }))[0];
    await userEvent.click(toggle);
    expect(calls.find((c) => c.url.pathname === "/api/me/sound")?.body).toEqual({ on: false });
  });
});

describe("My Cards page", () => {
  const cards = [
    makeCard({ id: 1, workOrder: "1", roleId: "printer_roll", header: { ...makeCard().header, bucket: "upcoming", customer: "Coming Co" } }),
    makeCard({ id: 2, workOrder: "2", roleId: "designer", returned: { reason: "Wrong size", by: "Erin" }, header: { ...makeCard().header, customer: "Back Co" } }),
    makeCard({ id: 3, workOrder: "3", roleId: "printer_roll", header: { ...makeCard().header, bucket: "rush_today", customer: "Rush Co" } }),
    makeCard({ id: 4, workOrder: "4", roleId: "printer_roll", status: "waiting", isNew: false, header: { ...makeCard().header, customer: "Later Co" } }),
  ];
  const seb = { ...staffUser, roles: ["printer_roll", "designer"] };

  it("groups cards: Returned first, then by time, then Up next", async () => {
    app({ user: seb, cards });
    renderApp("/my-cards");
    const groups = await screen.findAllByRole("region");
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(["Returned", "Rush / Today", "Upcoming", "Up next"]);
    expect(within(groups[0]).getByText("Back Co")).toBeInTheDocument();
    expect(within(groups[3]).getByText("Later Co")).toBeInTheDocument();
  });

  it("filters by role when the user has several", async () => {
    app({ user: seb, cards });
    renderApp("/my-cards");
    const tabs = await screen.findByRole("tablist", { name: "Roles" });
    expect(within(tabs).getAllByRole("tab").map((t) => t.textContent)).toEqual(["All", "Designer", "Printer Roll"]);
    await userEvent.click(within(tabs).getByRole("tab", { name: "Designer" }));
    expect(screen.getByText("Back Co")).toBeInTheDocument();
    expect(screen.queryByText("Rush Co")).toBeNull();
  });

  it("opens a card", async () => {
    app({ cards: [makeCard()] });
    renderApp("/my-cards");
    await userEvent.click(await screen.findByRole("button", { name: /Laminate card, work order 91488/ }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("a tile you claimed says You're on it; others show the name", async () => {
    app({
      cards: [
        makeCard({ id: 1, workOrder: "1", claimedBy: { id: staffUser.id, name: "Ana Lopez" } }),
        makeCard({ id: 2, workOrder: "2", claimedBy: { id: 99, name: "Seb Bastian" } }),
      ],
    });
    renderApp("/my-cards");
    expect(await screen.findByText("You're on it")).toBeInTheDocument();
    expect(screen.getByText("Seb is working on it")).toBeInTheDocument();
    expect(screen.queryByText("Ana is working on it")).toBeNull();
  });

  it("says so when there is nothing", async () => {
    app();
    renderApp("/my-cards");
    expect(await screen.findByText("No cards right now.")).toBeInTheDocument();
  });

  it("only managers see the Production Board link", async () => {
    app();
    renderApp("/my-cards");
    await screen.findByRole("heading", { name: "My Cards" });
    expect(screen.queryAllByRole("link", { name: "Production Board" })).toHaveLength(0);
  });

  it("managers get the Production Board link", async () => {
    mockApi({
      "GET /api/auth/me": () => managerUser,
      "GET /api/my-cards": () => [],
      "GET /api/my-cards/summary": () => ({ newCount: 0, activeCount: 0, soundOn: true }),
    });
    renderApp("/my-cards");
    await screen.findByRole("heading", { name: "My Cards" });
    expect(screen.getAllByRole("link", { name: "Production Board" }).length).toBeGreaterThan(0);
  });
});

describe("card notices", () => {
  it("shows that a manager reassigned or took back my card until Got it", async () => {
    let notices = [
      { id: 1, workOrder: "91488", text: "#91488 was reassigned to Seb Ruiz", at: "2026-12-08T15:00:00Z" },
      { id: 2, workOrder: "91490", text: "#91490 was taken back by Meinrad", at: "2026-12-08T15:05:00Z" },
    ];
    const { calls } = mockApi({
      "GET /api/auth/me": () => staffUser,
      "GET /api/my-cards": () => [],
      "GET /api/task-cards": () => [],
      "GET /api/my-cards/summary": () => ({ newCount: notices.length, activeCount: 0, soundOn: true, notices }),
      "POST /api/card-notices/seen": () => {
        notices = [];
        return { ok: true };
      },
    });
    renderApp("/my-cards");
    const box = within(await screen.findByRole("region", { name: "Card changes" }));
    expect(box.getByText("#91488 was reassigned to Seb Ruiz")).toBeInTheDocument();
    expect(box.getByText("#91490 was taken back by Meinrad")).toBeInTheDocument();
    await userEvent.click(box.getByRole("button", { name: "Got it" }));
    expect(calls.some((c) => c.method === "POST" && c.url.pathname === "/api/card-notices/seen")).toBe(true);
    await vi.waitFor(() => expect(screen.queryByRole("region", { name: "Card changes" })).toBeNull());
  });
});

import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskCardDTO } from "../../src/shared/types";
import { playChime } from "../../src/web/cards/chime";
import { makeCard } from "./cardFixtures";
import { managerUser, mockApi, staffUser } from "./mockApi";
import { renderApp } from "./render";

vi.mock("../../src/web/cards/chime", () => ({ playChime: vi.fn(), armChime: vi.fn(), isAudioReady: () => true, onAudioReady: () => () => undefined }));
beforeEach(() => vi.mocked(playChime).mockClear());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const task = (over: Partial<TaskCardDTO> = {}): TaskCardDTO => ({
  id: 3,
  from: { id: 9, name: "Seb Bastian" },
  to: { id: staffUser.id, name: staffUser.fullName },
  note: "Call the vendor about the banner stand",
  editedAt: null,
  repeatLabel: null,
  overdue: false,
  due: { kind: "today" },
  bucket: "rush_today",
  status: "open",
  createdAt: "2026-11-10T15:00:00Z",
  doneAt: null,
  isNew: true,
  workOrder: null,
  ...over,
});

type H = (u: URL, init?: RequestInit) => unknown;
function app(extra: Record<string, H> = {}, user: object = staffUser) {
  return mockApi({
    "GET /api/auth/me": () => user,
    "GET /api/my-cards": () => [makeCard({ id: 1, workOrder: "1", roleId: "printer_roll", header: { ...makeCard().header, customer: "Docket Co" } })],
    "GET /api/my-cards/summary": () => ({ newCount: 0, activeCount: 0, soundOn: true, newTasks: 0, doneTasks: 0 }),
    "GET /api/task-cards": (u) => (u.searchParams.get("box") === "sent" ? [] : [task()]),
    "GET /api/assignees": () => [
      { id: 5, fullName: "Erin Lee", roles: ["printer_roll"] },
      { id: staffUser.id, fullName: staffUser.fullName, roles: [] },
    ],
    ...extra,
  });
}

describe("New Task Card", () => {
  it("needs a person and a note, then sends", async () => {
    const { calls } = app({ "POST /api/task-cards": () => task({ id: 4 }) });
    renderApp("/my-cards");
    await userEvent.click(await screen.findByRole("button", { name: "New Task Card" }));
    const dialog = screen.getByRole("dialog", { name: "New Task Card" });
    const send = within(dialog).getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText("To"), "eri");
    expect(within(dialog).queryByRole("option", { name: staffUser.fullName })).toBeNull();
    await userEvent.click(within(dialog).getByRole("option", { name: "Erin Lee" }));
    await userEvent.type(within(dialog).getByLabelText("Note"), "Call the vendor");
    await userEvent.click(within(dialog).getByRole("radio", { name: "Today" }));
    expect(send).toBeEnabled();
    await userEvent.click(send);
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.pathname === "/api/task-cards")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.url.pathname === "/api/task-cards")!.body).toEqual({
      toUserId: 5,
      note: "Call the vendor",
      due: { kind: "today" },
    });
    expect(await screen.findByText("Task sent to Erin")).toBeInTheDocument();
  });

  it("When: Low Priority, Priority (the default), Rush, Today or a date; no No date", async () => {
    app();
    renderApp("/my-cards");
    await userEvent.click(await screen.findByRole("button", { name: "New Task Card" }));
    const dialog = screen.getByRole("dialog", { name: "New Task Card" });
    expect(within(dialog).getAllByRole("radio").filter((r) => (r as HTMLInputElement).name === "task-when").map((r) => r.getAttribute("aria-label") ?? r.closest("label")?.textContent)).toEqual([
      "Low Priority",
      "Priority",
      "Rush",
      "Today",
      "Date",
    ]);
    expect(within(dialog).getByRole("radio", { name: "Priority" })).toBeChecked();
    expect(within(dialog).queryByRole("radio", { name: "No date" })).toBeNull();
  });

  it("goes to several people at once: one copy each", async () => {
    const { calls } = app({ "POST /api/task-cards": () => [task({ id: 4 }), task({ id: 5 })] });
    renderApp("/my-cards");
    await userEvent.click(await screen.findByRole("button", { name: "New Task Card" }));
    const dialog = screen.getByRole("dialog", { name: "New Task Card" });
    await userEvent.click(within(dialog).getByRole("option", { name: "Erin Lee" }));
    await userEvent.click(within(dialog).getByRole("option", { name: `Me (${staffUser.fullName})` }));
    const chips = within(dialog).getByRole("list", { name: "Recipients" });
    expect(within(chips).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Erin Lee", `Me (${staffUser.fullName})`]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Remove Erin Lee" }));
    await userEvent.click(within(dialog).getByRole("option", { name: "Erin Lee" }));
    await userEvent.type(within(dialog).getByLabelText("Note"), "Team meeting at 3");
    await userEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.pathname === "/api/task-cards")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.url.pathname === "/api/task-cards")!.body).toEqual({
      toUserIds: [staffUser.id, 5],
      note: "Team meeting at 3",
      due: { kind: "priority" },
    });
    expect(await screen.findByText("Task sent to 2 people")).toBeInTheDocument();
  });

  it("I can write a note to myself: Me comes first, the button says Save", async () => {
    const { calls } = app({ "POST /api/task-cards": () => task({ id: 4, from: { id: staffUser.id, name: staffUser.fullName } }) });
    renderApp("/my-cards");
    await userEvent.click(await screen.findByRole("button", { name: "New Task Card" }));
    const dialog = screen.getByRole("dialog", { name: "New Task Card" });
    const options = within(dialog).getAllByRole("option");
    expect(options[0]).toHaveTextContent(`Me (${staffUser.fullName})`);
    expect(options.filter((o) => o.textContent === staffUser.fullName)).toHaveLength(0);
    await userEvent.click(options[0]);
    await userEvent.type(within(dialog).getByLabelText("Note"), "Buy tape");
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.find((c) => c.method === "POST" && c.url.pathname === "/api/task-cards")?.body).toMatchObject({ toUserId: staffUser.id }));
    expect(await screen.findByText("Note saved")).toBeInTheDocument();
  });

  it("managers also have it on the Main Dashboard", async () => {
    mockApi({
      "GET /api/auth/me": () => managerUser,
      "GET /api/dockets": () => ({ items: [], total: 0, page: 1, pageSize: 50, counts: { rush_today: 0, upcoming: 0, new_orders: 0, no_due_date: 0, daily_complete: 0 } }),
      "GET /api/my-cards/summary": () => ({ newCount: 0, activeCount: 0, soundOn: true }),
    });
    renderApp("/dashboard");
    expect(await screen.findByRole("button", { name: "New Task Card" })).toBeInTheDocument();
  });
});

describe("Task cards in My Cards", () => {
  it("Upcoming lists dated tasks, then Priority, then Low Priority, each with its tag", async () => {
    app({
      "GET /api/task-cards": (u: URL) =>
        u.searchParams.get("box") === "sent"
          ? []
          : [
              task({ id: 11, note: "Low one", due: { kind: "low_priority" }, bucket: "upcoming" }),
              task({ id: 12, note: "Dated one", due: { kind: "date", date: "2099-01-05" }, bucket: "upcoming" }),
              task({ id: 13, note: "Priority one", due: { kind: "priority" }, bucket: "upcoming" }),
            ],
    });
    renderApp("/my-cards");
    await screen.findByText("Low one");
    const tiles = screen.getAllByRole("button", { name: /Task from Seb/ });
    expect(tiles.map((t) => t.textContent?.match(/(Low|Dated|Priority) one/)?.[0])).toEqual(["Dated one", "Priority one", "Low one"]);
    expect(within(tiles[1]).getByText("Priority")).toBeInTheDocument();
    expect(within(tiles[2]).getByText("Low Priority")).toBeInTheDocument();
  });

  it("the filter separates docket cards and task cards", async () => {
    app();
    renderApp("/my-cards");
    expect(await screen.findByText("Call the vendor about the banner stand")).toBeInTheDocument();
    expect(screen.getByText("Docket Co")).toBeInTheDocument();
    const filter = screen.getByRole("tablist", { name: "Show" });
    expect(within(filter).getAllByRole("tab").map((t) => t.textContent)).toEqual(["All", "Docket cards", "Task cards", "Scheduled", "Sent by me", "History"]);
    await userEvent.click(within(filter).getByRole("tab", { name: "Task cards" }));
    expect(screen.queryByText("Docket Co")).toBeNull();
    expect(screen.getByRole("button", { name: /Task from Seb/ })).toBeInTheDocument();
    await userEvent.click(within(filter).getByRole("tab", { name: "Docket cards" }));
    expect(screen.queryByText("Call the vendor about the banner stand")).toBeNull();
  });

  it("opening a task marks it seen; Done completes it", async () => {
    const { calls } = app({
      "POST /api/task-cards/3/seen": () => ({ ok: true }),
      "POST /api/task-cards/3/done": () => ({ ok: true }),
    });
    renderApp("/my-cards");
    await userEvent.click(await screen.findByRole("button", { name: /Task from Seb/ }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Call the vendor about the banner stand")).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.url.pathname === "/api/task-cards/3/seen")).toBe(true));
    await userEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(calls.some((c) => c.url.pathname === "/api/task-cards/3/done")).toBe(true));
  });

  it("Sent by me shows status and lets you delete open ones", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const sent = [
      task({ id: 7, to: { id: 5, name: "Erin Lee" }, status: "done", doneAt: "2026-11-10T21:40:00Z", note: "Order vinyl" }),
      task({ id: 8, to: { id: 5, name: "Erin Lee" }, note: "Check the plotter" }),
    ];
    const { calls } = app({
      "GET /api/task-cards": (u) => (u.searchParams.get("box") === "sent" ? sent : []),
      "POST /api/task-cards/sent/seen": () => ({ ok: true }),
      "DELETE /api/task-cards/8": () => ({ ok: true }),
    });
    renderApp("/my-cards");
    await userEvent.click(await screen.findByRole("tab", { name: "Sent by me" }));
    expect(await screen.findByText("Done ✓ · Erin · Nov 10, 3:40 PM")).toBeInTheDocument();
    expect(screen.getByText("Open")).toBeInTheDocument();
    await waitFor(() => expect(calls.some((c) => c.url.pathname === "/api/task-cards/sent/seen")).toBe(true));
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.url.pathname === "/api/task-cards/8")).toBe(true));
  });
});

describe("editing a task card", () => {
  const me = { id: staffUser.id, name: staffUser.fullName };

  it("an open task I sent: Edit in Sent by me opens the filled form and saves", async () => {
    const sent = [task({ id: 8, from: me, to: { id: 5, name: "Erin Lee" }, note: "Check the plotter", isNew: false })];
    const { calls } = app({
      "GET /api/task-cards": (u) => (u.searchParams.get("box") === "sent" ? sent : []),
      "POST /api/task-cards/sent/seen": () => ({ ok: true }),
      "PUT /api/task-cards/8": () => ({ ...sent[0], note: "Check the plotter head" }),
    });
    renderApp("/my-cards");
    await userEvent.click(await screen.findByRole("tab", { name: "Sent by me" }));
    await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const form = screen.getByRole("dialog", { name: "Edit Task Card" });
    expect(within(form).getByText("Erin Lee")).toBeInTheDocument();
    expect(within(form).queryByRole("button", { name: "Change" })).toBeNull();
    expect(within(form).getByRole("radio", { name: "Today" })).toBeChecked();
    await userEvent.type(within(form).getByLabelText("Note"), " head");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.url.pathname === "/api/task-cards/8")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")!.body).toEqual({ note: "Check the plotter head", dueKind: "today", dueDate: null });
  });

  it("a note to self has Edit in its view; a task from someone else does not", async () => {
    app({
      "GET /api/task-cards": (u) =>
        u.searchParams.get("box") === "sent" ? [] : [task({ id: 3, from: me, isNew: false, note: "Buy tape", editedAt: "2026-11-11T15:00:00Z" }), task({ id: 4 })],
      "POST /api/task-cards/3/seen": () => ({ ok: true }),
      "POST /api/task-cards/4/seen": () => ({ ok: true }),
    });
    renderApp("/my-cards");
    const mine = await screen.findByRole("button", { name: /Note to self: Buy tape/ });
    expect(within(mine).getByText("Edited")).toBeInTheDocument();
    await userEvent.click(mine);
    let view = screen.getByRole("dialog", { name: "Note to self" });
    expect(within(view).getByText("Edited")).toBeInTheDocument();
    await userEvent.click(within(view).getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("dialog", { name: "Edit Task Card" })).toBeInTheDocument();
    await userEvent.click(within(screen.getByRole("dialog", { name: "Edit Task Card" })).getByRole("button", { name: "Cancel" }));
    await userEvent.click(within(view).getByRole("button", { name: "Close" }));

    await userEvent.click(screen.getByRole("button", { name: /Task from Seb/ }));
    view = screen.getByRole("dialog", { name: "Task from Seb Bastian" });
    expect(within(view).queryByRole("button", { name: "Edit" })).toBeNull();
  });
});

describe("notes to self and History", () => {
  const me = { id: staffUser.id, name: staffUser.fullName };

  it("a note to self looks personal and can be deleted", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const { calls } = app({
      "GET /api/task-cards": (u) => (u.searchParams.get("box") === "sent" ? [] : [task({ from: me, isNew: false, note: "Buy tape" })]),
      "POST /api/task-cards/3/seen": () => ({ ok: true }),
      "DELETE /api/task-cards/3": () => ({ ok: true }),
    });
    renderApp("/my-cards");
    const tile = await screen.findByRole("button", { name: /Note to self: Buy tape/ });
    expect(within(tile).getByText("Note to self")).toBeInTheDocument();
    expect(within(tile).queryByText(/From/)).toBeNull();
    await userEvent.click(tile);
    const dialog = screen.getByRole("dialog", { name: "Note to self" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.url.pathname === "/api/task-cards/3")).toBe(true));
  });

  it("History lists finished tasks, labelled by who sent them, with Show more", async () => {
    const page1 = {
      items: [
        task({ id: 11, status: "done", doneAt: "2026-11-22T16:00:00Z", note: "Got from Seb" }),
        task({ id: 12, status: "done", doneAt: "2026-11-21T16:00:00Z", from: me, to: { id: 5, name: "Erin Lee" }, note: "Sent to Erin" }),
        task({ id: 13, status: "done", doneAt: "2026-11-20T16:00:00Z", from: me, to: me, note: "Mine" }),
      ],
      hasMore: true,
    };
    const page2 = { items: [task({ id: 14, status: "done", doneAt: "2026-11-01T16:00:00Z", note: "Old one" })], hasMore: false };
    const { calls } = app({
      "GET /api/task-cards": (u) =>
        u.searchParams.get("box") === "history" ? (u.searchParams.get("page") === "2" ? page2 : page1) : [],
    });
    renderApp("/my-cards");
    await userEvent.click(await screen.findByRole("tab", { name: "History" }));
    const list = await screen.findByRole("list", { name: "Task history" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^Sent by Seb BastianGot from Seb.*Done ✓ · Nov 22, 10:00 AM/),
      expect.stringMatching(/^Sent by me.*To Erin Lee.*Sent to Erin/),
      expect.stringMatching(/^Note to self.*Mine/),
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await within(list).findByText("Old one")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
    expect(calls.some((c) => c.url.searchParams.get("box") === "history" && c.url.searchParams.get("page") === "2")).toBe(true);
  });

  it("History says so when nothing is finished yet", async () => {
    app({ "GET /api/task-cards": (u) => (u.searchParams.get("box") === "history" ? { items: [], hasMore: false } : []) });
    renderApp("/my-cards");
    await userEvent.click(await screen.findByRole("tab", { name: "History" }));
    expect(await screen.findByText("No finished task cards yet.")).toBeInTheDocument();
  });
});

describe("task alerts", () => {
  it("a finished task you sent raises the badge without the chime", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const summaries = [
      { newCount: 0, doneTasks: 1 },
      { newCount: 1, doneTasks: 1 },
    ];
    let n = 0;
    app({ "GET /api/my-cards/summary": () => ({ activeCount: 0, soundOn: true, newTasks: 0, ...summaries[Math.min(n++, 1)] }) });
    renderApp("/my-cards");
    expect((await screen.findAllByLabelText("1 new card")).length).toBeGreaterThan(0);
    expect(playChime).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    expect((await screen.findAllByLabelText("2 new cards")).length).toBeGreaterThan(0);
    expect(playChime).toHaveBeenCalledTimes(1);
  });
});

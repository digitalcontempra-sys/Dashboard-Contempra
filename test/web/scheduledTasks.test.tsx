import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { todayInBusinessTz } from "../../src/shared/rules";
import type {
  ScheduledTaskDTO,
  ScheduleHistoryPage,
  TaskCardDTO,
} from "../../src/shared/types";
import { adminUser, mockApi, staffUser } from "./mockApi";
import { renderApp } from "./render";

vi.mock("../../src/web/cards/chime", () => ({
  playChime: vi.fn(),
  armChime: vi.fn(),
  isAudioReady: () => true,
  onAudioReady: () => () => undefined,
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const task = (over: Partial<TaskCardDTO> = {}): TaskCardDTO => ({
  id: 3,
  from: { id: 9, name: "Seb Bastian" },
  to: { id: staffUser.id, name: staffUser.fullName },
  note: "Shake the white ink",
  editedAt: null,
  due: { kind: "date", date: "2026-12-14" },
  bucket: "rush_today",
  status: "open",
  createdAt: "2026-12-14T13:00:00Z",
  doneAt: null,
  isNew: false,
  workOrder: null,
  repeatLabel: "Every weekday",
  overdue: false,
  ...over,
});

const schedule = (over: Partial<ScheduledTaskDTO> = {}): ScheduledTaskDTO => ({
  id: 7,
  note: "Sweep the shop",
  repeat: "weekly",
  label: "Every Monday",
  startsOn: "2026-12-14",
  endsOn: "2026-12-31",
  time: "07:00",
  to: [{ id: 5, name: "Erin Lee" }],
  createdBy: { id: staffUser.id, name: staffUser.fullName },
  paused: false,
  next: "2026-12-21",
  ...over,
});

type H = (u: URL, init?: RequestInit) => unknown;
function app(extra: Record<string, H> = {}, user: object = staffUser) {
  return mockApi({
    "GET /api/auth/me": () => user,
    "GET /api/my-cards": () => [],
    "GET /api/my-cards/summary": () => ({
      newCount: 0,
      activeCount: 0,
      soundOn: true,
      newTasks: 0,
      doneTasks: 0,
    }),
    "GET /api/task-cards": () => [task()],
    "GET /api/assignees": () => [
      { id: 5, fullName: "Erin Lee", roles: [] },
      { id: 6, fullName: "Finn Ross", roles: [] },
      { id: staffUser.id, fullName: staffUser.fullName, roles: [] },
    ],
    "GET /api/scheduled-tasks": () => [schedule()],
    ...extra,
  });
}

describe("New Task Card: Repeat", () => {
  it("a repeating card has Starts, Ends, Time and several people, and is sent as a schedule", async () => {
    const { calls } = app({ "POST /api/scheduled-tasks": () => schedule() });
    renderApp("/my-cards");
    await userEvent.click(
      await screen.findByRole("button", { name: "New Task Card" }),
    );
    const dialog = screen.getByRole("dialog", { name: "New Task Card" });
    const repeat = within(dialog).getByRole("radiogroup", { name: "Repeat" });
    expect(
      within(repeat)
        .getAllByRole("radio")
        .map((r) => r.closest("label")!.textContent),
    ).toEqual(["Never", "Every weekday", "Weekly", "Monthly"]);
    expect(within(dialog).queryByLabelText("Starts")).toBeNull();

    await userEvent.click(
      within(repeat).getByRole("radio", { name: "Weekly" }),
    );
    expect(
      within(dialog).queryByRole("radiogroup", { name: "When" }),
    ).toBeNull();
    expect(within(dialog).getByLabelText("Starts")).toHaveValue(
      todayInBusinessTz(new Date()),
    );
    expect(within(dialog).getByLabelText("Time")).toHaveValue("07:00");
    expect(within(dialog).getByLabelText("Ends")).toHaveValue("");
    await userEvent.clear(within(dialog).getByLabelText("Starts"));
    await userEvent.type(within(dialog).getByLabelText("Starts"), "2026-12-14");
    expect(within(dialog).getByText("Every Monday")).toBeInTheDocument();

    await userEvent.click(
      within(dialog).getByRole("option", { name: "Erin Lee" }),
    );
    await userEvent.click(
      within(dialog).getByRole("option", {
        name: `Me (${staffUser.fullName})`,
      }),
    );
    expect(
      within(dialog).queryByRole("option", { name: "Erin Lee" }),
    ).toBeNull();
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: `Remove ${staffUser.fullName}`,
      }),
    );
    await userEvent.click(
      within(dialog).getByRole("option", { name: "Finn Ross" }),
    );
    await userEvent.type(
      within(dialog).getByLabelText("Note"),
      "Sweep the shop",
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Schedule" }),
    );

    await waitFor(() =>
      expect(
        calls.find(
          (c) =>
            c.method === "POST" && c.url.pathname === "/api/scheduled-tasks",
        ),
      ).toBeTruthy(),
    );
    expect(
      calls.find(
        (c) => c.method === "POST" && c.url.pathname === "/api/scheduled-tasks",
      )!.body,
    ).toEqual({
      note: "Sweep the shop",
      toUserIds: [5, 6],
      repeat: "weekly",
      startsOn: "2026-12-14",
      endsOn: null,
      time: "07:00",
    });
    expect(
      calls.some(
        (c) => c.method === "POST" && c.url.pathname === "/api/task-cards",
      ),
    ).toBe(false);
    expect(await screen.findByRole("status")).toHaveTextContent("Task scheduled");
  });
});

describe("Scheduled cards on My Cards", () => {
  it("show what repeats; an overdue one blinks slowly and says since when; no Edit or Delete", async () => {
    app({
      "GET /api/task-cards": () => [
        task({
          id: 3,
          overdue: true,
          from: { id: staffUser.id, name: staffUser.fullName },
        }),
        task({ id: 4, note: "Fresh one" }),
      ],
      "POST /api/task-cards/3/seen": () => ({ ok: true }),
    });
    renderApp("/my-cards");
    const overdue = await screen.findByRole("button", {
      name: /Shake the white ink/,
    });
    expect(overdue).toHaveClass("animate-blink-slow");
    expect(
      within(overdue).getByText("Overdue · Mon Dec 14"),
    ).toBeInTheDocument();
    expect(
      within(overdue).getByText("Repeats · Every weekday"),
    ).toBeInTheDocument();
    const fresh = screen.getByRole("button", { name: /Fresh one/ });
    expect(fresh).not.toHaveClass("animate-blink-slow");
    await userEvent.click(overdue);
    const view = await screen.findByRole("dialog");
    expect(
      within(view).getByText("Repeats · Every weekday"),
    ).toBeInTheDocument();
    expect(within(view).queryByRole("button", { name: "Edit" })).toBeNull();
    expect(within(view).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(
      within(view).getByRole("button", { name: "Done" }),
    ).toBeInTheDocument();
  });
});

describe("My Cards → Scheduled", () => {
  const history: ScheduleHistoryPage = {
    items: [
      {
        id: 11,
        date: "2026-12-14",
        to: { id: 5, name: "Erin Lee" },
        status: "done",
        doneAt: "2026-12-14T15:40:00Z",
        overdue: false,
      },
      {
        id: 10,
        date: "2026-12-07",
        to: { id: 5, name: "Erin Lee" },
        status: "open",
        doneAt: null,
        overdue: true,
      },
    ],
    hasMore: true,
  };

  it("lists my schedules with their next day", async () => {
    app({
      "GET /api/scheduled-tasks": () => [
        schedule(),
        schedule({ id: 8, note: "Order ink", paused: true, next: null }),
      ],
    });
    renderApp("/my-cards?show=scheduled");
    const row = await screen.findByRole("button", { name: /Sweep the shop/ });
    expect(row).toHaveTextContent("Every Monday · 7:00 AM");
    expect(row).toHaveTextContent("To Erin Lee");
    expect(row).toHaveTextContent("Starts Mon Dec 14 · Ends Thu Dec 31");
    expect(row).toHaveTextContent("Next: Mon Dec 21");
    expect(screen.getByRole("button", { name: /Order ink/ })).toHaveTextContent(
      "Paused",
    );
  });

  it("opening one shows Edit, Pause, Delete and its history", async () => {
    const { calls } = app({
      "GET /api/scheduled-tasks/7/history": (u) =>
        u.searchParams.get("page") === "2"
          ? { items: [], hasMore: false }
          : history,
      "POST /api/scheduled-tasks/7/pause": () =>
        schedule({ paused: true, next: null }),
    });
    renderApp("/my-cards?show=scheduled");
    await userEvent.click(
      await screen.findByRole("button", { name: /Sweep the shop/ }),
    );
    const view = await screen.findByRole("dialog", { name: "Scheduled task" });
    const lines = await within(view).findAllByRole("listitem");
    expect(lines.map((l) => l.textContent)).toEqual([
      "Mon Dec 14 · Erin · Done Mon 9:40 AM",
      "Mon Dec 7 · Erin · Open",
    ]);
    expect(within(lines[1]).getByText("Open")).toHaveClass("text-danger");
    await userEvent.click(
      within(view).getByRole("button", { name: "Show more" }),
    );
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.url.pathname === "/api/scheduled-tasks/7/history" &&
            c.url.searchParams.get("page") === "2",
        ),
      ).toBe(true),
    );
    expect(
      within(view).getByRole("button", { name: "Edit" }),
    ).toBeInTheDocument();
    expect(
      within(view).getByRole("button", { name: "Delete" }),
    ).toBeInTheDocument();
    await userEvent.click(within(view).getByRole("button", { name: "Pause" }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.method === "POST" &&
            c.url.pathname === "/api/scheduled-tasks/7/pause",
        ),
      ).toBe(true),
    );
  });

  it("Edit opens the form with the schedule and saves it", async () => {
    const { calls } = app({
      "GET /api/scheduled-tasks/7/history": () => ({
        items: [],
        hasMore: false,
      }),
      "PUT /api/scheduled-tasks/7": () => schedule({ note: "Sweep twice" }),
    });
    renderApp("/my-cards?show=scheduled");
    await userEvent.click(
      await screen.findByRole("button", { name: /Sweep the shop/ }),
    );
    await userEvent.click(
      within(
        await screen.findByRole("dialog", { name: "Scheduled task" }),
      ).getByRole("button", { name: "Edit" }),
    );
    const form = await screen.findByRole("dialog", {
      name: "Edit Scheduled Task",
    });
    expect(within(form).getByLabelText("Ends")).toHaveValue("2026-12-31");
    expect(within(form).queryByRole("radio", { name: "Never" })).toBeNull();
    await userEvent.clear(within(form).getByLabelText("Note"));
    await userEvent.type(within(form).getByLabelText("Note"), "Sweep twice");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(
        calls.find(
          (c) =>
            c.method === "PUT" && c.url.pathname === "/api/scheduled-tasks/7",
        )?.body,
      ).toEqual({
        note: "Sweep twice",
        toUserIds: [5],
        repeat: "weekly",
        startsOn: "2026-12-14",
        endsOn: "2026-12-31",
        time: "07:00",
      }),
    );
  });

  it("an admin sees who made each schedule", async () => {
    app(
      {
        "GET /api/scheduled-tasks": () => [
          schedule({ createdBy: { id: 42, name: "Jeff Smith" } }),
        ],
      },
      adminUser,
    );
    renderApp("/my-cards?show=scheduled");
    expect(
      await screen.findByRole("button", { name: /Sweep the shop/ }),
    ).toHaveTextContent("By Jeff Smith");
  });
});

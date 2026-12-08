import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BoardDTO, CardDTO, CardEventDTO } from "../../src/shared/types";
import { AppRoutes } from "../../src/web/App";
import { DocketDetail } from "../../src/web/components/DocketDetail";
import { Providers } from "../../src/web/providers";
import { makeCard } from "./cardFixtures";
import { adminUser, managerUser, mockApi, staffUser } from "./mockApi";
import { renderApp } from "./render";

afterEach(() => vi.unstubAllGlobals());

const board = (over: Partial<BoardDTO> = {}): BoardDTO => ({
  columns: [
    { roleId: "designer", area: "Design", cards: [] },
    {
      roleId: "laminate_roll",
      area: "Laminate",
      cards: [
        { ...makeCard({ id: 1, workOrder: "1" }), noMembers: false },
        { ...makeCard({ id: 2, workOrder: "2", roleId: "laminate_roll" }), noMembers: true },
      ],
    },
  ],
  productionColumnsReady: true,
  productionColumnsSetUp: true,
  ...over,
});
const base = {
  "GET /api/my-cards/summary": () => ({ newCount: 0, activeCount: 0, soundOn: true }),
  "GET /api/assignees": () => [{ id: 5, fullName: "Erin Lee", roles: ["printer_roll"] }],
};

const far = (dueIso: string | null, bucket: "rush_today" | "upcoming" | "no_due_date") => ({ ...makeCard().header, dueIso, bucket });

function Where() {
  const l = useLocation();
  return <output data-testid="where">{l.pathname + l.search}</output>;
}
function renderBoard(path = "/production") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Providers>
        <AppRoutes />
        <Where />
      </Providers>
    </MemoryRouter>,
  );
}
const where = () => screen.getByTestId("where").textContent;
const manager = (over: Partial<BoardDTO> = {}) =>
  mockApi({ ...base, "GET /api/auth/me": () => managerUser, "GET /api/production-board": () => board(over) });
const areaGrid = () => screen.getByRole("list", { name: "Areas" });
const menu = () => screen.getByRole("region", { name: "Areas · Open board" });

describe("Production Board: All areas", () => {
  it("shows one summary card per area, General last, with only the parts that are not zero", async () => {
    manager({
      columns: [
        { roleId: "designer", area: "Design", cards: [] },
        {
          roleId: "laminate_roll",
          area: "Laminate",
          cards: [
            {
              ...makeCard({ id: 1, workOrder: "9123", header: far("2000-01-01", "rush_today"), activatedAt: "2000-01-01T12:00:00Z", assigneeIds: [5] }),
              noMembers: false,
            },
            { ...makeCard({ id: 2, workOrder: "9124", header: far(null, "rush_today"), claimedBy: { id: 6, name: "Mike Stone" } }), noMembers: false },
          ],
        },
        { roleId: "general", area: "General", cards: [] },
      ],
    });
    renderBoard();
    const lam = await screen.findByRole("button", { name: "Open Laminate: 2 cards" });
    expect(within(lam).getByText("1 Rush/Today")).toBeInTheDocument();
    expect(within(lam).getByText("1 Overdue")).toBeInTheDocument();
    expect(within(lam).getByText("1 waiting to start · 1 in progress")).toBeInTheDocument();
    expect(within(lam).getByText(/^Oldest: \d+ days · #9123$/)).toBeInTheDocument();
    expect(within(lam).getByText("People: Erin, Mike")).toBeInTheDocument();
    expect(within(lam).queryByText(/sent back/)).toBeNull();
    const design = screen.getByRole("button", { name: "Open Design: 0 cards" });
    expect(within(design).queryByText(/waiting|Oldest|People|Rush/)).toBeNull();
    // Every area in order, General last.
    const names = within(areaGrid())
      .getAllByRole("button")
      .map((b) => b.getAttribute("data-area"));
    expect(names[0]).toBe("designer");
    expect(names.at(-1)).toBe("general");
    expect(names).toHaveLength(12);
  });

  it("asks for the whole board and never scrolls sideways", async () => {
    const { calls } = manager();
    renderBoard("/production?area=laminate_roll");
    await screen.findByRole("heading", { name: "Laminate (2)" });
    const boards = calls.filter((c) => c.url.pathname === "/api/production-board");
    expect(boards.length).toBeGreaterThan(0);
    expect(boards.every((c) => !c.url.searchParams.has("area"))).toBe(true);
    expect(screen.queryByRole("scrollbar")).toBeNull();
  });

  it("filters by person on the server", async () => {
    const { calls } = manager();
    renderBoard();
    await screen.findByRole("button", { name: "Open Laminate: 2 cards" });
    await userEvent.selectOptions(screen.getByLabelText("Person"), "5");
    await waitFor(() =>
      expect(calls.some((c) => c.url.pathname === "/api/production-board" && c.url.searchParams.get("user") === "5")).toBe(true),
    );
  });

  it("search changes the counts, in the cards and in the menu", async () => {
    manager({
      columns: [
        {
          roleId: "laminate_roll",
          area: "Laminate",
          cards: [
            { ...makeCard({ id: 1, workOrder: "91480" }), noMembers: false },
            { ...makeCard({ id: 2, workOrder: "91290", header: { ...makeCard().header, customer: "Central Display" } }), noMembers: false },
            { ...makeCard({ id: 3, workOrder: "91300", teamName: "Team A", assigneeIds: [5] }), noMembers: false },
          ],
        },
      ],
    });
    renderBoard();
    await screen.findByRole("button", { name: "Open Laminate: 3 cards" });
    const search = screen.getByRole("searchbox", { name: "Search" });
    await userEvent.type(search, "central");
    expect(screen.getByRole("button", { name: "Open Laminate: 1 card" })).toBeInTheDocument();
    expect(within(menu()).getByRole("button", { name: "Laminate 1" })).toBeInTheDocument();
    // A crew's card is found by the crew's name too.
    await userEvent.clear(search);
    await userEvent.type(search, "team a");
    expect(screen.getByRole("button", { name: "Open Laminate: 1 card" })).toBeInTheDocument();
  });

  it("shows a skeleton while the board loads", async () => {
    mockApi({ ...base, "GET /api/auth/me": () => managerUser, "GET /api/production-board": () => new Promise(() => undefined) });
    renderBoard();
    expect(await screen.findByLabelText("Loading the board")).toHaveAttribute("aria-busy", "true");
  });

  it("the areas menu is folded on a phone until opened, remembered apart from the Main Dashboard", async () => {
    localStorage.removeItem("production.areasOpen");
    localStorage.removeItem("dashboard.areasOpen");
    manager();
    renderBoard();
    const toggle = await screen.findByRole("button", { name: "Areas · Open board", expanded: false });
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(localStorage.getItem("production.areasOpen")).toBe("1");
    expect(localStorage.getItem("dashboard.areasOpen")).toBeNull();
    localStorage.removeItem("production.areasOpen");
  });

  it("tells the admin when the sheet columns are not set up", async () => {
    mockApi({ ...base, "GET /api/auth/me": () => adminUser, "GET /api/production-board": () => board({ productionColumnsReady: false }) });
    renderApp("/production");
    expect(await screen.findByText("Production columns are not set up in the Google Sheet yet.")).toBeInTheDocument();
  });

  it("is not open to Staff", async () => {
    mockApi({ ...base, "GET /api/auth/me": () => staffUser, "GET /api/my-cards": () => [] });
    renderApp("/production");
    expect(await screen.findByRole("heading", { name: "My Cards" })).toBeInTheDocument();
  });
});

describe("Production Board: one area", () => {
  it("a summary card picks the area: the URL, the Area dropdown and the menu follow", async () => {
    manager();
    renderBoard();
    await userEvent.click(await screen.findByRole("button", { name: "Open Laminate: 2 cards" }));
    expect(where()).toBe("/production?area=laminate_roll");
    expect(screen.getByLabelText("Area")).toHaveValue("laminate_roll");
    expect(within(menu()).getByRole("button", { name: "Laminate 2" })).toHaveAttribute("aria-pressed", "true");
    expect(within(menu()).getByRole("button", { name: "All areas 2" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("heading", { name: "Laminate (2)" })).toBeInTheDocument();
    expect(screen.getByText("#1")).toBeInTheDocument();
    expect(screen.getByText("No one has this role")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Areas" })).toBeNull();
  });

  it("the link from the Main Dashboard lands on that area; All areas goes back", async () => {
    manager();
    renderBoard("/production?area=laminate_roll");
    expect(await screen.findByRole("heading", { name: "Laminate (2)" })).toBeInTheDocument();
    expect(screen.getByLabelText("Area")).toHaveValue("laminate_roll");
    await userEvent.click(within(menu()).getByRole("button", { name: "All areas 2" }));
    expect(where()).toBe("/production");
    expect(screen.getByLabelText("Area")).toHaveValue("");
    expect(await screen.findByRole("list", { name: "Areas" })).toBeInTheDocument();
  });

  it("the Area dropdown and the menu pick an area too, General included", async () => {
    manager();
    renderBoard();
    await screen.findByRole("button", { name: "Open Laminate: 2 cards" });
    await userEvent.selectOptions(screen.getByLabelText("Area"), "general");
    expect(where()).toBe("/production?area=general");
    expect(screen.getByText("No active cards in General.")).toBeInTheDocument();
    await userEvent.click(within(menu()).getByRole("button", { name: "Design 0" }));
    expect(where()).toBe("/production?area=designer");
    expect(screen.getByLabelText("Area")).toHaveValue("designer");
  });

  it("orders the cards: Rush / Today, Overdue, nearest due date, undated last", async () => {
    const c = (id: number, header: ReturnType<typeof far>) => ({ ...makeCard({ id, workOrder: String(id), roleId: "printer_fb", header }), noMembers: false });
    manager({
      columns: [
        {
          roleId: "printer_fb",
          area: "Print FB",
          cards: [c(1, far(null, "no_due_date")), c(2, far("2999-02-01", "upcoming")), c(3, far("2000-01-01", "rush_today")), c(4, far("2999-01-01", "upcoming")), c(5, far(null, "rush_today"))],
        },
      ],
    });
    renderBoard("/production?area=printer_fb");
    await screen.findByRole("heading", { name: "Print FB (5)" });
    expect(screen.getAllByText(/^#\d$/).map((e) => e.textContent)).toEqual(["#5", "#3", "#4", "#2", "#1"]);
    // The overdue card says so (not "Rush / Today").
    expect(within(screen.getByRole("button", { name: /work order 3,/ })).getByText("Overdue")).toBeInTheDocument();
    expect(within(screen.getByRole("button", { name: /work order 5,/ })).queryByText("Overdue")).toBeNull();
    // So does the opened card.
    await userEvent.click(screen.getByRole("button", { name: /work order 3,/ }));
    expect(within(await screen.findByRole("dialog")).getByText("Overdue")).toBeInTheDocument();
  });

  it("an unknown area in the link shows All areas", async () => {
    manager();
    renderBoard("/production?area=nope");
    expect(await screen.findByRole("list", { name: "Areas" })).toBeInTheDocument();
    expect(screen.getByLabelText("Area")).toHaveValue("");
    // All areas clears the bad link.
    await userEvent.click(within(menu()).getByRole("button", { name: "All areas 2" }));
    expect(where()).toBe("/production");
  });

  it("an empty area says so, and hints at the filters when they are on", async () => {
    manager();
    renderBoard("/production?area=designer");
    expect(await screen.findByText("No active cards in Design.")).toBeInTheDocument();
    expect(screen.queryByText("Try clearing the filters.")).toBeNull();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search" }), "zzz");
    expect(screen.getByText("Try clearing the filters.")).toBeInTheDocument();
  });
});

const detail = {
  workOrder: "91488", customer: "Encore Lounge", project: "letters", accountManager: "JB", dateIso: "2026-11-05",
  dueIso: null, dueRaw: null, status: "active", billing: "not_billed", bucket: "no_due_date", section: "no_due_date", readySince: null, overdue: false,
  sheetRow: 2, dateRaw: null, comp: false, hold: false, seq: null, address: null, roleNote: null, inv: false,
  invDateRaw: null, quotePo: null, notes: null, link: null, syncedAt: "",
  holders: [{ roleId: "measure", names: ["Cory"] }],
};
const history: CardEventDTO[] = [
  { at: "2026-11-09T20:14:00Z", area: "Print Roll", user: "Seb", action: "continued", detail: "Continue → Laminate" },
  { at: "2026-11-09T21:00:00Z", area: "Laminate", user: "Erin", action: "sent_back", detail: "Sent back to Design · Cut file missing" },
];

function showDetail(user: object, d: object = detail, card: Partial<CardDTO> = {}) {
  const api = mockApi({
    "GET /api/auth/me": () => user,
    "GET /api/dockets/91488": () => d,
    "GET /api/virtual-dockets/91488/history": () => history,
    "GET /api/virtual-dockets/91488/photos": () => ({ count: 2, folderLink: "https://drive.google.com/drive/folders/p" }),
    "POST /api/cards/7/restore": () => makeCard(),
    "GET /api/assignees": () => [{ id: 5, fullName: "Erin Lee", roles: ["printer_roll"] }],
    "GET /api/production-board": () =>
      board({
        columns: [{ roleId: "printer_roll", area: "Print Roll", cards: [{ ...makeCard({ roleId: "printer_roll", status: "done", assigneeIds: [5], ...card }), noMembers: false }] }],
      }),
  });
  render(
    <MemoryRouter>
      <Providers>
        <DocketDetail workOrder="91488" onClose={() => undefined} />
      </Providers>
    </MemoryRouter>,
  );
  return api;
}

describe("Docket detail tabs", () => {
  it("Details shows where Finishing left the job, with photo thumbnails linking to Drive", async () => {
    showDetail(managerUser, {
      ...detail,
      packed: [
        {
          cardId: 9,
          leftAt: "Rack 3",
          by: "Pat Lee",
          at: "2026-11-30T21:15:00Z",
          photos: [{ id: 4, name: "91488 Finishing.jpg", link: "https://drive.google.com/file/d/f4/view", thumbUrl: "/api/virtual-dockets/91488/photos/4/thumb" }],
        },
      ],
    });
    const section = (await screen.findByRole("heading", { name: "Packed at" })).closest("section")!;
    const s = within(section);
    expect(s.getByText("Rack 3")).toBeInTheDocument();
    expect(s.getByText("Pat Lee · Nov 30, 3:15 PM")).toBeInTheDocument();
    const link = s.getByRole("link", { name: "Packed photo 1" });
    expect(link).toHaveAttribute("href", "https://drive.google.com/file/d/f4/view");
    expect(link.querySelector("img")).toHaveAttribute("src", "/api/virtual-dockets/91488/photos/4/thumb");
  });

  it("Details has no Packed at section without Finishing data", async () => {
    showDetail(managerUser, { ...detail, packed: [] });
    await screen.findByText("Encore Lounge");
    expect(screen.queryByRole("heading", { name: "Packed at" })).toBeNull();
  });

  it("managers see the History timeline", async () => {
    showDetail(managerUser);
    await userEvent.click(await screen.findByRole("tab", { name: "History" }));
    const list = await screen.findByRole("list", { name: "History" });
    expect(within(list).getByText(/Nov 9, 2:14 PM · Print Roll · Seb · Continue → Laminate/)).toBeInTheDocument();
    expect(within(list).getByText(/Sent back to Design · Cut file missing/)).toBeInTheDocument();
  });

  it("the header says who has the docket now", async () => {
    showDetail(staffUser);
    const now = await screen.findByLabelText("Now with");
    expect(within(now).getByText("Measure")).toBeInTheDocument();
    expect(within(now).getByText("Cory")).toBeInTheDocument();
  });

  it("managers see each step in the Production tab, with who has it", async () => {
    const { calls } = showDetail(managerUser);
    await userEvent.click(await screen.findByRole("tab", { name: "Production" }));
    expect(await screen.findByText("Print Roll")).toBeInTheDocument();
    expect(screen.getByText("Done ✓")).toBeInTheDocument();
    expect(await screen.findByText("Erin Lee")).toBeInTheDocument();
    expect(calls.find((c) => c.url.pathname === "/api/production-board")!.url.searchParams.get("wo")).toBe("91488");
    expect(await screen.findByRole("link", { name: "Photos (2)" })).toHaveAttribute("href", "https://drive.google.com/drive/folders/p");
    expect(screen.queryByRole("button", { name: /Restore/ })).toBeNull();
  });

  it("a card a manager took back says Taken back", async () => {
    showDetail(managerUser, detail, { withdrawn: true });
    await userEvent.click(await screen.findByRole("tab", { name: "Production" }));
    expect(await screen.findByText("Taken back")).toBeInTheDocument();
    expect(screen.queryByText("Done ✓")).toBeNull();
  });

  it("an admin restores a finished card", async () => {
    const { calls } = showDetail(adminUser);
    await userEvent.click(await screen.findByRole("tab", { name: "Production" }));
    await userEvent.click(await screen.findByRole("button", { name: "Restore Print Roll card" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.pathname === "/api/cards/7/restore")).toBe(true));
  });

  it("Staff get no tabs", async () => {
    showDetail(staffUser);
    await screen.findByText("Encore Lounge");
    expect(screen.queryByRole("tab", { name: "History" })).toBeNull();
  });
});

describe("Set up production columns", () => {
  it("needs SET UP typed, then posts the confirmation", async () => {
    const { calls } = mockApi({
      ...base,
      "GET /api/auth/me": () => adminUser,
      "GET /api/roles": () => [],
      "GET /api/users": () => [],
      "GET /api/google/status": () => ({ status: "connected", email: "x@y.z", sheetId: "s", sheetTitle: "T", tabName: "Contempra", connectedAt: null }),
      "GET /api/sync/status": () => ({ lastRunAt: null, lastSuccessAt: null, lastError: null, rowsSeen: 0, rowsChanged: 0, rowsDeleted: 0, configured: true }),
      "GET /api/production-board": () => board({ productionColumnsReady: false, productionColumnsSetUp: false }),
      "POST /api/admin/production-columns": () => ({ archivedRows: 12 }),
    });
    renderApp("/admin/users");
    await userEvent.click(await screen.findByRole("button", { name: "Set up production columns" }));
    expect(screen.getByText(/copies columns Q–Y to a new "Legacy Q-Y" tab/)).toBeInTheDocument();
    const go = screen.getByRole("button", { name: "Set up" });
    expect(go).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Type SET UP to continue"), "SET UP");
    await userEvent.click(go);
    expect(await screen.findByText("Done. 12 rows archived.")).toBeInTheDocument();
    expect(calls.find((c) => c.url.pathname === "/api/admin/production-columns")!.body).toEqual({ confirm: "SET UP" });
  });

  it("a sheet set up before says it only updates, leaving Legacy Q-Y alone", async () => {
    mockApi({
      ...base,
      "GET /api/auth/me": () => adminUser,
      "GET /api/roles": () => [],
      "GET /api/users": () => [],
      "GET /api/google/status": () => ({ status: "connected", email: "x@y.z", sheetId: "s", sheetTitle: "T", tabName: "Contempra", connectedAt: null }),
      "GET /api/sync/status": () => ({ lastRunAt: null, lastSuccessAt: null, lastError: null, rowsSeen: 0, rowsChanged: 0, rowsDeleted: 0, configured: true }),
      "GET /api/production-board": () => board({ productionColumnsReady: false, productionColumnsSetUp: true }),
    });
    renderApp("/admin/users");
    expect(await screen.findByText("The Google Sheet needs the latest production columns.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Set up production columns" }));
    expect(screen.getByText(/updates the production headers and rewrites them from the cards\. The "Legacy Q-Y" tab is not touched\./)).toBeInTheDocument();
    expect(screen.queryByText(/copies columns Q–Y/)).not.toBeInTheDocument();
  });
});

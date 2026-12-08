import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyForm } from "../../src/shared/docketForm";
import type { NowWithDTO } from "../../src/shared/types";
import { managerUser, mockApi, staffUser } from "./mockApi";
import { renderApp } from "./render";

vi.mock("../../src/web/docket/renderPdf", () => ({ renderDocketPdf: vi.fn(async () => new Blob(["%PDF"])) }));

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const docket = {
  workOrder: "91488",
  form: { ...emptyForm("2026-11-05", "x"), forName: "Encore Lounge" },
  jobs: [{ name: "Whole docket", steps: [] }],
  inProduction: true,
  version: 1,
  source: "virtual",
  pdf: { stored: true, driveLink: null, driveStatus: "none" },
  deletedAt: null,
};

const people = [
  { id: 7, fullName: "Ira Doe", roles: ["printer_fb"] },
  { id: 8, fullName: "Seb Ruiz", roles: ["printer_fb"] },
  { id: 9, fullName: "Sara Kim", roles: ["printer_fb", "designer"] },
  { id: 10, fullName: "Dan Fox", roles: ["designer"] },
  { id: 11, fullName: "Gary Lee", roles: ["installer"] },
];
const teams = [
  { id: 1, name: "Team A", roleId: "installer", members: [{ id: 11, fullName: "Gary Lee" }] },
  { id: 2, name: "Team B", roleId: "installer", members: [{ id: 11, fullName: "Gary Lee" }] },
];

const nowWith = (): NowWithDTO => ({
  cards: [
    { id: 5, version: 3, roleId: "printer_fb", holder: "Ira Doe", state: "In progress", teamId: null, assigneeIds: [7] },
    { id: 6, version: 1, roleId: "installer", holder: "Team A", state: "Starting", teamId: 1, assigneeIds: [11] },
  ],
});

function app(over: Record<string, Parameters<typeof mockApi>[0][string]> = {}) {
  return mockApi({
    "GET /api/auth/me": () => managerUser,
    "GET /api/roles": () => [],
    "GET /api/account-managers": () => ({ people: [] }),
    "GET /api/assignees": () => people,
    "GET /api/teams": () => teams,
    "GET /api/virtual-dockets/91488": () => docket,
    "GET /api/virtual-dockets/91488/now-with": nowWith,
    ...over,
  });
}

const panel = async () => within(await screen.findByRole("list", { name: "Now with" }));

describe("Now with", () => {
  it("lists who has the docket now, by area and state", async () => {
    app();
    renderApp("/dockets/91488");
    const list = await panel();
    const rows = list.getAllByRole("listitem");
    expect(rows.map((r) => r.querySelector("[data-holder]")?.textContent)).toEqual(["Ira Doe · Print FB · In progress", "Team A · Install · Starting"]);
    expect(list.getByRole("button", { name: "Reassign Ira Doe" })).toBeInTheDocument();
    expect(list.getByRole("button", { name: "Take back from Team A" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send to someone else" })).toBeInTheDocument();
  });

  it("says when nobody has it", async () => {
    app({ "GET /api/virtual-dockets/91488/now-with": () => ({ cards: [] }) });
    renderApp("/dockets/91488");
    expect(await screen.findByText("Nobody has it right now.")).toBeInTheDocument();
  });

  it("Staff see no Now with actions", async () => {
    app({ "GET /api/auth/me": () => staffUser });
    renderApp("/dockets/91488");
    expect(await screen.findByText("Only managers send a docket to production.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reassign/ })).toBeNull();
  });

  it("Reassign: searches people of the same area, with an optional note", async () => {
    const { calls } = app({ "POST /api/cards/5/reassign": () => ({ id: 5 }) });
    renderApp("/dockets/91488");
    await userEvent.click((await panel()).getByRole("button", { name: "Reassign Ira Doe" }));
    const dialog = within(screen.getByRole("dialog", { name: "Reassign #91488" }));
    // Same area only, without whoever has it now; no teams for Print FB.
    expect(dialog.getAllByRole("option").map((o) => o.textContent)).toEqual(["Seb Ruiz", "Sara Kim"]);
    await userEvent.type(dialog.getByRole("combobox", { name: "To" }), "sar");
    expect(dialog.getAllByRole("option").map((o) => o.textContent)).toEqual(["Sara Kim"]);
    expect(dialog.getByRole("button", { name: "Reassign" })).toBeDisabled();
    await userEvent.click(dialog.getByRole("option", { name: "Sara Kim" }));
    await userEvent.type(dialog.getByLabelText("Note (optional)"), "Ira is out today");
    await userEvent.click(dialog.getByRole("button", { name: "Reassign" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.pathname === "/api/cards/5/reassign")).toBe(true));
    expect(calls.find((c) => c.url.pathname === "/api/cards/5/reassign")!.body).toEqual({ to: { userId: 9 }, note: "Ira is out today", version: 3 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls.filter((c) => c.url.pathname === "/api/virtual-dockets/91488/now-with").length).toBeGreaterThan(1);
  });

  it("Reassign an Install card offers the other teams first", async () => {
    const { calls } = app({ "POST /api/cards/6/reassign": () => ({ id: 6 }) });
    renderApp("/dockets/91488");
    await userEvent.click((await panel()).getByRole("button", { name: "Reassign Team A" }));
    const dialog = within(screen.getByRole("dialog", { name: "Reassign #91488" }));
    expect(dialog.getAllByRole("option").map((o) => o.textContent)).toEqual(["Team B", "Gary Lee"]);
    await userEvent.click(dialog.getByRole("option", { name: "Team B" }));
    await userEvent.click(dialog.getByRole("button", { name: "Reassign" }));
    await waitFor(() => expect(calls.find((c) => c.url.pathname === "/api/cards/6/reassign")?.body).toEqual({ to: { teamId: 2 }, note: "", version: 1 }));
  });

  it("shows the server's message when someone moved the card meanwhile", async () => {
    app({
      "POST /api/cards/5/reassign": () => Response.json({ error: "This card was already moved by Ira Doe." }, { status: 409 }),
    });
    renderApp("/dockets/91488");
    await userEvent.click((await panel()).getByRole("button", { name: "Reassign Ira Doe" }));
    const dialog = within(screen.getByRole("dialog", { name: "Reassign #91488" }));
    await userEvent.click(dialog.getByRole("option", { name: "Seb Ruiz" }));
    await userEvent.click(dialog.getByRole("button", { name: "Reassign" }));
    expect(await dialog.findByRole("alert")).toHaveTextContent("This card was already moved by Ira Doe.");
  });

  it("Take back asks first, then takes the card back", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const { calls } = app({ "POST /api/cards/5/take-back": () => ({ id: 5 }) });
    renderApp("/dockets/91488");
    const list = await panel();
    await userEvent.click(list.getByRole("button", { name: "Take back from Ira Doe" }));
    expect(confirm).toHaveBeenCalledWith("Take this card back from Ira Doe?");
    expect(calls.some((c) => c.url.pathname === "/api/cards/5/take-back")).toBe(false);
    await userEvent.click(list.getByRole("button", { name: "Take back from Ira Doe" }));
    await waitFor(() => expect(calls.find((c) => c.url.pathname === "/api/cards/5/take-back")?.body).toEqual({ version: 3 }));
  });

  it("Send to someone else hands the docket to more people, like Send to", async () => {
    const { calls } = app({ "POST /api/virtual-dockets/91488/send": nowWith });
    renderApp("/dockets/91488");
    await panel();
    await userEvent.click(screen.getByRole("button", { name: "Send to someone else" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Person 1" }), "10:designer");
    await userEvent.type(screen.getByRole("textbox", { name: "What to do 1" }), "New logo");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(calls.find((c) => c.url.pathname === "/api/virtual-dockets/91488/send")?.body).toEqual({
        to: [{ userId: 10, roleId: "designer", instruction: "New logo" }],
      }),
    );
    await waitFor(() => expect(screen.queryByRole("combobox", { name: "Person 1" })).toBeNull());
  });
});

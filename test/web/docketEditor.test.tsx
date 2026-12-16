import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { emptyForm } from "../../src/shared/docketForm";
import { managerUser, mockApi, staffUser } from "./mockApi";
import { renderApp } from "./render";

vi.mock("../../src/web/docket/renderPdf", () => ({ renderDocketPdf: vi.fn(async () => new Blob(["%PDF"])) }));

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

const lists = {
  "GET /api/roles": () => [
    { id: "designer", label: "Designer" },
    { id: "printer_roll", label: "Printer Roll" },
  ],
  "GET /api/assignees": () => [{ id: 7, fullName: "Ana Lopez", roles: ["designer"] }],
  "GET /api/account-managers": () => ({ people: [] }),
};

const saved = (form: unknown) => ({
  workOrder: "91488",
  form,
  jobs: [{ name: "Whole docket", steps: [] }],
  inProduction: true,
  version: 1,
  source: "virtual",
  pdf: { stored: false, driveLink: null, driveStatus: "none" },
  deletedAt: null,
});

describe("New Docket", () => {
  it("posts what was typed on the paper and who gets it first, with what to do", async () => {
    const { calls } = mockApi({
      ...lists,
      "GET /api/auth/me": () => managerUser,
      "POST /api/virtual-dockets": (_u, init) => saved(JSON.parse(String(init?.body)).form),
      "GET /api/virtual-dockets/91488": () => saved(emptyForm("2026-11-05", "x")),
      "PUT /api/virtual-dockets/91488/pdf": () => ({ ok: true }),
    });
    renderApp("/dockets/new");
    await userEvent.type(await screen.findByLabelText("FOR"), "Encore Lounge");
    await userEvent.type(screen.getByLabelText("Job details"), "exterior letters?");
    expect(screen.queryByRole("region", { name: "Production" })).toBeNull();
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Person 1" }), "7:designer");
    // What to do is optional.
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    await userEvent.type(screen.getByRole("textbox", { name: "What to do 1" }), "Logo proof");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const body = calls.find((c) => c.method === "POST")!.body as Record<string, unknown> & { form: { forName: string; body: string } };
    expect(body.form.forName).toBe("Encore Lounge");
    expect(body.form.body).toBe("exterior letters?");
    expect(body.handoff).toEqual([{ userId: 7, roleId: "designer", instruction: "Logo proof" }]);
    expect(body.jobs).toBeUndefined();
  });

  it("Save as New Order needs the customer and a note, nobody in Send to, and posts newOrder", async () => {
    const { calls } = mockApi({
      ...lists,
      "GET /api/auth/me": () => managerUser,
      "POST /api/virtual-dockets": (_u, init) => ({ ...saved(JSON.parse(String(init?.body)).form), inProduction: false, newOrder: true }),
      "GET /api/virtual-dockets/91488": () => saved(emptyForm("2026-11-05", "x")),
      "PUT /api/virtual-dockets/91488/pdf": () => ({ ok: true }),
    });
    renderApp("/dockets/new");
    const btn = await screen.findByRole("button", { name: "Save as New Order" });
    expect(btn).toBeDisabled();
    await userEvent.type(screen.getByLabelText("FOR"), "Encore Lounge");
    expect(btn).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Job details"), "Waiting for measurements");
    expect(btn).toBeEnabled();
    await userEvent.selectOptions(await screen.findByRole("combobox", { name: "Person 1" }), "7:designer");
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("title", "Clear Send to to save as a new order.");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Person 1" }), "");
    expect(btn).toBeEnabled();
    await userEvent.click(btn);
    await waitFor(() => expect(calls.some((c) => c.method === "POST")).toBe(true));
    const body = calls.find((c) => c.method === "POST")!.body as Record<string, unknown>;
    expect(body.newOrder).toBe(true);
    expect(body.handoff).toBeUndefined();
  });

  it("a docket already in production is not handed over again from the editor", async () => {
    mockApi({
      ...lists,
      "GET /api/auth/me": () => managerUser,
      "GET /api/virtual-dockets/91488": () => saved(emptyForm("2026-11-05", "x")),
      "GET /api/virtual-dockets/91488/now-with": () => ({ cards: [] }),
    });
    renderApp("/dockets/91488");
    expect(await screen.findByLabelText("Job details")).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Person 1" })).toBeNull();
    // It shows who has it now instead (Now with), with Send to someone else.
    expect(await screen.findByText("Nobody has it right now.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send to someone else" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save as New Order" })).toBeNull();
  });

  it("Save takes you back to the Main Dashboard and says it was saved", async () => {
    mockApi({
      ...lists,
      "GET /api/auth/me": () => managerUser,
      "GET /api/virtual-dockets/91488": () => saved({ ...emptyForm("2026-11-05", "x"), forName: "Encore Lounge" }),
      "PUT /api/virtual-dockets/91488": (_u, init) => ({ ...saved(JSON.parse(String(init?.body)).form), version: 2 }),
      "PUT /api/virtual-dockets/91488/pdf": () => ({ ok: true }),
      "GET /api/dockets": () => ({ items: [], total: 0, page: 1, pageSize: 50, counts: { rush_today: 0, upcoming: 0, new_orders: 0, no_due_date: 0, daily_complete: 0 } }),
      "GET /api/my-cards/summary": () => ({ newCount: 0, activeCount: 0, soundOn: true }),
    });
    renderApp("/dockets/91488");
    await userEvent.type(await screen.findByLabelText("Job details"), " plus vinyl");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "Main Dashboard" })).toBeInTheDocument();
    expect(
  await screen.findByText("Docket #91488 saved.", {
    selector: '[role="status"]'
  })
).toBeInTheDocument();
  });

  it("REQUIRED is a date or a priority; Today picks today's date", async () => {
    mockApi({ ...lists, "GET /api/auth/me": () => managerUser });
    renderApp("/dockets/new");
    const date = await screen.findByLabelText("REQUIRED date");
    for (const old of ["RUSH", "ASAP", "NOW"]) expect(screen.queryByRole("button", { name: old })).toBeNull();
    const low = screen.getByRole("button", { name: "Low Priority" });
    await userEvent.click(low);
    expect(low).toHaveAttribute("aria-pressed", "true");
    expect(date).toHaveValue("");
    await userEvent.click(screen.getByRole("button", { name: "Priority" }));
    expect(low).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Priority" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Rush" })).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(screen.getByRole("button", { name: "Today" }));
    expect((date as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(screen.getByRole("button", { name: "Today" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Priority" })).toHaveAttribute("aria-pressed", "false");
  });

  it("labour dates are picked from a calendar", async () => {
    mockApi({ ...lists, "GET /api/auth/me": () => managerUser });
    renderApp("/dockets/new");
    expect(await screen.findByLabelText("DATE 1")).toHaveAttribute("type", "date");
    expect(screen.getByLabelText("NAME 1")).not.toHaveAttribute("type", "date");
  });

  it("adds up the grand total with GST and PST", async () => {
    mockApi({ ...lists, "GET /api/auth/me": () => managerUser });
    renderApp("/dockets/new");
    await userEvent.type(await screen.findByLabelText("COST 1"), "100");
    await userEvent.type(screen.getByLabelText("COST 2"), "50.50");
    await userEvent.type(screen.getByLabelText("DELIVERY"), "10");
    expect(screen.getByTestId("grand-total")).toHaveTextContent("$179.77");
  });

  it("offers to restore a local draft", async () => {
    localStorage.setItem(
      "docket-draft:new",
      JSON.stringify({ form: { ...emptyForm("2026-11-05", "x"), forName: "Draft Co" }, jobs: [], savedAt: Date.now() }),
    );
    mockApi({ ...lists, "GET /api/auth/me": () => managerUser });
    renderApp("/dockets/new");
    expect(await screen.findByText("Restore draft?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(screen.getByLabelText("FOR")).toHaveValue("Draft Co");
  });

  it("keeps the form when the sheet write fails", async () => {
    mockApi({
      ...lists,
      "GET /api/auth/me": () => managerUser,
      "POST /api/virtual-dockets": () =>
        Response.json({ error: "Could not save to Google Sheet. Nothing was saved. Try again." }, { status: 502 }),
    });
    renderApp("/dockets/new");
    await userEvent.type(await screen.findByLabelText("FOR"), "Encore Lounge");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Could not save to Google Sheet. Nothing was saved. Try again.")).toBeInTheDocument();
    expect(screen.getByLabelText("FOR")).toHaveValue("Encore Lounge");
  });
});

describe("Staff view", () => {
  it("shows the docket read-only with no prices", async () => {
    mockApi({
      ...lists,
      "GET /api/auth/me": () => staffUser,
      "GET /api/virtual-dockets/91488": () => saved({ ...emptyForm("2026-11-05", "x"), forName: "Encore Lounge" }),
    });
    renderApp("/dockets/91488");
    expect(await screen.findByLabelText("FOR")).toHaveValue("Encore Lounge");
    expect(screen.getByLabelText("FOR")).toHaveAttribute("readonly");
    expect(screen.queryByLabelText("COST 1")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

describe("drafts and leaving", () => {
  it("a restored draft keeps the version it was written against", async () => {
    localStorage.setItem(
      "docket-draft:91488",
      JSON.stringify({ form: { ...emptyForm("2026-11-05", "x"), forName: "Old Draft" }, jobs: [], version: 3, savedAt: Date.now() }),
    );
    const { calls } = mockApi({
      ...lists,
      "GET /api/auth/me": () => managerUser,
      "GET /api/virtual-dockets/91488": () => ({ ...saved({ ...emptyForm("2026-11-05", "x"), forName: "Newer" }), version: 4 }),
      "PUT /api/virtual-dockets/91488": () => Response.json({ error: "This docket was changed by boss. Reload to see the latest version." }, { status: 409 }),
    });
    renderApp("/dockets/91488");
    await userEvent.click(await screen.findByRole("button", { name: "Restore" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(calls.find((c) => c.method === "PUT" && c.url.pathname === "/api/virtual-dockets/91488")?.body).toMatchObject({ version: 3 }),
    );
  });

  it("restoring an old draft keeps the labour rows production added since, and saves on the current version", async () => {
    const draftForm = { ...emptyForm("2026-11-05", "x"), forName: "Old Draft" };
    draftForm.labour[0] = { name: "Bob", work: "Weld", hrs: "2", date: "" };
    localStorage.setItem("docket-draft:91488", JSON.stringify({ form: draftForm, jobs: [], version: 3, savedAt: Date.now() }));
    const fill = (version: number, index: number, name: string) => ({ version, index, row: { name, work: "Printer Roll", hrs: "", date: "2026-12-08" } });
    const { calls } = mockApi({
      ...lists,
      "GET /api/auth/me": () => managerUser,
      "GET /api/virtual-dockets/91488": () => ({
        ...saved({ ...emptyForm("2026-11-05", "x"), forName: "Newer" }),
        version: 5,
        labourFills: [fill(4, 0, "Ira"), fill(5, 1, "Mike")],
      }),
      "PUT /api/virtual-dockets/91488": () => saved(draftForm),
    });
    renderApp("/dockets/91488");
    await userEvent.click(await screen.findByRole("button", { name: "Restore" }));
    expect(screen.getByLabelText("NAME 1")).toHaveValue("Bob");
    expect(screen.getByLabelText("NAME 2")).toHaveValue("Ira");
    expect(screen.getByLabelText("NAME 3")).toHaveValue("Mike");
    expect(screen.getByText("Labour rows added by production since this draft were kept.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      const put = calls.find((c) => c.method === "PUT" && c.url.pathname === "/api/virtual-dockets/91488")?.body as {
        version: number;
        form: { forName: string; labour: { name: string }[] };
      };
      expect(put.version).toBe(5);
      expect(put.form.forName).toBe("Old Draft");
      expect(put.form.labour.slice(0, 3).map((r) => r.name)).toEqual(["Bob", "Ira", "Mike"]);
    });
  });

  it("no notice when the restored draft already had the filled rows", async () => {
    const row = { name: "Ira", work: "Printer Roll", hrs: "", date: "2026-12-08" };
    const draftForm = { ...emptyForm("2026-11-05", "x"), forName: "Old Draft" };
    draftForm.labour[0] = row;
    localStorage.setItem("docket-draft:91488", JSON.stringify({ form: draftForm, jobs: [], version: 4, savedAt: Date.now() }));
    mockApi({
      ...lists,
      "GET /api/auth/me": () => managerUser,
      "GET /api/virtual-dockets/91488": () => ({ ...saved(draftForm), version: 5, labourFills: [{ version: 5, index: 0, row }] }),
    });
    renderApp("/dockets/91488");
    await userEvent.click(await screen.findByRole("button", { name: "Restore" }));
    expect(screen.getByLabelText("NAME 1")).toHaveValue("Ira");
    expect(screen.queryByText("Labour rows added by production since this draft were kept.")).toBeNull();
  });

  it("asks before leaving with unsaved changes", async () => {
    mockApi({ ...lists, "GET /api/auth/me": () => managerUser });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    renderApp("/dockets/new");
    await userEvent.type(await screen.findByLabelText("FOR"), "Half typed");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(confirm).toHaveBeenCalledWith("Leave without saving? Your changes will be lost.");
    expect(screen.getByLabelText("FOR")).toHaveValue("Half typed");
    confirm.mockRestore();
  });
});
});

describe("number preview and totals", () => {
  it("shows the next work order number before saving", async () => {
    mockApi({ ...lists, "GET /api/auth/me": () => managerUser, "GET /api/virtual-dockets/next-number": () => ({ workOrder: "91488" }) });
    renderApp("/dockets/new");
    await waitFor(() => expect(screen.getByTestId("work-order")).toHaveTextContent("91488"));
  });

  it("lets editors type the TOTAL", async () => {
    mockApi({ ...lists, "GET /api/auth/me": () => managerUser });
    renderApp("/dockets/new");
    await userEvent.type(await screen.findByLabelText("TOTAL"), "500");
    expect(screen.getByTestId("grand-total")).toHaveTextContent("$560.00");
  });
});

describe("money formatting", () => {
  it("shows typed amounts as $ with two decimals when leaving the field", async () => {
    mockApi({ ...lists, "GET /api/auth/me": () => managerUser });
    renderApp("/dockets/new");
    const total = await screen.findByLabelText("TOTAL");
    await userEvent.type(total, "1222");
    await userEvent.tab();
    expect(total).toHaveValue("$1,222.00");
    await userEvent.type(screen.getByLabelText("COST 1"), "50.5");
    await userEvent.tab();
    expect(screen.getByLabelText("COST 1")).toHaveValue("$50.50");
  });
});

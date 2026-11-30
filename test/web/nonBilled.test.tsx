import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { todayInBusinessTz } from "../../src/shared/rules";
import { managerUser, mockApi } from "./mockApi";
import { renderApp } from "./render";

/** Fake exceljs: records what the export writes (the real library is a lazy chunk with no DOM needs). */
const xl = vi.hoisted(() => ({ sheets: [] as FakeSheet[], fail: false }));
type FakeSheet = {
  name: string;
  opts: { views?: { state: string; ySplit: number }[] };
  columns: { header: string; key: string; width: number; style?: { numFmt?: string } }[];
  rows: Record<string, unknown>[];
  rowStyles: Record<number, { font?: { bold?: boolean } }>;
};
vi.mock("exceljs", () => {
  class Workbook {
    addWorksheet(name: string, opts: FakeSheet["opts"]) {
      const ws = {
        name,
        opts,
        columns: [] as FakeSheet["columns"],
        rows: [] as FakeSheet["rows"],
        rowStyles: {} as FakeSheet["rowStyles"],
        addRow(v: Record<string, unknown>) {
          ws.rows.push(v);
        },
        getRow(n: number) {
          return (ws.rowStyles[n] ??= {});
        },
      };
      xl.sheets.push(ws);
      return ws;
    }
    xlsx = {
      writeBuffer: async () => {
        if (xl.fail) throw new Error("boom");
        return new ArrayBuffer(4);
      },
    };
  }
  return { default: { Workbook } };
});

const downloads: string[] = [];
beforeEach(() => {
  xl.sheets.length = 0;
  xl.fail = false;
  downloads.length = 0;
  localStorage.clear();
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const item = (i: number, tab: "ready" | "open") => ({
  workOrder: String((tab === "ready" ? 1000 : 5000) + i),
  customer: tab === "ready" ? `Customer ${String(i).padStart(3, "0")}` : `Open Co ${i}`,
  project: `Project ${i}`,
  accountManager: i % 2 ? "JB" : "MB",
  dateIso: "2026-10-01",
  dueIso: i === 119 ? "2026-12-05" : null,
  dueRaw: i === 118 ? "ASAP" : null,
  status: tab === "ready" ? "completed" : i === 1 ? "on_hold" : "active",
  billing: "not_billed",
  bucket: "no_due_date",
  section: "no_due_date",
  readySince: null,
  overdue: false,
  ageDays: i,
  quotePo: i === 119 ? "PO 4471" : null,
});

function setup(readyCount = 120) {
  const ready = Array.from({ length: readyCount }, (_, i) => item(i, "ready")).reverse();
  const open = Array.from({ length: 3 }, (_, i) => item(i, "open")).reverse();
  return mockApi({
    "GET /api/auth/me": () => managerUser,
    "GET /api/non-billed": (url) => ({
      items: url.searchParams.get("tab") === "open" ? open : ready,
      counts: { ready: readyCount, open: 3 },
    }),
    "GET /api/account-managers": () => ({ people: [] }),
    "GET /api/dockets/1119": () => ({
      ...item(119, "ready"),
      sheetRow: 2,
      dateRaw: null,
      comp: true,
      hold: false,
      seq: "1",
      address: null,
      roleNote: null,
      inv: false,
      invDateRaw: null,
      notes: null,
      link: null,
      syncedAt: new Date().toISOString(),
    }),
  });
}

const bodyRows = () => screen.getAllByRole("row").slice(1);
const firstCells = () => bodyRows().map((r) => within(r).getAllByRole("cell")[1].textContent);

describe("Non Billed Jobs table", () => {
  it("lists the tab as a table with counts, pills, days and Quote/PO; switching tabs asks for open", async () => {
    const { calls } = setup();
    renderApp("/non-billed");
    expect(await screen.findByText("Customer 119")).toBeInTheDocument();
    for (const h of ["WO", "Customer", "Project", "AM", "Date", "Due Date", "Status", "Days", "Quote/PO/Deposit"]) {
      expect(screen.getByRole("columnheader", { name: new RegExp(`^${h.replace("/", "\\/")}`) })).toBeInTheDocument();
    }
    expect(screen.getByRole("tab", { name: /Ready to Bill.*120/ })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Open – Not Billed.*3/ })).toBeInTheDocument();
    const first = bodyRows()[0];
    expect(within(first).getByText("Completed")).toBeInTheDocument();
    expect(within(first).getByText("119")).toBeInTheDocument();
    expect(within(first).getByText("PO 4471")).toBeInTheDocument();
    // One request per tab: the counts of both tabs come with it.
    expect(calls.filter((c) => c.url.pathname === "/api/non-billed")).toHaveLength(1);
    await userEvent.click(screen.getByRole("tab", { name: /Open – Not Billed/ }));
    expect(await screen.findByText("Open Co 2")).toBeInTheDocument();
    expect(screen.getByText("On Hold")).toBeInTheDocument();
    expect(screen.getAllByText("Open").length).toBeGreaterThan(0);
    await waitFor(() =>
      expect(calls.some((c) => c.url.pathname === "/api/non-billed" && c.url.searchParams.get("tab") === "open")).toBe(true),
    );
  });

  it("sorts by a column header with aria-sort; Days descending by default", async () => {
    setup();
    renderApp("/non-billed");
    await screen.findByText("Customer 119");
    expect(screen.getByRole("columnheader", { name: /^Days/ })).toHaveAttribute("aria-sort", "descending");
    expect(firstCells()[0]).toBe("1119");
    await userEvent.click(screen.getByRole("button", { name: /^WO/ }));
    expect(screen.getByRole("columnheader", { name: /^WO/ })).toHaveAttribute("aria-sort", "ascending");
    expect(screen.getByRole("columnheader", { name: /^Days/ })).toHaveAttribute("aria-sort", "none");
    expect(firstCells()[0]).toBe("1000");
    await userEvent.click(screen.getByRole("button", { name: /^WO/ }));
    expect(screen.getByRole("columnheader", { name: /^WO/ })).toHaveAttribute("aria-sort", "descending");
    expect(firstCells()[0]).toBe("1119");
  });

  it("pages 50 at a time; Show 25 / 50 / 100 is remembered", async () => {
    setup();
    renderApp("/non-billed");
    await screen.findByText("Customer 119");
    expect(screen.getByText("Showing 1–50 of 120")).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(50);
    await userEvent.click(screen.getByRole("button", { name: "Page 2" }));
    expect(screen.getByText("Showing 51–100 of 120")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Page 2" })).toHaveAttribute("aria-current", "page");
    await userEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Showing 101–120 of 120")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Show" }), "25");
    expect(screen.getByText("Showing 1–25 of 120")).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(25);
    expect(localStorage.getItem("nonBilled.pageSize")).toBe("25");
  });

  it("the header checkbox marks every filtered row, not only the page; indeterminate when partial", async () => {
    setup();
    renderApp("/non-billed");
    await screen.findByText("Customer 119");
    const all = screen.getByRole("checkbox", { name: "Select all filtered rows" }) as HTMLInputElement;
    await userEvent.click(all);
    expect(screen.getByText("120 selected")).toBeInTheDocument();
    expect(all.checked).toBe(true);
    await userEvent.click(screen.getByRole("button", { name: "Page 3" }));
    expect(screen.getByRole("checkbox", { name: "Select work order 1000" })).toBeChecked();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select work order 1000" }));
    expect(screen.getByText("119 selected")).toBeInTheDocument();
    expect(all.indeterminate).toBe(true);
    expect(all.checked).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByText(/selected$/)).not.toBeInTheDocument();
    expect(all.indeterminate).toBe(false);
  });

  it("a row click or Enter on the customer button opens the docket; its checkbox does not", async () => {
    setup();
    renderApp("/non-billed");
    await screen.findByText("Customer 119");
    await userEvent.click(screen.getByRole("checkbox", { name: "Select work order 1119" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByText("1 selected")).toBeInTheDocument();
    // Mouse: anywhere on the row (here the AM cell).
    await userEvent.click(within(bodyRows()[0]).getByText("JB"));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // Keyboard and screen readers: a real button named after the docket; the row itself is not focusable.
    expect(bodyRows()[0]).not.toHaveAttribute("tabindex");
    const open = screen.getByRole("button", { name: "Open work order 1119, Customer 119" });
    open.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
  });

  it("switching tabs clears the selection", async () => {
    setup();
    renderApp("/non-billed");
    await screen.findByText("Customer 119");
    await userEvent.click(screen.getByRole("checkbox", { name: "Select work order 1119" }));
    await userEvent.click(screen.getByRole("tab", { name: /Open – Not Billed/ }));
    await screen.findByText("Open Co 2");
    expect(screen.queryByText(/selected$/)).not.toBeInTheDocument();
  });
});

describe("Export to Excel", () => {
  it("with nothing marked exports every filtered row of the tab as a real workbook", async () => {
    setup();
    renderApp("/non-billed");
    await screen.findByText("Customer 119");
    await userEvent.click(screen.getByRole("button", { name: "Export to Excel" }));
    await waitFor(() => expect(downloads).toEqual([`ready-to-bill-${todayInBusinessTz(new Date())}.xlsx`]));
    const ws = xl.sheets[0];
    expect(ws.name).toBe("Ready to Bill");
    expect(ws.columns.map((c) => c.header)).toEqual([
      "WO", "Customer", "Project", "AM", "Date", "Due Date", "Status", "Days", "Quote/PO/Deposit",
    ]);
    expect(ws.columns.every((c) => c.width >= 6)).toBe(true);
    expect(ws.opts.views).toEqual([{ state: "frozen", ySplit: 1 }]);
    expect(ws.rowStyles[1].font?.bold).toBe(true);
    expect(ws.rows).toHaveLength(120);
    // Table order (oldest first); numbers as numbers, dates as Excel dates, text due dates as text.
    const [first, second] = ws.rows;
    expect(first).toMatchObject({ wo: 1119, customer: "Customer 119", status: "Completed", days: 119, quotePo: "PO 4471" });
    expect(first.date).toEqual(new Date(Date.UTC(2026, 9, 1)));
    expect(first.due).toEqual(new Date(Date.UTC(2026, 11, 5)));
    expect(ws.columns.find((c) => c.key === "date")?.style?.numFmt).toBe("yyyy-mm-dd");
    expect(second.due).toBe("ASAP");
  });

  it("with rows marked exports only those; each tab on its own", async () => {
    setup();
    renderApp("/non-billed");
    await screen.findByText("Customer 119");
    await userEvent.click(screen.getByRole("checkbox", { name: "Select work order 1117" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select work order 1119" }));
    await userEvent.click(screen.getByRole("button", { name: "Export to Excel" }));
    await waitFor(() => expect(xl.sheets).toHaveLength(1));
    expect(xl.sheets[0].rows.map((r) => r.wo)).toEqual([1119, 1117]);
    await userEvent.click(screen.getByRole("tab", { name: /Open – Not Billed/ }));
    await screen.findByText("Open Co 2");
    await userEvent.click(screen.getByRole("button", { name: "Export to Excel" }));
    await waitFor(() => expect(downloads.at(-1)).toBe(`not-billed-${todayInBusinessTz(new Date())}.xlsx`));
    expect(xl.sheets[1].name).toBe("Open - Not Billed");
    expect(xl.sheets[1].rows).toHaveLength(3);
  });

  it("says so when the workbook cannot be made", async () => {
    setup();
    xl.fail = true;
    renderApp("/non-billed");
    await screen.findByText("Customer 119");
    await userEvent.click(screen.getByRole("button", { name: "Export to Excel" }));
    expect(await screen.findByText("Export failed. Try again.")).toBeInTheDocument();
    expect(downloads).toEqual([]);
  });

  it("an empty tab shows its empty text and no export", async () => {
    setup(0);
    renderApp("/non-billed");
    expect(await screen.findByText("Everything completed has been billed.")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export to Excel" })).toBeDisabled();
  });
});

describe("Needs Review", () => {
  it("groups duplicates and lists invalid rows", async () => {
    mockApi({
      "GET /api/auth/me": () => managerUser,
      "GET /api/needs-review": () => [
        {
          kind: "duplicate_work_order",
          workOrder: "90919",
          rows: [
            { sheetRow: 120, values: [46000, "", 90919, true, false, 1, "Acme", "Banner"] },
            { sheetRow: 340, values: [46001, "", 90919, true, false, 2, "Acme", "Banner copy"] },
          ],
        },
        { kind: "invalid_work_order", workOrder: "abc", rows: [{ sheetRow: 1793, values: [] }] },
      ],
    });
    renderApp("/needs-review");
    expect(await screen.findByText("Duplicate work order 90919 (2 rows)")).toBeInTheDocument();
    expect(screen.getByText("Invalid work order on row 1793")).toBeInTheDocument();
  });
});

import { describe, expect, it } from "vitest";
import {
  DEFAULT_SORT,
  exportFileName,
  headerCheck,
  nextSort,
  pageCount,
  pageItems,
  pageRange,
  rowsToExport,
  sortRows,
  statusLabel,
  toggleAll,
  type SortableRow,
} from "../../src/shared/nonBilledTable";

const row = (workOrder: string, o: Partial<SortableRow> = {}): SortableRow => ({
  workOrder,
  customer: null,
  dateIso: null,
  dueIso: null,
  ageDays: null,
  ...o,
});
const wos = (rows: SortableRow[]) => rows.map((r) => r.workOrder);

describe("sortRows", () => {
  const rows = [
    row("90", { customer: "beta", ageDays: 5, dateIso: "2026-11-25", dueIso: "2026-12-02" }),
    row("100", { customer: "Alpha", ageDays: 30, dateIso: "2026-10-31" }),
    row("8", { ageDays: null }),
    row("101", { customer: "alpha", ageDays: 30, dateIso: "2026-10-31", dueIso: "2026-11-20" }),
  ];
  it("defaults to oldest first (Days descending), ties by newest work order", () => {
    expect(DEFAULT_SORT).toEqual({ key: "days", dir: "desc" });
    expect(wos(sortRows(rows, DEFAULT_SORT))).toEqual(["101", "100", "90", "8"]);
  });
  it("keeps empty values last in both directions", () => {
    expect(wos(sortRows(rows, { key: "days", dir: "asc" }))).toEqual(["90", "101", "100", "8"]);
    expect(wos(sortRows(rows, { key: "due", dir: "asc" }))).toEqual(["101", "90", "100", "8"]);
    expect(wos(sortRows(rows, { key: "due", dir: "desc" }))).toEqual(["90", "101", "100", "8"]);
  });
  it("sorts work orders as numbers and customers case-insensitively", () => {
    expect(wos(sortRows(rows, { key: "workOrder", dir: "asc" }))).toEqual(["8", "90", "100", "101"]);
    expect(wos(sortRows(rows, { key: "customer", dir: "asc" }))).toEqual(["101", "100", "90", "8"]);
    expect(wos(sortRows(rows, { key: "date", dir: "desc" }))).toEqual(["90", "101", "100", "8"]);
  });
  it("reads work orders like the server (CAST AS INTEGER): 12345-1 is 12345, text is 0", () => {
    const odd = [row("12345-1"), row("abc"), row("12346"), row("xyz"), row("12344")];
    expect(wos(sortRows(odd, { key: "workOrder", dir: "asc" })).slice(2)).toEqual(["12344", "12345-1", "12346"]);
    // Text work orders count as 0: first ascending, last descending, never NaN in the comparator.
    expect(new Set(wos(sortRows(odd, { key: "workOrder", dir: "asc" })).slice(0, 2))).toEqual(new Set(["abc", "xyz"]));
    expect(wos(sortRows(odd, { key: "workOrder", dir: "desc" })).slice(0, 3)).toEqual(["12346", "12345-1", "12344"]);
    expect(wos(sortRows([row("12345-1"), row("12344")], DEFAULT_SORT))).toEqual(["12345-1", "12344"]);
  });
  it("does not change the input", () => {
    const copy = [...rows];
    sortRows(rows, { key: "workOrder", dir: "asc" });
    expect(rows).toEqual(copy);
  });
});

describe("nextSort", () => {
  it("a new column starts ascending (Days descending); the same column flips", () => {
    expect(nextSort(DEFAULT_SORT, "customer")).toEqual({ key: "customer", dir: "asc" });
    expect(nextSort({ key: "customer", dir: "asc" }, "customer")).toEqual({ key: "customer", dir: "desc" });
    expect(nextSort({ key: "customer", dir: "asc" }, "days")).toEqual({ key: "days", dir: "desc" });
    expect(nextSort(DEFAULT_SORT, "days")).toEqual({ key: "days", dir: "asc" });
  });
});

describe("pages", () => {
  it("counts pages and slices one page", () => {
    expect(pageCount(0, 50)).toBe(1);
    expect(pageCount(554, 50)).toBe(12);
    expect(pageCount(100, 50)).toBe(2);
    const items = Array.from({ length: 7 }, (_, i) => i);
    expect(pageItems(items, 2, 3)).toEqual([3, 4, 5]);
    expect(pageItems(items, 3, 3)).toEqual([6]);
  });
  it("lists page numbers with gaps", () => {
    expect(pageRange(1, 5)).toEqual([1, 2, 3, 4, 5]);
    expect(pageRange(1, 12)).toEqual([1, 2, 3, 4, 5, "gap", 12]);
    expect(pageRange(6, 12)).toEqual([1, "gap", 5, 6, 7, "gap", 12]);
    expect(pageRange(12, 12)).toEqual([1, "gap", 8, 9, 10, 11, 12]);
  });
});

describe("selection", () => {
  const filtered = ["1", "2", "3"];
  it("header checkbox: none, some (indeterminate) or all of the filtered rows", () => {
    expect(headerCheck(filtered, new Set())).toBe("none");
    expect(headerCheck(filtered, new Set(["2", "99"]))).toBe("some");
    expect(headerCheck(filtered, new Set(["1", "2", "3"]))).toBe("all");
    expect(headerCheck([], new Set())).toBe("none");
  });
  it("toggleAll marks every filtered row, or clears them when all are marked", () => {
    expect([...toggleAll(filtered, new Set(["2"]))].sort()).toEqual(["1", "2", "3"]);
    expect([...toggleAll(filtered, new Set(["1", "2", "3"]))]).toEqual([]);
  });
  it("exports the marked rows that are still listed, else every row, in table order", () => {
    const rows = [row("3"), row("1"), row("2")];
    expect(wos(rowsToExport(rows, new Set()))).toEqual(["3", "1", "2"]);
    expect(wos(rowsToExport(rows, new Set(["2", "3"])))).toEqual(["3", "2"]);
    // A marked row that left the list (billed meanwhile) does not count.
    expect(wos(rowsToExport(rows, new Set(["99"])))).toEqual(["3", "1", "2"]);
  });
});

describe("export details", () => {
  it("names the file per tab with the Winnipeg date", () => {
    // 03:00 UTC on Dec 1 is still Nov 30 in Winnipeg.
    const now = new Date("2026-12-01T03:00:00Z");
    expect(exportFileName("ready", now)).toBe("ready-to-bill-2026-11-30.xlsx");
    expect(exportFileName("open", now)).toBe("not-billed-2026-11-30.xlsx");
  });
  it("labels statuses for the pill", () => {
    expect(statusLabel("completed")).toBe("Completed");
    expect(statusLabel("on_hold")).toBe("On Hold");
    expect(statusLabel("active")).toBe("Open");
  });
});

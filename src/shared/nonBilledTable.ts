/**
 * Non Billed Jobs table: pure rules for sorting, pages, selection and the Excel export.
 * The browser holds every filtered row of the tab (GET /api/non-billed), so none of this asks the server.
 */
import { todayInBusinessTz, type DocketStatus } from "./rules";
import type { NonBilledTab } from "./types";

export type SortKey = "workOrder" | "customer" | "date" | "due" | "days";
export type SortDir = "asc" | "desc";
export type Sort = { key: SortKey; dir: SortDir };
export type SortableRow = {
  workOrder: string;
  customer: string | null;
  dateIso: string | null;
  dueIso: string | null;
  ageDays: number | null;
};

/** Oldest first: the order the page always had. */
export const DEFAULT_SORT: Sort = { key: "days", dir: "desc" };

/** Like the server's CAST(work_order AS INTEGER): leading digits ("12345-1" is 12345), text is 0. */
const woNum = (wo: string) => {
  const n = parseInt(wo, 10);
  return Number.isNaN(n) ? 0 : n;
};

const VALUE: Record<SortKey, (r: SortableRow) => string | number | null> = {
  workOrder: (r) => woNum(r.workOrder),
  customer: (r) => (r.customer?.trim() ? r.customer.trim() : null),
  date: (r) => r.dateIso,
  due: (r) => r.dueIso,
  days: (r) => r.ageDays,
};

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** Sorted copy: empty values always last, ties by newest work order. */
export function sortRows<T extends SortableRow>(rows: readonly T[], sort: Sort): T[] {
  const get = VALUE[sort.key];
  const sign = sort.dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (x === null || y === null) {
      if (x !== y) return x === null ? 1 : -1;
    } else {
      const c = typeof x === "number" && typeof y === "number" ? x - y : collator.compare(String(x), String(y));
      if (c !== 0) return c * sign;
    }
    return woNum(b.workOrder) - woNum(a.workOrder);
  });
}

/** Header click: a new column starts ascending (Days: oldest first); the same column flips. */
export function nextSort(current: Sort, key: SortKey): Sort {
  if (current.key === key) return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { key, dir: key === "days" ? "desc" : "asc" };
}

export const PAGE_SIZES = [25, 50, 100] as const;

export const pageCount = (total: number, size: number) => Math.max(1, Math.ceil(total / size));

export const pageItems = <T>(rows: readonly T[], page: number, size: number): T[] => rows.slice((page - 1) * size, page * size);

/** Page buttons: all when few, else first, last and the neighbours of the current page with gaps. */
export function pageRange(page: number, count: number): (number | "gap")[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, "gap", count];
  if (page >= count - 3) return [1, "gap", count - 4, count - 3, count - 2, count - 1, count];
  return [1, "gap", page - 1, page, page + 1, "gap", count];
}

/** The header checkbox speaks for every filtered row, not only the page. */
export function headerCheck(filtered: readonly string[], selected: ReadonlySet<string>): "none" | "some" | "all" {
  const n = filtered.filter((wo) => selected.has(wo)).length;
  if (n === 0) return "none";
  return n === filtered.length ? "all" : "some";
}

export function toggleAll(filtered: readonly string[], selected: ReadonlySet<string>): Set<string> {
  return headerCheck(filtered, selected) === "all" ? new Set() : new Set(filtered);
}

/** Marked rows still in the list, in table order; nothing marked exports every row. */
export function rowsToExport<T extends SortableRow>(rows: readonly T[], selected: ReadonlySet<string>): T[] {
  const marked = rows.filter((r) => selected.has(r.workOrder));
  return marked.length ? marked : [...rows];
}

export function exportFileName(tab: NonBilledTab, now: Date): string {
  return `${tab === "ready" ? "ready-to-bill" : "not-billed"}-${todayInBusinessTz(now)}.xlsx`;
}

export const SHEET_NAME: Record<NonBilledTab, string> = { ready: "Ready to Bill", open: "Open - Not Billed" };

export type PillTone = "ok" | "hold" | "open";

export function statusLabel(status: DocketStatus): string {
  return status === "completed" ? "Completed" : status === "on_hold" ? "On Hold" : status === "cancelled" ? "Cancelled" : "Open";
}

export function statusTone(status: DocketStatus): PillTone {
  return status === "completed" ? "ok" : status === "on_hold" ? "hold" : "open";
}

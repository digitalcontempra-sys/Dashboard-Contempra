import { ROLE_LABEL } from "./cards";
import { LABOUR_ROWS, type DocketForm } from "./docketForm";

/** One row of the docket's LABOUR table (spec 2026-12-08-labour-autofill-design.md). */
export type LabourRow = DocketForm["labour"][number];

/** A row the server filled when a production card finished its part; `version` = docket version it produced. */
export type LabourFill = { version: number; index: number; row: LabourRow };

/** The server keeps only the latest fills: enough to merge any recent draft. */
export const LABOUR_FILLS_KEPT = 16;

const blank = (s: unknown) => typeof s !== "string" || s.trim() === "";

/** Empty only when name, work, hrs and date are all empty: a hand-written row is never touched. */
export function isEmptyLabourRow(r: Partial<LabourRow> | undefined | null): boolean {
  return !r || (blank(r.name) && blank(r.work) && blank(r.hrs) && blank(r.date));
}

/** Index of the first empty row among the LABOUR_ROWS rows (missing rows count as empty), or -1 when full. */
export function nextEmptyLabourRow(labour: Partial<LabourRow>[] | undefined): number {
  for (let i = 0; i < LABOUR_ROWS; i++) if (isEmptyLabourRow(labour?.[i])) return i;
  return -1;
}

const MACHINE_ROLES = new Set(["printer_roll", "printer_fb"]);

/** What was done: the area's name, plus the machine for the printers when the card has one. */
export function labourWork(roleId: string, fields: Record<string, unknown>): string {
  const label = ROLE_LABEL[roleId] ?? roleId;
  const machine = fields.machine;
  return MACHINE_ROLES.has(roleId) && typeof machine === "string" && machine.trim() ? `${label} · ${machine.trim()}` : label;
}

export const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? "";

const same = (a: Partial<LabourRow> | undefined, b: LabourRow) =>
  !!a && (["name", "work", "hrs", "date"] as const).every((k) => (a[k] ?? "").trim() === b[k].trim());

/**
 * Brings the rows the server filled after `baseVersion` into `labour` (the editor's or a draft's rows).
 * Null when some version between the two was not a labour fill (someone else edited the docket).
 * A fill goes to its own row if that row is still empty, else to the next empty one; never over a
 * hand-written row, and it is dropped when the table is full.
 */
export function mergeLabourFills(labour: LabourRow[], baseVersion: number, currentVersion: number, fills: LabourFill[]): LabourRow[] | null {
  if (baseVersion > currentVersion) return null;
  const byVersion = new Map(fills.map((f) => [f.version, f]));
  for (let v = baseVersion + 1; v <= currentVersion; v++) if (!byVersion.has(v)) return null;
  const out = labour.map((r) => ({ ...r }));
  for (let v = baseVersion + 1; v <= currentVersion; v++) {
    const f = byVersion.get(v)!;
    // Already in its own row (typed the same, or merged before). Two identical fills both count.
    if (same(out[f.index], f.row)) continue;
    const at = isEmptyLabourRow(out[f.index]) && f.index < LABOUR_ROWS ? f.index : nextEmptyLabourRow(out);
    if (at < 0) continue;
    while (out.length <= at) out.push({ name: "", work: "", hrs: "", date: "" });
    out[at] = { ...f.row };
  }
  return out;
}

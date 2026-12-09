import type { RowCells, SheetGateway } from "../google/sheets";

/**
 * The Contempra tab can have real columns inserted after ROLE (K): `Sticky Notes` (L, v8) and STATUS
 * (L in v5–v7, M from v8). The code keeps using the original letters (A–P, Q–AD: "logical" columns);
 * this module moves them to where they really are ("physical") once the columns exist, so nothing else
 * needs to know which layout a sheet has.
 *
 * Logical cell keys for the inserted columns (written only when the column exists).
 */
export const STATUS_KEY = "STATUS";
export const STATUS_HEADER = "STATUS";
export const STICKY_NOTES_KEY = "STICKY_NOTES";
export const STICKY_NOTES_HEADER = "Sticky Notes";
/** Physical position of the first inserted column (L); logical columns from L on move right. */
export const INSERT_INDEX = 11;

export type InsertedKey = typeof STATUS_KEY | typeof STICKY_NOTES_KEY;
/** The inserted columns after K, in physical order: [], ["STATUS"] (v5–v7), ["STICKY_NOTES", "STATUS"] (v8). */
export type Layout = readonly InsertedKey[];
/** `true` / `false` = the v5–v7 layout (STATUS only) / none. */
type LayoutArg = Layout | boolean;
const norm = (l: LayoutArg): Layout => (l === true ? [STATUS_KEY] : l === false ? [] : l);

/** Settings holding the connected sheet's id once each column was inserted in it. */
const SETTINGS: Record<InsertedKey, string> = { STATUS: "status_column", STICKY_NOTES: "notes_column" };

/** "A" -> 0, "Z" -> 25, "AA" -> 26. */
export const colIndex = (col: string) => [...col].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
export function colName(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

const shift = (col: string, by: number) => (by && colIndex(col) >= INSERT_INDEX ? colName(colIndex(col) + by) : col);
const CONTEMPRA = /^(Contempra|'Contempra')!([A-Z]{1,2})(\d*)(?::([A-Z]{1,2})(\d*))?$/;

/**
 * The physical A1 range of a logical one. A range spanning K|L reads the inserted columns too:
 * `drop` is where they start in its rows and `width` how many to remove (reads only).
 */
export function physicalRange(a1: string, layout: LayoutArg): { range: string; drop: number | null; width: number } {
  const by = norm(layout).length;
  const m = CONTEMPRA.exec(a1);
  if (!by || !m) return { range: a1, drop: null, width: 0 };
  const [, tab, c1, r1, c2, r2] = m;
  const range = `${tab}!${shift(c1, by)}${r1}${c2 ? `:${shift(c2, by)}${r2}` : ""}`;
  const spans = c2 !== undefined && colIndex(c1) < INSERT_INDEX && colIndex(c2) >= INSERT_INDEX;
  return spans ? { range, drop: INSERT_INDEX - colIndex(c1), width: by } : { range, drop: null, width: 0 };
}

const dropColumns = (rows: unknown[][], drop: number | null, width: number) =>
  drop === null ? rows : rows.map((r) => (r.length > drop ? [...r.slice(0, drop), ...r.slice(drop + width)] : r));

/** Logical cells to physical ones. Inserted keys go to their column, or are dropped when it does not exist. */
export function physicalCells(cells: RowCells, layout: LayoutArg): RowCells {
  const l = norm(layout);
  const out: RowCells = {};
  for (const [k, v] of Object.entries(cells)) {
    if (k === STATUS_KEY || k === STICKY_NOTES_KEY) {
      const i = l.indexOf(k);
      if (i >= 0) out[colName(INSERT_INDEX + i)] = v;
    } else out[shift(k, l.length)] = v;
  }
  return out;
}

/** The connected sheet's inserted columns. Sticky Notes is always inserted before (left of) STATUS. */
export async function sheetLayout(db: D1Database): Promise<Layout> {
  const r = await db
    .prepare(
      `SELECT (SELECT value FROM app_settings WHERE key = '${SETTINGS.STATUS}') AS status,
              (SELECT value FROM app_settings WHERE key = '${SETTINGS.STICKY_NOTES}') AS notes,
              (SELECT coalesce(sheet_id, '') FROM google_connection WHERE id = 1) AS sheet`,
    )
    .first<{ status: string | null; notes: string | null; sheet: string | null }>();
  const on = (v: string | null | undefined) => v != null && v === (r?.sheet ?? "");
  const out: InsertedKey[] = [];
  if (on(r?.notes)) out.push(STICKY_NOTES_KEY);
  if (on(r?.status)) out.push(STATUS_KEY);
  return out;
}

/** True when the connected sheet has had its STATUS column inserted. */
export async function statusColumnOn(db: D1Database): Promise<boolean> {
  return (await sheetLayout(db)).includes(STATUS_KEY);
}

async function mark(db: D1Database, key: InsertedKey): Promise<void> {
  await db
    .prepare(
      `INSERT INTO app_settings (key, value) VALUES ('${SETTINGS[key]}', coalesce((SELECT sheet_id FROM google_connection WHERE id = 1), ''))
       ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    )
    .run();
}

/** Remembers that the connected sheet now has the STATUS column. */
export const markStatusColumn = (db: D1Database) => mark(db, STATUS_KEY);
/** Remembers that the connected sheet now has the Sticky Notes column. */
export const markNotesColumn = (db: D1Database) => mark(db, STICKY_NOTES_KEY);

type Reader = (range: string) => Promise<unknown[][]>;

/** A range reader that speaks logical columns. */
export function layoutReader(read: Reader, layout: () => Promise<LayoutArg>): Reader {
  return async (a1) => {
    const p = physicalRange(a1, await layout());
    return dropColumns(await read(p.range), p.drop, p.width);
  };
}

/** A sheet gateway that speaks logical columns, whatever the sheet's layout. */
export function layoutAware(sheet: SheetGateway, getLayout: () => Promise<LayoutArg>): SheetGateway {
  let cached: Promise<Layout> | null = null;
  const layout = () => (cached ??= getLayout().then(norm));
  const range = async (a1: string) => {
    const p = physicalRange(a1, await layout());
    // A write spanning K..L would put its L value into an inserted column: no caller does this; refuse it.
    if (p.drop !== null) throw new Error(`Write across the inserted columns is not supported: ${a1}`);
    return p.range;
  };
  return {
    readRange: layoutReader((r) => sheet.readRange(r), layout),
    findRow: (wo) => sheet.findRow(wo),
    insertTopRow: async (cells) => sheet.insertTopRow(physicalCells(cells, await layout())),
    updateCells: async (row, cells) => sheet.updateCells(row, physicalCells(cells, await layout())),
    deleteRow: (row) => sheet.deleteRow(row),
    ensureTab: (title) => sheet.ensureTab(title),
    writeRange: async (a1, values) => sheet.writeRange(await range(a1), values),
    writeRanges: async (data, input) =>
      sheet.writeRanges(await Promise.all(data.map(async (d) => ({ range: await range(d.range), values: d.values }))), input),
    appendRows: (tab, values) => sheet.appendRows(tab, values),
    clearColumns: async (from, to, fromRow) => {
      const by = (await layout()).length;
      return sheet.clearColumns(shift(from, by), shift(to, by), fromRow);
    },
    insertColumn: (index, header) => sheet.insertColumn(index, header),
  };
}

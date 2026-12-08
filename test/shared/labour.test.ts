import { describe, expect, it } from "vitest";
import { LABOUR_ROWS } from "../../src/shared/docketForm";
import { firstName, isEmptyLabourRow, labourWork, mergeLabourFills, nextEmptyLabourRow, type LabourRow } from "../../src/shared/labour";

const empty = (): LabourRow => ({ name: "", work: "", hrs: "", date: "" });
const rows = (...filled: Partial<LabourRow>[]): LabourRow[] => {
  const out = Array.from({ length: LABOUR_ROWS }, empty);
  filled.forEach((r, i) => (out[i] = { ...empty(), ...r }));
  return out;
};

describe("labour rows", () => {
  it("a row is empty only when name, work, hrs and date are all empty", () => {
    expect(isEmptyLabourRow(empty())).toBe(true);
    expect(isEmptyLabourRow({ ...empty(), name: "  " })).toBe(true);
    expect(isEmptyLabourRow({ ...empty(), hrs: "2" })).toBe(false);
    expect(isEmptyLabourRow({ ...empty(), date: "2026-12-08" })).toBe(false);
  });

  it("finds the next empty row, skipping hand-written ones", () => {
    expect(nextEmptyLabourRow(rows())).toBe(0);
    expect(nextEmptyLabourRow(rows({ name: "Ira" }, { hrs: "1" }))).toBe(2);
    const gap = rows({ name: "Ira" }, {}, { name: "Mike" });
    expect(nextEmptyLabourRow(gap)).toBe(1);
  });

  it("returns -1 when all 8 rows are written; a short list counts the missing rows as empty", () => {
    expect(nextEmptyLabourRow(Array.from({ length: LABOUR_ROWS }, () => ({ ...empty(), work: "x" })))).toBe(-1);
    expect(nextEmptyLabourRow([{ ...empty(), name: "Ira" }])).toBe(1);
    expect(nextEmptyLabourRow(undefined)).toBe(0);
  });

  it("work is the area label, plus the machine for the printers", () => {
    expect(labourWork("printer_roll", { machine: "Mimaki 1" })).toBe("Printer Roll · Mimaki 1");
    expect(labourWork("printer_roll", { machine: "  " })).toBe("Printer Roll");
    expect(labourWork("printer_fb", { machine: "Arizona" })).toBe("Printer FB · Arizona");
    expect(labourWork("finishing", { machine: "X" })).toBe("Finishing / Packaging");
    expect(labourWork("general", {})).toBe("General");
  });

  it("name is the first name", () => {
    expect(firstName("Ira Mendoza")).toBe("Ira");
    expect(firstName("  Mike  ")).toBe("Mike");
  });
});

describe("mergeLabourFills", () => {
  const fill = (version: number, index: number, name: string) => ({ version, index, row: { name, work: "Printer Roll", hrs: "", date: "2026-12-08" } });

  it("keeps rows filled after the draft's version", () => {
    const mine = rows({ name: "Ann", work: "Design" });
    const r = mergeLabourFills(mine, 3, 5, [fill(4, 1, "Ira"), fill(5, 2, "Mike")]);
    expect(r?.map((x) => x.name)).toEqual(["Ann", "Ira", "Mike", "", "", "", "", ""]);
  });

  it("ignores fills the draft already had, and rows already typed the same", () => {
    const mine = rows({ name: "Ira", work: "Printer Roll", date: "2026-12-08" });
    const r = mergeLabourFills(mine, 3, 5, [fill(2, 0, "Old"), fill(4, 0, "Ira"), fill(5, 1, "Mike")]);
    expect(r?.map((x) => x.name)).toEqual(["Ira", "Mike", "", "", "", "", "", ""]);
  });

  it("two identical fills (same person, same area, same day) both survive", () => {
    const r = mergeLabourFills(rows(), 3, 5, [fill(4, 0, "Ira"), fill(5, 1, "Ira")]);
    expect(r?.map((x) => x.name).slice(0, 3)).toEqual(["Ira", "Ira", ""]);
    // An editor that already had the first fill only adds the second.
    const had = rows({ name: "Ira", work: "Printer Roll", date: "2026-12-08" });
    expect(mergeLabourFills(had, 4, 5, [fill(4, 0, "Ira"), fill(5, 1, "Ira")])?.map((x) => x.name).slice(0, 3)).toEqual(["Ira", "Ira", ""]);
  });

  it("never overwrites a hand-written row: the fill goes to the next empty one", () => {
    const mine = rows({ name: "Ann" }, { name: "Bob" });
    const r = mergeLabourFills(mine, 3, 4, [fill(4, 0, "Ira")]);
    expect(r?.map((x) => x.name).slice(0, 3)).toEqual(["Ann", "Bob", "Ira"]);
  });

  it("drops a fill when the hand-written table is full", () => {
    const mine = Array.from({ length: LABOUR_ROWS }, (_, i) => ({ ...empty(), name: `P${i}` }));
    expect(mergeLabourFills(mine, 3, 4, [fill(4, 0, "Ira")])).toEqual(mine);
  });

  it("returns null when a version in between was not a labour fill", () => {
    expect(mergeLabourFills(rows(), 3, 5, [fill(5, 0, "Ira")])).toBeNull();
    expect(mergeLabourFills(rows(), 5, 4, [])).toBeNull();
  });

  it("same version: nothing to merge", () => {
    const mine = rows({ name: "Ann" });
    expect(mergeLabourFills(mine, 4, 4, [])).toEqual(mine);
  });
});

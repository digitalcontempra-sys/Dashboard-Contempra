import { describe, expect, it } from "vitest";
import {
  cancelStamp,
  computeTotals,
  emptyForm,
  formFromDocket,
  stripPrices,
  summarizeBody,
  toSheetCells,
  type DocketForm,
} from "../../src/shared/docketForm";

const base = (): DocketForm => ({
  ...emptyForm("2026-10-19", "Ana"),
  forName: "Encore Lounge",
  address: "123 Main St",
  salesperson: "JB",
  body: "exterior letters?\ninterior sign",
});

describe("emptyForm", () => {
  it("prefills date, order taker and fixed table sizes", () => {
    const f = emptyForm("2026-10-19", "Ana");
    expect(f.date).toBe("2026-10-19");
    expect(f.orderTakenBy).toBe("Ana");
    expect(f.labour).toHaveLength(8);
    expect(f.materials).toHaveLength(7);
    expect(f.required).toEqual({ kind: "none" });
    expect(f.gst).toBeNull();
  });
});

describe("computeTotals", () => {
  it("adds costs, delivery, GST 5% and PST 7%", () => {
    const f = base();
    f.materials[0].cost = "100";
    f.materials[1].cost = "50.5";
    f.delivery = "10";
    f.deposit = "50";
    expect(computeTotals(f)).toEqual({
      total: 150.5,
      delivery: 10,
      deposit: 50,
      subtotal: 160.5,
      gst: 8.03,
      pst: 11.24,
      grandTotal: 179.77,
      balanceDue: 129.77,
    });
  });
  it("uses a GST override", () => {
    const f = base();
    f.materials[0].cost = "$1,000";
    f.gst = "0";
    expect(computeTotals(f)).toMatchObject({ total: 1000, gst: 0, pst: 70, grandTotal: 1070 });
  });
});

describe("summarizeBody", () => {
  it("joins non-empty lines", () => {
    expect(summarizeBody("exterior letters?\n\n  interior sign\nawning decal")).toBe(
      "exterior letters? / interior sign / awning decal",
    );
  });
  it("cuts long bodies at 200 characters with an ellipsis", () => {
    const s = summarizeBody("word ".repeat(100));
    expect(s.length).toBeLessThanOrEqual(200);
    expect(s.endsWith("…")).toBe(true);
  });
});

describe("toSheetCells", () => {
  it("create writes the full row with flags off", () => {
    const f = base();
    f.required = { kind: "text", text: "Rush" };
    const c = toSheetCells(f, "91488", "create");
    expect(c).toMatchObject({
      A: 46314,
      B: "Rush",
      C: 91488,
      D: false,
      E: false,
      G: "Encore Lounge",
      H: "exterior letters? / interior sign",
      I: "123 Main St",
      J: "JB",
      L: false,
    });
    expect(c).not.toHaveProperty("M");
  });
  it("writes the priority text; an old RUSH / ASAP / NOW is written as Rush", () => {
    const f = base();
    f.required = { kind: "text", text: "Low Priority" };
    expect(toSheetCells(f, "91488", "create").B).toBe("Low Priority");
    f.required = { kind: "text", text: "Priority" };
    expect(toSheetCells(f, "91488", "create").B).toBe("Priority");
    f.required = { kind: "text", text: "ASAP" as never };
    expect(toSheetCells(f, "91488", "create").B).toBe("Rush");
    f.required = { kind: "text", text: "" as never };
    expect(toSheetCells(f, "91488", "create").B).toBe("");
  });
  it("writes a required date as a serial", () => {
    const f = base();
    f.required = { kind: "date", date: "2026-10-21" };
    expect(toSheetCells(f, "1", "create").B).toBe(46316);
  });
  it("edit never touches C, D, E, L and skips empty M and N", () => {
    const c = toSheetCells(base(), "91488", "edit");
    for (const k of ["C", "D", "E", "L", "M", "N"]) expect(c).not.toHaveProperty(k);
  });
  it("joins quote and PO into N", () => {
    const f = base();
    f.quoteNo = "1234";
    f.poNo = "5678";
    f.invoiceNo = "151409";
    const c = toSheetCells(f, "1", "edit");
    expect(c.N).toBe("Q 1234 / PO 5678");
    expect(c.M).toBe("151409");
  });
});

describe("cancelStamp", () => {
  it("formats like the sheet", () => {
    expect(cancelStamp(new Date("2026-11-05T18:00:00Z"))).toBe("CANCEL 5-NOV-26");
  });
});

describe("stripPrices", () => {
  it("removes every price but keeps the rest", () => {
    const f = base();
    f.materials[0] = { name: "IJ35", cost: "100" };
    f.delivery = "10";
    f.deposit = "5";
    f.gst = "3";
    const s = stripPrices(f);
    expect(s.materials[0]).toEqual({ name: "IJ35", cost: "" });
    expect([s.delivery, s.deposit, s.gst, s.pst]).toEqual(["", "", null, null]);
    expect(s.forName).toBe("Encore Lounge");
  });
});

describe("formFromDocket", () => {
  it("prefills from sheet data", () => {
    const f = formFromDocket(
      {
        workOrder: "91376", customer: "Encore Lounge", project: "4x exterior letters", accountManager: "JB",
        dateIso: "2026-10-13", dueIso: null, dueRaw: "RUSH", status: "active", billing: "not_billed",
        bucket: "rush_today", section: "rush_today", readySince: null, overdue: false, sheetRow: 5, dateRaw: null, comp: false, hold: false, seq: null,
        address: "Portage Ave", roleNote: null, inv: false, invDateRaw: null, quotePo: "PO 30451", notes: null,
        link: null, syncedAt: "",
      },
    );
    expect(f).toMatchObject({
      forName: "Encore Lounge",
      address: "Portage Ave",
      date: "2026-10-13",
      salesperson: "JB",
      body: "4x exterior letters",
      poNo: "30451",
      orderTakenBy: "",
      required: { kind: "text", text: "Rush" },
    });
  });

  it("reads the priority from the sheet's Due Date", () => {
    const d = (dueRaw: string) =>
      formFromDocket({
        workOrder: "1", customer: null, project: null, accountManager: null, dateIso: "2026-10-13", dueIso: null, dueRaw,
        status: "active", billing: "not_billed", bucket: "upcoming", section: "upcoming", readySince: null, overdue: false, sheetRow: 5,
        dateRaw: null, comp: false, hold: false, seq: null, address: null, roleNote: null, inv: false, invDateRaw: null, quotePo: null,
        notes: null, link: null, syncedAt: "",
      }).required;
    expect(d("low priority")).toEqual({ kind: "text", text: "Low Priority" });
    expect(d("Priority")).toEqual({ kind: "text", text: "Priority" });
    expect(d("ASAP")).toEqual({ kind: "text", text: "Rush" });
    expect(d("call first")).toEqual({ kind: "none" });
  });

describe("amounts with $ and commas", () => {
  it("parses delivery and deposit like costs", () => {
    const f = base();
    f.delivery = "$1,200";
    f.deposit = "1,000.50";
    expect(computeTotals(f)).toMatchObject({ delivery: 1200, deposit: 1000.5, subtotal: 1200 });
  });
});
});

describe("TOTAL override", () => {
  it("uses a typed TOTAL instead of the sum of costs", () => {
    const f = base();
    f.materials[0].cost = "100";
    f.totalOverride = "500";
    expect(computeTotals(f)).toMatchObject({ total: 500, subtotal: 500, gst: 25, pst: 35, grandTotal: 560 });
  });
  it("strips the typed TOTAL for staff", () => {
    const f = base();
    f.totalOverride = "500";
    expect(stripPrices(f).totalOverride).toBeNull();
  });
});

describe("formatMoneyInput", () => {
  it("formats typed amounts as Canadian dollars", async () => {
    const { formatMoneyInput } = await import("../../src/shared/docketForm");
    expect(formatMoneyInput("1222")).toBe("$1,222.00");
    expect(formatMoneyInput("1,000.5")).toBe("$1,000.50");
    expect(formatMoneyInput("$12.345")).toBe("$12.35");
    expect(formatMoneyInput("  ")).toBe("");
    expect(formatMoneyInput("ask Jeff")).toBe("ask Jeff");
  });
});

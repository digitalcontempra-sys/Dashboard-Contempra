import { describe, expect, it } from "vitest";
import {
  AREA_LABEL,
  AREA_TOKEN,
  CARD_FIELDS,
  ROLE_LABEL,
  ROLE_ORDER,
  areaCellText,
  continueBlocker,
  fieldsSummary,
  normalizeJob,
  sanitizeFields,
  stageText,
} from "../../src/shared/cards";

const ctx = { proofRequired: false };
const msg = (roleId: string, f: Record<string, string | boolean | null>, c = ctx) => continueBlocker(roleId, f, c)?.message ?? null;

describe("continueBlocker", () => {
  it("laminate needs Laminated", () => {
    expect(msg("laminate_roll", {})).toBe('Mark "Laminated" to continue');
    expect(msg("laminate_roll", { laminated: true })).toBeNull();
  });
  it("printer roll: missing file blocks and suggests Design", () => {
    const b = continueBlocker("printer_roll", { printed: true, file: "missing" }, ctx);
    expect(b).toEqual({ message: "File is missing. Send it back to Design.", sendBackToDesign: true });
    expect(msg("printer_roll", { printed: true })).toBe("Choose File: OK or Missing");
    expect(msg("printer_roll", { printed: true, file: "ok" })).toBeNull();
  });
  it("printer FB needs sheet kind, size and quantity", () => {
    expect(msg("printer_fb", { printed: true, file: "ok" })).toBe('Choose "New sheet" or "Cut off"');
    expect(msg("printer_fb", { printed: true, file: "ok", sheetKind: "cutoff" })).toBe("Enter the size and quantity");
    expect(msg("printer_fb", { printed: true, file: "ok", sheetKind: "cutoff", sheetSize: "4x8", sheetQty: "2" })).toBeNull();
  });
  it("colex: cut file missing blocks", () => {
    const b = continueBlocker("colex", { completed: true, cutFileMissing: true }, ctx);
    expect(b).toEqual({ message: "Cut file is missing. Send it back to Design.", sendBackToDesign: true });
    expect(msg("colex", {})).toBe('Mark "Completed" to continue');
  });
  it("finishing needs Ready/Shipped and where it was left", () => {
    expect(msg("finishing", { packaged: "almost", leftAt: "Rack 3" })).toBe('Set Packaged to "Ready" or "Shipped" to continue');
    expect(msg("finishing", { packaged: "ready", leftAt: "" })).toBe('Fill in "I left this job at…" to continue');
    expect(msg("finishing", { packaged: "shipped", leftAt: "Rack 3" })).toBeNull();
  });
  it("finishing has optional Photos right under where it was left; photos never block", () => {
    const keys = CARD_FIELDS.finishing.map((f) => f.key);
    expect(keys.slice(keys.indexOf("leftAt"))).toEqual(["leftAt", "photos"]);
    expect(CARD_FIELDS.finishing.find((f) => f.key === "photos")).toEqual({ key: "photos", label: "Photos", kind: "photos" });
    expect(CARD_FIELDS.finishing.find((f) => f.key === "leftAt")).toMatchObject({ label: "I left this job at…", kind: "text", required: true });
    expect(msg("finishing", { packaged: "ready", leftAt: "Rack 3", photos: "0" })).toBeNull();
    expect(msg("finishing", { packaged: "ready", photos: "2" })).toBe('Fill in "I left this job at…" to continue');
  });
  it("designer needs Designed or Exported (one is enough) and the file name; Proof approved only when proof is required", () => {
    const ready = { designed: true, file: "ACME-sign.pdf" };
    expect(msg("designer", {})).toBe('Mark "Designed" or "Exported" to continue');
    expect(msg("designer", { designed: true })).toBe('Fill in "File name" to continue');
    expect(msg("designer", { exported: true, file: "A.pdf" })).toBeNull();
    expect(msg("designer", { designed: true, exported: true, file: " " })).toBe('Fill in "File name" to continue');
    expect(msg("designer", ready)).toBeNull();
    expect(msg("designer", ready, { proofRequired: true })).toBe('Mark "Proof approved" to continue');
  });
  it("designer fields: Designed and Exported first, then the file name", () => {
    expect(CARD_FIELDS.designer.map((f) => [f.key, f.label, f.required ?? false])).toEqual([
      ["designed", "Designed", false],
      ["exported", "Exported", false],
      ["sentProof", "Sent proof", false],
      ["proofApproved", "Proof approved", false],
      ["onHold", "On hold", false],
      ["note", "Note", false],
      ["file", "File name", true],
    ]);
  });
  it("installer needs Installed", () => {
    expect(msg("installer", {})).toBe('Mark "Installed" to continue');
  });
  it("Measure needs Measured", () => {
    expect(AREA_LABEL.measure).toBe("Measure");
    expect(ROLE_LABEL.measure).toBe("Measure");
    expect(CARD_FIELDS.measure.map((f) => `${f.label}:${f.kind}${f.required ? "*" : ""}`)).toEqual([
      "Site checked:check",
      "Measured:check*",
      "Measurements:text",
      "Address:text",
      "Date:date",
      "Crew:text",
      "Photos:photos",
      "Notes:text",
    ]);
    expect(msg("measure", {})).toBe('Mark "Measured" to continue');
    expect(msg("measure", { measured: true })).toBeNull();
    expect(fieldsSummary("measure", { measured: true, measurements: "24 x 32 in" })).toBe("Measured ✓ · Measurements: 24 x 32 in");
  });
  it("Sub Contract is the last area and needs who, what and Received back", () => {
    expect(ROLE_ORDER.at(-1)).toBe("subcontract");
    expect(AREA_LABEL.subcontract).toBe("Sub Contract");
    expect(ROLE_LABEL.subcontract).toBe("Sub Contract");
    expect(AREA_TOKEN.subcontract).toBe("area-subcontract");
    expect(CARD_FIELDS.subcontract.map((f) => `${f.label}:${f.kind}${f.required ? "*" : ""}`)).toEqual([
      "Subcontractor:text*",
      "Work sent:text*",
      "Sent out:date",
      "Expected back:date",
      "Received back:check*",
      "Notes:text",
    ]);
    expect(msg("subcontract", {})).toBe('Mark "Received back" to continue');
    expect(msg("subcontract", { receivedBack: true })).toBe('Fill in "Subcontractor" to continue');
    expect(msg("subcontract", { receivedBack: true, subcontractor: "ABC Signs", workSent: "  " })).toBe('Fill in "Work sent" to continue');
    expect(msg("subcontract", { receivedBack: true, subcontractor: "ABC Signs", workSent: "Channel letters" })).toBeNull();
  });
});

describe("Contour Cut", () => {
  it("needs Cut, and a missing cut file sends it back to Design", () => {
    expect(msg("contour_cut", {})).toBe('Mark "Cut" to continue');
    expect(continueBlocker("contour_cut", { cut: true, cutFileMissing: true }, ctx)).toEqual({
      message: "Cut file is missing. Send it back to Design.",
      sendBackToDesign: true,
    });
    expect(msg("contour_cut", { cut: true })).toBeNull();
    expect(sanitizeFields("contour_cut", { cut: true, cutFileMissing: false, note: "ok", machine: "x" })).toEqual({
      cut: true,
      cutFileMissing: false,
      note: "ok",
    });
  });
  it("is named Contour Cut and sorts after Laminate", () => {
    expect(stageText([{ roleId: "liquid_lam" }, { roleId: "contour_cut" }], false)).toBe("Contour Cut, Liquid Lam");
  });
});

describe("normalizeJob", () => {
  it("first non-done becomes active, the rest waiting", () => {
    const out = normalizeJob([
      { step: 0, status: "done" as const },
      { step: 1, status: "waiting" as const },
      { step: 2, status: "active" as const },
    ]);
    expect(out.map((c) => c.status)).toEqual(["done", "active", "waiting"]);
  });
  it("keeps a valid job unchanged (same objects)", () => {
    const input = [
      { step: 0, status: "active" as const },
      { step: 1, status: "waiting" as const },
      { step: 2, status: "waiting" as const },
    ];
    const out = normalizeJob(input);
    expect(out.map((c) => c.status)).toEqual(["active", "waiting", "waiting"]);
    out.forEach((c, i) => expect(c).toBe(input[i]));
  });
  it("done work stays done after a step is inserted before it", () => {
    const out = normalizeJob([
      { step: 0, status: "waiting" as const },
      { step: 1, status: "done" as const },
      { step: 2, status: "waiting" as const },
    ]);
    expect(out.map((c) => c.status)).toEqual(["active", "done", "waiting"]);
  });
  it("sorts by step", () => {
    const out = normalizeJob([
      { step: 1, status: "waiting" as const },
      { step: 0, status: "waiting" as const },
    ]);
    expect(out.map((c) => [c.step, c.status])).toEqual([
      [0, "active"],
      [1, "waiting"],
    ]);
  });
});

describe("sanitizeFields", () => {
  it("keeps known keys, coerces checks, caps text", () => {
    const f = sanitizeFields("colex", { completed: "yes", evil: 1, note: "x".repeat(600) });
    expect(f).toEqual({ completed: true, note: "x".repeat(500) });
  });
  it("drops choice values outside the options", () => {
    expect(sanitizeFields("printer_roll", { file: "maybe" })).toEqual({ file: null });
    expect(sanitizeFields("printer_roll", { file: "ok" })).toEqual({ file: "ok" });
  });
  it("unknown role gives empty fields", () => {
    expect(sanitizeFields("nope", { a: 1 })).toEqual({});
  });
});

describe("fieldsSummary", () => {
  it("joins set fields in order", () => {
    expect(
      fieldsSummary("printer_roll", { printed: true, machine: "HP Latex 800", material: "IJ35", lengthFt: "24", file: null }),
    ).toBe("Printed ✓ · Machine: HP Latex 800 · Material used: IJ35 · Material length (LN FT): 24");
  });
  it("uses option labels for choices", () => {
    expect(fieldsSummary("finishing", { packaged: "almost" })).toBe("Packaged: Almost Ready");
  });
});

describe("areaCellText", () => {
  const base = { returnedReason: null, claimedByName: null, doneByName: null, doneAt: null, fields: {}, roleId: "printer_roll" };
  it("covers every state", () => {
    expect(areaCellText(null)).toBe("—");
    expect(areaCellText({ ...base, status: "waiting" })).toBe("Pending");
    expect(areaCellText({ ...base, status: "active" })).toBe("Active · Team");
    expect(areaCellText({ ...base, status: "active", claimedByName: "Seb Bastian" })).toBe("Active · Seb");
    expect(areaCellText({ ...base, status: "active", returnedReason: "Cut file missing" })).toBe("Returned · Cut file missing");
    expect(
      areaCellText({ ...base, status: "done", doneByName: "Seb Bastian", doneAt: "2026-11-09T20:00:00Z", roleId: "finishing", fields: { packaged: "shipped" } }),
    ).toBe("✓ Seb 11/09 · Shipped");
  });
  it("uses the Winnipeg date", () => {
    expect(areaCellText({ ...base, status: "done", doneByName: "Erin", doneAt: "2026-11-10T03:00:00Z" })).toBe("✓ Erin 11/09");
  });
});

describe("stageText", () => {
  it("lists active areas in role order", () => {
    expect(stageText([{ roleId: "colex" }, { roleId: "printer_roll" }], false)).toBe("Print Roll, Colex");
    expect(stageText([{ roleId: "colex" }, { roleId: "colex" }], false)).toBe("Colex");
    expect(stageText([], true)).toBe("Done");
    expect(stageText([], false)).toBe("—");
  });
});

describe("AREA_TOKEN", () => {
  it("gives every area its own color token", () => {
    const tokens = ROLE_ORDER.map((r) => AREA_TOKEN[r]);
    expect(tokens.every(Boolean)).toBe(true);
    expect(new Set(tokens).size).toBe(ROLE_ORDER.length);
    expect(AREA_TOKEN.laminate_roll).toBe("area-laminate");
  });
});

describe("installer photos field", () => {
  it("is set by the server only, and shows as a count", () => {
    expect(sanitizeFields("installer", { photos: "99", note: "ok" })).toEqual({ note: "ok" });
    expect(fieldsSummary("installer", { installed: true, photos: "3" })).toBe("Installed ✓ · Photos: 3");
    expect(fieldsSummary("installer", { photos: "0" })).toBe("");
  });
});

describe("date fields", () => {
  it("installer Date only keeps a calendar date (YYYY-MM-DD)", () => {
    expect(sanitizeFields("installer", { date: "2026-11-12" })).toEqual({ date: "2026-11-12" });
    expect(sanitizeFields("installer", { date: "next tuesday" })).toEqual({ date: null });
    expect(sanitizeFields("installer", { date: "12/11/2026" })).toEqual({ date: null });
  });
});

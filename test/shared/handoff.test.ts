import { describe, expect, it } from "vitest";
import { AREA_LABEL, ROLE_LABEL } from "../../src/shared/cards";
import { approvalBlocker, approvalKind, canWorkIn, GENERAL_ROLE, parseTargets, reassignChoices, STAGE_STATUS, CLIENT_STATUS } from "../../src/shared/handoff";

const people = [
  { id: 1, name: "Ira Doe", roles: ["designer", "printer_roll"] },
  { id: 2, name: "Sebastian", roles: ["printer_fb"] },
  { id: 3, name: "Mike", roles: [] },
];

describe("approvalKind", () => {
  it("designer sends proofs; printers and laminators send samples", () => {
    expect(approvalKind("designer")).toBe("proof");
    for (const r of ["printer_roll", "printer_fb", "laminate_roll", "liquid_lam"]) expect(approvalKind(r)).toBe("sample");
    expect(approvalKind("finishing")).toBeNull();
    expect(approvalKind(GENERAL_ROLE)).toBeNull();
  });
});

describe("approvalBlocker", () => {
  it("a proof needs Designed or Exported and the file name; a sample needs nothing", () => {
    expect(approvalBlocker("designer", {})).toBe('Mark "Designed" or "Exported" to send a proof');
    expect(approvalBlocker("designer", { exported: true, file: "A.pdf" })).toBeNull();
    expect(approvalBlocker("designer", { designed: true, file: "" })).toBe('Fill in "File name" to send a proof');
    expect(approvalBlocker("designer", { designed: true, file: "A.pdf" })).toBeNull();
    expect(approvalBlocker("printer_roll", {})).toBeNull();
  });
});

describe("CLIENT_STATUS", () => {
  it("names the wait for the client as the sheet shows it", () => {
    expect(CLIENT_STATUS).toEqual({ proof: "Waiting for design approval", sample: "Waiting for sample approval" });
  });
});

describe("STAGE_STATUS", () => {
  it("names each creator state as the sheet shows it", () => {
    expect(STAGE_STATUS).toEqual({
      ready_to_close: "Ready to close",
      waiting_design: "Waiting for design approval",
      waiting_sample: "Waiting for sample approval",
    });
  });
});

describe("general area", () => {
  it("has a label", () => {
    expect(ROLE_LABEL.general).toBe("General");
    expect(AREA_LABEL.general).toBe("General");
  });
});

describe("parseTargets", () => {
  it("keeps a chosen area and trims the note", () => {
    expect(parseTargets([{ userId: 1, roleId: "printer_roll", instruction: "  Print 2 banners " }], people)).toEqual([
      { userId: 1, roleId: "printer_roll", instruction: "Print 2 banners" },
    ]);
  });

  it("gives a person without areas a general card", () => {
    expect(parseTargets([{ userId: 3, roleId: null, instruction: "Call client" }], people)[0].roleId).toBe("general");
  });

  it("a person with one area gets it when none is chosen", () => {
    expect(parseTargets([{ userId: 2, instruction: "Cut" }], people)[0].roleId).toBe("printer_fb");
  });

  it("refuses an area the person does not have, or none for a person with several", () => {
    expect(() => parseTargets([{ userId: 2, roleId: "designer", instruction: "x" }], people)).toThrow("Choose an area for Sebastian.");
    expect(() => parseTargets([{ userId: 1, instruction: "x" }], people)).toThrow("Choose an area for Ira Doe.");
  });

  it("the note is optional", () => {
    expect(parseTargets([{ userId: 2, roleId: "printer_fb", instruction: "  " }], people)).toEqual([{ userId: 2, roleId: "printer_fb", instruction: "" }]);
    expect(parseTargets([{ userId: 2, roleId: "printer_fb" }], people)).toEqual([{ userId: 2, roleId: "printer_fb", instruction: "" }]);
  });

  it("requires at least one known person", () => {
    expect(() => parseTargets([], people)).toThrow("Choose at least one person.");
    expect(() => parseTargets("x", people)).toThrow("Choose at least one person.");
    expect(() => parseTargets([{ userId: 99, roleId: null, instruction: "x" }], people)).toThrow("Choose at least one person.");
  });

  it("drops a repeated person and area", () => {
    const t = { userId: 2, roleId: "printer_fb", instruction: "a" };
    expect(parseTargets([t, { ...t, instruction: "b" }], people)).toHaveLength(1);
  });

  it("caps the note at 300 characters", () => {
    expect(parseTargets([{ userId: 2, instruction: "x".repeat(400) }], people)[0].instruction).toHaveLength(300);
  });
});

describe("reassign rules", () => {
  it("canWorkIn: a person works in their areas; General is for people without an area of their own", () => {
    expect(canWorkIn(["designer", "printer_roll"], "designer")).toBe(true);
    expect(canWorkIn(["printer_fb"], "designer")).toBe(false);
    expect(canWorkIn([], GENERAL_ROLE)).toBe(true);
    expect(canWorkIn(["subcontract"], GENERAL_ROLE)).toBe(true);
    expect(canWorkIn(["designer"], GENERAL_ROLE)).toBe(false);
  });

  it("reassignChoices: people and teams of the same area, without whoever has the card now", () => {
    const staff = [
      { id: 1, roles: ["installer"] },
      { id: 2, roles: ["installer", "measure"] },
      { id: 3, roles: ["designer"] },
    ];
    const teams = [
      { id: 7, roleId: "installer" },
      { id: 8, roleId: "installer" },
      { id: 9, roleId: "measure" },
    ];
    expect(reassignChoices(staff, teams, { roleId: "installer", assigneeIds: [1], teamId: null })).toEqual({ people: [2], teams: [7, 8] });
    expect(reassignChoices(staff, teams, { roleId: "installer", assigneeIds: [1, 2], teamId: 7 })).toEqual({ people: [1, 2], teams: [8] });
    expect(reassignChoices(staff, teams, { roleId: "designer", assigneeIds: [3], teamId: null })).toEqual({ people: [], teams: [] });
  });
});

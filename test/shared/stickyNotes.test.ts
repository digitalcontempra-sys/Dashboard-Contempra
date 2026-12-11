import { describe, expect, it } from "vitest";
import { orderNotes, stickyNotesCell } from "../../src/shared/stickyNotes";

const n = (id: number, over: Partial<Parameters<typeof stickyNotesCell>[0][number]> = {}) => ({
  id,
  note: `note ${id}`,
  status: "open" as "open" | "done",
  createdAt: `2026-12-0${id}T10:00:00Z`,
  doneAt: null as string | null,
  code: "JB" as string | null,
  authorName: "Jeff Bates",
  ...over,
});

describe("docket sticky notes", () => {
  it("orders open notes newest first, then done ones by latest Done", () => {
    const list = [
      n(1),
      n(2, { status: "done", doneAt: "2026-12-05T00:00:00Z" }),
      n(3),
      n(4, { status: "done", doneAt: "2026-12-08T00:00:00Z" }),
    ];
    expect(orderNotes(list).map((x) => x.id)).toEqual([3, 1, 4, 2]);
  });

  it("writes one line per note: code (else first name), done ones with a check", () => {
    const cell = stickyNotesCell([
      n(1, { note: "waiting for install location" }),
      n(2, { status: "done", doneAt: "2026-12-05T00:00:00Z", note: "call client", code: null, authorName: "Mike  Ross" }),
      n(3, { note: "line one\nline two" }),
    ]);
    expect(cell).toBe("JB: line one line two\nJB: waiting for install location\n✓ Mike: call client");
  });

  it("is empty without notes", () => {
    expect(stickyNotesCell([])).toBe("");
  });
});

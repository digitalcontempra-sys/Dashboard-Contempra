import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CardEventDTO } from "../../src/shared/types";
import { cardOf, DESIGN_READY, handDocket, move, put, setDesignFields, setupCards, teardownCards } from "./cardHelpers";
import { api } from "./helpers";

let s: Awaited<ReturnType<typeof setupCards>>;
beforeEach(async () => {
  s = await setupCards();
});
afterEach(teardownCards);

const history = async (id: number, cookie: string) => {
  const res = await api(`/api/cards/${id}/history`, { cookie });
  expect(res.status).toBe(200);
  return (await res.json()) as CardEventDTO[];
};

describe("Card history", () => {
  it("shows the whole docket's moves on the card, marks this card's steps, and leaves out field updates", async () => {
    const ira = await s.staffWith("ira", "designer");
    const erin = await s.staffWith("erin", "laminate_roll");
    const d = await handDocket(s.manager, [{ userId: s.ids.ira, instruction: "Logo" }]);
    const wo = d.workOrder;
    const design = await cardOf(wo, s.ids.ira);
    expect((await put(`/api/cards/${design.id}/fields`, ira, { fields: { file: "logo.ai" }, version: design.version })).status).toBe(200);
    await setDesignFields(wo, DESIGN_READY);
    await move(await cardOf(wo, s.ids.ira), "continue", ira, { to: [{ userId: s.ids.erin, instruction: "Laminate" }] });
    const lam = await cardOf(wo, s.ids.erin);
    await move(lam, "claim", erin);

    const h = await history(lam.id, erin);
    expect(h.map((e) => `${e.area} · ${e.user} · ${e.detail}${e.thisCard ? " ·*" : ""}`)).toEqual([
      "Design · mgr · Arrived",
      "Design · ira · Continue → erin",
      "Laminate · ira · Arrived ·*",
      "Laminate · erin · I'm on it ·*",
    ]);
    expect(h.every((e) => e.action !== "field")).toBe(true);
    expect(typeof h[0].at).toBe("string");
  });

  it("is only for whoever can open the card; managers see any", async () => {
    const ira = await s.staffWith("ira", "designer");
    const erin = await s.staffWith("erin", "laminate_roll");
    const d = await handDocket(s.manager, [{ userId: s.ids.ira, instruction: "Logo" }]);
    const design = await cardOf(d.workOrder, s.ids.ira);
    expect((await history(design.id, ira)).length).toBeGreaterThan(0);
    expect((await history(design.id, s.manager)).length).toBeGreaterThan(0);
    const res = await api(`/api/cards/${design.id}/history`, { cookie: erin });
    expect(res.status).toBe(404);
    expect((await api(`/api/cards/999999/history`, { cookie: ira })).status).toBe(404);
  });
});

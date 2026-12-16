import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CardEventDTO } from "../../src/shared/types";
import { CardView } from "../../src/web/cards/CardView";
import { Providers } from "../../src/web/providers";
import { makeCard } from "./cardFixtures";
import { mockApi, staffUser } from "./mockApi";

afterEach(() => vi.unstubAllGlobals());

const events: CardEventDTO[] = [
  { at: "2026-07-14T14:37:00.000Z", area: "Design", user: "Ira Lopez", action: "continued", detail: "Continue → Erin", thisCard: false },
  { at: "2026-07-14T15:00:00.000Z", area: "Laminate", user: "Erin Ross", action: "sent_back", detail: "Sent back to Ira Lopez · Cut file missing", thisCard: false },
  { at: "2026-07-14T16:05:00.000Z", area: "Laminate", user: "Ira Lopez", action: "activated", detail: "Arrived", thisCard: true },
  { at: "2026-07-14T16:30:00.000Z", area: "Laminate", user: "Ira Lopez", action: "sent_back", detail: "Sent back to Erin Ross · Wrong size", thisCard: true },
];

function show() {
  const card = makeCard();
  const api = mockApi({
    "GET /api/auth/me": () => staffUser,
    [`POST /api/cards/${card.id}/seen`]: () => ({ ok: true }),
    [`GET /api/cards/${card.id}/history`]: () => events,
  });
  render(
    <MemoryRouter>
      <Providers>
        <CardView card={card} onClose={vi.fn()} />
      </Providers>
    </MemoryRouter>,
  );
  return { ...api, card };
}

describe("Card history", () => {
  it("is closed until tapped, then lists the docket's moves in Winnipeg time", async () => {
    const { calls, card } = show();
    const toggle = screen.getByRole("button", { name: "History" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(calls.some((c) => c.url.pathname.endsWith("/history"))).toBe(false);

    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const list = await screen.findByRole("list", { name: "Card history" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(items[0]).toHaveTextContent("Jul 14, 9:37 AM · Design · Ira Lopez · Continue → Erin");
    expect(items[1]).toHaveClass("text-danger");
    expect(items[2]).toHaveTextContent("This card");
    expect(items[0]).not.toHaveTextContent("This card");
    expect(items[3]).toHaveClass("text-danger");
    expect(items[3]).not.toHaveClass("text-text");
    expect(calls.filter((c) => c.url.pathname === `/api/cards/${card.id}/history`)).toHaveLength(1);

    await userEvent.click(toggle);
    expect(screen.queryByRole("list", { name: "Card history" })).toBeNull();
  });
});

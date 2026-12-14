import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CardDTO } from "../../src/shared/types";
import { CardTile } from "../../src/web/cards/CardTile";
import { Providers } from "../../src/web/providers";
import { makeCard } from "./cardFixtures";
import { mockApi, staffUser } from "./mockApi";

afterEach(() => vi.unstubAllGlobals());

function tile(card: CardDTO) {
  mockApi({ "GET /api/auth/me": () => staffUser });
  render(
    <MemoryRouter>
      <Providers>
        <CardTile card={card} onOpen={() => undefined} />
      </Providers>
    </MemoryRouter>,
  );
}

describe("CardTile", () => {
  it("shows the file name and that the card waits for the client", () => {
    const card = makeCard();
    tile({ ...card, waitingClient: "sample", header: { ...card.header, fileName: "ACME-front.ai" } });
    expect(screen.getByText("ACME-front.ai")).toBeInTheDocument();
    expect(screen.getByText("Waiting for client")).toBeInTheDocument();
  });
});

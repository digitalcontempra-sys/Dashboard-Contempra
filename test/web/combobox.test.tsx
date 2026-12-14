import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Combobox } from "../../src/web/components/Combobox";

function Harness({ initial = "" }: { initial?: string }) {
  const [v, setV] = useState(initial);
  return (
    <>
      <label htmlFor="mat">Material</label>
      <Combobox id="mat" value={v} onChange={setV} options={["Clear", "Duratrans", "Frontlit Banner", "Regular Mesh"]} />
      <output>{v}</output>
    </>
  );
}

describe("Combobox", () => {
  it("the arrow is always there and opens / closes the list", async () => {
    render(<Harness />);
    const arrow = screen.getByRole("button", { name: "Show options" });
    expect(screen.queryByRole("listbox")).toBeNull();
    await userEvent.click(arrow);
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Clear", "Duratrans", "Frontlit Banner", "Regular Mesh"]);
    expect(screen.getByRole("combobox", { name: "Material" })).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(screen.getByRole("button", { name: "Hide options" }));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("typing suggests matches anywhere in the name; clicking one picks it", async () => {
    render(<Harness />);
    await userEvent.type(screen.getByRole("combobox"), "mesh");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Regular Mesh"]);
    await userEvent.click(screen.getByRole("option", { name: "Regular Mesh" }));
    expect(screen.getByRole("status")).toHaveTextContent("Regular Mesh");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("Tab away closes the list", async () => {
    render(<Harness />);
    await userEvent.type(screen.getByRole("combobox"), "c");
    expect(screen.getByRole("listbox")).toBeInTheDocument();
    await userEvent.tab();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("keyboard: arrows move, Enter picks, Escape closes; a value not in the list is kept", async () => {
    render(<Harness />);
    const box = screen.getByRole("combobox");
    await userEvent.type(box, "an");
    await userEvent.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(screen.getByRole("status")).toHaveTextContent("Frontlit Banner");
    await userEvent.clear(box);
    await userEvent.type(box, "Vinyl X");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Vinyl X");
  });
});

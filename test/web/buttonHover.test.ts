import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../../src/web/index.css"), "utf8");
const utility = (name: string) => css.match(new RegExp(`@utility ${name} \\{[^}]*\\}`))?.[0] ?? "";

describe("buttons show they can be clicked", () => {
  it("an enabled button gets the hand cursor; a disabled one does not", () => {
    expect(css).toMatch(/button:not\(:disabled\)[^{]*\{[^}]*cursor: pointer/);
    expect(css).toMatch(/button:disabled[^{]*\{[^}]*cursor: not-allowed/);
  });

  it("every button style lifts on hover only while enabled", () => {
    for (const name of ["btn", "btn-primary", "btn-ghost"]) {
      const rule = utility(name);
      expect(rule, name).toContain("enabled:hover:-translate-y-0.5");
      expect(rule, name).toContain("enabled:hover:shadow-lift");
      expect(rule, name).not.toMatch(/(?<!enabled:)hover:/);
    }
    expect(utility("btn-ghost")).toContain("enabled:hover:ring-accent/40");
  });
});

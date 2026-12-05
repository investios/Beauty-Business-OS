import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("вёрстка кабинета на любой ширине окна", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  it("главный блок кабинета не обнуляет боковые поля, которые даёт .wrap", () => {
    const rule = css.match(/\.owner-main \{[^}]*\}/)![0];
    expect(rule).not.toMatch(/padding:\s*\d+px\s+0\b/);
    expect(rule).toContain("padding-block");
  });
  it("кнопки и пары времени переносятся, а не вылезают", () => {
    expect(css).toMatch(/\.oc-nav \{[^}]*min-width: 0/);
    expect(css).toMatch(/\.sched-pair \{[^}]*flex-wrap: wrap/);
    expect(css).toMatch(/fieldset \{ min-width: 0; \}/);
  });
});

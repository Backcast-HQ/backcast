import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrast, deltaE, GRAPHIC_CONTRAST, TEXT_CONTRAST } from "../src/index.ts";

// Contour's own tokens, as packages/ui/src/styles.css writes them, against the surfaces they're
// drawn on (docs/ui.md, "What each token must clear"). A brand's theme is checked beside this, in
// theme.test.ts. `--disabled` isn't here: WCAG leaves out controls that are turned off.
const css = readFileSync(new URL("../../ui/src/styles.css", import.meta.url), "utf8");

function tokens(selector: string): (name: string) => string {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf("\n}", start));
  const read = new Map(
    [...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2] ?? ""]),
  );
  return (name) => {
    const value = read.get(name);
    if (!value) throw new Error(`${selector} has no --${name}`);
    return value;
  };
}

const PAGES = ["surface", "canvas"];
/** What each must be seen against: 3:1 (WCAG 1.4.11). */
const GRAPHICS: Record<string, readonly string[]> = {
  // A field's border is all that says where it is, on a card or on the page itself.
  "border-strong": PAGES,
  // A secondary button under the pointer, against the page and its own fill.
  "secondary-hover-border": [...PAGES, "secondary-hover"],
  focus: [...PAGES, "sunken", "sidebar"],
  danger: PAGES,
  // Charts and targets are drawn in cards.
  "chart-line": ["surface"],
  target: ["surface"],
  "viz-1": ["surface"],
  "viz-2": ["surface"],
  "viz-3": ["surface"],
  "viz-4": ["surface"],
  "viz-5": ["surface"],
  "viz-6": ["surface"],
};
/** What each must be read on: 4.5:1 (WCAG 1.4.3). */
const TEXT: Record<string, readonly string[]> = {
  text: [...PAGES, "sunken", "sidebar"],
  "text-2": [...PAGES, "sunken", "sidebar"],
  muted: [...PAGES, "sunken", "sidebar", "ghost-hover"],
  action: PAGES,
  "action-text": ["action", "action-hover", "danger", "danger-hover"],
  "nav-active-text": ["nav-active"],
  "target-text": PAGES,
  hit: ["hit-bg"],
  success: [...PAGES, "success-bg"],
  warning: PAGES,
  "warning-text": ["warning-bg"],
  danger: [...PAGES, "danger-bg"],
  "info-text": ["info-bg"],
  "tip-text": ["tip"],
};

for (const [mode, selector] of [
  ["light", ":root"],
  ["dark", ".dark"],
] as const) {
  describe(`Contour's tokens in ${mode} mode`, () => {
    const token = tokens(selector);
    const short = (pairs: Record<string, readonly string[]>, least: number) =>
      Object.entries(pairs).flatMap(([name, on]) =>
        on
          .map((under) => ({ under, ratio: contrast(token(name), token(under)) }))
          .filter(({ ratio }) => ratio < least)
          .map(({ under, ratio }) => `--${name} on --${under}: ${ratio.toFixed(2)}`),
      );

    it("draws borders, the focus ring, charts and targets at 3:1 or more", () => {
      expect(short(GRAPHICS, GRAPHIC_CONTRAST)).toEqual([]);
    });

    it("writes text at 4.5:1 or more", () => {
      expect(short(TEXT, TEXT_CONTRAST)).toEqual([]);
    });

    it("tells a resting border from one hovered, focused, refused or turned off", () => {
      const rest = token("border-strong");
      const page = token("surface");
      // Under the pointer it's stronger, never fainter.
      expect(contrast(token("secondary-hover-border"), page)).toBeGreaterThan(contrast(rest, page));
      // Turned off it's fainter: a button's is --sunken, a select's --border.
      for (const off of ["sunken", "border"]) {
        expect(contrast(token(off), page), off).toBeLessThan(contrast(rest, page) / 1.5);
      }
      for (const other of ["secondary-hover-border", "focus", "danger", "sunken", "border"]) {
        expect(deltaE(token(other), rest), other).toBeGreaterThan(0.05);
      }
    });
  });
}

it("keeps the docs' warning color in step with the kit's", () => {
  const docs = readFileSync(new URL("../../../apps/docs/app/global.css", import.meta.url), "utf8");
  expect(docs).toContain(`--color-fd-warning: ${tokens(":root")("viz-3")};`);
});

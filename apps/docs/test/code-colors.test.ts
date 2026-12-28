import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

// Every color the highlighter gives code is readable on the code block's background (WCAG 1.4.3),
// once global.css has replaced the ones that weren't.
const css = readFileSync(new URL("../app/global.css", import.meta.url), "utf8");
// The highlighter comes with fumadocs, not with this package, so it's found from there.
const fumadocs = createRequire(import.meta.url).resolve("fumadocs-core/source");
const themeOf = async (name: string) =>
  (await import(createRequire(fumadocs).resolve(`@shikijs/themes/${name}`))) as {
    default: {
      fg?: string;
      tokenColors: { scope?: string | string[]; settings: { foreground?: string } }[];
    };
  };

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** A theme's replaced colors, as global.css writes them. */
function replaced(mode: "light" | "dark"): Map<string, string> {
  const rule = new RegExp(
    `--shiki-${mode}:(#[0-9a-f]{6})" i\\] \\{\\s*--shiki-${mode}: (#[0-9a-f]{6})`,
    "gi",
  );
  return new Map([...css.matchAll(rule)].map((m) => [(m[1] ?? "").toLowerCase(), m[2] ?? ""]));
}

describe("the docs' code colors", () => {
  for (const mode of ["light", "dark"] as const) {
    it(`are readable in ${mode} mode`, async () => {
      const [light, dark] = [...css.matchAll(/--color-fd-card: (#[0-9a-f]{6});/gi)].map(
        (m) => m[1],
      );
      const background = (mode === "light" ? light : dark) ?? "";
      expect(background).toMatch(/^#/);
      const theme = (await themeOf(`github-${mode}`)).default;
      const swaps = replaced(mode);
      expect(swaps.size).toBe(1);
      const poor = theme.tokenColors
        // Text marked as wrong, on a background of its own: no page shows any.
        .filter(
          (t) =>
            ![t.scope]
              .flat()
              .some((s) => /invalid|carriage-return|markup|brackethighlighter/.test(s ?? "")),
        )
        .flatMap((t) => t.settings.foreground?.toLowerCase() ?? [])
        .map((c) => swaps.get(c) ?? c)
        .filter((c) => c.length === 7 && contrast(c, background) < 4.5);
      expect([...new Set(poor)]).toEqual([]);
    });
  }
});

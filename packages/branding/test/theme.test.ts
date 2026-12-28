import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ACCENT_PRESETS,
  DEFAULT_ACCENT,
  GRAPHIC_CONTRAST,
  NAV_ON_SIDEBAR,
  TEXT_CONTRAST,
  THEME_TOKENS,
  accentNotes,
  brandTheme,
  deriveTheme,
  contrast,
  deltaE,
  hexToOklch,
  oklchToHex,
  simulate,
  themeCss,
  tileColors,
  type ThemeTokens,
} from "../src/index.ts";

// Every preset, a sweep of hues at three chromas and two lightnesses, and the awkward ones: black,
// white, mid gray, pale yellow, pure red and a near-alpenglow orange.
const SWEEP: string[] = [];
for (let h = 0; h < 360; h += 10) {
  for (const c of [0.03, 0.1, 0.2]) {
    for (const l of [0.35, 0.6]) SWEEP.push(oklchToHex({ l, c, h }));
  }
}
// And 300 random colors, the same every run (a small linear congruential generator).
let state = 191;
const random = () => {
  state = (state * 1103515245 + 12345) % 2 ** 31;
  return state / 2 ** 31;
};
const RANDOM = Array.from(
  { length: 300 },
  () =>
    `#${Math.floor(random() * 0x1000000)
      .toString(16)
      .padStart(6, "0")}`,
);
const SEEDS = [
  ...ACCENT_PRESETS.map((p) => p.hex),
  ...SWEEP,
  ...RANDOM,
  "#000000",
  "#ffffff",
  "#808080",
  "#fff7a8",
  "#ff0000",
  "#e37a5c",
];

function themeOf(seed: string) {
  const theme = deriveTheme(seed);
  if (!theme) throw new Error(`no theme from ${seed}`);
  return theme;
}

const SERIES = ["viz-1", "viz-2", "viz-3", "viz-4", "viz-5", "viz-6"] as const;
/**
 * Least OKLab distance between any two series, with normal vision, deuteranopia and protanopia.
 * Contour's own six colors fall to 0.01 (Glacier and Dusk with protanopia); the derivation's
 * worst over this sweep is about 0.067.
 */
const SERIES_APART = 0.06;
const isHex = (v: string) => /^#[0-9a-f]{6}$/.test(v);

/** The checks ADR 0029 sets, in one mode. Returns what failed, so a failure names the seed. */
function failures(t: Readonly<ThemeTokens>): string[] {
  const out: string[] = [];
  const need = (what: string, a: string, b: string, min: number) => {
    const r = contrast(a, b);
    if (r < min) out.push(`${what} ${a} on ${b}: ${r.toFixed(2)} < ${min}`);
  };
  const pages = [t.surface, t.canvas];
  need("action text", t["action-text"], t.action, TEXT_CONTRAST);
  need("action text on hover", t["action-text"], t["action-hover"], TEXT_CONTRAST);
  if (deltaE(t.action, t["action-hover"]) < 0.02) out.push(`hover can't be seen: ${t.action}`);
  need("nav text", t["nav-active-text"], t["nav-active"], TEXT_CONTRAST);
  need("nav on sidebar", t["nav-active"], t.sidebar, NAV_ON_SIDEBAR);
  need("notice icon", t.info, t["info-bg"], GRAPHIC_CONTRAST);
  need("notice text", t["info-text"], t["info-bg"], TEXT_CONTRAST);
  need("muted on hover", t.muted, t["ghost-hover"], TEXT_CONTRAST);
  need(
    "hovered border on its fill",
    t["secondary-hover-border"],
    t["secondary-hover"],
    GRAPHIC_CONTRAST,
  );
  if (
    contrast(t["secondary-hover-border"], t.surface) <= contrast(t["border-strong"], t.surface) ||
    deltaE(t["secondary-hover-border"], t["border-strong"]) < 0.04
  ) {
    out.push(
      `hovering a border doesn't strengthen it: ${t["border-strong"]} ${t["secondary-hover-border"]}`,
    );
  }
  for (const p of pages) {
    need("field border", t["border-strong"], p, GRAPHIC_CONTRAST);
    need("hovered border", t["secondary-hover-border"], p, GRAPHIC_CONTRAST);
    need("link", t.action, p, TEXT_CONTRAST);
    need("focus", t.focus, p, GRAPHIC_CONTRAST);
    need("info icon", t.info, p, GRAPHIC_CONTRAST);
    for (const s of SERIES) need(s, t[s], p, GRAPHIC_CONTRAST);
  }
  for (const p of [...pages, t.sunken]) {
    need("text", t.text, p, TEXT_CONTRAST);
    need("text-2", t["text-2"], p, TEXT_CONTRAST);
    need("muted", t.muted, p, TEXT_CONTRAST);
  }
  for (const [i, one] of SERIES.entries()) {
    for (const other of SERIES.slice(i + 1)) {
      const a = t[one];
      const b = t[other];
      const apart = [
        deltaE(a, b),
        deltaE(simulate(a, "deuteranopia"), simulate(b, "deuteranopia")),
        deltaE(simulate(a, "protanopia"), simulate(b, "protanopia")),
      ];
      if (Math.min(...apart) < SERIES_APART) {
        out.push(`${one} and ${other} too close: ${a} ${b} ${apart.join(" ")}`);
      }
    }
  }
  return out;
}

describe("brandTheme", () => {
  it("is no theme at all for Spruce, however it's written", () => {
    expect(brandTheme("#1f4a3f")).toBeNull();
    expect(brandTheme(" #1F4A3F")).toBeNull();
    expect(brandTheme("#1f4a40")).not.toBeNull();
  });

  it("refuses anything but six-digit hex", () => {
    for (const bad of ["", "red", "#fff", "#12345g", "1f4a3f", "#1f4a3f;}", "#1f4a3f00"]) {
      expect(brandTheme(bad)).toBeNull();
    }
    expect(brandTheme(" #5E2F6E ")?.accent).toBe("#5e2f6e");
  });

  // One test per seed: deriving every seed in one test can outrun the timeout on a slow runner.
  it.each(SEEDS)(
    "sets every theme token from %s, in both modes, to a color and nothing else",
    (seed) => {
      const theme = themeOf(seed);
      for (const mode of [theme.light, theme.dark]) {
        expect(Object.keys(mode).sort()).toEqual([...THEME_TOKENS].sort());
        for (const [name, value] of Object.entries(mode)) {
          if (name === "shadow-color") expect(value).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
          else if (name === "chart-area") expect(value).toMatch(/^rgb\(\d+ \d+ \d+ \/ 0\.1\d?\)$/);
          else expect(isHex(value), `${seed} ${name} ${value}`).toBe(true);
        }
      }
    },
  );

  it.each(SEEDS)("passes every contrast and distinctness check from %s", (seed) => {
    const theme = themeOf(seed);
    expect(failures(theme.light), "light").toEqual([]);
    expect(failures(theme.dark), "dark").toEqual([]);
  });

  it("keeps a brand's own color for buttons when it already reads on the page", () => {
    for (const hex of ["#1d4f7a", "#5e2f6e", "#8a2350"]) {
      expect(themeOf(hex).light.action).toBe(hex);
    }
  });

  it("darkens a color too pale for a light page, keeping its hue", () => {
    const action = themeOf("#fff7a8").light.action;
    expect(contrast(action, "#ffffff")).toBeGreaterThanOrEqual(TEXT_CONTRAST);
    expect(Math.abs(hexToOklch(action).h - hexToOklch("#fff7a8").h)).toBeLessThan(10);
  });

  it("reproduces Contour from Spruce, within a hair", () => {
    const css = readFileSync(new URL("../../ui/src/styles.css", import.meta.url), "utf8");
    const block = (selector: string) => {
      const start = css.indexOf(`${selector} {`);
      return css.slice(start, css.indexOf("}", start));
    };
    const read = (text: string): Record<string, string> =>
      Object.fromEntries(
        [...text.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]),
      );
    const theme = themeOf(DEFAULT_ACCENT);
    // Contour's hand-tuned values the derivation should land on. The chart series after the
    // first are left out on purpose: they're picked to stay apart with color blindness, which
    // Contour's own palette isn't (ADR 0029). The rest that aren't plain hex in styles.css
    // (--chart-area, --shadow-color) are left out too.
    const skipped = ["viz-2", "viz-3", "viz-4", "viz-5", "viz-6", "chart-area", "shadow-color"];
    const compared = THEME_TOKENS.filter((t) => !skipped.includes(t));
    for (const [mode, selector] of [
      ["light", ":root"],
      ["dark", ".dark"],
    ] as const) {
      const contour = read(block(selector));
      // Every token compared is in styles.css: a renamed one fails here rather than slip by.
      expect(compared.filter((t) => !contour[t])).toEqual([]);
      for (const token of compared) {
        const want = contour[token] ?? "";
        const got = theme[mode][token];
        expect(deltaE(got, want), `${mode} ${token}: ${got} vs ${want}`).toBeLessThan(0.03);
      }
    }
  });
});

it("keeps the most recently used themes, and gives the same one back", () => {
  const first = themeOf("#5e2f6e");
  expect(themeOf("#5E2F6E")).toBe(first);
  expect(Object.isFrozen(first.light)).toBe(true);
  // Hundreds of other accents later, a theme used in between is still kept.
  for (let i = 0; i < 300; i++) {
    themeOf(`#${(0x200000 + i * 4099).toString(16)}`);
    if (i % 50 === 0) themeOf("#5e2f6e");
  }
  expect(themeOf("#5e2f6e")).toBe(first);
});

describe("themeCss", () => {
  it("refuses a hand-built theme whose values aren't colors", () => {
    const theme = themeOf("#3b3f8f");
    const forged = { ...theme, light: { ...theme.light, action: "red}body{display:none" } };
    expect(() => themeCss(forged)).toThrow(/--action is not a color/);
  });

  it("scopes light and dark so they outrank Contour's :root and .dark", () => {
    const css = themeCss(themeOf("#3b3f8f"));
    expect(css.startsWith(":root:not(.dark){--canvas:#")).toBe(true);
    expect(css).toContain("}:root.dark{--canvas:#");
    expect(css).not.toContain("--target");
    expect(css).not.toContain("--danger");
  });
});

describe("tileColors", () => {
  // One test per seed, as above: deriving every seed in one test can outrun the timeout on a
  // slow runner.
  it.each([null, ...SEEDS])(
    "gives a letter that reads on its tile, and a tile seen on the page, in both modes, from %s",
    (seed) => {
      const theme = seed === null ? null : themeOf(seed);
      const tile = tileColors(theme);
      const light = theme?.light;
      const dark = theme?.dark;
      expect(contrast(tile.light.text, tile.light.background)).toBeGreaterThanOrEqual(
        TEXT_CONTRAST,
      );
      expect(contrast(tile.dark.text, tile.dark.background)).toBeGreaterThanOrEqual(TEXT_CONTRAST);
      expect(contrast(tile.light.background, light?.surface ?? "#ffffff")).toBeGreaterThanOrEqual(
        GRAPHIC_CONTRAST,
      );
      // On its own sidebar, and on Contour's dark pages, where the brands list shows it.
      for (const page of [dark?.sidebar ?? "#0a1412", "#142622", "#0d1a17", "#0a1412"]) {
        expect(contrast(tile.dark.background, page)).toBeGreaterThanOrEqual(NAV_ON_SIDEBAR);
      }
      for (const page of ["#ffffff", "#f4f6f3"]) {
        expect(contrast(tile.light.background, page)).toBeGreaterThanOrEqual(GRAPHIC_CONTRAST);
      }
    },
  );
});

describe("accentNotes", () => {
  it("notes an accent near the target's alpenglow, and a gray one", () => {
    expect(accentNotes("#e37a5c")).toEqual({ nearTarget: true, gray: false });
    expect(accentNotes("#2f3438")?.gray).toBe(true);
    for (const p of ACCENT_PRESETS) expect(accentNotes(p.hex)?.nearTarget).toBe(false);
    expect(accentNotes("nope")).toBeNull();
  });
});

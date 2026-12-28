import {
  contrast,
  deltaE,
  hexToOklab,
  hexToOklch,
  hueDistance,
  oklchToHex,
  parseHex,
  rgbChannels,
  simulate,
  withAlpha,
  type Oklch,
} from "./color.ts";

/**
 * A brand's theme (ADR 0029): from one accent color, the Contour tokens a brand overrides, for
 * light and dark, with contrast checked. Contour's own values live in packages/ui's styles.css;
 * the ones a theme starts from are copied here.
 */

/**
 * The tokens a theme sets. Target and status colors are never among them, nor `--brand`, the color
 * of Backcast's own wordmark: the product's logo stays its own (ADR 0029).
 */
export const THEME_TOKENS = [
  "canvas",
  "sidebar",
  "surface",
  "sunken",
  "border",
  "border-strong",
  "text",
  "text-2",
  "muted",
  "disabled",
  "action",
  "action-hover",
  "action-text",
  "ghost-hover",
  "secondary-hover",
  "secondary-hover-border",
  "nav-active",
  "nav-active-text",
  "focus",
  "focus-halo",
  "info",
  "info-bg",
  "info-border",
  "info-text",
  "tip",
  "tip-text",
  "shadow-color",
  "chart-line",
  "chart-area",
  "chart-grid",
  "viz-1",
  "viz-2",
  "viz-3",
  "viz-4",
  "viz-5",
  "viz-6",
] as const;

export type ThemeToken = (typeof THEME_TOKENS)[number];
export type ThemeTokens = Record<ThemeToken, string>;

export interface BrandTheme {
  /** The seed, as stored: six-digit lowercase hex. */
  readonly accent: string;
  readonly light: Readonly<ThemeTokens>;
  readonly dark: Readonly<ThemeTokens>;
}

/** Contour's Spruce 600: the seed Contour's own tokens come from. */
export const DEFAULT_ACCENT = "#1f4a3f";

/** Contrast minimums: WCAG AA for text, and 3:1 for graphical objects (1.4.11). */
export const TEXT_CONTRAST = 4.5;
export const GRAPHIC_CONTRAST = 3;

// Contour's light and dark values for the tokens a theme re-hues (packages/ui/src/styles.css).
const LIGHT = {
  canvas: "#f4f6f3",
  sidebar: "#ffffff",
  surface: "#ffffff",
  sunken: "#e9eeea",
  border: "#dce3dd",
  borderStrong: "#878e89",
  text: "#16302a",
  text2: "#34493f",
  muted: "#56675f",
  disabled: "#95a9a0",
  ghostHover: "#e9eeea",
  actionHover: "#183a32",
  secondaryHover: "#eef4f1",
  secondaryHoverBorder: "#647e73",
  focusHalo: "#afcbbf",
  accent500: "#2f6b5a",
  infoBg: "#eef4f1",
  infoBorder: "#afcbbf",
  tip: "#16302a",
  tipText: "#f4f6f3",
} as const;

const DARK = {
  canvas: "#0d1a17",
  sidebar: "#0a1412",
  surface: "#142622",
  sunken: "#0f201c",
  border: "#24403a",
  borderStrong: "#43776a",
  text: "#e8eeea",
  text2: "#c2ccc5",
  muted: "#95a9a0",
  disabled: "#56675f",
  ghostHover: "#1b332d",
  action: "#7fb3a1",
  actionHover: "#afcbbf",
  secondaryHoverBorder: "#4f8e7a",
  focusHalo: "#4f8e7a",
  infoBg: "#183a32",
  infoBorder: "#2f6b5a",
  tip: "#e8eeea",
  tipText: "#0d1a17",
} as const;

/** A hover this far from its button in OKLab can be seen. */
const MIN_HOVER = 0.02;
/** And a border's under the pointer, which is thin, this much further: near Contour's own (0.07). */
const MIN_BORDER_HOVER = 0.05;
/** The active menu item against the dark sidebar: about what Contour's own has (1.9). */
export const NAV_ON_SIDEBAR = 1.5;
/** Hex, "r g b", or rgb(r g b / a): the only values a theme's tokens take. */
const SAFE_VALUE =
  /^(#[0-9a-f]{6}|\d{1,3} \d{1,3} \d{1,3}|rgb\(\d{1,3} \d{1,3} \d{1,3} \/ 0?\.\d+\))$/;

/** Chart series stay this many degrees of hue from the target's alpenglow. */
const SERIES_TARGET_GAP = 25;
/** Highest chroma an accent-derived token gets, so dark mode stays calm. */
const MAX_CHROMA = 0.19;

const ALPENGLOW = hexToOklch("#db7659");

const BASE = hexToOklch(DEFAULT_ACCENT);

/** Move lightness one way until the color passes against every background, or can't move further. */
function nudge(
  hex: string,
  backgrounds: readonly string[],
  min: number,
  direction: "darker" | "lighter",
): string {
  const passes = (c: string) => backgrounds.every((bg) => contrast(c, bg) >= min);
  if (passes(hex)) return hex;
  const o = hexToOklch(hex);
  const end = direction === "darker" ? 0 : 1;
  if (!passes(oklchToHex({ ...o, l: end }))) return direction === "darker" ? "#000000" : "#ffffff";
  // Contrast with a page grows steadily as lightness moves away from it: find the least move
  // that passes.
  let near = o.l;
  let far = end;
  for (let i = 0; i < 16; i++) {
    const mid = (near + far) / 2;
    if (passes(oklchToHex({ ...o, l: mid }))) far = mid;
    else near = mid;
  }
  return oklchToHex({ ...o, l: far });
}

function shift(hex: string, dl: number): string {
  const o = hexToOklch(hex);
  return oklchToHex({ ...o, l: o.l + dl });
}

/**
 * A button's hover: the action moved by Contour's own hover step, or the other way when that can't
 * be seen (a black button can't get darker), keeping its text readable.
 */
function hoverOf(action: string, step: number, text: string): string {
  for (const dl of [step, -step]) {
    const hover = shift(action, dl);
    if (deltaE(hover, action) >= MIN_HOVER && contrast(hover, text) >= TEXT_CONTRAST) return hover;
  }
  return action;
}

/** A secondary button's border under the pointer: always a visible step stronger than at rest. */
function hoverBorder(hover: string, rest: string, stronger: "darker" | "lighter"): string {
  const o = hexToOklch(hover);
  const l = hexToOklch(rest).l;
  return oklchToHex({
    ...o,
    l:
      stronger === "darker"
        ? Math.min(o.l, l - MIN_BORDER_HOVER)
        : Math.max(o.l, l + MIN_BORDER_HOVER),
  });
}

/** Of white and the given ink, the one that reads better on the background. */
function textOn(background: string, ink: string, paper = "#ffffff"): string {
  return contrast(background, paper) >= contrast(background, ink) ? paper : ink;
}

/**
 * A brand's theme from its accent: six-digit hex, any case. Null for Spruce, Contour's own, however
 * it was stored, and for anything that isn't hex: Contour's tokens apply, exactly.
 */
export function brandTheme(accent: string): BrandTheme | null {
  const seedHex = parseHex(accent);
  if (!seedHex || seedHex === DEFAULT_ACCENT) return null;
  return deriveTheme(seedHex);
}

/**
 * What the derivation makes of any accent, Spruce included: for a preview of a choice, and for
 * checking the derivation against Contour. Pages use `brandTheme`. Null for anything not hex.
 *
 * Choosing the chart series takes a few milliseconds, so themes are kept per accent, the most
 * recently used few hundred, in the process.
 */
export function deriveTheme(accent: string): BrandTheme | null {
  const seedHex = parseHex(accent);
  if (!seedHex) return null;
  const kept = derived.get(seedHex);
  if (kept) {
    // Most recently used last, so the oldest unused theme is the one to go.
    derived.delete(seedHex);
    derived.set(seedHex, kept);
    return kept;
  }
  const theme = derive(seedHex);
  const oldest = derived.keys().next();
  if (derived.size >= KEEP && !oldest.done) derived.delete(oldest.value);
  derived.set(seedHex, theme);
  return theme;
}

const KEEP = 256;
const derived = new Map<string, BrandTheme>();

function derive(seedHex: string): BrandTheme {
  const seed = hexToOklch(seedHex);
  const ratio = seed.c / BASE.c;
  const hue = seed.h;
  // Contour's tokens, turned to the seed's hue. Accent tokens take the seed's colorfulness; the
  // neutrals keep Stone's low chroma, less for a grayer seed, never more.
  const accentOf = (hex: string): string => {
    const o = hexToOklch(hex);
    return oklchToHex({ l: o.l, c: Math.min(o.c * ratio, MAX_CHROMA), h: hue });
  };
  const neutralOf = (hex: string): string => {
    const o = hexToOklch(hex);
    return oklchToHex({ l: o.l, c: o.c * Math.min(1, ratio), h: hue });
  };

  // Light.
  const lCanvas = neutralOf(LIGHT.canvas);
  const lSurface = neutralOf(LIGHT.surface);
  const lSunken = neutralOf(LIGHT.sunken);
  const lPages = [lSurface, lCanvas, lSunken];
  const lText = nudge(neutralOf(LIGHT.text), lPages, TEXT_CONTRAST, "darker");
  // The brand's own color for buttons and links, darkened only as far as contrast needs.
  const lAction = nudge(seedHex, [lSurface, lCanvas], TEXT_CONTRAST, "darker");
  const lHoverStep = hexToOklch(LIGHT.actionHover).l - BASE.l;
  const lChart = nudge(accentOf(LIGHT.accent500), [lSurface, lCanvas], GRAPHIC_CONTRAST, "darker");
  const lActionText = textOn(lAction, lText);
  // A field's border is all that says where it is, on a card or on the page.
  const lBorderStrong = nudge(
    neutralOf(LIGHT.borderStrong),
    [lSurface, lCanvas],
    GRAPHIC_CONTRAST,
    "darker",
  );

  // Dark.
  const dCanvas = neutralOf(DARK.canvas);
  const dSurface = neutralOf(DARK.surface);
  const dSunken = neutralOf(DARK.sunken);
  const dPages = [dSurface, dCanvas, dSunken];
  const dText = nudge(neutralOf(DARK.text), dPages, TEXT_CONTRAST, "lighter");
  const dAction = nudge(accentOf(DARK.action), [...dPages, dCanvas], TEXT_CONTRAST, "lighter");
  const dHoverStep = hexToOklch(DARK.actionHover).l - hexToOklch(DARK.action).l;
  const dSidebar = neutralOf(DARK.sidebar);
  // The active menu item is the light button's color, dark enough for light text, and still
  // visible on the dark sidebar (a black brand's would vanish).
  const dNav = nudge(
    nudge(lAction, [dText], TEXT_CONTRAST, "darker"),
    [dSidebar],
    NAV_ON_SIDEBAR,
    "lighter",
  );
  const dBorderStrong = nudge(
    neutralOf(DARK.borderStrong),
    [dSurface, dCanvas],
    GRAPHIC_CONTRAST,
    "lighter",
  );
  const dChart = nudge(accentOf(DARK.action), [dSurface, dCanvas], GRAPHIC_CONTRAST, "lighter");

  const [lSeries, dSeries] = chartSeries(lChart, dChart, [lSurface, lCanvas], [dSurface, dCanvas]);

  const light: ThemeTokens = {
    canvas: lCanvas,
    sidebar: neutralOf(LIGHT.sidebar),
    surface: lSurface,
    sunken: lSunken,
    border: neutralOf(LIGHT.border),
    "border-strong": lBorderStrong,
    text: lText,
    "text-2": nudge(neutralOf(LIGHT.text2), lPages, TEXT_CONTRAST, "darker"),
    muted: nudge(neutralOf(LIGHT.muted), lPages, TEXT_CONTRAST, "darker"),
    disabled: neutralOf(LIGHT.disabled),
    action: lAction,
    "action-hover": hoverOf(lAction, lHoverStep, lActionText),
    "action-text": lActionText,
    "ghost-hover": neutralOf(LIGHT.ghostHover),
    "secondary-hover": accentOf(LIGHT.secondaryHover),
    "secondary-hover-border": hoverBorder(
      accentOf(LIGHT.secondaryHoverBorder),
      lBorderStrong,
      "darker",
    ),
    "nav-active": lAction,
    "nav-active-text": lActionText,
    focus: lChart,
    "focus-halo": accentOf(LIGHT.focusHalo),
    info: lChart,
    "info-bg": accentOf(LIGHT.infoBg),
    "info-border": accentOf(LIGHT.infoBorder),
    "info-text": lText,
    tip: neutralOf(LIGHT.tip),
    "tip-text": neutralOf(LIGHT.tipText),
    "shadow-color": rgbChannels(lText),
    "chart-line": lChart,
    "chart-area": withAlpha(lChart, 0.1),
    "chart-grid": neutralOf(LIGHT.border),
    "viz-1": lChart,
    ...seriesTokens(lSeries),
  };
  const dark: ThemeTokens = {
    canvas: dCanvas,
    sidebar: dSidebar,
    surface: dSurface,
    sunken: dSunken,
    border: neutralOf(DARK.border),
    "border-strong": dBorderStrong,
    text: dText,
    "text-2": nudge(neutralOf(DARK.text2), dPages, TEXT_CONTRAST, "lighter"),
    muted: nudge(neutralOf(DARK.muted), dPages, TEXT_CONTRAST, "lighter"),
    disabled: neutralOf(DARK.disabled),
    action: dAction,
    "action-hover": hoverOf(dAction, dHoverStep, dCanvas),
    "action-text": dCanvas,
    "ghost-hover": neutralOf(DARK.ghostHover),
    "secondary-hover": neutralOf(DARK.ghostHover),
    "secondary-hover-border": hoverBorder(
      accentOf(DARK.secondaryHoverBorder),
      dBorderStrong,
      "lighter",
    ),
    "nav-active": dNav,
    "nav-active-text": dText,
    focus: dChart,
    "focus-halo": accentOf(DARK.focusHalo),
    info: dChart,
    "info-bg": accentOf(DARK.infoBg),
    "info-border": accentOf(DARK.infoBorder),
    "info-text": dText,
    tip: neutralOf(DARK.tip),
    "tip-text": neutralOf(DARK.tipText),
    "shadow-color": "0 0 0",
    "chart-line": dChart,
    "chart-area": withAlpha(dChart, 0.12),
    "chart-grid": neutralOf(DARK.border),
    "viz-1": dChart,
    ...seriesTokens(dSeries),
  };
  return Object.freeze({ accent: seedHex, light: Object.freeze(light), dark: Object.freeze(dark) });
}

function seriesTokens(colors: readonly string[]) {
  const [two, three, four, five, six] = colors as [string, string, string, string, string];
  return { "viz-2": two, "viz-3": three, "viz-4": four, "viz-5": five, "viz-6": six };
}

/** A color as seen with normal vision, deuteranopia and protanopia, in OKLab. */
type Views = readonly (readonly [number, number, number])[];

function views(hex: string): Views {
  return [
    hexToOklab(hex),
    hexToOklab(simulate(hex, "deuteranopia")),
    hexToOklab(simulate(hex, "protanopia")),
  ];
}

function apart(a: Views, b: Views): number {
  let least = Infinity;
  for (const [i, [l, x, y]] of a.entries()) {
    const [l2, x2, y2] = b[i] ?? [l, x, y];
    least = Math.min(least, Math.hypot(l - l2, x - x2, y - y2));
  }
  return least;
}

/** How far apart two series look: the least of normal vision, deuteranopia and protanopia. */
export function seriesDistance(a: string, b: string): number {
  return apart(views(a), views(b));
}

interface Candidate {
  light: string;
  dark: string;
  lightViews: Views;
  darkViews: Views;
  /** Hue and chroma it was made from. */
  h: number;
  c: number;
}

/** How much a series' hue being unlike the others' counts, beside how unlike they look. */
const HUE_WEIGHT = 0.03;

function candidate(light: string, dark: string, made: Oklch): Candidate {
  return { light, dark, lightViews: views(light), darkViews: views(dark), h: made.h, c: made.c };
}

/**
 * The pool series two to six are chosen from: every 15° of hue at two chromas and three
 * lightnesses per mode, plus a gray, each set to 3:1 on the page in its mode. Hues near the
 * target's alpenglow are left out, so a series never passes for a target.
 */
function candidates(lPages: readonly string[], dPages: readonly string[]): Candidate[] {
  const out: Candidate[] = [];
  const add = (light: Oklch, dark: Oklch) =>
    out.push(
      candidate(
        nudge(oklchToHex(light), lPages, GRAPHIC_CONTRAST, "darker"),
        nudge(oklchToHex(dark), dPages, GRAPHIC_CONTRAST, "lighter"),
        light,
      ),
    );
  for (let h = 0; h < 360; h += 15) {
    if (hueDistance(h, ALPENGLOW.h) < SERIES_TARGET_GAP) continue;
    for (const c of [0.09, 0.15]) {
      for (const ll of [0.42, 0.52, 0.62]) {
        for (const dl of [0.66, 0.76, 0.86]) add({ l: ll, c, h }, { l: dl, c, h });
      }
    }
  }
  for (const ll of [0.42, 0.55])
    for (const dl of [0.7, 0.85]) add({ l: ll, c: 0, h: 0 }, { l: dl, c: 0, h: 0 });
  return out;
}

/**
 * Series two to six, derived from the first (the accent's): each in turn is the candidate that
 * looks most unlike every series already chosen, in both modes and with color blindness
 * simulated. The order is the order of choice, so a chart with few series gets the most
 * distinct ones.
 */
function chartSeries(
  lFirst: string,
  dFirst: string,
  lPages: readonly string[],
  dPages: readonly string[],
): [string[], string[]] {
  const pool = candidates(lPages, dPages);
  const chosen: Candidate[] = [candidate(lFirst, dFirst, hexToOklch(lFirst))];
  // Apart in hue as well as in lightness, so the palette reads as different colors, not shades.
  const hueApart = (a: Candidate, b: Candidate) =>
    a.c > 0.04 && b.c > 0.04 ? hueDistance(a.h, b.h) / 180 : 0.5;
  while (chosen.length < 6) {
    let best = pool[0] as Candidate;
    let bestScore = -1;
    for (const c of pool) {
      let score = Infinity;
      for (const s of chosen) {
        const seen = Math.min(apart(c.lightViews, s.lightViews), apart(c.darkViews, s.darkViews));
        score = Math.min(score, seen + HUE_WEIGHT * hueApart(c, s));
        if (score <= bestScore) break;
      }
      if (score > bestScore) {
        bestScore = score;
        best = c;
      }
    }
    chosen.push(best);
  }
  const rest = chosen.slice(1);
  return [rest.map((c) => c.light), rest.map((c) => c.dark)];
}

/** The theme as CSS: custom properties that outrank Contour's `:root` and `.dark`. */
export function themeCss(theme: BrandTheme): string {
  const block = (tokens: Readonly<ThemeTokens>) =>
    THEME_TOKENS.map((name) => {
      const value = tokens[name];
      // Only the shapes the derivation writes reach a style element, whoever built the theme.
      if (!SAFE_VALUE.test(value)) throw new Error(`--${name} is not a color: ${value}`);
      return `--${name}:${value};`;
    }).join("");
  return `:root:not(.dark){${block(theme.light)}}:root.dark{${block(theme.dark)}}`;
}

/** A tile's colors: its fill and the letter on it. */
export interface Tile {
  background: string;
  text: string;
}

/**
 * A brand's letter tile, for when it has no logo: the theme's button in light, its active menu
 * item in dark (seen on the dark sidebar), each with its own text. Contour's for no theme.
 */
export function tileColors(theme: BrandTheme | null): { light: Tile; dark: Tile } {
  if (!theme) {
    return {
      light: { background: DEFAULT_ACCENT, text: "#ffffff" },
      dark: { background: DEFAULT_ACCENT, text: DARK.text },
    };
  }
  // A tile also sits on Contour's own pages (the brands list): lifted until it shows there too,
  // with whichever of its light text and Contour's ink reads better on it.
  const background = nudge(
    theme.dark["nav-active"],
    [theme.dark.sidebar, DARK.surface, DARK.canvas, DARK.sidebar],
    NAV_ON_SIDEBAR,
    "lighter",
  );
  return {
    light: { background: theme.light.action, text: theme.light["action-text"] },
    dark: { background, text: textOn(background, DARK.canvas, theme.dark["nav-active-text"]) },
  };
}

/** Why an accent may not work well, for a notice beside the color; never a reason to refuse it. */
export interface AccentNotes {
  /** Its hue is close to the alpenglow that marks targets, so targets stand out less. */
  nearTarget: boolean;
  /** It's nearly gray, so the theme reads as gray. */
  gray: boolean;
}

export function accentNotes(accent: string): AccentNotes | null {
  const hex = parseHex(accent);
  if (!hex) return null;
  const o = hexToOklch(hex);
  return {
    nearTarget: o.c > 0.06 && hueDistance(o.h, ALPENGLOW.h) < 25,
    gray: o.c < 0.02,
  };
}

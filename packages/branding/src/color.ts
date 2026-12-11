/**
 * Color math for the brand theme (ADR 0029): hex, OKLab and OKLCH, sRGB gamut clipping, WCAG
 * contrast, and color vision deficiency simulation. Plain functions, no dependencies.
 */

/** A color in OKLCH: lightness 0 to 1, chroma from 0, hue in degrees. */
export interface Oklch {
  l: number;
  c: number;
  h: number;
}

type Rgb = readonly [number, number, number];

const HEX = /^#([0-9a-f]{6})$/i;

/** A six-digit hex color, lowercased, or null for anything else. */
export function parseHex(value: string): string | null {
  const v = value.trim();
  return HEX.test(v) ? v.toLowerCase() : null;
}

/** Every helper here takes six-digit hex and throws on anything else, rather than guess. */
function hexToRgb(hex: string): Rgb {
  if (!HEX.test(hex)) throw new Error(`not a six-digit hex color: ${hex}`);
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function rgbToHex(rgb: Rgb): string {
  const byte = (x: number) =>
    Math.round(Math.min(1, Math.max(0, x)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${byte(rgb[0])}${byte(rgb[1])}${byte(rgb[2])}`;
}

const toLinear = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
const toGamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);

function linearToOklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToLinear([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** The color in OKLab: L, a, b. */
export function hexToOklab(hex: string): Rgb {
  const [r, g, b] = hexToRgb(hex);
  return linearToOklab([toLinear(r), toLinear(g), toLinear(b)]);
}

export function hexToOklch(hex: string): Oklch {
  const [l, a, b] = hexToOklab(hex);
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return { l, c: Math.hypot(a, b), h: h < 0 ? h + 360 : h };
}

function oklchToLinear({ l, c, h }: Oklch): Rgb {
  const r = (h * Math.PI) / 180;
  return oklabToLinear([l, c * Math.cos(r), c * Math.sin(r)]);
}

const inGamut = (rgb: Rgb) => rgb.every((x) => x >= -1e-4 && x <= 1 + 1e-4);

/**
 * The OKLCH color as hex, with chroma reduced (hue and lightness held) until it fits in sRGB, so
 * a ramp never swings hue at the gamut's edge.
 */
export function oklchToHex(color: Oklch): string {
  const l = Math.min(1, Math.max(0, color.l));
  let lo = 0;
  let hi = Math.max(0, color.c);
  if (!inGamut(oklchToLinear({ l, c: hi, h: color.h }))) {
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklchToLinear({ l, c: mid, h: color.h }))) lo = mid;
      else hi = mid;
    }
    hi = lo;
  }
  const lin = oklchToLinear({ l, c: hi, h: color.h });
  return rgbToHex([toGamma(lin[0]), toGamma(lin[1]), toGamma(lin[2])]);
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

/** WCAG 2 contrast ratio, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Distance in OKLab (ΔE OK): about 0.02 is just noticeable; series need far more. */
export function deltaE(a: string, b: string): number {
  const [l1, a1, b1] = hexToOklab(a);
  const [l2, a2, b2] = hexToOklab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/** Smallest angle between two hues, 0 to 180. */
export function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Machado, Oliveira and Fernandes (2009), severity 1, on linear sRGB. */
const CVD = {
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
} as const;

export type Deficiency = keyof typeof CVD;

/** How the color looks with the given color vision deficiency, as hex. */
export function simulate(hex: string, deficiency: Deficiency): string {
  const [r, g, b] = hexToRgb(hex);
  const lin = [toLinear(r), toLinear(g), toLinear(b)] as const;
  const out = (row: readonly [number, number, number]) =>
    toGamma(Math.min(1, Math.max(0, row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2])));
  const [x, y, z] = CVD[deficiency];
  return rgbToHex([out(x), out(y), out(z)]);
}

/** "r g b" channels, for a token like --shadow-color that's used inside rgb(). */
export function rgbChannels(hex: string): string {
  return hexToRgb(hex)
    .map((x) => Math.round(x * 255))
    .join(" ");
}

/** The color as rgb() with an alpha, for a token like --chart-area. */
export function withAlpha(hex: string, alpha: number): string {
  return `rgb(${rgbChannels(hex)} / ${alpha})`;
}

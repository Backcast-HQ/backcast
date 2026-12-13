import { ACCENT_PRESETS, DEFAULT_ACCENT, brandTheme, parseHex, themeCss } from "@backcast/branding";

/**
 * A brand's theme as CSS (ADR 0029), or null for no accent, Contour's own, or a value that doesn't
 * parse. Built from colors the derivation made, never from the stored text.
 */
export function brandThemeCss(accent: string | null | undefined): string | null {
  const theme = accent ? brandTheme(accent) : null;
  return theme ? themeCss(theme) : null;
}

/** What a brand's accent is called: a preset's name, or the custom hex. Null is Spruce. */
export function accentName(accent: string | null): string {
  const hex = accent ? parseHex(accent) : null;
  if (!hex || hex === DEFAULT_ACCENT) return "Spruce (default)";
  return ACCENT_PRESETS.find((p) => p.hex === hex)?.name ?? `Custom, ${hex}`;
}

export type ThemeChoice =
  | { ok: true; accentColor: string | null }
  | { ok: false; error: string; field: "custom" | "choice" };

/**
 * The Theme card's choice as the accent to store (ADR 0029): "default", a preset's hex, or
 * "custom" with a six-digit hex in `custom`. Spruce, Contour's own, is stored as null, so it's the
 * default theme exactly.
 */
export function parseThemeChoice(choice: string, custom: string): ThemeChoice {
  const raw = choice === "custom" ? custom : choice;
  if (choice === "default") return { ok: true, accentColor: null };
  const hex = parseHex(raw);
  if (!hex) {
    return choice === "custom"
      ? { ok: false, error: "Enter the color as six-digit hex, like #3b3f8f.", field: "custom" }
      : { ok: false, error: "Choose an accent color.", field: "choice" };
  }
  return { ok: true, accentColor: hex === DEFAULT_ACCENT ? null : hex };
}

export type LogoBackgroundChoice =
  { ok: true; logoBackground: string | null } | { ok: false; error: string };

/** The color behind a brand's logo: six-digit hex, or empty (or white) for white, stored as null. */
export function parseLogoBackground(raw: string): LogoBackgroundChoice {
  if (raw.trim() === "") return { ok: true, logoBackground: null };
  const hex = parseHex(raw);
  if (!hex) return { ok: false, error: "Enter the background as six-digit hex, like #16302a." };
  return { ok: true, logoBackground: hex === "#ffffff" ? null : hex };
}

/**
 * Where a brand's logo is served for its team: under the brand's own path (`/w/<slug>/b/<id>`, or
 * `/b/<id>` on a workspace's own host), with its hash, so a new logo is a new URL (ADR 0029).
 */
export function logoUrl(brandHref: string, sha256: string | null): string | null {
  return sha256 ? `${brandHref}/logo/${sha256}` : null;
}

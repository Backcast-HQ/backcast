import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { accentName, brandThemeCss, parseThemeChoice } from "../lib/brand-theme.ts";

describe("brandThemeCss", () => {
  it("is nothing without an accent, for Spruce, or for a value that doesn't parse", () => {
    expect(brandThemeCss(null)).toBeNull();
    expect(brandThemeCss("#1f4a3f")).toBeNull();
    expect(brandThemeCss("red}body{display:none")).toBeNull();
  });

  it("sets light and dark tokens that outrank Contour's", () => {
    const css = brandThemeCss("#5e2f6e") ?? "";
    expect(css).toMatch(/^:root:not\(\.dark\)\{--canvas:#[0-9a-f]{6};/);
    expect(css).toContain("}:root.dark{--canvas:#");
  });
});

describe("parseThemeChoice", () => {
  it("stores Spruce and the default as no theme at all", () => {
    expect(parseThemeChoice("default", "")).toEqual({ ok: true, accentColor: null });
    expect(parseThemeChoice("#1f4a3f", "")).toEqual({ ok: true, accentColor: null });
    expect(parseThemeChoice("custom", "#1F4A3F")).toEqual({ ok: true, accentColor: null });
  });

  it("stores a preset or a custom color as lowercase hex", () => {
    expect(parseThemeChoice("#5e2f6e", "")).toEqual({ ok: true, accentColor: "#5e2f6e" });
    expect(parseThemeChoice("custom", " #ABCDEF ")).toEqual({ ok: true, accentColor: "#abcdef" });
  });

  it("refuses anything that isn't six-digit hex, and says which field", () => {
    expect(parseThemeChoice("custom", "#abc")).toMatchObject({ ok: false, field: "custom" });
    expect(parseThemeChoice("custom", "red")).toMatchObject({ ok: false, field: "custom" });
    expect(parseThemeChoice("plum", "")).toMatchObject({ ok: false, field: "choice" });
    expect(parseThemeChoice("#3b3f8f;}", "")).toMatchObject({ ok: false, field: "choice" });
  });
});

describe("accentName", () => {
  it("names a preset, the default, or the custom hex", () => {
    expect(accentName(null)).toBe("Spruce (default)");
    expect(accentName("#5e2f6e")).toBe("Plum");
    expect(accentName("#abcdef")).toBe("Custom, #abcdef");
  });
});

describe("BrandTheme", () => {
  it("relies on brand pages unmounting when left, so Cache Components stays off", () => {
    // With cacheComponents, a left route stays mounted but hidden, and its theme style with it.
    const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
    expect(config).not.toMatch(/cacheComponents/);
  });
});

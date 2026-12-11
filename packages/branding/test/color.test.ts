import { describe, expect, it } from "vitest";
import {
  contrast,
  deltaE,
  hexToOklch,
  hueDistance,
  oklchToHex,
  parseHex,
  rgbChannels,
  simulate,
  withAlpha,
} from "../src/index.ts";

describe("color math", () => {
  it("parses six-digit hex only", () => {
    expect(parseHex("#ABCDEF")).toBe("#abcdef");
    expect(parseHex(" #1f4a3f ")).toBe("#1f4a3f");
    for (const bad of ["#abc", "abcdef", "#abcdeg", "#abcdef0", "", "url(x)"]) {
      expect(parseHex(bad)).toBeNull();
    }
  });

  it("measures WCAG contrast", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    // Contour's spruce button and white text.
    expect(contrast("#1f4a3f", "#ffffff")).toBeCloseTo(9.95, 1);
  });

  it("round-trips through OKLCH", () => {
    for (const hex of ["#1f4a3f", "#e37a5c", "#3a6ea5", "#808080", "#000000", "#ffffff"]) {
      expect(deltaE(oklchToHex(hexToOklch(hex)), hex)).toBeLessThan(0.005);
    }
  });

  it("clips chroma into sRGB, keeping hue and lightness", () => {
    const wanted = { l: 0.6, c: 0.4, h: 250 };
    const got = hexToOklch(oklchToHex(wanted));
    expect(got.l).toBeCloseTo(0.6, 2);
    expect(hueDistance(got.h, 250)).toBeLessThan(2);
    expect(got.c).toBeLessThan(0.4);
  });

  it("measures hue distance the short way round", () => {
    expect(hueDistance(350, 10)).toBe(20);
    expect(hueDistance(0, 180)).toBe(180);
  });

  it("simulates red-green color blindness", () => {
    // Red and green that differ plainly to normal vision come close with deuteranopia.
    const normal = deltaE("#d03030", "#30a030");
    const deut = deltaE(simulate("#d03030", "deuteranopia"), simulate("#30a030", "deuteranopia"));
    expect(deut).toBeLessThan(normal / 2);
    // Grays don't change.
    expect(simulate("#808080", "protanopia")).toBe("#808080");
  });

  it("throws on anything but six-digit hex, rather than guess", () => {
    expect(() => contrast("#abc", "#ffffff")).toThrow(/six-digit hex/);
    expect(() => deltaE("red", "#ffffff")).toThrow(/six-digit hex/);
    expect(() => simulate("#12345", "protanopia")).toThrow(/six-digit hex/);
  });

  it("writes channels for rgb()", () => {
    expect(rgbChannels("#16302a")).toBe("22 48 42");
    expect(withAlpha("#2f6b5a", 0.1)).toBe("rgb(47 107 90 / 0.1)");
  });
});

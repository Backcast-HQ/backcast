import { describe, expect, it } from "vitest";
import { resolveTheme, THEME_COLORS, THEME_KEY, THEME_SCRIPT } from "../lib/theme.ts";

/** Runs the inline script against a fake browser; reports the `dark` class and theme color. */
function runScript(saved: string | null, systemDark: boolean, storageThrows = false) {
  const classes = new Set<string>();
  let color = "";
  const localStorage = {
    getItem: (key: string) => {
      if (storageThrows) throw new Error("denied");
      return key === THEME_KEY ? saved : null;
    },
  };
  const matchMedia = () => ({ matches: systemDark });
  const document = {
    documentElement: {
      classList: {
        toggle: (name: string, on: boolean) => (on ? classes.add(name) : classes.delete(name)),
      },
    },
    querySelector: () => ({ setAttribute: (_: string, value: string) => (color = value) }),
  };
  new Function("localStorage", "matchMedia", "document", THEME_SCRIPT)(
    localStorage,
    matchMedia,
    document,
  );
  return { dark: classes.has("dark"), color };
}

describe("theme", () => {
  it("prefers a saved choice over the system setting", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("follows the system with no choice, or an unknown one", () => {
    expect(resolveTheme(null, true)).toBe("dark");
    expect(resolveTheme(null, false)).toBe("light");
    expect(resolveTheme("sepia", true)).toBe("dark");
  });

  it("the inline script agrees with resolveTheme, class and theme color", () => {
    for (const saved of [null, "light", "dark", "sepia"]) {
      for (const systemDark of [true, false]) {
        const theme = resolveTheme(saved, systemDark);
        expect(runScript(saved, systemDark)).toEqual({
          dark: theme === "dark",
          color: THEME_COLORS[theme],
        });
      }
    }
  });

  it("the inline script follows the system when storage is blocked", () => {
    expect(runScript("light", true, true).dark).toBe(true);
    expect(runScript("dark", false, true).dark).toBe(false);
  });
});

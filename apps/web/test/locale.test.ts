import { describe, expect, it } from "vitest";
import { pickLocale } from "../lib/locale.ts";

describe("pickLocale", () => {
  it("takes the first usable tag", () => {
    expect(pickLocale("en-GB,en;q=0.9")).toBe("en-GB");
    expect(pickLocale("*, de-de;q=0.8")).toBe("de-DE");
    expect(pickLocale("not a tag!, fr")).toBe("fr");
  });

  it("is undefined without one", () => {
    expect(pickLocale(null)).toBeUndefined();
    expect(pickLocale("")).toBeUndefined();
  });
});

// The committed map outlines are the build script's output, and name places as geo.* does.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mapFiles, OUT_DIR, UNMAPPED } from "../scripts/build-maps.ts";

describe("map outlines", () => {
  const files = mapFiles();

  it("are committed as the script writes them: run pnpm --filter @backcast/ui build:maps", () => {
    for (const [name, text] of Object.entries(files)) {
      expect(readFileSync(`${OUT_DIR}${name}`, "utf8"), name).toBe(text);
    }
  });

  it("name US states as geo.region does, and countries by alpha-2 code", () => {
    const names = (name: string) =>
      (
        JSON.parse(files[name] ?? "{}") as { features: { properties: { name: string } }[] }
      ).features.map((f) => f.properties.name);
    const states = names("us-states.json");
    expect(states).toHaveLength(51);
    expect(states).toContain("California");
    expect(states).toContain("District of Columbia");
    const countries = names("world-countries.json");
    expect(new Set(countries).size).toBe(countries.length);
    expect(countries).toEqual(expect.arrayContaining(["US", "CA", "GB", "AU", "XK"]));
    expect(countries.filter((c) => !/^[A-Z]{2}$/.test(c)).sort()).toEqual([...UNMAPPED].sort());
  });
});

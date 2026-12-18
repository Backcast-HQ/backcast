import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { betaNote, BETA_CONNECTORS, isBeta } from "../lib/connector-beta.ts";
import { PROVIDERS } from "../lib/connectors.ts";

const docs = readFileSync(
  new URL("../../docs/content/docs/connectors/index.mdx", import.meta.url),
  "utf8",
);

describe("connectors in beta", () => {
  it("are all connectors Backcast has", () => {
    const ids = new Set(PROVIDERS.map((p) => p.id));
    expect([...BETA_CONNECTORS].filter((id) => !ids.has(id))).toEqual([]);
  });

  it("leave out the ones synced from real accounts", () => {
    for (const id of ["shopify", "meta-ads", "google-ads", "ga4", "gsc", "klaviyo", "youtube"]) {
      expect(isBeta(id)).toBe(false);
    }
    expect(isBeta("snapchat-ads")).toBe(true);
  });

  it("are the ones the docs' connector table marks Beta", () => {
    let checked = 0;
    for (const p of PROVIDERS) {
      const row = docs.split("\n").find((l) => l.startsWith(`| [${p.name}]`));
      if (!row) continue; // its docs name differs (Google Search Console's is shorter in the app)
      expect(row.includes("| Beta "), p.name).toBe(isBeta(p.id));
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(PROVIDERS.length - 2);
  });

  it("ask for a few days' totals to be compared before they're relied on", () => {
    expect(betaNote("Reddit Ads")).toBe(
      "Reddit Ads is in beta: it hasn't been checked against a real Reddit Ads account yet. Compare a few days' totals with what Reddit Ads reports before you rely on them.",
    );
  });
});

import { describe, expect, it } from "vitest";
import { pasteLoginProviders } from "../lib/app-rows.ts";
import { brandChoices, connectedIn, mapField, parseMapping } from "../lib/login-mapping.ts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const brands = [
  { id: A, name: "Acme" },
  { id: B, name: "Bravo" },
  { id: C, name: "Cobalt" },
];
const connections = [
  // 900 is Acme's with this login, and Bravo's with another one.
  { brandId: A, brandName: "Acme", externalAccountId: "900", servedByLogin: true },
  { brandId: B, brandName: "Bravo", externalAccountId: "900", servedByLogin: false },
];

describe("mapping a login's accounts to brands", () => {
  it("offers every brand, saying what choosing it would do", () => {
    expect(brandChoices("900", brands, connections)).toEqual([
      { brandId: A, label: "Acme (connected with this login)", does: "served" },
      { brandId: B, label: "Bravo (connected: adds this login)", does: "link" },
      { brandId: C, label: "Cobalt", does: "add" },
    ]);
    expect(brandChoices("901", brands, connections).map((c) => c.does)).toEqual([
      "add",
      "add",
      "add",
    ]);
  });

  it("says where an account is connected already", () => {
    expect(connectedIn("900", connections)).toBe("Acme, Bravo (another login)");
    expect(connectedIn("901", connections)).toBeNull();
  });

  it("groups the chosen accounts by brand, skipping those left unmapped", () => {
    const form = new FormData();
    form.set("slug", "demo");
    form.set(mapField("900"), C);
    form.set(mapField("901"), C);
    form.set(mapField("902"), A);
    form.set(mapField("903"), "");
    const parsed = parseMapping(form);
    expect(parsed.ok && parsed.count).toBe(3);
    expect(parsed.ok && Object.fromEntries(parsed.byBrand)).toEqual({
      [C]: ["900", "901"],
      [A]: ["902"],
    });
  });

  it("refuses nothing chosen, a brand that isn't an id, and too many at once", () => {
    const empty = new FormData();
    empty.set(mapField("900"), "");
    expect(parseMapping(empty)).toEqual({
      ok: false,
      error: "Choose a brand for at least one account.",
    });
    const bad = new FormData();
    bad.set(mapField("900"), "not-a-brand");
    expect(parseMapping(bad).ok).toBe(false);
    const many = new FormData();
    for (let i = 0; i < 51; i++) many.set(mapField(String(i)), A);
    expect(parseMapping(many)).toEqual({ ok: false, error: "Map at most 50 accounts at a time." });
  });

  it("adds logins on Integrations only for connectors pasted once, with no app", () => {
    expect(pasteLoginProviders().sort()).toEqual([
      "attentive",
      "callrail",
      "choozle",
      "hubspot",
      "impact",
      "judge-me",
      "mailchimp",
      "mntn",
      "okendo",
      "omnisend",
      "recharge",
      "semrush",
      "skio",
      "yotpo",
    ]);
  });
});

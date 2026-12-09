import { describe, expect, it } from "vitest";
import {
  canAddClients,
  CURRENCIES,
  currencyLabel,
  currentZoneName,
  parseNewClient,
  parseNewWorkspace,
  SLUG_PATTERN,
  slugify,
  TIME_ZONES,
  timeZoneLabel,
} from "../lib/tenancy-forms.ts";

describe("slugify", () => {
  it("makes a slug the column accepts from a name", () => {
    expect(slugify("Fernhill & Co.")).toBe("fernhill-co");
    expect(slugify("  Café Brûlée  ")).toBe("cafe-brulee");
    expect(slugify("---")).toBe("");
    const long = slugify(`${"a".repeat(62)} b`);
    expect(long).toBe("a".repeat(62));
    expect(SLUG_PATTERN.test(long)).toBe(true);
  });
});

describe("parseNewWorkspace", () => {
  it("takes the slug given, lowercased, or makes one from the name", () => {
    expect(parseNewWorkspace({ name: " North Agency ", slug: "" })).toEqual({
      ok: true,
      data: { name: "North Agency", slug: "north-agency" },
    });
    expect(parseNewWorkspace({ name: "North", slug: "North-2" })).toEqual({
      ok: true,
      data: { name: "North", slug: "north-2" },
    });
  });

  it("says which field is wrong", () => {
    expect(parseNewWorkspace({ name: " ", slug: "x" })).toMatchObject({ ok: false, field: "name" });
    expect(parseNewWorkspace({ name: "x".repeat(201), slug: "x" })).toMatchObject({
      field: "name",
    });
    for (const slug of ["-north", "north-", "no rth", "nörth", "a".repeat(64)]) {
      expect(parseNewWorkspace({ name: "North", slug }), slug).toMatchObject({ field: "slug" });
    }
    // Nothing usable in the name and no slug given.
    expect(parseNewWorkspace({ name: "!!!", slug: "" })).toMatchObject({ field: "slug" });
  });
});

describe("parseNewClient", () => {
  const good = { name: "Harbour Tea", timeZone: "Europe/London", currency: "gbp" };

  it("accepts an IANA zone and an ISO 4217 code", () => {
    expect(parseNewClient(good)).toEqual({
      ok: true,
      data: { name: "Harbour Tea", reportingTimeZone: "Europe/London", reportingCurrency: "GBP" },
    });
    expect(parseNewClient({ ...good, timeZone: "UTC" })).toMatchObject({ ok: true });
  });

  it("refuses anything else, by field", () => {
    expect(parseNewClient({ ...good, name: "" })).toMatchObject({ field: "name" });
    expect(parseNewClient({ ...good, timeZone: "Mars/Olympus" })).toMatchObject({
      field: "timeZone",
    });
    expect(parseNewClient({ ...good, timeZone: "" })).toMatchObject({ field: "timeZone" });
    expect(parseNewClient({ ...good, currency: "XYZ1" })).toMatchObject({ field: "currency" });
    expect(parseNewClient({ ...good, currency: "ZZZ" })).toMatchObject({ field: "currency" });
  });
});

describe("the lists and labels", () => {
  it("offers UTC first, then IANA zones, and ISO codes", () => {
    expect(TIME_ZONES[0]).toBe("UTC");
    expect(TIME_ZONES).toContain("America/New_York");
    // Current names, not ICU's old aliases.
    expect(TIME_ZONES).toContain("Asia/Kolkata");
    expect(TIME_ZONES).not.toContain("Asia/Calcutta");
    expect(currentZoneName("Europe/Kiev")).toBe("Europe/Kyiv");
    expect(currentZoneName("Europe/Paris")).toBe("Europe/Paris");
    expect(CURRENCIES).toContain("USD");
    for (const c of CURRENCIES) expect(c).toMatch(/^[A-Z]{3}$/);
    // Retired currencies and units that aren't money aren't offered.
    for (const c of ["HRK", "XDR", "ZWL"]) expect(CURRENCIES).not.toContain(c);
    expect(CURRENCIES).toContain("XOF");
  });

  it("labels zones and currencies for people", () => {
    expect(timeZoneLabel("America/New_York")).toBe("America/New York");
    expect(currencyLabel("EUR")).toBe("EUR · Euro");
  });
});

describe("canAddClients", () => {
  it("lets owners and admins add clients, not members", () => {
    expect(canAddClients("owner")).toBe(true);
    expect(canAddClients("admin")).toBe(true);
    expect(canAddClients("member")).toBe(false);
  });
});

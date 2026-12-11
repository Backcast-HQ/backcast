import { connector as ga4 } from "@backcast/connector-ga4";
import { connector as gsc } from "@backcast/connector-gsc";
import { connector as linkedinAds } from "@backcast/connector-linkedin-ads";
import { connector as shopify } from "@backcast/connector-shopify";
import { describe, expect, it } from "vitest";
import { daysZone, otherDaysNote, otherDaysZone } from "../lib/days-zone.ts";

describe("daysZone", () => {
  it("names the zone of the daily totals, or none", () => {
    expect(daysZone(gsc, null)).toBe("America/Los_Angeles");
    expect(daysZone(ga4, "Europe/Berlin")).toBe("Europe/Berlin");
    expect(daysZone(shopify, "Europe/Berlin")).toBeNull();
  });
});

describe("otherDaysZone", () => {
  it("names the account's zone when it isn't the brand's", () => {
    expect(otherDaysZone(ga4, "America/Los_Angeles", "America/Denver")).toBe("America/Los_Angeles");
    expect(otherDaysZone(ga4, "America/Denver", "America/Denver")).toBeNull();
  });

  it("uses the zone a platform always reports in, whatever the account says", () => {
    expect(otherDaysZone(gsc, null, "America/Denver")).toBe("America/Los_Angeles");
    expect(otherDaysZone(gsc, null, "America/Los_Angeles")).toBeNull();
    expect(otherDaysZone(linkedinAds, "America/Denver", "America/Denver")).toBe("UTC");
    expect(otherDaysZone(linkedinAds, null, "Etc/UTC")).toBeNull();
  });

  it("leaves out records, which land on the brand's days exactly", () => {
    expect(otherDaysZone(shopify, "Europe/Berlin", "America/Denver")).toBeNull();
  });

  it("puts a connection with no zone on the brand's days", () => {
    expect(otherDaysZone(ga4, null, "America/Denver")).toBeNull();
  });
});

describe("otherDaysNote", () => {
  it("says it once, in people's words", () => {
    expect(otherDaysNote("America/Los_Angeles")).toBe(
      "The platform counts its days in America/Los Angeles. Each one counts as the brand's day of the same date.",
    );
  });
});

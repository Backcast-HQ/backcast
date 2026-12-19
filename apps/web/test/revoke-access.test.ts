// The platforms' own pages for removing app access (ADR 0010, "Removing a login"): linked only
// where the platform documents one, each over https on the platform's own domain.
import { describe, expect, it } from "vitest";
import { REVOKE_ACCESS, revokeAccess } from "../lib/revoke-access.ts";

describe("revokeAccess", () => {
  it("sends every Google product to the Google Account's connections", () => {
    for (const p of ["google-ads", "ga4", "gsc", "sheets", "merchant-center", "youtube"]) {
      expect(revokeAccess(p)?.href, p).toBe("https://myaccount.google.com/connections");
    }
  });

  it("links Meta, Shopify, LinkedIn and HubSpot on their own domains", () => {
    expect(revokeAccess("meta-ads")?.href).toMatch(/^https:\/\/www\.facebook\.com\//);
    expect(revokeAccess("shopify")?.href).toMatch(/^https:\/\/admin\.shopify\.com\//);
    expect(revokeAccess("linkedin-ads")?.href).toMatch(/^https:\/\/www\.linkedin\.com\//);
    expect(revokeAccess("hubspot")?.href).toMatch(/^https:\/\/app\.hubspot\.com\//);
  });

  it("links nothing where the platform documents no page of its own", () => {
    for (const p of ["tiktok-ads", "klaviyo", "choozle", "mntn", "microsoft-ads", "csv"]) {
      expect(revokeAccess(p), p).toBeNull();
    }
  });

  it("names each page, over https", () => {
    for (const [p, r] of Object.entries(REVOKE_ACCESS)) {
      expect(new URL(r.href).protocol, p).toBe("https:");
      expect(r.page.length, p).toBeGreaterThan(0);
    }
  });
});

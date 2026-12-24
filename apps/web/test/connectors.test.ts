import { describe, expect, it } from "vitest";
import { readCredentials, typedAccountId } from "../lib/connect.ts";
import {
  fileOrigin,
  privateKeyText,
  PROVIDERS,
  providerSetup,
  shopDomain,
} from "../lib/connectors.ts";

describe("provider setups", () => {
  it("take a shop domain the way people copy it", () => {
    for (const pasted of [
      "example.myshopify.com",
      "Example.MyShopify.com",
      "https://example.myshopify.com/",
      "http://example.myshopify.com//",
    ]) {
      expect(shopDomain(pasted)).toBe("example.myshopify.com");
    }
    const shopify = providerSetup("shopify");
    if (!shopify) throw new Error("no shopify setup");
    expect(
      readCredentials(shopify, {
        shop: " https://Example.myshopify.com/ ",
        accessToken: "shpat_not_real",
      }),
    ).toEqual({ shop: "example.myshopify.com", accessToken: "shpat_not_real" });
  });

  it("cover each connector the worker runs, once", () => {
    const ids = PROVIDERS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.sort()).toEqual([
      "adroll",
      "amazon-ads",
      "attentive",
      "callrail",
      "choozle",
      "criteo",
      "csv",
      "facebook-pages",
      "ga4",
      "google-ads",
      "gsc",
      "http",
      "hubspot",
      "impact",
      "instagram",
      "judge-me",
      "klaviyo",
      "linkedin-ads",
      "linkedin-pages",
      "mailchimp",
      "merchant-center",
      "meta-ads",
      "microsoft-ads",
      "mntn",
      "okendo",
      "omnisend",
      "pinterest",
      "pinterest-ads",
      "recharge",
      "reddit-ads",
      "semrush",
      "sheets",
      "shopify",
      "skio",
      "snapchat-ads",
      "tiktok",
      "tiktok-ads",
      "yotpo",
      "youtube",
    ]);
  });

  it("tidy a typed account ID into the form each connector's config takes", () => {
    const cases: [string, string, Record<string, unknown>][] = [
      ["google-ads", " 123-456-7890 ", { customerId: "1234567890" }],
      ["meta-ads", "1234567890", { adAccountId: "act_1234567890" }],
      ["meta-ads", "act_1234567890", { adAccountId: "act_1234567890" }],
      ["ga4", "properties/123456789", { propertyId: "123456789" }],
      ["gsc", " sc-domain:example.com ", { siteUrl: "sc-domain:example.com" }],
      ["merchant-center", " 123 456 789 ", { accountId: "123456789" }],
      ["merchant-center", "accounts/123456789", { accountId: "123456789" }],
      ["tiktok-ads", " 7000000000000000001 ", { advertiserId: "7000000000000000001" }],
      ["linkedin-ads", "512 345 678", { adAccountId: "512345678" }],
      ["linkedin-pages", "10 000 001", { organizationId: "10000001" }],
      ["microsoft-ads", " 130 000 001 ", { accountId: "130000001" }],
      ["amazon-ads", " 1000000000000001 ", { profileId: "1000000000000001" }],
      ["pinterest-ads", " 549 700 000 001 ", { adAccountId: "549700000001" }],
      [
        "snapchat-ads",
        " 8ADC3DB7-8148-4FBF-999C-8D2266369D74 ",
        { adAccountId: "8adc3db7-8148-4fbf-999c-8d2266369d74" },
      ],
      ["reddit-ads", " a2_abc123 ", { adAccountId: "a2_abc123" }],
      ["youtube", " UCexampleexampleexample1 ", { channelId: "UCexampleexampleexample1" }],
      [
        "youtube",
        "https://www.youtube.com/channel/UCexampleexampleexample1?view=about",
        { channelId: "UCexampleexampleexample1" },
      ],
    ];
    for (const [provider, typed, config] of cases) {
      const setup = providerSetup(provider);
      if (!setup) throw new Error(`no ${provider} setup`);
      const id = typedAccountId(setup, typed);
      const account = { id, name: id, timeZone: null, currency: null };
      expect(setup.connector.configSchema.parse(setup.configFor(account))).toEqual(config);
    }
  });

  it("take no typed ID where a login reaches one account, and say why a list can be empty", () => {
    for (const id of ["shopify", "klaviyo"]) {
      const setup = providerSetup(id);
      if (!setup) throw new Error(`no ${id} setup`);
      expect(() => typedAccountId(setup, "anything")).toThrow("can't be typed in");
    }
    for (const p of PROVIDERS) expect(p.emptyHelp.length).toBeGreaterThan(40);
  });

  it("read AdRoll in its own UTC days, with a typed advertisable EID", () => {
    const setup = providerSetup("adroll");
    if (!setup) throw new Error("no adroll setup");
    expect(setup.brandZone).toBeUndefined();
    expect(setup.brandCurrency).toBeUndefined();
    const id = typedAccountId(setup, " ABC123 ");
    expect(setup.configFor({ id, name: id, timeZone: "UTC", currency: "USD" })).toEqual({
      advertisableId: "ABC123",
    });
  });

  it("read Criteo in the brand's own zone and currency, with a typed advertiser ID", () => {
    const setup = providerSetup("criteo");
    if (!setup) throw new Error("no criteo setup");
    expect(setup.brandZone).toBe(true);
    expect(setup.brandCurrency).toBe(true);
    const id = typedAccountId(setup, " 12345 ");
    expect(setup.configFor({ id, name: id, timeZone: null, currency: null })).toEqual({
      advertiserId: "12345",
    });
  });

  it("read an Omnisend brand in the brand's reporting zone, from its one pasted key", () => {
    const setup = providerSetup("omnisend");
    if (!setup) throw new Error("no omnisend setup");
    // Omnisend's reports count days in any zone they're asked in; its revenue keeps its currency.
    expect(setup.brandZone).toBe(true);
    expect(setup.brandCurrency).toBeUndefined();
    expect(setup.fields).toEqual([{ name: "apiKey", label: "API key", secret: true }]);
    // A key reaches one brand, listed for the person to pick; never typed.
    expect(() => typedAccountId(setup, "000000000000000000000b01")).toThrow("can't be typed in");
    const account = {
      id: "000000000000000000000b01",
      name: "Example Store",
      timeZone: null,
      currency: "USD",
    };
    expect(setup.connector.configSchema.parse(setup.configFor(account))).toEqual({
      brandId: "000000000000000000000b01",
    });
  });

  it("read a Skio store in the brand's reporting zone, from its one pasted token", () => {
    const setup = providerSetup("skio");
    if (!setup) throw new Error("no skio setup");
    // Subscriptions are counted on the brand's days; amounts keep their own currency.
    expect(setup.brandZone).toBe(true);
    expect(setup.brandCurrency).toBeUndefined();
    expect(setup.tokenExpiry).toBeUndefined();
    expect(setup.fields).toEqual([{ name: "apiToken", label: "API token", secret: true }]);
    // The setup says plainly the token can change subscriptions (ADR 0057).
    expect(setup.pasteHelp).toMatch(/can change subscriptions/);
    const id = "5a1e0000-0000-4000-8000-000000000001";
    expect(() => typedAccountId(setup, id)).toThrow("can't be typed in");
    const account = { id, name: "Skio store 5a1e0000", timeZone: null, currency: "USD" };
    expect(setup.connector.configSchema.parse(setup.configFor(account))).toEqual({ siteId: id });
  });

  it("read an Impact account in the brand's reporting zone, from its pasted SID and token", () => {
    const setup = providerSetup("impact");
    if (!setup) throw new Error("no impact setup");
    // Actions are counted on the brand's days; each carries its own currency.
    expect(setup.brandZone).toBe(true);
    expect(setup.brandCurrency).toBeUndefined();
    expect(setup.fields.map((f) => [f.name, f.secret])).toEqual([
      ["accountSid", false],
      ["authToken", true],
    ]);
    expect(
      readCredentials(setup, {
        accountSid: " IR0000000000000000000000000000001 ",
        authToken: "not_a_real_token",
      }),
    ).toEqual({ accountSid: "IR0000000000000000000000000000001", authToken: "not_a_real_token" });
    // A SID and token reach one account, listed for the person to pick; never typed.
    expect(() => typedAccountId(setup, "IR0000000000000000000000000000001")).toThrow(
      "can't be typed in",
    );
    const account = {
      id: "IR0000000000000000000000000000001",
      name: "Example Store US",
      timeZone: null,
      currency: null,
    };
    expect(setup.connector.configSchema.parse(setup.configFor(account))).toEqual({
      accountSid: "IR0000000000000000000000000000001",
    });
  });

  it("read an Attentive account from its SFTP login, in the brand's zone and currency", () => {
    const setup = providerSetup("attentive");
    if (!setup) throw new Error("no attentive setup");
    // The feed's events carry instants and its order values no currency (ADR 0055).
    expect(setup.brandZone).toBe(true);
    expect(setup.brandCurrency).toBe(true);
    expect(setup.fields.map((f) => [f.name, f.secret, f.optional ?? false])).toEqual([
      ["host", false, false],
      ["username", false, false],
      ["password", true, true],
      ["privateKey", true, true],
      ["hostKey", false, true],
    ]);
    // A login is one account, listed for the person to pick; never typed.
    expect(() => typedAccountId(setup, "examplestore@sftp.example.com")).toThrow(
      "can't be typed in",
    );
    const account = {
      id: "examplestore@sftp.example.com",
      name: "Attentive (examplestore)",
      timeZone: null,
      currency: null,
    };
    expect(
      setup.connector.configSchema.parse({ ...setup.configFor(account), currency: "USD" }),
    ).toEqual({ account: "examplestore@sftp.example.com", currency: "USD" });
    const host = setup.fields.find((f) => f.name === "host");
    expect(host?.normalize?.("sftp://sftp.example.com:2222/")).toBe("sftp.example.com:2222");
  });

  it("put a pasted private key back on its lines", () => {
    const body = "A".repeat(100);
    expect(
      privateKeyText(
        `-----BEGIN OPENSSH PRIVATE KEY----- ${body} -----END OPENSSH PRIVATE KEY-----`,
      ),
    ).toBe(
      `-----BEGIN OPENSSH PRIVATE KEY-----\n${"A".repeat(64)}\n${"A".repeat(36)}\n-----END OPENSSH PRIVATE KEY-----\n`,
    );
    expect(privateKeyText("not a key")).toBe("not a key");
  });

  it("read a CallRail company in the brand's zone, its values in the brand's currency", () => {
    const setup = providerSetup("callrail");
    if (!setup) throw new Error("no callrail setup");
    // Calls count on the brand's days; CallRail gives values no currency (ADR 0049).
    expect(setup.brandZone).toBe(true);
    expect(setup.brandCurrency).toBe(true);
    expect(setup.fields.find((f) => f.name === "apiKey")?.secret).toBe(true);
    // A company is picked from the key's accounts, never typed.
    expect(() => typedAccountId(setup, "COM1")).toThrow("can't be typed in");
    const account = {
      id: "COM0000000000000000000000000000c1",
      name: "Example HVAC",
      timeZone: null,
      currency: null,
      parentId: "ACC0000000000000000000000000000a1",
    };
    expect(
      setup.connector.configSchema.parse({ ...setup.configFor(account), currency: "USD" }),
    ).toEqual({
      accountId: "ACC0000000000000000000000000000a1",
      companyId: "COM0000000000000000000000000000c1",
      currency: "USD",
    });
  });

  it("read a Mailchimp account in the brand's zone, with the brand's currency for rows without orders", () => {
    const setup = providerSetup("mailchimp");
    if (!setup) throw new Error("no mailchimp setup");
    // Campaigns count on the brand's days; an account with no store has no currency (ADR 0026).
    expect(setup.brandZone).toBe(true);
    expect(setup.brandCurrency).toBe(true);
    expect(setup.fields.map((f) => [f.name, f.secret])).toEqual([["apiKey", true]]);
    // The account is the one the key reaches, never typed.
    expect(() => typedAccountId(setup, "0a0a0a0a0a")).toThrow("can't be typed in");
    const account = {
      id: "0a0a0a0a0a",
      name: "Example Outfitters",
      timeZone: null,
      currency: null,
    };
    expect(
      setup.connector.configSchema.parse({ ...setup.configFor(account), currency: "USD" }),
    ).toEqual({ accountId: "0a0a0a0a0a", currency: "USD" });
  });

  it("name a Choozle login by its API profile's email, and list its accounts with no typed ID", () => {
    const setup = providerSetup("choozle");
    if (!setup) throw new Error("no choozle setup");
    expect(setup.loginLabel?.({ email: " api@example.com ", apiKey: "secret" })).toBe(
      "Choozle (api@example.com)",
    );
    expect(setup.fields.find((f) => f.name === "apiKey")?.secret).toBe(true);
    expect(() => typedAccountId(setup, "4821")).toThrow("can't be typed in");
    const account = { id: "4821", name: "Demo", timeZone: null, currency: "USD" };
    expect(setup.connector.configSchema.parse(setup.configFor(account))).toEqual({
      accountId: "4821",
    });
  });

  it("keep a CSV login's file host as an origin, however it's pasted", () => {
    expect(fileOrigin("reports.example.com")).toBe("https://reports.example.com");
    expect(fileOrigin("https://Reports.example.com/exports/a.csv?x=1")).toBe(
      "https://reports.example.com",
    );
    // An http host stays http, for the connector's schema to refuse.
    expect(fileOrigin("http://reports.example.com")).toBe("http://reports.example.com");
  });

  it("are listed alphabetically by name", () => {
    expect(PROVIDERS.map((p) => p.name)).toEqual([
      "AdRoll",
      "Amazon Ads",
      "Attentive",
      "CallRail",
      "Choozle",
      "Criteo",
      "CSV file",
      "Facebook Pages",
      "Google Ads",
      "Google Analytics 4",
      "Google Merchant Center",
      "Google Search Console",
      "Google Sheets",
      "HTTP request",
      "HubSpot",
      "Impact.com",
      "Instagram",
      "Judge.me",
      "Klaviyo",
      "LinkedIn Ads",
      "LinkedIn Pages",
      "Mailchimp",
      "Meta Ads",
      "Microsoft Advertising",
      "MNTN",
      "Okendo",
      "Omnisend",
      "Pinterest",
      "Pinterest Ads",
      "Recharge",
      "Reddit Ads",
      "Semrush",
      "Shopify",
      "Skio",
      "Snapchat Ads",
      "TikTok",
      "TikTok Ads",
      "Yotpo",
      "YouTube",
    ]);
  });
});

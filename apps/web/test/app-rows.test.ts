import { describe, expect, it } from "vitest";
import { APP_MODELS, issueUrl, NO_API_YET } from "../lib/app-models.ts";
import {
  appsRowDetail,
  appsRows,
  appsRowStatus,
  linkOnly,
  loginTally,
  needingApp,
  pasteLoginProviders,
  visibilityNote,
} from "../lib/app-rows.ts";
import { ConnectorVisibilityForm, KIND_ORDER } from "../lib/platform-app-forms.ts";

describe("Integrations rows", () => {
  it("list every platform once, by name, each kind of app as one row", () => {
    const rows = appsRows();
    expect(rows.map((r) => r.name)).toEqual([
      "AdRoll",
      "Amazon",
      "Attentive",
      "Awin",
      "CallRail",
      "Choozle",
      "Criteo",
      "CSV file",
      "Google",
      "HTTP request",
      "HubSpot",
      "Impact.com",
      "Judge.me",
      "Klaviyo",
      "LinkedIn",
      "Mailchimp",
      "Meta",
      "Microsoft",
      "MNTN",
      "Okendo",
      "Omnisend",
      "Pinterest",
      "Postscript",
      "Recharge",
      "Reddit",
      "Semrush",
      "Shopify",
      "Shopify Collabs",
      "Skio",
      "Snapchat",
      "StackAdapt",
      "Tatari",
      "The Trade Desk",
      "TikTok",
      "Yotpo",
    ]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    for (const kind of KIND_ORDER) expect(rows.find((r) => r.app === kind)?.id).toBe(kind);
  });

  it("put every connector under exactly one row", () => {
    const providers = appsRows().flatMap((r) => r.connectors.map((c) => c.provider));
    expect([...providers].sort()).toEqual(APP_MODELS.map((c) => c.provider).sort());
    expect(
      appsRows()
        .find((r) => r.id === "google")
        ?.connectors.map((c) => c.name),
    ).toEqual([
      "Google Ads",
      "Google Analytics 4",
      "Google Merchant Center",
      "Google Search Console",
      "Google Sheets",
      "YouTube",
    ]);
    const hubspot = appsRows().find((r) => r.id === "hubspot");
    expect(hubspot?.app).toBeUndefined();
    expect(hubspot?.connectors.map((c) => c.provider)).toEqual(["hubspot"]);
  });

  it("show a row's one connector's logo, or the app kind's tile when it covers several", () => {
    const tile = (id: string) => appsRows().find((r) => r.id === id)?.tile;
    // Meta Ads and Facebook Pages share the Meta app (ADR 0046).
    expect(tile("meta")).toBe("meta");
    expect(tile("shopify")).toBe("shopify");
    expect(tile("hubspot")).toBe("hubspot");
    expect(tile("google")).toBe("google");
  });

  it("say how many apps a platform has, or that it needs none", () => {
    const row = (id: string) => {
      const found = appsRows().find((r) => r.id === id);
      if (!found) throw new Error(id);
      return found;
    };
    const none = { total: 0, reauth: 0 };
    const status = (id: string, apps: number, serverGoogleClient = false, logins = none) =>
      appsRowStatus(row(id), { apps, serverGoogleClient, logins });
    expect(status("meta", 0)).toEqual({ label: "No app yet", tone: "neutral" });
    expect(status("meta", 1)).toEqual({ label: "1 app set up", tone: "success" });
    expect(status("meta", 3, true).label).toBe("3 apps set up");
    // The server's own Google client stands in only for Google, and only when there's none.
    expect(status("google", 0, true)).toEqual({ label: "Server's client", tone: "info" });
    expect(status("google", 2, true).label).toBe("2 apps set up");
    expect(status("meta", 0, true).label).toBe("No app yet");
    // An app platform says where its apps stand, whatever logins it has.
    expect(status("klaviyo", 0, false, { total: 2, reauth: 1 }).label).toBe("No app yet");
  });

  it("say what a connector with no app has: its logins, or that a file's link adds it", () => {
    const row = (id: string) => {
      const found = appsRows().find((r) => r.id === id);
      if (!found) throw new Error(id);
      return found;
    };
    const status = (id: string, total: number, reauth = 0) =>
      appsRowStatus(row(id), { apps: 0, serverGoogleClient: true, logins: { total, reauth } });
    // Never "Not needed": every row says what it takes and where it stands.
    for (const r of appsRows()) {
      for (const n of [0, 1, 2]) {
        const { label } = appsRowStatus(r, {
          apps: n,
          serverGoogleClient: false,
          logins: { total: n, reauth: 0 },
        });
        expect(label).not.toMatch(/not needed/i);
      }
    }
    for (const id of ["choozle", "hubspot"]) {
      expect(status(id, 0)).toEqual({ label: "No login yet", tone: "neutral" });
      expect(status(id, 1)).toEqual({ label: "1 login", tone: "success" });
      expect(status(id, 2)).toEqual({ label: "2 logins", tone: "success" });
      expect(status(id, 2, 1)).toEqual({ label: "1 needs reconnecting", tone: "warning" });
      expect(status(id, 3, 3)).toEqual({ label: "3 need reconnecting", tone: "warning" });
    }
    // A CSV file is read from its link, added in a brand's Connections: no login to count.
    expect(status("csv", 0)).toEqual({ label: "File link per brand", tone: "neutral" });
    expect(status("csv", 4, 1)).toEqual({ label: "File link per brand", tone: "neutral" });
    expect(linkOnly(row("csv"))).toBe(true);
    // So is an HTTP request: built in a brand's Connections, with its login made there.
    expect(status("http", 2)).toEqual({ label: "Request per brand", tone: "neutral" });
    expect(linkOnly(row("http"))).toBe(true);
    expect(linkOnly(row("choozle"))).toBe(false);
    expect(linkOnly(row("google"))).toBe(false);
  });

  it("list a platform with no API to read yet, with no connector, login or switch", () => {
    for (const id of ["postscript"]) {
      const r = appsRows().find((row) => row.id === id);
      if (!r?.noApi) throw new Error(id);
      expect(r.app).toBeUndefined();
      expect(r.connectors).toEqual([]);
      expect(r.noApi.issue).toBe(331);
      expect(linkOnly(r)).toBe(false);
      // Whatever the workspace has, it says only that there's no API yet.
      for (const n of [0, 2]) {
        expect(
          appsRowStatus(r, { apps: n, serverGoogleClient: true, logins: { total: n, reauth: n } }),
        ).toEqual({ label: "No API yet", tone: "neutral" });
      }
      // It's never offered for a pasted login.
      expect(pasteLoginProviders()).not.toContain(id);
    }
    const postscript = appsRows().find((r) => r.id === "postscript");
    if (!postscript) throw new Error("postscript");
    expect(appsRowDetail(postscript, new Set())).toBe(
      "For SMS campaigns and automations, once there's an API",
    );
    expect(issueUrl(331)).toBe("https://github.com/Backcast-HQ/backcast/issues/331");
    // Attentive is read from its SFTP data feeds now (ADR 0055): a connector, pasted once.
    const attentive = appsRows().find((r) => r.id === "attentive");
    expect(attentive?.noApi).toBeUndefined();
    expect(pasteLoginProviders()).toContain("attentive");
    // A connector Backcast has is never also listed as having no API.
    const providers = new Set(APP_MODELS.map((c) => c.provider));
    for (const p of NO_API_YET) expect(providers.has(p.id)).toBe(false);
  });

  it("tally a row's logins from the workspace's logins of every provider", () => {
    const google = appsRows().find((r) => r.id === "google");
    const choozle = appsRows().find((r) => r.id === "choozle");
    if (!google || !choozle) throw new Error("rows");
    const logins = [
      { provider: "google-ads", status: "ok" },
      { provider: "ga4", status: "reauth_required" },
      { provider: "choozle", status: "ok" },
      { provider: "meta-ads", status: "reauth_required" },
    ];
    expect(loginTally(google, logins)).toEqual({ total: 2, reauth: 1 });
    expect(loginTally(choozle, logins)).toEqual({ total: 1, reauth: 0 });
    expect(loginTally(choozle, [])).toEqual({ total: 0, reauth: 0 });
  });

  it("name each connector in beta, and each hidden one, as such on its row", () => {
    const google = appsRows().find((r) => r.id === "google");
    if (!google) throw new Error("google");
    expect(appsRowDetail(google, new Set())).toBe(
      "For Google Ads, Google Analytics 4, Google Merchant Center (beta), Google Search Console, Google Sheets (beta), YouTube",
    );
    expect(appsRowDetail(google, new Set(["youtube", "sheets", "hubspot"]))).toBe(
      "For Google Ads, Google Analytics 4, Google Merchant Center (beta), Google Search Console, Google Sheets (beta, hidden), YouTube (hidden)",
    );
  });

  it("cover LinkedIn Ads and LinkedIn Pages in one row, Pages needing its own product", () => {
    const linkedin = appsRows().find((r) => r.id === "linkedin");
    if (!linkedin) throw new Error("linkedin");
    expect(linkedin.connectors.map((c) => c.provider)).toEqual(["linkedin-ads", "linkedin-pages"]);
    expect(linkedin.tile).toBe("linkedin");
    // ADR 0052, section 6: said until a working LinkedIn Pages login shows an app has it.
    expect([...needingApp([])]).toEqual(["linkedin-pages", "tiktok"]);
    expect([...needingApp([{ provider: "linkedin-pages", status: "reauth" }])]).toEqual([
      "linkedin-pages",
      "tiktok",
    ]);
    expect(needingApp([{ provider: "linkedin-pages", status: "ok" }]).has("linkedin-pages")).toBe(
      false,
    );
    expect(needingApp([{ provider: "linkedin-ads", status: "ok" }]).has("linkedin-pages")).toBe(
      true,
    );
    expect(appsRowDetail(linkedin, new Set(), needingApp([]))).toBe(
      "For LinkedIn Ads (beta), LinkedIn Pages (beta, needs the Community Management API)",
    );
    expect(appsRowDetail(linkedin, new Set())).toBe(
      "For LinkedIn Ads (beta), LinkedIn Pages (beta)",
    );
  });

  it("cover TikTok Ads and TikTok in one row, TikTok needing the Accounts permission (ADR 0050)", () => {
    const tiktok = appsRows().find((r) => r.id === "tiktok");
    if (!tiktok) throw new Error("tiktok");
    expect(tiktok.connectors.map((c) => c.provider)).toEqual(["tiktok", "tiktok-ads"]);
    expect(needingApp([{ provider: "tiktok-ads", status: "ok" }]).has("tiktok")).toBe(true);
    expect(needingApp([{ provider: "tiktok", status: "ok" }]).has("tiktok")).toBe(false);
    expect(appsRowDetail(tiktok, new Set(), needingApp([]))).toBe(
      "For TikTok (beta, needs the TikTok Accounts permission), TikTok Ads (beta)",
    );
    const pinterest = appsRows().find((r) => r.id === "pinterest");
    expect(pinterest?.connectors.map((c) => c.provider)).toEqual(["pinterest", "pinterest-ads"]);
  });

  it("say plainly that hiding a connector leaves its connections alone", () => {
    expect(visibilityNote(true, 0)).toBe("Offered when adding a connection.");
    expect(visibilityNote(true, 2)).toBe(
      "Offered when adding a connection. Hiding it leaves its 2 connections syncing and showing everywhere.",
    );
    expect(visibilityNote(false, 0)).toBe("Hidden from Add a connection.");
    expect(visibilityNote(false, 1)).toBe(
      "Hidden from Add a connection. Its 1 connection keeps syncing and showing everywhere.",
    );
    expect(visibilityNote(false, 3)).toBe(
      "Hidden from Add a connection. Its 3 connections keep syncing and showing everywhere.",
    );
  });

  it("take a visibility change only for a connector Backcast has", () => {
    const form = { slug: "demo", provider: "hubspot", shown: "off" };
    expect(ConnectorVisibilityForm.safeParse(form).success).toBe(true);
    expect(ConnectorVisibilityForm.safeParse({ ...form, provider: "nope" }).success).toBe(false);
    expect(ConnectorVisibilityForm.safeParse({ ...form, shown: "maybe" }).success).toBe(false);
  });
});

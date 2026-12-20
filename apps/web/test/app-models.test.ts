import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APP_MODELS,
  appModels,
  appNeeds,
  connectorDocsUrl,
  connectorsUsing,
  DOCS_PAGES,
} from "../lib/app-models.ts";
import { PROVIDERS } from "../lib/connectors.ts";
import { KIND_ORDER } from "../lib/platform-app-forms.ts";

describe("app models", () => {
  it("cover every connector once, by the name the connection picker uses", () => {
    expect(APP_MODELS.map((c) => [c.provider, c.name])).toEqual(
      PROVIDERS.map((p) => [p.id, p.name]),
    );
  });

  it("give each connector at least one way in, each with words", () => {
    for (const c of APP_MODELS) {
      expect(c.models.length, c.provider).toBeGreaterThan(0);
      for (const m of c.models) {
        expect(m.title.trim(), c.provider).not.toBe("");
        expect(m.guidance.trim(), c.provider).not.toBe("");
      }
    }
  });

  it("name an app the Apps page offers exactly where the way in signs in through one", () => {
    for (const c of APP_MODELS) {
      for (const m of c.models) {
        const signsIn = m.kind === "agency-app" || m.kind === "brand-app";
        expect(m.app !== undefined, `${c.provider}: ${m.title}`).toBe(signsIn);
        if (m.app) expect(KIND_ORDER).toContain(m.app);
      }
    }
  });

  it("recommend an app for every brand wherever the platform has one", () => {
    for (const c of APP_MODELS) {
      const agency = c.models.findIndex((m) => m.kind === "agency-app");
      if (agency >= 0) expect(agency, c.provider).toBe(0);
    }
    expect(appModels("klaviyo")?.models.map((m) => m.kind)).toEqual(["agency-app", "key"]);
    expect(appModels("hubspot")?.models.map((m) => m.kind)).toEqual(["key", "token"]);
  });

  it("say which connectors each kind of app serves", () => {
    expect(connectorsUsing("google")).toEqual([
      "Google Ads",
      "Google Analytics 4",
      "Google Merchant Center",
      "Google Search Console",
      "Google Sheets",
      "YouTube",
    ]);
    expect(connectorsUsing("shopify")).toEqual(["Shopify"]);
    expect(connectorsUsing("klaviyo")).toEqual(["Klaviyo"]);
    for (const kind of KIND_ORDER) expect(connectorsUsing(kind).length, kind).toBeGreaterThan(0);
  });

  // The Apps page no longer lists the ways in: each connector's docs page does, and must keep up.
  it("are each listed on the connector's docs page, the recommended one first", () => {
    for (const c of APP_MODELS) {
      const page = DOCS_PAGES[c.provider];
      expect(page, c.provider).toBeDefined();
      const text = readFileSync(
        new URL(`../../docs/content/docs/${page}.mdx`, import.meta.url),
        "utf8",
      );
      const start = text.indexOf("## Ways to connect");
      expect(start, page).toBeGreaterThan(0);
      const section = text.slice(start, text.indexOf("\n## ", start + 1));
      c.models.forEach((m, i) => {
        expect(section, `${page}: ${m.title}`).toContain(`${i + 1}. **${m.title}**`);
      });
      if (c.models.length > 1) expect(section).toContain("(recommended)");
      else expect(section).not.toContain("(recommended)");
    }
  });

  it("say what a connector needs of its app beyond its platform's other connectors", () => {
    expect(APP_MODELS.filter((c) => c.needs).map((c) => c.provider)).toEqual([
      "linkedin-pages",
      "tiktok",
    ]);
    expect(appNeeds("tiktok")).toMatchObject({
      product: "the TikTok Accounts permission",
      href: "https://docs.backcasthq.com/connectors/tiktok#set-up-the-tiktok-app",
    });
    expect(appNeeds("linkedin-pages")).toMatchObject({
      product: "the Community Management API",
      href: "https://docs.backcasthq.com/connectors/linkedin-pages#set-up-a-linkedin-app",
    });
    expect(appNeeds("linkedin-ads")).toBeUndefined();
    // Each docs anchor names a section the page has.
    for (const c of APP_MODELS.filter((m) => m.needs)) {
      const text = readFileSync(
        new URL(`../../docs/content/docs/${DOCS_PAGES[c.provider]}.mdx`, import.meta.url),
        "utf8",
      );
      const headings = [...text.matchAll(/^## (.+)$/gm)].map((m) =>
        (m[1] ?? "")
          .toLowerCase()
          .replace(/[^a-z0-9 ]/g, "")
          .replace(/ /g, "-"),
      );
      expect(headings, c.provider).toContain(c.needs?.anchor);
    }
  });

  it("link each connector to its docs page", () => {
    expect(connectorDocsUrl("gsc")).toBe(
      "https://docs.backcasthq.com/connectors/search-console#ways-to-connect",
    );
    expect(connectorDocsUrl("nope")).toBe("https://docs.backcasthq.com/connectors");
  });
});

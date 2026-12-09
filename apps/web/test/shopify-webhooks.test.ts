import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  parsePrivacyRequest,
  shopifyGrant,
  shopifyWebhookValid,
  webhookStale,
} from "../lib/shopify-webhooks.ts";

const SECRET = "test-app-secret";
const sign = (body: string, secret = SECRET) =>
  createHmac("sha256", secret).update(body, "utf8").digest("base64");

describe("shopifyWebhookValid", () => {
  const body = JSON.stringify({ shop_id: 1, shop_domain: "store.myshopify.com" });

  it("accepts the body Shopify signed with the app's secret", () => {
    expect(shopifyWebhookValid(body, sign(body), SECRET)).toBe(true);
  });

  it("refuses a missing or wrong signature, another secret, or a changed body", () => {
    expect(shopifyWebhookValid(body, null, SECRET)).toBe(false);
    expect(shopifyWebhookValid(body, "", SECRET)).toBe(false);
    expect(shopifyWebhookValid(body, sign(body, "other-secret"), SECRET)).toBe(false);
    expect(shopifyWebhookValid(`${body} `, sign(body), SECRET)).toBe(false);
    expect(shopifyWebhookValid(body, sign(body).slice(0, -2), SECRET)).toBe(false);
  });
});

describe("parsePrivacyRequest", () => {
  it("reads the store from each privacy topic", () => {
    for (const topic of ["customers/data_request", "customers/redact", "shop/redact"]) {
      expect(
        parsePrivacyRequest(topic, JSON.stringify({ shop_domain: "store.myshopify.com" })),
      ).toEqual({ topic, shop: "store.myshopify.com" });
    }
  });

  it("ignores other topics, bodies that aren't JSON, and stores that aren't myshopify.com", () => {
    const ok = JSON.stringify({ shop_domain: "store.myshopify.com" });
    expect(parsePrivacyRequest("orders/create", ok)).toBeNull();
    expect(parsePrivacyRequest(null, ok)).toBeNull();
    expect(parsePrivacyRequest("shop/redact", "not json")).toBeNull();
    expect(
      parsePrivacyRequest("shop/redact", JSON.stringify({ shop_domain: "evil.example.com" })),
    ).toBeNull();
    expect(parsePrivacyRequest("shop/redact", JSON.stringify({}))).toBeNull();
  });
});

describe("webhookStale", () => {
  const now = new Date("2026-12-09T12:00:00Z");
  it("acts on anything Shopify could still be retrying, and nothing older", () => {
    expect(webhookStale("2026-12-09T11:59:00Z", now)).toBe(false);
    expect(webhookStale("2026-12-07T12:00:00Z", now)).toBe(false); // 48 hours of retries
    expect(webhookStale("2026-12-05T12:00:00Z", now)).toBe(true);
  });
  it("leaves a request without a readable time to its signature", () => {
    expect(webhookStale(null, now)).toBe(false);
    expect(webhookStale("yesterday", now)).toBe(false);
  });
});

describe("shopifyGrant", () => {
  const creds = { shop: "a-shop.myshopify.com", accessToken: "shpat_test", clientId: "app" };
  const answer =
    (status: number, body: unknown = {}) =>
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });

  it("is live when the shop answers with its token", async () => {
    const shop = {
      name: "A shop",
      ianaTimezone: "UTC",
      currencyCode: "USD",
      myshopifyDomain: "a-shop.myshopify.com",
    };
    expect(await shopifyGrant(creds, answer(200, { data: { shop } }))).toBe("live");
  });

  it("is revoked when Shopify refuses the token, as after an uninstall", async () => {
    expect(await shopifyGrant(creds, answer(401))).toBe("revoked");
  });

  it("is unknown for anything else: a 403, an outage, no network, or credentials it can't read", async () => {
    expect(await shopifyGrant(creds, answer(403))).toBe("unknown");
    expect(await shopifyGrant(creds, answer(404))).toBe("unknown");
    expect(await shopifyGrant(creds, answer(503))).toBe("unknown");
    expect(
      await shopifyGrant(creds, async () => {
        throw new TypeError("fetch failed");
      }),
    ).toBe("unknown");
    expect(await shopifyGrant({ shop: "a-shop.myshopify.com" }, answer(401))).toBe("unknown");
  });

  it("never refreshes an expiring token, and can't call its 401 a revocation", async () => {
    const asked: string[] = [];
    const expiring = { ...creds, refreshToken: "r", clientSecret: "s" };
    const res = await shopifyGrant(expiring, async (request) => {
      asked.push(new URL(request.url).pathname);
      return answer(401)();
    });
    expect(res).toBe("unknown");
    expect(asked.some((p) => p.includes("oauth"))).toBe(false);
  });
});

import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parsePrivacyRequest, shopifyWebhookValid, webhookStale } from "../lib/shopify-webhooks.ts";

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
  it("reads the store from each privacy topic, and the customer from a customer's", () => {
    const body = JSON.stringify({
      shop_domain: "store.myshopify.com",
      customer: { id: 6543210987654, email: "not-kept@example.com" },
      data_request: { id: 9999 },
    });
    expect(parsePrivacyRequest("shop/redact", body)).toEqual({
      topic: "shop/redact",
      shop: "store.myshopify.com",
    });
    for (const topic of ["customers/data_request", "customers/redact"]) {
      // The customer's GID only, as the connector pseudonymizes it: never the email.
      expect(parsePrivacyRequest(topic, body)).toEqual({
        topic,
        shop: "store.myshopify.com",
        customer: "gid://shopify/Customer/6543210987654",
        request: "9999",
      });
    }
  });

  it("reads a customer request with no usable customer as none, for handling by hand", () => {
    for (const customer of [undefined, {}, { id: -1 }, { id: "x1" }, { id: 1.5 }]) {
      expect(
        parsePrivacyRequest(
          "customers/redact",
          JSON.stringify({ shop_domain: "store.myshopify.com", customer }),
        ),
      ).toEqual({
        topic: "customers/redact",
        shop: "store.myshopify.com",
        customer: null,
        request: null,
      });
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

// Shopify's three privacy webhooks, which every Shopify app must answer (CLAUDE.md: they ship in
// the core). Backcast keeps no Shopify customer data: orders are loaded without their customer,
// so the two customer requests have nothing to return or erase. shop/redact, sent 48 hours after a
// store uninstalls the app, erases everything Backcast loaded from that store.
import { createHmac, timingSafeEqual } from "node:crypto";
import { SHOP_DOMAIN } from "@backcast/db";
import { z } from "zod";

export const PRIVACY_TOPICS = [
  "customers/data_request",
  "customers/redact",
  "shop/redact",
] as const;
export type PrivacyTopic = (typeof PRIVACY_TOPICS)[number];

/**
 * Whether Shopify signed this body with the app's secret: the X-Shopify-Hmac-Sha256 header is the
 * base64 HMAC-SHA256 of the raw body, exactly as sent.
 */
export function shopifyWebhookValid(
  body: string,
  hmac: string | null,
  clientSecret: string,
): boolean {
  if (!hmac) return false;
  const want = Buffer.from(
    createHmac("sha256", clientSecret).update(body, "utf8").digest("base64"),
  );
  const got = Buffer.from(hmac);
  return want.length === got.length && timingSafeEqual(want, got);
}

const shopPayload = z.object({ shop_domain: z.string().regex(SHOP_DOMAIN) });

export type PrivacyRequest =
  | { topic: "customers/data_request" | "customers/redact"; shop: string }
  | { topic: "shop/redact"; shop: string };

/** The request a verified webhook makes, or null for a topic or body Backcast doesn't handle. */
export function parsePrivacyRequest(topic: string | null, body: string): PrivacyRequest | null {
  if (!PRIVACY_TOPICS.includes(topic as PrivacyTopic)) return null;
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }
  const parsed = shopPayload.safeParse(json);
  if (!parsed.success) return null;
  return { topic: topic as PrivacyTopic, shop: parsed.data.shop_domain };
}

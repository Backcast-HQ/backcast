// Shopify's three privacy webhooks, which every Shopify app must answer (CLAUDE.md: they ship in
// the core). Backcast keeps no Shopify customer data: orders are loaded without their customer,
// so the two customer requests have nothing to return or erase. shop/redact, sent 48 hours after a
// store uninstalls the app, erases everything Backcast loaded from that store.
import { createHmac, timingSafeEqual } from "node:crypto";
import { SHOP_DOMAIN } from "@backcast/db";
import { ReauthRequiredError } from "@backcast/connectors-sdk";
import { connector as shopify } from "@backcast/connector-shopify";
import { z } from "zod";

export { PASTED_SHOPIFY_APP } from "@backcast/db";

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

/** How old a webhook may be: Shopify retries a failed delivery for up to 48 hours. */
export const WEBHOOK_MAX_AGE_MS = 72 * 60 * 60 * 1000;

/**
 * Whether a webhook is too old to act on, from Shopify's X-Shopify-Triggered-At, which stays the
 * same across retries. A partial guard only: the header isn't signed, so it stops a replay that
 * keeps the original headers, not one that edits them. A missing or unreadable header isn't stale.
 */
export function webhookStale(triggeredAt: string | null, now: Date): boolean {
  if (!triggeredAt) return false;
  const at = Date.parse(triggeredAt);
  if (Number.isNaN(at)) return false;
  return now.getTime() - at > WEBHOOK_MAX_AGE_MS;
}

/**
 * Whether a Shopify login's token still works, asked of Shopify itself: "revoked" when Shopify
 * refuses it (an uninstall revokes the app's tokens), "live" when the shop answers (the store is
 * still installed, or came back), "unknown" for anything else. An expiring token is refreshed
 * first, since only the refresh says whether the grant stands.
 */
export async function shopifyGrant(
  credentials: unknown,
  http: (request: Request) => Promise<Response> = (r) => fetch(r),
): Promise<"revoked" | "live" | "unknown"> {
  const parsed = shopify.credentialsSchema.safeParse(credentials);
  if (!parsed.success) return "unknown";
  const ctx = {
    credentials: parsed.data,
    http,
    log: () => {},
    signal: AbortSignal.timeout(15_000),
    reportUsage: () => {},
  };
  try {
    const current =
      parsed.data.refreshToken !== undefined && shopify.refresh
        ? (await shopify.refresh({ ...ctx, loginId: "redact" })).credentials
        : parsed.data;
    await shopify.listAccounts?.({ ...ctx, credentials: current });
    return "live";
  } catch (error) {
    return error instanceof ReauthRequiredError ? "revoked" : "unknown";
  }
}

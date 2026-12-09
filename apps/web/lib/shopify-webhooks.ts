// Shopify's three privacy webhooks, which every Shopify app must answer (CLAUDE.md: they ship in
// the core). Backcast keeps no Shopify customer data: orders are loaded without their customer,
// so the two customer requests have nothing to return or erase. shop/redact, sent 48 hours after a
// store uninstalls the app, erases everything Backcast loaded from that store.
import { createHmac, timingSafeEqual } from "node:crypto";
import { SHOP_DOMAIN } from "@backcast/db";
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
 * same across retries. Not a guard against a determined replay: the header isn't signed, so it
 * stops only one that keeps the original headers. What bounds any replay is that shop/redact
 * erases only logins whose tokens Shopify refuses (shopifyGrant). A missing header isn't stale.
 */
export function webhookStale(triggeredAt: string | null, now: Date): boolean {
  if (!triggeredAt) return false;
  const at = Date.parse(triggeredAt);
  if (Number.isNaN(at)) return false;
  return now.getTime() - at > WEBHOOK_MAX_AGE_MS;
}

/**
 * Whether a Shopify login's token still works, asked of the shop itself. "revoked" only when the
 * shop answers 401, which is what an uninstall leaves behind; "live" when it answers with the
 * shop; "unknown" for anything else (403, 404, a frozen or closed store, an outage, no network),
 * left for a person. An expiring token is never
 * refreshed here, since that would spend the store's refresh token: it's "unknown" unless its
 * access token still answers.
 */
export async function shopifyGrant(
  credentials: unknown,
  http: (request: Request) => Promise<Response> = (r) => fetch(r),
): Promise<"revoked" | "live" | "unknown"> {
  const parsed = shopify.credentialsSchema.safeParse(credentials);
  if (!parsed.success || !shopify.listAccounts) return "unknown";
  // Only the shop's own answer counts: kept to tell a plain 401 from every other refusal.
  let status: number | undefined;
  const watched = async (request: Request) => {
    const res = await http(request);
    status = res.status;
    return res;
  };
  try {
    await shopify.listAccounts({
      credentials: parsed.data,
      http: watched,
      log: () => {},
      signal: AbortSignal.timeout(15_000),
      reportUsage: () => {},
    });
    return "live";
  } catch {
    // An expiring access token that has lapsed also answers 401, so it can't prove a revocation.
    if (status === 401 && parsed.data.refreshToken === undefined) return "revoked";
    return "unknown";
  }
}

/**
 * Where Shopify sends a workspace app's privacy webhooks. The path names the app, so the route
 * knows which secret signed the request; what it erases is found by the app's client ID.
 */
export function shopifyWebhookUrl(
  workspaceId: string,
  appId: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const base = env.BACKCAST_BASE_URL ?? "http://localhost:3000";
  return new URL(`/api/shopify/webhooks/${workspaceId}/${appId}`, base).toString();
}

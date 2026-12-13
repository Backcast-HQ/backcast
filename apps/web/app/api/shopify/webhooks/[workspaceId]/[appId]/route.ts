// Shopify's privacy webhooks for one of a workspace's Shopify apps: the Apps page shows this URL,
// /api/shopify/webhooks/<workspace>/<app>, to register for all three topics. The app's secret
// checks the signature; the erase stays in that workspace, and erases only logins granted to the
// app's client ID that Shopify confirms are revoked. See lib/shopify-webhooks.ts.
import { createLogger } from "@backcast/core";
import {
  eraseShopifyCustomer,
  postgresError,
  openPlatformApp,
  recordShopRedaction,
  sendShopRedaction,
  shopifyCustomerOrders,
} from "@backcast/db";
import { getDb, getVault } from "../../../../../../lib/db.ts";
import { getShopRedactQueue } from "../../../../../../lib/jobs.ts";
import {
  parsePrivacyRequest,
  PRIVACY_TOPICS,
  type PrivacyTopic,
  shopifyWebhookValid,
  webhookStale,
} from "../../../../../../lib/shopify-webhooks.ts";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;

/** The body as text, or null once it passes `max` bytes (the rest is never read). */
async function readCapped(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

const log = createLogger({ fields: { service: "web", task: "shopify-webhooks" } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The workspace's Shopify app named in the path, opened, or null when there's no such app. */
async function shopifyApp(
  workspaceId: string,
  appId: string,
): Promise<{ clientId: string; clientSecret: string } | null> {
  if (!UUID.test(workspaceId) || !UUID.test(appId)) return null;
  const app = await getDb().tenant.withWorkspace(workspaceId, (tx) =>
    openPlatformApp(tx, getVault(), appId, "shopify"),
  );
  return app?.clientId ? { clientId: app.clientId, clientSecret: app.secret } : null;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ workspaceId: string; appId: string }> },
): Promise<Response> {
  // Privacy payloads are a few kilobytes: refuse anything far bigger before reading or hashing it.
  const length = Number(request.headers.get("content-length") ?? "0");
  if (!Number.isFinite(length) || length > MAX_BODY_BYTES) {
    return new Response(null, { status: 413 });
  }
  // Read as a stream and stop at the cap, so a body with no length (chunked) can't be buffered whole.
  const body = await readCapped(request, MAX_BODY_BYTES);
  if (body === null) return new Response(null, { status: 413 });
  // Unsigned requests are refused before any database work.
  const hmac = request.headers.get("x-shopify-hmac-sha256");
  if (!hmac || !/^[A-Za-z0-9+/]{43}=$/.test(hmac)) return new Response(null, { status: 401 });
  const { workspaceId, appId } = await params;
  const app = await shopifyApp(workspaceId, appId);
  // No such Shopify app here, so no webhook to this address can be Shopify's.
  if (!app) return new Response(null, { status: 404 });
  if (!shopifyWebhookValid(body, hmac, app.clientSecret)) {
    return new Response(null, { status: 401 });
  }
  if (webhookStale(request.headers.get("x-shopify-triggered-at"), new Date())) {
    // Signed, but from long ago: a replay, not Shopify. Acknowledged and ignored.
    log.warn("shopify webhook ignored: too old", {
      topic: request.headers.get("x-shopify-topic"),
    });
    return new Response(null, { status: 200 });
  }
  const topic = request.headers.get("x-shopify-topic");
  const req = parsePrivacyRequest(topic, body);
  if (!req) {
    // A signed privacy request Backcast couldn't read would otherwise vanish: Shopify won't retry.
    if (PRIVACY_TOPICS.includes(topic as PrivacyTopic)) {
      log.error("shopify privacy request unreadable: handle it by hand", { topic });
    }
    // Signed, but not a request Backcast acts on: acknowledged so Shopify doesn't retry it.
    return new Response(null, { status: 200 });
  }
  if (req.topic !== "shop/redact") {
    // Backcast holds a customer only as this workspace's pseudonym on their orders and sales (ADR
    // 0034): never their details. Logged without the payload, which names the customer.
    if (req.customer === null) {
      log.error("shopify privacy request names no customer: handle it by hand", {
        topic: req.topic,
        shop: req.shop,
      });
      return new Response(null, { status: 200 });
    }
    const customer = req.customer;
    try {
      if (req.topic === "customers/redact") {
        // Erased at once, in this workspace, where the key that made the pseudonym lives. If it
        // fails, Shopify gets an error and retries.
        const erased = await getDb().tenant.withWorkspace(workspaceId, async (tx) =>
          eraseShopifyCustomer(tx, (await getVault().pseudonymizer(tx))(customer)),
        );
        log.info("shopify customers/redact: customer erased", { shop: req.shop, ...erased });
      } else {
        // All Backcast holds is the pseudonym on the orders counted here, and their report data.
        const orders = await getDb().tenant.withWorkspace(workspaceId, async (tx) =>
          shopifyCustomerOrders(tx, (await getVault().pseudonymizer(tx))(customer)),
        );
        log.info("shopify customers/data_request: only a pseudonym held, on these orders", {
          shop: req.shop,
          request: req.request,
          orders,
        });
      }
    } catch (error) {
      // Not the error itself: a failed query's message carries its parameters, the pseudonym.
      log.error("shopify privacy request failed; Shopify will retry", {
        topic: req.topic,
        shop: req.shop,
        error: error instanceof Error ? error.name : "unknown",
        code: postgresError(error)?.code ?? null,
      });
      return new Response(null, { status: 500 });
    }
    return new Response(null, { status: 200 });
  }
  // Shopify wants an answer within seconds: record the request and answer; a job erases.
  // (A job can't carry the shop: job payloads hold only ids and dates, ADR 0008, so the request is
  // kept in shopify_redactions and the job carries its id.)
  const shop = req.shop;
  log.warn("shopify shop/redact received: erasing this store's data", { shop, workspaceId });
  // Shopify sends this 48 hours after the uninstall, always with the time it was triggered. The
  // header isn't signed, so without it (or with a time to come) it's not acted on: a replay could
  // otherwise reach logins the store has made since.
  const triggered = Date.parse(request.headers.get("x-shopify-triggered-at") ?? "");
  if (!Number.isFinite(triggered) || triggered > Date.now() + 5 * 60_000) {
    log.error("shopify shop/redact with no usable trigger time: not erased, check it by hand", {
      shop,
    });
    return new Response(null, { status: 200 });
  }
  // An hour more than Shopify's 48 allows for clocks and delivery.
  const uninstalledBy = new Date(triggered - 49 * 3_600_000);
  // Recorded before Shopify gets its answer, since Shopify won't send it again: if this fails,
  // Shopify gets an error and retries. The worker carries it out in this workspace only, which
  // alone holds the secret that signed it (apps/worker/src/shop-redact.ts).
  let redactionId: string;
  try {
    redactionId = await getDb().tenant.withWorkspace(workspaceId, (tx) =>
      recordShopRedaction(tx, workspaceId, { clientId: app.clientId, shop, uninstalledBy }),
    );
  } catch (error) {
    log.error("shopify shop/redact could not be recorded; Shopify will retry", { shop, error });
    return new Response(null, { status: 500 });
  }
  // Queued now so it runs at once; if this fails, the worker's sweep queues it within about 25 minutes.
  try {
    await sendShopRedaction(await getShopRedactQueue(), { workspaceId, redactionId });
  } catch (error) {
    log.warn("shopify shop/redact recorded but not queued; the sweep will queue it", {
      shop,
      redactionId,
      error,
    });
  }
  return new Response(null, { status: 200 });
}

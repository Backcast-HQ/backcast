// Shopify's privacy webhooks for one of a workspace's Shopify apps: the Apps page shows this URL,
// /api/shopify/webhooks/<workspace>/<app>, to register for all three topics. The app's secret
// checks the signature; the erase covers every workspace's logins granted to the app's client ID,
// and erases only those Shopify confirms are revoked. See lib/shopify-webhooks.ts.
import { createLogger } from "@backcast/core";
import {
  eraseShopifyLogins,
  judgeShopifyLogins,
  openPlatformApp,
  shopifyLoginsFor,
} from "@backcast/db";
import { after } from "next/server";
import { getDb, getSystemDb, getVault } from "../../../../../../lib/db.ts";
import {
  parsePrivacyRequest,
  shopifyGrant,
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
  const { workspaceId, appId } = await params;
  const app = await shopifyApp(workspaceId, appId);
  // No such Shopify app here, so no webhook to this address can be Shopify's.
  if (!app) return new Response(null, { status: 404 });
  if (!shopifyWebhookValid(body, request.headers.get("x-shopify-hmac-sha256"), app.clientSecret)) {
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
    // Nothing to send or erase: Backcast never loads a Shopify customer's details. Logged without
    // the payload, which names the customer.
    log.info("shopify privacy request: no customer data held", {
      topic: req.topic,
      shop: req.shop,
    });
    return new Response(null, { status: 200 });
  }
  // Shopify wants an answer within seconds, and an install may have many workspaces: answer now,
  // then erase. Each workspace runs in its own transaction under RLS, and a run is idempotent.
  // (A job can't carry the shop: job payloads hold only ids and dates, ADR 0008. A durable queue
  // would need a table of pending requests; until then, the "received" log is the record.)
  const shop = req.shop;
  // Logged before any work, so a run cut short (a deploy, a crash) can still be found and repeated.
  log.warn("shopify shop/redact received: erasing this store's data", { shop });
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
  after(async () => {
    const totals = {
      connections: 0,
      logins: 0,
      unreadable: 0,
      unclear: 0,
      loose: 0,
      shared: 0,
      changed: 0,
    };
    let workspaceIds: string[];
    try {
      workspaceIds = await getSystemDb().workspaceIds();
    } catch (error) {
      log.error("shopify shop/redact failed: erase this store's data by hand", { shop, error });
      return;
    }
    // Each workspace on its own: one that fails doesn't stop the rest.
    let failed = 0;
    for (const workspaceId of workspaceIds) {
      try {
        const { tenant } = getDb();
        const found = await tenant.withWorkspace(workspaceId, (tx) =>
          shopifyLoginsFor(tx, getVault(), shop),
        );
        // Outside any transaction: this asks Shopify about each candidate login. The erase step
        // runs even with none, to count connections to the store that have no login.
        const judged = await judgeShopifyLogins(found, {
          clientId: app.clientId,
          uninstalledBy,
          grant: (credentials) => shopifyGrant(credentials),
        });
        const done = await tenant.withWorkspace(workspaceId, (tx) =>
          eraseShopifyLogins(tx, shop, judged.ours),
        );
        totals.connections += done.connections;
        totals.logins += done.logins;
        totals.unreadable += judged.unreadable;
        totals.unclear += judged.unclear;
        totals.loose += done.loose;
        totals.shared += done.shared;
        totals.changed += done.changed;
      } catch (error) {
        failed += 1;
        // Shopify won't send it again: this needs a person. Running it again is safe.
        log.error("shopify shop/redact failed in a workspace: erase this store's data by hand", {
          shop,
          workspaceId,
          error,
        });
      }
    }
    // Everything counted but not erased: any of it means a person must look.
    const { connections: _c, logins: _l, ...left } = totals;
    const skipped = Object.values(left).reduce((sum, n) => sum + n, 0);
    if (failed > 0 || skipped > 0) {
      // Logins that wouldn't open or couldn't be judged may hold this store's token and data from
      // this app: someone must look, and delete them if they came from signing in before.
      log.error("shopify shop/redact incomplete: check this store's logins by hand", {
        shop,
        ...totals,
        failedWorkspaces: failed,
      });
      return;
    }
    log.info("shopify shop/redact: store data erased", { shop, ...totals });
  });
  return new Response(null, { status: 200 });
}

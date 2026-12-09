// Shopify's privacy webhooks: register https://<your domain>/api/shopify/webhooks as the URL for
// all three in the Shopify app. See lib/shopify-webhooks.ts.
import { createLogger } from "@backcast/core";
import { redactShopifyShop } from "@backcast/db";
import { getDb, getSystemDb } from "../../../../lib/db.ts";
import { oauthApp } from "../../../../lib/oauth.ts";
import { parsePrivacyRequest, shopifyWebhookValid } from "../../../../lib/shopify-webhooks.ts";

export const dynamic = "force-dynamic";

const log = createLogger({ fields: { service: "web", task: "shopify-webhooks" } });

export async function POST(request: Request): Promise<Response> {
  const app = oauthApp("shopify");
  // No Shopify app set up, so no webhook can be Shopify's.
  if (!app) return new Response(null, { status: 404 });
  const body = await request.text();
  if (!shopifyWebhookValid(body, request.headers.get("x-shopify-hmac-sha256"), app.clientSecret)) {
    return new Response(null, { status: 401 });
  }
  const req = parsePrivacyRequest(request.headers.get("x-shopify-topic"), body);
  // Signed, but not a request Backcast acts on: acknowledged so Shopify doesn't retry it.
  if (!req) return new Response(null, { status: 200 });
  if (req.topic !== "shop/redact") {
    // Nothing to send or erase: Backcast never loads a Shopify customer's details. Logged without
    // the payload, which names the customer.
    log.info("shopify privacy request: no customer data held", {
      topic: req.topic,
      shop: req.shop,
    });
    return new Response(null, { status: 200 });
  }
  // Every workspace that connected the store, each in its own transaction under RLS. A failure
  // answers 500, so Shopify sends it again; finished workspaces have nothing left to delete.
  let connections = 0;
  let logins = 0;
  for (const workspaceId of await getSystemDb().workspaceIds()) {
    const done = await getDb().tenant.withWorkspace(workspaceId, (tx) =>
      redactShopifyShop(tx, req.shop),
    );
    connections += done.connections;
    logins += done.logins;
  }
  log.info("shopify shop/redact: store data erased", { shop: req.shop, connections, logins });
  return new Response(null, { status: 200 });
}

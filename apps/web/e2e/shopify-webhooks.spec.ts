import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext } from "@playwright/test";

// Shopify's privacy webhooks against the running app, signed with the fake Shopify app's secret
// that CI sets (BACKCAST_SHOPIFY_CLIENT_SECRET). Erasing a store's data is covered by the database
// tests; here the route checks the signature and answers each topic, with no session needed.
const SECRET = "e2e-only-shopify-secret";
const URL = "/api/shopify/webhooks";

const send = (request: APIRequestContext, topic: string, payload: object, secret = SECRET) => {
  const body = JSON.stringify(payload);
  return request.post(URL, {
    headers: {
      "content-type": "application/json",
      "x-shopify-topic": topic,
      "x-shopify-hmac-sha256": createHmac("sha256", secret).update(body).digest("base64"),
      // As Shopify sends it: shop/redact without it isn't acted on.
      "x-shopify-triggered-at": new Date().toISOString(),
    },
    data: body,
  });
};

// Signed-out: Shopify has no session.
test.use({ storageState: { cookies: [], origins: [] } });

test("answers each privacy topic Shopify signed", async ({ request }) => {
  const shop = { shop_id: 1, shop_domain: "never-connected.myshopify.com" };
  for (const topic of ["customers/data_request", "customers/redact", "shop/redact"]) {
    const res = await send(request, topic, { ...shop, customer: { id: 2 } });
    expect(res.status(), topic).toBe(200);
  }
});

test("refuses a webhook signed with any other secret, or not at all", async ({ request }) => {
  const payload = { shop_id: 1, shop_domain: "never-connected.myshopify.com" };
  expect((await send(request, "shop/redact", payload, "not-the-secret")).status()).toBe(401);
  const unsigned = await request.post(URL, {
    headers: { "content-type": "application/json", "x-shopify-topic": "shop/redact" },
    data: JSON.stringify(payload),
  });
  expect(unsigned.status()).toBe(401);
});

test("ignores a signed request from long ago, as a replay", async ({ request }) => {
  const body = JSON.stringify({ shop_id: 1, shop_domain: "never-connected.myshopify.com" });
  const res = await request.post(URL, {
    headers: {
      "content-type": "application/json",
      "x-shopify-topic": "shop/redact",
      "x-shopify-triggered-at": "2020-01-01T00:00:00Z",
      "x-shopify-hmac-sha256": createHmac("sha256", SECRET).update(body).digest("base64"),
    },
    data: body,
  });
  expect(res.status()).toBe(200);
});

test("refuses a body far bigger than any privacy request, before checking it", async ({
  request,
}) => {
  const res = await request.post(URL, {
    headers: { "content-type": "application/json", "x-shopify-topic": "shop/redact" },
    data: JSON.stringify({ padding: "x".repeat(200_000) }),
  });
  expect(res.status()).toBe(413);
});

test("refuses an oversized body sent with no length, part way through reading it", async () => {
  // fetch streams a ReadableStream body chunked, with no Content-Length.
  const base = process.env.E2E_BASE_URL ?? "http://localhost:3417";
  const chunk = new TextEncoder().encode("x".repeat(16_384));
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= 20) return controller.close();
      sent += 1;
      controller.enqueue(chunk);
    },
  });
  const res = await fetch(`${base}${URL}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-shopify-topic": "shop/redact" },
    body: stream,
    duplex: "half",
  } as RequestInit);
  expect(res.status).toBe(413);
});

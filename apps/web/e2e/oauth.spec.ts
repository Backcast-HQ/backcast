import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, deleteFixtureApps, fixtureAppPrefix, makeDemoAdmin } from "./fixtures.ts";
import { addPlatformApp, expectAccessible, screenshot, useTheme } from "./support.ts";

// Signing in with a platform, as far as the redirect to it. The e2e app runs with a fake Google
// client (BACKCAST_GOOGLE_CLIENT_ID; see CI), and specs add fake Shopify apps and developer tokens
// to the workspace, so the buttons and start routes render; nothing here reaches a platform.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const START = `/api/connect/start`;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureApps("oauth", info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureApps("oauth", info.project.name);
});

for (const theme of ["light", "dark"] as const) {
  test(`the sign-in option is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=ga4`);
    await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
    // Pasting stays available beside it.
    await expect(page.getByLabel("Refresh token")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `oauth-google-${theme}`);
  });
}

test("starting sends the person to Google with read-only scopes and a bound state", async ({
  request,
}) => {
  const res = await request.get(`${START}/ga4?slug=demo&brandId=${DEMO_BRAND_ID}`, {
    maxRedirects: 0,
  });
  expect(res.status()).toBe(307);
  const to = new URL(res.headers().location ?? "");
  expect(to.origin).toBe("https://accounts.google.com");
  expect(to.searchParams.get("scope")).toBe(
    "openid https://www.googleapis.com/auth/analytics.readonly",
  );
  expect(to.searchParams.get("redirect_uri")).toMatch(/\/api\/connect\/callback\/google$/);
  expect(to.searchParams.get("state")).toMatch(/^[\w-]+\.[\w-]+$/);
  expect(to.searchParams.has("client_secret")).toBe(false);
  const cookie = res.headers()["set-cookie"] ?? "";
  // One cookie per sign-in, named by its nonce, holding the nonce.
  expect(cookie).toMatch(/backcast_oauth_([\w-]{32,64})=\1;/);
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/Path=\/api\/connect\/callback/);
});

test("a callback with a state this browser didn't start goes nowhere", async ({ request }) => {
  const res = await request.get("/api/connect/callback/google?code=c&state=forged.state", {
    maxRedirects: 0,
  });
  expect(res.status()).toBe(307);
  expect(new URL(res.headers().location ?? "", "http://x").pathname).toBe("/");
});

test("Shopify asks for the shop first, and refuses one that isn't a myshopify domain", async ({
  page,
}, info) => {
  await addPlatformApp(page, "Shopify app", {
    label: `${fixtureAppPrefix("oauth", info.project.name)} shop`,
    clientId: `e2e-oauth-shop-${info.project.name}`,
    secret: "e2e-only-shopify-secret",
  });
  await page.goto(`${CONNECTIONS}/new?provider=shopify`);
  const form = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Sign in with Shopify" }) });
  // Other specs add Shopify apps too: sign in through this spec's own.
  const picker = form.getByRole("combobox", { name: "App" });
  if (await picker.isVisible()) {
    await picker.selectOption({ label: `${fixtureAppPrefix("oauth", info.project.name)} shop` });
  }
  // Only Google Ads explains asking for full access.
  await expect(form.getByText("Backcast only reads data.")).toBeVisible();
  await expect(form.getByText(/Google Ads/)).toHaveCount(0);
  await form.getByLabel("Shop domain").fill("example.com");
  await form.getByRole("button", { name: "Sign in with Shopify" }).click();
  await expect(page).toHaveURL(/oauth=shop/);
  await expect(page.getByText("Enter the shop's myshopify.com domain")).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "oauth-shopify-shop");
});

test("platforms with no app set offer pasting only", async ({ page }) => {
  await page.goto(`${CONNECTIONS}/new?provider=klaviyo`);
  await expect(page.getByLabel("Private API key")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Sign in with/ })).toHaveCount(0);
});

test("Google Ads signs in through any Google client with any developer token", async ({
  page,
  request,
}, info) => {
  const prefix = fixtureAppPrefix("oauth", info.project.name);
  await addPlatformApp(page, "Google client", {
    label: `${prefix} client`,
    clientId: `e2e-gclient-${info.project.name}.apps.example`,
    secret: "e2e-only-google-secret",
  });
  for (const n of ["one", "two"]) {
    await addPlatformApp(page, "developer token", {
      label: `${prefix} manager ${n}`,
      secret: `e2e-only-token-${n}`,
    });
  }
  await page.goto(`${CONNECTIONS}/new?provider=google-ads`);
  // Two pickers: the client (the workspace's, then this server's own) and the token.
  const clients = page.getByRole("combobox", { name: "Google client" });
  expect(await clients.locator("option").allTextContents()).toEqual(
    expect.arrayContaining([`${prefix} client`, "This server's Google client"]),
  );
  const tokens = page.getByRole("combobox", { name: "Developer token" });
  expect(await tokens.locator("option").allTextContents()).toEqual(
    expect.arrayContaining([`${prefix} manager one`, `${prefix} manager two`]),
  );
  await expectAccessible(page);
  await screenshot(page, info, "oauth-google-ads-tokens");
  // The pair picked goes into the start request, which signs in with that client.
  await clients.selectOption({ label: `${prefix} client` });
  await tokens.selectOption({ label: `${prefix} manager two` });
  const [client, token] = [await clients.inputValue(), await tokens.inputValue()];
  const res = await request.get(
    `${START}/google-ads?slug=demo&brandId=${DEMO_BRAND_ID}&app=${client}&token=${token}`,
    { maxRedirects: 0 },
  );
  expect(res.status()).toBe(307);
  const to = new URL(res.headers().location ?? "");
  expect(to.origin).toBe("https://accounts.google.com");
  expect(to.searchParams.get("client_id")).toBe(`e2e-gclient-${info.project.name}.apps.example`);
  // The server's own client with a token works too.
  const server = await request.get(
    `${START}/google-ads?slug=demo&brandId=${DEMO_BRAND_ID}&token=${token}`,
    { maxRedirects: 0 },
  );
  expect(server.status()).toBe(307);
  // Without a token, or with one that isn't this workspace's, there's nothing to start.
  const none = await request.get(
    `${START}/google-ads?slug=demo&brandId=${DEMO_BRAND_ID}&app=${client}`,
    { maxRedirects: 0 },
  );
  expect(none.status()).toBe(404);
  const other = await request.get(
    `${START}/google-ads?slug=demo&brandId=${DEMO_BRAND_ID}&token=00000000-0000-4000-8000-000000000000`,
    { maxRedirects: 0 },
  );
  expect(other.status()).toBe(404);
});

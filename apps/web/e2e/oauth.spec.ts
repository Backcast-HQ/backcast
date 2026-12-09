import { expect, test } from "@playwright/test";
import { DEMO_CLIENT_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// Signing in with a platform, as far as the redirect to it. The e2e app runs with fake Google and
// Shopify apps (BACKCAST_GOOGLE_CLIENT_ID and the like; see CI), so the buttons and start routes
// render; nothing here reaches a platform.
const CONNECTIONS = `/w/demo/c/${DEMO_CLIENT_ID}/connections`;
const START = `/api/connect/start`;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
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
  const res = await request.get(`${START}/ga4?slug=demo&clientId=${DEMO_CLIENT_ID}`, {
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
  await page.goto(`${CONNECTIONS}/new?provider=shopify`);
  const form = page
    .locator("form")
    .filter({ has: page.getByRole("button", { name: "Sign in with Shopify" }) });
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

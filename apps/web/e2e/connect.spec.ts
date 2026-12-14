import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// Adding a connection, up to the point where the server would call the platform: e2e runs never
// reach a real one. Saving a login and picking an account are tested against a fake connector in
// test/connect.test.ts.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

test("an admin opens the platform list from the Connections page", async ({ page }) => {
  await page.goto(CONNECTIONS);
  await page.getByRole("link", { name: "Add a connection" }).click();
  const platforms = page.getByRole("list", { name: "Platforms" });
  for (const name of [
    "Shopify",
    "Google Ads",
    "Meta Ads",
    "Google Analytics 4",
    "Google Search Console",
    "Klaviyo",
  ]) {
    await expect(platforms.getByRole("link", { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  await platforms.getByRole("link", { name: /^Klaviyo/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Connect Klaviyo" })).toBeVisible();
});

test("each platform shows its logo next to its name, or initials without one", async ({ page }) => {
  await page.goto(`${CONNECTIONS}/new`);
  const platforms = page.getByRole("list", { name: "Platforms" });
  for (const [id, name] of [
    ["shopify", "Shopify"],
    ["google-ads", "Google Ads"],
    ["meta-ads", "Meta Ads"],
    ["ga4", "Google Analytics 4"],
    ["gsc", "Google Search Console"],
  ] as const) {
    const row = platforms.getByRole("link", { name: new RegExp(`^${name}`) });
    await expect(row.locator(`[data-platform-logo="${id}"] svg`)).toBeVisible();
  }
  // Klaviyo has no mark to use yet, so it keeps the neutral initials tile.
  const klaviyo = platforms.getByRole("link", { name: /^Klaviyo/ });
  await expect(klaviyo.locator("[data-platform-logo]")).toHaveCount(0);
  await expect(klaviyo).toContainText("KL");
  // The logo is decorative: the link's name is still the platform's name.
  await page.goto(`${CONNECTIONS}/new?provider=shopify`);
  const heading = page.getByRole("heading", { level: 1, name: "Connect Shopify" });
  await expect(heading.locator('[data-platform-logo="shopify"]')).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the platform list and a credentials form are accessible in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new`);
    await expect(page.getByRole("list", { name: "Platforms" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `connect-platforms-${theme}`);
    await page.goto(`${CONNECTIONS}/new?provider=google-ads`);
    await expect(page.getByLabel("Refresh token")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `connect-form-${theme}`);
  });
}

test("a pasted secret is never sent back, even when it's refused", async ({ page }, info) => {
  await page.goto(`${CONNECTIONS}/new?provider=shopify`);
  const secret = "e2e-not-a-real-client-secret";
  // The paste form's field: with a Shopify app set, the sign-in form above has one too.
  const shop = page.locator("#field-shop");
  await shop.fill("Not A Domain");
  await page.getByLabel("Client ID").fill("e2e-client-id");
  await page.getByLabel("Client secret").fill(secret);
  await page.getByRole("button", { name: "Check and continue" }).click();
  // Named before Shopify is asked.
  await expect(page.locator("#form-error")).toContainText("Shop domain");
  await expect(shop).toHaveValue("Not A Domain");
  await expect(page.getByLabel("Client ID")).toHaveValue("e2e-client-id");
  await expect(page.getByLabel("Client secret")).toHaveValue("");
  expect(await page.content()).not.toContain(secret);
  await expectAccessible(page);
  await screenshot(page, info, "connect-refused");
});

test("an older custom app's token is pasted behind a disclosure", async ({ page }, info) => {
  await page.goto(`${CONNECTIONS}/new?provider=shopify`);
  const secret = "shpat_e2e-not-a-real-token";
  const shop = page.locator("#field-shop");
  const token = page.getByLabel("Admin API access token");
  await expect(token).toBeHidden();
  await page.getByText("I have a token from an older custom app").click();
  await expect(token).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "connect-shopify-older-token");
  await shop.fill("Not A Domain");
  await token.fill(secret);
  await page.getByRole("button", { name: "Check and continue" }).click();
  await expect(page.locator("#form-error")).toContainText("Shop domain");
  // The shop domain comes back to be corrected; the token doesn't.
  await expect(shop).toHaveValue("Not A Domain");
  await expect(page.getByLabel("Admin API access token")).toHaveValue("");
  expect(await page.content()).not.toContain(secret);
  await expectAccessible(page);
  await screenshot(page, info, "connect-refused-older-token");
});

test("an unknown platform is not found", async ({ page }) => {
  const missing = await page.goto(`${CONNECTIONS}/new?provider=nope`);
  expect(missing?.status()).toBe(404);
});

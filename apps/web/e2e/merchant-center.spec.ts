import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, deleteFakeMerchantConnections, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// Connecting Google Merchant Center accounts, against the fake Merchant API in
// e2e/fake-merchant.mjs: its refresh token lists invented accounts, and nothing reaches Google.
// Each project connects its own account and removes it when it's done.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const START = `/api/connect/start`;

const PICKS = {
  phone: { name: "E2E Mugs Store", account: "8100000001" },
  desktop: { name: "E2E Kettles – US", account: "8100000011" },
} as const;
const pick = (project: string) => PICKS[project === "phone" ? "phone" : "desktop"];

/** Pastes the fake Google login and lands on the account picker. */
async function addFakeLogin(page: Page): Promise<void> {
  await page.goto(`${CONNECTIONS}/new?provider=merchant-center`);
  await openPaste(page);
  const paste = page.locator("form").filter({ has: page.getByLabel("Refresh token") });
  await paste.getByLabel("OAuth client ID").fill("e2e-client.apps.example.com");
  await paste.getByLabel("OAuth client secret").fill("e2e-only-client-secret");
  await paste.getByLabel("Refresh token").fill("e2e-fake-merchant-refresh");
  await paste.getByRole("button", { name: "Check and continue" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Pick Google Merchant Center accounts" }),
  ).toBeVisible();
}

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFakeMerchantConnections([pick(info.project.name).account]);
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await deleteFakeMerchantConnections([pick(info.project.name).account]);
});

test("Merchant Center signs in with Google, asking for the content scope and saying why", async ({
  page,
  request,
}) => {
  await page.goto(`${CONNECTIONS}/new`);
  const platforms = page.getByRole("list", { name: "Platforms" });
  // In beta until it's been synced from a real account; Google Ads has been.
  await expect(platforms.getByRole("link", { name: /^Google Merchant Center Beta/ })).toBeVisible();
  await expect(platforms.getByRole("link", { name: /^Google Ads (Sign in|Paste)/ })).toBeVisible();
  await platforms.getByRole("link", { name: /^Google Merchant Center/ }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Connect Google Merchant Center" }),
  ).toBeVisible();
  await expect(
    page.getByText(/^Google Merchant Center is in beta: it hasn't been checked against a real/),
  ).toBeVisible();
  await expect(page.getByText(/The Merchant API has no read-only permission/)).toBeVisible();
  const res = await request.get(`${START}/merchant-center?slug=demo&brandId=${DEMO_BRAND_ID}`, {
    maxRedirects: 0,
  });
  const to = new URL(res.headers().location ?? "");
  expect(to.origin).toBe("https://accounts.google.com");
  expect(to.searchParams.get("scope")).toBe("openid https://www.googleapis.com/auth/content");
});

for (const theme of ["light", "dark"] as const) {
  test(`the Merchant Center account picker is accessible in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await addFakeLogin(page);
    // Two standalone stores, the advanced account's two sub-accounts in its place, and one more.
    await expect(page.getByRole("checkbox")).toHaveCount(5);
    await expect(page.getByRole("checkbox", { name: /E2E Agency Advanced/ })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `merchant-pick-${theme}`);
  });
}

test("a picked account connects, and an unregistered project is named", async ({ page }, info) => {
  const { name } = pick(info.project.name);
  await addFakeLogin(page);
  await page.getByRole("checkbox", { name }).check();
  await page.getByRole("checkbox", { name: "E2E Unregistered Shop" }).check();
  await page.getByRole("button", { name: "Connect 2 accounts" }).click();
  const results = page.getByRole("list", { name: "What happened" });
  await expect(results.getByRole("listitem").filter({ hasText: name })).toContainText("Connected");
  await expect(
    results.getByRole("listitem").filter({ hasText: "E2E Unregistered Shop" }),
  ).toContainText("isn't registered with the Merchant API yet");
  await expectAccessible(page);
  await screenshot(page, info, "merchant-pick-unregistered");

  await page.goto(CONNECTIONS);
  await expect(
    page.getByRole("list", { name: "Connections" }).locator("> li").filter({ hasText: name }),
  ).toHaveCount(1);
});

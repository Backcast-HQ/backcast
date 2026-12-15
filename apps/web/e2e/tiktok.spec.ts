import { expect, test, type Page } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  deleteFakeTikTokConnections,
  deleteFixtureApps,
  fixtureAppPrefix,
  makeDemoAdmin,
} from "./fixtures.ts";
import { addPlatformApp, expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// Connecting TikTok Ads: signing in through the workspace's TikTok app as far as the redirect to
// TikTok, and pasting a token to pick advertisers, against the fake Business API in
// e2e/fake-tiktok.mjs. Nothing reaches TikTok. Each project connects its own advertiser and
// removes it when it's done.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const START = `/api/connect/start`;

const PICKS = {
  phone: { id: "7900000000000000002", name: "E2E Tea House TikTok" },
  desktop: { id: "7900000000000000003", name: "E2E Bakery TikTok" },
} as const;
const pick = (project: string) => PICKS[project === "phone" ? "phone" : "desktop"];

async function pasteLogin(page: Page, token = "e2e-fake-tiktok-token"): Promise<void> {
  await page.goto(`${CONNECTIONS}/new?provider=tiktok-ads`);
  await openPaste(page);
  await page.getByLabel("Access token").fill(token);
  await page.getByLabel("App ID").fill("e2e-tiktok-app");
  await page.getByLabel("App secret").fill("e2e-only-tiktok-secret");
  await page.getByRole("button", { name: "Check and continue" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Pick TikTok Ads accounts" }),
  ).toBeVisible();
}

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureApps("tiktok", info.project.name);
  await deleteFakeTikTokConnections([pick(info.project.name).id]);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureApps("tiktok", info.project.name);
  await deleteFakeTikTokConnections([pick(info.project.name).id]);
});

for (const theme of ["light", "dark"] as const) {
  test(`signing in with TikTok is offered once a TikTok app is added, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    const label = `${fixtureAppPrefix("tiktok", info.project.name)} ${theme}`;
    await addPlatformApp(page, "TikTok app", {
      label,
      clientId: `e2e-tiktok-app-${info.project.name}-${theme}`,
      secret: "e2e-only-tiktok-secret",
    });
    await page.goto(`${CONNECTIONS}/new?provider=tiktok-ads`);
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Sign in with TikTok" }) });
    await expect(form).toBeVisible();
    // Pasting stays a click away, closed while signing in is offered.
    await expect(page.getByLabel("Access token")).toBeHidden();
    await expectAccessible(page);
    await screenshot(page, info, `connect-tiktok-${theme}`);
    await openPaste(page);
    await expect(page.getByLabel("Access token")).toBeVisible();

    // Starting sends the person to TikTok with its own parameter names and a bound state.
    const picker = form.getByRole("combobox", { name: "App" });
    const app = (await picker.isVisible())
      ? await picker.locator("option", { hasText: label }).getAttribute("value")
      : await form.locator('input[name="app"]').getAttribute("value");
    const res = await request.get(
      `${START}/tiktok-ads?slug=demo&brandId=${DEMO_BRAND_ID}&app=${app ?? ""}`,
      { maxRedirects: 0 },
    );
    expect(res.status()).toBe(307);
    const to = new URL(res.headers().location ?? "");
    expect(to.origin + to.pathname).toBe("https://business-api.tiktok.com/portal/auth");
    expect(to.searchParams.get("app_id")).toBe(`e2e-tiktok-app-${info.project.name}-${theme}`);
    expect(to.searchParams.get("redirect_uri")).toMatch(/\/api\/connect\/callback\/tiktok$/);
    expect(to.searchParams.get("state")).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(to.searchParams.has("secret")).toBe(false);
  });
}

test("a pasted token lists its advertisers, and one connects", async ({ page }, info) => {
  const { id, name } = pick(info.project.name);
  await pasteLogin(page);
  await expect(page.getByRole("checkbox")).toHaveCount(3);
  await expectAccessible(page);
  await screenshot(page, info, "connect-tiktok-pick");
  await page.getByRole("checkbox", { name }).check();
  await page.getByRole("button", { name: "Connect 1 account" }).click();
  await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
  await expect(
    page.getByRole("list", { name: "Connections" }).locator("> li").filter({ hasText: name }),
  ).toHaveCount(1);
  await deleteFakeTikTokConnections([id]);
});

test("a token no advertiser was shared with says why, and offers typing the ID", async ({
  page,
}, info) => {
  await pasteLogin(page, "e2e-fake-tiktok-empty");
  await expect(
    page.getByRole("heading", { level: 2, name: "TikTok Ads listed no accounts for this login" }),
  ).toBeVisible();
  await expect(page.getByText(/Business Center/)).toBeVisible();
  await expect(page.getByLabel("Advertiser ID")).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "connect-tiktok-empty");
});

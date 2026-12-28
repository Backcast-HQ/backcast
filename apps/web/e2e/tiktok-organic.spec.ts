import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, deleteFixtureApps, fixtureAppPrefix, makeDemoAdmin } from "./fixtures.ts";
import {
  addPlatformApp,
  APPS_PAGE,
  expectAccessible,
  openAppsRow,
  openPaste,
  screenshot,
  useTheme,
} from "./support.ts";

// Connecting organic TikTok (ADR 0050): the connection form says the TikTok app needs its TikTok
// Accounts permission, signing in goes to TikTok's account holder page with the account holder
// redirect URL (ending in a slash, which the app takes), and a pasted refresh token lists the one
// account it was granted for, against the stand-in in lib/e2e-google.ts. Nothing reaches TikTok.
// Each run's token is its own account, removed when done; each project adds its own TikTok app.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const SPEC = "tiktok-organic";
const NEEDS = /TikTok signs in the account holder through the workspace's TikTok app/;
const tokenFor = () => `e2e-tiktok-account-${randomBytes(4).toString("hex")}`;

async function remove(page: Page, name: string): Promise<void> {
  await page.goto(CONNECTIONS);
  const card = page.getByRole("list", { name: "Connections" }).locator("> li").filter({
    hasText: name,
  });
  if ((await card.count()) === 0) return;
  await card.getByText("Remove…").click();
  await card.getByRole("button", { name: "Remove connection and its data" }).click();
  await expect(page.getByRole("main").getByText(name)).toHaveCount(0);
}

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureApps(SPEC, info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureApps(SPEC, info.project.name);
});

for (const theme of ["light", "dark"] as const) {
  test(`the TikTok form says what the app needs, and signs the account holder in, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    const label = `${fixtureAppPrefix(SPEC, info.project.name)} ${theme}`;
    const clientId = `e2e-tiktok-organic-${info.project.name}-${theme}`;
    await addPlatformApp(page, "TikTok app", { label, clientId, secret: "e2e-only-tiktok-secret" });
    await page.goto(`${CONNECTIONS}/new?provider=tiktok`);
    await expect(page.getByRole("heading", { level: 1, name: "Connect TikTok" })).toBeVisible();
    await expect(page.getByText(NEEDS)).toBeVisible();
    await expect(page.getByRole("link", { name: "How to set up the app" })).toHaveAttribute(
      "href",
      "https://docs.backcasthq.com/connectors/tiktok#set-up-the-tiktok-app",
    );
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Sign in with TikTok" }) });
    await expect(form).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `connect-tiktok-organic-${theme}`);

    // Signing in goes to TikTok's account holder page, not the advertiser one TikTok Ads uses.
    const picker = form.getByRole("combobox", { name: "App" });
    const app = (await picker.isVisible())
      ? await picker.locator("option", { hasText: label }).getAttribute("value")
      : await form.locator('input[name="app"]').getAttribute("value");
    const res = await request.get(
      `/api/connect/start/tiktok?slug=demo&brandId=${DEMO_BRAND_ID}&app=${app ?? ""}`,
      { maxRedirects: 0 },
    );
    expect(res.status()).toBe(307);
    const to = new URL(res.headers().location ?? "");
    expect(to.origin + to.pathname).toBe("https://www.tiktok.com/v2/auth/authorize/");
    expect(to.searchParams.get("client_key")).toBe(clientId);
    expect(to.searchParams.get("scope")).toBe(
      "user.info.basic,user.info.username,user.info.stats,user.insights,user.account.type,video.list",
    );
    expect(to.searchParams.get("response_type")).toBe("code");
    expect(to.searchParams.get("redirect_uri")).toMatch(
      /\/api\/connect\/callback\/tiktok-account\/$/,
    );
    expect(to.searchParams.get("state")).toMatch(/^[\w-]+\.[\w-]+$/);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`Integrations shows the TikTok row's account holder redirect URL, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(APPS_PAGE);
    const panel = await openAppsRow(page, "TikTok");
    // Whether it says TikTok needs the Accounts permission depends on a working TikTok login,
    // which another run may have saved (test/app-rows.test.ts checks both).
    await expect(page.getByText(/^For TikTok \(beta.*\), TikTok Ads \(beta\)$/)).toBeVisible();
    await expect(
      panel.getByText("Account holder redirect URL to allow, for TikTok:"),
    ).toBeVisible();
    await expect(
      panel.locator("code", { hasText: /\/api\/connect\/callback\/tiktok-account\/$/ }),
    ).toHaveCount(1);
    await expectAccessible(page);
    await screenshot(page, info, `integrations-tiktok-organic-${theme}`);
  });
}

test("TikTok's return to the account holder redirect URL reaches the callback, query and all", async ({
  request,
}) => {
  // TikTok requires the trailing slash; the route answers without it, so the request is sent on.
  const res = await request.get("/api/connect/callback/tiktok-account/?code=c&state=s", {
    maxRedirects: 0,
  });
  expect(res.status()).toBe(308);
  const to = new URL(res.headers().location ?? "", "http://localhost");
  expect(to.pathname + to.search).toBe("/api/connect/callback/tiktok-account?code=c&state=s");
});

test("a pasted refresh token lists the one account it was granted for, and it connects", async ({
  page,
}, info) => {
  const token = tokenFor();
  const tail = token.slice(-8);
  const name = `E2E Roasters ${tail}`;
  try {
    await page.goto(`${CONNECTIONS}/new?provider=tiktok`);
    await openPaste(page);
    await page.getByLabel("App ID").fill("e2e-tiktok-app");
    await page.getByLabel("App secret").fill("e2e-only-tiktok-secret");
    await page.getByLabel("Refresh token").fill(token);
    await page.getByRole("button", { name: "Check and continue" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Pick TikTok accounts" }),
    ).toBeVisible();
    await expect(page.getByText(/TikTok gives 60 days of history/)).toBeVisible();
    await expect(page.getByRole("checkbox")).toHaveCount(1);
    await expectAccessible(page);
    await screenshot(page, info, "connect-tiktok-organic-pick");
    await page.getByRole("checkbox", { name: new RegExp(name) }).check();
    await page.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    const card = page.getByRole("list", { name: "Connections" }).locator("> li").filter({
      hasText: name,
    });
    await expect(card).toContainText(`TikTok · -000e2e${tail}`);
  } finally {
    await remove(page, name);
  }
});

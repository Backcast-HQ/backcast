import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, deleteFixtureApps, fixtureAppPrefix, makeDemoAdmin } from "./fixtures.ts";
import { addPlatformApp, expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// Connecting organic Pinterest (ADR 0050): signing in through the workspace's Pinterest app asks
// for exactly Pinterest Ads' scopes, and a pasted refresh token lists the login's own business
// profile and the owner of each ad account it can read, once each, against the stand-in in
// lib/e2e-google.ts. Nothing reaches Pinterest. Each run's token is its own profiles, removed when
// done; each project adds its own Pinterest app.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const SPEC = "pinterest-organic";
const tokenFor = () => `e2e-pinterest-${randomBytes(4).toString("hex")}`;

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
  test(`the Pinterest form signs in through Pinterest Ads' app with its scopes, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    const label = `${fixtureAppPrefix(SPEC, info.project.name)} ${theme}`;
    const clientId = `e2e-pinterest-organic-${info.project.name}-${theme}`;
    await addPlatformApp(page, "Pinterest app", {
      label,
      clientId,
      secret: "e2e-only-pinterest-secret",
    });
    await page.goto(`${CONNECTIONS}/new?provider=pinterest`);
    await expect(page.getByRole("heading", { level: 1, name: "Connect Pinterest" })).toBeVisible();
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Sign in with Pinterest" }) });
    await expect(form).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `connect-pinterest-organic-${theme}`);

    const picker = form.getByRole("combobox", { name: "App" });
    const app = (await picker.isVisible())
      ? await picker.locator("option", { hasText: label }).getAttribute("value")
      : await form.locator('input[name="app"]').getAttribute("value");
    const res = await request.get(
      `/api/connect/start/pinterest?slug=demo&brandId=${DEMO_BRAND_ID}&app=${app ?? ""}`,
      { maxRedirects: 0 },
    );
    expect(res.status()).toBe(307);
    const to = new URL(res.headers().location ?? "");
    expect(to.origin + to.pathname).toBe("https://www.pinterest.com/oauth/");
    expect(to.searchParams.get("client_id")).toBe(clientId);
    // No new scope: every Pinterest Ads grant can list profiles.
    expect(to.searchParams.get("scope")).toBe("ads:read,user_accounts:read");
    expect(to.searchParams.get("redirect_uri")).toMatch(/\/api\/connect\/callback\/pinterest$/);
  });
}

test("a pasted refresh token lists its own profile and an ad account owner's, and one connects", async ({
  page,
}, info) => {
  const token = tokenFor();
  const tail = token.slice(-8);
  const shared = `E2E Tea House ${tail}`;
  try {
    await page.goto(`${CONNECTIONS}/new?provider=pinterest`);
    await openPaste(page);
    await page.getByLabel("App ID").fill("e2e-pinterest-app");
    await page.getByLabel("App secret key").fill("e2e-only-pinterest-secret");
    await page.getByLabel("Refresh token").fill(token);
    await page.getByRole("button", { name: "Check and continue" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Pick Pinterest accounts" }),
    ).toBeVisible();
    await expect(page.getByText(/Each business profile is listed once/)).toBeVisible();
    await expect(page.getByRole("checkbox")).toHaveCount(2);
    await expect(
      page.getByRole("checkbox", { name: new RegExp(`E2E Roasters ${tail}`) }),
    ).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, "connect-pinterest-organic-pick");
    await page.getByRole("checkbox", { name: new RegExp(shared) }).check();
    await page.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    const card = page.getByRole("list", { name: "Connections" }).locator("> li").filter({
      hasText: shared,
    });
    await expect(card).toContainText("Pinterest ·");
  } finally {
    await remove(page, shared);
  }
});

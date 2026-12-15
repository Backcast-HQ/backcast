import { expect, test, type Page } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  deleteFakeLinkedInConnections,
  deleteFixtureApps,
  fixtureAppPrefix,
  makeDemoAdmin,
} from "./fixtures.ts";
import { addPlatformApp, expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// Connecting LinkedIn Ads: signing in through the workspace's LinkedIn app as far as the redirect to
// LinkedIn, and pasting a refresh token to pick ad accounts, against the fake token endpoint and
// Marketing API in e2e/fake-linkedin.mjs. Nothing reaches LinkedIn. Each project connects its own
// ad account and removes it when it's done.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const START = `/api/connect/start`;

const PICKS = {
  phone: { id: "590000002", name: "E2E Tea House LinkedIn" },
  desktop: { id: "590000003", name: "E2E Bakery LinkedIn" },
} as const;
const pick = (project: string) => PICKS[project === "phone" ? "phone" : "desktop"];

async function pasteLogin(page: Page, refresh = "e2e-fake-linkedin-refresh"): Promise<void> {
  await page.goto(`${CONNECTIONS}/new?provider=linkedin-ads`);
  await openPaste(page);
  await page.getByLabel("Client ID").fill("e2e-linkedin-client");
  await page.getByLabel("Client secret").fill("e2e-only-linkedin-secret");
  await page.getByLabel("Refresh token").fill(refresh);
  await page.getByRole("button", { name: "Check and continue" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Pick LinkedIn Ads accounts" }),
  ).toBeVisible();
}

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureApps("linkedin", info.project.name);
  await deleteFakeLinkedInConnections([pick(info.project.name).id]);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureApps("linkedin", info.project.name);
  await deleteFakeLinkedInConnections([pick(info.project.name).id]);
});

for (const theme of ["light", "dark"] as const) {
  test(`signing in with LinkedIn is offered once a LinkedIn app is added, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    const label = `${fixtureAppPrefix("linkedin", info.project.name)} ${theme}`;
    const clientId = `e2e-linkedin-app-${info.project.name}-${theme}`;
    await addPlatformApp(page, "LinkedIn app", {
      label,
      clientId,
      secret: "e2e-only-linkedin-secret",
    });
    await page.goto(`${CONNECTIONS}/new?provider=linkedin-ads`);
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Sign in with LinkedIn" }) });
    await expect(form).toBeVisible();
    // Pasting stays a click away, closed while signing in is offered.
    await expect(page.getByLabel("Refresh token")).toBeHidden();
    await expectAccessible(page);
    await screenshot(page, info, `connect-linkedin-${theme}`);
    await openPaste(page);
    await expect(page.getByLabel("Refresh token")).toBeVisible();

    // Starting sends the person to LinkedIn with the read-only ad scopes and a bound state.
    const picker = form.getByRole("combobox", { name: "App" });
    const app = (await picker.isVisible())
      ? await picker.locator("option", { hasText: label }).getAttribute("value")
      : await form.locator('input[name="app"]').getAttribute("value");
    const res = await request.get(
      `${START}/linkedin-ads?slug=demo&brandId=${DEMO_BRAND_ID}&app=${app ?? ""}`,
      { maxRedirects: 0 },
    );
    expect(res.status()).toBe(307);
    const to = new URL(res.headers().location ?? "");
    expect(to.origin + to.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(to.searchParams.get("client_id")).toBe(clientId);
    expect(to.searchParams.get("scope")).toBe("r_ads r_ads_reporting r_basicprofile");
    expect(to.searchParams.get("redirect_uri")).toMatch(/\/api\/connect\/callback\/linkedin$/);
    expect(to.searchParams.get("state")).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(to.searchParams.has("client_secret")).toBe(false);
  });
}

test("a pasted refresh token lists its ad accounts, and one connects", async ({ page }, info) => {
  const { id, name } = pick(info.project.name);
  await pasteLogin(page);
  await expect(page.getByRole("checkbox")).toHaveCount(3);
  await expectAccessible(page);
  await screenshot(page, info, "connect-linkedin-pick");
  await page.getByRole("checkbox", { name }).check();
  await page.getByRole("button", { name: "Connect 1 account" }).click();
  await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
  await expect(
    page.getByRole("list", { name: "Connections" }).locator("> li").filter({ hasText: name }),
  ).toHaveCount(1);
  await deleteFakeLinkedInConnections([id]);
});

test("a member with no ad account says why, and offers typing the ID", async ({ page }, info) => {
  await pasteLogin(page, "e2e-fake-linkedin-refresh-empty");
  await expect(
    page.getByRole("heading", { level: 2, name: "LinkedIn Ads listed no accounts for this login" }),
  ).toBeVisible();
  await expect(page.getByText(/Manage access/)).toBeVisible();
  await expect(page.getByLabel("Ad account ID")).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "connect-linkedin-empty");
});

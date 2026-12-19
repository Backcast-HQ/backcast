import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, deleteFixtureApps, fixtureAppPrefix, makeDemoAdmin } from "./fixtures.ts";
import {
  addPlatformApp,
  APPS_PAGE,
  expectAccessible,
  openAppsRow,
  screenshot,
  useTheme,
} from "./support.ts";

// LinkedIn Pages and the access a LinkedIn app has (ADR 0052, section 6): the connection form says
// the app needs the Community Management API and links to its setup, a sign-in LinkedIn refused
// for want of it says so, and the LinkedIn row on Integrations names LinkedIn Pages as needing it
// until a login works. Nothing reaches LinkedIn. Each project adds its own LinkedIn app and removes
// it when it's done.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const SPEC = "linkedin-pages";
const NEEDS = /LinkedIn Pages signs in through a LinkedIn app with the Community Management API/;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureApps(SPEC, info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureApps(SPEC, info.project.name);
});

for (const theme of ["light", "dark"] as const) {
  test(`the connection form says which LinkedIn product the app needs, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=linkedin-pages`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Connect LinkedIn Pages" }),
    ).toBeVisible();
    await expect(page.getByText(NEEDS)).toBeVisible();
    await expect(page.getByRole("link", { name: "How to set up the app" })).toHaveAttribute(
      "href",
      "https://docs.backcasthq.com/connectors/linkedin-pages#set-up-a-linkedin-app",
    );
    await expectAccessible(page);
    await screenshot(page, info, `linkedin-pages-connect-${theme}`);

    // With a LinkedIn app added, signing in asks for the page scopes and says why it asks for admin.
    const label = `${fixtureAppPrefix(SPEC, info.project.name)} ${theme}`;
    const clientId = `e2e-linkedin-pages-${info.project.name}-${theme}`;
    await addPlatformApp(page, "LinkedIn app", {
      label,
      clientId,
      secret: "e2e-only-linkedin-secret",
    });
    await page.goto(`${CONNECTIONS}/new?provider=linkedin-pages&oauth=product`);
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Sign in with LinkedIn" }) });
    await expect(form.getByRole("status")).toContainText(
      "doesn't have the platform product this connector needs",
    );
    await expect(form.getByText(/page admin access but never changes anything/)).toBeVisible();
    await expect(page.getByText(NEEDS)).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `linkedin-pages-refused-${theme}`);

    const picker = form.getByRole("combobox", { name: "App" });
    const app = (await picker.isVisible())
      ? await picker.locator("option", { hasText: label }).getAttribute("value")
      : await form.locator('input[name="app"]').getAttribute("value");
    const res = await request.get(
      `/api/connect/start/linkedin-pages?slug=demo&brandId=${DEMO_BRAND_ID}&app=${app ?? ""}`,
      { maxRedirects: 0 },
    );
    expect(res.status()).toBe(307);
    const to = new URL(res.headers().location ?? "");
    expect(to.origin + to.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(to.searchParams.get("client_id")).toBe(clientId);
    expect(to.searchParams.get("scope")).toBe(
      "r_organization_social rw_organization_admin r_basicprofile",
    );
    expect(to.searchParams.get("redirect_uri")).toMatch(/\/api\/connect\/callback\/linkedin$/);
  });

  test(`Integrations names LinkedIn Pages as needing its product, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(APPS_PAGE);
    const panel = await openAppsRow(page, "LinkedIn");
    await expect(
      page.getByText(
        "For LinkedIn Ads (beta), LinkedIn Pages (beta, needs the Community Management API)",
      ),
    ).toBeVisible();
    await expect(panel.getByText(NEEDS)).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `linkedin-pages-integrations-${theme}`);
  });
}

import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, deleteFixtureApps, fixtureAppPrefix, makeDemoAdmin } from "./fixtures.ts";
import { addPlatformApp, expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// Connecting Klaviyo through the workspace's Klaviyo app: one app every brand's account installs by
// signing in. Checked as far as the redirect to Klaviyo, which must carry a PKCE challenge; nothing
// reaches Klaviyo. Pasting a private API key stays beside it.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const START = `/api/connect/start`;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureApps("klaviyo", info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureApps("klaviyo", info.project.name);
});

for (const theme of ["light", "dark"] as const) {
  test(`signing in with Klaviyo is offered once a Klaviyo app is added, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    const label = `${fixtureAppPrefix("klaviyo", info.project.name)} ${theme}`;
    const clientId = `e2e-klaviyo-app-${info.project.name}-${theme}`;
    const card = await addPlatformApp(page, "Klaviyo app", {
      label,
      clientId,
      secret: "e2e-only-klaviyo-secret",
    });
    await expect(card).toBeVisible();
    await expectAccessible(page);
    await page.goto(`${CONNECTIONS}/new?provider=klaviyo`);
    const form = page
      .locator("form")
      .filter({ has: page.getByRole("button", { name: "Sign in with Klaviyo" }) });
    await expect(form).toBeVisible();
    // Pasting stays a click away, closed while signing in is offered.
    await expect(page.getByLabel("Private API key")).toBeHidden();
    await expectAccessible(page);
    await screenshot(page, info, `connect-klaviyo-${theme}`);
    await openPaste(page);
    await expect(page.getByLabel("Private API key")).toBeVisible();

    // Starting sends the person to Klaviyo with the read-only scopes, a bound state and PKCE.
    const picker = form.getByRole("combobox", { name: "App" });
    const app = (await picker.isVisible())
      ? await picker.locator("option", { hasText: label }).getAttribute("value")
      : await form.locator('input[name="app"]').getAttribute("value");
    const res = await request.get(
      `${START}/klaviyo?slug=demo&brandId=${DEMO_BRAND_ID}&app=${app ?? ""}`,
      { maxRedirects: 0 },
    );
    expect(res.status()).toBe(307);
    const to = new URL(res.headers().location ?? "");
    expect(to.origin + to.pathname).toBe("https://www.klaviyo.com/oauth/authorize");
    expect(to.searchParams.get("client_id")).toBe(clientId);
    expect(to.searchParams.get("response_type")).toBe("code");
    expect(to.searchParams.get("scope")).toBe(
      "accounts:read campaigns:read flows:read metrics:read",
    );
    expect(to.searchParams.get("redirect_uri")).toMatch(/\/api\/connect\/callback\/klaviyo$/);
    expect(to.searchParams.get("state")).toMatch(/^[\w-]+\.[\w-]+$/);
    expect(to.searchParams.get("code_challenge_method")).toBe("S256");
    // A SHA-256 digest in base64url, never the verifier itself.
    expect(to.searchParams.get("code_challenge")).toMatch(/^[\w-]{43}$/);
    expect(to.searchParams.has("code_verifier")).toBe(false);
    expect(to.searchParams.has("client_secret")).toBe(false);
  });
}

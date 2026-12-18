import { expect, test, type APIRequestContext } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  deleteFixtureApps,
  deleteGoogleGrant,
  fixtureAppPrefix,
  googleGrantFixture,
  makeDemoAdmin,
} from "./fixtures.ts";
import {
  addPlatformApp,
  expectAccessible,
  getRetryingReset,
  openPaste,
  screenshot,
  useTheme,
} from "./support.ts";

// Signing in with a platform, as far as the redirect to it. The e2e app runs with a fake Google
// client (BACKCAST_GOOGLE_CLIENT_ID; see CI), and specs add fake Google clients and Shopify apps
// to the workspace, so the buttons and start routes render; nothing here reaches a platform.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const START = `/api/connect/start`;
/** The refresh token each project's Google sign-ins grant. */
const grantToken = (project: string) => `grant-oauth-${project.replace(/[^a-z]/gi, "")}`;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureApps("oauth", info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureApps("oauth", info.project.name);
  await deleteGoogleGrant(grantToken(info.project.name));
});

for (const theme of ["light", "dark"] as const) {
  test(`the sign-in option is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=ga4`);
    await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
    // Pasting stays a click away: a disclosure, closed while signing in is offered.
    const paste = page.getByText("Paste credentials instead", { exact: true });
    await expect(page.getByLabel("Refresh token")).toBeHidden();
    await expect(paste).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `oauth-google-${theme}`);
    await openPaste(page);
    await expect(page.getByLabel("Refresh token")).toBeVisible();
    await expectAccessible(page);
  });
}

test("starting sends the person to Google with read-only scopes and a bound state", async ({
  request,
}) => {
  const res = await getRetryingReset(request, `${START}/ga4?slug=demo&brandId=${DEMO_BRAND_ID}`, {
    maxRedirects: 0,
  });
  expect(res.status()).toBe(307);
  const to = new URL(res.headers().location ?? "");
  expect(to.origin).toBe("https://accounts.google.com");
  expect(to.searchParams.get("scope")).toBe(
    "openid https://www.googleapis.com/auth/analytics.readonly",
  );
  expect(to.searchParams.get("redirect_uri")).toMatch(/\/api\/connect\/callback\/google$/);
  // Incremental authorization: a product added later extends the same Google grant.
  expect(to.searchParams.get("include_granted_scopes")).toBe("true");
  expect(to.searchParams.get("state")).toMatch(/^[\w-]+\.[\w-]+$/);
  expect(to.searchParams.has("client_secret")).toBe(false);
  const cookie = res.headers()["set-cookie"] ?? "";
  // One cookie per sign-in, named by its nonce, holding the nonce.
  expect(cookie).toMatch(/backcast_oauth_([\w-]{32,64})=\1;/);
  expect(cookie).toMatch(/HttpOnly/i);
  expect(cookie).toMatch(/Path=\/api\/connect\/callback/);
});

test("a callback with a state this browser didn't start goes nowhere", async ({ request }) => {
  const res = await getRetryingReset(
    request,
    "/api/connect/callback/google?code=c&state=forged.state",
    {
      maxRedirects: 0,
    },
  );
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
  // The only way in isn't hidden behind a disclosure.
  await expect(page.getByText("Paste credentials instead", { exact: true })).toHaveCount(0);
});

test("Google Ads signs in through any of the workspace's Google clients", async ({
  page,
  request,
}, info) => {
  const prefix = fixtureAppPrefix("oauth", info.project.name);
  await addPlatformApp(page, "Google client", {
    label: `${prefix} client`,
    clientId: `e2e-gclient-${info.project.name}.apps.example`,
    secret: "e2e-only-google-secret",
  });
  await page.goto(`${CONNECTIONS}/new?provider=google-ads`);
  // The workspace's clients, then this server's own; no developer token (Google retired them).
  const clients = page.getByRole("combobox", { name: "Google client" });
  expect(await clients.locator("option").allTextContents()).toEqual(
    expect.arrayContaining([`${prefix} client`, "This server's Google client"]),
  );
  await expect(page.getByRole("combobox", { name: "Developer token" })).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Developer token" })).toHaveCount(0);
  await expectAccessible(page);
  await screenshot(page, info, "oauth-google-ads-clients");
  // The client picked goes into the start request, which signs in with it.
  await clients.selectOption({ label: `${prefix} client` });
  const client = await clients.inputValue();
  const res = await getRetryingReset(
    request,
    `${START}/google-ads?slug=demo&brandId=${DEMO_BRAND_ID}&app=${client}`,
    { maxRedirects: 0 },
  );
  expect(res.status()).toBe(307);
  const to = new URL(res.headers().location ?? "");
  expect(to.origin).toBe("https://accounts.google.com");
  expect(to.searchParams.get("client_id")).toBe(`e2e-gclient-${info.project.name}.apps.example`);
  // A client that isn't this workspace's has nothing to start.
  const other = await getRetryingReset(
    request,
    `${START}/google-ads?slug=demo&brandId=${DEMO_BRAND_ID}&app=00000000-0000-4000-8000-000000000000`,
    { maxRedirects: 0 },
  );
  expect(other.status()).toBe(404);
});

/** Starts a Google sign-in, as the button does, and gives back the state Google would return. */
async function startGoogle(request: APIRequestContext, provider: string): Promise<string> {
  const res = await getRetryingReset(
    request,
    `${START}/${provider}?slug=demo&brandId=${DEMO_BRAND_ID}`,
    {
      maxRedirects: 0,
    },
  );
  expect(res.status()).toBe(307);
  return new URL(res.headers().location ?? "").searchParams.get("state") ?? "";
}

test("a scope unticked on Google's screen adds nothing and says so; a granted one is kept", async ({
  page,
  request,
}, info) => {
  const grant = googleGrantFixture(grantToken(info.project.name));
  // GA4's box left unticked: Google grants only openid.
  const refused = await getRetryingReset(
    request,
    `/api/connect/callback/google?code=${grant.code(["openid"])}&state=${await startGoogle(request, "ga4")}`,
    { maxRedirects: 0 },
  );
  const back = new URL(refused.headers().location ?? "", "http://x");
  expect(back.pathname).toBe(`${CONNECTIONS}/new`);
  expect(back.searchParams.get("oauth")).toBe("scope");
  for (const theme of ["light", "dark"] as const) {
    await useTheme(page, theme);
    await page.goto(back.pathname + back.search);
    await expect(page.getByText(/without permission to read this product/)).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `oauth-google-scope-unticked-${theme}`);
  }

  // Sheets granted: the login is saved and the person goes on to the sheet's link.
  const sheets = "https://www.googleapis.com/auth/spreadsheets.readonly";
  const granted = await getRetryingReset(
    request,
    `/api/connect/callback/google?code=${grant.code(["openid", sheets])}&state=${await startGoogle(request, "sheets")}`,
    { maxRedirects: 0 },
  );
  expect(new URL(granted.headers().location ?? "", "http://x").pathname).toMatch(
    new RegExp(`^${CONNECTIONS}/new/[0-9a-f-]{36}$`),
  );
});

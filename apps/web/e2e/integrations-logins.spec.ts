import { expect, test } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  DEMO_WORKSPACE_ID,
  deleteGoogleGrant,
  deleteIntegrationsChoozle,
  googleGrantFixture,
  inDemo,
  integrationsChoozleFixture,
  makeDemoAdmin,
} from "./fixtures.ts";
import {
  APPS_PAGE,
  expectAccessible,
  getRetryingReset,
  openAppsRow,
  screenshot,
  useTheme,
  type Theme,
} from "./support.ts";

// Adding a Choozle login once on Integrations, for the whole workspace, and mapping the accounts it
// reaches to brands (ADR 0010; EJ, 2026-12-16), against the fake API in e2e/fake-choozle.mjs.
// Nothing reaches Choozle. Each project pastes its own API profile, which reaches accounts no other
// spec uses, and deletes its login and connections before and after.
const KEY = "e2e-only-choozle-key";
/**
 * The refresh token each project's Google sign-in on Integrations grants, which e2e/fake-youtube.mjs
 * answers with a channel of its own: no other spec's.
 */
const grantToken = (project: string) =>
  `e2e-fake-youtube-i${project === "phone" ? "phone" : "desktop"}`;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteIntegrationsChoozle(info.project.name);
  await deleteGoogleGrant(grantToken(info.project.name));
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteIntegrationsChoozle(info.project.name);
  await deleteGoogleGrant(grantToken(info.project.name));
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`a platform with an app signs in on Integrations, with no brand, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(APPS_PAGE);
    // The e2e app has this server's own Google client, so Google can be signed in to here: once,
    // for every Google product switched on, rather than a button per product.
    const google = await openAppsRow(page, "Google");
    await expect(google.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
    await expect(
      google.getByText(/Sign in with Google once for Google Ads, Google Analytics 4/),
    ).toBeVisible();
    await expect(google.getByRole("link", { name: /^Add a .* login$/ })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `integrations-google-sign-in-${theme}`);
    // One product alone is still a link away.
    await google.getByRole("link", { name: "Sign in to Google Analytics 4 only" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Add a Google Analytics 4 login" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
    await expect(page.getByLabel("Refresh token")).toBeHidden();
    await expectAccessible(page);
    await screenshot(page, info, `integrations-sign-in-${theme}`);
  });
}

test("a sign-in started on Integrations saves a workspace login and goes on to map it", async ({
  page,
  request,
}, info) => {
  const start = await request.get(`/api/connect/start/youtube?slug=demo`, { maxRedirects: 0 });
  expect(start.status()).toBe(307);
  const state = new URL(start.headers().location ?? "").searchParams.get("state") ?? "";
  const grant = googleGrantFixture(grantToken(info.project.name));
  const scopes = [
    "openid",
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/yt-analytics.readonly",
  ];
  const done = await request.get(
    `/api/connect/callback/google?code=${grant.code(scopes)}&state=${state}`,
    { maxRedirects: 0 },
  );
  const to = new URL(done.headers().location ?? "", "http://x");
  expect(to.pathname).toMatch(/^\/w\/demo\/settings\/integrations\/logins\/[0-9a-f-]{36}$/);
  await page.goto(to.pathname);
  await expect(page.getByRole("heading", { level: 1, name: "Map YouTube accounts" })).toBeVisible();
  // Its channel waits on "Don't map", for any brand.
  const channel = `E2E Integrations ${info.project.name === "phone" ? "phone" : "desktop"} Videos`;
  await expect(page.getByLabel(channel)).toHaveValue("");

  // A sheet, named per brand by its link, has no login to add here.
  const sheet = await getRetryingReset(request, `/api/connect/start/sheets?slug=demo`, {
    maxRedirects: 0,
  });
  expect(sheet.status()).toBe(404);
});

test("one Google sign-in on Integrations adds a login per product granted", async ({
  page,
  request,
}, info) => {
  await deleteGoogleGrant(grantToken(info.project.name));
  // As the form sends it: every Google product switched on. A sheet's is left out with no brand.
  const start = await getRetryingReset(
    request,
    `/api/connect/start/google?slug=demo&product=ga4&product=youtube&product=sheets`,
    { maxRedirects: 0 },
  );
  expect(start.status()).toBe(307);
  const asked = new URL(start.headers().location ?? "");
  const YOUTUBE = [
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/yt-analytics.readonly",
  ];
  expect(asked.searchParams.get("scope")?.split(" ")).toEqual([
    "openid",
    "https://www.googleapis.com/auth/analytics.readonly",
    ...YOUTUBE,
  ]);
  // Google's screen had GA4 unticked: YouTube gets a login, GA4 is skipped and says why.
  const grant = googleGrantFixture(grantToken(info.project.name));
  const done = await getRetryingReset(
    request,
    `/api/connect/callback/google?code=${grant.code(["openid", ...YOUTUBE])}&state=${asked.searchParams.get("state") ?? ""}`,
    { maxRedirects: 0 },
  );
  const to = new URL(done.headers().location ?? "", "http://x");
  expect(to.pathname).toBe("/w/demo/settings/integrations");
  expect(to.hash).toBe("#google");
  expect(to.searchParams.getAll("skip")).toEqual(["ga4:scope"]);
  await page.goto(`${to.pathname}${to.search}${to.hash}`);
  await expect(
    page.getByText(/Signed in with Google\. Added a login for YouTube: map its accounts/),
  ).toBeVisible();
  await expect(
    page.getByText(/Google didn't allow Backcast to read Google Analytics 4/),
  ).toBeVisible();
  // The new login is listed under Google, ready to map.
  await expect(
    page
      .getByRole("list", { name: "Google logins" })
      .getByText(/^YouTube · /)
      .first(),
  ).toBeVisible();
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`adds a Choozle login on Integrations and maps an account to a brand, in ${theme} mode`, async ({
    page,
  }, info) => {
    const { email, label, accounts } = integrationsChoozleFixture(info.project.name);
    const [first, second] = accounts;
    await deleteIntegrationsChoozle(info.project.name);
    await useTheme(page, theme);
    await page.goto(APPS_PAGE);
    const row = await openAppsRow(page, "Choozle");
    await expect(row.getByRole("heading", { name: "Logins" })).toBeVisible();
    await row.getByRole("link", { name: "Add a Choozle login" }).click();

    await expect(
      page.getByRole("heading", { level: 1, name: "Add a Choozle login" }),
    ).toBeVisible();
    await expect(page.getByLabel("Secret key")).toHaveAttribute("type", "password");
    await expectAccessible(page);
    await screenshot(page, info, `integrations-add-login-${theme}`);
    await page.getByLabel("API profile email").fill(email);
    await page.getByLabel("Secret key").fill(KEY);
    await page.getByRole("button", { name: "Check and continue" }).click();

    // Nothing is connected yet: every account waits on "Don't map".
    await expect(
      page.getByRole("heading", { level: 1, name: "Map Choozle accounts" }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: label })).toBeVisible();
    await expect(page.getByText("It serves no connections yet.")).toBeVisible();
    const list = page.getByRole("list", { name: "Accounts" });
    await expect(list.locator("> li")).toHaveCount(2);
    await expect(page.getByLabel(first.name)).toHaveValue("");
    await expect(page.getByLabel(second.name)).toHaveValue("");
    await expectAccessible(page);
    await screenshot(page, info, `integrations-map-accounts-${theme}`);

    await page.getByLabel(first.name).selectOption(DEMO_BRAND_ID);
    await page.getByRole("button", { name: "Map accounts" }).click();
    const status = page.getByRole("status");
    await expect(status).toContainText("1 of 1 account mapped.");
    await expect(status.getByRole("list", { name: "What happened" })).toContainText(first.name);
    // Mapped with this login now: that brand can't be chosen for it again, and the other account
    // is left alone.
    await expect(
      page.getByLabel(first.name).locator(`option[value="${DEMO_BRAND_ID}"]`),
    ).toBeDisabled();
    await expect(page.getByLabel(first.name)).toHaveAccessibleDescription(/Connected for /);
    await expect(page.getByLabel(second.name)).toHaveAccessibleDescription(/Not connected yet/);
    await expectAccessible(page);
    await screenshot(page, info, `integrations-mapped-${theme}`);

    // Back on Integrations, the login is listed under Choozle, serving its one connection, and
    // opens the same mapping again.
    await page.goto(`${APPS_PAGE}#choozle`);
    const logins = page.getByRole("list", { name: "Choozle logins" });
    const item = logins.locator("> li").filter({ hasText: label });
    await expect(item).toContainText("Serves 1 connection");
    await expect(
      page.getByRole("button", { name: "Choozle", exact: true }),
    ).toHaveAccessibleDescription(/^For Choozle \(beta\) (\d+ logins?|\d+ needs? reconnecting)$/);
    await expectAccessible(page);
    await screenshot(page, info, `integrations-logins-${theme}`);
    await item.getByRole("link", { name: `Map accounts for ${label}` }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Map Choozle accounts" }),
    ).toBeVisible();

    // The connection is the brand's own, like any other.
    await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/connections`);
    await expect(
      page
        .getByRole("list", { name: "Connections" })
        .locator("> li")
        .filter({ hasText: first.name }),
    ).toHaveCount(1);
  });
}

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`removing a login says which connections it leaves with none, and keeps them, in ${theme} mode`, async ({
    page,
  }, info) => {
    const { email, label, accounts } = integrationsChoozleFixture(info.project.name);
    const [first] = accounts;
    await deleteIntegrationsChoozle(info.project.name);
    await useTheme(page, theme);
    await page.goto(`${APPS_PAGE}/logins/new?provider=choozle`);
    await page.getByLabel("API profile email").fill(email);
    await page.getByLabel("Secret key").fill(KEY);
    await page.getByRole("button", { name: "Check and continue" }).click();
    await page.getByLabel(first.name).selectOption(DEMO_BRAND_ID);
    await page.getByRole("button", { name: "Map accounts" }).click();
    await expect(page.getByRole("status")).toContainText("1 of 1 account mapped.");

    await page.getByText("Remove login…").click();
    const left = page.getByRole("list", { name: "Left with no login" });
    await expect(left).toContainText(first.name);
    await expect(page.getByText("doesn't revoke its access at Choozle")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `integrations-remove-login-${theme}`);
    await page.getByRole("button", { name: "Remove login", exact: true }).click();

    // Back on its row, without it; its connection stays the brand's, waiting for a login.
    await expect(page).toHaveURL(new RegExp(`${APPS_PAGE}#choozle$`));
    await expect(
      page.getByRole("region", { name: "Choozle", exact: true }).getByText(label),
    ).toHaveCount(0);
    await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/connections`);
    await expect(
      page
        .getByRole("list", { name: "Connections" })
        .locator("> li")
        .filter({ hasText: first.name }),
    ).toHaveCount(1);
  });
}

test("removing a Google login links Google's own page for removing app access", async ({
  page,
}, info) => {
  // A login that needs signing in again, so its page lists no accounts: only its removal matters.
  const id =
    info.project.name === "phone"
      ? "5d2e8f41-0b7a-4c39-9e16-7a3c2b1d0f01"
      : "5d2e8f41-0b7a-4c39-9e16-7a3c2b1d0f02";
  const label = `E2E revoke ${info.project.name}`;
  await inDemo(async (c) => {
    await c.query(
      `insert into logins (workspace_id, id, provider, label, identity_key, status)
       values ($1, $2, 'google-ads', $3, $4, 'reauth_required')
       on conflict (id) do nothing`,
      [DEMO_WORKSPACE_ID, id, label, `e2e-revoke-${info.project.name}`],
    );
  });
  try {
    await page.goto(`${APPS_PAGE}/logins/${id}`);
    await page.getByText("Remove login…").click();
    const link = page.getByRole("link", {
      name: "Third-party apps & services in your Google Account (opens in a new tab)",
    });
    await expect(link).toHaveAttribute("href", "https://myaccount.google.com/connections");
    await expect(link).toHaveAttribute("target", "_blank");
    await expectAccessible(page);
    await screenshot(page, info, "integrations-remove-login-revoke", { fullPage: false });
  } finally {
    await inDemo(async (c) => {
      await c.query("delete from logins where workspace_id = $1 and id = $2", [
        DEMO_WORKSPACE_ID,
        id,
      ]);
    });
  }
});

test("a wrong key says what to check on Integrations, and never echoes it", async ({
  page,
}, info) => {
  const { email } = integrationsChoozleFixture(info.project.name);
  await page.goto(`/w/demo/settings/integrations/logins/new?provider=choozle`);
  await page.getByLabel("API profile email").fill(email);
  await page.getByLabel("Secret key").fill("e2e-wrong-choozle-key");
  await page.getByRole("button", { name: "Check and continue" }).click();
  const alert = page.locator("#form-error");
  await expect(alert).toContainText("Choozle refused these credentials");
  await expect(alert).not.toContainText("e2e-wrong-choozle-key");
  await expect(page.getByLabel("Secret key")).toHaveValue("");
});

test("a file's link is added per brand, so CSV has no login to add", async ({ page }) => {
  await page.goto(APPS_PAGE);
  const csv = await openAppsRow(page, "CSV file");
  await expect(csv.getByRole("heading", { name: "Logins" })).toHaveCount(0);
  const res = await page.goto(`/w/demo/settings/integrations/logins/new?provider=csv`);
  expect(res?.status()).toBe(404);
});

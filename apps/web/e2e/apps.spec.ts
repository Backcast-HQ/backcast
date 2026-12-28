import { expect, test } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  deleteFixtureApps,
  fixtureAppPrefix,
  HIDDEN_FIXTURES,
  makeDemoAdmin,
  showFixtureConnectors,
} from "./fixtures.ts";
import {
  addPlatformApp,
  APPS_PAGE,
  expectAccessible,
  openAppsRow,
  openMenu,
  screenshot,
  toast,
  useTheme,
  type Theme,
} from "./support.ts";

// The demo workspace's own platform apps, as an admin. Every app a spec adds is named with its
// project's prefix and deleted before and after, so the phone and desktop runs never clash.
test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureApps("apps", info.project.name);
  await showFixtureConnectors([hiddenFixture(info.project.name).provider]);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureApps("apps", info.project.name);
  await showFixtureConnectors([hiddenFixture(info.project.name).provider]);
});

// Each project hides its own connector, and shows only its own again: the phone and desktop runs go
// at once, so showing both would bring back the other run's connector while its test has it hidden.
const hiddenFixture = (project: string) =>
  HIDDEN_FIXTURES[project === "phone" ? "phone" : "desktop"];

const label = (project: string, what: string) => `${fixtureAppPrefix("apps", project)} ${what}`;

test("the workspace's Settings links to its integrations", async ({ page }, info) => {
  await page.goto("/w/demo");
  const nav =
    info.project.name === "phone" ? await openMenu(page) : page.getByRole("complementary");
  await nav.getByRole("link", { name: "Settings", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link", { name: "Integrations", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`${APPS_PAGE}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Integrations" })).toBeVisible();
  await expect(page).toHaveTitle(/^Integrations/);
});

test("the old Apps address opens Integrations, at the row it named", async ({ page }) => {
  await page.goto("/w/demo/settings/apps#meta");
  await expect(page).toHaveURL(new RegExp(`${APPS_PAGE}#meta$`));
  await expect(page.getByRole("heading", { level: 1, name: "Integrations" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Meta", exact: true })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`lists every platform as a row that opens, in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(APPS_PAGE);
    const rows = page.getByRole("list", { name: "Platforms" }).locator("> li");
    await expect(rows).toHaveCount(35);
    const names = [
      "AdRoll",
      "Amazon",
      "Attentive",
      "Awin",
      "CallRail",
      "Choozle",
      "Criteo",
      "CSV file",
      "Google",
      "HTTP request",
      "HubSpot",
      "Impact.com",
      "Judge.me",
      "Klaviyo",
      "LinkedIn",
      "Mailchimp",
      "Meta",
      "Microsoft",
      "MNTN",
      "Okendo",
      "Omnisend",
    ];
    for (const [i, name] of names.entries()) {
      await expect(rows.nth(i).getByRole("button")).toHaveAccessibleName(name);
    }
    // A row covering one connector shows its logo; Google's several products a neutral "G", and
    // Meta's (Meta Ads, Facebook Pages and Instagram) Meta's mark.
    const row = (name: string) =>
      rows.filter({ has: page.getByRole("button", { name, exact: true }) });
    await expect(row("Meta").locator('[data-platform-logo="meta"]')).toBeVisible();
    await expect(row("Google").locator("[data-platform-logo]")).toHaveCount(0);
    // Every row starts closed; its button says what it covers and where it stands.
    const hubspot = page.getByRole("button", { name: "HubSpot", exact: true });
    await expect(hubspot).toHaveAttribute("aria-expanded", "false");
    // Logins come and go as other specs connect HubSpot, so its status is matched by shape; a CSV
    // file always says how it's added.
    await expect(hubspot).toHaveAccessibleDescription(
      /^For HubSpot \(beta\) (No login yet|\d+ logins?|\d+ needs? reconnecting)$/,
    );
    await expect(
      page.getByRole("button", { name: "CSV file", exact: true }),
    ).toHaveAccessibleDescription("For CSV file File link per brand");
    await expect(page.getByText(/not needed/i)).toHaveCount(0);
    await expect(page.getByRole("region", { name: "HubSpot", exact: true })).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Google", exact: true }),
    ).toHaveAccessibleDescription(
      /^For Google Ads, Google Analytics 4, .*Google Sheets \(beta\), YouTube /,
    );
    await expectAccessible(page);
    await screenshot(page, info, `apps-table-${theme}`);

    // From the keyboard, and more than one open at once.
    await hubspot.focus();
    await page.keyboard.press("Enter");
    await expect(hubspot).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("region", { name: "HubSpot", exact: true })).toContainText(
      "HubSpot has no app to add: it connects with a service key per portal, pasted once below or in a brand's Connections.",
    );
    const meta = await openAppsRow(page, "Meta");
    await expect(meta.getByRole("button", { name: "Add a Meta app" })).toBeVisible();
    await expect(meta).toContainText("Redirect URL to allow");
    await expect(hubspot).toHaveAttribute("aria-expanded", "true");
    await expectAccessible(page);
    await screenshot(page, info, `apps-table-open-${theme}`);
    await hubspot.focus();
    await page.keyboard.press("Space");
    await expect(hubspot).toHaveAttribute("aria-expanded", "false");
  });
}

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`says a platform with no API can't be connected yet, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    // Opened by its link, which waits for the page to hydrate, rather than by a click that might
    // land before it does.
    await page.goto(`${APPS_PAGE}#postscript`);
    const button = page.getByRole("button", { name: "Postscript", exact: true });
    await expect(button).toHaveAccessibleDescription(
      "For SMS campaigns and automations, once there's an API No API yet",
    );
    await expect(button).toHaveAttribute("aria-expanded", "true");
    const panel = page.getByRole("region", { name: "Postscript", exact: true });
    await expect(panel).toContainText("Postscript can't be connected yet.");
    await expect(panel.getByRole("link", { name: "Follow issue #331" })).toHaveAttribute(
      "href",
      "https://github.com/Backcast-HQ/backcast/issues/331",
    );
    // Nothing to sign in to, paste or show: no logins and no switch.
    await expect(panel.getByRole("heading", { name: "Logins" })).toHaveCount(0);
    await expect(panel.getByRole("switch")).toHaveCount(0);
    // Attentive is read from its SFTP data feeds now (ADR 0055): a connector, pasted once.
    await expect(
      page.getByRole("button", { name: "Attentive", exact: true }),
    ).toHaveAccessibleDescription(/^For Attentive \(beta\) (No login yet|\d+ logins?)/);
    await expectAccessible(page);
    await screenshot(page, info, `apps-no-api-${theme}`);
  });
}

test("opens the row a link names", async ({ page }) => {
  await page.goto(`${APPS_PAGE}#klaviyo`);
  await expect(page.getByRole("button", { name: "Klaviyo", exact: true })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
  await expect(
    page.getByRole("region", { name: "Klaviyo", exact: true }).getByRole("button", {
      name: "Add a Klaviyo app",
    }),
  ).toBeVisible();
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`adds apps of each kind, never shows a secret, in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    const p = info.project.name;
    const secret = `e2e-only-secret-${p}-${theme}`;
    const shop = await addPlatformApp(page, "Shopify app", {
      label: label(p, `shop ${theme}`),
      clientId: `e2e-shop-${p}-${theme}`,
      secret,
    });
    // Its compliance webhooks address names this app.
    await expect(shop.locator("code")).toHaveText(
      /\/api\/shopify\/webhooks\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/,
    );
    await addPlatformApp(page, "Meta app", {
      label: label(p, `meta ${theme}`),
      clientId: `e2e-meta-${p}-${theme}`,
      secret,
    });
    await addPlatformApp(page, "TikTok app", {
      label: label(p, `tiktok ${theme}`),
      clientId: `e2e-tiktok-${p}-${theme}`,
      secret,
    });
    await addPlatformApp(page, "LinkedIn app", {
      label: label(p, `linkedin ${theme}`),
      clientId: `e2e-linkedin-${p}-${theme}`,
      secret,
    });
    // A Microsoft app takes its developer token too, sealed with the secret.
    const developerToken = `e2e-only-token-${p}-${theme}`;
    await addPlatformApp(page, "Microsoft app", {
      label: label(p, `microsoft ${theme}`),
      clientId: `e2e-microsoft-${p}-${theme}`,
      secret,
      developerToken,
    });
    expect(await page.content()).not.toContain(developerToken);
    // Any number of Google clients, at the workspace level.
    await addPlatformApp(page, "Google client", {
      label: label(p, `google ${theme}`),
      clientId: `e2e-google-${p}-${theme}.apps.example`,
      secret,
    });
    await expect(page.getByText(secret)).toHaveCount(0);
    expect(await page.content()).not.toContain(secret);
    await expectAccessible(page);
    await screenshot(page, info, `apps-${theme}`);
  });
}

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`signs in to Amazon through an Amazon app, in the region picked, in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await useTheme(page, theme);
    const p = info.project.name;
    await addPlatformApp(page, "Amazon app", {
      label: label(p, `amazon ${theme}`),
      clientId: `amzn1.application-oa2-client.e2e${p}${theme}`,
      secret: `e2e-only-secret-${p}-${theme}`,
    });
    const amazon = page.getByRole("region", { name: "Amazon", exact: true });
    await expect(amazon).toContainText("/api/connect/callback/amazon");
    await amazon.getByRole("link", { name: "Add an Amazon Ads login" }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: "Add an Amazon Ads login" }),
    ).toBeVisible();
    // A select, not the pasted credentials' Region box.
    const region = page.getByRole("combobox", { name: "Region" });
    await expect(region.locator("option")).toHaveText(["North America", "Europe", "Far East"]);
    await region.selectOption({ label: "Europe" });
    await expect(page.getByRole("button", { name: "Sign in with Amazon" })).toBeVisible();
    await expect(page.getByText("Amazon Ads has no read-only permission")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `integrations-amazon-sign-in-${theme}`);

    // The region picked is where Amazon is asked, with the Ads API's scope and the user's id.
    // One app is a hidden field; a second (the other theme's) makes it a picker.
    const app = await page.locator('[name="app"]').inputValue();
    const start = await request.get(
      `/api/connect/start/amazon-ads?slug=demo&region=EU&app=${app}`,
      { maxRedirects: 0 },
    );
    expect(start.status()).toBe(307);
    const to = new URL(start.headers().location ?? "");
    expect(to.origin + to.pathname).toBe("https://eu.account.amazon.com/ap/oa");
    expect(to.searchParams.get("scope")).toBe("advertising::campaign_management profile:user_id");
    expect(to.searchParams.get("redirect_uri")).toMatch(/\/api\/connect\/callback\/amazon$/);
  });
}

test("refuses the same app twice, renames one, and removes it", async ({ page }, info) => {
  const p = info.project.name;
  const app = { label: label(p, "twice"), clientId: `e2e-twice-${p}`, secret: "e2e-only" };
  await addPlatformApp(page, "Meta app", app);
  await page.getByRole("button", { name: "Add a Meta app" }).click();
  const form = page.getByRole("dialog").getByRole("form", { name: "Add a Meta app" });
  await form.getByLabel("Name").fill(label(p, "again"));
  await form.getByLabel("App ID").fill(app.clientId);
  await form.getByLabel("App secret").fill("other");
  await form.getByRole("button", { name: "Add Meta app" }).click();
  await expect(form.getByRole("alert")).toHaveText("This workspace already has that Meta app.");
  await form.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // Renamed, keeping its secret: a blank secret field changes nothing.
  const renamed = label(p, "renamed");
  await page.getByRole("button", { name: `Edit ${app.label}` }).click();
  const edit = page.getByRole("dialog").getByRole("form", { name: `Edit ${app.label}` });
  await expect(edit.getByText(app.clientId)).toBeVisible();
  await edit.getByLabel("Name").fill(renamed);
  await edit.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: renamed, exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: app.label, exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: `Remove ${renamed}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove app" }).click();
  await expect(page.getByRole("heading", { name: renamed, exact: true })).toHaveCount(0);
  // A toast says so, with focus on the platform's row rather than lost.
  await expect(toast(page)).toHaveText(`Removed “${renamed}”.`);
  await expect(page.getByRole("button", { name: "Meta", exact: true })).toBeFocused();
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`asks a Google client for no developer token and links access levels, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(APPS_PAGE);
    // No developer tokens listed: 0069 dropped them.
    await expect(page.getByRole("list", { name: "Retired developer tokens" })).toHaveCount(0);
    const google = await openAppsRow(page, "Google");
    await google.getByRole("button", { name: "Add a Google client" }).click();
    const form = page.getByRole("dialog").getByRole("form", { name: "Add a Google client" });
    await expect(form.getByText(/needs Explorer, Basic or Standard access/)).toBeVisible();
    await expect(form.getByRole("link", { name: "Google Ads API access levels" })).toHaveAttribute(
      "href",
      "https://developers.google.com/google-ads/api/docs/api-policy/access-levels",
    );
    // A name, the client's ID and its secret: nothing else.
    await expect(form.getByLabel("Name")).toBeVisible();
    await expect(form.getByLabel("Client ID")).toBeVisible();
    await expect(form.getByLabel("Client secret")).toBeVisible();
    await expect(form.locator("input:not([type=hidden])")).toHaveCount(3);
    await expect(form.getByLabel(/developer token/i)).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `apps-google-client-dialog-${theme}`, { fullPage: false });
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
}

test("links each platform's connectors to how they connect, in the docs", async ({ page }) => {
  await page.goto(APPS_PAGE);
  // The ways in live in the docs now, not on the page.
  await expect(page.getByRole("heading", { name: "How each connector connects" })).toHaveCount(0);
  const google = await openAppsRow(page, "Google");
  await expect(
    google.getByRole("link", { name: "Google Search Console", exact: true }),
  ).toHaveAttribute(
    "href",
    "https://docs.backcasthq.com/connectors/search-console#ways-to-connect",
  );
  await expect(google.getByRole("link", { name: "YouTube", exact: true })).toBeVisible();
  const csv = await openAppsRow(page, "CSV file");
  await expect(csv.getByRole("link", { name: "CSV file", exact: true })).toHaveAttribute(
    "href",
    "https://docs.backcasthq.com/connectors/csv#ways-to-connect",
  );
  await expectAccessible(page);
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`hides a connector from Add a connection and shows it again, in ${theme} mode`, async ({
    page,
  }, info) => {
    const fixture = hiddenFixture(info.project.name);
    const picker = `/w/demo/b/${DEMO_BRAND_ID}/connections/new`;
    await useTheme(page, theme);
    await page.goto(APPS_PAGE);

    // Hiding one with connections says beforehand that they stay: the demo has a YouTube channel.
    const google = await openAppsRow(page, "Google");
    await expect(google.getByRole("switch", { name: "YouTube" })).toHaveAccessibleDescription(
      "Offered when adding a connection. Hiding it leaves its 1 connection syncing and showing everywhere.",
    );

    const panel = await openAppsRow(page, fixture.row);
    const toggle = panel.getByRole("switch", { name: fixture.name });
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await toggle.click();
    await expect(toast(page)).toHaveText(`${fixture.name} hidden from Add a connection.`);
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await expect(toggle).toHaveAccessibleDescription(/^Hidden from Add a connection\./);
    await expect(
      page.getByRole("button", { name: fixture.row, exact: true }),
    ).toHaveAccessibleDescription(new RegExp(`^For ${fixture.name} \\((beta, )?hidden\\) `));
    await expectAccessible(page);
    await screenshot(page, info, `apps-connector-hidden-${theme}`);

    // Gone from the platform list, which says some are hidden; a link straight to it still opens.
    await page.goto(picker);
    const platforms = page.getByRole("list", { name: "Platforms" });
    await expect(platforms.getByRole("link", { name: /^Klaviyo/ })).toBeVisible();
    await expect(platforms.getByRole("link", { name: new RegExp(`^${fixture.name}`) })).toHaveCount(
      0,
    );
    await expect(page.getByText(/platforms? (is|are) hidden in this workspace/)).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `connect-platforms-hidden-${theme}`);
    await page.goto(`${picker}?provider=${fixture.provider}`);
    await expect(
      page.getByRole("heading", { level: 1, name: `Connect ${fixture.name}` }),
    ).toBeVisible();

    // Shown again, it's back in the list.
    await page.goto(APPS_PAGE);
    const again = (await openAppsRow(page, fixture.row)).getByRole("switch", {
      name: fixture.name,
    });
    await again.click();
    await expect(again).toHaveAttribute("aria-checked", "true");
    await page.goto(picker);
    await expect(
      page
        .getByRole("list", { name: "Platforms" })
        .getByRole("link", { name: new RegExp(`^${fixture.name}`) }),
    ).toBeVisible();
  });
}

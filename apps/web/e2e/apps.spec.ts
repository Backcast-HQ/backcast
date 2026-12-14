import { expect, test } from "@playwright/test";
import { deleteFixtureApps, fixtureAppPrefix, makeDemoAdmin } from "./fixtures.ts";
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
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureApps("apps", info.project.name);
});

const label = (project: string, what: string) => `${fixtureAppPrefix("apps", project)} ${what}`;

test("the workspace's Settings links to its apps", async ({ page }, info) => {
  await page.goto("/w/demo");
  const nav =
    info.project.name === "phone" ? await openMenu(page) : page.getByRole("complementary");
  await nav.getByRole("link", { name: "Settings", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link", { name: "Apps", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`${APPS_PAGE}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Apps" })).toBeVisible();
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`lists every platform as a row that opens, in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(APPS_PAGE);
    const rows = page.getByRole("list", { name: "Platforms" }).locator("> li");
    await expect(rows).toHaveCount(9);
    const names = ["Choozle", "CSV file", "Google", "HubSpot", "Klaviyo", "LinkedIn", "Meta"];
    for (const [i, name] of names.entries()) {
      await expect(rows.nth(i).getByRole("button")).toHaveAccessibleName(name);
    }
    // Every row starts closed; its button says what it covers and where it stands.
    const hubspot = page.getByRole("button", { name: "HubSpot", exact: true });
    await expect(hubspot).toHaveAttribute("aria-expanded", "false");
    await expect(hubspot).toHaveAccessibleDescription("For HubSpot Not needed");
    await expect(page.getByRole("region", { name: "HubSpot", exact: true })).toBeHidden();
    await expect(
      page.getByRole("button", { name: "Google", exact: true }),
    ).toHaveAccessibleDescription(/^For Google Ads, Google Analytics 4, .*Google Sheets, YouTube /);
    await expectAccessible(page);
    await screenshot(page, info, `apps-table-${theme}`);

    // From the keyboard, and more than one open at once.
    await hubspot.focus();
    await page.keyboard.press("Enter");
    await expect(hubspot).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByRole("region", { name: "HubSpot", exact: true })).toContainText(
      "No app needed: HubSpot connects with a service key per portal",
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

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`says how each connector connects, the recommended way first, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(APPS_PAGE);
    const ways = page.getByRole("region", { name: "How each connector connects" });
    await expect(ways.getByRole("list", { name: "Connectors" }).locator("> li")).toHaveCount(14);
    const meta = ways.getByRole("list", { name: "Ways to connect Meta Ads" }).locator("> li");
    await expect(meta).toHaveCount(2);
    await expect(meta.first()).toContainText("One Meta app for every brand");
    await expect(meta.first()).toContainText("Recommended");
    await expect(meta.nth(1)).not.toContainText("Recommended");
    // A single way in isn't called recommended.
    await expect(
      ways.getByRole("list", { name: "Ways to connect Choozle" }).getByText("Recommended"),
    ).toHaveCount(0);
    await expectAccessible(page);
    await ways.scrollIntoViewIfNeeded();
    await screenshot(page, info, `apps-ways-in-${theme}`);
  });
}

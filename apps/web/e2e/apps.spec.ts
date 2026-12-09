import { expect, test } from "@playwright/test";
import { addRetiredToken, deleteFixtureApps, fixtureAppPrefix, makeDemoAdmin } from "./fixtures.ts";
import {
  addPlatformApp,
  APPS_PAGE,
  expectAccessible,
  openMenu,
  screenshot,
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

test("the workspace's menu links to its apps", async ({ page }, info) => {
  await page.goto("/w/demo");
  const nav =
    info.project.name === "phone" ? await openMenu(page) : page.getByRole("complementary");
  await nav.getByRole("link", { name: "Apps" }).click();
  await expect(page).toHaveURL(new RegExp(`${APPS_PAGE}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Apps" })).toBeVisible();
  // Each platform's card carries its logo beside the heading, which keeps its name.
  const card = (name: string) =>
    page.locator("section", { has: page.getByRole("heading", { name, exact: true }) });
  for (const [kind, name] of [
    ["shopify", "Shopify"],
    ["meta", "Meta"],
  ] as const) {
    await expect(card(name).locator(`[data-platform-logo="${kind}"] svg`)).toBeVisible();
  }
  // Google clients get a neutral G, not Google's logo.
  await expect(card("Google").locator("[data-platform-logo]")).toHaveCount(0);
  await expect(card("Google").locator('span[aria-hidden="true"]').first()).toHaveText("G");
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
  // Said out loud, with focus on the card rather than lost.
  await expect(page.getByRole("status").filter({ hasText: `Removed “${renamed}”.` })).toHaveCount(
    1,
  );
  await expect(page.getByRole("heading", { name: "Meta", exact: true })).toBeFocused();
});

test("lists a retired developer token on the Google card, only to remove it", async ({
  page,
}, info) => {
  const token = label(info.project.name, "retired token");
  await addRetiredToken(token);
  await page.goto(APPS_PAGE);
  const retired = page.getByRole("list", { name: "Retired developer tokens" });
  await expect(retired.getByText(token)).toBeVisible();
  await expect(page.getByRole("button", { name: `Edit ${token}` })).toHaveCount(0);
  await page.getByRole("button", { name: `Remove ${token}` }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove app" }).click();
  // Gone from the card (the "Removed" announcement still names it).
  await expect(page.getByRole("button", { name: `Remove ${token}` })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Google", exact: true })).toBeFocused();
});

import { expect, test } from "@playwright/test";
import { deleteFixtureApps, fixtureAppPrefix, makeDemoAdmin } from "./fixtures.ts";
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
    // Any number of developer tokens: one per manager account.
    for (const n of ["one", "two"]) {
      await addPlatformApp(page, "developer token", {
        label: label(p, `token ${n} ${theme}`),
        secret: `${secret}-${n}`,
      });
    }
    await expect(page.getByText(secret)).toHaveCount(0);
    expect(await page.content()).not.toContain(secret);
    await expectAccessible(page);
    await screenshot(page, info, `apps-${theme}`);
  });
}

test("refuses the same app twice, and removes one", async ({ page }, info) => {
  const p = info.project.name;
  const app = { label: label(p, "twice"), clientId: `e2e-twice-${p}`, secret: "e2e-only" };
  const card = await addPlatformApp(page, "Meta app", app);
  const form = page.getByRole("form", { name: "Add a Meta app" });
  await form.getByLabel("Name").fill(label(p, "again"));
  await form.getByLabel("App ID").fill(app.clientId);
  await form.getByLabel("App secret").fill("other");
  await form.getByRole("button", { name: "Add Meta app" }).click();
  await expect(form.getByRole("alert")).toHaveText("This workspace already has that Meta app.");

  await card.getByText("Remove…").click();
  await card.getByRole("button", { name: "Remove app" }).click();
  await expect(page.getByRole("heading", { name: app.label, exact: true })).toHaveCount(0);
});

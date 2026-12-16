import { expect, test } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  deleteIntegrationsChoozle,
  integrationsChoozleFixture,
  makeDemoAdmin,
} from "./fixtures.ts";
import {
  APPS_PAGE,
  expectAccessible,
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

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteIntegrationsChoozle(info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteIntegrationsChoozle(info.project.name);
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
    ).toHaveAccessibleDescription(/^For Choozle (\d+ logins?|\d+ needs? reconnecting)$/);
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

import { expect, test } from "@playwright/test";
import {
  addAlertFixture,
  ALERT_FIXTURES,
  DEMO_BRAND_ID,
  makeDemoAdmin,
  removeAlertFixture,
} from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme, toast } from "./support.ts";

// Connection alerts: the banner on a brand's pages while a connection is down, and each person's
// own switch for the alert emails. The demo's own connections have no login, so they never count
// as down, but the Health spec's failing fixtures do, so the banner may list them too. Each
// project adds a down fixture of its own for the banner test, looks only for its own link, and
// removes it after.
const OVERVIEW = `/w/demo/b/${DEMO_BRAND_ID}`;
const NOTIFICATIONS = "/w/demo/settings/notifications";

const projectOf = (name: string) => (name === "phone" ? "phone" : "desktop");

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

test("a down connection puts a banner on the brand's Overview and Connections pages", async ({
  page,
}, info) => {
  const project = projectOf(info.project.name);
  const fixture = ALERT_FIXTURES[project];
  await addAlertFixture(project);
  try {
    await page.goto(OVERVIEW);
    const banner = page.getByRole("status").filter({ hasText: "isn't up to date" });
    const link = banner.getByRole("link", { name: `CSV: ${fixture.name}` });
    await expect(link).toBeVisible();
    await expect(banner).toContainText(`${fixture.name} needs someone to sign in again.`);
    await expectAccessible(page);
    await screenshot(page, info, "connections-down-overview", { fullPage: false });

    await link.click();
    await expect(page).toHaveURL(new RegExp(`/connections#connection-${fixture.id}$`));
    await expect(page.locator(`#connection-${fixture.id}`)).toBeInViewport();
    await expect(page.locator(`#connection-${fixture.id}`)).toContainText("Needs a login");
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "isn't up to date" })
        .getByRole("link", {
          name: `CSV: ${fixture.name}`,
        }),
    ).toBeVisible();
    await expectAccessible(page);
  } finally {
    await removeAlertFixture(project);
  }
  await page.goto(OVERVIEW);
  await expect(page.getByRole("link", { name: `CSV: ${fixture.name}` })).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`the Notifications page is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(NOTIFICATIONS);
    await expect(page.getByRole("heading", { level: 1, name: "Notifications" })).toBeVisible();
    await expect(page.getByRole("switch", { name: "Email me about connections" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `notifications-${theme}`);
  });
}

test("an admin turns their own connection alert emails off and on", async ({ page }, info) => {
  // Both projects share the e2e user's membership, so one changes it.
  test.skip(info.project.name !== "desktop", "one width is enough");
  await page.goto(NOTIFICATIONS);
  const toggle = page.getByRole("switch", { name: "Email me about connections" });
  if ((await toggle.getAttribute("aria-checked")) === "false") {
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
  }
  await toggle.click();
  await expect(toast(page)).toHaveText("Emails about connections turned off.");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await page.reload();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
});

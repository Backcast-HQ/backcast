import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

const SETTINGS = `/w/demo/b/${DEMO_BRAND_ID}/settings`;

test.beforeEach(async ({ request }) => {
  await makeDemoAdmin(request);
});

test("a store's settings show its sales, and leads one button away", async ({ page }) => {
  await page.goto(SETTINGS);
  await expect(page.getByRole("heading", { name: "Online sales" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Leads" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add leads" })).toBeVisible();
  // The only half it has can't be removed.
  await expect(page.getByRole("button", { name: "Remove online sales" })).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`brand settings are accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(SETTINGS);
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `brand-settings-demo-${theme}`);
  });
}

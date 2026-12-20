import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

const SETTINGS = `/w/demo/b/${DEMO_BRAND_ID}/settings`;

test.beforeEach(async ({ request }) => {
  await makeDemoAdmin(request);
});

test("a brand's settings are only how it looks, and link to what it counts", async ({ page }) => {
  await page.goto(SETTINGS);
  await expect(page.getByLabel("Brand name")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Theme" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Logo" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Online sales" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add leads" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Reporting" })).toHaveCount(0);
  await page.getByRole("main").getByRole("link", { name: "Conversions", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/b/${DEMO_BRAND_ID}/conversions$`));
});

test("a store's Conversions page shows its sales, and leads one button away", async ({ page }) => {
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/conversions`);
  await expect(page.getByRole("heading", { name: "Online sales" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Leads", exact: true })).toHaveCount(0);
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

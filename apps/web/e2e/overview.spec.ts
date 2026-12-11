import { expect, test } from "@playwright/test";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The demo brand: a year of invented data through 2026-11-30. Its Overview is its Dashboard, a saved
// report made from the `dashboard` starter the first time anyone opens the brand.
const BRAND = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002";
const OVERVIEW = `/w/demo/b/${BRAND}`;

test("a brand in the list opens its Overview", async ({ page }) => {
  await page.goto("/w/demo");
  await page.getByRole("link", { name: /Coffee Roasters \(demo\)/ }).click();
  await expect(page).toHaveURL(new RegExp(`${OVERVIEW}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Coffee Roasters (demo)");
});

for (const theme of ["light", "dark"] as const) {
  test(`the Overview's Dashboard is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(OVERVIEW);
    await expect(page.getByRole("img", { name: /Revenue/ }).locator("svg")).toBeVisible();
    await expect(page.getByRole("list", { name: "Spend by platform" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Top campaigns" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Targets" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `overview-dashboard-${theme}`);
  });
}

test("the Dashboard's numbers come from the catalog, for last month by default", async ({
  page,
}) => {
  await page.goto(OVERVIEW);
  await expect(page.getByText("Nov 1 – 30, 2026", { exact: false }).first()).toBeVisible();
  for (const name of ["Revenue", "Orders", "Return on ad spend"]) {
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByRole("list", { name: "Spend by platform" })).toContainText("Google Ads");
});

test("Edit opens the Dashboard in the builder, where it can be reset but not deleted", async ({
  page,
}) => {
  await page.goto(OVERVIEW);
  await page.getByRole("link", { name: "Edit the Dashboard" }).click();
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]+\/edit$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Edit Dashboard");
  await expect(page.getByRole("button", { name: "Delete…" })).toHaveCount(0);
  await page.getByRole("button", { name: "Reset to the starter" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Reset" }).click();
  await expect(
    page.getByText("The starter is in the draft. Publish to show readers."),
  ).toBeVisible();
});

test("the Reports list pins the Dashboard first, with its badge", async ({ page }) => {
  await page.goto(OVERVIEW);
  await page.goto(`${OVERVIEW}/reports`);
  const first = page.getByRole("list", { name: "Reports" }).getByRole("listitem").first();
  await expect(first).toContainText("Dashboard");
  await expect(first.getByText("Dashboard", { exact: true }).nth(1)).toBeVisible();
});

test("a brand that isn't in the workspace is not found", async ({ page }) => {
  const missing = await page.goto("/w/demo/b/8d1c3f0e-5a7b-4c2d-9e6f-000000000000");
  expect(missing?.status()).toBe(404);
  const malformed = await page.goto("/w/demo/b/not-an-id");
  expect(malformed?.status()).toBe(404);
});

import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The app keeps report data for 25 months (BACKCAST_WH_RETENTION_MONTHS in playwright.config.ts),
// and its today is 2026-12-15, so it keeps from December 2024: November 2024 was removed.
const REMOVED = `/w/demo/b/${DEMO_BRAND_ID}/report?month=2024-11`;

test("a month data retention removed says so, not No data", async ({ page }) => {
  await page.goto(REMOVED);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Report: November 2024");
  const revenue = page
    .getByRole("table")
    .getByRole("row")
    .filter({ hasText: /^Revenue/ });
  await expect(revenue).toContainText("Removed by your data retention setting (25 months)");
  await expect(revenue).not.toContainText("No data");
  await expect(
    page.getByText(
      "Days before Dec 1, 2024 were removed by your data retention setting (25 months)",
      { exact: false },
    ),
  ).toBeVisible();
});

test("a month the setting keeps reads as before", async ({ page }) => {
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/report?month=2026-11`);
  await expect(page.getByText("data retention setting")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`a removed month is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(REMOVED);
    await expect(page.getByText("Removed by your data retention setting").first()).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `retention-${theme}`);
  });
}

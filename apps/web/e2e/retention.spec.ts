import { expect, test } from "@playwright/test";
import { DEMO_WORKSPACE_ID, inDemo, seedBrandLink } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The app keeps report data for 25 months (BACKCAST_WH_RETENTION_MONTHS in playwright.config.ts),
// and its today is 2026-12-15, so it keeps from December 2024: November 2024 was removed. The
// monthly report is read through report links as an earlier version made them, one set to each
// month.
const LABEL = "E2E retention ";
const links = new Map<string, string>();
const month = (m: string) => links.get(m) ?? "";

test.beforeAll(async () => {
  for (const m of ["2024-11", "2026-11"]) {
    links.set(m, await seedBrandLink("brand_report", { month: m }, `${LABEL}${m} ${Date.now()}`));
  }
});

test.afterAll(async () => {
  await inDemo((c) =>
    c
      .query(
        "update share_links set revoked_at = now() where workspace_id = $1 and starts_with(label, $2) and revoked_at is null",
        [DEMO_WORKSPACE_ID, LABEL],
      )
      .then(() => undefined),
  );
});

test("a month data retention removed says so, not No data", async ({ page }) => {
  await page.goto(month("2024-11"));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Report: November 2024");
  const revenue = page
    .getByRole("table")
    .getByRole("row")
    .filter({ hasText: /^Revenue/ });
  await expect(revenue).toContainText("Removed by the data retention setting (25 months)");
  await expect(revenue).not.toContainText("No data");
  await expect(
    page.getByText(
      "Days before Dec 1, 2024 were removed by the data retention setting (25 months)",
      { exact: false },
    ),
  ).toBeVisible();
});

test("a month the setting keeps reads as before", async ({ page }) => {
  await page.goto(month("2026-11"));
  await expect(page.getByText("data retention setting")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`a removed month is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(month("2024-11"));
    await expect(page.getByText("Removed by the data retention setting").first()).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `retention-${theme}`);
  });
}

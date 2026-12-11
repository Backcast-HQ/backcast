import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID } from "./fixtures.ts";
import { appMenu, expectAccessible, followMenuLink, screenshot, useTheme } from "./support.ts";

// Saved reports are the reports (#185): the brand's menu has Reports and no Report, and the old
// monthly report page sends its links to the list of saved reports.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;

test("the brand's menu has Reports, and no Report beside it", async ({ page }) => {
  await page.goto(BRAND);
  await followMenuLink(page, "Reports");
  await expect(page).toHaveURL(new RegExp(`${BRAND}/reports$`));
  await expect(page.getByRole("link", { name: "Report", exact: true })).toHaveCount(0);
});

test("an old link to the monthly report opens the brand's reports", async ({ page }) => {
  for (const old of [`${BRAND}/report`, `${BRAND}/report?month=2026-10&internal=1`]) {
    await page.goto(old);
    await expect(page).toHaveURL(new RegExp(`${BRAND}/reports$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Reports");
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`the brand's menu with Reports is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(`${BRAND}/reports`);
    const menu = await appMenu(page);
    await expect(menu.getByRole("link", { name: "Reports", exact: true })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `brand-menu-reports-${theme}`, { fullPage: false });
  });
}

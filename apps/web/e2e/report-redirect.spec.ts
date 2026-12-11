import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID } from "./fixtures.ts";
import { followMenuLink } from "./support.ts";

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

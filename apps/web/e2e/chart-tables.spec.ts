import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID } from "./fixtures.ts";
import { expectAccessible } from "./support.ts";

// Every chart says what it is in its name, once, with the days it covers, and its numbers are in a
// table under it, opened from the keyboard (WCAG 1.1.1 and 2.1.1): the values it shows on hover are
// never only there.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
const IN_TABLE = "The same numbers are in the table below.";

test("the Overview's chart is named once and its table has both periods", async ({ page }) => {
  await page.goto(BRAND);
  const chart = page.getByRole("img", { name: /^Revenue/ }).first();
  await expect(chart).toHaveAttribute(
    "aria-label",
    /^Revenue · Shopify, [A-Z][a-z]{2} \d.*\d{4}\. The same numbers are in the table below\.$/,
  );
  // Every chart that names a table has one in its card.
  for (const each of await page.getByRole("img", { name: IN_TABLE }).all()) {
    const card = each.locator("xpath=ancestor::*[.//summary[text()='Show as a table']][1]");
    await expect(card).toHaveCount(1);
  }
  await page.getByText("Show as a table").first().press("Enter");
  const table = page.getByRole("region", { name: /^Revenue.*, as a table$/ }).first();
  const heads = table.getByRole("columnheader");
  await expect(heads.nth(0)).toHaveText("Period");
  await expect(heads.nth(1)).toHaveText("Revenue · Shopify");
  await expect(heads.nth(2)).toHaveText(/^Revenue · Shopify, .+\d{4}$/);
  await expect(table.getByRole("row").nth(1)).toContainText(/\$[\d,.]+.*\$[\d,.]+/);
});

test("the Social posts chart has its days in a table", async ({ page }) => {
  await page.goto(`${BRAND}/social`);
  await expect(page.getByRole("heading", { name: "Activity" })).toBeVisible();
  const chart = page.getByRole("img", { name: /by day, with the days posts went out/ });
  await expect(chart).toHaveAttribute("aria-label", new RegExp(`${IN_TABLE}$`));
  await page.getByText("Show as a table").press("Enter");
  const table = page.getByRole("region", { name: /by day, as a table$/ });
  await expect(table.getByRole("columnheader").first()).toHaveText("Day");
  await expect(table.getByRole("columnheader", { name: "Posts", exact: true })).toBeVisible();
  const rows = table.getByRole("row");
  // A header, then every day shown, with the days posts went out counted.
  expect(await rows.count()).toBeGreaterThan(20);
  await expect(rows.nth(1).getByRole("cell").first()).toHaveText(/\d|No data/);
  await expect(table.getByRole("row", { name: / [1-9]\d* / }).first()).toBeVisible();
  await expectAccessible(page);
});

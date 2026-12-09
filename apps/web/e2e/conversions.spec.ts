import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The demo year ends 2026-11-30 and the app's today is 2026-12-15, so the default is November.
const CONVERSIONS = `/w/demo/b/${DEMO_BRAND_ID}/conversions`;

test("the Conversions tab breaks each account's conversions down by action", async ({ page }) => {
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID}`);
  await page.getByRole("link", { name: "Conversions", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${CONVERSIONS}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Conversions");

  const google = page.getByRole("region", { name: /^Google Ads:/ });
  const actions = google.getByRole("region", { name: "Google Ads conversion actions" });
  // Each row names the action, then its category.
  for (const name of [
    /^Website purchase Purchase$/,
    /^Add to cart Add to cart$/,
    /^Purchase \(Google Analytics\) Purchase$/,
  ]) {
    await expect(actions.getByRole("rowheader", { name })).toBeVisible();
  }
  await expect(actions.getByRole("row").filter({ hasText: /^Total/ })).toContainText(
    /of which [\d,.]+ purchases/,
  );
  // The demo's add-to-cart and imported purchase actions are secondary: the check says so.
  await expect(google).toContainText(
    /from the actions it counts as primary\. Every action here adds up to/,
  );
  await expect(google).toContainText("are secondary actions");
});

test("Meta's overlapping types are listed apart, not added up", async ({ page }) => {
  await page.goto(CONVERSIONS);
  const meta = page.getByRole("region", { name: /^Meta Ads:/ });
  const counted = meta.getByRole("region", { name: "Meta Ads conversion actions" });
  await expect(counted.getByRole("rowheader", { name: /^Purchase \(all sources\)/ })).toBeVisible();
  await expect(counted.getByRole("rowheader", { name: /pixel/ })).toHaveCount(0);
  await meta.getByText("Other types Meta reports (2)").click();
  const other = meta.getByRole("region", { name: "Other Meta types" });
  await expect(other.getByRole("rowheader", { name: /^Purchase \(pixel\)/ })).toBeVisible();
  await expect(other.getByRole("rowheader", { name: /^Custom conversion/ })).toBeVisible();
});

test("another month comes from the form", async ({ page }) => {
  await page.goto(CONVERSIONS);
  await page.getByLabel("Month").selectOption("2026-10");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(/month=2026-10/);
  await expect(page.getByText(/^Oct 1/)).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the Conversions page is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(CONVERSIONS);
    await expect(page.getByRole("region", { name: /^Google Ads:/ })).toBeVisible();
    await page.getByText("Other types Meta reports (2)").click();
    await expectAccessible(page);
    await screenshot(page, info, `conversions-${theme}`);
  });
}

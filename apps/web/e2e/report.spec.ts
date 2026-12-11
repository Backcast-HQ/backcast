import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID } from "./fixtures.ts";
import { expectAccessible, followMenuLink, screenshot, useTheme } from "./support.ts";

// The demo year ends 2026-11-30 and the app's today is 2026-12-15, so the default is November.
const REPORT = `/w/demo/b/${DEMO_BRAND_ID}/report`;

test("Report in the brand's menu opens last month's report, against the months before", async ({
  page,
}) => {
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID}`);
  await followMenuLink(page, "Report");
  await expect(page).toHaveURL(new RegExp(`${REPORT}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Report: November 2026");
  const results = page.getByRole("table");
  const revenue = results.getByRole("row").filter({ hasText: /^Revenue/ });
  await expect(revenue).toContainText("$");
  // Each change says which way in words.
  await expect(revenue).toContainText(/(up|down) [\d.]+%|no change/);
  await expect(page.getByRole("heading", { name: "Targets" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /by day$/ })).toBeVisible();
});

test("another month comes from the form, and only complete months are offered", async ({
  page,
}) => {
  await page.goto(REPORT);
  const months = page.getByLabel("Month");
  await expect(months.locator("option").first()).toHaveText("November 2026");
  await months.selectOption("2026-10");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(/month=2026-10/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Report: October 2026");
  // A month that hasn't finished falls back to the last that has.
  await page.goto(`${REPORT}?month=2026-12`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Report: November 2026");
});

for (const theme of ["light", "dark"] as const) {
  test(`the report is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(REPORT);
    await expect(page.getByRole("img", { name: /by day/ }).locator("svg")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-${theme}`);
  });
}

test("prints without the app around it", async ({ page }, info) => {
  await page.goto(REPORT);
  await expect(page.getByRole("img", { name: /by day/ }).locator("svg")).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("complementary")).toBeHidden();
  await expect(page.getByRole("button", { name: "Open menu" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();
  await screenshot(page, info, "report-print");
});

test("prints in the light theme from dark mode, then goes back", async ({ page }) => {
  await useTheme(page, "dark");
  await page.goto(REPORT);
  await expect(page.getByRole("img", { name: /by day/ }).locator("svg")).toBeVisible();
  const dark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));
  expect(await dark()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  expect(await dark()).toBe(false);
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  expect(await dark()).toBe(true);
});

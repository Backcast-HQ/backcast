import { expect, test, type Page } from "@playwright/test";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The demo client: a year of invented data through 2026-11-30. The default view is last month.
const CLIENT = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002";
const OVERVIEW = `/w/demo/c/${CLIENT}`;

const tile = (page: Page, name: string) =>
  page.getByRole("region", { name: "Totals" }).locator("> *").filter({ hasText: name }).first();

test("a client in the list opens its Overview", async ({ page }) => {
  await page.goto("/w/demo");
  await page.getByRole("link", { name: /Coffee Roasters \(demo\)/ }).click();
  await expect(page).toHaveURL(new RegExp(`${OVERVIEW}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Coffee Roasters (demo)");
});

for (const theme of ["light", "dark"] as const) {
  test(`the Overview is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(OVERVIEW);
    await expect(page.getByRole("img", { name: /^Revenue by day/ }).locator("svg")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `overview-${theme}`);
  });
}

test("tiles show the catalog's metrics", async ({ page }) => {
  await page.goto(OVERVIEW);
  await expect(tile(page, "Orders")).toContainText(/\d/);
  await expect(tile(page, "Spend")).toContainText("$");
  await expect(tile(page, "Click-through rate")).toContainText("%");
  // Each change carries a word as well as a color.
  await expect(tile(page, "Orders")).toContainText(/better|worse|no change/);
  // Spend is neutral: it says which way it moved, never better or worse. (The demo has spend in
  // both months, so there is a change to show.)
  await expect(tile(page, "Spend")).toContainText(/\b(up|down|no change|Nothing to compare)\b/);
  await expect(tile(page, "Spend")).not.toContainText(/better|worse/);
  // Whole-store revenue is net sales; AOV and ROAS are built on it.
  for (const name of ["Revenue", "Average order value"]) {
    await expect(tile(page, name)).toContainText("$");
    await expect(tile(page, name)).not.toContainText("No source yet");
  }
  await expect(tile(page, "Return on ad spend")).toContainText("×");
  await expect(tile(page, "Return on ad spend")).not.toContainText("No source yet");
  await expect(page.getByText("Nov 1 – 30, 2026", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("USD · America/New York")).toBeVisible();
});

test("a tile opens its metric in the chart, and the table holds the same days", async ({
  page,
}) => {
  await page.goto(OVERVIEW);
  await tile(page, "Spend").click();
  await expect(page).toHaveURL(/metric=spend/);
  await expect(page.getByRole("heading", { name: "Spend by day" })).toBeVisible();
  await expect(tile(page, "Spend")).toHaveAttribute("aria-current", "true");
  // The tooltip names each line's own day: November, and the October days compared with it.
  const chart = page.getByRole("img", { name: /^Spend by day/ });
  await expect(chart.locator("svg")).toBeVisible();
  await chart.hover();
  await expect(page.getByText(/^Nov \d+: \$/)).toBeVisible();
  await expect(page.getByText(/^Oct \d+: \$/)).toBeVisible();
  await page.getByText("Show as a table").click();
  await expect(page.locator("tbody tr")).toHaveCount(30);
});

test("the dates and comparison come from the form, and stay in the URL", async ({ page }) => {
  await page.goto(OVERVIEW);
  await page.getByLabel("Dates").selectOption("last-12-months");
  await page.getByLabel("Compare with").selectOption("none");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(/range=last-12-months/);
  await expect(page).toHaveURL(/compare=none/);
  await expect(page.getByRole("heading", { name: "Revenue by week" })).toBeVisible();
  await expect(page.getByText(/compared with/)).toHaveCount(0);
});

test("a client that isn't in the workspace is not found", async ({ page }) => {
  const missing = await page.goto("/w/demo/c/8d1c3f0e-5a7b-4c2d-9e6f-000000000000");
  expect(missing?.status()).toBe(404);
  const malformed = await page.goto("/w/demo/c/not-an-id");
  expect(malformed?.status()).toBe(404);
});

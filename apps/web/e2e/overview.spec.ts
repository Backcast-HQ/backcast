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
    await expect(
      page
        .getByRole("img", { name: /Revenue/ })
        .locator("svg")
        .first(),
    ).toBeVisible();
    // With sourced metrics on (the Playwright config), spend is a bar per platform until a
    // blend is accepted, and the top campaigns are a table per platform (ADR 0042).
    await expect(page.getByRole("heading", { name: "Spend by platform" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Top campaigns · Google Ads" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Targets" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `overview-dashboard-${theme}`);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`each key number's trend line is inside its own tile, at every width, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(OVERVIEW);
    await expect(page.getByRole("heading", { name: "Key numbers" })).toBeVisible();
    const sparks = page.locator('main svg[viewBox="0 0 100 24"]');
    await expect(sparks.first()).toBeVisible();
    const own = page.viewportSize() ?? { width: 1280, height: 900 };
    for (const width of [own.width, 320, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      // For each trend line, the nearest box with a border round it: its tile, holding it and no
      // other, never the card of all the tiles.
      const placed = await sparks.evaluateAll((svgs) =>
        svgs.map((svg) => {
          let tile = svg.parentElement;
          while (tile && parseFloat(getComputedStyle(tile).borderTopWidth) === 0) {
            tile = tile.parentElement;
          }
          if (!tile) return { inside: false, alone: false };
          const s = svg.getBoundingClientRect();
          const t = tile.getBoundingClientRect();
          return {
            inside:
              s.left >= t.left && s.right <= t.right && s.top >= t.top && s.bottom <= t.bottom,
            alone: tile.querySelectorAll('svg[viewBox="0 0 100 24"]').length === 1,
          };
        }),
      );
      expect(placed.length, `at ${width} px`).toBeGreaterThan(0);
      expect(placed, `at ${width} px`).toEqual(placed.map(() => ({ inside: true, alone: true })));
    }
    await page.setViewportSize(own);
    await page.getByRole("heading", { name: "Key numbers" }).scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `overview-key-numbers-${theme}`, { fullPage: false });
  });
}

test("the Dashboard's numbers come from the catalog, for last month by default", async ({
  page,
}) => {
  await page.goto(OVERVIEW);
  await expect(page.getByText("Nov 1 – 30, 2026", { exact: false }).first()).toBeVisible();
  // Each number says its source, and nothing adds two sources together on its own (ADR 0042).
  for (const name of ["Revenue · Shopify", "Orders · Shopify", "Spend · Google Ads"]) {
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
  }
  await expect(page.getByText("Return on ad spend", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Meta Ads", exact: true })).toBeVisible();
});

test("Edit opens the Dashboard in the builder, which offers Reset but not Delete", async ({
  page,
}) => {
  await page.goto(OVERVIEW);
  await page.getByRole("link", { name: "Edit the Dashboard" }).click();
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]+\/edit$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Edit Dashboard");
  await expect(page.getByRole("button", { name: "Delete…" })).toHaveCount(0);
  // Resetting is tested on a brand of its own (create.spec.ts): phone and desktop share this one.
  await expect(page.getByRole("button", { name: "Reset to the starter" })).toBeVisible();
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

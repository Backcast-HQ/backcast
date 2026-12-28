import { expect, test, type Page } from "@playwright/test";
import { removeSeededReport, seedReportLink } from "./fixtures.ts";
import { expectAccessible, screenshot } from "./support.ts";

// A share page laid out for a renderer to print, `/r/<token>?print=1` (ADR 0059): every page in
// order, light whatever the system says, nothing to click, and `data-ready` on <body> only once
// every chart has drawn or said it couldn't. Each project makes its own report and link.
const definition = {
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [
    {
      id: "summary",
      name: "Summary",
      modules: [
        {
          id: "daily",
          type: "chart",
          chart: "line",
          title: "Spend by day",
          metrics: ["spend@meta-ads"],
        },
        {
          id: "combo",
          type: "chart",
          chart: "combo",
          title: "Spend and ROAS",
          metrics: ["spend@meta-ads", "roas@meta-ads"],
          width: "half",
        },
        {
          id: "nothing",
          type: "chart",
          chart: "line",
          title: "No data here",
          metrics: ["spend@reddit-ads"],
          width: "half",
        },
      ],
    },
    {
      id: "places",
      name: "Places",
      modules: [
        {
          id: "map",
          type: "chart",
          chart: "map",
          title: "Orders by country",
          metrics: ["orders@shopify"],
          breakdown: "geo.country",
        },
        {
          id: "table",
          type: "table",
          title: "Paid by week",
          rows: { period: "week" },
          metrics: ["spend@meta-ads", "clicks@meta-ads"],
          totals: true,
        },
      ],
    },
  ],
};
const NAME = "E2E print";
const OUTLINE = "**/geo/world*";

let path = "";
let reportId = "";

// Playwright reads fixtures from a destructured first argument, so it must be there, even empty.
// eslint-disable-next-line no-empty-pattern
test.beforeAll(async ({}, info) => {
  ({ path, reportId } = await seedReportLink(`${NAME} ${info.project.name}`, definition));
});
test.afterAll(async () => {
  await removeSeededReport(reportId);
});

test.use({ storageState: { cookies: [], origins: [] }, colorScheme: "dark" });

const ready = (page: Page) => page.locator('body[data-ready="true"]');
const charts = (page: Page, state: string) => page.locator(`[data-chart="${state}"]`);

test("lays the whole report out in light, with nothing to click, and says when it's drawn", async ({
  page,
}, info) => {
  await page.goto(`${path}?print=1`);
  await expect(ready(page)).toHaveCount(1);
  // Every chart had drawn by then: nothing was waited for after.
  expect(await charts(page, "loading").count()).toBe(0);
  expect(await charts(page, "drawn").count()).toBeGreaterThanOrEqual(3);
  await expect(page.locator("section[aria-labelledby^='page-']")).toHaveCount(2);
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Report pages" })).toHaveCount(0);
  await expect(page.getByText("Read-only", { exact: true })).toHaveCount(0);
  // The charts' closed tables aren't laid out, so no chart's name sends its reader to one.
  await expect(page.getByText("Show as a table").first()).toBeHidden();
  await expect(page.getByRole("img", { name: /table below/ })).toHaveCount(0);
  await expectAccessible(page);
  await screenshot(page, info, "shared-report-print");
  if (info.project.name === "desktop") {
    const pdf = await page.pdf({ format: "A4", printBackground: true });
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
  }
});

test("waits for a chart that's still drawing", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(OUTLINE, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto(`${path}?print=1`);
  await expect(charts(page, "drawn").first()).toBeVisible();
  await page.waitForTimeout(1000);
  await expect(ready(page)).toHaveCount(0);
  release();
  await expect(ready(page)).toHaveCount(1);
});

test("a chart that can't draw says so, and the page is still ready", async ({ page }) => {
  await page.route(OUTLINE, (route) => route.abort());
  await page.goto(`${path}?print=1`);
  await expect(ready(page)).toHaveCount(1);
  await expect(page.getByText("The map couldn’t load. The table has every place.")).toBeVisible();
});

test("the ordinary share page is as it was: the reader's theme, controls and no mark", async ({
  page,
}) => {
  await page.goto(path);
  await expect(charts(page, "drawn").first()).toBeVisible();
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.getByRole("button", { name: "Print or save as PDF" })).toBeVisible();
  await expect(page.locator("section[aria-labelledby^='page-']")).toHaveCount(0);
  await expect(ready(page)).toHaveCount(0);
});

test("a link that doesn't open is never marked ready", async ({ page }) => {
  const res = await page.goto(`/r/${"a".repeat(16)}_${"b".repeat(43)}?print=1`);
  expect(res?.status()).toBe(404);
  await page.waitForLoadState("networkidle");
  await expect(ready(page)).toHaveCount(0);
});

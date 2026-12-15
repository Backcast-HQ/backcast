import { randomUUID } from "node:crypto";
import { expect, test, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// A funnel whose steps read different sources (ADR 0042), behind BACKCAST_SOURCED_METRICS, which
// the Playwright config turns on: Google Ads impressions and clicks, then Shopify orders. The
// report shows every step, with a share only between the two Google Ads steps, and the builder
// says why there's none from clicks to orders. Each project makes its own report, by name.
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const reportName = (info: TestInfo) => `E2E funnel by source (${project(info)})`;
const STEPS = ["impressions@google-ads", "clicks@google-ads", "orders@shopify"];

const removeOwn = (info: TestInfo) =>
  inDemo(async (c) => {
    await c.query("delete from reports where workspace_id = $1 and name = $2", [
      DEMO_WORKSPACE_ID,
      reportName(info),
    ]);
  });

let reportId = "";

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info);
  const definition = {
    version: 1,
    controls: [
      { id: "range", type: "date_range", default: "last_month", interactive: true },
      { id: "compare", type: "compare", default: "none", interactive: true },
    ],
    tabs: [
      {
        id: "t",
        name: "Funnel",
        modules: [
          { id: "f", type: "chart", chart: "funnel", title: "From ad to order", metrics: STEPS },
        ],
      },
    ],
  };
  reportId = randomUUID();
  await inDemo(async (c) => {
    await c.query(
      `insert into reports (workspace_id, id, brand_id, name, definition, published_version)
       values ($1, $2, $3, $4, $5, 1)`,
      [DEMO_WORKSPACE_ID, reportId, DEMO_BRAND_ID, reportName(info), definition],
    );
    await c.query(
      `insert into report_versions (workspace_id, id, report_id, version, name, definition)
       values ($1, gen_random_uuid(), $2, 1, $3, $4)`,
      [DEMO_WORKSPACE_ID, reportId, reportName(info), definition],
    );
  });
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

for (const theme of ["light", "dark"] as const) {
  test(`a funnel never divides one source by another, in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/reports/${reportId}`);
    const steps = page.getByRole("list", { name: "From ad to order" }).getByRole("listitem");
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(1)).toContainText(/\d(\.\d+)?% of impressions/);
    await expect(steps.nth(2)).toContainText("No share between sources (Google Ads, then Shopify)");
    await expect(steps.nth(2)).toContainText("Orders · Shopify");
    await expect(steps.nth(2)).not.toContainText("% of");
    await expectAccessible(page);
    await screenshot(page, info, `funnel-sources-report-${theme}`, { fullPage: false });
  });

  test(`the builder says why a funnel has no share across sources, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/reports/${reportId}/edit`);
    // A click before the page has hydrated does nothing on `next dev`: click until it opens.
    const form = page.getByRole("form", { name: "Chart settings" });
    await expect(async () => {
      await page
        .getByRole("button", { name: "Edit From ad to order", exact: true })
        .click({ timeout: 2_000 });
      await expect(form).toBeVisible({ timeout: 3_000 });
    }).toPass({ timeout: 40_000 });
    const note = form.getByText(
      "No share between Clicks · Google Ads and Orders · Shopify: they're from different sources",
      { exact: false },
    );
    await expect(note).toBeVisible();
    await note.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `funnel-sources-builder-${theme}`, { fullPage: false });
  });
}

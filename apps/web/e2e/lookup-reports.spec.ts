import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// A report by a lookup (ADR 0043, step 7), behind BACKCAST_LOOKUP_TABLES, which the Playwright
// config turns on: the demo's invented lookup names the funnel's GA4 event names, so a table of
// events by it shows those names, the unnamed events as they are, and the builder offers the
// lookup under its source. One report, by its fixed id, shared by every project.
const REPORT_ID = "6b7c8d9e-0f1a-4b2c-9d3e-4f5a6b7c8d9e";
const REPORT = `/w/demo/b/${DEMO_BRAND_ID}/reports/${REPORT_ID}`;
const NAME = "E2E events by funnel step";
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
        {
          id: "steps",
          type: "table",
          title: "Events by funnel step",
          rows: { breakdown: "funnel_step" },
          metrics: ["event_count"],
          sort: { by: "event_count", direction: "desc" },
        },
      ],
    },
  ],
};

test.beforeAll(async () => {
  // The phone and desktop runs can write it at once: whichever inserts second updates instead.
  await inDemo(async (client) => {
    const values = [DEMO_WORKSPACE_ID, REPORT_ID, DEMO_BRAND_ID, NAME, JSON.stringify(definition)];
    await client.query(
      `insert into reports (workspace_id, id, brand_id, name, definition)
       values ($1, $2, $3, $4, $5::jsonb)
       on conflict do nothing`,
      values,
    );
    await client.query(
      `update reports set name = $4, definition = $5::jsonb
       where workspace_id = $1 and id = $2 and brand_id = $3`,
      values,
    );
  });
});

test.beforeEach(async ({ request }) => {
  await makeDemoAdmin(request);
});

for (const theme of ["light", "dark"] as const) {
  test(`a table by a lookup shows its names, and the raw values it has none for, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(REPORT);
    const table = page.getByRole("table").first();
    await expect(table.getByRole("columnheader", { name: "Funnel step" })).toBeVisible();
    for (const name of ["Viewed a page", "Added to cart", "Bought", "scroll"]) {
      await expect(table.getByRole("rowheader", { name, exact: true })).toBeVisible();
    }
    await expect(table.getByRole("rowheader", { name: "page_view", exact: true })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `lookups-report-${theme}`, { fullPage: false });
  });
}

test("the builder offers the lookup under its source", async ({ page }) => {
  await page.goto(`${REPORT}/edit`);
  // A click before the page has hydrated does nothing on `next dev`: click until it opens.
  const rows = page.getByLabel("A row for each");
  await expect(async () => {
    await page
      .getByRole("button", { name: "Edit Events by funnel step", exact: true })
      .click({ timeout: 2_000 });
    await expect(rows).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
  await expect(
    rows.locator("option", { hasText: "Funnel step · Google Analytics 4, from Event" }),
  ).toHaveCount(1);
  await expectAccessible(page);
});

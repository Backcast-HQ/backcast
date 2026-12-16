import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// A source's picked fields in a report (ADR 0044, step 7), behind BACKCAST_SOURCE_FIELDS, which
// the Playwright config turns on. The demo picks GA4's form id and an invented quote value
// (packages/demo/src/picks.ts), so a table of the quote value and event count by form shows the
// platform's labels, never the raw keys, and the builder offers both under their source. One
// report, by its fixed id and a name of its own, shared by every project.
const REPORT_ID = "6b7c8d9e-0f1a-4b2c-9d3e-4f5a6b7c8e44";
const REPORT = `/w/demo/b/${DEMO_BRAND_ID}/reports/${REPORT_ID}`;
const NAME = "E2E source field reports";
const QUOTE = "field.custom_event.quote_value@ga4";
const definition = {
  version: 1,
  controls: [
    { id: "range", type: "date_range", default: "last_month", interactive: true },
    { id: "compare", type: "compare", default: "none", interactive: true },
  ],
  tabs: [
    {
      id: "t",
      name: "Forms",
      modules: [
        {
          id: "forms",
          type: "table",
          title: "E2E source fields by form",
          rows: { breakdown: "ga4.custom_event.form_id" },
          metrics: [QUOTE, "event_count@ga4"],
          sort: { by: "event_count@ga4", direction: "desc" },
          totals: true,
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
  test(`a table of a picked metric by a picked dimension names both, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(REPORT);
    const table = page.getByRole("table").first();
    await expect(table.getByRole("columnheader", { name: "Form ID" })).toBeVisible();
    await expect(table.getByRole("columnheader", { name: /^Quote value/ })).toBeVisible();
    for (const form of ["newsletter_footer", "contact_us", "wholesale_inquiry", "(not set)"]) {
      await expect(table.getByRole("rowheader", { name: form, exact: true })).toBeVisible();
    }
    // "(not set)" has events but no quote value: no value, never $0.00.
    const notSet = table.getByRole("row").filter({
      has: page.getByRole("rowheader", { name: "(not set)", exact: true }),
    });
    await expect(notSet).not.toContainText("$0");
    // Never the raw key.
    await expect(page.getByText("ga4.custom_event.form_id")).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `source-fields-report-${theme}`, { fullPage: false });
  });
}

test("the builder offers a picked metric and dimension under their source", async ({ page }) => {
  await page.goto(`${REPORT}/edit`);
  // A click before the page has hydrated does nothing on `next dev`: click until it opens.
  const rows = page.getByLabel("A row for each");
  await expect(async () => {
    await page
      .getByRole("button", { name: "Edit E2E source fields by form", exact: true })
      .click({ timeout: 2_000 });
    await expect(rows).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
  await expect(rows.locator("option", { hasText: "Form ID · Google Analytics 4" })).toHaveCount(1);
  await expect(
    page.getByRole("option", { name: "Quote value · Google Analytics 4" }).first(),
  ).toBeAttached();
  await expectAccessible(page);
});

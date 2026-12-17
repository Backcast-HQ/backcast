import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// A saved report on the demo brand with GA4's wider metrics (ADR 0033), written straight to the
// table. Specs only read it, so the phone and desktop runs share it. Its id and name are the spec's
// own.
const REPORT_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0304";
const NAME = "E2E GA4 engagement";
const REPORT = `/w/demo/b/${DEMO_BRAND_ID}/reports/${REPORT_ID}`;

const definition = {
  version: 1,
  controls: [
    { id: "dates", type: "date_range", default: "last_month", interactive: true },
    { id: "vs", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [
    {
      id: "engagement",
      name: "Engagement",
      modules: [
        {
          id: "engagement-card",
          type: "scorecard",
          title: "Engagement time",
          metrics: ["average_engagement_time@ga4"],
          width: "third",
        },
        { id: "bounce-card", type: "scorecard", metrics: ["web_bounce_rate@ga4"], width: "third" },
        {
          id: "purchase-card",
          type: "scorecard",
          metrics: ["web_purchase_rate@ga4"],
          width: "third",
        },
        {
          id: "device-table",
          type: "table",
          title: "Engagement by device",
          rows: { breakdown: "web.device" },
          metrics: ["sessions@ga4", "average_engagement_time@ga4", "web_bounce_rate@ga4"],
          totals: true,
        },
      ],
    },
    {
      id: "products",
      name: "Users and products",
      modules: [
        { id: "users-card", type: "scorecard", metrics: ["web_users@ga4"], width: "half" },
        {
          id: "returning-card",
          type: "scorecard",
          metrics: ["web_returning_users@ga4"],
          width: "half",
        },
        {
          id: "item-table",
          type: "table",
          title: "Products",
          rows: { breakdown: "web.item_name" },
          metrics: [
            "items_viewed@ga4",
            "items_purchased@ga4",
            "item_revenue@ga4",
            "item_purchase_rate@ga4",
          ],
          totals: true,
          sort: { by: "item_revenue@ga4", direction: "desc" },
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

// A duration reads as minutes and seconds ("1m 05s"), or seconds alone under a minute.
const DURATION = /\b(\d+m \d{2}s|\d{1,2}s)\b/;

for (const theme of ["light", "dark"] as const) {
  test(`GA4 engagement reads as a duration, by device, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(REPORT);
    await expect(page.getByText("Engagement time", { exact: true })).toBeVisible();
    await expect(page.getByText(DURATION).first()).toBeVisible();
    const table = page.getByRole("table").first();
    await expect(table.getByRole("rowheader", { name: "mobile" })).toBeVisible();
    await expect(table.getByRole("cell").filter({ hasText: DURATION }).first()).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-ga4-engagement-${theme}`);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`GA4 users for a whole month, and items by product, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    // Last month is a whole calendar month, so GA4's distinct users for it are stored and shown.
    await page.goto(`${REPORT}?tab=products`);
    await expect(page.getByText(/^Returning users · /)).toBeVisible();
    const table = page.getByRole("table").first();
    await expect(table.getByRole("columnheader", { name: "Item", exact: true })).toBeVisible();
    await expect(table.getByRole("rowheader").first()).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-ga4-users-items-${theme}`);
  });
}

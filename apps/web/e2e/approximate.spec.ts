import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// Google's search impression share is out of an estimate (ADR 0035), so the app shows it with "≈"
// and says why. The demo has no share rows, so the spec writes November's for two of the demo's
// Google campaigns, under a run id of its own, and a report that reads them. Specs only read them,
// so the phone and desktop runs share them, and they stay: removing them after one run would pull
// them from under the other. One day is capped, as
// Google sends a bound ("< 10%") rather than a share when it has too little data.
const REPORT_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0311";
const RUN_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0312";
const GOOGLE = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de101";
const REPORT = `/w/demo/b/${DEMO_BRAND_ID}/reports/${REPORT_ID}`;

const definition = {
  version: 1,
  controls: [
    { id: "dates", type: "date_range", default: "last_month", interactive: true },
    { id: "vs", type: "compare", default: "none", interactive: true },
  ],
  tabs: [
    {
      id: "search",
      name: "Search",
      modules: [
        {
          id: "share",
          type: "kpis",
          title: "Search share",
          metrics: ["search_impression_share", "search_lost_is_budget", "search_lost_is_rank"],
        },
        {
          id: "campaigns",
          type: "table",
          title: "By campaign",
          rows: { breakdown: "campaign_name" },
          metrics: ["impressions", "search_impression_share"],
        },
      ],
    },
  ],
};

test.beforeAll(async () => {
  await inDemo(async (client) => {
    // The phone and desktop runs start together: one writes while the other waits.
    await client.query("select pg_advisory_xact_lock(hashtext('e2e-search-share'))");
    await client.query(
      `insert into reports (workspace_id, id, brand_id, name, definition)
       values ($1, $2, $3, 'E2E search share', $4::jsonb)
       on conflict (workspace_id, id) do update set definition = excluded.definition`,
      [DEMO_WORKSPACE_ID, REPORT_ID, DEMO_BRAND_ID, JSON.stringify(definition)],
    );
    await client.query(
      "select ensure_month_partitions('wh.ad_search_share_daily'::regclass, '2026-11-01', '2026-11-30')",
    );
    // Two campaigns, each day's share a little apart, so the table has two rows to show.
    await client.query(
      `insert into wh.ad_search_share_daily
         (workspace_id, connection_id, date, campaign_id, source_tz, impressions,
          eligible_impressions, lost_budget_impressions, lost_rank_impressions, capped, run_id)
       select $1, $2, d::date, c.campaign_id, 'America/New_York',
              1000 + c.n * 400, 1600 + c.n * 900, 150, 450 + c.n * 500,
              d::date = '2026-11-12' and c.n = 1, $3
       from generate_series('2026-11-01'::date, '2026-11-30'::date, '1 day') d
       cross join (
         select campaign_id, row_number() over (order by campaign_id) - 1 as n
         from (select distinct campaign_id from wh.ad_campaign_daily where connection_id = $2) x
         limit 2
       ) c
       on conflict do nothing`,
      [DEMO_WORKSPACE_ID, GOOGLE, RUN_ID],
    );
  });
});

test("search impression share reads as approximate, with the reason", async ({ page }) => {
  await page.goto(REPORT);
  const value = page.getByTitle(/Google estimates the impressions/).first();
  await expect(value).toHaveText(/^≈\d/);
  // A screen reader hears the reason too, not only a pointer's hover.
  await expect(value).toContainText("Approximate:");
  const table = page.getByRole("region", { name: "By campaign" });
  await expect(table.getByRole("cell", { name: /^≈\d/ }).first()).toBeVisible();
  // The column says why on hover.
  await expect(
    table.getByRole("columnheader", { name: "Search impression share" }),
  ).toHaveAttribute("title", /Google estimates/);
  // Impressions are counted, not estimated.
  await expect(table.getByRole("cell", { name: /^≈/ })).toHaveCount(2);
});

for (const theme of ["light", "dark"] as const) {
  test(`approximate values are accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(REPORT);
    await expect(page.getByRole("region", { name: "By campaign" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `search-share-approximate-${theme}`);
  });
}

import { expect, test, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// Google's search impression share is out of an estimate (ADR 0035), so the app shows it with "≈"
// and says why. The demo has a year of share rows for its Search campaigns, so each Playwright
// project reads them through a report of its own, locked to one of those campaigns, and removes
// the report after its run: the phone and desktop runs never read or remove each other's.
const GOOGLE = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de101";
const FIXTURES = {
  phone: {
    report: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0311",
    campaign: "g-101",
  },
  desktop: {
    report: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0313",
    campaign: "g-102",
  },
} as const;

function fixture(info: TestInfo) {
  const project = info.project.name === "phone" ? "phone" : "desktop";
  return FIXTURES[project];
}

const reportUrl = (info: TestInfo) => `/w/demo/b/${DEMO_BRAND_ID}/reports/${fixture(info).report}`;

const definition = (campaignName: string) => ({
  version: 1,
  controls: [
    { id: "dates", type: "date_range", default: "last_month", interactive: true },
    { id: "vs", type: "compare", default: "none", interactive: true },
    {
      id: "campaign",
      type: "filter",
      label: "Campaign",
      dimension: "campaign_name",
      default: [campaignName],
      interactive: false,
    },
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
          metrics: [
            "search_impression_share@google-ads",
            "search_lost_is_budget@google-ads",
            "search_lost_is_rank@google-ads",
          ],
        },
        {
          id: "campaigns",
          type: "table",
          title: "By campaign",
          rows: { breakdown: "campaign_name" },
          metrics: ["impressions@google-ads", "search_impression_share@google-ads"],
        },
      ],
    },
  ],
});

test.beforeAll(async ({ request: _ }, info) => {
  const { report, campaign } = fixture(info);
  await inDemo(async (client) => {
    const named = await client.query<{ name: string }>(
      "select name from wh.ad_campaigns where connection_id = $1 and campaign_id = $2",
      [GOOGLE, campaign],
    );
    const name = named.rows[0]?.name;
    if (!name) throw new Error(`the demo has no Google campaign ${campaign}`);
    await client.query(
      `insert into reports (workspace_id, id, brand_id, name, definition)
       values ($1, $2, $3, 'E2E search share', $4::jsonb)
       on conflict (workspace_id, id) do update set definition = excluded.definition`,
      [DEMO_WORKSPACE_ID, report, DEMO_BRAND_ID, JSON.stringify(definition(name))],
    );
  });
});

test.afterAll(async ({ request: _ }, info) => {
  const { report } = fixture(info);
  await inDemo(async (client) => {
    await client.query("delete from reports where workspace_id = $1 and id = $2", [
      DEMO_WORKSPACE_ID,
      report,
    ]);
  });
});

test("search impression share reads as approximate, with the reason", async ({ page }, info) => {
  await page.goto(reportUrl(info));
  const value = page.getByTitle(/Google estimates the impressions/).first();
  await expect(value).toHaveText(/^≈\d/);
  // A screen reader hears the reason too, not only a pointer's hover.
  await expect(value).toContainText("Approximate:");
  const table = page.getByRole("region", { name: "By campaign" });
  // The column says why on hover.
  await expect(
    table.getByRole("columnheader", { name: "Search impression share · Google Ads" }),
  ).toHaveAttribute("title", /Google estimates/);
  // The share is estimated; impressions are counted, so only one cell reads "≈".
  await expect(table.getByRole("cell", { name: /^≈\d/ })).toHaveCount(1);
});

for (const theme of ["light", "dark"] as const) {
  test(`approximate values are accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(reportUrl(info));
    await expect(page.getByRole("region", { name: "By campaign" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `search-share-approximate-${theme}`);
  });
}

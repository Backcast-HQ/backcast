import { randomUUID } from "node:crypto";
import { expect, test, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// A report reading a team's custom metric (ADR 0044), behind BACKCAST_CUSTOM_METRICS and
// BACKCAST_SOURCED_METRICS, which the Playwright config turns on. Each Playwright project puts in
// its own custom metric (keyed e2emreport_<project>_…, a prefix no other spec clears) and its own
// report, and takes both out after, so phone and desktop never read each other's.
const REPORTS = {
  phone: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0441",
  desktop: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0443",
} as const;
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const metricKey = (info: TestInfo) => `e2emreport_${project(info)}_brand_spend`;
const queryKey = (info: TestInfo) => `metric.${metricKey(info)}@google-ads`;
const label = (info: TestInfo) => `E2E metric report ${project(info)} spend`;
const reportPath = (info: TestInfo) =>
  `/w/demo/b/${DEMO_BRAND_ID}/reports/${REPORTS[project(info)]}`;

const definition = (info: TestInfo) => {
  const metrics = [queryKey(info), "spend@google-ads"];
  return {
    version: 1,
    controls: [
      { id: "dates", type: "date_range", default: "last_month", interactive: true },
      { id: "vs", type: "compare", default: "previous_period", interactive: true },
    ],
    tabs: [
      {
        id: "paid",
        name: "Paid",
        modules: [
          { id: "numbers", type: "kpis", title: "Brand spend", metrics },
          { id: "weeks", type: "table", title: "Week by week", rows: { period: "week" }, metrics },
        ],
      },
    ],
  };
};

async function removeOwn(info: TestInfo) {
  await inDemo(async (c) => {
    await c.query("delete from reports where workspace_id = $1 and id = $2", [
      DEMO_WORKSPACE_ID,
      REPORTS[project(info)],
    ]);
    await c.query("delete from custom_metrics where key = $1", [metricKey(info)]);
  });
}

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info);
  await inDemo(async (c) => {
    await c.query(
      `insert into custom_metrics
         (workspace_id, id, brand_id, key, source, label, unit, direction, definition)
       values ($1, $2, $3, $4, 'google-ads', $5, 'currency', 'neutral', $6)`,
      [
        DEMO_WORKSPACE_ID,
        randomUUID(),
        DEMO_BRAND_ID,
        metricKey(info),
        label(info),
        {
          kind: "filtered",
          of: { kind: "metric", key: "spend@google-ads" },
          where: [
            {
              source: "google-ads",
              match: "all",
              when: [{ field: "campaign_name", op: "contains", value: "brand" }],
            },
          ],
        },
      ],
    );
    await c.query(
      `insert into reports (workspace_id, id, brand_id, name, definition)
       values ($1, $2, $3, 'E2E custom metric', $4::jsonb)`,
      [DEMO_WORKSPACE_ID, REPORTS[project(info)], DEMO_BRAND_ID, JSON.stringify(definition(info))],
    );
  });
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

test("a custom metric reads like any metric: its name, its source, and its column in a file", async ({
  page,
  request,
}, info) => {
  await page.goto(reportPath(info));
  await expect(
    page
      .getByText(`${label(info)} · Google Ads`, { exact: true })
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  const weeks = page.getByRole("region", { name: "Week by week" });
  await expect(
    weeks.getByRole("columnheader", { name: `${label(info)} · Google Ads` }),
  ).toBeVisible();

  const csv = await request.get(
    `${reportPath(info)}/csv?${new URLSearchParams({ module: "weeks", tab: "paid" })}`,
  );
  expect(csv.ok()).toBe(true);
  const [head] = (await csv.text()).replace(/^\uFEFF/, "").split("\r\n");
  expect(head).toContain(`${label(info)} (Google Ads),Spend (Google Ads)`);
});

for (const theme of ["light", "dark"] as const) {
  test(`a report with a custom metric is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(reportPath(info));
    await expect(
      page
        .getByText(`${label(info)} · Google Ads`, { exact: true })
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `custom-metrics-report-${theme}`);
  });
}

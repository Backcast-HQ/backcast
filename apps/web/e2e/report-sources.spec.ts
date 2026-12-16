import { randomUUID } from "node:crypto";
import { expect, test, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// A report reading sources and a team's custom metric across them (ADR 0042, 0045). Each
// Playwright project puts in its own custom metric (keyed e2ereport_<project>_…, a prefix no other
// spec clears) and its own report, and takes both out after, so phone and desktop never read each
// other's.
const REPORTS = {
  phone: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0421",
  desktop: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0423",
} as const;
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const metricKey = (info: TestInfo) => `e2ereport_${project(info)}_ad_spend`;
const label = (info: TestInfo) => `E2E report-sources ${project(info)} ad spend`;
const reportPath = (info: TestInfo) =>
  `/w/demo/b/${DEMO_BRAND_ID}/reports/${REPORTS[project(info)]}`;

const definition = (info: TestInfo) => {
  const metrics = [`metric.${metricKey(info)}`, "spend@google-ads", "spend@meta-ads"];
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
          { id: "numbers", type: "kpis", title: "Ad spend", metrics },
          {
            id: "weeks",
            type: "table",
            title: "Week by week",
            rows: { period: "week" },
            metrics,
            totals: true,
          },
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
  const adds = {
    kind: "calculated",
    op: "add",
    left: { kind: "metric", key: "spend@google-ads" },
    right: { kind: "metric", key: "spend@meta-ads" },
  };
  await inDemo(async (c) => {
    await c.query(
      `insert into custom_metrics (workspace_id, id, brand_id, key, source, label, unit, direction, definition)
       values ($1, $2, $3, $4, null, $5, 'currency', 'neutral', $6)`,
      [DEMO_WORKSPACE_ID, randomUUID(), DEMO_BRAND_ID, metricKey(info), label(info), adds],
    );
    await c.query(
      `insert into reports (workspace_id, id, brand_id, name, definition)
       values ($1, $2, $3, 'E2E sources', $4::jsonb)`,
      [DEMO_WORKSPACE_ID, REPORTS[project(info)], DEMO_BRAND_ID, JSON.stringify(definition(info))],
    );
  });
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

test("each number says its source, and a custom metric across sources is one number", async ({
  page,
  request,
}, info) => {
  await page.goto(reportPath(info));
  // The key numbers: each source's spend by name, and the team's metric by its own name.
  await expect(
    page.getByText("Spend · Google Ads", { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText("Spend · Meta Ads", { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(label(info), { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  // No blend mark, and no parts.
  await expect(page.getByText("Blend", { exact: true })).toHaveCount(0);
  await expect(page.getByText(`Parts of ${label(info)}`)).toHaveCount(0);
  const weeks = page.getByRole("region", { name: "Week by week" });
  await expect(weeks.getByRole("columnheader", { name: label(info), exact: true })).toBeVisible();

  // The file names each source in its column, and the team's metric by its name.
  const csv = await request.get(
    `${reportPath(info)}/csv?${new URLSearchParams({ module: "weeks", tab: "paid" })}`,
  );
  expect(csv.ok()).toBe(true);
  const [head] = (await csv.text()).replace(/^\uFEFF/, "").split("\r\n");
  expect(head).toBe(
    `From,To,${label(info)},Spend (Google Ads),Spend (Meta Ads),` +
      `${label(info)} (compared),Spend (Google Ads) (compared),Spend (Meta Ads) (compared)`,
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`sources and a custom metric across them are accessible in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(reportPath(info));
    await expect(
      page.getByText(label(info), { exact: true }).filter({ visible: true }).first(),
    ).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-sources-${theme}`);
  });
}

test("the builder lists metrics by source, then the team's custom metrics", async ({
  page,
}, info) => {
  await page.goto(`${reportPath(info)}/edit`);
  await page.getByRole("button", { name: "Edit Ad spend", exact: true }).click();
  const form = page.getByRole("form", { name: "Key numbers settings" });
  const picker = form.getByLabel("Metric to add");
  await expect(picker.locator("optgroup[label='Google Ads'] option").first()).toHaveText(
    / · Google Ads$/,
  );
  await expect(
    form.getByRole("list", { name: "Metrics picked" }).getByText(label(info), { exact: true }),
  ).toBeVisible();
  await expectAccessible(page);
  // Taken off the module, it's offered again, under Custom metrics, after every source.
  await form.getByRole("button", { name: `Remove ${label(info)}` }).click();
  await expect(
    picker.locator("optgroup[label='Custom metrics'] option", { hasText: label(info) }),
  ).toHaveText(label(info));
});

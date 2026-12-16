import { randomUUID } from "node:crypto";
import { expect, test, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// A target on a team's custom metric (ADR 0044), behind BACKCAST_CUSTOM_METRICS and
// BACKCAST_SOURCED_METRICS, which the Playwright config turns on. Each Playwright project puts in an
// engagement over the demo's November and a custom metric of its own (keyed e2emtarget_<project>_…,
// a prefix no other spec clears) with a target on it, and takes both out after.
const ENGAGEMENTS = {
  phone: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0771",
  desktop: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0772",
} as const;
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const metricKey = (info: TestInfo) => `e2emtarget_${project(info)}_brand_spend`;
const label = (info: TestInfo) => `E2E metric target ${project(info)} spend`;
const page_ = (info: TestInfo) =>
  `/w/demo/b/${DEMO_BRAND_ID}/engagements/${ENGAGEMENTS[project(info)]}`;

async function removeOwn(info: TestInfo) {
  await inDemo(async (c) => {
    await c.query("delete from engagements where workspace_id = $1 and id = $2", [
      DEMO_WORKSPACE_ID,
      ENGAGEMENTS[project(info)],
    ]);
    await c.query("delete from custom_metrics where key = $1", [metricKey(info)]);
  });
}

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info);
  const engagement = ENGAGEMENTS[project(info)];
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
      `insert into engagements (workspace_id, id, brand_id, name, starts_on, ends_on)
       values ($1, $2, $3, $4, '2026-11-01', '2026-11-30')`,
      [DEMO_WORKSPACE_ID, engagement, DEMO_BRAND_ID, `E2E custom metric (${project(info)})`],
    );
    const id = randomUUID();
    await c.query(
      `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period, reads)
       values ($1, $2, $3, $4, $5, 'stay_below', 'month', 'brand')`,
      [DEMO_WORKSPACE_ID, id, DEMO_BRAND_ID, engagement, `metric.${metricKey(info)}@google-ads`],
    );
    await c.query(
      `insert into target_versions (workspace_id, target_id, valid_from, value)
       values ($1, $2, '2026-11-01', '900000')`,
      [DEMO_WORKSPACE_ID, id],
    );
  });
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

for (const theme of ["light", "dark"] as const) {
  test(`a target on a custom metric names it with its source, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(page_(info));
    const targets = page.getByRole("list", { name: "Targets" });
    const own = targets.getByRole("listitem").filter({ hasText: `${label(info)} from Google Ads` });
    await expect(own).toContainText(
      `Stay below $900,000 ${label(info)} from Google Ads each month`,
    );
    // Measured as any metric is, against its value over November.
    await expect(own).toContainText(/\$[\d,.]+ of \$900,000, Nov 1\s–\s30\./);
    await expectAccessible(page);
    await screenshot(page, info, `custom-metrics-target-${theme}`);
  });
}

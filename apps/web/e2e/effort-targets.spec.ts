import { randomUUID } from "node:crypto";
import { expect, test, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, toast, useTheme } from "./support.ts";

// Targets on an engagement's efforts (ADR 0042, items 60 to 65). Each Playwright project puts in an
// engagement over the demo's November with one effort of its own, and lends that effort the links
// of two demo campaigns, a Google Ads one and a Meta Ads one (a different pair per project, so
// phone and desktop never read each other's). The demo's own efforts stay where they are, unassigned,
// as e2e/efforts.spec.ts expects; only their campaigns move, and go back after. Its targets: spend
// across both platforms, Meta's spend alone, and Shopify's gross sales, which no campaign owns.
const FIXTURES = {
  phone: {
    engagement: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0741",
    effort: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0751",
    campaigns: ["g-103", "m-201"],
  },
  desktop: {
    engagement: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0742",
    effort: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0752",
    campaigns: ["g-102", "m-202"],
  },
} as const;
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const page_ = (info: TestInfo) =>
  `/w/demo/b/${DEMO_BRAND_ID}/engagements/${FIXTURES[project(info)].engagement}`;

async function removeOwn(info: TestInfo) {
  const { engagement, effort } = FIXTURES[project(info)];
  await inDemo(async (c) => {
    // Each campaign goes back to the demo effort named after it, as discovery made it.
    await c.query(
      `update effort_links l set effort_id = e.id
         from wh.ad_campaigns a, efforts e
        where l.workspace_id = $1 and l.effort_id = $2
          and a.workspace_id = l.workspace_id and a.connection_id = l.connection_id
          and a.campaign_id = l.external_id
          and e.workspace_id = l.workspace_id and e.brand_id = l.brand_id
          and e.name = a.name and e.id <> $2`,
      [DEMO_WORKSPACE_ID, effort],
    );
    await c.query("delete from efforts where workspace_id = $1 and id = $2", [
      DEMO_WORKSPACE_ID,
      effort,
    ]);
    await c.query("delete from engagements where workspace_id = $1 and id = $2", [
      DEMO_WORKSPACE_ID,
      engagement,
    ]);
  });
}

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info);
  const { engagement, effort, campaigns } = FIXTURES[project(info)];
  await inDemo(async (c) => {
    await c.query(
      `insert into engagements (workspace_id, id, brand_id, name, starts_on, ends_on)
       values ($1, $2, $3, $4, '2026-11-01', '2026-11-30')`,
      [DEMO_WORKSPACE_ID, engagement, DEMO_BRAND_ID, `E2E efforts (${project(info)})`],
    );
    await c.query(
      `insert into efforts (workspace_id, id, brand_id, engagement_id, name, channel, origin, merged)
       values ($1, $2, $3, $4, $5, 'paid_social', 'manual', true)`,
      [DEMO_WORKSPACE_ID, effort, DEMO_BRAND_ID, engagement, `E2E launch (${project(info)})`],
    );
    await c.query(
      `update effort_links set effort_id = $2
        where workspace_id = $1 and object_type = 'ad_campaign' and external_id = any($3)`,
      [DEMO_WORKSPACE_ID, effort, campaigns],
    );
    for (const [metric, value] of [
      ["spend", "40000"],
      ["spend@meta-ads", "20000"],
      ["gross_sales", "100000"],
    ] as const) {
      const id = randomUUID();
      await c.query(
        `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period, reads)
         values ($1, $2, $3, $4, $5, 'stay_below', 'month', 'efforts')`,
        [DEMO_WORKSPACE_ID, id, DEMO_BRAND_ID, engagement, metric],
      );
      await c.query(
        `insert into target_versions (workspace_id, target_id, valid_from, value)
         values ($1, $2, '2026-11-01', $3)`,
        [DEMO_WORKSPACE_ID, id, value],
      );
    }
  });
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

for (const theme of ["light", "dark"] as const) {
  test(`efforts across platforms are their blend, with each platform's part, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(page_(info));
    const targets = page.getByRole("list", { name: "Targets" });
    const across = targets.getByRole("listitem").filter({ hasText: "Stay below $40,000 spend" });
    await expect(across.getByText("Blend", { exact: true })).toBeVisible();
    await expect(across.getByText("Its efforts only")).toBeVisible();
    await expect(across).toContainText(/\$[\d,.]+ (of|against) \$40,000/);
    await expect(across).toContainText(/Parts: Spend · Google Ads \$[\d,.]+, Spend · Meta Ads \$/);

    const meta = targets.getByRole("listitem").filter({ hasText: "spend from Meta Ads" });
    await expect(meta).toContainText(/\$[\d,.]+ (of|against) \$20,000/);
    await expect(meta.getByText("Blend", { exact: true })).toHaveCount(0);

    const store = targets.getByRole("listitem").filter({ hasText: "gross sales" });
    await expect(store).toContainText("Efforts count only what their own campaigns");
    await expectAccessible(page);
    await screenshot(page, info, `targets-efforts-${theme}`);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`a target on the efforts offers only what their campaigns report, and says why, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(page_(info));
    await page.getByText("Add a target").click();
    const metric = page.locator("#new-target-metric");
    // Counting the whole brand, Shopify's numbers are there.
    await expect(metric.locator('option[value="gross_sales@shopify"]')).toHaveCount(1);
    await page.getByLabel("Only this engagement's efforts").check();
    await expect(metric.locator('option[value="gross_sales@shopify"]')).toHaveCount(0);
    await expect(metric.locator('option[value="sessions@ga4"]')).toHaveCount(0);
    await expect(page.locator("#new-target-metric-help")).toContainText(
      "Store-wide numbers such as Shopify's net sales",
    );
    await expect(
      metric.locator(
        `optgroup[label="Across the efforts' platforms, with each one's part"] option`,
        {
          hasText: /^Spend$/,
        },
      ),
    ).toHaveCount(1);
    await expectAccessible(page);
    await screenshot(page, info, `targets-efforts-form-${theme}`);
    await metric.selectOption("clicks");
    await page.locator("#new-target-value").fill("5,000");
    await page.locator("#new-target-from").fill("2026-11-01");
    await page.getByRole("button", { name: "Add target" }).click();
    await expect(toast(page)).toHaveText("Target added.");
    const added = page
      .getByRole("list", { name: "Targets" })
      .getByRole("listitem")
      .filter({ hasText: "Reach 5,000 clicks each month" });
    await expect(added.getByText("Its efforts only")).toBeVisible();
    await expect(added).toContainText(/Parts: Clicks · Google Ads [\d,.]+, Clicks · Meta Ads/);
  });
}

import { randomUUID } from "node:crypto";
import { expect, test, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, toast, useTheme } from "./support.ts";

// Targets on one source or a team's blend (ADR 0042, step 7), behind BACKCAST_SOURCED_METRICS,
// which the Playwright config turns on. Each Playwright project puts in an engagement over the
// demo's November and a blend of its own (keyed e2etarget_<project>_…, which the specs that clear
// e2e_blends_<project>_… never touch), with a target on Meta's spend,
// one on the blend and one still on bare cost per lead, which divides Google's and Meta's spend by
// GA4's leads and so isn't measured. (Not bare spend: accepting a total ad spend offer, as other
// specs do on the demo brand, points every waiting spend target at the blend.) Both are taken out
// after, so phone and desktop never read each other's.
const ENGAGEMENTS = {
  phone: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0731",
  desktop: "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0732",
} as const;
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const blendKey = (info: TestInfo) => `e2etarget_${project(info)}_spend`;
const label = (info: TestInfo) => `E2E target-sources ${project(info)} ad spend`;
const page_ = (info: TestInfo) =>
  `/w/demo/b/${DEMO_BRAND_ID}/engagements/${ENGAGEMENTS[project(info)]}`;

async function removeOwn(info: TestInfo) {
  await inDemo(async (c) => {
    await c.query("delete from engagements where workspace_id = $1 and id = $2", [
      DEMO_WORKSPACE_ID,
      ENGAGEMENTS[project(info)],
    ]);
    await c.query("delete from blends where key = $1", [blendKey(info)]);
  });
}

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info);
  const engagement = ENGAGEMENTS[project(info)];
  await inDemo(async (c) => {
    await c.query(
      `insert into blends (workspace_id, id, brand_id, key, label, direction, definition)
       values ($1, $2, $3, $4, $5, 'neutral', $6)`,
      [
        DEMO_WORKSPACE_ID,
        randomUUID(),
        DEMO_BRAND_ID,
        blendKey(info),
        label(info),
        { kind: "sum", parts: ["spend@google-ads", "spend@meta-ads"] },
      ],
    );
    await c.query(
      `insert into engagements (workspace_id, id, brand_id, name, starts_on, ends_on)
       values ($1, $2, $3, $4, '2026-11-01', '2026-11-30')`,
      [DEMO_WORKSPACE_ID, engagement, DEMO_BRAND_ID, `E2E sources (${project(info)})`],
    );
    for (const [metric, value] of [
      ["spend@meta-ads", "900000"],
      [`blend.${blendKey(info)}`, "2000000"],
      ["cost_per_lead", "50"],
    ] as const) {
      const id = randomUUID();
      await c.query(
        `insert into targets (workspace_id, id, brand_id, engagement_id, metric_key, rule, period, reads)
         values ($1, $2, $3, $4, $5, 'stay_below', 'month', 'brand')`,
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
  test(`a target says its source, a blend's its parts, and a bare total waits, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(page_(info));
    const targets = page.getByRole("list", { name: "Targets" });
    const meta = targets.getByRole("listitem").filter({ hasText: "spend from Meta Ads" });
    await expect(meta).toContainText(/Stay below \$900,000 spend from Meta Ads each month/);
    await expect(meta).toContainText(/\$[\d,.]+ of \$900,000, Nov 1\s–\s30\./);

    const blend = targets.getByRole("listitem").filter({ hasText: label(info) });
    await expect(blend.getByText("Blend", { exact: true })).toBeVisible();
    await expect(blend).toContainText(/Parts: Spend · Google Ads \$[\d,.]+, Spend · Meta Ads \$/);

    const bare = targets.getByRole("listitem").filter({ hasText: "Stay below $50 cost per lead" });
    await expect(bare).toContainText(
      "This read Google Analytics 4, Google Ads, and Meta Ads added together. Backcast doesn't add sources on its own",
    );
    await expectAccessible(page);
    await screenshot(page, info, `targets-sources-${theme}`);
  });
}

test("a new target picks a metric with its source or a blend, never a bare total", async ({
  page,
}, info) => {
  await page.goto(page_(info));
  await page.getByText("Add a target").click();
  const metric = page.locator("#new-target-metric");
  await expect(metric.locator('option[value="spend"]')).toHaveCount(0);
  await expect(
    metric.locator('optgroup[label="Blends"] option', { hasText: label(info) }),
  ).toHaveCount(1);
  await metric.selectOption(`blend.${blendKey(info)}`);
  await page.locator("#new-target-period").selectOption("quarter");
  await page.locator("#new-target-value").fill("5,000,000");
  await page.locator("#new-target-from").fill("2026-11-01");
  await page.getByRole("button", { name: "Add target" }).click();
  await expect(toast(page)).toHaveText("Target added.");
  const added = page
    .getByRole("list", { name: "Targets" })
    .getByRole("listitem")
    .filter({ hasText: `Reach $5,000,000 ${label(info)} each quarter` });
  await expect(added.getByText("Blend", { exact: true })).toBeVisible();
});

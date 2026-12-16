import { randomUUID } from "node:crypto";
import { expect, test, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The move to sources (ADR 0042, Migration), behind BACKCAST_SOURCED_METRICS, which the Playwright
// config turns on. Each project gives the demo brand what the job leaves behind for a report that
// read spend from Google Ads and Meta Ads added together: the report, published by Backcast, with
// both sources side by side and its notice, and the blend offered with the old total beside it.
// Keyed e2emig_<project>_…, this spec's own prefix, so specs in parallel never clear each other's.
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const prefix = (info: TestInfo) => `e2emig_${project(info)}_`;
const reportName = (info: TestInfo) => `E2E moved to sources (${project(info)})`;
const offerLabel = (info: TestInfo) => `E2E migration ${project(info)} spend, both platforms`;

const removeOwn = (info: TestInfo) =>
  inDemo(async (c) => {
    await c.query("delete from blend_offers where starts_with(key, $1)", [prefix(info)]);
    await c.query("delete from reports where workspace_id = $1 and name = $2", [
      DEMO_WORKSPACE_ID,
      reportName(info),
    ]);
  });

let reportId = "";

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info);
  const key = `${prefix(info)}spend`;
  const parts = ["spend@google-ads", "spend@meta-ads"];
  const definition = {
    version: 1,
    controls: [
      { id: "range", type: "date_range", default: "last_month", interactive: true },
      { id: "compare", type: "compare", default: "previous_period", interactive: true },
    ],
    tabs: [
      {
        id: "t",
        name: "Paid media",
        modules: [
          {
            id: "k",
            type: "kpis",
            title: "Spend",
            metrics: parts,
            offered_blends: [{ blend: key, metric: "spend", parts, module: "k" }],
          },
        ],
      },
    ],
  };
  reportId = randomUUID();
  await inDemo(async (c) => {
    await c.query(
      `insert into reports (workspace_id, id, brand_id, name, definition, published_version)
       values ($1, $2, $3, $4, $5, 1)`,
      [DEMO_WORKSPACE_ID, reportId, DEMO_BRAND_ID, reportName(info), definition],
    );
    await c.query(
      `insert into report_versions (workspace_id, id, report_id, version, name, definition, by_backcast)
       values ($1, gen_random_uuid(), $2, 1, $3, $4, true)`,
      [DEMO_WORKSPACE_ID, reportId, reportName(info), definition],
    );
    await c.query(
      `insert into blend_offers (workspace_id, id, brand_id, origin, key, blend, replaces, previous)
       values ($1, gen_random_uuid(), $2, 'migration', $3, $4, $5, $6)`,
      [
        DEMO_WORKSPACE_ID,
        DEMO_BRAND_ID,
        key,
        { key, label: offerLabel(info), direction: "neutral", definition: { kind: "sum", parts } },
        { metric: "spend", revenue_scope: "whole_store" },
        { from: "2026-11-01", to: "2026-11-30", value: "43967.25", currency: "USD" },
      ],
    );
  });
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

for (const theme of ["light", "dark"] as const) {
  test(`a moved report shows its sources side by side and why, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/reports/${reportId}`);
    await expect(page.getByText("Spend · Google Ads").first()).toBeVisible();
    await expect(page.getByText("Spend · Meta Ads").first()).toBeVisible();
    const notice = page.getByText(
      "This was Google Ads and Meta Ads spend added together. Backcast doesn't add sources on its own.",
      { exact: false },
    );
    await expect(notice).toBeVisible();
    await notice.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `source-migration-report-${theme}`, { fullPage: false });
  });

  test(`the blend offered in its place shows the old total, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/fields#blends`);
    const offer = page.getByRole("listitem", { name: offerLabel(info) }).first();
    await expect(
      offer.getByText("Before metrics by source, Backcast showed spend as", { exact: false }),
    ).toBeVisible();
    await expect(offer.getByText("$43,967")).toBeVisible();
    await offer.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `source-migration-offer-${theme}`, { fullPage: false });
  });
}

test("accepting the blend puts it where the sources were, as the member's change", async ({
  page,
}, info) => {
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/fields#blends`);
  const offer = page.getByRole("listitem", { name: offerLabel(info) }).first();
  // A click before the page has hydrated does nothing on `next dev`: click until it's gone.
  await expect(async () => {
    if ((await offer.count()) > 0) {
      await offer
        .getByRole("button", { name: `Accept ${offerLabel(info)}` })
        .click({ timeout: 2_000 });
    }
    await expect(offer).toHaveCount(0, { timeout: 3_000 });
  }).toPass({ timeout: 40_000 });
  let metrics: unknown = null;
  await inDemo(async (c) => {
    const { rows } = await c.query<{ metrics: unknown }>(
      `select v.definition -> 'tabs' -> 0 -> 'modules' -> 0 -> 'metrics' as metrics
       from reports r join report_versions v on v.report_id = r.id and v.version = r.published_version
       where r.id = $1`,
      [reportId],
    );
    metrics = rows[0]?.metrics;
  });
  expect(metrics).toEqual([`blend.${prefix(info)}spend`]);
  await inDemo((c) =>
    c.query("delete from blends where starts_with(key, $1)", [prefix(info)]).then(() => undefined),
  );
});

import { randomUUID } from "node:crypto";
import { expect, test, type TestInfo } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot, useTheme } from "./support.ts";

// A report made from a template saved before metrics by source (ADR 0042, Amended at build item
// 59), behind BACKCAST_SOURCED_METRICS, which the Playwright config turns on: its bare keys are
// moved to the demo brand's sources as the report is made, as Backcast. The template reads
// metrics one source answers (revenue from Shopify, sessions from GA4), so no blend is offered and
// no other spec's offers change. Each project saves its own template and report, by name.
const project = (info: TestInfo) => (info.project.name === "phone" ? "phone" : "desktop");
const templateName = (info: TestInfo) => `E2E bare template (${project(info)})`;
const reportName = (info: TestInfo) => `E2E from a bare template (${project(info)})`;

const removeOwn = (info: TestInfo) =>
  inDemo(async (c) => {
    await c.query("delete from reports where workspace_id = $1 and name = $2", [
      DEMO_WORKSPACE_ID,
      reportName(info),
    ]);
    await c.query("delete from report_templates where workspace_id = $1 and name = $2", [
      DEMO_WORKSPACE_ID,
      templateName(info),
    ]);
  });

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info);
  const definition = {
    version: 1,
    controls: [
      { id: "range", type: "date_range", default: "last_month", interactive: true },
      { id: "compare", type: "compare", default: "previous_period", interactive: true },
    ],
    tabs: [
      {
        id: "t",
        name: "Store",
        modules: [{ id: "k", type: "kpis", title: "Store", metrics: ["revenue", "sessions"] }],
      },
    ],
  };
  await inDemo((c) =>
    c
      .query(
        `insert into report_templates (workspace_id, id, kind, name, purpose, definition)
         values ($1, $2, 'report', $3, '', $4)`,
        [DEMO_WORKSPACE_ID, randomUUID(), templateName(info), definition],
      )
      .then(() => undefined),
  );
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info);
});

for (const theme of ["light", "dark"] as const) {
  test(`a report from an old template names its sources, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/reports`);
    const dialog = page.getByRole("dialog", { name: "New report" });
    await clickUntilShown(page.getByRole("button", { name: "New report" }), dialog);
    await dialog.getByLabel("Name", { exact: true }).fill(reportName(info));
    await dialog.getByRole("button", { name: templateName(info), exact: true }).click();
    await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}\/edit$/);
    await expect(page.getByText("Revenue · Shopify").first()).toBeVisible();
    await expect(page.getByText("Sessions · Google Analytics 4").first()).toBeVisible();
    let history: { by_backcast: boolean }[] = [];
    await inDemo(async (c) => {
      const { rows } = await c.query<{ by_backcast: boolean }>(
        `select v.by_backcast from report_versions v join reports r on r.id = v.report_id
         where r.workspace_id = $1 and r.name = $2 order by v.saved_at desc`,
        [DEMO_WORKSPACE_ID, reportName(info)],
      );
      history = rows;
    });
    // The member made it; Backcast moved it to sources.
    expect(history.map((h) => h.by_backcast)).toEqual([true, false]);
    await expectAccessible(page);
    await screenshot(page, info, `template-sources-${theme}`, { fullPage: false });
  });
}

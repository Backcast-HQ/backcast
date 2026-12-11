import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// A saved report on the demo brand holding the newer module types, written straight to the table.
// Specs only read it, so the phone and desktop runs share it. Its id and name are the spec's own.
const REPORT_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0302";
const NAME = "E2E module types";
const REPORT = `/w/demo/b/${DEMO_BRAND_ID}/reports/${REPORT_ID}`;

const definition = {
  version: 1,
  controls: [
    { id: "dates", type: "date_range", default: "last_month", interactive: true },
    { id: "vs", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [
    {
      id: "charts",
      name: "Charts",
      modules: [
        {
          id: "spend-roas",
          type: "chart",
          chart: "combo",
          title: "Spend and ROAS",
          metrics: ["spend", "roas"],
          lines: ["roas"],
        },
      ],
    },
  ],
};

test.beforeAll(async () => {
  await inDemo(async (client) => {
    await client.query(
      `insert into reports (workspace_id, id, brand_id, name, definition)
       values ($1, $2, $3, $4, $5::jsonb)
       on conflict (workspace_id, id) do update set name = excluded.name, definition = excluded.definition`,
      [DEMO_WORKSPACE_ID, REPORT_ID, DEMO_BRAND_ID, NAME, JSON.stringify(definition)],
    );
  });
});

test("a combo draws spend as bars and ROAS as a line, on two axes", async ({ page }) => {
  await page.goto(REPORT);
  const chart = page.getByRole("img", { name: "Spend and ROAS: Spend as bars, ROAS as a line." });
  await expect(chart.locator("svg")).toBeVisible();
  const legend = page.getByRole("list", { name: "Legend" });
  await expect(legend.getByText("Spend", { exact: true })).toBeVisible();
  await expect(legend.getByText("(right axis)")).toBeVisible();
  // The lines' compared days are keyed too.
  await expect(legend.getByText(/^Lines, /)).toBeVisible();
  // Both axes are named by what they measure.
  await expect(chart.locator("svg text", { hasText: "ROAS" }).first()).toBeAttached();
  await page.getByText("Show as a table").click();
  const table = page.getByRole("region", { name: "Spend and ROAS, as a table" });
  await expect(table.getByRole("columnheader", { name: "ROAS" })).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the module types are accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(REPORT);
    await expect(page.getByRole("img", { name: /^Spend and ROAS/ }).locator("svg")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-modules-charts-${theme}`);
  });
}

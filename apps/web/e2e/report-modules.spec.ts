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
  const chart = page.getByRole("img", {
    name: "Spend and ROAS: Spend as bars, Return on ad spend as a line.",
  });
  await expect(chart.locator("svg")).toBeVisible();
  const legend = page.getByRole("list", { name: "Legend" }).getByRole("listitem");
  await expect(legend.nth(0)).toHaveText("Spend");
  // The second unit is on the right axis; the lines' compared days are keyed too.
  await expect(legend.nth(1)).toHaveText("Return on ad spend (right axis)");
  await expect(legend.nth(2)).toHaveText("Oct 1 – 31, 2026");
  // Both axes are named by what they measure, and each tick says its unit.
  await expect(chart.locator("svg text", { hasText: "Return on ad spend" }).first()).toBeAttached();
  await expect(chart.locator("svg text", { hasText: "×" }).first()).toBeAttached();
  await page.getByText("Show as a table").click();
  const table = page.getByRole("region", { name: "Spend and ROAS, as a table" });
  await expect(table.getByRole("columnheader", { name: "Return on ad spend" })).toBeVisible();
});

test("the editor picks a combo's lines, and refuses a third unit", async ({ page }, info) => {
  await page.goto(`${REPORT}/edit`);
  await page.getByRole("button", { name: "Edit Spend and ROAS" }).click();
  const form = page.getByRole("dialog", { name: "Edit chart" });
  await expect(form.getByLabel("Chart", { exact: true })).toHaveValue("combo");
  const lines = form.getByRole("group", { name: "Drawn as lines" });
  // None ticked: the last metric is the line. Ticking one keeps the other as bars.
  await expect(lines.getByLabel("Return on ad spend")).not.toBeChecked();
  await lines.getByLabel("Return on ad spend").check();
  await expect(lines.getByLabel("Spend", { exact: true })).toBeDisabled();
  await lines.scrollIntoViewIfNeeded();
  await expectAccessible(page);
  await screenshot(page, info, "report-combo-editor", { fullPage: false });
  await form.getByLabel("Metric to add").selectOption({ label: "Clicks" });
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await form.getByRole("button", { name: "Done" }).click();
  await expect(form.getByRole("alert")).toContainText("at most two units");
  await form.getByRole("button", { name: "Cancel" }).click();
});

for (const theme of ["light", "dark"] as const) {
  test(`the module types are accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(REPORT);
    await expect(page.getByRole("img", { name: /^Spend and ROAS/ }).locator("svg")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-combo-${theme}`);
  });
}

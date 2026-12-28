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
          metrics: ["spend@meta-ads", "ctr@meta-ads"],
        },
      ],
    },
    {
      id: "numbers",
      name: "Numbers",
      modules: [
        {
          id: "revenue-card",
          type: "scorecard",
          metrics: ["revenue@shopify"],
          spark: true,
          targets: true,
          width: "third",
        },
        { id: "orders-card", type: "scorecard", metrics: ["orders@shopify"], width: "third" },
        {
          id: "roas-card",
          type: "scorecard",
          title: "Paid return",
          subtitle: "All ad platforms",
          metrics: ["roas@meta-ads"],
          width: "third",
        },
      ],
    },
    {
      id: "shares",
      name: "Shares",
      modules: [
        {
          id: "reach-bars",
          type: "chart",
          chart: "bar",
          title: "Clicks and impressions by platform",
          metrics: ["clicks@meta-ads", "impressions@meta-ads"],
          breakdown: "platform",
          stacked: true,
        },
        {
          id: "spend-columns",
          type: "chart",
          chart: "bar",
          title: "Spend by platform",
          metrics: ["spend@meta-ads"],
          breakdown: "platform",
          vertical: true,
          width: "half",
        },
        {
          id: "spend-pie",
          type: "chart",
          chart: "pie",
          title: "Share of spend",
          metrics: ["spend@meta-ads"],
          breakdown: "platform",
          width: "half",
        },
      ],
    },
    {
      id: "tables",
      name: "Tables",
      modules: [
        {
          id: "platform-table",
          type: "table",
          title: "Paid by platform",
          rows: { breakdown: "platform" },
          metrics: ["spend@meta-ads", "clicks@meta-ads", "ctr@meta-ads"],
          totals: true,
          shading: true,
          change_columns: true,
          change_as: "difference",
          sort: { by: "clicks@meta-ads", direction: "desc" },
          labels: { label: "Channel", "spend@meta-ads": "Cost" },
          number_style: { "clicks@meta-ads": "compact" },
          decimals: { "spend@meta-ads": 2 },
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
    name: "Spend and ROAS: Spend · Meta Ads as bars, Click-through rate · Meta Ads as a line.",
  });
  await expect(chart.locator("svg")).toBeVisible();
  const legend = page.getByRole("list", { name: "Legend" }).getByRole("listitem");
  await expect(legend.nth(0)).toHaveText("Spend · Meta Ads");
  // The second unit is on the right axis; the lines' compared days are keyed too.
  await expect(legend.nth(1)).toHaveText("Click-through rate · Meta Ads (right axis)");
  await expect(legend.nth(2)).toHaveText("Oct 1 – 31, 2026");
  // Both axes are named by what they measure, and each tick says its unit.
  await expect(chart.locator("svg text", { hasText: "Click-through rate" }).first()).toBeAttached();
  await expect(chart.locator("svg text", { hasText: "%" }).first()).toBeAttached();
  await page.getByText("Show as a table").click();
  const table = page.getByRole("region", { name: "Spend and ROAS, as a table" });
  await expect(
    table.getByRole("columnheader", { name: "Click-through rate · Meta Ads", exact: true }),
  ).toBeVisible();
  // The line's compared days are on the chart, so they're in the table; the bars' aren't drawn.
  await expect(
    table.getByRole("columnheader", { name: "Click-through rate · Meta Ads, Oct 1 – 31, 2026" }),
  ).toBeVisible();
  await expect(table.getByRole("columnheader", { name: /^Spend/ })).toHaveCount(1);
});

test("the editor picks a combo's lines, and refuses a third unit", async ({ page }, info) => {
  await page.goto(`${REPORT}/edit`);
  await page.getByRole("button", { name: "Edit Spend and ROAS" }).click();
  const form = page.getByRole("form", { name: "Chart settings" });
  await expect(form.getByLabel("Chart", { exact: true })).toHaveValue("combo");
  const lines = form.getByRole("group", { name: "Drawn as lines" });
  // None ticked: the last metric is the line. Ticking one keeps the other as bars.
  await expect(lines.getByLabel("Click-through rate")).not.toBeChecked();
  await lines.getByLabel("Click-through rate").check();
  await expect(lines.getByLabel("Spend · Meta Ads", { exact: true })).toBeDisabled();
  await lines.scrollIntoViewIfNeeded();
  await expectAccessible(page);
  await screenshot(page, info, "report-combo-editor", { fullPage: false });
  await form.getByLabel("Metric to add").selectOption({ label: "Clicks · Meta Ads" });
  await form.getByRole("button", { name: "Add", exact: true }).click();
  // A third unit isn't put on the report: the panel says why and the chart stays as it was.
  await expect(form).toContainText("at most two units");
  await expect(
    page.getByRole("img", {
      name: /^Spend and ROAS: Spend · Meta Ads as bars, Click-through rate · Meta Ads as a line/,
    }),
  ).toBeVisible();
});

test("the panel edits a scorecard: one metric, its trend and target", async ({ page }) => {
  await page.goto(`${REPORT}/edit`);
  await page.getByRole("group", { name: "Tabs" }).getByRole("button", { name: "Numbers" }).click();
  await page.getByRole("button", { name: "Edit Revenue" }).click();
  const form = page.getByRole("form", { name: "Scorecard settings" });
  await expect(form.getByRole("group", { name: "Under the number" })).toBeVisible();
  await expect(form.getByText("1 of up to 1")).toBeVisible();
  await expect(form.getByLabel("A trend line")).toBeChecked();
});

test("a scorecard is one number on its own tile, with its trend and days", async ({ page }) => {
  await page.goto(`${REPORT}?tab=numbers`);
  const revenue = page.getByRole("region", { name: "Revenue" });
  await expect(revenue.getByText(/^\$[\d,.]+[KM]?$/).first()).toBeVisible();
  await expect(revenue.getByText(/better|worse|no change/)).toBeVisible();
  await expect(revenue.locator('svg[viewBox="0 0 100 24"]')).toBeAttached();
  await expect(revenue.getByText("Nov 1 – 30, 2026 · vs Oct 1 – 31, 2026")).toBeVisible();
  // No card around it: the tile is the module, so there's no second heading.
  await expect(revenue.getByRole("heading")).toHaveCount(0);
  // A title replaces the metric's name; the subtitle sits under the number.
  const roas = page.getByRole("region", { name: "Paid return" });
  await expect(roas.getByText("All ad platforms")).toBeVisible();
  await expect(roas.locator('svg[viewBox="0 0 100 24"]')).toHaveCount(0);
});

test("a section heading is a text module with a heading and a subtitle", async ({ page }, info) => {
  // The builder saves a draft as it goes; this test never does, so other runs read the report
  // as written. Its saves (posts to the edit page that carry `loadedAt`) are stopped and counted;
  // the canvas's previews, which only read, go through.
  let saves = 0;
  await page.route(`**${REPORT}/edit**`, (route) => {
    const req = route.request();
    if (req.method() !== "POST" || !(req.postData() ?? "").includes("loadedAt")) {
      return route.continue();
    }
    saves += 1;
    return route.abort();
  });
  await page.goto(`${REPORT}/edit`);
  // With nothing selected, the panel lists what can be added, the section heading among them.
  await page
    .getByRole("list", { name: "Module types" })
    .getByRole("button", { name: "Add Section heading" })
    .click();
  const form = page.getByRole("form", { name: "Text settings" });
  await form.getByLabel("Heading").fill("Paid search");
  await form.getByLabel("Subtitle").fill("Google Ads");
  await expectAccessible(page);
  await screenshot(page, info, "report-heading-editor", { fullPage: false });
  await page
    .getByRole("complementary", { name: "Text settings" })
    .getByRole("button", { name: "Done", exact: true })
    .click();
  await expect(form).toBeHidden();
  // The builder lists it as text, its heading as its name.
  await expect(page.getByRole("button", { name: "Edit Paid search" })).toBeVisible();
  // Its autosave was tried and stopped, so the stored report is unchanged.
  await expect.poll(() => saves).toBeGreaterThan(0);
});

test("bars by a breakdown stack two metrics, stand upright, and a pie shows shares", async ({
  page,
}, info) => {
  await page.goto(`${REPORT}?tab=shares`);
  const stacked = page.getByRole("img", {
    name: "Clicks and impressions by platform: Clicks · Meta Ads and Impressions · Meta Ads by platform, stacked, largest first.",
  });
  await expect(stacked.locator("svg")).toBeVisible();
  const columns = page.getByRole("img", {
    name: /^Spend by platform: Spend · Meta Ads by platform/,
  });
  await expect(columns.locator("svg")).toBeVisible();
  // The pie names each slice's share; the list beside it gives each value and share.
  const pie = page.getByRole("img", { name: /^Share of spend: .+ \d+%/ });
  await expect(pie.locator("svg")).toBeVisible();
  const shares = page.getByRole("list", { name: "Share of spend, shares" }).getByRole("listitem");
  await expect(shares.first()).toContainText(/\$[\d,.]+.*\d+%/);
  await page.getByText("Show as a table").first().click();
  const table = page.getByRole("region", {
    name: "Clicks and impressions by platform, as a table",
  });
  await expect(table.getByRole("columnheader", { name: "Impressions" })).toBeVisible();
  // Bars by a breakdown share one axis: the editor refuses a second unit. The refused edit never
  // reaches the report, and selecting a module saves nothing, so the report stays as written.
  await page.goto(`${REPORT}/edit`);
  await page.getByRole("group", { name: "Tabs" }).getByRole("button", { name: "Shares" }).click();
  await page
    .getByRole("button", { name: "Edit Clicks and impressions by platform", exact: true })
    .click();
  const form = page.getByRole("form", { name: "Chart settings" });
  await expect(form.getByLabel(/^Stacked/)).toBeChecked();
  await form.getByRole("group", { name: "Bars" }).scrollIntoViewIfNeeded();
  await expectAccessible(page);
  await screenshot(page, info, "report-bars-editor", { fullPage: false });
  await form.getByLabel("Metric to add").selectOption({ label: "Spend · Meta Ads" });
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await expect(form).toContainText("in one unit");
});

test("a table shades its cells, names its columns and puts the change beside each", async ({
  page,
}, info) => {
  await page.goto(`${REPORT}?tab=tables`);
  const table = page.getByRole("region", { name: "Paid by platform" });
  const head = table.getByRole("columnheader");
  await expect(head.nth(0)).toHaveText("Channel");
  await expect(head.nth(1)).toHaveText("Cost");
  // The change column is named for its metric, for a screen reader.
  await expect(head.nth(2)).toHaveText("Cost Change");
  await expect(head.nth(4)).toHaveText("Clicks · Meta Ads Change");
  const first = table.getByRole("row").nth(1);
  // Cost with two decimals, its change in the same unit and style, clicks short.
  await expect(first.getByRole("cell").nth(0)).toHaveText(/^\$[\d,]+\.\d\d$/);
  await expect(first.getByRole("cell").nth(1)).toHaveText(/^(up|down) \$[\d,]+\.\d\d$|^no change$/);
  await expect(first.getByRole("cell").nth(2)).toHaveText(/^[\d.]+K$/);
  await expect(first.getByRole("cell").nth(0)).toHaveAttribute("style", /--viz-1/);
  // The totals row isn't shaded.
  const total = table.getByRole("row", { name: /^Total/ });
  await expect(total.getByRole("cell").nth(0)).not.toHaveAttribute("style", /viz/);
  // The builder saves a draft as it goes; this test's edits mustn't change the report other runs
  // read, so its saves (posts that carry `loadedAt`) are stopped. Previews, which only read, go on.
  await page.route(`**${REPORT}/edit**`, (route) => {
    const req = route.request();
    if (req.method() === "POST" && (req.postData() ?? "").includes("loadedAt")) {
      return route.abort();
    }
    return route.continue();
  });
  await page.goto(`${REPORT}/edit`);
  await page.getByRole("group", { name: "Tabs" }).getByRole("button", { name: "Tables" }).click();
  await page.getByRole("button", { name: "Edit Paid by platform", exact: true }).click();
  const form = page.getByRole("form", { name: "Table settings" });
  await expect(form.getByLabel("Shade each metric's cells by value")).toBeChecked();
  await expect(form.getByLabel("Change as")).toHaveValue("difference");
  await form.getByText("Column names and numbers").click();
  await expect(form.getByLabel("Name for Platform")).toHaveValue("Channel");
  await form.getByLabel("Sort by").scrollIntoViewIfNeeded();
  await expectAccessible(page);
  await screenshot(page, info, "report-table-editor", { fullPage: false });
  // Sorting by the first column reads A to Z.
  await form.getByLabel("Sort by").selectOption({ label: "Channel" });
  await expect(form.getByLabel("Order")).toHaveValue("asc");
  await expect(form.getByLabel("Order").locator("option:checked")).toHaveText("A to Z");
  // A pivot isn't compared: turning the table into one drops its change columns, so it's a valid
  // module at once, and the canvas draws it as a pivot.
  await form.getByLabel("Columns").selectOption({ label: "A column per month" });
  await expect(form.getByLabel("Change as")).toHaveCount(0);
  await expect(form).not.toContainText("Not on the report until");
});

for (const theme of ["light", "dark"] as const) {
  test(`the module types are accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(REPORT);
    await expect(page.getByRole("img", { name: /^Spend and ROAS/ }).locator("svg")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-combo-${theme}`);
    await page.goto(`${REPORT}?tab=numbers`);
    await expect(page.getByRole("region", { name: "Revenue" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-scorecard-${theme}`);
    await page.goto(`${REPORT}?tab=shares`);
    await expect(page.getByRole("img", { name: /^Share of spend/ }).locator("svg")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-bars-pie-${theme}`);
    await page.goto(`${REPORT}?tab=tables`);
    await expect(page.getByRole("region", { name: "Paid by platform" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-table-${theme}`);
  });
}

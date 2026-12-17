import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// A saved report on the demo brand with a map of US states and one of the world (ADR 0031), written
// straight to the table. Specs only read it, so the phone and desktop runs share it. Its id and
// name are the spec's own.
const REPORT_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0303";
const NAME = "E2E maps";
const REPORT = `/w/demo/b/${DEMO_BRAND_ID}/reports/${REPORT_ID}`;

const definition = {
  version: 1,
  controls: [
    { id: "dates", type: "date_range", default: "last_month", interactive: true },
    { id: "vs", type: "compare", default: "previous_period", interactive: true },
  ],
  tabs: [
    {
      id: "maps",
      name: "Maps",
      modules: [
        {
          id: "sessions-states",
          type: "chart",
          chart: "map",
          title: "Sessions by state",
          metrics: ["sessions@ga4"],
          breakdown: "geo.region",
        },
        {
          id: "orders-world",
          type: "chart",
          chart: "map",
          title: "Orders by country",
          metrics: ["orders@shopify"],
          breakdown: "geo.country",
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

test("a map shades US states and the world, with the top places and a table", async ({ page }) => {
  await page.goto(REPORT);
  const states = page.getByRole("img", {
    name: /^Sessions by state: Sessions.* by US state\. Most: /,
  });
  await expect(states.locator("svg path").first()).toBeVisible();
  // The largest states are listed under the map, each with its number.
  const top = page.getByRole("list", { name: "Sessions by state, top US states" });
  await expect(top.getByRole("listitem")).toHaveCount(5);
  await expect(top.getByRole("listitem").first()).toContainText(/California[\s\S]*\d/);
  const world = page.getByRole("img", { name: /^Orders by country: Orders.* by country\. Most: / });
  await expect(world.locator("svg path").first()).toBeVisible();
  // Countries by name, never by code.
  await expect(page.getByRole("list", { name: "Orders by country, top countries" })).toContainText(
    "United States",
  );
  // Every place is in the table.
  await page.getByText("Show as a table").first().click();
  const table = page.getByRole("region", { name: "Sessions by state, as a table" });
  await expect(table.getByRole("columnheader", { name: "State" })).toBeVisible();
  await expect(table.getByRole("rowheader", { name: "Texas" })).toBeVisible();
});

test("the editor draws a breakdown by a place as a map, of one metric", async ({ page }, info) => {
  // The builder saves a draft as it goes; this test never does, so the other tests (and the other
  // project's run) read the maps as written. Its saves (posts to the edit page that carry
  // `loadedAt`) are stopped and counted; the canvas's previews, which only read, go through.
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
  await page.getByRole("button", { name: "Edit Sessions by state", exact: true }).click();
  const form = page.getByRole("form", { name: "Chart settings" });
  const draw = form.getByLabel("Draw as");
  await expect(draw).toHaveValue("map");
  // A map shows every place: there's no limit to set, nor bars to stack.
  await expect(form.getByLabel("Show", { exact: true })).toHaveCount(0);
  await expect(form.getByRole("group", { name: "Bars" })).toHaveCount(0);
  await expectAccessible(page);
  await screenshot(page, info, "report-map-editor", { fullPage: false });
  // A breakdown that isn't a place has no map to draw: the chart turns to bars.
  await form.getByLabel("Shows").selectOption({ label: "By platform" });
  await expect(draw).toHaveValue("bar");
  await expect(draw.getByRole("option", { name: "Map" })).toHaveCount(0);
  // Its autosave was tried and stopped, so the stored report still draws maps.
  await expect.poll(() => saves).toBeGreaterThan(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`maps are accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(REPORT);
    await expect(
      page
        .getByRole("img", { name: /^Sessions by state/ })
        .locator("svg path")
        .first(),
    ).toBeVisible();
    await expect(
      page
        .getByRole("img", { name: /^Orders by country/ })
        .locator("svg path")
        .first(),
    ).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-map-${theme}`);
  });
}

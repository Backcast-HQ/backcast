import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot, useTheme } from "./support.ts";

// The report builder. Each test makes its own report, named for the spec, the project and the run,
// so parallel phone and desktop runs never share one.
const REPORTS = `/w/demo/b/${DEMO_BRAND_ID}/reports`;
const PREFIX = "E2E builder";

// Each worker removes only its own project's: every name carries the project, so a phone run
// finishing first never deletes a report the desktop run is still editing.
// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  const mine = `${PREFIX}% ${info.project.name} %`;
  await inDemo(async (client) => {
    await client.query(`delete from reports where workspace_id = $1 and name like $2`, [
      DEMO_WORKSPACE_ID,
      mine,
    ]);
    await client.query(`delete from report_templates where workspace_id = $1 and name like $2`, [
      DEMO_WORKSPACE_ID,
      mine,
    ]);
  });
});

async function newReport(page: Page, name: string, start = "Blank") {
  await page.goto(REPORTS);
  await page.getByRole("button", { name: "New report" }).click();
  const dialog = page.getByRole("dialog", { name: "New report" });
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  // One click on a card makes the report.
  await dialog.getByRole("button", { name: start, exact: true }).click();
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}\/edit$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Edit ${name}`);
}

async function addKeyNumbers(page: Page, metrics: string[], title?: string) {
  await page.getByRole("button", { name: "Add module" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a module" });
  await dialog.getByRole("button", { name: /^Key numbers/ }).click();
  const form = page.getByRole("dialog", { name: "Add key numbers" });
  if (title) await form.getByLabel("Title", { exact: true }).fill(title);
  for (const m of metrics) {
    await form.getByLabel("Metric to add").selectOption({ label: m });
    await form.getByRole("button", { name: "Add", exact: true }).click();
  }
  await form.getByRole("button", { name: "Done" }).click();
  await expect(form).toBeHidden();
}

test("a member builds a report, saves it and sees it", async ({ page }, info) => {
  const name = `${PREFIX} ${info.project.name} ${Date.now()}`;
  await newReport(page, name);
  await addKeyNumbers(page, ["Spend", "Clicks"], "Headline");

  // A chart by platform: one metric, as bars.
  await page.getByRole("button", { name: "Add module" }).click();
  await page
    .getByRole("dialog", { name: "Add a module" })
    .getByRole("button", { name: /^Chart/ })
    .click();
  const chart = page.getByRole("dialog", { name: "Add chart" });
  await chart.getByLabel("Shows").selectOption({ label: "By platform" });
  await chart.getByLabel("Metric to add").selectOption({ label: "Spend" });
  await chart.getByRole("button", { name: "Add", exact: true }).click();
  await expect(chart.getByLabel("Metric to add")).toBeDisabled();
  await chart.getByRole("button", { name: "Done" }).click();

  const modules = page.getByRole("list", { name: "Modules on Overview" });
  await expect(modules.getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Move Spend by platform up" }).click();
  await expect(modules.getByRole("listitem").first()).toContainText("Spend by platform");

  // Readers may pick a platform.
  await page.getByLabel("Filter to add").selectOption({ label: "Platform" });
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("list", { name: "Filters" })).toContainText("Filter by platform");

  // Changes save to the draft by themselves, and Publish waits for that, so readers get exactly
  // what was saved.
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await expect(page.getByText("Not published yet")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published as version 1.")).toBeVisible();

  await page.getByRole("link", { name: "View report" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.getByText("Version 1", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Headline" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Spend by platform" })).toContainText("Google Ads");
  await expect(page.getByRole("group", { name: "Platform" })).toBeVisible();

  // The line under the controls names the days and what they're compared with, the same days
  // as the modules that follow the report, until the reader picks no comparison.
  const { days } = await expectComparedLine(page);
  await page.getByLabel("Compare with").selectOption({ label: "No comparison" });
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText(" · vs ")).toHaveCount(0);
  await expect(page.getByText(`${days} · USD`, { exact: false }).first()).toBeVisible();
  await expect(page.getByText("compared with")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`a section heading and a module carry a subtitle, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} subtitle ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);

    // A text module with just a heading and a subtitle is a section heading.
    await page.getByRole("button", { name: "Add module" }).click();
    await page
      .getByRole("dialog", { name: "Add a module" })
      .getByRole("button", { name: /^Text/ })
      .click();
    const text = page.getByRole("dialog", { name: "Add text" });
    await text.getByLabel("Heading").fill("Paid media");
    await text.getByLabel("Subtitle").fill("Google Ads and Meta Ads");
    await text.getByRole("button", { name: "Done" }).click();
    await expect(text).toBeHidden();

    await addKeyNumbers(page, ["Spend", "Clicks"], "Headline");
    await page.getByRole("button", { name: "Edit Headline" }).click();
    const form = page.getByRole("dialog", { name: "Edit key numbers" });
    // A blank subtitle is no subtitle; a written one is trimmed.
    await form.getByLabel("Subtitle").fill("   ");
    await form.getByRole("button", { name: "Done" }).click();
    await expect(form).toBeHidden();
    await page.getByRole("button", { name: "Edit Headline" }).click();
    await expect(form.getByLabel("Subtitle")).toHaveValue("");
    await form.getByLabel("Subtitle").fill(" Every paid platform ");
    await expectAccessible(page);
    await screenshot(page, info, `report-module-subtitle-${theme}`);
    await form.getByRole("button", { name: "Done" }).click();
    await expect(form).toBeHidden();

    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published as version 1.")).toBeVisible();
    await page.getByRole("link", { name: "View report" }).click();
    const section = page.getByRole("region", { name: "Paid media" });
    await expect(section.getByRole("heading", { name: "Paid media" })).toBeVisible();
    await expect(section.getByText("Google Ads and Meta Ads", { exact: true })).toBeVisible();
    await expect(page.getByText("Every paid platform", { exact: true })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-subtitle-${theme}`);
  });
}

/** The report line's comparison matches a module's own "· vs" line, and both are there. */
async function expectComparedLine(page: Page) {
  const line = page.getByText(" · vs ").first();
  await expect(line).toBeVisible();
  const card = (await line.textContent()) ?? "";
  const [days = "", vs = ""] = card.split(" · vs ");
  expect(days).not.toBe("");
  await expect(page.getByText(`${days} compared with ${vs}`)).toBeVisible();
  return { days, vs };
}

for (const theme of ["light", "dark"] as const) {
  test(`a published report says what its days are compared with, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} compared ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    await addKeyNumbers(page, ["Spend", "Clicks"], "Headline");
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published as version 1.")).toBeVisible();
    await page.getByRole("link", { name: "View report" }).click();
    await expectComparedLine(page);
    await expectAccessible(page);
    await screenshot(page, info, `report-compared-${theme}`);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`a chart over time draws the compared days dashed, with a legend, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} dashed ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    await page.getByRole("button", { name: "Add module" }).click();
    await page
      .getByRole("dialog", { name: "Add a module" })
      .getByRole("button", { name: /^Chart/ })
      .click();
    const chart = page.getByRole("dialog", { name: "Add chart" });
    await chart.getByLabel("Chart", { exact: true }).selectOption({ label: "Line" });
    await chart.getByLabel("Metric to add").selectOption({ label: "Spend" });
    await chart.getByRole("button", { name: "Add", exact: true }).click();
    await chart.getByRole("button", { name: "Done" }).click();
    await expect(chart).toBeHidden();
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published as version 1.")).toBeVisible();
    await page.getByRole("link", { name: "View report" }).click();

    // The legend names the module's days and the compared days, the same as its "vs" line.
    const line = page.getByText(" · vs ").first();
    await expect(line).toBeVisible();
    const [days = "", vs = ""] = ((await line.textContent()) ?? "").split(" · vs ");
    const legend = page.getByRole("list", { name: "Legend" });
    await expect(legend.getByRole("listitem")).toHaveText([days, vs]);
    // The compared line is the one drawn dashed.
    const figure = page.getByRole("img", { name: /^Spend, / });
    await expect(figure.locator("path[stroke-dasharray]")).toHaveCount(1);
    await expectAccessible(page);
    await screenshot(page, info, `report-chart-compared-${theme}`);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`modules sit side by side on a 12-column grid, in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} grid ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    const widths = [
      ["Spend", "A quarter"],
      ["Clicks", "A quarter"],
      ["Orders", "A sixth"],
      ["Revenue", "A sixth"],
      ["Impressions", "A sixth"],
    ] as const;
    for (const [metric, width] of widths) {
      await addKeyNumbers(page, [metric], metric);
      await page.getByRole("button", { name: `Edit ${metric}` }).click();
      const form = page.getByRole("dialog", { name: "Edit key numbers" });
      await form.getByLabel("Width on a wide screen").selectOption({ label: width });
      await form.getByRole("button", { name: "Done" }).click();
      await expect(form).toBeHidden();
    }
    // A full-width module's two numbers share a row, on a 375 px phone too.
    await addKeyNumbers(page, ["Sessions", "Page views"], "Pair");
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published as version 1.")).toBeVisible();
    await page.getByRole("link", { name: "View report" }).click();

    await expect(page.getByText("Page views", { exact: true })).toBeVisible();
    const sessions = await page.getByText("Sessions", { exact: true }).boundingBox();
    const views = await page.getByText("Page views", { exact: true }).boundingBox();
    expect(Math.round(sessions?.y ?? -1)).toBe(Math.round(views?.y ?? -2));

    const tops = [];
    for (const [metric] of widths) {
      const card = page.getByRole("heading", { name: metric, exact: true });
      await expect(card).toBeVisible();
      tops.push(Math.round((await card.boundingBox())?.y ?? -1));
    }
    if (info.project.name === "desktop") {
      // Two quarters and three sixths make one row of twelve.
      expect(new Set(tops).size).toBe(1);
    } else {
      // On a phone, one module to a row.
      expect(new Set(tops).size).toBe(widths.length);
    }
    await expectAccessible(page);
    await screenshot(page, info, `report-grid-${theme}`);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`a report can be duplicated, and the copy opens in the builder unpublished, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} dup ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    await addKeyNumbers(page, ["Spend", "Clicks"], "Headline");
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published as version 1.")).toBeVisible();
    await page.getByRole("link", { name: "View report" }).click();

    await page.getByRole("button", { name: "Duplicate…" }).click();
    const dialog = page.getByRole("dialog", { name: "Duplicate this report" });
    const field = dialog.getByLabel("Name", { exact: true });
    await expect(field).toHaveValue(`${name} copy`);
    await expectAccessible(page);
    await screenshot(page, info, `report-duplicate-${theme}`);
    // A blank name is refused and the dialog stays open.
    await field.fill("   ");
    await dialog.getByRole("button", { name: "Duplicate", exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Give the report a name.");
    await field.fill(`${name} copy`);
    await dialog.getByRole("button", { name: "Duplicate", exact: true }).click();

    await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}\/edit$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Edit ${name} copy`);
    await expect(page.getByRole("list", { name: "Modules on Overview" })).toContainText("Headline");
    // The copy isn't published.
    await expect(page.getByText("Not published yet")).toBeVisible();
  });
}

test("counts show as whole numbers, and a module's total agrees with the key number", async ({
  page,
}, info) => {
  const name = `${PREFIX} counts ${info.project.name} ${Date.now()}`;
  await newReport(page, name);
  const metrics = ["Clicks", "Orders"];
  await addKeyNumbers(page, metrics, "Counts");
  await page.getByRole("button", { name: "Add module" }).click();
  await page
    .getByRole("dialog", { name: "Add a module" })
    .getByRole("button", { name: /^Table/ })
    .click();
  const form = page.getByRole("dialog", { name: "Add table" });
  await form.getByLabel("Title", { exact: true }).fill("Weekly counts");
  await form.getByLabel("A row for each").selectOption({ label: "Week" });
  for (const m of metrics) {
    await form.getByLabel("Metric to add").selectOption({ label: m });
    await form.getByRole("button", { name: "Add", exact: true }).click();
  }
  await form.getByRole("button", { name: "Done" }).click();
  await expect(form).toBeHidden();
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published as version 1.")).toBeVisible();
  await page.getByRole("link", { name: "View report" }).click();

  const whole = /^\d{1,3}(,\d{3})*$/;
  const table = page.getByRole("region", { name: "Weekly counts" });
  await expect(table.locator("tfoot td").first()).toBeVisible();
  // Every count in the table is whole: each week, and the total. A cell's value is its first
  // text, before the change under it.
  const values = await table
    .locator("tbody td:not([colspan]), tfoot td")
    .evaluateAll((cells) => cells.map((c) => (c.firstChild?.textContent ?? "").trim()));
  expect(values.length).toBeGreaterThan(metrics.length);
  for (const value of values) expect(value).toMatch(/^(\d{1,3}(,\d{3})*|–)$/);
  const totals = (await table.locator("tfoot td").allTextContents()).map((t) => t.trim());
  for (const [i, m] of metrics.entries()) {
    // The key number, the span after its label in the tile.
    const value = page
      .locator("span", { hasText: new RegExp(`^${m}$`) })
      .first()
      .locator("xpath=following-sibling::span[1]");
    const shown = ((await value.textContent()) ?? "").trim();
    expect(shown).toMatch(whole);
    // The same days through another module come to the same number.
    expect(totals[i]).toBe(shown);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`a taller module lets shorter ones sit beside it, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} height ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    await page.getByRole("button", { name: "Add module" }).click();
    await page
      .getByRole("dialog", { name: "Add a module" })
      .getByRole("button", { name: /^Chart/ })
      .click();
    const chart = page.getByRole("dialog", { name: "Add chart" });
    await chart.getByLabel("Title", { exact: true }).fill("Tall");
    await chart.getByLabel("Metric to add").selectOption({ label: "Spend" });
    await chart.getByRole("button", { name: "Add", exact: true }).click();
    await chart.getByLabel("Width on a wide screen").selectOption({ label: "Half" });
    await chart.getByLabel("Height on a wide screen").selectOption({ label: "Two rows" });
    await chart.getByRole("button", { name: "Done" }).click();
    await expect(chart).toBeHidden();
    await expect(page.getByText("Chart · Half width · 2 rows tall")).toBeVisible();
    for (const metric of ["Clicks", "Orders"]) {
      await addKeyNumbers(page, [metric], metric);
      await page.getByRole("button", { name: `Edit ${metric}` }).click();
      const form = page.getByRole("dialog", { name: "Edit key numbers" });
      await form.getByLabel("Width on a wide screen").selectOption({ label: "Half" });
      await form.getByRole("button", { name: "Done" }).click();
      await expect(form).toBeHidden();
    }
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published as version 1.")).toBeVisible();
    await page.getByRole("link", { name: "View report" }).click();

    const box = async (title: string) => {
      const heading = page.getByRole("heading", { name: title, exact: true });
      await expect(heading).toBeVisible();
      const b = await heading.boundingBox();
      if (!b) throw new Error(`no box for ${title}`);
      return b;
    };
    const tall = await box("Tall");
    const clicks = await box("Clicks");
    const orders = await box("Orders");
    if (info.project.name === "desktop") {
      // Both halves sit to the right of the two-row chart, one above the other.
      expect(clicks.x).toBeGreaterThan(tall.x + 100);
      expect(Math.round(orders.x)).toBe(Math.round(clicks.x));
      expect(Math.round(clicks.y)).toBe(Math.round(tall.y));
      expect(orders.y).toBeGreaterThan(clicks.y);
      // The chart grows to fill its two rows: its cell ends where the second half's does, and it
      // draws taller than a one-row chart's 224 px.
      const cell = async (title: string) =>
        page
          .getByRole("heading", { name: title, exact: true })
          .locator("xpath=ancestor::div[parent::div[contains(@class, 'sm:grid-cols-12')]]")
          .boundingBox();
      const tallCell = await cell("Tall");
      const ordersCell = await cell("Orders");
      expect(
        Math.abs(
          (tallCell?.y ?? 0) +
            (tallCell?.height ?? 0) -
            (ordersCell?.y ?? 0) -
            (ordersCell?.height ?? 0),
        ),
      ).toBeLessThan(2);
      const drawn = await page.getByRole("img", { name: /^Spend, / }).boundingBox();
      expect(drawn?.height ?? 0).toBeGreaterThan(224);
    } else {
      // On a phone, one module to a row, in order.
      expect(Math.round(clicks.x)).toBe(Math.round(tall.x));
      expect(clicks.y).toBeGreaterThan(tall.y);
      expect(orders.y).toBeGreaterThan(clicks.y);
    }
    await expectAccessible(page);
    await screenshot(page, info, `report-height-${theme}`);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`a module can be dragged into place by its grip, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} drag ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    for (const metric of ["Spend", "Clicks", "Orders"]) await addKeyNumbers(page, [metric], metric);
    const list = page.getByRole("list", { name: "Modules on Overview" });
    const card = (title: string) =>
      list.getByRole("listitem").filter({ has: page.getByText(title, { exact: true }) });
    const grip = (title: string) => card(title).locator("[data-grip]");
    await expect(list.getByRole("listitem")).toHaveCount(3);
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-drag-${theme}`);
    if (info.project.name !== "desktop") {
      // On a phone there's no grip: Up and Down reorder.
      await expect(grip("Spend")).toBeHidden();
      return;
    }

    const order = () =>
      list
        .getByRole("listitem")
        .evaluateAll((items) =>
          items.map((li) => li.querySelector("[data-module-title]")?.textContent ?? ""),
        );
    // Orders, dropped on the top half of Spend, goes first.
    await grip("Orders").dragTo(card("Spend"), { targetPosition: { x: 40, y: 4 } });
    await expect.poll(order).toEqual(["Orders", "Spend", "Clicks"]);
    // Spend, dropped on the bottom half of Clicks, goes last.
    const box = await card("Clicks").boundingBox();
    await grip("Spend").dragTo(card("Clicks"), {
      targetPosition: { x: 40, y: (box?.height ?? 40) - 4 },
    });
    await expect.poll(order).toEqual(["Orders", "Clicks", "Spend"]);
    // A card's text is no handle: dragging it moves nothing.
    await card("Clicks")
      .getByText("Clicks", { exact: true })
      .dragTo(card("Orders"), { targetPosition: { x: 40, y: 4 } });
    await expect.poll(order).toEqual(["Orders", "Clicks", "Spend"]);
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.reload();
    await expect.poll(order).toEqual(["Orders", "Clicks", "Spend"]);
  });
}

test("a module can be edited and removed, and a tab added", async ({ page }, info) => {
  const name = `${PREFIX} edit ${info.project.name} ${Date.now()}`;
  await newReport(page, name);
  await addKeyNumbers(page, ["Spend"]);
  await page.getByRole("button", { name: "Edit Spend" }).click();
  const form = page.getByRole("dialog", { name: "Edit key numbers" });
  await form.getByRole("button", { name: "Remove Spend" }).click();
  await form.getByRole("button", { name: "Done" }).click();
  // A module needs a metric: the dialog says so and stays open.
  await expect(form.getByRole("alert")).toContainText("Metrics: pick a metric");
  await form.getByLabel("Metric to add").selectOption({ label: "Orders" });
  await form.getByRole("button", { name: "Add", exact: true }).click();
  await form.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("list", { name: "Modules on Overview" })).toContainText("Orders");

  await page.getByRole("button", { name: "Add tab" }).click();
  const tab = page.getByRole("dialog", { name: "Add a tab" });
  await tab.getByLabel("Tab name").fill("Paid media");
  await tab.getByRole("button", { name: "Blank", exact: true }).click();
  await expect(page.getByRole("button", { name: "Paid media", pressed: true })).toBeVisible();
  await expect(page.getByText("Nothing on this tab yet.")).toBeVisible();

  await page.getByRole("button", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Remove Orders" }).click();
  await expect(page.getByText("Nothing on this tab yet.")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Paid media" })).toBeVisible();
});

test("a save made from a stale page is refused, and a report can be deleted", async ({
  browser,
  page,
}, info) => {
  const name = `${PREFIX} stale ${info.project.name} ${Date.now()}`;
  await newReport(page, name);
  const edit = page.url();
  const other = await browser.newPage({ storageState: await page.context().storageState() });
  await other.goto(edit);
  await addKeyNumbers(other, ["Spend"]);
  await other.getByRole("button", { name: "Save", exact: true }).click();
  await expect(other.getByText("Saved.")).toBeVisible();
  await other.close();

  await addKeyNumbers(page, ["Clicks"]);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(/after you opened it/)).toBeVisible();
  // Saving stops, and the edits stay on the page.
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Reload the report" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Modules on Overview" })).toContainText("Clicks");

  await page.reload();
  await page.getByRole("button", { name: "Delete…" }).click();
  await page
    .getByRole("dialog", { name: "Delete this report?" })
    .getByRole("button", { name: "Delete report" })
    .click();
  await expect(page).toHaveURL(new RegExp(`${REPORTS}$`));
  await expect(page.getByRole("link", { name: new RegExp(name) })).toHaveCount(0);
});

test("a report starts from the starters that suit the brand, and a tab from one", async ({
  page,
}, info) => {
  const name = `${PREFIX} starters ${info.project.name} ${Date.now()}`;
  await newReport(page, name, "All starters");
  // The demo brand is an online store: its starters, a tab each, and no Leads tab.
  for (const tab of [
    "Monthly report",
    "Summary",
    "Site traffic",
    "Paid media",
    "Organic search",
    "Store sales",
  ]) {
    await expect(page.getByRole("button", { name: tab, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Leads", exact: true })).toHaveCount(0);
  // The Monthly report tab comes first and is open.
  await expect(page.getByRole("button", { name: "Monthly report", pressed: true })).toBeVisible();
  await page.getByRole("button", { name: "Summary", exact: true }).click();
  await expect(page.getByRole("list", { name: "Modules on Summary" })).toContainText("Headline");

  await page.getByRole("button", { name: "Add tab" }).click();
  const tab = page.getByRole("dialog", { name: "Add a tab" });
  // A starter's card, drawn as its layout, adds its tab under its own name in one click.
  await expect(
    tab.getByRole("group", { name: "Start with" }).getByRole("button", { name: "Leads" }),
  ).toBeVisible();
  await tab.getByRole("button", { name: "Leads", exact: true }).click();
  await expect(page.getByRole("button", { name: "Leads", pressed: true })).toBeVisible();
  await expect(page.getByRole("list", { name: "Modules on Leads" })).toContainText("Targets");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();
  await page.getByRole("link", { name: "View report" }).click();
  await expect(page.getByRole("link", { name: "Paid media", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Summary", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Headline" })).toBeVisible();
});

test("the draft saves itself, Discard goes back to what readers see, and History restores", async ({
  page,
}, info) => {
  const name = `${PREFIX} history ${info.project.name} ${Date.now()}`;
  await newReport(page, name);
  await addKeyNumbers(page, ["Spend"], "Headline");
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published as version 1.")).toBeVisible();

  const modules = page.getByRole("list", { name: "Modules on Overview" });
  // Discard straight after an edit, before the autosave: the edit is saved first, so it's in
  // History, and the discard isn't refused as a conflict with that save.
  await addKeyNumbers(page, ["Clicks"], "Second");
  await expect(modules.getByRole("listitem")).toHaveCount(2);

  await page.getByRole("button", { name: "Discard draft" }).click();
  await page
    .getByRole("dialog", { name: "Discard the draft?" })
    .getByRole("button", { name: "Discard draft" })
    .click();
  await expect(page.getByText("Draft discarded: back to version 1.")).toBeVisible();
  await expect(modules.getByRole("listitem")).toHaveCount(1);

  // The discarded draft is still in History.
  await page.getByRole("button", { name: "History" }).click();
  const history = page.getByRole("dialog", { name: "History" });
  const entries = history.getByRole("list", { name: "Saves and publishes" });
  await expect(entries).toContainText("Version 1 published");
  await history
    .getByRole("button", { name: /^Restore: Draft saved/ })
    .first()
    .click();
  await expect(history).toBeHidden();
  await expect(page.getByText("Restored to the draft.")).toBeVisible();
  await expect(modules.getByRole("listitem")).toHaveCount(2);

  // The restore is the draft now; readers still see version 1.
  await page.reload();
  await expect(modules.getByRole("listitem")).toHaveCount(2);
  await page.getByRole("link", { name: "View report" }).click();
  await expect(page.getByText("Version 1", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Headline" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Second" })).toHaveCount(0);
});

test("a page saved as a template starts a report and a tab, and can be edited and deleted", async ({
  page,
  request,
}, info) => {
  // Editing and deleting templates is for owners and admins.
  await makeDemoAdmin(request);
  const name = `${PREFIX} template ${info.project.name} ${Date.now()}`;
  const template = `${name} page`;
  await newReport(page, name);
  await addKeyNumbers(page, ["Spend", "Clicks"], "Headline");

  await page.getByRole("button", { name: "Save as a template" }).click();
  const save = page.getByRole("dialog", { name: "Save as a template" });
  await expect(save.getByRole("radio", { name: /^This page/ })).toBeChecked();
  await save.getByLabel("Name", { exact: true }).fill(template);
  await save.getByLabel("What it's for").fill("Spend and clicks for the monthly call");
  await save.getByRole("button", { name: "Save template" }).click();
  await expect(page.getByRole("dialog", { name: "Template saved" })).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();

  // Add tab offers it under Your templates.
  await page.getByRole("button", { name: "Add tab" }).click();
  const tab = page.getByRole("dialog", { name: "Add a tab" });
  await tab
    .getByRole("group", { name: "Your templates" })
    .getByRole("button", { name: template })
    .click();
  await expect(page.getByRole("button", { name: template, pressed: true })).toBeVisible();
  await expect(page.getByRole("list", { name: `Modules on ${template}` })).toContainText(
    "Headline",
  );

  // So does New report.
  await page.goto(REPORTS);
  await page.getByRole("button", { name: "New report" }).click();
  const made = page.getByRole("dialog", { name: "New report" });
  // With no name typed, the report takes the template's.
  const yours = made.getByRole("group", { name: "Your templates" });
  await yours.getByRole("button", { name: template }).click();
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}\/edit$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Edit ${template}`);
  await expect(page.getByRole("list", { name: "Modules on Overview" })).toContainText("Headline");

  // Owners and admins edit and delete it on the reports page.
  await page.goto(REPORTS);
  const list = page.getByRole("list", { name: "Your templates" });
  await expect(list).toContainText("Spend and clicks for the monthly call");
  await page.getByRole("button", { name: `Edit ${template}` }).click();
  const edit = page.getByRole("dialog", { name: "Edit template" });
  await edit.getByLabel("Name", { exact: true }).fill(`${template} renamed`);
  await edit.getByRole("button", { name: "Save", exact: true }).click();
  await expect(edit).toBeHidden();
  await expect(list).toContainText(`${template} renamed`);
  await page.getByRole("button", { name: `Delete ${template} renamed` }).click();
  await page
    .getByRole("dialog", { name: "Delete this template?" })
    .getByRole("button", { name: "Delete template" })
    .click();
  await expect(page.getByText(`${template} renamed`)).toHaveCount(0);
});

// A report from a locked host template. No plugin runs in the tests, so the report is linked in the
// database, as the core does when it makes one from a host's template.
async function lockReport(page: Page) {
  const id = /\/reports\/([0-9a-f-]{36})\/edit$/.exec(page.url())?.[1];
  if (!id) throw new Error("not on a report's builder");
  await inDemo(async (client) => {
    await client.query(
      `update reports set template_source = '@example/e2e-library', template_id = 'e2e-locked',
         template_version = 1, locked_definition = definition
       where workspace_id = $1 and id = $2`,
      [DEMO_WORKSPACE_ID, id],
    );
  });
  await page.reload();
}

/**
 * Opens Review changes. `proposeToReport` just reloaded the page, so a click can land before it has
 * hydrated and do nothing: it clicks until the dialog shows.
 */
async function openReview(page: Page) {
  const review = page.getByRole("dialog", { name: "Template updated" });
  await clickUntilShown(page.getByRole("button", { name: "Review changes" }), review);
  return review;
}

// A report from an unlocked template with its version 2 waiting, as a host's proposal leaves it:
// the draft's own modules, plus one the template adds, and the dates starting a week back.
async function proposeToReport(page: Page) {
  const id = /\/reports\/([0-9a-f-]{36})\/edit$/.exec(page.url())?.[1];
  if (!id) throw new Error("not on a report's builder");
  await inDemo(async (client) => {
    await client.query(
      `update reports set template_source = '@example/e2e-library', template_id = 'e2e-open',
         template_version = 1
       where workspace_id = $1 and id = $2`,
      [DEMO_WORKSPACE_ID, id],
    );
    await client.query(
      `insert into report_versions
         (workspace_id, id, report_id, name, definition, template_version, proposed_version)
       select workspace_id, gen_random_uuid(), id, name,
         jsonb_set(
           jsonb_set(definition, '{tabs,0,modules}', (definition #> '{tabs,0,modules}') ||
             '[{"id":"e2e-added","type":"text","title":"What changed this month","body":"Notes"}]'),
           '{controls,0,default}', '"last_7_days"'),
         2, 2
       from reports where workspace_id = $1 and id = $2`,
      [DEMO_WORKSPACE_ID, id],
    );
  });
  await page.reload();
}

test("a template's new version waits for review, and Use it puts it in the draft", async ({
  page,
}, info) => {
  const name = `${PREFIX} proposal ${info.project.name} ${Date.now()}`;
  await newReport(page, name);
  await addKeyNumbers(page, ["Spend"], "Headline");
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await proposeToReport(page);

  await expect(page.getByText(/Template updated\./)).toBeVisible();
  const review = await openReview(page);
  await expect(review.getByRole("list", { name: "Changes" })).toContainText(
    "Adds What changed this month to Overview",
  );
  await expect(review.getByRole("radio", { name: "Keep this report's" })).toBeChecked();
  await review.getByRole("button", { name: "Use it" }).click();
  await expect(page.getByText(/Template version 2 is in the draft/)).toBeVisible();
  await expect(page.getByRole("list", { name: "Modules on Overview" })).toContainText(
    "What changed this month",
  );
  // The report's own starting dates stayed.
  await expect(page.locator("#control-range")).toHaveValue("last_30_days");
  await page.reload();
  await expect(page.getByText(/Template updated\./)).toHaveCount(0);

  await page.getByRole("button", { name: "History" }).click();
  await expect(
    page.getByRole("dialog", { name: "History" }).getByText("Template update: version 2"),
  ).toBeVisible();
});

test("Keep mine leaves the draft and stops asking", async ({ page }, info) => {
  const name = `${PREFIX} keep ${info.project.name} ${Date.now()}`;
  await newReport(page, name);
  await addKeyNumbers(page, ["Spend"], "Headline");
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await proposeToReport(page);
  const review = await openReview(page);
  await review.getByRole("button", { name: "Keep mine" }).click();
  await expect(page.getByText(/Kept your version/)).toBeVisible();
  await expect(page.getByRole("list", { name: "Modules on Overview" })).not.toContainText(
    "What changed this month",
  );
  await page.reload();
  await expect(page.getByText(/Template updated\./)).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`a template's waiting version is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} proposal look ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    await addKeyNumbers(page, ["Revenue", "Orders"], "Headline");
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await proposeToReport(page);
    await expect(page.getByText(/Template updated\./)).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-template-updated-${theme}`);
    await openReview(page);
    await expectAccessible(page);
    await screenshot(page, info, `report-template-review-${theme}`);
  });
}

test("a report from a locked template changes only its name and starting values, until detached", async ({
  page,
  request,
}, info) => {
  // Detach is for owners and admins.
  await makeDemoAdmin(request);
  const name = `${PREFIX} locked ${info.project.name} ${Date.now()}`;
  await newReport(page, name);
  await addKeyNumbers(page, ["Spend"], "Headline");
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await lockReport(page);

  await expect(page.getByText(/This report follows a locked template/)).toBeVisible();
  for (const hidden of ["Add tab", "Add module", "Edit Headline", "Remove Headline"]) {
    await expect(page.getByRole("button", { name: hidden })).toHaveCount(0);
  }
  await expect(page.getByLabel("Readers can change the dates")).toHaveCount(0);

  // A starting value is the team's to change, and it saves.
  await page.getByLabel("Dates").selectOption({ label: "Last 7 days" });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved.")).toBeVisible();

  await page.getByRole("button", { name: "Detach" }).click();
  const dialog = page.getByRole("dialog", { name: "Detach from the template?" });
  await dialog.getByRole("button", { name: "Detach" }).click();
  await expect(
    page.getByText(/Detached: this report no longer follows its template/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add module" })).toBeVisible();
  await page.reload();
  await expect(page.getByText(/This report follows a locked template/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Edit Headline" })).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`a locked report's builder is accessible in ${theme} mode`, async ({
    page,
    request,
  }, info) => {
    await makeDemoAdmin(request);
    await useTheme(page, theme);
    const name = `${PREFIX} locked look ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    await addKeyNumbers(page, ["Revenue", "Orders", "Spend"], "Headline");
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await lockReport(page);
    await expect(page.getByText(/This report follows a locked template/)).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-locked-${theme}`);
    await page.getByRole("button", { name: "Detach" }).click();
    await expect(page.getByRole("dialog", { name: "Detach from the template?" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-detach-${theme}`);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`the builder is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} look ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    await addKeyNumbers(page, ["Revenue", "Orders", "Spend"], "Headline");
    await expectAccessible(page);
    await screenshot(page, info, `report-builder-${theme}`);
    await page.getByRole("button", { name: "Add tab" }).click();
    await expect(page.getByRole("dialog", { name: "Add a tab" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-add-tab-${theme}`);
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Edit Headline" }).click();
    const form = page.getByRole("dialog", { name: "Edit key numbers" });
    await expect(form).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-builder-module-${theme}`);
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.getByRole("button", { name: "History" }).click();
    await expect(
      page
        .getByRole("dialog", { name: "History" })
        .getByRole("list", { name: "Saves and publishes" }),
    ).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-history-${theme}`);
    await page.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Save as a template" }).click();
    await expect(page.getByRole("dialog", { name: "Save as a template" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-save-template-${theme}`);
    const save = page.getByRole("dialog", { name: "Save as a template" });
    await save.getByLabel("Name", { exact: true }).fill(`${name} template`);
    await save.getByLabel("What it's for").fill("The headline numbers, for a monthly call.");
    await save.getByRole("button", { name: "Save template" }).click();
    await page.getByRole("button", { name: "Done" }).click();
    await page.goto(REPORTS);
    await expect(page.getByRole("list", { name: "Your templates" })).toContainText(
      `${name} template`,
    );
    await expectAccessible(page);
    await screenshot(page, info, `report-templates-${theme}`);
    await page.getByRole("button", { name: "New report" }).click();
    await expect(page.getByRole("dialog", { name: "New report" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `report-new-${theme}`);
  });
}

async function addDonut(page: Page, metric: string) {
  await page.getByRole("button", { name: "Add module" }).click();
  await page
    .getByRole("dialog", { name: "Add a module" })
    .getByRole("button", { name: /^Chart/ })
    .click();
  const chart = page.getByRole("dialog", { name: "Add chart" });
  await chart.getByLabel("Shows").selectOption({ label: "By platform" });
  await chart.getByLabel("Draw as").selectOption({ label: "Donut (shares)" });
  await chart.getByLabel("Metric to add").selectOption({ label: metric });
  await chart.getByRole("button", { name: "Add", exact: true }).click();
  await chart.getByRole("button", { name: "Done" }).click();
  await expect(chart).toBeHidden();
}

for (const theme of ["light", "dark"] as const) {
  test(`a chart by platform draws as a donut of shares, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} donut ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    await addDonut(page, "Spend");
    // A rate can't be a share of a whole: it draws as bars.
    await addDonut(page, "Click-through rate");
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published as version 1.")).toBeVisible();
    await page.getByRole("link", { name: "View report" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);

    const ring = page.getByRole("img", { name: /^Spend by platform: / });
    await expect(ring).toBeVisible();
    const legend = page.getByRole("list", { name: "Spend by platform, shares" });
    await expect(legend).toContainText("Google Ads");
    // Each share is a percent, and together they make the whole, give or take rounding.
    const shares = await legend
      .getByRole("listitem")
      .evaluateAll((items) =>
        items.map((li) => Number((li.lastElementChild?.textContent ?? "").replace("%", ""))),
      );
    expect(shares.length).toBeGreaterThan(1);
    expect(shares.every((n) => n > 0)).toBe(true);
    expect(Math.abs(shares.reduce((a, b) => a + b, 0) - 100)).toBeLessThanOrEqual(1);
    expect(shares).toEqual([...shares].sort((a, b) => b - a));

    await expect(page.getByRole("img", { name: /^Click-through rate by platform: / })).toHaveCount(
      0,
    );
    await expect(page.getByRole("list", { name: "Click-through rate by platform" })).toBeVisible();
    await expectAccessible(page);
    await ring.scrollIntoViewIfNeeded();
    await screenshot(page, info, `report-donut-${theme}`);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`a funnel shows each step's share of the step before, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} funnel ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    await page.getByRole("button", { name: "Add module" }).click();
    await page
      .getByRole("dialog", { name: "Add a module" })
      .getByRole("button", { name: /^Chart/ })
      .click();
    const chart = page.getByRole("dialog", { name: "Add chart" });
    await chart.getByLabel("Chart", { exact: true }).selectOption({ label: "Funnel (steps)" });
    await expect(chart.getByLabel("Points")).toHaveCount(0);
    for (const metric of ["Impressions", "Clicks", "Orders"]) {
      await chart.getByLabel("Metric to add").selectOption({ label: metric });
      await chart.getByRole("button", { name: "Add", exact: true }).click();
    }
    await expectAccessible(page);
    await chart.getByRole("button", { name: "Done" }).click();
    await expect(chart).toBeHidden();
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published as version 1.")).toBeVisible();
    await page.getByRole("link", { name: "View report" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);

    const steps = page
      .getByRole("list", { name: "Impressions, Clicks, Orders" })
      .getByRole("listitem");
    await expect(steps).toHaveCount(3);
    await expect(steps.nth(0)).not.toContainText(" of ");
    await expect(steps.nth(1)).toContainText(/\d(\.\d+)?% of impressions/);
    await expect(steps.nth(2)).toContainText(/\d(\.\d+)?% of clicks/);
    await expectAccessible(page);
    await screenshot(page, info, `report-funnel-${theme}`);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`a table by platform pivots into a column per week, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const name = `${PREFIX} pivot ${theme} ${info.project.name} ${Date.now()}`;
    await newReport(page, name);
    await page.getByRole("button", { name: "Add module" }).click();
    await page
      .getByRole("dialog", { name: "Add a module" })
      .getByRole("button", { name: /^Table/ })
      .click();
    const table = page.getByRole("dialog", { name: "Add table" });
    await table.getByLabel("A row for each").selectOption({ label: "Platform" });
    await table.getByLabel("Columns").selectOption({ label: "A column per week" });
    await table.getByLabel("Metric to add").selectOption({ label: "Spend" });
    await table.getByRole("button", { name: "Add", exact: true }).click();
    // A pivot shows one metric.
    await expect(table.getByLabel("Metric to add")).toBeDisabled();
    await expectAccessible(page);
    await table.getByRole("button", { name: "Done" }).click();
    await expect(table).toBeHidden();
    await expect(page.getByText("Draft saved.")).toBeVisible();
    await page.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByText("Published as version 1.")).toBeVisible();
    await page.getByRole("link", { name: "View report" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);

    const grid = page.getByRole("region", { name: "By platform" }).getByRole("table");
    const heads = grid.getByRole("columnheader");
    // Platform, the weeks with complete days, then Total.
    expect(await heads.count()).toBeGreaterThanOrEqual(4);
    await expect(heads.first()).toHaveText("Platform");
    await expect(heads.last()).toHaveText("Total");
    await expect(grid.getByRole("rowheader", { name: "Google Ads" })).toBeVisible();
    // A totals row, and no change words: a pivot isn't compared.
    await expect(grid.getByRole("rowheader", { name: "Total" })).toBeVisible();
    await expect(grid).not.toContainText(/better|worse/);
    await expectAccessible(page);
    await screenshot(page, info, `report-pivot-${theme}`);
  });
}

test("a chart splits by GA4's own channel, and spend says it can't", async ({ page }, info) => {
  const name = `${PREFIX} ${info.project.name} ${Date.now()}`;
  await newReport(page, name);
  for (const metric of ["Sessions", "Spend"]) {
    await page.getByRole("button", { name: "Add module" }).click();
    await page
      .getByRole("dialog", { name: "Add a module" })
      .getByRole("button", { name: /^Chart/ })
      .click();
    const chart = page.getByRole("dialog", { name: "Add chart" });
    await chart.getByLabel("Shows").selectOption({ label: "By GA4 channel" });
    await chart.getByLabel("Metric to add").selectOption({ label: metric });
    await chart.getByRole("button", { name: "Add", exact: true }).click();
    await chart.getByRole("button", { name: "Done" }).click();
  }
  const modules = page.getByRole("list", { name: "Modules on Overview" });
  await expect(modules).toContainText("Sessions by GA4 channel");
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published as version 1.")).toBeVisible();

  await page.getByRole("link", { name: "View report" }).click();
  await expect(page.getByRole("list", { name: "Sessions by GA4 channel" })).toContainText(
    "Organic Search",
  );
  await expect(page.getByText("can't be split or filtered by it").first()).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "report-ga4-channel");
});

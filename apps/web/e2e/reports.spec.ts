import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo } from "./fixtures.ts";
import { expectAccessible, followMenuLink, screenshot, useTheme } from "./support.ts";

// A saved report on the demo brand, written straight to the table: the builder comes later. Specs
// only read it, so the phone and desktop runs share it. Its id and name are the spec's own.
const REPORT_ID = "8d1c3f0e-5a7b-4c2d-9e6f-0e2e0e2e0301";
const NAME = "E2E report view";
const REPORTS = `/w/demo/b/${DEMO_BRAND_ID}/reports`;
const REPORT = `${REPORTS}/${REPORT_ID}`;

const definition = {
  version: 1,
  controls: [
    { id: "dates", type: "date_range", default: "last_month", interactive: true },
    { id: "vs", type: "compare", default: "previous_period", interactive: true },
    { id: "platform", type: "filter", dimension: "platform", default: [], interactive: true },
    {
      id: "campaign",
      type: "filter",
      label: "Campaign",
      dimension: "campaign_name",
      default: [],
      interactive: false,
    },
  ],
  tabs: [
    {
      id: "summary",
      name: "Summary",
      modules: [
        {
          id: "headline",
          type: "kpis",
          title: "Headline",
          // Each metric on its one source (ADR 0042).
          metrics: ["revenue@shopify", "orders@shopify", "spend@google-ads", "spend@meta-ads"],
          targets: true,
          spark: true,
        },
        { id: "trend", type: "chart", chart: "line", metrics: ["revenue@shopify"], width: "half" },
        // A row per platform, each column one source's spend: never added together (ADR 0042).
        {
          id: "by-platform",
          type: "table",
          title: "Spend by platform",
          rows: { breakdown: "platform" },
          metrics: ["spend@google-ads", "spend@meta-ads"],
          width: "half",
        },
        {
          id: "note",
          type: "text",
          title: "What happened",
          body: "Spend moved to search.\n\n<b>Not bold</b>",
        },
      ],
    },
    {
      id: "paid",
      name: "Paid media",
      modules: [
        {
          id: "platforms",
          type: "table",
          title: "By platform",
          rows: { breakdown: "platform" },
          metrics: ["spend@google-ads", "spend@meta-ads", "clicks@google-ads", "clicks@meta-ads"],
          totals: true,
        },
        { id: "goals", type: "targets" },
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

test("Reports in the brand's menu lists its reports and opens one", async ({ page }) => {
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID}`);
  await followMenuLink(page, "Reports");
  await expect(page).toHaveURL(new RegExp(`${REPORTS}$`));
  await page.getByRole("link", { name: new RegExp(NAME) }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(NAME);
  await expect(page.getByRole("heading", { name: "Headline" })).toBeVisible();
  await expect(page.getByText("Revenue · Shopify", { exact: true }).first()).toBeVisible();
  const bars = page.getByRole("region", { name: "Spend by platform" });
  await expect(bars.getByRole("rowheader", { name: "Google Ads" })).toBeVisible();
  await expect(bars.getByRole("rowheader", { name: "Meta Ads" })).toBeVisible();
  // Text is text: markup in it is shown, never rendered.
  await expect(page.getByText("<b>Not bold</b>")).toBeVisible();
  // A locked control is a statement, not a picker.
  await expect(page.getByRole("list", { name: "Fixed for this report" })).toHaveText(
    "Campaign: All",
  );
});

test("a viewer narrows by platform, and the pick travels in the link", async ({ page }) => {
  await page.goto(REPORT);
  await page.getByText("All", { exact: true }).click();
  await page.getByRole("checkbox", { name: "Meta Ads" }).check();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/c=/);
  const bars = page.getByRole("region", { name: "Spend by platform" });
  await expect(bars.getByRole("rowheader", { name: "Meta Ads" })).toBeVisible();
  await expect(bars.getByRole("rowheader", { name: "Google Ads" })).toHaveCount(0);
  await page.reload();
  await expect(
    page
      .getByRole("region", { name: "Spend by platform" })
      .getByRole("rowheader", { name: "Google Ads" }),
  ).toHaveCount(0);
  // Back to the view before the pick: the controls show it again, not the pick.
  await page.goBack();
  await expect(
    page
      .getByRole("region", { name: "Spend by platform" })
      .getByRole("rowheader", { name: "Google Ads" }),
  ).toBeVisible();
  await expect(page.getByRole("group", { name: "Platform" })).toContainText("All");
});

test("a link can't change a locked control", async ({ page }) => {
  const c = encodeURIComponent(JSON.stringify({ campaign: ["nothing like this"] }));
  await page.goto(`${REPORT}?c=${c}`);
  const bars = page.getByRole("region", { name: "Spend by platform" });
  await expect(bars.getByRole("rowheader", { name: "Google Ads" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Fixed for this report" })).toHaveText(
    "Campaign: All",
  );
});

test("tabs open in place and keep the view", async ({ page }) => {
  await page.goto(REPORT);
  await page.getByRole("link", { name: "Paid media" }).click();
  await expect(page).toHaveURL(/tab=paid/);
  const table = page.getByRole("region", { name: "By platform" });
  await expect(table.getByRole("row", { name: /^Total/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Targets" })).toBeVisible();
});

test("a module's numbers download as CSV, for the view on screen", async ({ page }) => {
  await page.goto(`${REPORT}?tab=paid`);
  const link = page.getByRole("link", { name: "Download By platform as CSV" });
  const href = await link.getAttribute("href");
  expect(href).toContain("module=platforms");
  const res = await page.request.get(href ?? "");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("text/csv");
  expect(res.headers()["content-disposition"]).toContain("e2e-report-view-by-platform.csv");
  const text = await res.text();
  expect(text.startsWith("\uFEFF")).toBe(true);
  const lines = text.slice(1).trim().split("\r\n");
  // Each column names its source (ADR 0042).
  expect(lines[0]).toMatch(
    /^Platform,Spend \(Google Ads\),Spend \(Meta Ads\),Clicks \(Google Ads\),Clicks \(Meta Ads\),/,
  );
  expect(lines.some((l) => l.startsWith("Google Ads,"))).toBe(true);
  expect(lines.at(-1)).toMatch(/^Total,/);
  // Targets have no numbers to download.
  await expect(page.getByRole("link", { name: /Download Targets/ })).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`a saved report's header buttons are all one size, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(REPORT);
    const header = page.getByRole("heading", { level: 1, name: NAME }).locator("xpath=../..");
    const buttons = [
      header.getByRole("link", { name: "Edit", exact: true }),
      header.getByRole("button", { name: "Share", exact: true }),
      header.getByRole("button", { name: /^Duplicate/ }),
      header.getByRole("button", { name: "Print or save as PDF" }),
    ];
    const heights = [];
    for (const b of buttons) {
      await expect(b).toBeVisible();
      heights.push((await b.boundingBox())?.height);
    }
    // The kit's small button, as on every other page header.
    expect(heights).toEqual(buttons.map(() => 32));
    await expectAccessible(page);
    await screenshot(page, info, `saved-report-header-${theme}`, { fullPage: false });
  });

  test(`a saved report is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(REPORT);
    await expect(page.getByRole("img", { name: /Revenue/ }).locator("svg")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `saved-report-${theme}`);
    await page.goto(`${REPORT}?tab=paid`);
    await expect(page.getByRole("region", { name: "By platform" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `saved-report-paid-${theme}`);
  });
}

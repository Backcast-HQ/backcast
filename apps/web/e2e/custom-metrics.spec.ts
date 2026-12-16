import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot } from "./support.ts";

// Custom metrics on the Fields page (ADR 0044, Decision 9), behind BACKCAST_CUSTOM_METRICS and
// BACKCAST_SOURCED_METRICS, which the Playwright config turns on. Each Playwright project puts in
// and takes out its own metrics and blends, keyed e2emetrics_<project>_…, so phone and desktop
// never change each other's.
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;
const prefix = (project: string) => `e2emetrics_${project}_`;

/** Takes out this project's custom metrics and blends, so other specs' pages never show them. */
const removeOwn = (project: string) =>
  inDemo(async (c) => {
    // By the exact prefix: in a like pattern, `_` would match any character. A blend may read a
    // custom metric, so blends go first.
    await c.query("delete from blends where starts_with(key, $1)", [prefix(project)]);
    await c.query("delete from custom_metrics where starts_with(key, $1)", [prefix(project)]);
  });

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info.project.name);
});

async function openBuilder(page: Page) {
  await page.goto(FIELDS);
  const dialog = page.getByRole("dialog", { name: "New metric" });
  await clickUntilShown(page.getByRole("button", { name: "New metric" }), dialog);
  return dialog;
}

const name = (dialog: ReturnType<Page["getByRole"]>, label: string, key: string) =>
  dialog
    .getByLabel("Name")
    .fill(label)
    .then(() => dialog.getByLabel("Key").fill(key));

test("a filtered metric counts only the rows its conditions keep, and shows like any metric", async ({
  page,
}, info) => {
  const label = `E2E metrics ${info.project.name} brand spend`;
  const key = `${prefix(info.project.name)}brand_spend`;
  const dialog = await openBuilder(page);
  await name(dialog, label, key);
  await dialog.getByLabel("Filter a metric").check();

  // Saving with nothing chosen is held back, with the problem on the metric.
  await dialog.getByRole("button", { name: "Save metric" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/Fix the marked problems first/);

  await dialog.getByLabel("Metric to filter").selectOption("spend@google-ads");
  const conditions = dialog.getByRole("group", { name: /For Google Ads data/ });
  await conditions.getByLabel("Condition 1: value").fill("brand");
  // The server says what it saves as: a metric of Google Ads, and its unit is what it adds up.
  await expect(dialog.getByText(`metric.${key}@google-ads`)).toBeVisible();
  await expect(dialog.getByLabel("Its value is")).toHaveValue("currency");
  await expectAccessible(page);
  await screenshot(page, info, "custom-metrics-builder-light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "custom-metrics-builder-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await dialog.getByRole("button", { name: "Save metric" }).click();
  await expect(dialog).toBeHidden();

  const card = page.getByRole("region", { name: label, exact: true });
  await expect(card.getByText(`metric.${key}@google-ads`)).toBeVisible();
  // The badge naming its one source.
  await expect(card.getByText("Reads Google Ads", { exact: true })).toBeVisible();
  await expect(
    card.getByText("Made of: Spend · Google Ads where Campaign name contains “brand”"),
  ).toBeVisible();
  await expect(card.locator("dl")).toContainText(/Made:.*by E2E Owner/);
  await card.getByText("Change log (1)").click();
  await expectAccessible(page);
  await card.scrollIntoViewIfNeeded();
  await screenshot(page, info, "custom-metrics-card-light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "custom-metrics-card-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  // Archived, it leaves the list and comes back, each change logged.
  await card.getByRole("button", { name: "Archive" }).click();
  await page.getByText(/Archived metrics \(\d+\)/).click();
  await card.getByRole("button", { name: "Restore" }).click();
  await expect(card.getByRole("button", { name: "Archive" })).toBeVisible();
  await expect(card.getByText("Change log (3)")).toBeVisible();
});

test("a calculation over two sources is a blend, which the builder says before saving", async ({
  page,
}, info) => {
  const label = `E2E metrics ${info.project.name} spend per order`;
  const key = `${prefix(info.project.name)}spend_per_order`;
  const dialog = await openBuilder(page);
  await name(dialog, label, key);
  await dialog.getByLabel("First").selectOption("spend@google-ads");
  await dialog.getByLabel("Then", { exact: true }).selectOption("divide");
  await dialog.getByLabel("Second").selectOption("orders@google-ads");
  await expect(dialog.getByText(`metric.${key}@google-ads`)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save metric" })).toBeVisible();

  // A second source in it turns it into a blend, said above the button.
  await dialog.getByLabel("Second").selectOption("orders@shopify");
  await expect(dialog.getByText(/so it will be a blend/)).toBeVisible();
  await expect(dialog.getByText(`blend.${key}`)).toBeVisible();
  // A quotient's unit is the team's to choose.
  await dialog.getByLabel("Its value is").selectOption("currency");
  await expectAccessible(page);
  await screenshot(page, info, "custom-metrics-blend-light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "custom-metrics-blend-dark");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await dialog.getByRole("button", { name: "Save blend" }).click();
  await expect(dialog).toBeHidden();

  // Saved as a blend, with each source's part beside it.
  const card = page.getByRole("region", { name: label, exact: true });
  await expect(card.getByText("Blend", { exact: true })).toBeVisible();
  await expect(card.getByText(`blend.${key}`)).toBeVisible();
  const parts = card.getByRole("region", { name: `${label} parts` });
  await expect(parts.getByRole("rowheader", { name: "Spend · Google Ads" })).toBeVisible();
  await expect(parts.getByRole("rowheader", { name: "Orders · Shopify" })).toBeVisible();
  await expectAccessible(page);
});

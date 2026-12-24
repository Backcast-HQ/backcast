import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot } from "./support.ts";

// Metric templates on the Fields page (ADR 0045, amended at build): a list a person opens and
// picks from, saved only when they save, as their own custom metric. Each Playwright project saves
// its own, keyed e2etemplates_<project>_…, so phone and desktop never change each other's.
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;
const prefix = (project: string) => `e2etemplates_${project}_`;

const removeOwn = (project: string) =>
  inDemo(async (c) => {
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

test("a template saves as the team's own custom metric, with the ad platforms they ticked", async ({
  page,
}, info) => {
  const label = `E2E templates ${info.project.name} ROAS`;
  const key = `${prefix(info.project.name)}roas`;
  await page.goto(`${FIELDS}?tab=metrics`);
  const dialog = page.getByRole("dialog", { name: "Metric templates" });
  await clickUntilShown(page.getByRole("button", { name: "Metric templates" }), dialog);

  // One variant per source; one whose source the demo lacks is grayed, saying what to connect.
  await expect(dialog.getByText("ROAS (Shopify sales)")).toBeVisible();
  await expect(dialog.getByText("ROAS (GA4 sales)")).toBeVisible();
  const grayed = dialog.getByText("Connect HubSpot to use");
  await grayed.scrollIntoViewIfNeeded();
  await expect(grayed).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "metric-templates-list-light", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "metric-templates-list-dark", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  // SMS has its own group after Email (ADR 0058): the demo's Klaviyo can use its variants, and
  // Omnisend's are grayed.
  await expect(dialog.getByRole("heading", { name: "SMS", exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Use Revenue per SMS delivered (Klaviyo)" }),
  ).toBeVisible();
  const omnisend = dialog.getByText("Connect Omnisend to use").last();
  await omnisend.scrollIntoViewIfNeeded();
  await expect(omnisend).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "metric-templates-sms-light", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "metric-templates-sms-dark", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await dialog.getByRole("button", { name: "Use ROAS (Shopify sales)" }).click();
  const form = page.getByRole("dialog", { name: "ROAS (Shopify sales)" });
  const platforms = form.getByRole("group", { name: "Add up these ad platforms" });
  // Every ad platform the brand has is ticked, and nothing is saved until the person saves.
  await expect(platforms.getByLabel("Google Ads")).toBeChecked();
  await expect(platforms.getByLabel("Meta Ads")).toBeChecked();
  await platforms.getByLabel("Google Ads").uncheck();
  await platforms.getByLabel("Meta Ads").uncheck();
  await form.getByRole("button", { name: "Save metric" }).click();
  await expect(form.getByText("Tick at least one ad platform.")).toBeVisible();
  await platforms.getByLabel("Meta Ads").check();
  await form.getByLabel("Name").fill(label);
  await form.getByLabel("Key").fill(key);
  await expectAccessible(page);
  await screenshot(page, info, "metric-templates-form-light", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "metric-templates-form-dark", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await form.getByRole("button", { name: "Save metric" }).click();
  await expect(form).toBeHidden();

  // An ordinary custom metric across two sources, built from the template's formula.
  const card = page.getByRole("region", { name: label, exact: true });
  await expect(card.getByText(`metric.${key}`, { exact: true })).toBeVisible();
  await expect(card.getByText("Reads Meta Ads, Shopify", { exact: true })).toBeVisible();
});

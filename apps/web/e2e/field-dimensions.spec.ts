import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot } from "./support.ts";

// A field over a source's own dimension (ADR 0043, step 1), behind BACKCAST_LOOKUP_TABLES, which
// the Playwright config turns on. Each project makes and removes its own field, keyed
// e2edims_<project>_…, so phone and desktop never change each other's.
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;
const keyFor = (project: string) => `e2edims_${project}_page_kind`;
const labelFor = (project: string) => `E2E ${project} page kind`;

const removeOwn = (project: string) =>
  inDemo((c) =>
    c
      .query("delete from custom_dimensions where key = $1", [keyFor(project)])
      .then(() => undefined),
  );

test.beforeEach(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await removeOwn(info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeOwn(info.project.name);
});

test("a field over the page previews each page by its views, and keeps the rest as they are", async ({
  page,
}, info) => {
  await page.goto(FIELDS);
  const dialog = page.getByRole("dialog", { name: "New field" });
  await clickUntilShown(page.getByRole("button", { name: "New field" }), dialog);
  await dialog.getByLabel("Name").fill(labelFor(info.project.name));
  await dialog.getByLabel("Key").fill(keyFor(info.project.name));

  // The rule reads GA4's page; the fallback keeps the page as it is.
  const condition = dialog.getByRole("group", { name: "Rule 1, condition 1" });
  // Every dimension the brand's sources carry, labeled by source.
  const field = condition.getByLabel("Rule 1, condition 1: field");
  for (const name of ["Page · Google Analytics 4", "Country · Google Analytics 4, Shopify"]) {
    await expect(field.locator("option", { hasText: new RegExp(`^${name}$`) })).toHaveCount(1);
  }
  await field.selectOption("web.page");
  await condition.getByLabel("Rule 1, condition 1: test").selectOption("starts_with");
  await condition.getByLabel("Rule 1, condition 1: value").fill("/blog/");
  await dialog.getByLabel("Then the value is: text").fill("Blog");
  await dialog.getByLabel("When no rule matches, the value is: kind").selectOption("whole");
  await dialog.getByLabel("When no rule matches, the value is: field").selectOption("web.page");

  const preview = dialog.getByRole("region", { name: "Preview" });
  const views = preview.getByRole("region", { name: "Google Analytics 4: Page views by Page" });
  await expect(views.getByRole("rowheader", { name: "Blog" })).toBeVisible();
  await expect(views.getByRole("rowheader", { name: "/cart" })).toBeVisible();
  await expect(views.getByRole("columnheader", { name: "Page views" })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "fields-dimension-editor");
  // On a phone the preview sits below the rules: show it too.
  await views.scrollIntoViewIfNeeded();
  await screenshot(page, info, "fields-dimension-preview", { fullPage: false });

  await dialog.getByRole("button", { name: "Save field" }).click();
  await expect(dialog).toBeHidden();
  const card = page.getByRole("region", { name: labelFor(info.project.name) });
  await expect(card.locator("dl")).toContainText(/Reads:\s*Page/);
  await card.getByText("1 rule", { exact: true }).click();
  await expect(card.getByText("Otherwise: Page as it is")).toBeVisible();
  await expect(
    card
      .getByRole("region", { name: "Google Analytics 4: Page views by Page" })
      .getByRole("rowheader", {
        name: "Blog",
      }),
  ).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await expectAccessible(page);
  await screenshot(page, info, "fields-dimension-card", { fullPage: false });
});

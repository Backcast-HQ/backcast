import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { CREATED_PREFIX, fixtureGoals, resetEngagementFixtures } from "./goal-fixtures.ts";
import {
  expectAccessible,
  expectFocusKept,
  followMenuLink,
  screenshot,
  toast,
  useTheme,
} from "./support.ts";

// The demo brand's engagements: a fixture engagement per Playwright project, and any the specs
// make (named with CREATED_PREFIX, removed on reset).
const BASE = `/w/demo/b/${DEMO_BRAND_ID}`;
const ENGAGEMENTS = `${BASE}/engagements`;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await resetEngagementFixtures(info.project.name);
});

test.afterAll(async ({ request: _ }, info) => {
  await resetEngagementFixtures(info.project.name);
});

for (const theme of ["light", "dark"] as const) {
  test(`the engagements and an engagement are accessible in ${theme} mode`, async ({
    page,
  }, info) => {
    const f = fixtureGoals(info.project.name);
    await useTheme(page, theme);
    await page.goto(BASE);
    await followMenuLink(page, "Engagements");
    // The first visit to a route compiles it on the dev server, which takes a while under load.
    await expect(page.getByRole("heading", { level: 1, name: "Engagements" })).toBeVisible({
      timeout: 20_000,
    });
    const list = page.getByRole("list", { name: "Engagements", exact: true });
    await expect(list.getByRole("link").filter({ hasText: f.engagement.name })).toContainText(
      /Nov 1\s–\s30, 2026 · \d+ efforts?/,
    );
    await expectAccessible(page);
    await screenshot(page, info, `engagements-${theme}`);

    await page.goto(`${ENGAGEMENTS}/${f.engagement.id}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(f.engagement.name);
    await page.getByText("Edit engagement").click();
    await expectAccessible(page);
    await screenshot(page, info, `engagement-${theme}`);
  });
}

test("an admin adds, edits and archives an engagement", async ({ page }, info) => {
  const name = `${CREATED_PREFIX} (${info.project.name})`;
  await page.goto(ENGAGEMENTS);

  // An end before the start is refused in words, and what was typed stays.
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Starts").fill("2026-03-01");
  await page.getByLabel("Ends").fill("2026-02-01");
  await page.getByRole("button", { name: "Add engagement" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "The end date is before the start date.",
  );
  await expect(page.getByLabel("Name")).toHaveValue(name);
  await page.getByLabel("Ends").fill("2026-05-31");
  await page.getByRole("button", { name: "Add engagement" }).click();

  // It opens on its own page, after a redirect that renders it on the dev server: slow under load.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name, { timeout: 20_000 });
  await expect(page.getByText(/Mar 1\s–\sMay 31, 2026/)).toBeVisible();
  await expect(page.getByText("No efforts in it yet")).toBeVisible();

  // Rename it.
  await page.getByText("Edit engagement").click();
  await page.getByLabel("Name").fill(`${name} renamed`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${name} renamed`);
  // A toast says so, and the edit closes.
  await expect(toast(page)).toHaveText(`Engagement “${name} renamed” saved.`);
  await expect(page.getByRole("button", { name: "Save" })).toBeHidden();

  // Archive it: it moves under Archived.
  await page.getByText("Edit engagement").click();
  await page.getByRole("button", { name: "Archive engagement" }).click();
  await expect(toast(page)).toHaveText(`Engagement “${name} renamed” archived.`);
  await expect(page.getByText("Archived", { exact: true })).toBeVisible();
  await page.goto(ENGAGEMENTS);
  await expect(
    page.getByRole("list", { name: "Archived engagements" }).getByText(`${name} renamed`),
  ).toBeVisible();
});

test("an engagement's page links to efforts to add and to its own", async ({ page }, info) => {
  const f = fixtureGoals(info.project.name);
  const own = `${ENGAGEMENTS}/${f.engagement.id}`;
  // Add: the efforts not in an engagement, with this one picked to assign them to.
  await page.goto(own);
  await page.getByRole("link", { name: "Add efforts" }).click();
  await expect(page).toHaveURL(/\/efforts\?engagement=unassigned&assign=/, { timeout: 20_000 });
  await expect(page.getByLabel("Engagement", { exact: true })).toHaveValue("unassigned");
  await expect(page.getByLabel("Assign the ticked efforts to")).toHaveValue(f.engagement.id);
  // Remove: the efforts in it.
  await page.goto(own);
  await page.getByRole("link", { name: "Remove efforts" }).click();
  await expect(page).toHaveURL(new RegExp(`/efforts\\?engagement=${f.engagement.id}$`));
  await expect(page.getByLabel("Engagement", { exact: true })).toHaveValue(f.engagement.id);
});

test("an admin adds a target, changes its value, shares it and deletes it", async ({
  page,
}, info) => {
  const f = fixtureGoals(info.project.name);
  await page.goto(`${ENGAGEMENTS}/${f.engagement.id}`);
  const targets = page.getByRole("list", { name: "Targets" });

  // Add one: internal unless said otherwise, and it says so.
  await page.getByText("Add a target").click();
  await page.getByLabel("Metric").selectOption("revenue@shopify");
  await page.getByLabel("Value").fill("25,000");
  await page.getByLabel("From").fill("2026-11-01");
  await page.getByRole("button", { name: "Add target" }).click();
  // A toast says so, and the form closes.
  await expect(toast(page)).toHaveText("Target added.");
  await expect(page.getByRole("button", { name: "Add target" })).toBeHidden();
  const target = targets
    .getByRole("listitem")
    .filter({ hasText: "revenue from Shopify each month" });
  await expect(target).toContainText("Reach $25,000 revenue from Shopify each month");
  await expect(target).toContainText("Internal");
  // The engagement ran through November, so the target is judged on all of November, through the
  // semantic layer, with the status in words. (The demo store's November is well over $25,000.)
  await expect(target).toContainText(/Met\$[\d,]+ of \$25,000, Nov 1\s–\s30\./);
  // Checked and pictured with a target in place, in both themes.
  for (const theme of ["light", "dark"] as const) {
    await useTheme(page, theme);
    await page.reload();
    await target.locator("summary", { hasText: /^History/ }).click();
    await page.getByText("Add a target").click();
    await expectAccessible(page);
    // From the top: opening the disclosures scrolled the page, which tears a full-page picture.
    await page.evaluate(() => window.scrollTo(0, 0));
    await screenshot(page, info, `targets-${theme}`);
    await page.getByText("Add a target").click();
  }

  // Change the value from a day on: the old value stays in the history.
  await target.locator("summary", { hasText: /^Change/ }).click();
  await target.getByLabel("New value").fill("30000");
  await target.getByLabel("From").fill("2026-12-10");
  await target.getByRole("button", { name: "Change value" }).click();
  await expect(toast(page)).toHaveText("Target value changed.");
  await expect(target).toContainText("Reach $30,000 revenue from Shopify each month");
  // Changing it closed the disclosure, with focus back on its summary.
  await expect(target.locator("summary", { hasText: /^Change/ })).toBeFocused();
  await expect(target.getByRole("listitem")).toHaveText([
    /^\$30,000: From Dec 10, 2026$/,
    /^\$25,000: Nov 1\s–\sDec 9, 2026$/,
  ]);

  // Share it: only once the box saying so is ticked.
  await target.locator("summary", { hasText: /^Change/ }).click();
  await target
    .getByLabel("Anyone you report to will see this target and its value in their reports.")
    .check();
  await target.getByRole("button", { name: "Share it" }).click();
  await expect(target).toContainText("Shared");
  await expect(target).not.toContainText("Internal");

  // Delete it.
  await target.locator("summary", { hasText: /^Change/ }).click();
  await target.getByLabel(/^Delete it and its history/).check();
  await target.getByRole("button", { name: "Delete target" }).click();
  await expect(page.getByText("No targets yet.")).toBeVisible();
  await expectFocusKept(page);
});

test("an engagement that isn't the brand's is not found", async ({ page }) => {
  const missing = await page.goto(`${ENGAGEMENTS}/8d1c3f0e-5a7b-4c2d-9e6f-000000000000`);
  expect(missing?.status()).toBe(404);
  const malformed = await page.goto(`${ENGAGEMENTS}/not-an-id`);
  expect(malformed?.status()).toBe(404);
});

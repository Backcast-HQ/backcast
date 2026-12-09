import { expect, test } from "@playwright/test";
import { DEMO_CLIENT_ID, makeDemoAdmin } from "./fixtures.ts";
import { CREATED_PREFIX, fixtureGoals, resetEngagementFixtures } from "./goal-fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The demo client's engagements: a fixture engagement per Playwright project, and any the specs
// make (named with CREATED_PREFIX, removed on reset).
const BASE = `/w/demo/c/${DEMO_CLIENT_ID}`;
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
    await page
      .getByRole("navigation", { name: "Client" })
      .getByRole("link", { name: "Engagements" })
      .click();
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

  // It opens on its own page.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  await expect(page.getByText(/Mar 1\s–\sMay 31, 2026/)).toBeVisible();
  await expect(page.getByText("No efforts in it yet")).toBeVisible();

  // Rename it.
  await page.getByText("Edit engagement").click();
  await page.getByLabel("Name").fill(`${name} renamed`);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${name} renamed`);

  // Archive it: it moves under Archived.
  await page.getByRole("button", { name: "Archive engagement" }).click();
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

test("an engagement that isn't the client's is not found", async ({ page }) => {
  const missing = await page.goto(`${ENGAGEMENTS}/8d1c3f0e-5a7b-4c2d-9e6f-000000000000`);
  expect(missing?.status()).toBe(404);
  const malformed = await page.goto(`${ENGAGEMENTS}/not-an-id`);
  expect(malformed?.status()).toBe(404);
});

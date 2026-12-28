import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { fixtureGoals, resetFixtureGoals } from "./goal-fixtures.ts";
import { appMenu, expectAccessible, screenshot, toast, useTheme } from "./support.ts";

// The demo brand's efforts: its Google and Meta campaigns, Klaviyo campaigns and flows, which the
// demo load discovered, all unassigned. The change tests work on fixture efforts of their own.
const OVERVIEW = `/w/demo/b/${DEMO_BRAND_ID}`;
const EFFORTS = `${OVERVIEW}/efforts`;

const row = (page: Page, name: string) =>
  page.getByRole("list", { name: "Efforts" }).getByRole("listitem").filter({ hasText: name });

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await resetFixtureGoals(info.project.name);
});

test.afterAll(async ({ request: _ }, info) => {
  await resetFixtureGoals(info.project.name);
});

test("the brand's menu opens its efforts", async ({ page }) => {
  await page.goto(OVERVIEW);
  const menu = await appMenu(page);
  await expect(menu.getByRole("link", { name: "Overview", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await menu.getByRole("link", { name: "Efforts", exact: true }).click();
  // The first visit compiles the route on the dev server; the config's expect timeout covers it.
  await expect(page).toHaveURL(new RegExp(`${EFFORTS}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Efforts" })).toBeVisible();
  const after = await appMenu(page);
  await expect(after.getByRole("link", { name: "Efforts", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`the effort list is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(EFFORTS);
    await expect(row(page, "Search | Brand")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `efforts-${theme}`, { fullPage: false });
  });
}

test("it opens on the unassigned efforts, with channel, dates and campaigns", async ({ page }) => {
  await page.goto(EFFORTS);
  await expect(page.getByLabel("Engagement", { exact: true })).toHaveValue("unassigned");
  await expect(page.getByRole("status")).toContainText("not in an engagement");
  const brand = row(page, "Search | Brand");
  await expect(brand).toContainText("Paid search");
  await expect(brand).toContainText("From Dec 1, 2025");
  await expect(brand).toContainText("1 campaign");
  await expect(brand).toContainText("Unassigned");
});

test("the filters narrow the list and stay in the URL", async ({ page }) => {
  await page.goto(EFFORTS);
  await page.getByLabel("Channel").selectOption("paid_social");
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(page).toHaveURL(/channel=paid_social/);
  await expect(page.getByRole("list", { name: "Efforts" }).getByRole("listitem")).toHaveCount(2);
  await expect(row(page, "Retargeting | Cart viewers")).toBeVisible();

  await page.goto(`${EFFORTS}?engagement=all&channel=email&from=2026-11-10&to=2026-11-12`);
  // The Thursday newsletter of Nov 12 ran in that range; the one of Nov 3 didn't.
  await expect(row(page, "Newsletter 2026-11-12")).toBeVisible();
  await expect(row(page, "Newsletter 2026-11-03")).toHaveCount(0);

  // An empty list blames the filters, not the engagements, when filters emptied it.
  await page.goto(`${EFFORTS}?engagement=unassigned&channel=push`);
  await expect(page.getByText("No effort matches these filters.")).toBeVisible();
});

test("an admin restores, assigns, edits and archives efforts", async ({ page }, info) => {
  const f = fixtureGoals(info.project.name);
  const [a] = f.efforts;
  if (!a) throw new Error("no fixture effort");
  const status = page.getByRole("form", { name: "Change the ticked efforts" });

  // Restore it from the archive.
  await page.goto(`${EFFORTS}?engagement=all&channel=other&status=archived`);
  await row(page, a.name).getByRole("checkbox").check();
  await page.getByRole("button", { name: "Restore" }).click();
  await expect(toast(page)).toHaveText("Restored 1 effort.");

  // Assign it to the fixture engagement, once one is picked.
  await page.goto(`${EFFORTS}?engagement=unassigned&channel=other`);
  await row(page, a.name).getByRole("checkbox").check();
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(status.getByRole("alert")).toHaveText("Pick an engagement to assign them to.");
  // The refusal keeps the tick.
  await expect(row(page, a.name).getByRole("checkbox")).toBeChecked();
  await page.getByLabel("Assign the ticked efforts to").selectOption(f.engagement.id);
  await page.getByRole("button", { name: "Assign", exact: true }).click();
  await expect(toast(page)).toHaveText(`Assigned 1 effort to “${f.engagement.name}”.`);
  await page.goto(`${EFFORTS}?engagement=${f.engagement.id}`);
  await expect(row(page, a.name)).toContainText(f.engagement.name);

  // Rename it and set its dates; an end before the start is refused in words.
  const renamed = `${a.name} renamed`;
  const target = row(page, a.name);
  await target.getByText("Edit name and dates").click();
  await target.getByLabel("Name").fill(renamed);
  await target.getByLabel("Ends").fill("2026-11-01");
  await target.getByRole("button", { name: "Save" }).click();
  await expect(target.getByRole("alert")).toHaveText("The end date is before the start date.");
  await target.getByLabel("Ends").fill("2026-11-25");
  await target.getByRole("button", { name: "Save" }).click();
  // Saved: a toast says so, and the edit closes.
  await expect(toast(page)).toHaveText(`Effort “${renamed}” saved.`);
  await expect(row(page, renamed).getByRole("textbox", { name: "Name" })).toBeHidden();
  await expect(row(page, renamed)).toContainText(/Nov 2\s–\s25, 2026/);

  // Archive it.
  await row(page, renamed).getByRole("checkbox").check();
  await page.getByRole("button", { name: "Archive" }).click();
  await expect(toast(page)).toHaveText("Archived 1 effort.");
  await page.goto(`${EFFORTS}?engagement=${f.engagement.id}`);
  await expect(row(page, renamed)).toHaveCount(0);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the bulk bar still restores and archives", async ({ page }, info) => {
    const [, b] = fixtureGoals(info.project.name).efforts;
    if (!b) throw new Error("no fixture effort");
    await page.goto(`${EFFORTS}?engagement=all&channel=other&status=archived`);
    await row(page, b.name).getByRole("checkbox").check();
    await page.getByRole("button", { name: "Restore" }).click();
    await page.goto(`${EFFORTS}?engagement=all&channel=other`);
    await row(page, b.name).getByRole("checkbox").check();
    await page.getByRole("button", { name: "Archive" }).click();
    await page.goto(`${EFFORTS}?engagement=all&channel=other`);
    await expect(row(page, b.name)).toHaveCount(0);
  });
});

test("a brand that isn't in the workspace is not found", async ({ page }) => {
  const missing = await page.goto("/w/demo/b/8d1c3f0e-5a7b-4c2d-9e6f-000000000000/efforts");
  expect(missing?.status()).toBe(404);
});

import { expect, test } from "@playwright/test";
import {
  addRemoveFixture,
  FIXTURE_CONNECTIONS,
  REMOVE_FIXTURES,
  removeFixtureRows,
  removeFixtureState,
  makeDemoAdmin,
  resetFixtureConnections,
  SYNC_FIXTURE,
} from "./fixtures.ts";
import { expectAccessible, followMenuLink, screenshot, useTheme, toast } from "./support.ts";

// The demo brand's connections: the six accounts the demo loaded, with streams synced but no login
// (the demo never calls a platform), so each says "Loaded" and never that it needs one, plus two
// fixture connections the switch test changes.
const BRAND = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002";
const OVERVIEW = `/w/demo/b/${BRAND}`;
const CONNECTIONS = `${OVERVIEW}/connections`;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
  await resetFixtureConnections();
});

test.afterAll(async () => {
  await resetFixtureConnections();
});

test("the brand's menu opens its connections", async ({ page }) => {
  await page.goto(OVERVIEW);
  await followMenuLink(page, "Connections");
  await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Connections" })).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the Connections page is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(CONNECTIONS);
    const list = page.getByRole("list", { name: "Connections" });
    // At least nine: the other project's removal spec may have added its connection for a moment.
    await expect(list.locator("> li").nth(8)).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `connections-${theme}`);
  });
}

test("the demo's connections, with no login, never count as down", async ({ page }) => {
  // The banner may list other specs' down fixtures, but never one of the demo's six.
  for (const path of [OVERVIEW, CONNECTIONS]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(
      page.locator('a[href*="#connection-8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de1"]'),
    ).toHaveCount(0);
  }
});

test("each connection shows its account, zone, currency and streams", async ({ page }) => {
  await page.goto(CONNECTIONS);
  const ads = page
    .getByRole("list", { name: "Connections" })
    .locator("> li")
    .filter({ hasText: "555-000-1234" });
  await expect(ads).toContainText("Google Ads");
  await expect(ads).toContainText("America/New York · USD");
  // No login at all isn't a fault: the demo's connections never ask for one.
  await expect(ads).toContainText("Loaded");
  await expect(ads).toContainText("No login is linked, so it doesn't sync.");
  await expect(ads).not.toContainText("Needs a login");
  await expect(ads).toContainText(/Last synced \w+ \d+/);
  await expect(ads.getByRole("switch", { name: "Load new data" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});

test("a connection whose days are in another zone says so once (ADR 0028)", async ({ page }) => {
  await page.goto(CONNECTIONS);
  const list = page.getByRole("list", { name: "Connections" }).locator("> li");
  const note = "Each one counts as the brand's day of the same date.";
  // Search Console counts its days in Pacific time, whatever the site.
  const search = list.filter({ hasText: "sc-domain:fernhill.example" });
  await expect(search).toContainText("America/Los Angeles · USD");
  await expect(search).toContainText(
    `The platform counts its days in America/Los Angeles. ${note}`,
  );
  await expect(list.filter({ hasText: "555-000-1234" })).not.toContainText(note);
  // The Overview doesn't repeat it.
  await page.goto(OVERVIEW);
  await expect(page.getByText(/days may be a few hours off|counts its days in/)).toHaveCount(0);
});

test("an admin turns loading and reporting off and on again", async ({ page }, info) => {
  await page.goto(CONNECTIONS);
  const project = info.project.name === "phone" ? "phone" : "desktop";
  const card = page
    .getByRole("list", { name: "Connections" })
    .locator("> li")
    .filter({ hasText: FIXTURE_CONNECTIONS[project].account });
  const loading = card.getByRole("switch", { name: "Load new data" });
  const name = await card.locator("h2").innerText();
  await loading.click();
  // The toast comes with the answer, before the page it refreshes.
  await expect(toast(page)).toHaveText(`Load new data turned off for “${name}”.`);
  await expect(loading).toHaveAttribute("aria-checked", "false");
  await expect(card).toContainText("Paused");
  await loading.click();
  await expect(loading).toHaveAttribute("aria-checked", "true");
  await expect(card).not.toContainText("Paused");
  const reports = card.getByRole("switch", { name: "Use in reports" });
  await reports.click();
  await expect(reports).toHaveAttribute("aria-checked", "false");
  await reports.click();
  await expect(toast(page)).toHaveText(`Use in reports turned on for “${name}”.`);
  await expect(reports).toHaveAttribute("aria-checked", "true");
});

test("an admin queues a sync of a connection the worker would sync", async ({ page }) => {
  await page.goto(CONNECTIONS);
  const cards = page.getByRole("list", { name: "Connections" }).locator("> li");
  const card = cards.filter({ hasText: SYNC_FIXTURE.name });
  await card.getByRole("button", { name: `Sync now: ${SYNC_FIXTURE.name}` }).click();
  // Queued, or already queued by the other project's run: never a failure.
  await expect(card.locator(`#sync-${SYNC_FIXTURE.id}`)).toHaveText(
    /^(Sync queued|A sync is already queued)/,
  );
  // The demo's own connections have no login, so they offer no sync.
  await expect(
    cards.filter({ hasText: "555-000-1234" }).getByRole("button", { name: /^Sync now/ }),
  ).toHaveCount(0);
});

test("an admin removes a connection and its data, after confirming", async ({ page }, info) => {
  const project = info.project.name === "phone" ? "phone" : "desktop";
  await addRemoveFixture(project);
  expect(await removeFixtureRows(project)).toBe(2);
  await page.goto(CONNECTIONS);
  const cards = page.getByRole("list", { name: "Connections" }).locator("> li");
  const card = cards.filter({ hasText: REMOVE_FIXTURES[project].account });
  const open = card.getByText("Remove…");
  await open.click();
  const confirm = card.getByRole("button", { name: "Remove connection and its data" });
  await expect(confirm).toBeVisible();
  await expect(card).toContainText("It can't be undone.");
  await expect(
    card.getByRole("checkbox", { name: /Also delete its logins that no other connection uses/ }),
  ).toBeChecked();
  await expectAccessible(page);
  // Canceling closes it again with nothing removed.
  await card.getByText("Cancel").click();
  await expect(confirm).toBeHidden();
  await open.click();
  await confirm.click();
  // Gone from the page at once; its data goes in a background job.
  await expect(card).toHaveCount(0);
  expect(await removeFixtureState(project)).toEqual({ live: false, purgeQueued: true });
  await expect(cards.filter({ hasText: "555-000-1234" })).toHaveCount(1);
});

test("a brand that isn't in the workspace has no connections page", async ({ page }) => {
  const missing = await page.goto("/w/demo/b/8d1c3f0e-5a7b-4c2d-9e6f-000000000000/connections");
  expect(missing?.status()).toBe(404);
});

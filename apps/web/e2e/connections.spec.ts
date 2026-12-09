import { expect, test } from "@playwright/test";
import {
  FIXTURE_CONNECTIONS,
  makeDemoAdmin,
  resetFixtureConnections,
  SYNC_FIXTURE,
} from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The demo client's connections: the six accounts the demo loaded, with streams synced but no login
// (the demo never calls a platform), so each says it needs one, plus two fixture connections the
// switch test changes.
const CLIENT = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002";
const OVERVIEW = `/w/demo/c/${CLIENT}`;
const CONNECTIONS = `${OVERVIEW}/connections`;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
  await resetFixtureConnections();
});

test.afterAll(async () => {
  await resetFixtureConnections();
});

test("the Overview links to the client's connections", async ({ page }) => {
  await page.goto(OVERVIEW);
  await page.getByRole("link", { name: "Connections" }).click();
  await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Connections" })).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the Connections page is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(CONNECTIONS);
    const list = page.getByRole("list", { name: "Connections" });
    await expect(list.locator("> li")).toHaveCount(9);
    await expectAccessible(page);
    await screenshot(page, info, `connections-${theme}`);
  });
}

test("each connection shows its account, zone, currency and streams", async ({ page }) => {
  await page.goto(CONNECTIONS);
  const ads = page
    .getByRole("list", { name: "Connections" })
    .locator("> li")
    .filter({ hasText: "555-000-1234" });
  await expect(ads).toContainText("Google Ads");
  await expect(ads).toContainText("America/New York · USD");
  await expect(ads).toContainText("Needs a login");
  await expect(ads).toContainText(/Last synced \w+ \d+/);
  await expect(ads.getByRole("switch", { name: "Load new data" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});

test("an admin turns loading and reporting off and on again", async ({ page }, info) => {
  await page.goto(CONNECTIONS);
  const project = info.project.name === "phone" ? "phone" : "desktop";
  const card = page
    .getByRole("list", { name: "Connections" })
    .locator("> li")
    .filter({ hasText: FIXTURE_CONNECTIONS[project].account });
  const loading = card.getByRole("switch", { name: "Load new data" });
  await loading.click();
  await expect(loading).toHaveAttribute("aria-checked", "false");
  await expect(card).toContainText("Paused");
  await loading.click();
  await expect(loading).toHaveAttribute("aria-checked", "true");
  await expect(card).not.toContainText("Paused");
  const reports = card.getByRole("switch", { name: "Use in reports" });
  await reports.click();
  await expect(reports).toHaveAttribute("aria-checked", "false");
  await reports.click();
  await expect(reports).toHaveAttribute("aria-checked", "true");
});

test("an admin queues a sync of a connection the worker would sync", async ({ page }) => {
  await page.goto(CONNECTIONS);
  const cards = page.getByRole("list", { name: "Connections" }).locator("> li");
  const card = cards.filter({ hasText: SYNC_FIXTURE.name });
  await card.getByRole("button", { name: `Sync now: ${SYNC_FIXTURE.name}` }).click();
  // Queued, or already queued by the other project's run: never a failure.
  await expect(card.getByRole("status")).toHaveText(/^(Sync queued|A sync is already queued)/);
  // CSV isn't a platform the worker runs, and the demo's own connections have no login, so
  // neither offers a sync.
  for (const text of [FIXTURE_CONNECTIONS.phone.account, "555-000-1234"]) {
    await expect(
      cards.filter({ hasText: text }).getByRole("button", { name: /^Sync now/ }),
    ).toHaveCount(0);
  }
});

test("a client that isn't in the workspace has no connections page", async ({ page }) => {
  const missing = await page.goto("/w/demo/c/8d1c3f0e-5a7b-4c2d-9e6f-000000000000/connections");
  expect(missing?.status()).toBe(404);
});

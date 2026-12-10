import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  clearWaitingSyncs,
  ensureHealthFixture,
  HEALTH_FIXTURES,
  makeDemoAdmin,
  resetHealthFixture,
} from "./fixtures.ts";
import { expectAccessible, openMenu, screenshot, toast, useTheme } from "./support.ts";

// The workspace's Health page: every connection across the demo's brands. The demo's own
// connections have no login at all, so they say "Loaded" and never need one or count as down
// (other specs' alert fixtures may briefly need one); each project's fixture is failing, with a stored
// error, a working login and Sync now.
const HEALTH = "/w/demo/health";
const BRAND = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002";

const projectOf = (name: string) => (name === "phone" ? "phone" : "desktop");
const rows = (page: Page) => page.getByRole("table", { name: "Connections" }).locator("tbody > tr");

/** The row's actions sit in a disclosure, so open it before clicking one. */
async function openActions(row: Locator) {
  const details = row.locator("details");
  if ((await details.getAttribute("open")) === null) await details.locator("summary").click();
}

// Each project resets only its own fixture, so one project's reset never lands in the middle of
// the other's pause test. The accessibility check counts both, so the other's is made if missing.
test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await resetHealthFixture(projectOf(info.project.name));
  await ensureHealthFixture(projectOf(info.project.name) === "phone" ? "desktop" : "phone");
});

test.afterAll(async () => {
  await resetHealthFixture(projectOf(test.info().project.name));
});

test("the workspace menu links to Health", async ({ page }, info) => {
  await page.goto("/w/demo");
  const nav = info.project.name === "phone" ? await openMenu(page) : page;
  await nav.getByRole("link", { name: "Health" }).click();
  await expect(page).toHaveURL(new RegExp(`${HEALTH}$`));
  await expect(page.getByRole("heading", { level: 1, name: "Health" })).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the Health page is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(HEALTH);
    await expect(rows(page).filter({ hasText: "E2E health fixture" })).toHaveCount(2);
    await expectAccessible(page);
    await screenshot(page, info, `health-${theme}`);
  });
}

test("each connection shows its state, last sync, complete day and last error", async ({
  page,
}, info) => {
  await page.goto(HEALTH);
  const card = rows(page).filter({ hasText: HEALTH_FIXTURES[projectOf(info.project.name)].name });
  await expect(card).toContainText("Failing");
  await expect(card).toContainText("Klaviyo");
  // The oldest stream's last clean sync, in the brand's zone, named.
  await expect(card).toContainText("Dec 13, 9:00 AM EST");
  await expect(card).toContainText("Dec 12, 2026");
  await expect(card).toContainText("Last error (Campaign performance daily, Dec 14, 9:00 AM EST)");
  await expect(card).toContainText("The platform refused the request.");
  // The demo's connections have no login at all, which isn't a fault. (Other specs' loginless
  // fixtures are CSV files, and may be paused.)
  const noLogin = rows(page).filter({ hasText: "No login is linked, so it doesn't sync." });
  await expect(noLogin.filter({ hasText: "Google Ads" }).first()).toContainText("Loaded");
  await expect(noLogin.filter({ hasText: "Needs a login" })).toHaveCount(0);
});

test("filters to the failing connections and to those needing a login", async ({ page }, info) => {
  const fixture = HEALTH_FIXTURES[projectOf(info.project.name)].name;
  await page.goto(HEALTH);
  const filters = page.getByRole("navigation", { name: "Show connections" });
  await filters.getByRole("link", { name: /^Failing/ }).click();
  await expect(page).toHaveURL(new RegExp(`${HEALTH}\\?show=failing$`));
  await expect(filters.getByRole("link", { name: /^Failing/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(rows(page).filter({ hasText: fixture })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: "Needs a login" })).toHaveCount(0);
  await screenshot(page, info, "health-failing");

  await filters.getByRole("link", { name: /^Needs a login/ }).click();
  await expect(page).toHaveURL(new RegExp(`${HEALTH}\\?show=login$`));
  await expect(filters.getByRole("link", { name: /^Needs a login/ })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(rows(page).filter({ hasText: fixture })).toHaveCount(0);
  // None of the demo's connections: having no login isn't needing one.
  await expect(page.getByRole("heading", { level: 1, name: "Health" })).toBeVisible();
  await expect(page.getByText("No login is linked, so it doesn't sync.")).toHaveCount(0);

  await filters.getByRole("link", { name: /^All/ }).click();
  await expect(rows(page).filter({ hasText: fixture })).toHaveCount(1);
});

test("an admin pauses and resumes loading, and queues a sync, from Health", async ({
  page,
}, info) => {
  const project = projectOf(info.project.name);
  await resetHealthFixture(project);
  const fixture = HEALTH_FIXTURES[project].name;
  await page.goto(HEALTH);
  const card = rows(page).filter({ hasText: fixture });
  await openActions(card);
  const loading = card.getByRole("switch", { name: "Load new data" });
  await loading.click();
  await expect(loading).toHaveAttribute("aria-checked", "false");
  await expect(card).toContainText("Paused");
  // A paused connection isn't offered a sync.
  await expect(card.getByRole("button", { name: /^Sync now/ })).toHaveCount(0);
  await loading.click();
  await expect(loading).toHaveAttribute("aria-checked", "true");
  await expect(card).toContainText("Failing");
  await card.getByRole("button", { name: `Sync now: ${fixture}` }).click();
  await expect(card.locator(`#sync-${HEALTH_FIXTURES[project].id}`)).toHaveText(
    /^(Sync queued|A sync is already queued)/,
  );
});

test("opens a connection on its brand's page, which shows the last error too", async ({
  page,
}, info) => {
  const f = HEALTH_FIXTURES[projectOf(info.project.name)];
  await page.goto(`${HEALTH}?show=failing`);
  const row = rows(page).filter({ hasText: f.name });
  await openActions(row);
  await row.getByRole("link", { name: `Open connection: ${f.name}` }).click();
  await expect(page).toHaveURL(new RegExp(`/w/demo/b/${BRAND}/connections#connection-${f.id}$`));
  const card = page.locator(`#connection-${f.id}`);
  await expect(card).toBeInViewport();
  await expect(card).toContainText("Last error (Campaign performance daily, Dec 14, 9:00 AM)");
  await expect(card).toContainText("The platform refused the request.");
  await screenshot(page, info, "connections-last-error");
});

test("an admin queues a backfill of a date range from Health", async ({ page }, info) => {
  const f = HEALTH_FIXTURES[projectOf(info.project.name)];
  await page.goto(`${HEALTH}?show=failing`);
  const card = rows(page).filter({ hasText: f.name });
  await openActions(card);
  await card.getByRole("button", { name: `Backfill: ${f.name}` }).click();
  const dialog = page.getByRole("dialog", { name: "Load days again" });
  await expect(dialog).toBeVisible();
  // The latest day is yesterday in the brand's zone; the default is the 30 days ending then,
  // and the earliest day twelve months back.
  const first = dialog.getByLabel("First day");
  const last = dialog.getByLabel("Last day");
  const yesterday = (await last.getAttribute("max")) ?? "";
  expect(yesterday).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  await expect(last).toHaveValue(yesterday);
  await expect(first).toHaveValue(shiftDay(yesterday, -29));
  await expect(first).toHaveAttribute("min", shiftDay(yesterday, -364));
  await dialog.getByRole("button", { name: "Last 3 months" }).click();
  await expect(first).toHaveValue(shiftDay(yesterday, -90));
  await expect(dialog.getByRole("button", { name: "Last 3 months" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expectAccessible(page);
  await screenshot(page, info, "backfill-dialog");
  // A range the wrong way round is refused, and the dialog stays open to fix it.
  await first.fill(shiftDay(yesterday, -1));
  await last.fill(shiftDay(yesterday, -9));
  await dialog.getByRole("button", { name: "Queue backfill" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/before the last/);
  // Nothing else waiting for this connection (no worker runs against the e2e database).
  await clearWaitingSyncs(f.id);
  await dialog.getByRole("button", { name: "Last 30 days" }).click();
  await dialog.getByRole("button", { name: "Queue backfill" }).click();
  await expect(dialog).toBeHidden();
  await expect(toast(page)).toHaveText(/^Backfill queued/);
  await expect(card.getByRole("button", { name: `Backfill: ${f.name}` })).toBeFocused();
  // Another waits its turn: one sync or backfill waits per connection.
  await card.getByRole("button", { name: `Backfill: ${f.name}` }).click();
  await dialog.getByRole("button", { name: "Queue backfill" }).click();
  await expect(dialog.getByRole("alert")).toHaveText(/already waiting/);
  await clearWaitingSyncs(f.id);
});

test("Cancel closes the backfill dialog without queuing anything", async ({ page }, info) => {
  const f = HEALTH_FIXTURES[projectOf(info.project.name)];
  await page.goto(`/w/demo/b/${BRAND}/connections`);
  const card = page.locator(`#connection-${f.id}`);
  await card.getByRole("button", { name: `Backfill: ${f.name}` }).click();
  const dialog = page.getByRole("dialog", { name: "Load days again" });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(/^Backfill queued/)).toHaveCount(0);
});

/** The calendar day `n` days from `day`. */
function shiftDay(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

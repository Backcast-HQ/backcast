import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  clearWaitingSyncs,
  ensureHealthFixture,
  HEALTH_FIXTURES,
  makeDemoAdmin,
  resetHealthFixture,
} from "./fixtures.ts";
import {
  clickUntilShown,
  expectAccessible,
  openMenu,
  screenshot,
  toast,
  useTheme,
} from "./support.ts";

// The workspace's Health page: every connection across the demo's brands. The demo's own
// connections have no login at all, so they say "Loaded" and never need one or count as down
// (other specs' alert fixtures may briefly need one); each project's fixture is failing, with a stored
// error, a working login and Sync now.
const HEALTH = "/w/demo/health";
const BRAND = "8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002";

const projectOf = (name: string) => (name === "phone" ? "phone" : "desktop");
const table = (page: Page) => page.getByRole("table", { name: "Connections" });
// The data rows: each has an actions row under it, which holds no row header.
const rows = (page: Page) =>
  table(page)
    .locator("tbody > tr")
    .filter({ has: page.getByRole("rowheader") });

/** A row's actions open in the row under it. Opens them, and returns that row. */
async function openActions(page: Page, name: string): Promise<Locator> {
  const button = table(page).getByRole("button", { name: `Actions: ${name}` });
  // Rendered by the server, so it's there before the page hydrates.
  const id = await button.getAttribute("aria-controls");
  const panel = page.locator(`[id="${id}"]`);
  // The button needs JavaScript: a click before hydration does nothing, so it clicks again.
  await clickUntilShown(button, panel);
  await expect(button).toHaveAttribute("aria-expanded", "true");
  return panel;
}

/** The cell of `row` under the column headed `header`, found by its position in the header row. */
async function cellUnder(page: Page, row: Locator, header: string): Promise<Locator> {
  const headers = await table(page).locator("thead th").allInnerTexts();
  const index = headers.findIndex((h) => h.trim() === header);
  expect(index, `a column headed ${header}`).toBeGreaterThanOrEqual(0);
  return row.locator(":scope > th, :scope > td").nth(index);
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
  // The row's header names the connection and its platform, and nothing else.
  await expect(card.getByRole("rowheader")).toContainText("Klaviyo");
  await expect(card.getByRole("rowheader")).not.toContainText("Last error");
  const state = await cellUnder(page, card, "State");
  await expect(state).toBeVisible();
  await expect(state).toContainText("Failing");
  await expect(state).toContainText("Last error (Campaign performance daily, Dec 14, 9:00 AM EST)");
  await expect(state).toContainText("The platform refused the request.");
  // The oldest stream's last clean sync, in the brand's zone, named: on a phone in one line under
  // the state, labelled; on a desktop in its own column.
  if (info.project.name === "phone") {
    await expect(
      state.getByText("Last synced Dec 13, 9:00 AM EST. Complete through Dec 12, 2026."),
    ).toBeVisible();
  } else {
    const synced = await cellUnder(page, card, "Last synced");
    await expect(synced).toBeVisible();
    await expect(synced).toHaveText("Dec 13, 9:00 AM EST");
    const complete = await cellUnder(page, card, "Complete through");
    await expect(complete).toBeVisible();
    await expect(complete).toHaveText("Dec 12, 2026");
    await expect(state.getByText(/^Last synced/)).toBeHidden();
  }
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
  const actions = await openActions(page, fixture);
  const loading = actions.getByRole("switch", { name: "Load new data" });
  await loading.click();
  await expect(loading).toHaveAttribute("aria-checked", "false");
  await expect(card).toContainText("Paused");
  // A paused connection isn't offered a sync, and its actions stay open through the refresh.
  await expect(actions.getByRole("button", { name: /^Sync now/ })).toHaveCount(0);
  await expect(actions).toBeVisible();
  await loading.click();
  await expect(loading).toHaveAttribute("aria-checked", "true");
  await expect(card).toContainText("Failing");
  await actions.getByRole("button", { name: `Sync now: ${fixture}` }).click();
  // Said in a toast, outside the actions, so closing them first doesn't lose it.
  await table(page)
    .getByRole("button", { name: `Actions: ${fixture}` })
    .click();
  await expect(actions).toBeHidden();
  await expect(toast(page)).toHaveText(/^(Sync queued|A sync is already queued)/);
});

test("opens a connection on its brand's page, which shows the last error too", async ({
  page,
}, info) => {
  const f = HEALTH_FIXTURES[projectOf(info.project.name)];
  await page.goto(`${HEALTH}?show=failing`);
  const actions = await openActions(page, f.name);
  await actions.getByRole("link", { name: `Open connection: ${f.name}` }).click();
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
  const card = await openActions(page, f.name);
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

test("a row's actions open under it, full width, and stay accessible", async ({ page }, info) => {
  const f = HEALTH_FIXTURES[projectOf(info.project.name)];
  await page.goto(`${HEALTH}?show=failing`);
  const actions = await openActions(page, f.name);
  await expect(actions.getByRole("switch", { name: "Load new data" })).toBeVisible();
  // The actions row has no header of its own, so its group names the connection.
  await expect(actions.getByRole("group", { name: `Actions: ${f.name}` })).toBeVisible();
  // The open actions don't widen the table: nothing scrolls sideways.
  const wrapper = table(page).locator("xpath=..");
  const { scroll, client } = await wrapper.evaluate((el) => ({
    scroll: el.scrollWidth,
    client: el.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client);
  const page_ = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    width: window.innerWidth,
  }));
  expect(page_.scroll).toBeLessThanOrEqual(page_.width);
  await expectAccessible(page);
  await screenshot(page, info, "health-actions-open");
});

/** The calendar day `n` days from `day`. */
function shiftDay(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

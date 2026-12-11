import { expect, test, type Page } from "@playwright/test";
import {
  lockReleaseCheck,
  makeMemberWorkspace,
  makeOwnedWorkspace,
  setReleaseCheck,
} from "./cleanup.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The update notice (issue #192). The e2e app runs as version 0.1.0 (BACKCAST_E2E_VERSION in
// playwright.config.ts), and this spec writes what the worker's daily check would have found.
// The row is the install's, so the notice would show on any page an owner or admin opens while
// it's there: the spec runs in projects of its own, after every other spec, and the setup step
// removes a row a stopped run left. It gives the e2e user a workspace it owns, since only owners
// and admins see the notice. On a local database it replaces the dev app's own row too, which the
// worker writes again on its next check.

const RUNNING = "0.1.0";
const LATEST = "0.2.0";

let owned: string | null = null;
let member: string | null = null;

test.beforeAll(async ({ request: _ }, info) => {
  const tag = `${info.project.name}-${Date.now().toString(36)}`;
  owned = await makeOwnedWorkspace(`upd-${tag}`);
  member = await makeMemberWorkspace(`upd-m-${tag}`);
});

// The row is the whole install's: the phone and desktop runs take turns with it, and each test
// removes it when done.
let unlock: (() => Promise<void>) | null = null;
test.beforeEach(async () => {
  unlock = await lockReleaseCheck();
});
test.afterEach(async () => {
  await setReleaseCheck(null);
  await unlock?.();
  unlock = null;
});

function slugs() {
  test.skip(!owned || !member, "needs DATABASE_SYSTEM_URL to make workspaces and the check's row");
  if (!owned || !member) throw new Error("unreachable");
  return { owned, member };
}

const notice = (page: Page) => page.getByRole("region", { name: "Update available" });
const security = (page: Page) => page.getByRole("region", { name: "Security update" });

async function open(page: Page, slug: string) {
  await page.goto(`/w/${slug}`);
  await expect(page.getByRole("heading", { level: 1, name: "Brands" })).toBeVisible();
}

for (const theme of ["light", "dark"] as const) {
  test(`owners see a quiet notice of a new version, in ${theme} mode`, async ({ page }, info) => {
    const { owned } = slugs();
    await setReleaseCheck({ latest: LATEST, security: null });
    await useTheme(page, theme);
    await open(page, owned);
    const region = notice(page);
    await expect(region).toContainText(`Backcast ${LATEST} is available.`);
    await expect(region).toContainText(`You’re on ${RUNNING}.`);
    await expect(region.getByRole("link", { name: "Release notes" })).toHaveAttribute(
      "href",
      `https://github.com/Backcast-HQ/backcast/releases/tag/v${LATEST}`,
    );
    await expect(region.getByRole("link", { name: "How to upgrade" })).toHaveAttribute(
      "href",
      "https://docs.backcasthq.com/get-started/upgrading",
    );
    await expect(security(page)).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `update-notice-${theme}`, { fullPage: false });
  });

  test(`a security release is a warning, in ${theme} mode`, async ({ page }, info) => {
    const { owned } = slugs();
    await setReleaseCheck({ latest: LATEST, security: LATEST });
    await useTheme(page, theme);
    await open(page, owned);
    const region = security(page);
    await expect(region).toContainText(`Security release: upgrade Backcast to ${LATEST}.`);
    await expect(region).toContainText(`A release since ${RUNNING}`);
    await expect(region.getByRole("button", { name: "Remind me tomorrow" })).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `update-notice-security-${theme}`, { fullPage: false });
  });
}

test("the quiet notice dismisses for good; a security one only until tomorrow", async ({
  page,
  context,
}) => {
  const { owned } = slugs();
  await setReleaseCheck({ latest: LATEST, security: null });
  await open(page, owned);
  // A click before the page hydrates does nothing: click until it's gone.
  await expect(async () => {
    if (await notice(page).isVisible()) await notice(page).getByRole("button").click();
    await expect(notice(page)).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await open(page, owned);
  await expect(notice(page)).toHaveCount(0);

  // A security release shows despite that dismissal, and putting it off lasts a day.
  await setReleaseCheck({ latest: LATEST, security: LATEST });
  await open(page, owned);
  await expect(security(page)).toBeVisible();
  await expect(async () => {
    if (await security(page).isVisible()) {
      await security(page).getByRole("button", { name: "Remind me tomorrow" }).click();
    }
    await expect(security(page)).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await open(page, owned);
  await expect(security(page)).toHaveCount(0);
  const snoozed = (await context.cookies()).find((c) => c.name === "backcast-security-snoozed");
  expect(snoozed?.value).toBe(LATEST);
  const hours = ((snoozed?.expires ?? 0) * 1000 - Date.now()) / 3_600_000;
  expect(hours).toBeGreaterThan(23);
  expect(hours).toBeLessThanOrEqual(24);
  await context.clearCookies({ name: "backcast-security-snoozed" });
  await context.clearCookies({ name: "backcast-update-dismissed" });
});

test("members never see it", async ({ page }) => {
  const { member } = slugs();
  await setReleaseCheck({ latest: LATEST, security: LATEST });
  await open(page, member);
  await expect(security(page)).toHaveCount(0);
  await expect(notice(page)).toHaveCount(0);
});

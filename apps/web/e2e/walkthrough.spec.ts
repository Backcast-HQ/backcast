import { expect, test, type Page } from "@playwright/test";
import {
  addWalkthroughInvitation,
  removeWalkthroughFixture,
  walkthroughFixture,
} from "./cleanup.ts";
import {
  appMenu,
  closeFirstWalkthrough,
  expectAccessible,
  screenshot,
  useTheme,
} from "./support.ts";

// The first-login walkthrough (issue #185): someone new signs up from an invitation to the demo,
// joins it, and the walkthrough opens by itself, once. It closes at any step, never opens by itself
// again, and the menu's "How Backcast works" opens it again, in light and dark.

const PASSWORD = "walkthrough-only-password-not-secret";

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await removeWalkthroughFixture(info.project.name);
});

const walkthrough = (page: Page) => page.getByRole("dialog", { name: "How Backcast works" });

test("a first sign-in opens the walkthrough once, and the menu opens it again", async ({
  browser,
}, info) => {
  const token = await addWalkthroughInvitation(info.project.name);
  test.skip(token === null, "needs DATABASE_SYSTEM_URL to make the invitation");
  const { email, name } = walkthroughFixture(info.project.name);

  // Someone new, in a browser of their own.
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: info.project.use.viewport ?? null,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  try {
    await page.goto(`/invite/${token}`);
    await page.getByRole("link", { name: "Create your account with a password" }).click();
    await expect(page.getByLabel("Email")).toHaveValue(email);
    await page.getByLabel("Your name").fill(name);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await page.getByRole("button", { name: "Join Demo" }).click();
    await expect(page).toHaveURL(/\/w\/demo$/);

    // It opens by itself on the first step, with focus on Next.
    const tour = walkthrough(page);
    await expect(tour).toBeVisible();
    await expect(tour.getByRole("heading", { name: "Brands" })).toBeVisible();
    await expect(tour).toContainText(/Step 1 of \d/);
    await expect(tour.getByRole("button", { name: "Next" })).toBeFocused();
    await expect(tour.getByRole("button", { name: "Back" })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, "walkthrough-light", { fullPage: false });

    // Arrow keys and the buttons move through it; Back from the second step leaves focus on Next.
    await page.keyboard.press("ArrowRight");
    await expect(tour.getByRole("heading", { name: "Connections" })).toBeVisible();
    await tour.getByRole("button", { name: "Next" }).click();
    await expect(tour.getByRole("heading", { name: "Overview" })).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await tour.getByRole("button", { name: "Back" }).click();
    await expect(tour.getByRole("heading", { name: "Brands" })).toBeVisible();
    await expect(tour.getByRole("button", { name: "Next" })).toBeFocused();

    // Escape closes it, and it's been noted: it doesn't open again by itself.
    await closeFirstWalkthrough(page, () => page.keyboard.press("Escape"));
    await page.reload();
    await expect(page.locator('dialog[data-walkthrough="seen"]')).toBeAttached();
    await expect(tour).toBeHidden();

    // The menu opens it again, in dark mode too, through to its last step.
    await useTheme(page, "dark");
    await page.reload();
    const menu = await appMenu(page);
    await expect(async () => {
      await menu.getByRole("button", { name: "How Backcast works" }).click({ timeout: 2_000 });
      await expect(tour).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await expect(tour.getByRole("heading", { name: "Brands" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, "walkthrough-dark", { fullPage: false });
    const next = tour.getByRole("button", { name: "Next" });
    while (await next.isVisible()) await next.click();
    // A member's last step is the assistant's, or Reports where it isn't set up: Settings is
    // only for owners and admins.
    await expect(
      tour
        .getByRole("heading", { name: "Assistant" })
        .or(tour.getByRole("heading", { name: "Reports" })),
    ).toBeVisible();
    await expect(tour.getByRole("heading", { name: "Settings" })).toHaveCount(0);
    await expect(tour.getByRole("button", { name: "Skip" })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, "walkthrough-last-dark", { fullPage: false });
    await tour.getByRole("button", { name: "Done" }).click();
    await expect(tour).toBeHidden();
  } finally {
    await context.close();
  }
});

test("Skip and the close button close it at any step", async ({ page }) => {
  // The e2e user has seen it (setup closed it), so it's there to open, but closed.
  await page.goto("/w/demo");
  await expect(page.locator('dialog[data-walkthrough="seen"]')).toBeAttached();
  const tour = walkthrough(page);
  // On a phone, closing it goes back to the menu it was opened from, still open.
  const phoneMenu = page.getByRole("dialog", { name: "Menu" });
  const reopen = async () => {
    const menu = (await phoneMenu.isVisible()) ? phoneMenu : await appMenu(page);
    await expect(async () => {
      await menu.getByRole("button", { name: "How Backcast works" }).click({ timeout: 2_000 });
      await expect(tour).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
  };
  await reopen();
  await tour.getByRole("button", { name: "Next" }).click();
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour).toBeHidden();
  await reopen();
  // It starts from the first step each time.
  await expect(tour.getByRole("heading", { name: "Brands" })).toBeVisible();
  await tour.getByRole("button", { name: "Close" }).click();
  await expect(tour).toBeHidden();
  // Focus is back on the menu's button that opened it.
  await expect(
    page.getByRole("button", { name: "How Backcast works" }).and(page.locator(":focus")),
  ).toHaveCount(1);
});

import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";

export type Theme = "light" | "dark";

/** The account the specs sign in as. Test-only; the e2e run needs a database of its own. */
export const E2E_USER = {
  name: "E2E Owner",
  email: "e2e-owner@example.com",
  password: "e2e-only-password-not-secret",
} as const;

/**
 * The app's "today" during the browser checks (BACKCAST_E2E_NOW): mid-December 2026, so "last month"
 * is November 2026, the demo year's last month, whatever the real date.
 */
export const E2E_NOW = "2026-12-15T17:00:00Z";

/** Where the setup project saves the signed-in session. */
export const STORAGE_STATE = "e2e/.auth/user.json";

/** Sets the theme the way the toggle does, before the page's own scripts run. */
export async function useTheme(page: Page, theme: Theme): Promise<void> {
  await page.addInitScript((t) => localStorage.setItem("backcast-theme", t), theme);
}

/**
 * Opens the phone menu. The button needs JavaScript, and a click that lands before the page has
 * hydrated does nothing (likely on a cold `next dev`), so it clicks again until the menu shows.
 */
export async function openMenu(page: Page): Promise<Locator> {
  const menu = page.getByRole("dialog", { name: "Menu" });
  await expect(async () => {
    await page.getByRole("button", { name: "Open menu" }).click();
    await expect(menu).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return menu;
}

/** Fails on any WCAG 2.1 A or AA violation axe finds on the page as it stands. */
export async function expectAccessible(page: Page): Promise<void> {
  // Next streams the title in after the content, so right after a server action re-renders the
  // page it can be missing for a moment, even while axe runs. Retry the whole check briefly: a
  // violation that stays, a missing title included, still fails.
  // toPass reports only its timeout, so the last attempt's findings are kept to say what failed.
  let last = "no attempt finished";
  try {
    await expect(async () => {
      await expect(page).toHaveTitle(/\S/, { timeout: 1_000 });
      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      const summary = violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`);
      last = summary.length > 0 ? summary.join("\n") : "no violations";
      expect(summary).toEqual([]);
    }).toPass({ timeout: 10_000 });
  } catch (error) {
    throw new Error(`Not accessible. Last check:\n${last}`, { cause: error });
  }
}

/** Saves a full-page screenshot under SCREENSHOT_DIR, when it's set. */
export async function screenshot(
  page: Page,
  info: TestInfo,
  name: string,
  // A long list is shown by its first screenful.
  { fullPage = true }: { fullPage?: boolean } = {},
): Promise<void> {
  const dir = process.env.SCREENSHOT_DIR;
  if (!dir) return;
  // Named by width: the create projects are phone and desktop too, and setup runs at desktop.
  const project = info.project.name.replace(/^create-/, "");
  const width = project === "setup" ? "desktop" : project;
  await page.screenshot({ path: `${dir}/${name}-${width}.png`, fullPage });
}

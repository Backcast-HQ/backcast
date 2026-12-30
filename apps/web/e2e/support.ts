import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import {
  expect,
  type APIRequestContext,
  type APIResponse,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";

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

/** The test SMTP server (e2e/mail-catcher.mjs) and where it keeps what the app sent. */
export const E2E_SMTP_PORT = Number(process.env.E2E_SMTP_PORT ?? 2525);
export const E2E_MAIL_DIR = resolve(process.cwd(), ".e2e-mail");

/** Undoes quoted-printable, as nodemailer encodes long text lines. */
const unQuote = (s: string) =>
  s
    .replace(/=\r?\n/g, "")
    .replace(/=([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));

const addressedTo = (raw: string, to: string) =>
  new RegExp(`^To: .*${to.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "im").test(raw);

/**
 * Every message the app has sent to `to` so far, oldest first, with its file name. Specs run in
 * parallel and each clears its own address's mail (`clearMailTo`), so a file listed here can be gone
 * by the time it's read: that one was another address's, and is skipped. The catcher renames each
 * message into place once written, so only whole `.eml` files are read.
 */
function mailTo(to: string): { file: string; raw: string }[] {
  if (!existsSync(E2E_MAIL_DIR)) return [];
  const found: { file: string; raw: string }[] = [];
  for (const file of readdirSync(E2E_MAIL_DIR).sort()) {
    if (!file.endsWith(".eml")) continue;
    let raw: string;
    try {
      raw = unQuote(readFileSync(join(E2E_MAIL_DIR, file), "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw error;
    }
    if (addressedTo(raw, to)) found.push({ file, raw });
  }
  return found;
}

/** The newest message the app sent to `to`, as raw text, waiting for it to arrive. */
/**
 * A GET through the test's request context, sent again if the connection was reset. The context
 * keeps its connection to the dev server open between requests; after a few idle seconds (a page
 * load in between) the server can close it just as the next request goes out, which Playwright
 * reports as `read ECONNRESET`. The request never reached the app, so sending it again is safe.
 */
export async function getRetryingReset(
  request: APIRequestContext,
  url: string,
  options?: Parameters<APIRequestContext["get"]>[1],
): Promise<APIResponse> {
  try {
    return await request.get(url, options);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes("ECONNRESET")) throw error;
    return request.get(url, options);
  }
}

export async function lastMailTo(to: string, timeoutMs = 15_000): Promise<string> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const newest = mailTo(to).at(-1);
    if (newest) return newest.raw;
    if (Date.now() > until) throw new Error(`no email to ${to}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** The files of every message the app has sent to `to` so far, oldest first. */
export function mailFilesTo(to: string): string[] {
  return mailTo(to).map((m) => m.file);
}

/** Forgets what was sent to `to`, so a spec that reuses an address reads only its own mail. */
export function clearMailTo(to: string): void {
  for (const f of mailFilesTo(to)) rmSync(join(E2E_MAIL_DIR, f), { force: true });
}

/** Where the setup project saves the signed-in session. */
export const STORAGE_STATE = "e2e/.auth/user.json";

/** Sets the theme the way the toggle does, before the page's own scripts run. */
export async function useTheme(page: Page, theme: Theme): Promise<void> {
  await page.addInitScript((t) => localStorage.setItem("backcast-theme", t), theme);
}

/**
 * Clicks `button` until `shown` is visible, such as the dialog or confirmation it opens. A click
 * that lands before the page has hydrated does nothing (likely right after a `goto` on `next dev`).
 * Once `shown` is visible it never clicks again, so a late-opening dialog, or a confirmation whose
 * button has the same name, isn't clicked twice.
 */
export async function clickUntilShown(button: Locator, shown: Locator): Promise<void> {
  await expect(async () => {
    if (!(await shown.isVisible())) await button.click({ timeout: 2_000 });
    await expect(shown).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

/**
 * Opens "Paste credentials instead" on a platform's connect page, where signing in is offered (by
 * a workspace app, or the server's Google client) and the paste form starts closed. Without sign-in
 * the form is open already and there's nothing to click. Other specs add apps while this one runs,
 * so a spec that only pastes can't know which it gets.
 */
export async function openPaste(page: Page): Promise<void> {
  const toggle = page.getByText("Paste credentials instead", { exact: true });
  if ((await toggle.count()) === 0) return;
  await clickUntilShown(toggle, page.getByRole("button", { name: "Check and continue" }));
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

/**
 * The menu, where a brand's pages and the brand switcher are: the sidebar on a desktop, or on a
 * phone the menu panel, opened.
 */
export async function appMenu(page: Page): Promise<Locator> {
  if ((page.viewportSize()?.width ?? 1280) >= 1024) return page.getByRole("complementary");
  return openMenu(page);
}

/**
 * Follows a link to one of the open brand's pages in the menu (`appMenu`). The workspace's own
 * pages are in the menu's Main navigation, which has a Settings too, so it's left out.
 */
export async function followMenuLink(page: Page, name: string): Promise<void> {
  await (
    await appMenu(page)
  )
    .locator('nav:not([aria-label="Main"])')
    .getByRole("link", { name, exact: true })
    .click();
}

/**
 * Closes the walkthrough someone sees on their first visit (components/walkthrough.tsx) with
 * `close`, and waits for the server action that notes it, so a navigation straight after doesn't
 * cut it off and leave it to open again.
 */
export async function closeFirstWalkthrough(page: Page, close: () => Promise<void>): Promise<void> {
  const noted = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.request().headers()["next-action"] !== undefined,
  );
  await close();
  await expect(page.getByRole("dialog", { name: "How Backcast works" })).toBeHidden();
  await noted;
}

/** Holds every server action until `release`, counting them. */
export async function holdActions(
  page: Page,
): Promise<{ sent: () => number; release: () => void }> {
  let sent = 0;
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (request.method() !== "POST" || !request.headers()["next-action"]) return route.fallback();
    sent += 1;
    await held;
    await route.fallback();
  });
  return { sent: () => sent, release };
}

/** The newest toast, which says what became of something (`useToast`). */
export function toast(page: Page): Locator {
  return page.getByTestId("toast").last();
}

/**
 * Which of these targets are too small wherever the page is scrolled. axe measures the part of a
 * target it can see, so one half under the bar at the top or foot of the screen, which the page
 * scrolls behind, fails there and passes a few pixels on: each is brought to the middle and
 * measured again.
 */
async function smallAnywhere(page: Page, targets: readonly string[]): Promise<string[]> {
  const before = await page.evaluate(() => [scrollX, scrollY] as const);
  const small: string[] = [];
  for (const target of targets) {
    await page
      .locator(target)
      .first()
      .evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    const { violations } = await new AxeBuilder({ page }).withRules(["target-size"]).analyze();
    if (violations.some((v) => v.nodes.some((n) => n.target.join(" ") === target))) {
      small.push(target);
    }
  }
  await page.evaluate(([x, y]) => scrollTo({ left: x, top: y, behavior: "instant" }), before);
  return small;
}

/** Fails on any WCAG 2.1 or 2.2 A or AA violation axe finds on the page as it stands. */
export async function expectAccessible(page: Page): Promise<void> {
  // Every spec that checks a page's accessibility checks its Content-Security-Policy too.
  await expectNoPolicyViolations(page);
  // Next streams the title in after the content, so right after a server action re-renders the
  // page it can be missing for a moment, even while axe runs. Retry the whole check briefly: a
  // violation that stays, a missing title included, still fails.
  // One axe pass over a long page can take ten seconds or more on a busy runner, so the window
  // only limits when a new attempt may start: an attempt that has started always finishes and
  // counts, rather than being cut off with nothing to report (as `toPass` would do).
  const deadline = Date.now() + 10_000;
  for (;;) {
    let last = "the page has no title";
    if (/\S/.test(await page.title())) {
      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      const summary: string[] = [];
      for (const { id, nodes } of violations) {
        const targets = nodes.map((n) => n.target.join(" "));
        const failing = id === "target-size" ? await smallAnywhere(page, targets) : targets;
        if (failing.length > 0) summary.push(`${id}: ${failing.join(", ")}`);
      }
      if (summary.length === 0) return;
      last = summary.join("\n");
    }
    if (Date.now() >= deadline) throw new Error(`Not accessible. Last check:\n${last}`);
    await page.waitForTimeout(250);
  }
}

/**
 * Fails when keyboard focus is lost after an action: it's on <body>, on something that isn't
 * shown, or on something wholly covered by another part of the page. With `where`, it must be on
 * exactly that. It may be on a control, or on the heading, message or row focus was moved to.
 */
export async function expectFocusKept(page: Page, where?: Locator): Promise<void> {
  if (where) await expect(where).toBeFocused();
  const problem = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) {
        return "focus is on <body>";
      }
      const words = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 60);
      const name = `<${el.tagName.toLowerCase()}> "${words}"`;
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) return `focus is on ${name}, which isn't shown`;
      // One point that shows it, or something in it or round it, means it isn't wholly covered.
      for (const across of [0.02, 0.25, 0.5, 0.75, 0.98]) {
        for (const down of [0.1, 0.5, 0.9]) {
          const at = document.elementFromPoint(
            box.left + box.width * across,
            box.top + box.height * down,
          );
          if (at && (el.contains(at) || at.contains(el))) return "";
        }
      }
      return `focus is on ${name}, which is covered or off the screen`;
    });
  await expect.poll(problem).toBe("");
}

/**
 * Fails when the browser refused anything on this page under the app's Content-Security-Policy
 * (lib/security-headers.ts): a blocked script, style, image, fetch or form redirect. Chrome reports
 * each one on the console.
 */
export async function expectNoPolicyViolations(page: Page): Promise<void> {
  const refused = (await page.consoleMessages())
    .map((m) => m.text())
    .filter((text) => /Content Security Policy/i.test(text));
  expect(refused, "Content-Security-Policy violations").toEqual([]);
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
  const project = info.project.name.replace(/^(create|updates)-/, "");
  const width = project === "setup" ? "desktop" : project;
  await page.screenshot({ path: `${dir}/${name}-${width}.png`, fullPage });
}

export const APPS_PAGE = "/w/demo/settings/integrations";

/** Opens a platform's row in the Apps table, if it isn't open, and returns its panel. */
export async function openAppsRow(page: Page, platform: string): Promise<Locator> {
  const row = page.getByRole("button", { name: platform, exact: true });
  // A click before the page hydrates does nothing, so it clicks again until the row opens.
  await expect(async () => {
    if ((await row.getAttribute("aria-expanded")) !== "true") await row.click();
    await expect(row).toHaveAttribute("aria-expanded", "true", { timeout: 2_000 });
  }).toPass();
  return page.getByRole("region", { name: platform, exact: true });
}

/**
 * Adds a platform app through the Apps page, as an owner or admin, and returns its row. `noun` is
 * what the page calls it: "Google client", "Shopify app", "Meta app", "TikTok app", "LinkedIn app",
 * "Pinterest app", "Amazon app", "Klaviyo app" or "Microsoft app".
 */
export async function addPlatformApp(
  page: Page,
  noun:
    | "Google client"
    | "Shopify app"
    | "Meta app"
    | "TikTok app"
    | "LinkedIn app"
    | "Pinterest app"
    | "Amazon app"
    | "Klaviyo app"
    | "Microsoft app",
  app: { label: string; clientId: string; secret: string; developerToken?: string },
): Promise<Locator> {
  if (!page.url().endsWith(APPS_PAGE)) await page.goto(APPS_PAGE);
  // The form opens in a dialog from its platform's row, once the row is open.
  const panel = await openAppsRow(page, noun.split(" ")[0] ?? noun);
  const add = `Add ${noun.startsWith("Amazon") ? "an" : "a"} ${noun}`;
  await panel.getByRole("button", { name: add }).click();
  const form = page.getByRole("dialog").getByRole("form", { name: add });
  await form.getByLabel("Name").fill(app.label);
  const appId = noun === "Meta app" || noun === "TikTok app" || noun === "Pinterest app";
  const secretLabel =
    noun === "Meta app"
      ? "App secret"
      : noun === "TikTok app"
        ? "Secret"
        : noun === "Pinterest app"
          ? "App secret key"
          : "Client secret";
  const clientIdLabel =
    noun === "Microsoft app" ? "Application (client) ID" : appId ? "App ID" : "Client ID";
  await form.getByLabel(clientIdLabel).fill(app.clientId);
  await form.getByLabel(secretLabel, { exact: true }).fill(app.secret);
  if (app.developerToken !== undefined) {
    await form.getByLabel("Developer token").fill(app.developerToken);
  }
  await form.getByRole("button", { name: `Add ${noun}` }).click();
  // Added: the dialog closes and says so.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(toast(page)).toHaveText(`Added “${app.label}”.`);
  return panel
    .locator("li")
    .filter({ has: page.getByRole("heading", { name: app.label, exact: true }) });
}

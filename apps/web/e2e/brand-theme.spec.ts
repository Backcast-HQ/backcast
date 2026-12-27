import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  DEMO_WORKSPACE_ID,
  inDemo,
  makeDemoAdmin,
  removeSeededReport,
  seedBrandLink,
  seedReportLink,
} from "./fixtures.ts";
import { expectAccessible, toast, useTheme } from "./support.ts";

// A brand's accent (ADR 0029). Every test here changes the demo brand's accent, which the phone
// and desktop projects share, so the whole file runs in the desktop project only, one test at a
// time, and the accessibility test takes both widths itself.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
const SETTINGS = `${BRAND}/settings`;
const LABEL = "E2E theme ";
const WIDTHS = { phone: { width: 375, height: 812 }, desktop: { width: 1280, height: 900 } };

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ request }, info) => {
  test.skip(info.project.name !== "desktop", "the demo brand's accent is shared by every project");
  await makeDemoAdmin(request);
});

// Every other spec expects the demo brand in Contour's colors, and no links of this spec's.
test.afterEach(async () => {
  await setAccent(null);
  await inDemo((c) =>
    c
      .query(
        "update share_links set revoked_at = now() where workspace_id = $1 and starts_with(label, $2) and revoked_at is null",
        [DEMO_WORKSPACE_ID, LABEL],
      )
      .then(() => undefined),
  );
});

/** Sets the demo brand's accent straight in the database: null is Contour's own. */
async function setAccent(accent: string | null): Promise<void> {
  await inDemo((c) =>
    c
      .query("update brands set accent_color = $1 where workspace_id = $2 and id = $3", [
        accent,
        DEMO_WORKSPACE_ID,
        DEMO_BRAND_ID,
      ])
      .then(() => undefined),
  );
}

/** The value of a token on the page's root element, as the browser resolved it. */
const token = (page: Page, name: string) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

const themeStyle = (page: Page) => page.locator("style[data-brand-theme]");

test("an admin picks a preset accent, and the brand's pages wear it until they're left", async ({
  page,
}) => {
  await page.goto(SETTINGS);
  const plum = page.getByRole("radio", { name: "Plum" });
  await expect(async () => {
    await plum.check({ timeout: 2_000 });
    await expect(plum).toBeChecked({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("button", { name: "Save theme" }).click();
  await expect(toast(page)).toContainText("Theme saved.");

  // The brand's own plum is the light button color, as chosen.
  const menu = page.getByRole("complementary");
  await menu.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${BRAND}$`));
  await expect(themeStyle(page)).toHaveCount(1);
  expect(await token(page, "--action")).toBe("#5e2f6e");

  // Leaving for the workspace's own pages, in the app, takes the theme away with the brand's.
  await menu.getByRole("link", { name: "Brands", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Brands" })).toBeVisible();
  await expect(themeStyle(page)).toHaveCount(0);
  expect(await token(page, "--action")).toBe("#1f4a3f");
});

test("a custom color that isn't hex can't be saved", async ({ page }) => {
  await page.goto(SETTINGS);
  const custom = page.getByRole("radio", { name: "Custom" });
  const input = page.getByLabel("Custom color", { exact: true });
  await expect(async () => {
    await custom.check({ timeout: 2_000 });
    await expect(input).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await input.fill("#12345");
  await expect(page.getByRole("button", { name: "Save theme" })).toBeDisabled();
  await expect(page.getByText("Enter six-digit hex")).toBeVisible();
  await input.fill("#e37a5c");
  await expect(page.getByText("close to the orange that marks targets")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save theme" })).toBeEnabled();
});

test("a share link wears the brand's accent, and prints in its light colors", async ({
  page,
  browser,
}) => {
  await setAccent("#5e2f6e");
  await page.goto(BRAND);
  // Brands no longer make share links (reports do), but one sent earlier still opens and wears
  // the brand's theme, so the test seeds one.
  const path = await seedBrandLink(
    "brand_overview",
    { range: "last-28", compare: "previous_period", metric: null },
    `${LABEL}${randomBytes(3).toString("hex")}`,
  );

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await context.addInitScript(() => localStorage.setItem("backcast-theme", "dark"));
  const reader = await context.newPage();
  await reader.goto(path);
  await expect(themeStyle(reader)).toHaveCount(1);
  // Dark mode: the dark accent, not the swatch.
  await expect(reader.locator("html")).toHaveClass(/\bdark\b/);
  const dark = await token(reader, "--action");
  expect(dark).not.toBe("#5e2f6e");
  expect(dark).not.toBe("#7fb3a1"); // Contour's own dark action
  // Printing switches to light, and the light accent is the brand's own.
  // (Emulating print media doesn't fire beforeprint, which is what switches the page to light.)
  // The listener is attached once the page hydrates, so fire it on every poll: one fired too
  // early is lost, and switching to light twice changes nothing.
  await expect
    .poll(async () => {
      await reader.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
      return token(reader, "--action");
    })
    .toBe("#5e2f6e");
  await context.close();
});

test("a saved report's share link wears the brand's accent", async ({ browser }) => {
  await setAccent("#5e2f6e");
  const { path, reportId } = await seedReportLink(`${LABEL}report ${Date.now()}`, {
    version: 1,
    controls: [
      { id: "range", type: "date_range", default: "last_month", interactive: true },
      { id: "compare", type: "compare", default: "none", interactive: true },
    ],
    tabs: [{ id: "t", name: "Notes", modules: [{ id: "a", type: "text", body: "Hello." }] }],
  });
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const reader = await context.newPage();
    await reader.goto(path);
    await expect(themeStyle(reader)).toHaveCount(1);
    expect(await token(reader, "--action")).toBe("#5e2f6e");
  } finally {
    await context.close();
    await removeSeededReport(reportId);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`a themed brand is accessible in ${theme} mode`, async ({ page }) => {
    await setAccent("#3b3f8f");
    await useTheme(page, theme);
    for (const [width, viewport] of Object.entries(WIDTHS)) {
      await page.setViewportSize(viewport);
      await page.goto(SETTINGS);
      await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
      await expect(page.getByRole("radio", { name: "Indigo" })).toBeChecked();
      await expectAccessible(page);
      await shoot(page, `brand-theme-settings-${theme}-${width}`);

      await page.goto(BRAND);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await expectAccessible(page);
      await shoot(page, `brand-theme-overview-${theme}-${width}`, false);
    }
  });
}

/** Saves a screenshot under SCREENSHOT_DIR, when it's set, named with its own width. */
async function shoot(page: Page, name: string, fullPage = true): Promise<void> {
  const dir = process.env.SCREENSHOT_DIR;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage });
}

import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID } from "./fixtures.ts";
import { expectAccessible, expectFocusKept, screenshot, useTheme, type Theme } from "./support.ts";

// The app's own not-found and error pages: in the person's theme, under the Content-Security-Policy
// (expectAccessible checks both), with a way back, and saying nothing about what exists.
const BODY = "There's nothing at this address, or it isn't something you can open.";

/** What the page says and offers, as anyone reads it. */
async function says(page: Page): Promise<{ title: string; text: string }> {
  const main = page.getByRole("main");
  await expect(main).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
  await expect(page).toHaveTitle("Page not found · Backcast");
  return { title: await page.title(), text: await main.innerText() };
}

/** The page wears the theme: Next's own ones were white whatever it was. */
async function expectTheme(page: Page, theme: Theme): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.classList.contains("dark")))
    .toBe(theme === "dark");
}

for (const theme of ["light", "dark"] as const) {
  test(`an address that isn't a page says so, in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    const res = await page.goto("/no-such-page");
    expect(res?.status()).toBe(404);
    await expect(page.getByText(BODY)).toBeVisible();
    await expect(page).toHaveTitle("Page not found · Backcast");
    await expectTheme(page, theme);
    await expectAccessible(page);
    await screenshot(page, info, `not-found-${theme}`);
    await page.getByRole("link", { name: "Go to your workspaces" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Workspaces" })).toBeVisible();
  });

  test(`inside a workspace it keeps the menu, in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    const res = await page.goto("/w/demo/no-such-page");
    expect(res?.status()).toBe(404);
    await expect(page.getByText(BODY)).toBeVisible();
    await expect(page).toHaveTitle("Page not found · Backcast");
    await expectTheme(page, theme);
    await expectAccessible(page);
    await screenshot(page, info, `not-found-workspace-${theme}`);
    await page.getByRole("link", { name: "Go to this workspace's brands" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Brands" })).toBeVisible();
    await expect(page).toHaveTitle(/^Brands/);
  });
}

test("a workspace the person isn't in reads as an address that isn't there", async ({ page }) => {
  await page.goto("/no-such-page");
  const nowhere = await says(page);
  const res = await page.goto("/w/someone-elses");
  expect(res?.status()).toBe(404);
  expect(await says(page)).toEqual(nowhere);
  await page.goto("/w/someone-elses/settings/members");
  expect(await says(page)).toEqual(nowhere);
  await expectAccessible(page);
});

test("a brand that isn't in the workspace reads as an address that isn't there", async ({
  page,
}) => {
  await page.goto("/w/demo/no-such-page");
  const nowhere = await says(page);
  for (const path of [`/b/${randomUUID()}`, "/b/nonsense", `/b/${DEMO_BRAND_ID}/reports/nope`]) {
    const res = await page.goto(`/w/demo${path}`);
    expect(res?.status(), path).toBe(404);
    expect(await says(page), path).toEqual(nowhere);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`a page that fails says so beside the menu, and Try again brings it back, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    // The brand form reads the browser's zone as it mounts: break that, and the page fails.
    await page.addInitScript(() => {
      const real = Intl.DateTimeFormat.prototype.resolvedOptions;
      const w = window as unknown as { broken: boolean };
      w.broken = true;
      Intl.DateTimeFormat.prototype.resolvedOptions = function (this: Intl.DateTimeFormat) {
        if (w.broken && location.pathname.endsWith("/brands/new")) throw new Error("secret detail");
        return real.call(this);
      };
    });
    await page.goto("/w/demo/brands/new");
    const alert = page.getByRole("main").getByRole("alert");
    await expect(alert.getByRole("heading", { level: 1 })).toHaveText("Something went wrong");
    await expect(alert).not.toContainText("secret detail");
    await expect(page.getByRole("link", { name: "Go to this workspace's brands" })).toBeVisible();
    // `next dev` counts the error in a badge of its own.
    await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
    await expectAccessible(page);
    await screenshot(page, info, `error-workspace-${theme}`);
    await page.evaluate(() => {
      (window as unknown as { broken: boolean }).broken = false;
    });
    await page.getByRole("button", { name: "Try again" }).press("Enter");
    await expect(page.getByLabel("Brand name", { exact: true })).toBeVisible();
    await expectFocusKept(page);
  });
}

test("a menu that fails gives a page of its own", async ({ page }) => {
  // The theme toggle in the menu watches the system's theme as it mounts.
  await page.addInitScript(() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (query) => {
      const list = real(query);
      if (query.includes("prefers-color-scheme")) {
        Object.defineProperty(list, "addEventListener", {
          value: () => {
            throw new Error("secret detail");
          },
        });
      }
      return list;
    };
  });
  await page.goto("/w/demo");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Something went wrong");
  await expect(page.getByRole("main")).not.toContainText("secret detail");
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to the start page" })).toBeVisible();
});

import { expect, test } from "@playwright/test";
import { expectAccessible, openMenu, screenshot, useTheme, type Theme } from "./support.ts";

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`the app shell is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^(?!.*dark)/);
    await expectAccessible(page);
    await screenshot(page, info, `shell-${theme}`);
  });
}

test("the phone menu opens as a modal and closes with Escape", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the menu button is phone-only");
  await page.goto("/");
  const menu = await openMenu(page);
  await expect(menu.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "shell-menu");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
});

test("the phone menu closes on a link to the current page", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the menu button is phone-only");
  await page.goto("/");
  const menu = await openMenu(page);
  await menu.getByRole("link", { name: "Clients" }).click();
  await expect(menu).toBeHidden();
});

test("the phone menu closes when the sidebar takes over", async ({ page }, info) => {
  test.skip(info.project.name !== "phone", "the menu button is phone-only");
  await page.goto("/");
  await openMenu(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole("dialog", { name: "Menu" })).toBeHidden();
  // The page isn't left inert behind an invisible modal.
  await page.getByRole("complementary").getByRole("link", { name: "Clients" }).click();
});

test("the theme toggle switches and remembers", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one width is enough");
  await useTheme(page, "light");
  await page.goto("/");
  await page.getByRole("button", { name: "Dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(await page.evaluate(() => localStorage.getItem("backcast-theme"))).toBe("dark");
});

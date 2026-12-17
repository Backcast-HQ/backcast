import { expect, test } from "@playwright/test";
import { appMenu, expectAccessible, screenshot, useTheme, type Theme } from "./support.ts";

// The workspace's Settings: one item in the menu, its pages a row of tabs.

const TABS = ["Members", "Integrations", "API keys", "MCP", "AI", "Notifications"] as const;

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`the workspace menu is Brands, Health and Settings, which opens on Members, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto("/w/demo");
    const main = (await appMenu(page)).getByRole("navigation", { name: "Main" });
    await expect(main.getByRole("link")).toHaveText(["Brands", "Health", "Settings"]);
    await main.getByRole("link", { name: "Settings", exact: true }).click();

    await expect(page).toHaveURL(/\/w\/demo\/settings\/members$/);
    await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
    const tabs = page.getByRole("navigation", { name: "Settings" });
    await expect(tabs.getByRole("link")).toHaveText([...TABS]);
    await expect(tabs.getByRole("link", { name: "Members" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // The page never scrolls sideways: on a phone the tabs scroll on their own if they must.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await expectAccessible(page);
    await screenshot(page, info, `settings-${theme}`, { fullPage: false });
    // Settings stays lit in the menu on its pages.
    await expect(
      (await appMenu(page))
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: "Settings", exact: true }),
    ).toHaveAttribute("aria-current", "page");
  });
}

test("each Settings tab opens its page and is marked current there", async ({ page }) => {
  await page.goto("/w/demo/settings/members");
  const tabs = page.getByRole("navigation", { name: "Settings" });
  for (const name of TABS) {
    await tabs.getByRole("link", { name, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
    await expect(tabs.getByRole("link", { name, exact: true })).toHaveAttribute(
      "aria-current",
      "page",
    );
  }
});

test("Settings' own address opens Members", async ({ page }) => {
  await page.goto("/w/demo/settings");
  await expect(page).toHaveURL(/\/w\/demo\/settings\/members$/);
  await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
});

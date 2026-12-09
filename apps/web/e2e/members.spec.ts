import { expect, test } from "@playwright/test";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

for (const theme of ["light", "dark"] as const) {
  test(`the members page is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto("/w/demo/settings/members");
    await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
    await expect(page.getByRole("list", { name: "Members" })).toContainText("(you)");
    await expectAccessible(page);
    await screenshot(page, info, `members-${theme}`);
  });
}

test("an invitation link that isn't one says so, signed out", async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.goto("/invite/not-a-real-token");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Invitation not found");
  await context.close();
});

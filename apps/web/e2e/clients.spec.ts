import { expect, test } from "@playwright/test";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// The setup step has put the e2e user in the demo workspace, and in no other.

test("home opens the only workspace", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/w\/demo$/);
});

test("the workspace list shows the user's workspaces", async ({ page }, info) => {
  await page.goto("/?all");
  await expect(page.getByRole("heading", { level: 1, name: "Workspaces" })).toBeVisible();
  const list = page.getByRole("list", { name: "Workspaces" });
  await expect(list.getByRole("link")).toHaveCount(1);
  await expect(list.getByRole("link", { name: /Demo/ })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "workspaces");
});

for (const theme of ["light", "dark"] as const) {
  test(`the client list is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto("/w/demo");
    await expect(page.getByRole("heading", { level: 1, name: "Clients" })).toBeVisible();
    const list = page.getByRole("list", { name: "Clients" });
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list).toContainText("Coffee Roasters (demo)");
    await expect(list).toContainText("USD · America/New York");
    await expectAccessible(page);
    await screenshot(page, info, `clients-${theme}`);
  });
}

test("a workspace the user isn't in is not found", async ({ page }) => {
  const response = await page.goto("/w/someone-elses");
  expect(response?.status()).toBe(404);
});

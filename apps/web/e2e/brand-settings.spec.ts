import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

const SETTINGS = `/w/demo/b/${DEMO_BRAND_ID}/settings`;

test.beforeEach(async ({ request }) => {
  await makeDemoAdmin(request);
});

test("the demo brand's settings offer the key events its analytics reported", async ({ page }) => {
  await page.goto(SETTINGS);
  const events = page.getByRole("group", { name: /Key events from Google Analytics/ });
  await expect(events.getByRole("checkbox", { name: "sign_up" })).toBeVisible();
  await expect(events.getByRole("checkbox", { name: "purchase" })).toBeVisible();

  // A failed save keeps what was ticked and typed; nothing is saved.
  await events.getByRole("checkbox", { name: "sign_up" }).check();
  await page.getByLabel("Other event names").fill("not-a-name");
  await page.getByRole("button", { name: "Save leads" }).click();
  await expect(page.locator("#lead-error")).toContainText(`"not-a-name" isn't a GA4 event name`);
  await expect(events.getByRole("checkbox", { name: "sign_up" })).toBeChecked();
  await expect(page.getByLabel("Other event names")).toHaveValue("not-a-name");
});

for (const theme of ["light", "dark"] as const) {
  test(`brand settings are accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(SETTINGS);
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `brand-settings-demo-${theme}`);
  });
}

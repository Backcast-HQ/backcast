import { expect, test } from "@playwright/test";
import {
  activityFixture,
  addActivityFixture,
  e2eLastActive,
  removeActivityFixture,
} from "./cleanup.ts";
import { makeDemoAdmin } from "./fixtures.ts";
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

test.describe("last active", () => {
  // eslint-disable-next-line no-empty-pattern
  test.afterEach(async ({}, info) => {
    await removeActivityFixture(info.project.name);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`owners and admins see when each member was last active, in ${theme} mode`, async ({
      page,
      request,
    }, info) => {
      test.skip(
        !(await addActivityFixture(info.project.name)),
        "needs DATABASE_SYSTEM_URL to add members",
      );
      await makeDemoAdmin(request);
      const { recent, never } = activityFixture(info.project.name);
      await useTheme(page, theme);
      await page.goto("/w/demo/settings/members");
      const people = page.getByRole("list", { name: "Members" });
      const card = (name: string) => people.getByRole("listitem").filter({ hasText: name });
      await expect(card("(you)")).toContainText("Active in the last hour");
      await expect(card(recent.name)).toContainText("Active 3 days ago");
      await expect(card(never.name)).toContainText("Not active yet");
      await expectAccessible(page);
      await screenshot(page, info, `members-activity-${theme}`);

      // Opening the page was a signed-in request: the e2e user's own time is now written.
      await expect
        .poll(async () => {
          const at = await e2eLastActive();
          return at ? Date.now() - at.getTime() : null;
        })
        .toBeLessThan(2 * 60 * 60 * 1000);
    });
  }
});

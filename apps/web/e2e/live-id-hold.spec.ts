import { expect, test, type Page } from "@playwright/test";
import {
  clearWaitingSyncs,
  LIVE_ID_FIXTURES,
  makeDemoAdmin,
  removeLiveIdFixture,
  resetLiveIdFixture,
} from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// A HubSpot connection whose weekly check of its deals was held (ADR 0041): the Health page says
// what the check found and that nothing was removed, and an owner accepts the deletions there.
const HEALTH = "/w/demo/health";
const projectOf = (name: string) => (name === "phone" ? "phone" : "desktop");
const fixture = () => LIVE_ID_FIXTURES[projectOf(test.info().project.name)];

const heldRow = (page: Page) =>
  page
    .getByRole("table", { name: "Connections" })
    .locator("tbody > tr")
    .filter({ has: page.getByRole("rowheader", { name: `${fixture().name} HubSpot` }) });

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

test.beforeEach(async () => {
  await resetLiveIdFixture(projectOf(test.info().project.name));
});

test.afterAll(async () => {
  await removeLiveIdFixture(projectOf(test.info().project.name));
});

for (const theme of ["light", "dark"] as const) {
  test(`a held weekly check is shown, and accessible, in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(HEALTH);
    const row = heldRow(page);
    await expect(row).toContainText(
      "The weekly check of deals found 24 of 120 deals no longer on HubSpot (20%), over the 10% limit, so nothing was removed. Accept these deletions if that's right.",
    );
    await row.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    // From the top, so a phone's sticky header isn't drawn over the row in the full-page shot.
    await page.evaluate(() => window.scrollTo(0, 0));
    await screenshot(page, info, `health-live-id-hold-${theme}`);
  });
}

test("an owner accepts the deletions, which wait for the connection's next sync", async ({
  page,
}) => {
  await page.goto(HEALTH);
  const row = heldRow(page);
  const accept = row.getByRole("button", {
    name: `Accept these deletions: ${fixture().name}, deals`,
  });
  await expect(accept).toBeVisible();
  // Rendered by the server: a click before hydration posts nothing, so it clicks until answered.
  // Once a click has posted, the button goes away while the answer is still on its way, so it
  // clicks again only while the button is still there.
  await expect(async () => {
    if (await accept.isVisible()) await accept.click({ timeout: 2_000 });
    await expect(row.getByText(/^Accepted\./)).toBeVisible({ timeout: 5_000 });
  }).toPass({ timeout: 60_000 });
  await expect(accept).toHaveCount(0);
  // The release is recorded: it stays accepted after a reload.
  await page.reload();
  await expect(heldRow(page).getByText(/^Accepted\./)).toBeVisible();
  await clearWaitingSyncs(fixture().id);
});

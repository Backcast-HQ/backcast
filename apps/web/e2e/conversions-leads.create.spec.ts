// The demo brand is a store, and Google Ads lead actions are chosen in its Leads half, so this
// spec gives it leads for a while. That changes what every page on the demo brand shows, so it
// runs with the create specs, after (or apart from) the rest.
import { expect, test } from "@playwright/test";
import {
  clearDemoLeadActions,
  DEMO_BRAND_ID,
  makeDemoAdmin,
  withDemoBrandType,
} from "./fixtures.ts";
import { expectAccessible, screenshot, toast } from "./support.ts";

const CONVERSIONS = `/w/demo/b/${DEMO_BRAND_ID}/conversions`;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

test("an admin chooses Google Ads lead actions, only on Google's rows", async ({ page }, info) => {
  test.skip(info.project.name !== "create-desktop", "only one project changes the demo's choice");
  await clearDemoLeadActions();
  // Google Ads lead actions are chosen in the Leads half, which the demo store has only for this.
  await withDemoBrandType(true, async () => {
    try {
      await page.goto(CONVERSIONS);
      const leads = page.getByRole("region", { name: "Google Ads leads" });
      await expect(leads).toContainText("No Google Ads lead actions chosen");
      // Meta's leads count by rule: its rows have no lead box.
      const meta = page.getByRole("region", { name: /^Meta Ads:/ });
      await expect(meta.getByRole("checkbox", { name: /^Count as a lead/ })).toHaveCount(0);

      const google = page.getByRole("region", { name: /^Google Ads:/ });
      await google.getByRole("checkbox", { name: "Count as a lead: Add to cart" }).check();
      await page.getByRole("button", { name: "Save lead actions" }).click();
      await expect(toast(page)).toContainText("Lead actions saved.");
      await expect(leads).toContainText("1 Google Ads action counts as ad leads");
      await expect(
        google.getByRole("rowheader", { name: /Count as a lead: Add to cart/ }),
      ).toContainText("Counts as a lead");
      await expectAccessible(page);
      const dir = process.env.SCREENSHOT_DIR;
      if (dir) {
        await screenshot(page, info, "conversions-leads");
        await page.setViewportSize({ width: 375, height: 812 });
        await page.screenshot({ path: `${dir}/conversions-leads-phone.png`, fullPage: true });
        await page.setViewportSize({ width: 1280, height: 900 });
      }

      await leads.getByRole("button", { name: "Clear the choice" }).click();
      await expect(leads).toContainText("No Google Ads lead actions chosen");
    } finally {
      await clearDemoLeadActions();
    }
  });
});

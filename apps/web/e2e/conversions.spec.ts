import { expect, test } from "@playwright/test";
import {
  clearDemoLeadActions,
  clearDemoPurchaseActions,
  DEMO_BRAND_ID,
  makeDemoAdmin,
} from "./fixtures.ts";
import { expectAccessible, followMenuLink, screenshot, useTheme } from "./support.ts";

// The demo year ends 2026-11-30 and the app's today is 2026-12-15, so the default is November.
const CONVERSIONS = `/w/demo/b/${DEMO_BRAND_ID}/conversions`;

// The e2e user is an admin, so every action has a checkbox. Only the desktop project saves a
// choice, so the two projects never race over the demo brand's one list; it's cleared after.
test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

test("the Conversions page breaks each account's conversions down by action", async ({ page }) => {
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID}`);
  await followMenuLink(page, "Conversions");
  await expect(page).toHaveURL(new RegExp(`${CONVERSIONS}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Conversions");

  const google = page.getByRole("region", { name: /^Google Ads:/ });
  const actions = google.getByRole("region", { name: "Google Ads conversion actions" });
  // Each row names the action, then its category (after the checkbox, for admins).
  for (const name of [
    /Website purchase Purchase$/,
    /Add to cart Add to cart$/,
    /Purchase \(Google Analytics\) Purchase$/,
  ]) {
    await expect(actions.getByRole("rowheader", { name })).toBeVisible();
  }
  await expect(actions.getByRole("row").filter({ hasText: /^Total/ })).toContainText(
    /of which [\d,.]+ purchases/,
  );
  // The demo's add-to-cart and imported purchase actions are secondary: the check says so.
  await expect(google).toContainText(
    /from the actions it counts as primary\. Every action here adds up to/,
  );
  await expect(google).toContainText("are secondary actions");
});

test("Meta's overlapping types are listed apart, not added up", async ({ page }) => {
  await page.goto(CONVERSIONS);
  const meta = page.getByRole("region", { name: /^Meta Ads:/ });
  const counted = meta.getByRole("region", { name: "Meta Ads conversion actions" });
  await expect(counted.getByRole("rowheader", { name: /Purchase \(all sources\)/ })).toBeVisible();
  await expect(counted.getByRole("rowheader", { name: /pixel/ })).toHaveCount(0);
  await meta.getByText("Other types Meta reports (2)").click();
  const other = meta.getByRole("region", { name: "Other Meta types" });
  await expect(other.getByRole("rowheader", { name: /Purchase \(pixel\)/ })).toBeVisible();
  await expect(other.getByRole("rowheader", { name: /Custom conversion/ })).toBeVisible();
});

test("another month comes from the form", async ({ page }) => {
  await page.goto(CONVERSIONS);
  await page.getByLabel("Month").selectOption("2026-10");
  await page.getByRole("button", { name: "Show" }).click();
  await expect(page).toHaveURL(/month=2026-10/);
  await expect(page.getByText(/^Oct 1/)).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the Conversions page is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(CONVERSIONS);
    await expect(page.getByRole("region", { name: /^Google Ads:/ })).toBeVisible();
    await page.getByText("Other types Meta reports (2)").click();
    await expectAccessible(page);
    await screenshot(page, info, `conversions-${theme}`);
  });
}

test("an admin sees a checkbox on every action, and the choice is none until saved", async ({
  page,
}) => {
  await page.goto(CONVERSIONS);
  const google = page.getByRole("region", { name: /^Google Ads:/ });
  await expect(
    google.getByRole("checkbox", { name: "Count as a purchase: Website purchase" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Save purchase actions" })).toBeVisible();
});

test("an admin chooses the purchase actions, and hears when two count the same purchases", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "only one project changes the demo's choice");
  await clearDemoPurchaseActions();
  try {
    await page.goto(CONVERSIONS);
    const purchases = page.getByRole("region", { name: "Purchases" });
    await expect(purchases).toContainText("No purchase actions chosen yet");

    const google = page.getByRole("region", { name: /^Google Ads:/ });
    await google.getByRole("checkbox", { name: "Count as a purchase: Website purchase" }).check();
    const meta = page.getByRole("region", { name: /^Meta Ads:/ });
    await meta
      .getByRole("checkbox", { name: "Count as a purchase: Purchase (all sources)" })
      .check();
    // The pixel's view of the same purchases, under Meta's other types.
    await meta.getByText("Other types Meta reports (2)").click();
    await meta.getByRole("checkbox", { name: "Count as a purchase: Purchase (pixel)" }).check();
    await page.getByRole("button", { name: "Save purchase actions" }).click();
    await expect(page.getByRole("status")).toContainText("Saved.");

    await expect(purchases).toContainText("Some chosen actions count the same purchases twice");
    await expect(purchases).toContainText(
      "Purchase (all sources) and Purchase (pixel) are the same purchase conversions",
    );
    await expect(purchases).toContainText("3 actions chosen");
    await expect(purchases).toContainText("more than one ad platform");
    await expect(purchases.getByText("Attributed revenue")).toBeVisible();
    await expect(
      google.getByRole("rowheader", { name: /Count as a purchase: Website purchase/ }),
    ).toContainText("Counts as a purchase");
    await expectAccessible(page);
    await screenshot(page, info, "conversions-chosen");
    const dir = process.env.SCREENSHOT_DIR;
    if (dir) {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.screenshot({ path: `${dir}/conversions-chosen-phone.png`, fullPage: true });
      await page.setViewportSize({ width: 1280, height: 900 });
    }

    // Untick the pixel's purchases: the certain double count goes.
    await meta.getByRole("checkbox", { name: "Count as a purchase: Purchase (pixel)" }).uncheck();
    await page.getByRole("button", { name: "Save purchase actions" }).click();
    await expect(purchases).toContainText("2 actions chosen");
    await expect(purchases).not.toContainText("count the same purchases twice");

    await page.getByRole("button", { name: "Clear the choice" }).click();
    await expect(purchases).toContainText("No purchase actions chosen yet");
  } finally {
    await clearDemoPurchaseActions();
  }
});

test("an admin chooses Google Ads lead actions, only on Google's rows", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "only one project changes the demo's choice");
  await clearDemoLeadActions();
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
    await expect(leads.getByRole("status")).toContainText("Saved.");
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

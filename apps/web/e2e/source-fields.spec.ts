import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot } from "./support.ts";

// "From your sources" on the Fields page (ADR 0044, Decision 11), behind BACKCAST_SOURCE_FIELDS,
// which the Playwright config turns on. The demo picks GA4's form id and Google Ads' ad network
// (packages/demo/src/picks.ts). Pausing changes the demo's pick for every project, so only the
// desktop project pauses, and it resumes the pick before it ends.
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;

test.beforeEach(async ({ request }) => {
  await makeDemoAdmin(request);
});

test("each source in reports lists its picked fields with their status", async ({ page }, info) => {
  await page.goto(FIELDS);
  const section = page.getByRole("region", { name: "From your sources" });
  await expect(section).toBeVisible();
  const ga4 = section.locator("li", { hasText: "Form ID" });
  await expect(ga4).toContainText("Live");
  await expect(ga4).toContainText("ga4.custom_event.form_id");
  const ads = section.locator("li", { hasText: "Ad network type" });
  await expect(ads).toContainText("google_ads.segments.ad_network_type");
  await section.scrollIntoViewIfNeeded();
  await expectAccessible(page);
  await screenshot(page, info, "source-fields-light", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "source-fields-dark", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
});

test("Add fields reads the source's catalog through its login, and says when none works", async ({
  page,
}, info) => {
  await page.goto(FIELDS);
  const section = page.getByRole("region", { name: "From your sources" });
  const dialog = page.getByRole("dialog", { name: "Add Google Analytics 4 fields" });
  await clickUntilShown(
    section.getByRole("button", { name: "Add fields from Google Analytics 4" }),
    dialog,
  );
  // The demo's accounts have no login: the catalog can't be read, and the dialog says why.
  await expect(
    dialog.getByText(/No working Google Analytics 4 login reaches this account/),
  ).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "source-fields-catalog-light", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "source-fields-catalog-dark", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
});

test("a pick pauses, keeping its rows, and resumes", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Pausing changes the demo's pick for every project.");
  await page.goto(FIELDS);
  const section = page.getByRole("region", { name: "From your sources" });
  const pick = section.locator("li", { hasText: "Ad network type" });
  await pick.getByRole("button", { name: "Pause Ad network type" }).click();
  await expect(pick).toContainText("Not landing. Its rows still answer.");
  await pick.getByRole("button", { name: "Resume Ad network type" }).click();
  await expect(pick).toContainText("Backfilling the last year");
  // The demo's rows are all there: live again, as its load leaves it.
  await inDemo((c) =>
    c
      .query(
        "update connection_field_picks set status = 'live' where pick_key = 'segments.ad_network_type'",
      )
      .then(() => undefined),
  );
});

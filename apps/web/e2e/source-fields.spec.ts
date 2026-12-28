import { expect, test } from "@playwright/test";
import { connect, removeFieldPick } from "@backcast/db";
import {
  databaseUrl,
  DEMO_BRAND_ID,
  DEMO_GA4_CONNECTION_ID,
  DEMO_WORKSPACE_ID,
  inDemo,
  makeDemoAdmin,
} from "./fixtures.ts";
import { clickUntilShown, expectAccessible, expectFocusKept, screenshot } from "./support.ts";

// "From your sources" on the Fields page (ADR 0044, Decision 11). The demo picks GA4's form id and
// Google Ads' ad network (packages/demo/src/picks.ts). Pausing changes the demo's pick for every project, so only the
// desktop project pauses, and it resumes the pick before it ends. The catalog is the stand-in's in
// lib/e2e-google.ts, read through the stand-in login it gives the demo's GA4 property; each project
// picks and removes a field of its own ("E2E source fields phone" or "… desktop"), whose id says
// "narrow" or "wide", since an id naming a phone reads as a person's (ADR 0044, Decision 7).
const FIELDS = `/w/demo/b/${DEMO_BRAND_ID}/fields`;
const SPEC_FIELD = { phone: "customEvent:e2e_sf_narrow", desktop: "customEvent:e2e_sf_wide" };

/** Removes the field one project picks, as the spec leaves the demo, whatever a run left. */
async function removeSpecPick(project: "phone" | "desktop"): Promise<void> {
  const db = connect(databaseUrl(), { max: 1 });
  try {
    await db.tenant.withWorkspace(DEMO_WORKSPACE_ID, (tx) =>
      removeFieldPick(
        tx,
        DEMO_BRAND_ID,
        DEMO_GA4_CONNECTION_ID,
        SPEC_FIELD[project],
        // Only the picked stream: the demo's standard streams stay as loaded.
        { resetStreams: () => ["picked_fields"] },
      ),
    );
  } finally {
    await db.close();
  }
}

test.beforeEach(async ({ request }) => {
  await makeDemoAdmin(request);
});

test("each source in reports lists its picked fields with their status", async ({ page }, info) => {
  await page.goto(`${FIELDS}?tab=sources`);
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

test("Add fields reads the source's catalog through its login, grouped as the platform groups it", async ({
  page,
}, info) => {
  await page.goto(`${FIELDS}?tab=sources`);
  const section = page.getByRole("region", { name: "From your sources" });
  const dialog = page.getByRole("dialog", { name: "Add Google Analytics 4 fields" });
  await clickUntilShown(
    section.getByRole("button", { name: "Add fields from Google Analytics 4" }),
    dialog,
  );
  // Read from the stand-in for GA4's metadata (lib/e2e-google.ts), through its stand-in login:
  // what Backcast lands is already there, and a person's field and a rate without its parts are
  // grayed with the reason.
  await expect(dialog.getByRole("group", { name: "Custom" })).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: /^Page path/ })).toBeVisible();
  await expect(dialog.getByRole("checkbox", { name: /^Customer email/ })).toBeDisabled();
  await expect(dialog.getByRole("checkbox", { name: /^Bounce rate/ })).toBeDisabled();
  await expectAccessible(page);
  await screenshot(page, info, "source-fields-catalog-light", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await expectAccessible(page);
  await screenshot(page, info, "source-fields-catalog-dark", { fullPage: false });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
});

test("a field found by searching the catalog is picked, backfills, and is removed", async ({
  page,
}, info) => {
  // Each project picks a field of its own from the stand-in's catalog, so they never race.
  const project = info.project.name === "phone" ? "phone" : "desktop";
  const label = `E2E source fields ${project}`;
  await removeSpecPick(project);
  try {
    await page.goto(`${FIELDS}?tab=sources`);
    const section = page.getByRole("region", { name: "From your sources" });
    const dialog = page.getByRole("dialog", { name: "Add Google Analytics 4 fields" });
    await clickUntilShown(
      section.getByRole("button", { name: "Add fields from Google Analytics 4" }),
      dialog,
    );
    await dialog.getByLabel("Search fields").fill(`source fields ${project}`);
    await expect(dialog.getByRole("checkbox")).toHaveCount(1);
    await dialog.getByRole("checkbox", { name: new RegExp(`^${label}`) }).check();
    await dialog.getByRole("button", { name: "Add field" }).click();
    await expect(dialog).toBeHidden();
    const pick = section.locator("li", { hasText: label });
    await expect(pick).toContainText("Backfilling the last year");
    await expect(pick).toContainText(
      `ga4.custom_event.e2e_sf_${project === "phone" ? "narrow" : "wide"}`,
    );
    // Nothing reads it yet, so it can be removed, which deletes its rows after asking.
    await pick.getByRole("button", { name: `Remove ${label}` }).click();
    await pick.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(section.locator("li", { hasText: label })).toHaveCount(0);
    await expectFocusKept(page);
  } finally {
    await removeSpecPick(project);
  }
});

test("a pick pauses, keeping its rows, and resumes", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Pausing changes the demo's pick for every project.");
  await page.goto(`${FIELDS}?tab=sources`);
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

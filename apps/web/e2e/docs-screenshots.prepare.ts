import { expect, test as prepare } from "@playwright/test";
import {
  clearDocsReport,
  DOCS_REPORT,
  pinDemoSyncTimes,
  prepareDocsGoals,
} from "./docs-fixtures.ts";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown } from "./support.ts";

// Before the docs screenshots (playwright.docs.config.ts): the e2e user is an admin, as the
// assistant's settings need, and the demo has the docs engagement, its targets and a report made
// the way someone would make one, from the Monthly report starter. The connections' last syncs are
// set to the morning of the pinned "today", so the pictures don't change with the day they're taken.
prepare("prepare the demo for the docs screenshots", async ({ page, request }) => {
  await makeDemoAdmin(request);
  await prepareDocsGoals();
  await pinDemoSyncTimes();
  await clearDocsReport();
  await page.goto(`/w/demo/b/${DEMO_BRAND_ID}/reports`);
  const dialog = page.getByRole("dialog", { name: "New report" });
  await clickUntilShown(page.getByRole("button", { name: "New report" }), dialog);
  await dialog.getByLabel("Name", { exact: true }).fill(DOCS_REPORT);
  await dialog.getByRole("button", { name: "Monthly report", exact: true }).click();
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}\/edit$/);
  // A second tab, and published, as a report someone shares would be.
  await page.getByRole("button", { name: "Add tab", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Add a tab" })
    .getByRole("button", { name: "Paid media", exact: true })
    .click();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published as version 1.")).toBeVisible();
});

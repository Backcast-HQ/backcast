import { randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  DEMO_WORKSPACE_ID,
  inDemo,
  makeDemoAdmin,
  seedBrandLink,
} from "./fixtures.ts";
import { expectAccessible, expectFocusKept, screenshot, useTheme } from "./support.ts";

// Brand links, the team's side (ADR 0020): links are made from a saved report's page now
// (report-share.spec.ts), so a brand's Overview has no Share and its Sharing tab is gone. Links
// made to the monthly report or the Overview before keep working until revoked, from Older brand
// links on the Reports page. Each project's links carry its name, and are revoked when it's done.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
const prefix = (project: string) => `E2E sharing ${project} `;

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await inDemo((c) =>
    c
      .query(
        "update share_links set revoked_at = now() where workspace_id = $1 and starts_with(label, $2) and revoked_at is null",
        [DEMO_WORKSPACE_ID, prefix(info.project.name)],
      )
      .then(() => undefined),
  );
});

// Publishing, sharing, revoking and deleting reports are for owners and admins.
test.beforeEach(async ({ request }) => {
  await makeDemoAdmin(request);
});

const label = (what: string) =>
  `${prefix(test.info().project.name)}${what} ${randomBytes(3).toString("hex")}`;

test("the Overview has no Share, and the old Sharing tab goes to Reports", async ({ page }) => {
  await page.goto(BRAND);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Sharing" })).toHaveCount(0);
  await page.goto(`${BRAND}/sharing`);
  await expect(page).toHaveURL(new RegExp(`${BRAND}/reports$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Reports");
});

test("an older brand link is listed on Reports, and revoking it stops it", async ({
  page,
  browser,
}) => {
  const name = label("older");
  const path = await seedBrandLink(
    "brand_overview",
    { range: "last-28", compare: "previous_year", metric: null },
    name,
  );
  await page.goto(`${BRAND}/reports`);
  const section = page.getByRole("region", { name: "Older brand links" });
  const card = section.getByRole("listitem").filter({ hasText: name });
  await expect(card).toContainText("Live");
  await expect(card).toContainText("Overview · Last 28 days, vs same days last year");

  await card.getByText("Revoke…").click();
  await card.getByRole("button", { name: "Revoke link" }).click();
  await expect(card.getByRole("status").last()).toHaveText(
    `Revoked “${name}”. It no longer works.`,
  );
  await expectFocusKept(page);
  await expect(card.getByRole("heading", { name })).toBeFocused();

  const outside = await browser.newContext();
  const reader = await outside.newPage();
  await reader.goto(path);
  await expect(reader.getByRole("heading", { level: 1 })).not.toHaveText(/Fernhill/);
  await outside.close();
  await expect(card).toContainText("Revoked");
});

for (const theme of ["light", "dark"] as const) {
  test(`older brand links are accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await seedBrandLink("brand_report", { month: "latest" }, label(`board ${theme}`));
    await page.goto(`${BRAND}/reports`);
    const section = page.getByRole("region", { name: "Older brand links" });
    await expect(section).toBeVisible();
    await section.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `older-brand-links-${theme}`, { fullPage: false });
  });
}

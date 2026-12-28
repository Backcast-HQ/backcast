import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, makeDemoAdmin } from "./fixtures.ts";
import { clickUntilShown, expectAccessible, screenshot, useTheme, toast } from "./support.ts";

// Sharing a saved report from its own page (ADR 0020): the link shows the latest published
// version, every page of it, to anyone with the link; the report's page lists its links to copy or
// revoke. Each test makes its own report, named for the project and the run.
const REPORTS = `/w/demo/b/${DEMO_BRAND_ID}/reports`;
const PREFIX = "E2E report share";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

// Publishing, sharing, revoking and deleting reports are for owners and admins.
test.beforeEach(async ({ request }) => {
  await makeDemoAdmin(request);
});

// The reports this worker made, and only those: another worker of the same project (a repeat, or
// a retry) may still be using its own.
const mine: string[] = [];

test.afterAll(async () => {
  if (mine.length === 0) return;
  await inDemo(async (client) => {
    await client.query(
      `update share_links set revoked_at = now()
       where workspace_id = $1 and view_kind = 'saved_report' and revoked_at is null
         and view_id in (select id from reports where workspace_id = $1 and name = any($2))`,
      [DEMO_WORKSPACE_ID, mine],
    );
    await client.query(`delete from reports where workspace_id = $1 and name = any($2)`, [
      DEMO_WORKSPACE_ID,
      mine,
    ]);
  });
});

/** A report from the Monthly report starter, with a second page, published; returns its page. */
async function publishedReport(page: Page, what: string): Promise<{ name: string; url: string }> {
  const name = `${PREFIX} ${what} ${test.info().project.name} ${Date.now()}`;
  mine.push(name);
  await page.goto(REPORTS);
  const dialog = page.getByRole("dialog", { name: "New report" });
  await clickUntilShown(page.getByRole("button", { name: "New report" }), dialog);
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: "Monthly report", exact: true }).click();
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}\/edit$/);
  await page.getByRole("button", { name: "Add tab", exact: true }).click();
  const tab = page.getByRole("dialog", { name: "Add a tab" });
  await tab.getByRole("button", { name: "Paid media", exact: true }).click();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Published as version 1.")).toBeVisible();
  const url = page.url().replace(/\/edit$/, "");
  return { name, url };
}

async function shareDialog(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Share this report" });
  await clickUntilShown(page.getByRole("button", { name: "Share", exact: true }), dialog);
  return dialog;
}

test("a published report is shared from its page, opens at the link, and is revoked there", async ({
  page,
  browser,
}, info) => {
  const report = await publishedReport(page, "made");
  await page.goto(report.url);
  const dialog = await shareDialog(page);
  await expect(dialog).toContainText(`${report.name} as last published, with every page`);
  await dialog.getByLabel("Label (optional)").fill("Board pack");
  await dialog.getByRole("button", { name: "Make link" }).click();
  const made = page.getByRole("dialog", { name: "Your link is ready" });
  const link = (await made.getByTestId("new-share-link").textContent()) ?? "";
  expect(link).toMatch(/\/r\/[a-z0-9]{16}_[A-Za-z0-9_-]{43}$/);
  // Copied, a toast says so over the dialog, and the clipboard has it.
  await made.getByRole("button", { name: "Copy link" }).click();
  await expect(toast(page)).toHaveText("Copied to the clipboard.");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  await expectAccessible(page);
  await screenshot(page, info, "toast-copied-in-dialog", { fullPage: false });
  // The dialog points at the report's own list, and lands focus on it.
  await made.getByRole("link", { name: "Share links" }).click();
  await expect(made).toBeHidden();
  await expect(page.getByRole("heading", { name: "Share links" })).toBeFocused();

  const section = page.getByRole("region", { name: "Share links" });
  const card = section.getByRole("listitem").filter({ hasText: "Board pack" });
  await expect(card).toContainText("Live");
  await expect(card).toContainText(report.name);

  // The list fetches the link again to copy it. A browser that refuses gets it to select by hand.
  const again = card.getByRole("button", { name: "Copy link: Board pack" });
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await again.click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  await page.evaluate(() => {
    navigator.clipboard.write = () => Promise.reject(new DOMException("no", "NotAllowedError"));
  });
  await again.click();
  await expect(toast(page)).toHaveText("Couldn't copy. Select the link and copy it yourself.");
  await expect(card.getByText(link)).toBeVisible();

  // Someone outside the team, with no account, opens it: the report, its pages and no internals.
  const outside = await browser.newContext();
  const reader = await outside.newPage();
  await reader.goto(link);
  await expect(reader.getByRole("heading", { level: 1 })).toHaveText(report.name);
  await expect(reader.getByRole("navigation", { name: "Report pages" })).toBeVisible();
  await expect(reader.getByText("Include internal targets and notes")).toHaveCount(0);
  await reader.getByRole("link", { name: "Paid media", exact: true }).click();
  await expect(reader.getByRole("link", { name: "Paid media", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await screenshot(reader, info, "shared-saved-report", { fullPage: false });

  await card.getByText("Revoke…").click();
  await card.getByRole("button", { name: "Revoke link" }).click();
  await expect(toast(page)).toHaveText("Share link “Board pack” revoked. It no longer works.");
  await expect(card).toContainText("Revoked");
  await reader.reload();
  await expect(reader.getByRole("heading", { level: 1 })).not.toHaveText(report.name);
  await outside.close();
});

test("a report never published asks to be published before it's shared", async ({ page }) => {
  const name = `${PREFIX} draft ${test.info().project.name} ${Date.now()}`;
  mine.push(name);
  await page.goto(REPORTS);
  const dialog = page.getByRole("dialog", { name: "New report" });
  await clickUntilShown(page.getByRole("button", { name: "New report" }), dialog);
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByRole("button", { name: "Blank", exact: true }).click();
  await expect(page).toHaveURL(/\/reports\/[0-9a-f-]{36}\/edit$/);
  await page.goto(page.url().replace(/\/edit$/, ""));
  const share = await shareDialog(page);
  await expect(share).toContainText("publish it first");
  await expect(share.getByRole("button", { name: "Make link" })).toHaveCount(0);
});

test("deleting a report stops its links", async ({ page, browser }) => {
  const report = await publishedReport(page, "deleted");
  await page.goto(report.url);
  const dialog = await shareDialog(page);
  await dialog.getByRole("button", { name: "Make link" }).click();
  const link =
    (await page
      .getByRole("dialog", { name: "Your link is ready" })
      .getByTestId("new-share-link")
      .textContent()) ?? "";
  await page.getByRole("button", { name: "Done" }).click();
  await page.goto(`${report.url}/edit`);
  await clickUntilShown(
    page.getByRole("button", { name: "Delete…" }),
    page.getByRole("dialog", { name: "Delete this report?" }),
  );
  await page
    .getByRole("dialog", { name: "Delete this report?" })
    .getByRole("button", { name: "Delete report" })
    .click();
  await expect(page).toHaveURL(new RegExp(`${REPORTS}$`));
  const outside = await browser.newContext();
  const reader = await outside.newPage();
  await reader.goto(link);
  await expect(reader.getByText(report.name)).toHaveCount(0);
  await outside.close();
});

for (const theme of ["light", "dark"] as const) {
  test(`sharing a report is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    const report = await publishedReport(page, theme);
    await page.goto(report.url);
    const dialog = await shareDialog(page);
    await expectAccessible(page);
    await screenshot(page, info, `report-share-dialog-${theme}`, { fullPage: false });
    await dialog.getByLabel("Label (optional)").fill("Monthly review");
    await dialog.getByRole("button", { name: "Make link" }).click();
    await page.getByRole("button", { name: "Done" }).click();
    const section = page.getByRole("region", { name: "Share links" });
    await expect(section.getByRole("listitem")).toHaveCount(1);
    await section.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `report-share-links-${theme}`, { fullPage: false });
  });

  test(`all pages show in order, each printing on a new sheet, in ${theme} mode`, async ({
    page,
    browser,
  }, info) => {
    await useTheme(page, theme);
    const report = await publishedReport(page, `pages ${theme}`);
    await page.goto(report.url);
    await page.getByRole("link", { name: "All pages" }).click();
    await expect(page).toHaveURL(/[?&]pages=all/);
    await expect(page.getByRole("link", { name: "All pages" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const pages = page.locator("section[aria-labelledby^='page-']");
    await expect(pages).toHaveCount(2);
    await expect(pages.nth(1).locator("h2[id^='page-']")).toHaveText("Paid media");
    // Printed, each page after the first starts a new sheet.
    await page.emulateMedia({ media: "print" });
    await expect(pages.nth(0)).not.toHaveCSS("break-before", "page");
    await expect(pages.nth(1)).toHaveCSS("break-before", "page");
    await page.emulateMedia({ media: "screen" });
    await expectAccessible(page);
    await screenshot(page, info, `report-all-pages-${theme}`);

    // A share link shows every page too, as published, with shared targets only.
    const dialog = await shareDialog(page);
    await dialog.getByRole("button", { name: "Make link" }).click();
    const link =
      (await page
        .getByRole("dialog", { name: "Your link is ready" })
        .getByTestId("new-share-link")
        .textContent()) ?? "";
    await page.getByRole("button", { name: "Done" }).click();
    const outside = await browser.newContext();
    const reader = await outside.newPage();
    await reader.goto(`${link}?pages=all`);
    await expect(reader.locator("section[aria-labelledby^='page-']")).toHaveCount(2);
    await expect(reader.getByText("Include internal targets and notes")).toHaveCount(0);
    await outside.close();
  });
}

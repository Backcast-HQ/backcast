import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, deleteFixtureSheets, makeDemoAdmin, sheetFixture } from "./fixtures.ts";
import { expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// Connecting a Google Sheets tab from pasting a login to the connection, against the fake Google
// in lib/e2e-google.ts (BACKCAST_E2E_FAKE_GOOGLE, set by the Playwright config): nothing here
// reaches Google. Each project links a spreadsheet of its own and removes what it made.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const START = `/api/connect/start`;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureSheets(info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureSheets(info.project.name);
});

test("Google Sheets signs in with Google, asking only to read spreadsheets", async ({
  page,
  request,
}) => {
  await page.goto(`${CONNECTIONS}/new`);
  await page
    .getByRole("list", { name: "Platforms" })
    .getByRole("link", { name: /^Google Sheets/ })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Connect Google Sheets" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  const res = await request.get(`${START}/sheets?slug=demo&brandId=${DEMO_BRAND_ID}`, {
    maxRedirects: 0,
  });
  const to = new URL(res.headers().location ?? "");
  expect(to.origin).toBe("https://accounts.google.com");
  expect(to.searchParams.get("scope")).toBe(
    "openid https://www.googleapis.com/auth/spreadsheets.readonly",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`a sheet is linked, mapped and connected, accessibly, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await deleteFixtureSheets(info.project.name);
    const fixture = sheetFixture(info.project.name);
    await page.goto(`${CONNECTIONS}/new?provider=sheets`);
    await openPaste(page);
    const paste = page.locator("form").filter({ has: page.getByLabel("Refresh token") });
    await paste.getByLabel("OAuth client ID").fill("e2e-client.apps.example.com");
    await paste.getByLabel("OAuth client secret").fill("e2e-only-client-secret");
    await paste.getByLabel("Refresh token").fill(fixture.refreshToken);
    await paste.getByRole("button", { name: "Check and continue" }).click();

    // The login is saved; the wizard asks for the sheet.
    await expect(
      page.getByRole("heading", { level: 1, name: "Connect a Google Sheets tab" }),
    ).toBeVisible();
    const link = page.getByLabel("Sheet link");
    await link.fill("https://example.com/not-a-sheet");
    await page.getByRole("button", { name: "Read columns" }).click();
    await expect(page.locator("#sheet-error")).toContainText("isn't a Google Sheets link");
    await expect(link).toHaveValue("https://example.com/not-a-sheet");
    await expectAccessible(page);
    await screenshot(page, info, `sheet-link-${theme}`);

    await link.fill(`https://docs.google.com/spreadsheets/d/${fixture.spreadsheetId}/edit#gid=0`);
    await page.getByRole("button", { name: "Read columns" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "E2E media plan" })).toBeVisible();
    await expect(page.getByLabel("Tab")).toHaveValue("Spend");

    // The date column is found, its samples shown as dates, and the totals row is called out.
    const date = page.getByLabel("Date column");
    await expect(date).toHaveValue("Date");
    await expect(page.getByText("2026-12-01", { exact: true })).toBeVisible();
    await expect(page.getByText(/1 of the 13 rows read has no date/)).toBeVisible();
    // Leads has an "n/a": it starts as text; as a number it warns, and the mapping still saves.
    const leads = page.getByRole("radiogroup", { name: "Leads" });
    await expect(leads.getByRole("radio", { name: "Text" })).toBeChecked();
    await leads.getByText("Number", { exact: true }).click();
    await expect(page.getByText(/3 of the 13 filled cells aren't numbers/)).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `sheet-mapping-${theme}`);

    // With no number column, the mapping can't be saved, and says why.
    await page.getByRole("radiogroup", { name: "Spend" }).getByText("Skip").click();
    await leads.getByText("Skip").click();
    await expect(page.getByText(/Mark at least one column as a number/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Connect sheet" })).toBeDisabled();
    await page.getByRole("radiogroup", { name: "Spend" }).getByText("Number").click();

    await page.getByRole("button", { name: "Connect sheet" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    // The other project's sheet can be listed too: this one is told by its spreadsheet.
    const card = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name: "E2E media plan: Spend" }) })
      .filter({ hasText: fixture.spreadsheetId });
    await expect(card.getByRole("region", { name: /Feeds$/ })).toContainText(
      "No custom metrics yet",
    );
    await expectAccessible(page);
    if (process.env.SCREENSHOT_DIR) {
      await card.screenshot({
        path: `${process.env.SCREENSHOT_DIR}/sheet-connected-${theme}-${info.project.name}.png`,
      });
    }
    await deleteFixtureSheets(info.project.name);
  });
}

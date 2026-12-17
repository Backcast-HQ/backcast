import { expect, test } from "@playwright/test";
import { csvFixture, DEMO_BRAND_ID, deleteFixtureFiles, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// Connecting a CSV file by its link, from pasting a login to the connection, against the fake file
// host in lib/e2e-google.ts (BACKCAST_E2E_FAKE_GOOGLE, set by the Playwright config): nothing here
// reaches the network. Each project links a file of its own and removes what it made.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureFiles(info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureFiles(info.project.name);
});

for (const theme of ["light", "dark"] as const) {
  test(`a CSV file is linked, mapped and connected, accessibly, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await deleteFixtureFiles(info.project.name);
    const fixture = csvFixture(info.project.name);
    await page.goto(`${CONNECTIONS}/new?provider=csv`);
    const paste = page.locator("form").filter({ has: page.getByLabel("Authorization header") });
    await paste.getByLabel("Authorization header").fill(fixture.authorization);
    // Any link on the host will do: the login keeps its origin.
    await paste.getByLabel("File host").fill(`${fixture.folder}anything.csv`);
    await paste.getByRole("button", { name: "Check and continue" }).click();

    // The login is saved; the wizard asks for the file, refusing a link it mustn't fetch.
    await expect(page.getByRole("heading", { level: 1, name: "Connect a CSV file" })).toBeVisible();
    const link = page.getByLabel("File link");
    await link.fill("https://169.254.169.254/latest/meta-data.csv");
    await page.getByRole("button", { name: "Read columns" }).click();
    await expect(page.locator("#sheet-error")).toContainText(
      "That link names an address that isn't public.",
    );
    await expectAccessible(page);
    await screenshot(page, info, `csv-link-${theme}`);

    await link.fill(fixture.link);
    await page.getByRole("button", { name: "Read columns" }).click();
    await expect(page.getByRole("heading", { level: 2, name: "kosten.csv" })).toBeVisible();
    await expect(page.getByLabel("Tab")).toHaveCount(0);

    // A semicolon file is read the European way: day first, decimal commas.
    await expect(page.getByLabel("Date column")).toHaveValue("Datum");
    await expect(page.getByText("2026-12-01", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("radiogroup", { name: "Kosten" }).getByRole("radio", { name: "Number" }),
    ).toBeChecked();
    await expectAccessible(page);
    await screenshot(page, info, `csv-mapping-${theme}`);

    await page.getByRole("button", { name: "Connect file" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    const card = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name: "kosten.csv" }) })
      .filter({ hasText: fixture.link });
    // Brought into view and marked, wherever it sorts in the list.
    await expect(card.getByRole("heading", { level: 2, name: "kosten.csv" })).toBeFocused();
    await expect(card).toBeInViewport();
    await expect(card.getByText("New", { exact: true })).toBeVisible();
    await expect(card.getByRole("region", { name: /Feeds$/ })).toContainText(
      "No custom metrics yet",
    );
    await expectAccessible(page);
    if (process.env.SCREENSHOT_DIR) {
      await card.screenshot({
        path: `${process.env.SCREENSHOT_DIR}/csv-connected-${theme}-${info.project.name}.png`,
      });
    }
    await deleteFixtureFiles(info.project.name);
  });
}

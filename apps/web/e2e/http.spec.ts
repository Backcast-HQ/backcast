import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, deleteHttpFixtures, httpFixture, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// Connecting an HTTP request (ADR 0027), from the login to the connection, against the fake JSON
// API in lib/e2e-google.ts (BACKCAST_E2E_FAKE_GOOGLE, set by the Playwright config): nothing here
// reaches the network. Each project uses a request of its own and removes what it made.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteHttpFixtures(info.project.name);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteHttpFixtures(info.project.name);
});

for (const theme of ["light", "dark"] as const) {
  test(`an HTTP request is built, tested, mapped and connected, accessibly, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await deleteHttpFixtures(info.project.name);
    const fixture = httpFixture(info.project.name);
    await page.goto(`${CONNECTIONS}/new?provider=http`);

    // The login: a bearer token and the one origin it may go to.
    const login = page.getByRole("form", { name: "HTTP login" });
    await expect(login.getByLabel("How the API signs in")).toHaveValue("bearer");
    await login.getByLabel("API origin").fill(fixture.origin);
    await login.getByLabel("Token").fill(fixture.token);
    await expectAccessible(page);
    await screenshot(page, info, `http-login-${theme}`);
    await login.getByRole("button", { name: "Save and continue" }).click();

    // The wizard starts on the login's origin, with the preset's header to check.
    await expect(
      page.getByRole("heading", { level: 1, name: "Build an HTTP request" }),
    ).toBeVisible();
    await expect(page.getByLabel("Header 1 value")).toHaveValue("Bearer {{secret.token}}");
    await expect(page.getByText("{{secret.token}}", { exact: true })).toBeVisible();
    // The page never holds the token itself.
    expect(await page.content()).not.toContain(fixture.token);

    // A URL it mustn't fetch is refused before anything is sent.
    const url = page.getByLabel("URL", { exact: true });
    await url.fill("https://169.254.169.254/latest/meta-data");
    await page.getByRole("button", { name: "Test request" }).click();
    await expect(page.locator("#http-error")).toContainText("names an address that isn't public");

    await url.fill(fixture.url);
    await page.getByLabel("Pages", { exact: true }).selectOption("page");
    await page.getByLabel("Page parameter (optional)").fill("page");
    await page.getByLabel("Records path").fill("data.rows");
    await page.getByRole("button", { name: "Test request" }).click();
    const result = page.getByRole("region", { name: "What came back" });
    await expect(result).toContainText("Records found");
    await expect(result.getByText("200", { exact: true })).toBeVisible();
    await expect(result.getByText("Found", { exact: true })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `http-request-${theme}`);

    // The mapping: the date field is suggested, and each other field as it looks.
    await expect(page.getByLabel("Date field")).toHaveValue("date");
    await expect(
      page
        .getByRole("radiogroup", { name: "metrics.spend" })
        .getByRole("radio", { name: "Number" }),
    ).toBeChecked();
    await expect(
      page.getByRole("radiogroup", { name: "channel.name" }).getByRole("radio", { name: "Text" }),
    ).toBeChecked();
    await page.getByLabel("Label for metrics.spend").fill("Spend");
    await page.getByRole("button", { name: "Show the rows this makes" }).click();
    await expect(page.getByText("custom.spend", { exact: true })).toBeVisible();
    await expect(page.getByText("custom.metrics_calls", { exact: true })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `http-mapping-${theme}`);

    await page.getByRole("button", { name: "Connect request" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    const name = fixture.url.replace("https://", "");
    const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });
    await expect(card.getByRole("heading", { level: 2, name })).toBeFocused();
    await expect(card).toBeInViewport();
    await expect(card.getByText("New", { exact: true })).toBeVisible();
    await expectAccessible(page);
    if (process.env.SCREENSHOT_DIR) {
      await card.screenshot({
        path: `${process.env.SCREENSHOT_DIR}/http-connected-${theme}-${info.project.name}.png`,
      });
    }
    await deleteHttpFixtures(info.project.name);
  });
}

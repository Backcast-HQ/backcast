import { expect, test, type Page } from "@playwright/test";
import {
  DEMO_CLIENT_ID,
  deleteFixtureApiKeys,
  fixtureKeyPrefix,
  makeDemoAdmin,
} from "./fixtures.ts";
import { expectAccessible, openMenu, screenshot, useTheme, type Theme } from "./support.ts";

// The demo workspace's API keys, as an admin. Every key a spec makes is named with its project's
// prefix and deleted before and after, so runs never pile keys up or clear each other's.
const PAGE = "/w/demo/settings/api-keys";
const TOKEN = /^bck_[a-z0-9]{16}_[A-Za-z0-9_-]{43}$/;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFixtureApiKeys(info.project.name);
});

// Playwright reads fixtures from a destructured first argument, so it must be there, even empty.
// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFixtureApiKeys(info.project.name);
});

const keyName = (project: string, what: string) => `${fixtureKeyPrefix(project)} ${what}`;

/** Makes a key through the form and returns the token it shows. */
async function makeKey(
  page: Page,
  name: string,
  opts: { scope?: string; internal?: boolean } = {},
): Promise<string> {
  const form = page.getByRole("form", { name: "Make an API key" });
  await form.getByLabel("Name").fill(name);
  if (opts.scope) await form.getByLabel("Can read").selectOption(opts.scope);
  if (opts.internal) await form.getByRole("radio", { name: "Internal too" }).check();
  await form.getByRole("button", { name: "Make key" }).click();
  const shown = page.getByTestId("new-key-token");
  await expect(shown).toHaveText(TOKEN);
  return (await shown.textContent()) ?? "";
}

/** The card for a key in the list. */
const card = (page: Page, name: string) =>
  page
    .getByRole("list", { name: "API keys" })
    .locator("> li")
    .filter({ has: page.getByRole("heading", { name, exact: true }) });

test("the workspace's menu links to its API keys", async ({ page }, info) => {
  await page.goto("/w/demo");
  const nav =
    info.project.name === "phone" ? await openMenu(page) : page.getByRole("complementary");
  await nav.getByRole("link", { name: "API keys" }).click();
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await expect(page.getByRole("heading", { level: 1, name: "API keys" })).toBeVisible();
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`the API keys page is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(PAGE);
    await expect(page.getByRole("heading", { level: 1, name: "API keys" })).toBeVisible();
    // Picking internal targets warns before the key is made.
    await page.getByRole("radio", { name: "Internal too" }).check();
    await expect(page.getByText("This key returns internal targets.")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `api-keys-form-${theme}`);

    await page.getByRole("radio", { name: "Shared with the client" }).check();
    await makeKey(page, keyName(info.project.name, `${theme} screenshot`));
    await expectAccessible(page);
    // Screenshots never carry a real key, even one from a test database.
    await page
      .getByTestId("new-key-token")
      .evaluate((el) => (el.textContent = "bck_<key id>_<secret>"));
    await screenshot(page, info, `api-keys-new-${theme}`);
  });
}

test("a new key is shown once, then never again", async ({ page }, info) => {
  const name = keyName(info.project.name, "once");
  await page.goto(PAGE);
  const token = await makeKey(page, name);
  const secret = token.split("_").slice(2).join("_");
  await expect(page.getByText("This is the only time the key is shown.")).toBeVisible();

  // Done puts it away; a reload doesn't bring it back, in the page or in what the server sent.
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("new-key-token")).toHaveCount(0);
  const reloaded = await page.reload();
  const sent = (await reloaded?.text()) ?? "";
  expect(sent).toContain(name);
  expect(sent).not.toContain(secret);
  expect(await page.content()).not.toContain(secret);

  const listed = card(page, name);
  await expect(listed).toContainText("All clients");
  await expect(listed).toContainText("Shared with the client");
  await expect(listed).toContainText("Never");
  await expect(listed).toContainText("Active");
});

test("an internal key says so in the list", async ({ page }, info) => {
  const name = keyName(info.project.name, "internal");
  await page.goto(PAGE);
  await makeKey(page, name, { internal: true });
  await expect(card(page, name)).toContainText("Internal too");
});

test("a key for one client offers no internal targets", async ({ page }, info) => {
  const name = keyName(info.project.name, "one client");
  await page.goto(PAGE);
  const form = page.getByRole("form", { name: "Make an API key" });
  await form.getByLabel("Can read").selectOption(DEMO_CLIENT_ID);
  await expect(form.getByRole("radio")).toHaveCount(0);
  await expect(form).toContainText("only sees targets shared with the client");
  await makeKey(page, name, { scope: DEMO_CLIENT_ID });
  const listed = card(page, name);
  await expect(listed).not.toContainText("All clients");
  await expect(listed).toContainText("Shared with the client");
});

test("a blank name is refused", async ({ page }) => {
  await page.goto(PAGE);
  const form = page.getByRole("form", { name: "Make an API key" });
  // Past the browser's own check, so the server's answer shows.
  await form.getByLabel("Name").evaluate((el) => el.removeAttribute("required"));
  await form.getByLabel("Name").fill("   ");
  await form.getByRole("button", { name: "Make key" }).click();
  await expect(form.getByRole("alert")).toHaveText("Give the key a name.");
  await expect(page.getByTestId("new-key-token")).toHaveCount(0);
});

test("a refused form keeps its scope, so a retry never widens the key", async ({ page }) => {
  await page.goto(PAGE);
  const form = page.getByRole("form", { name: "Make an API key" });
  await form.getByLabel("Can read").selectOption(DEMO_CLIENT_ID);
  await form.getByLabel("Name").evaluate((el) => el.removeAttribute("required"));
  await form.getByLabel("Name").fill("   ");
  await form.getByRole("button", { name: "Make key" }).click();
  await expect(form.getByRole("alert")).toHaveText("Give the key a name.");
  await expect(form.getByLabel("Can read")).toHaveValue(DEMO_CLIENT_ID);
  await expect(form.getByRole("radio")).toHaveCount(0);
});

test("revoking a key asks first, then stops it", async ({ page }, info) => {
  const name = keyName(info.project.name, "revoked");
  await page.goto(PAGE);
  await makeKey(page, name);
  const listed = card(page, name);
  await listed.getByText("Revoke…").click();
  await expect(listed).toContainText("Anything using it stops working at once.");
  await listed.getByRole("button", { name: "Revoke key" }).click();
  await expect(listed.getByRole("button", { name: "Revoke key" })).toHaveCount(0);
  await expect(listed).toContainText("Revoked");
  await expect(listed).not.toContainText("Active");
  await expectAccessible(page);
  await screenshot(page, info, "api-keys-list");
});

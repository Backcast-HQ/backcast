import { expect, test, type Page } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  deleteFixtureApiKeys,
  fixtureKeyPrefix,
  makeDemoAdmin,
} from "./fixtures.ts";
import {
  expectAccessible,
  expectFocusKept,
  openMenu,
  screenshot,
  type Theme,
  useTheme,
  toast,
} from "./support.ts";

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

/**
 * Opens "Make a key". The button needs JavaScript, and a click before the page has hydrated does
 * nothing, so it clicks again until the dialog shows.
 */
async function openForm(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Make an API key" });
  await expect(async () => {
    await page.getByRole("button", { name: "Make a key" }).click();
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return dialog.getByRole("form", { name: "Make an API key" });
}

/** Makes a key through the dialog and returns the token it shows, leaving the dialog open. */
async function makeKey(
  page: Page,
  name: string,
  opts: { scope?: string; internal?: boolean } = {},
): Promise<string> {
  const form = await openForm(page);
  await form.getByLabel("Name").fill(name);
  if (opts.scope) await form.getByLabel("Can read").selectOption(opts.scope);
  if (opts.internal) await form.getByRole("radio", { name: "Internal too" }).check();
  await form.getByRole("button", { name: "Make key" }).click();
  const shown = page
    .getByRole("dialog", { name: "Copy your key now" })
    .getByTestId("new-key-token");
  await expect(shown).toHaveText(TOKEN);
  return (await shown.textContent()) ?? "";
}

/** Makes a key and closes the dialog with Done. */
async function makeKeyAndClose(
  page: Page,
  name: string,
  opts: { scope?: string; internal?: boolean } = {},
) {
  await makeKey(page, name, opts);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** The card for a key in the list. */
const card = (page: Page, name: string) =>
  page
    .getByRole("list", { name: "API keys" })
    .locator("> li")
    .filter({ has: page.getByRole("heading", { name, exact: true }) });

test("the workspace's Settings links to its API keys", async ({ page }, info) => {
  await page.goto("/w/demo");
  const nav =
    info.project.name === "phone" ? await openMenu(page) : page.getByRole("complementary");
  await nav.getByRole("link", { name: "Settings", exact: true }).click();
  await page
    .getByRole("navigation", { name: "Settings" })
    .getByRole("link", { name: "API keys", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`${PAGE}$`));
  await expect(page.getByRole("heading", { level: 1, name: "API keys" })).toBeVisible();
});

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`the API keys page is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(PAGE);
    await expect(page.getByRole("heading", { level: 1, name: "API keys" })).toBeVisible();
    await screenshot(page, info, `api-keys-${theme}`);
    // Picking internal targets warns before the key is made.
    const form = await openForm(page);
    await form.getByRole("radio", { name: "Internal too" }).check();
    await expect(page.getByText("This key returns internal targets.")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `api-keys-form-${theme}`);

    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await makeKey(page, keyName(info.project.name, `${theme} screenshot`));
    await expectAccessible(page);
    // Screenshots never carry a real key, even one from a test database.
    await page
      .getByTestId("new-key-token")
      .evaluate((el) => (el.textContent = "bck_<key id>_<secret>"));
    await screenshot(page, info, `api-keys-new-${theme}`);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(
      card(page, keyName(info.project.name, `${theme} screenshot`)).getByText("New", {
        exact: true,
      }),
    ).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `api-keys-made-${theme}`);
  });
}

test("a new key is shown once, then never again", async ({ page }, info) => {
  const name = keyName(info.project.name, "once");
  await page.goto(PAGE);
  const token = await makeKey(page, name);
  const secret = token.split("_").slice(2).join("_");
  await expect(page.getByText("This is the only time its key is shown")).toBeVisible();
  // Focus moves to the new title, so the step is read from the top. Neither Escape (twice)
  // nor a click outside the dialog loses the key.
  await expect(page.getByRole("heading", { name: "Copy your key now" })).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("new-key-token")).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(page.getByTestId("new-key-token")).toBeVisible();

  // Done puts it away and lands on the new key, marked New; a reload doesn't bring the token
  // back, in the page or in what the server sent, and forgets it was new.
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("new-key-token")).toHaveCount(0);
  await expect(card(page, name).getByRole("heading", { name })).toBeFocused();
  await expect(card(page, name).getByText("New", { exact: true })).toBeVisible();
  const reloaded = await page.reload();
  const sent = (await reloaded?.text()) ?? "";
  expect(sent).toContain(name);
  expect(sent).not.toContain(secret);
  expect(await page.content()).not.toContain(secret);
  await expect(card(page, name).getByText("New", { exact: true })).toHaveCount(0);

  const listed = card(page, name);
  await expect(listed).toContainText("All brands");
  await expect(listed).toContainText("Shared only");
  await expect(listed).toContainText("Never");
  await expect(listed).toContainText("Active");
});

test("an internal key says so in the list", async ({ page }, info) => {
  const name = keyName(info.project.name, "internal");
  await page.goto(PAGE);
  await makeKeyAndClose(page, name, { internal: true });
  await expect(card(page, name)).toContainText("Internal too");
});

test("a key for one brand offers no internal targets", async ({ page }, info) => {
  const name = keyName(info.project.name, "one brand");
  await page.goto(PAGE);
  const form = await openForm(page);
  await form.getByLabel("Can read").selectOption(DEMO_BRAND_ID);
  await expect(form.getByRole("radio")).toHaveCount(0);
  await expect(form).toContainText("only sees shared targets");
  await form.getByRole("button", { name: "Cancel" }).click();
  await makeKeyAndClose(page, name, { scope: DEMO_BRAND_ID });
  const listed = card(page, name);
  await expect(listed).not.toContainText("All brands");
  await expect(listed).toContainText("Shared only");
});

test("a blank name is refused", async ({ page }) => {
  await page.goto(PAGE);
  const form = await openForm(page);
  // Past the browser's own check, so the server's answer shows.
  await form.getByLabel("Name").evaluate((el) => el.removeAttribute("required"));
  await form.getByLabel("Name").fill("   ");
  await form.getByRole("button", { name: "Make key" }).click();
  await expect(form.getByRole("alert")).toHaveText("Give the key a name.");
  await expect(page.getByTestId("new-key-token")).toHaveCount(0);
});

test("a refused form keeps its scope, so a retry never widens the key", async ({ page }) => {
  await page.goto(PAGE);
  const form = await openForm(page);
  await form.getByLabel("Can read").selectOption(DEMO_BRAND_ID);
  await form.getByLabel("Name").evaluate((el) => el.removeAttribute("required"));
  await form.getByLabel("Name").fill("   ");
  await form.getByRole("button", { name: "Make key" }).click();
  await expect(form.getByRole("alert")).toHaveText("Give the key a name.");
  await expect(form.getByLabel("Can read")).toHaveValue(DEMO_BRAND_ID);
  await expect(form.getByRole("radio")).toHaveCount(0);
});

test("revoking a key asks first, then stops it", async ({ page }, info) => {
  const name = keyName(info.project.name, "revoked");
  await page.goto(PAGE);
  await makeKeyAndClose(page, name);
  const listed = card(page, name);
  await listed.getByText("Revoke…").click();
  await expect(listed).toContainText("Anything using it stops working at once.");
  await listed.getByRole("button", { name: "Revoke key" }).click();
  await expect(toast(page)).toHaveText(`API key “${name}” revoked.`);
  await expect(listed.getByRole("button", { name: "Revoke key" })).toHaveCount(0);
  await expectFocusKept(page);
  await expect(listed).toContainText("Revoked");
  await expect(listed).not.toContainText("Active");
  await expectAccessible(page);
  await screenshot(page, info, "api-keys-list");
});

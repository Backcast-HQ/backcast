import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// Connecting Mailchimp (ADR 0026, amended at build): pasting an account's API key and picking the
// one account it reaches, against the stand-in in lib/e2e-google.ts. Nothing reaches Mailchimp.
// Each run's key is its own account, removed when done.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
/** A made-up key on the us21 data center that the stand-in answers: "e2e0", 28 hex, "-us21". */
const keyFor = (prefix: string) =>
  `${prefix}${randomBytes(16).toString("hex")}`.slice(0, 32) + "-us21";
const accountOf = (key: string) => `Example Outfitters ${key.slice(24, 32)}`;

async function paste(page: Page, key: string): Promise<void> {
  await page.goto(`${CONNECTIONS}/new?provider=mailchimp`);
  await openPaste(page);
  await page.getByLabel("API key").fill(key);
  await page.getByRole("button", { name: "Check and continue" }).click();
}

async function remove(page: Page, name: string): Promise<void> {
  await page.goto(CONNECTIONS);
  const card = page.getByRole("list", { name: "Connections" }).locator("> li").filter({
    hasText: name,
  });
  if ((await card.count()) === 0) return;
  await card.getByText("Remove…").click();
  await card.getByRole("button", { name: "Remove connection and its data" }).click();
  await expect(page.getByRole("main").getByText(name)).toHaveCount(0);
}

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

for (const theme of ["light", "dark"] as const) {
  test(`the Mailchimp form asks for an account's API key, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=mailchimp`);
    await openPaste(page);
    await expect(page.getByText(/Mailchimp has no read-only key/)).toBeVisible();
    await expect(page.getByLabel("API key")).toHaveAttribute("type", "password");
    // Mailchimp connects by pasting a key: no sign-in is offered.
    await expect(page.getByRole("button", { name: /Sign in with/ })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `connect-mailchimp-${theme}`);
  });
}

test("a key lists the one account it reaches, and it connects", async ({ page }, info) => {
  const key = keyFor("e2e0");
  const account = accountOf(key);
  try {
    await paste(page, key);
    await expect(
      page.getByRole("heading", { level: 1, name: "Pick Mailchimp accounts" }),
    ).toBeVisible();
    await expect(page.getByRole("checkbox", { name: new RegExp(account) })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, "connect-mailchimp-pick");
    await page.getByRole("checkbox", { name: new RegExp(account) }).check();
    await page.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    const card = page.getByRole("list", { name: "Connections" }).locator("> li").filter({
      hasText: account,
    });
    await expect(card).toContainText(`Mailchimp · e2e${key.slice(24, 32)}`);
  } finally {
    await remove(page, account);
  }
});

test("a deleted key is refused", async ({ page }) => {
  await paste(page, keyFor("e2e0dead"));
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Mailchimp");
});

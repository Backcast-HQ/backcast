import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, deleteFakeChoozleConnections, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// Connecting Choozle: pasting an API profile's email and secret key and picking its accounts,
// against the fake API in e2e/fake-choozle.mjs, which checks each sign-in's signature as Choozle
// does. Nothing reaches Choozle. Each project connects its own account and removes it when done.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const KEY = "e2e-only-choozle-key";

const PICKS = {
  phone: { id: "590002", name: "E2E Tea House Choozle" },
  desktop: { id: "590003", name: "E2E Bakery Choozle" },
} as const;
const pick = (project: string) => PICKS[project === "phone" ? "phone" : "desktop"];

async function paste(page: Page, email: string, key = KEY): Promise<void> {
  await page.goto(`${CONNECTIONS}/new?provider=choozle`);
  await page.getByLabel("API profile email").fill(email);
  await page.getByLabel("Secret key").fill(key);
  await page.getByRole("button", { name: "Check and continue" }).click();
}

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFakeChoozleConnections([pick(info.project.name).id]);
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteFakeChoozleConnections([pick(info.project.name).id]);
});

for (const theme of ["light", "dark"] as const) {
  test(`the Choozle form asks for an API profile's email and secret key, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=choozle`);
    await expect(page.getByText(/Choozle API profile/)).toBeVisible();
    await expect(page.getByLabel("API profile email")).toBeVisible();
    await expect(page.getByLabel("Secret key")).toHaveAttribute("type", "password");
    // Choozle has no sign-in to send anyone to: the key is pasted.
    await expect(page.getByRole("button", { name: /Sign in with/ })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `connect-choozle-${theme}`);
  });
}

test("a pasted API profile lists its accounts, and one connects", async ({ page }, info) => {
  const { id, name } = pick(info.project.name);
  await paste(page, "e2e-api@example.com");
  await expect(
    page.getByRole("heading", { level: 1, name: "Pick Choozle accounts" }),
  ).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(3);
  await expectAccessible(page);
  await screenshot(page, info, "connect-choozle-pick");
  await page.getByRole("checkbox", { name }).check();
  await page.getByRole("button", { name: "Connect 1 account" }).click();
  await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
  await expect(
    page.getByRole("list", { name: "Connections" }).locator("> li").filter({ hasText: name }),
  ).toHaveCount(1);
  await deleteFakeChoozleConnections([id]);
});

test("a wrong key says what to check, and never echoes the key", async ({ page }, info) => {
  await paste(page, "e2e-api@example.com", "e2e-wrong-choozle-key");
  const alert = page.locator("#form-error");
  await expect(alert).toContainText("Choozle refused these credentials");
  await expect(alert).not.toContainText("e2e-wrong-choozle-key");
  await expect(page.getByLabel("Secret key")).toHaveValue("");
  await expectAccessible(page);
  await screenshot(page, info, "connect-choozle-refused");
});

test("a profile added to no account says so", async ({ page }) => {
  await paste(page, "e2e-api-empty@example.com");
  await expect(page.locator("#form-error")).toContainText("reach no Choozle accounts");
});

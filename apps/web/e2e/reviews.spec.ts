import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// The review apps' connect forms (ADR 0047): Okendo asks for its User ID and Merchant API key,
// Judge.me for the shop's domain and private token, Yotpo for the store ID and API secret, each
// labeled Beta, with no sign-in to send anyone to. Nothing is saved here: connecting is e2e/reviews.create.spec.ts.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

for (const theme of ["light", "dark"] as const) {
  test(`the Okendo form asks for the User ID and Merchant API key, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=okendo`);
    await openPaste(page);
    await expect(page.getByText(/Merchant API access for the store first/)).toBeVisible();
    await expect(page.getByLabel("Okendo User ID")).toHaveAttribute("type", "text");
    await expect(page.getByLabel("Merchant API key")).toHaveAttribute("type", "password");
    await expect(page.getByText(/Okendo is in beta/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Sign in with/ })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `connect-okendo-${theme}`);
  });

  test(`the Judge.me form asks for the shop domain and private token, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=judge-me`);
    await openPaste(page);
    await expect(page.getByText(/View API token and copy the private token/)).toBeVisible();
    await expect(page.getByLabel("Shop domain")).toHaveAttribute("type", "text");
    await expect(page.getByLabel("Private API token")).toHaveAttribute("type", "password");
    await expect(page.getByText(/Judge\.me is in beta/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Sign in with/ })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `connect-judge-me-${theme}`);
  });

  test(`the Yotpo form asks for the store ID and API secret, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=yotpo`);
    await openPaste(page);
    await expect(page.getByText(/Only a Yotpo account admin can see the secret/)).toBeVisible();
    await expect(page.getByLabel("Store ID")).toHaveAttribute("type", "text");
    await expect(page.getByLabel("API secret")).toHaveAttribute("type", "password");
    await expect(page.getByText(/Yotpo is in beta/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Sign in with/ })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `connect-yotpo-${theme}`);
  });
}

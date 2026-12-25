import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { APPS_PAGE, expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// Affiliate networks (ADR 0056): Impact.com's connect form asks for the account SID and auth
// token, labeled Beta, with no sign-in to send anyone to; Awin and Shopify Collabs are listed on
// Integrations as No API yet, each linking its issue. Nothing is saved here.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

for (const theme of ["light", "dark"] as const) {
  test(`the Impact.com form asks for the account SID and auth token, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=impact`);
    await openPaste(page);
    await expect(page.getByText(/read access to actions and programs/)).toBeVisible();
    await expect(page.getByLabel("Account SID")).toHaveAttribute("type", "text");
    await expect(page.getByLabel("Auth token")).toHaveAttribute("type", "password");
    await expect(page.getByText(/Impact\.com is in beta/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Sign in with/ })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `connect-impact-${theme}`);
  });
}

for (const [id, name, issue] of [
  ["awin", "Awin", 337],
  ["shopify-collabs", "Shopify Collabs", 338],
] as const) {
  test(`Integrations says ${name} can't be connected yet, and links #${issue}`, async ({
    page,
  }) => {
    await page.goto(`${APPS_PAGE}#${id}`);
    const button = page.getByRole("button", { name, exact: true });
    await expect(button).toHaveAccessibleDescription(/No API yet$/);
    await expect(button).toHaveAttribute("aria-expanded", "true");
    const panel = page.getByRole("region", { name, exact: true });
    await expect(panel).toContainText(`${name} can't be connected yet.`);
    await expect(panel.getByRole("link", { name: `Follow issue #${issue}` })).toHaveAttribute(
      "href",
      `https://github.com/Backcast-HQ/backcast/issues/${issue}`,
    );
    await expect(panel.getByRole("heading", { name: "Logins" })).toHaveCount(0);
    await expectAccessible(page);
  });
}

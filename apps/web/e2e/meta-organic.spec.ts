import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// Facebook Pages and Instagram (ADR 0046), against the fake Graph API in e2e/fake-meta.mjs: its
// token reaches invented Pages, two with an Instagram account linked, and nothing reaches Meta.
// After a Facebook Pages sign-in the picker lists each Page with its Instagram account beside it;
// pasted logins stand in for the one sign-in here. Nothing is connected, so nothing to clean up.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;

/** Pastes the fake Meta token for a provider and returns the saved login's id. */
async function addFakeLogin(page: Page, provider: string, name: string): Promise<string> {
  await page.goto(`${CONNECTIONS}/new?provider=${provider}`);
  await openPaste(page);
  const paste = page.locator("form").filter({ has: page.getByLabel("Access token") });
  await paste.getByLabel("Access token").fill("e2e-fake-meta-token");
  await paste.getByRole("button", { name: "Check and continue" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: `Pick ${name} accounts` }),
  ).toBeVisible();
  return new URL(page.url()).pathname.split("/").at(-1) ?? "";
}

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

for (const theme of ["light", "dark"] as const) {
  test(`choosing a Page offers its Instagram account in the same step, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const instagram = await addFakeLogin(page, "instagram", "Instagram");
    const pages = await addFakeLogin(page, "facebook-pages", "Facebook Pages");
    await page.goto(`${CONNECTIONS}/new/${pages}?instagram=${instagram}`);
    await expect(
      page.getByRole("heading", { level: 1, name: "Pick Facebook Pages accounts" }),
    ).toBeVisible();
    // Three Pages, two of them with an Instagram account: five boxes, each its own connection.
    await expect(page.getByRole("checkbox")).toHaveCount(5);
    await expect(
      page.getByRole("checkbox", { name: /Facebook Page\s*E2E Roasters/ }),
    ).toBeVisible();
    await expect(
      page.getByRole("checkbox", { name: /Its Instagram\s*@e2eroasters/ }),
    ).toBeVisible();
    await expect(page.getByText("No Instagram account linked.")).toBeVisible();
    await page.getByRole("checkbox", { name: /Facebook Page\s*E2E Tea House/ }).check();
    await page.getByRole("checkbox", { name: /Its Instagram\s*@e2eteahouse/ }).check();
    await expect(page.getByRole("button", { name: "Connect 2 accounts" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `meta-pages-instagram-pick-${theme}`);
  });
}

test("a Pages sign-in that saved no Instagram login says what to do", async ({ page }) => {
  const pages = await addFakeLogin(page, "facebook-pages", "Facebook Pages");
  await page.goto(`${CONNECTIONS}/new/${pages}?skip=instagram:failed`);
  await expect(page.getByRole("status").filter({ hasText: "Instagram." })).toContainText(
    "Sign in with Meta again, approving the Instagram permissions",
  );
  // The Pages are still offered on their own.
  await expect(page.getByRole("checkbox")).toHaveCount(3);
  await expectAccessible(page);
});

test("Instagram on its own lists the accounts linked to the login's Pages", async ({ page }) => {
  await addFakeLogin(page, "instagram", "Instagram");
  await expect(page.getByRole("checkbox")).toHaveCount(2);
  await expect(page.getByRole("checkbox", { name: /@e2eteahouse/ })).toBeVisible();
});

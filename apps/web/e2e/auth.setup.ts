import { expect, test as setup } from "@playwright/test";
import { removeCreatedWorkspaces, setReleaseCheck } from "./cleanup.ts";
import { E2E_USER, expectAccessible, screenshot, STORAGE_STATE } from "./support.ts";

// Signs the e2e user in once and saves the session for the other specs. On a fresh database the
// user doesn't exist yet and is the first account, so it signs up; after that it signs in.
setup("sign in the e2e user", async ({ page }) => {
  // The other specs expect the demo workspace alone: drop any an earlier create spec made.
  await removeCreatedWorkspaces();
  // A row an update notice run left when it was stopped would show the notice everywhere.
  await setReleaseCheck(null);
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(E2E_USER.email);
  await page.getByLabel("Password").fill(E2E_USER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  const signedIn = page.getByRole("button", { name: "Sign out" }).first();
  const refused = page.locator("#form-error");
  await expect(signedIn.or(refused)).toBeAttached();
  if (await refused.isVisible()) {
    await page.goto("/sign-up");
    await page.getByLabel("Your name").fill(E2E_USER.name);
    await page.getByLabel("Email").fill(E2E_USER.email);
    await page.getByLabel("Password").fill(E2E_USER.password);
    await page.getByRole("button", { name: "Create account" }).click();
    // Refused here means another account came first: the e2e run needs its own database.
    await expect(signedIn).toBeAttached();
  }
  // Join the demo workspace (BACKCAST_DEMO=on) the first time; later runs are already in it.
  await page.goto("/");
  const openDemo = page.getByRole("button", { name: "Open the demo workspace" });
  const inDemo = page.getByRole("heading", { level: 1, name: "Brands" });
  await expect(openDemo.or(inDemo)).toBeVisible();
  if (await openDemo.isVisible()) {
    await expectAccessible(page);
    await screenshot(page, setup.info(), "workspaces-empty");
    await openDemo.click();
    await expect(inDemo).toBeVisible();
  }
  await page.context().storageState({ path: STORAGE_STATE });
  // Open a brand once, so a cold `next dev` has compiled the Overview before a spec's timeouts
  // start counting.
  await page.getByRole("list", { name: "Brands" }).getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: "Key numbers" })).toBeVisible({ timeout: 60_000 });
});

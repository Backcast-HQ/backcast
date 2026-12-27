import { expect, test as setup } from "@playwright/test";
import { freshSetupCode, removeCreatedWorkspaces, setReleaseCheck } from "./cleanup.ts";
import {
  closeFirstWalkthrough,
  E2E_USER,
  expectAccessible,
  screenshot,
  STORAGE_STATE,
} from "./support.ts";

// Signs the e2e user in once and saves the session for the other specs. On a fresh database the
// user doesn't exist yet and is the first account, so it signs up with the install's setup code;
// after that it signs in.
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
    // The code the web app printed at startup is only in its log: a fresh one replaces it, as a
    // restart would.
    const setupCode = await freshSetupCode();
    if (!setupCode) throw new Error("no setup code: the database has an account, or no system URL");
    await page.goto("/sign-up");
    await expectAccessible(page);
    await screenshot(page, setup.info(), "sign-up-first-account");
    // A wrong code is refused, saying only that it didn't work.
    await page.getByLabel("Setup code").fill("7K3QX-M2D9P-0A1BC-DEFGH-JKMNP");
    await page.getByLabel("Your name").fill(E2E_USER.name);
    await page.getByLabel("Email").fill(E2E_USER.email);
    await page.getByLabel("Password").fill(E2E_USER.password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(refused).toHaveText(/^That setup code didn't work\./);
    await expect(page.getByLabel("Setup code")).toHaveAttribute("aria-invalid", "true");
    await page.getByLabel("Setup code").fill(setupCode.toLowerCase());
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
  // A new account's first visit opens the walkthrough (e2e/walkthrough.spec.ts covers it): close
  // it, which the server notes, so it never covers another spec's page.
  if ((await page.locator('dialog[data-walkthrough="first"]').count()) > 0) {
    const tour = page.getByRole("dialog", { name: "How Backcast works" });
    await expect(tour).toBeVisible();
    await closeFirstWalkthrough(page, () => tour.getByRole("button", { name: "Skip" }).click());
  }
  await page.context().storageState({ path: STORAGE_STATE });
  // Open a brand once, so a cold `next dev` has compiled the Overview before a spec's timeouts
  // start counting.
  await page.getByRole("list", { name: "Brands" }).getByRole("link").first().click();
  await expect(page.getByRole("heading", { name: "Key numbers" })).toBeVisible({ timeout: 60_000 });
});

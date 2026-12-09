import { expect, test, type Page } from "@playwright/test";
import { addVerifyInvitation, removeVerifyFixture, verifyFixture } from "./cleanup.ts";
import { clearMailTo, expectAccessible, lastMailTo, mailFilesTo, screenshot } from "./support.ts";

// Email verification for password sign-up (BACKCAST_EMAIL_VERIFICATION=on). Runs only in the
// verify-* projects, against an app started with the setting on (E2E_EMAIL_VERIFICATION=on): the
// other specs run with it off. Signed out throughout; sign-up comes through an invitation, since
// the e2e database already has its first account.

const PASSWORD = "e2e-only-verify-password";

test.beforeEach(() => {
  clearMailTo(verifyFixture(test.info().project.name).email);
});

test.afterEach(async () => {
  await removeVerifyFixture(test.info().project.name);
});

/** The confirmation link in the newest email to `to`. */
async function confirmationLink(to: string): Promise<string> {
  const raw = await lastMailTo(to);
  const match = /https?:\/\/[^\s"<>]+\/api\/auth\/verify-email\?[^\s"<>]+/.exec(raw);
  if (!match) throw new Error(`no confirmation link in the email to ${to}`);
  return match[0].replace(/&amp;/g, "&");
}

async function signIn(page: Page, next: string, email: string) {
  await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("a password sign-up confirms its address before it can sign in", async ({ page }, info) => {
  const project = info.project.name;
  const token = await addVerifyInvitation(project);
  test.skip(token === null, "needs DATABASE_SYSTEM_URL to make the invitation");
  const { email } = verifyFixture(project);
  const invite = `/invite/${token}`;

  // From the invitation, sign up with a password.
  await page.goto(invite);
  await page.getByRole("link", { name: "Create your account with a password" }).click();
  await expect(page.getByLabel("Email")).toHaveValue(email);
  await page.getByLabel("Your name").fill("Verify Person");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();

  // No session yet: the form says to check email, and focus moves to it.
  const sent = page.getByTestId("check-email");
  await expect(sent).toContainText(`We sent a link to ${email}`);
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeFocused();
  await expectAccessible(page);
  await screenshot(page, info, "sign-up-check-email");
  await confirmationLink(email);
  expect(mailFilesTo(email)).toHaveLength(1);

  // Signing in before confirming is refused, and sends a fresh link.
  await signIn(page, invite, email);
  await expect(page.locator("#form-error")).toHaveText(/^Confirm your email address first\./);
  await expect(page).toHaveURL(/\/sign-in/);
  await expectAccessible(page);
  await screenshot(page, info, "sign-in-unconfirmed");
  await expect.poll(() => mailFilesTo(email).length).toBe(2);

  // A link that's been tampered with says so, and confirms nothing.
  const forged = new URL(await confirmationLink(email));
  forged.searchParams.set("token", `${forged.searchParams.get("token") ?? ""}x`);
  await page.goto(forged.toString());
  await expect(page.locator("#social-error")).toHaveText(/^That confirmation link has expired/);
  await expectAccessible(page);
  await screenshot(page, info, "sign-in-bad-link");

  // The real link confirms the address and lands on sign-in, which says so. It signs nobody in.
  await page.goto(await confirmationLink(email));
  await expect(page.locator("#confirmed")).toHaveText(/^Your email address is confirmed\./);
  await expect(page.locator("#social-error")).toHaveCount(0);
  const cookies = await page.context().cookies();
  expect(cookies.some((c) => c.name.endsWith("session_token") && c.value !== "")).toBe(false);
  await expectAccessible(page);
  await screenshot(page, info, "sign-in-confirmed");

  // The password now works, from right there, and goes back to the invitation.
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`${invite}$`));
  await expect(page.getByRole("button", { name: /^Join/ })).toBeVisible();
});

test("a sign-up for an address that has an account looks the same, and mails nothing", async ({
  page,
}, info) => {
  const project = info.project.name;
  const token = await addVerifyInvitation(project);
  test.skip(token === null, "needs DATABASE_SYSTEM_URL to make the invitation");
  const { email } = verifyFixture(project);
  const signUp = async () => {
    await page.goto(`/sign-up?next=${encodeURIComponent(`/invite/${token}`)}`);
    await page.getByLabel("Your name").fill("Verify Person");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByTestId("check-email")).toContainText(`We sent a link to ${email}`);
  };
  await signUp();
  await confirmationLink(email);
  // Unconfirmed, then confirmed: a second sign-up looks like any other and mails nothing.
  await signUp();
  // Give a second email time to arrive, if one were sent.
  await page.waitForTimeout(1_500);
  expect(mailFilesTo(email)).toHaveLength(1);
  await page.goto(await confirmationLink(email));
  await expect(page.locator("#confirmed")).toBeVisible();
  await signUp();
  await page.waitForTimeout(1_500);
  expect(mailFilesTo(email)).toHaveLength(1);
});

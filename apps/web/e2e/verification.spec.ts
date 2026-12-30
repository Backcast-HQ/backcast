import { expect, type Page } from "@playwright/test";
import { addVerifyInvitation, removeVerifyFixture, systemQuery, verifyFixture } from "./cleanup.ts";
import { test } from "./sign-in-fixtures.ts";
import {
  clearMailTo,
  expectAccessible,
  expectNoPolicyViolations,
  lastMailTo,
  mailFilesTo,
  screenshot,
} from "./support.ts";

// Email verification for password sign-up (BACKCAST_EMAIL_VERIFICATION=on). Runs only in the
// verify-* projects, against an app started with the setting on (E2E_EMAIL_VERIFICATION=on): the
// other specs run with it off. Signed out throughout; sign-up comes through an invitation, since
// the e2e database already has its first account.

const PASSWORD = "e2e-only-verify-password";
const OWNERS = "e2e-only-owners-password";

const confirmed = async (email: string) =>
  (
    await systemQuery<{ yes: boolean }>(
      "select email_verified as yes from users where email = $1",
      [email],
    )
  ).rows[0]?.yes;

test.beforeEach(() => {
  clearMailTo(verifyFixture(test.info().project.name).email);
});

test.afterEach(async () => {
  await removeVerifyFixture(test.info().project.name);
});

/** The confirmation link in the newest email to `to`. */
async function confirmationLink(to: string): Promise<string> {
  const raw = await lastMailTo(to);
  const match = /https?:\/\/[^\s"<>]+\/confirm-address\?[^\s"<>]+#[^\s"<>]+/.exec(raw);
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
  await expect(page.locator("#form-error")).toHaveText(/^Confirm your email address first:/);
  await expect(page).toHaveURL(/\/sign-in/);
  await expectAccessible(page);
  await screenshot(page, info, "sign-in-unconfirmed");
  await expect.poll(() => mailFilesTo(email).length).toBe(2);

  // A link that's been tampered with is good for nothing.
  await page.goto(`${await confirmationLink(email)}x`);
  await expect(
    page.getByRole("heading", { name: "There's nothing to confirm with this link" }),
  ).toBeFocused();
  await expectAccessible(page);
  await screenshot(page, info, "confirm-address-bad-link");

  // The real one opens a page and changes nothing, however often a mail scanner opens it.
  const link = await confirmationLink(email);
  for (let i = 0; i < 2; i++) {
    // The same address but for its fragment isn't loaded again by itself.
    await page.goto("about:blank");
    const opened = await page.goto(link);
    expect(opened?.headers()).toMatchObject({
      "referrer-policy": "no-referrer",
      "cache-control": expect.stringContaining("no-store"),
    });
    await expect(
      page.getByText(/^Someone, hopefully you, made a Backcast account for/),
    ).toBeVisible();
    await expect.poll(() => new URL(page.url()).hash).toBe("");
  }
  expect(await confirmed(email)).toBe(false);
  await expectAccessible(page);
  await screenshot(page, info, "confirm-address");

  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Confirm and sign in" }).click();
  await expect(page.locator("#form-error")).toHaveText("That's not this account's password.");
  await expect(page.getByLabel("Password")).toBeFocused();
  expect(await confirmed(email)).toBe(false);

  // The password beside it confirms the address, signs in, and goes back to the invitation.
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Confirm and sign in" }).click();
  await expect(page).toHaveURL(new RegExp(`${invite}$`));
  await expect(page.getByRole("button", { name: /^Join/ })).toBeVisible();
  await expectNoPolicyViolations(page);
  expect(await confirmed(email)).toBe(true);

  await page.context().clearCookies();
  await page.goto(link);
  await expect(page.getByTestId("dead-link")).toBeVisible();
});

test("someone else's account at your address is yours to have, never theirs by your click", async ({
  page,
}, info) => {
  const project = info.project.name;
  const token = await addVerifyInvitation(project);
  test.skip(token === null, "needs DATABASE_SYSTEM_URL to make the invitation");
  const { email } = verifyFixture(project);
  // Whoever sent the invitation has its link, and signs up with it themselves.
  await page.goto(`/sign-up?next=${encodeURIComponent(`/invite/${token}`)}`);
  await page.getByLabel("Your name").fill("Not Them");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByTestId("check-email")).toBeVisible();

  // The address's owner opens what landed in their inbox. Still nothing's confirmed.
  await page.goto(await confirmationLink(email));
  await page.getByRole("button", { name: /^I didn't make this account/ }).click();
  await expect(page.getByRole("heading", { name: "The account is yours to have" })).toBeFocused();
  expect(await confirmed(email)).toBe(false);
  await expectAccessible(page);
  await screenshot(page, info, "confirm-address-not-mine");
  await page.getByLabel("New password").fill(OWNERS);
  await page.getByRole("button", { name: "Set password" }).click();
  await expect(page.locator("#new-password")).toBeVisible();
  expect(await confirmed(email)).toBe(true);

  await signIn(page, `/invite/${token}`, email);
  await expect(page.locator("#form-error")).toContainText("don't match an account");
  await page.getByLabel("Password").fill(OWNERS);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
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
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Confirm and sign in" }).click();
  await expect(page.getByRole("button", { name: /^Join/ })).toBeVisible();
  await page.context().clearCookies();
  await signUp();
  await page.waitForTimeout(1_500);
  expect(mailFilesTo(email)).toHaveLength(1);
});

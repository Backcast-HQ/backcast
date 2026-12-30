import { expect, type Page } from "@playwright/test";
import { ageSession, systemQuery } from "./cleanup.ts";
import {
  agreeAs,
  makePerson,
  NEW_PASSWORD,
  PASSWORD,
  removePerson,
  signInWith,
  waysOf,
  test,
  type Person,
} from "./sign-in-fixtures.ts";
import {
  appMenu,
  clickUntilShown,
  expectAccessible,
  expectFocusKept,
  expectNoPolicyViolations,
  screenshot,
  toast,
  useTheme,
} from "./support.ts";

// Your account: the ways to sign in, and changing them (ADR 0065), each person on their own.
test.use({ storageState: { cookies: [], origins: [] } });

let person: Person;
test.afterEach(() => removePerson(person));

const row = (page: Page, name: string) =>
  page
    .getByRole("list", { name: "Ways to sign in" })
    .getByRole("listitem")
    .filter({ hasText: new RegExp(`^${name}`) });
const dialog = (page: Page, name: string) => page.getByRole("dialog", { name });
const sessionCookie = async (page: Page) =>
  (await page.context().cookies()).find((c) => c.name.endsWith("session_token"));

for (const theme of ["light", "dark"] as const) {
  test(`adds Google, changes the password and removes one, in ${theme}`, async ({
    page,
    browser,
  }, info) => {
    await useTheme(page, theme);
    person = await makePerson(info.project.name, `ways${theme}`, { confirmed: true });
    await signInWith(page, person.email, PASSWORD);
    await (await appMenu(page)).getByRole("link", { name: "Your account" }).click();
    await expect(page).toHaveTitle("Your account · Backcast");
    await expect(row(page, "Password")).toContainText("It's your only way in for now.");
    await expect(row(page, "Password").getByRole("button", { name: /^Remove/ })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `account-${theme}`);

    await agreeAs(page, person.email);
    await row(page, "Google").getByRole("button", { name: "Add Google" }).click();
    await expect(page).toHaveURL(/\/account$/);
    await expect(toast(page)).toContainText("You can sign in with Google from now on.");
    await expect(row(page, "Google")).toContainText("On");
    expect(await waysOf(person)).toEqual(["credential", "google"]);

    // Somebody else has a copy of this browser's sign-in.
    const copy = await browser.newContext({ storageState: await page.context().storageState() });
    const theirs = await copy.newPage();
    await theirs.goto("/account");
    await expect(row(theirs, "Password")).toBeVisible();

    await row(page, "Password").getByRole("button", { name: "Change password" }).click();
    const change = dialog(page, "Change your password");
    await change.getByLabel("Current password").fill("not the password");
    await change.getByLabel("New password").fill(NEW_PASSWORD);
    await change.getByRole("button", { name: "Change password" }).click();
    await expect(change.getByRole("alert")).toHaveText("That's not your current password.");
    await expect(change.getByLabel("Current password")).toBeFocused();
    await expect(change.getByRole("link", { name: "Forgot it?" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `account-change-password-${theme}`);
    await change.getByLabel("Current password").fill(PASSWORD);
    await change.getByLabel("New password").fill(NEW_PASSWORD);
    await change.getByRole("button", { name: "Change password" }).click();
    await expect(toast(page)).toContainText(
      "Password changed, and you're signed out everywhere else.",
    );
    await expect(change).toHaveCount(0);
    await expectFocusKept(page);
    // Still signed in here, and nobody is with the copy.
    await page.reload();
    await expect(row(page, "Password")).toBeVisible();
    await theirs.goto("/account");
    await expect(theirs).toHaveURL(/\/sign-in/);
    await copy.close();

    await row(page, "Google").getByRole("button", { name: "Remove Google" }).click();
    await dialog(page, "Remove Google").getByRole("button", { name: "Remove" }).click();
    await expect(toast(page)).toContainText("Google was removed");
    await expect(row(page, "Google")).toContainText("Off");
    expect(await waysOf(person)).toEqual(["credential"]);
    await expectNoPolicyViolations(page);
  });
}

test("someone who only uses Google adds a password, and can then remove Google", async ({
  page,
}, info) => {
  person = await makePerson(info.project.name, "first", { password: null, confirmed: true });
  await agreeAs(page, person.email);
  await page.goto("/sign-in?next=%2Faccount");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page).toHaveURL(/\/account$/);
  const add = dialog(page, "Add a password");
  await clickUntilShown(row(page, "Password").getByRole("button", { name: "Add a password" }), add);
  await expect(add.getByLabel("Current password")).toHaveCount(0);
  await add.getByLabel("New password").fill(NEW_PASSWORD);
  await add.getByRole("button", { name: "Add password" }).click();
  await expect(toast(page)).toContainText("Password added.");
  await row(page, "Password").getByRole("button", { name: "Remove Password" }).click();
  const remove = dialog(page, "Remove your password");
  await remove.getByLabel("Current password").fill(NEW_PASSWORD);
  await expectAccessible(page);
  await screenshot(page, info, "account-remove-password");
  await remove.getByRole("button", { name: "Remove" }).click();
  await expect(toast(page)).toContainText("Your password was removed");
  expect(await waysOf(person)).toEqual(["google"]);
});

test("Microsoft that hasn't checked the address says so, and goes with a new password", async ({
  page,
}, info) => {
  person = await makePerson(info.project.name, "unvouched", { confirmed: true });
  await signInWith(page, person.email, PASSWORD);
  await page.goto("/account");
  await agreeAs(page, person.email, { vouched: false });
  await row(page, "Microsoft").getByRole("button", { name: "Add Microsoft" }).click();
  await expect(page).toHaveURL(/\/sign-in\/account$/);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(toast(page)).toContainText("You can sign in with Microsoft from now on.");
  await expect(row(page, "Microsoft")).toContainText("never told us that this email address");
  await expectAccessible(page);
  await screenshot(page, info, "account-unvouched");
  await row(page, "Password").getByRole("button", { name: "Change password" }).click();
  const change = dialog(page, "Change your password");
  await change.getByLabel("Current password").fill(PASSWORD);
  await change.getByLabel("New password").fill(NEW_PASSWORD);
  await change.getByRole("button", { name: "Change password" }).click();
  await expect(toast(page)).toContainText("Signing in with Microsoft was removed");
  expect(await waysOf(person)).toEqual(["credential"]);
});

test("the password stays while only a Microsoft nobody vouched for is left, and takes it when Google is", async ({
  page,
}, info) => {
  person = await makePerson(info.project.name, "onlyms", { confirmed: true });
  await signInWith(page, person.email, PASSWORD);
  await systemQuery(
    `insert into accounts (user_id, account_id, provider_id, unvouched)
     values ($1, $2, 'microsoft', true)`,
    [person.userId, `ms-${person.userId}`],
  );
  await page.goto("/account");
  await expect(row(page, "Password")).toContainText("first add a way in besides Microsoft");
  await expect(row(page, "Password").getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await expectAccessible(page);
  await screenshot(page, info, "account-only-unvouched");
  await agreeAs(page, person.email);
  await row(page, "Google").getByRole("button", { name: "Add Google" }).click();
  await expect(toast(page)).toContainText("You can sign in with Google from now on.");
  await row(page, "Password").getByRole("button", { name: "Remove Password" }).click();
  const remove = dialog(page, "Remove your password");
  await expect(remove).toContainText("Microsoft goes with it");
  await remove.getByLabel("Current password").fill(PASSWORD);
  await remove.getByRole("button", { name: "Remove" }).click();
  await expect(toast(page)).toContainText("Signing in with Microsoft was removed");
  expect(await waysOf(person)).toEqual(["google"]);
});

test("an answer in the address that nobody gave is said plainly", async ({ page }, info) => {
  person = await makePerson(info.project.name, "odd", { confirmed: true });
  await signInWith(page, person.email, PASSWORD);
  for (const error of ["constructor", "toString", "__proto__", "made_up"]) {
    expect((await page.goto(`/account?way=google&error=${error}`))?.status()).toBe(200);
    await expect(toast(page)).toContainText("Google wasn't added. Try again.");
  }
});

test("an older sign-in has to sign in again first", async ({ page }, info) => {
  person = await makePerson(info.project.name, "older", { confirmed: true });
  await signInWith(page, person.email, PASSWORD);
  await ageSession((await sessionCookie(page))?.value ?? "");
  await page.goto("/account");
  await expect(page.getByText(/^To change these, sign in again first\./)).toBeVisible();
  await expect(page.getByRole("list", { name: "Ways to sign in" }).getByRole("button")).toHaveCount(
    0,
  );
  await expectAccessible(page);
  await screenshot(page, info, "account-sign-in-again");
  await page.getByRole("button", { name: "Sign in again" }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=%2Faccount$/);
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(
    row(page, "Password").getByRole("button", { name: "Change password" }),
  ).toBeVisible();
});

test("a Google account with another address isn't added, and says why", async ({ page }, info) => {
  person = await makePerson(info.project.name, "another", { confirmed: true });
  await signInWith(page, person.email, PASSWORD);
  await page.goto("/account");
  await agreeAs(page, `other-${person.email}`);
  await row(page, "Google").getByRole("button", { name: "Add Google" }).click();
  await expect(toast(page)).toContainText("Google wasn't added: that account has another email");
  await expect(page).toHaveURL(/\/account$/);
  expect(await waysOf(person)).toEqual(["credential"]);
});

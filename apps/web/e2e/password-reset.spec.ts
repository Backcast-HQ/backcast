import { expect, type Page } from "@playwright/test";
import {
  keysOf,
  linkIn,
  makePerson,
  NEW_PASSWORD,
  PASSWORD,
  removePerson,
  signInWith,
  test,
  type Person,
} from "./sign-in-fixtures.ts";
import {
  expectAccessible,
  expectNoPolicyViolations,
  mailFilesTo,
  screenshot,
  useTheme,
} from "./support.ts";

// Forgot your password (ADR 0065), signed out throughout.
test.use({ storageState: { cookies: [], origins: [] } });

let person: Person;
test.afterEach(() => removePerson(person));

const ask = async (page: Page, email: string) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Forgot your password?" }).click();
  await expect(page).toHaveTitle("Forgot your password? · Backcast");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a link" }).click();
};

test("a forgotten password is set again from an emailed link, once", async ({ page }, info) => {
  person = await makePerson(info.project.name, "reset", { confirmed: true, left: true });
  await ask(page, person.email);
  const panel = page.getByTestId("check-email");
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeFocused();
  await expect(panel).toContainText(`If ${person.email} has an account here`);
  await expectAccessible(page);
  await screenshot(page, info, "forgot-password-sent");

  const link = await linkIn(person.email, "/reset-password");
  const opened = await page.goto(link);
  expect(opened?.headers()).toMatchObject({
    "referrer-policy": "no-referrer",
    "cache-control": expect.stringContaining("no-store"),
  });
  await expect(page).toHaveTitle("Set a new password · Backcast");
  await expect(page.getByText(`For ${person.email}.`)).toBeVisible();
  // The link's secret is out of the address as soon as the page has it.
  await expect.poll(() => new URL(page.url()).hash).toBe("");
  // A confirmed account keeps what it made, so there's nothing to choose.
  await expect(page.getByTestId("take-over")).toHaveCount(0);
  await expectAccessible(page);
  await screenshot(page, info, "reset-password");

  // Too short, with the browser's own check off: the field says so, and the link still works.
  await page.locator("form").evaluate((f) => f.setAttribute("novalidate", ""));
  await page.getByLabel("New password").fill("short");
  await page.getByRole("button", { name: "Set password" }).click();
  await expect(page.locator("#form-error")).toHaveText("Use a password of at least 12 characters.");
  await expect(page.getByLabel("New password")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("New password")).toBeFocused();
  await page.getByLabel("New password").fill(NEW_PASSWORD);
  await page.getByRole("button", { name: "Set password" }).click();
  await expect(page).toHaveURL(/\/sign-in\?reset=1&password=1$/);
  await expect(page.locator("#new-password")).toHaveText(/^Your new password is set\./);
  await expectNoPolicyViolations(page);
  await screenshot(page, info, "sign-in-new-password");

  // The old one is refused, in words that say nothing about the account.
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("#form-error")).toContainText("don't match an account");
  await signInWith(page, person.email, NEW_PASSWORD);
  expect(await keysOf(person)).toEqual(["Looker", "Old laptop"]);

  // They're told, with the way back if it wasn't them.
  await expect.poll(() => mailFilesTo(person.email).length).toBe(2);

  await page.context().clearCookies();
  await page.goto(link);
  await expect(
    page.getByRole("heading", { name: "That link doesn't work any more" }),
  ).toBeFocused();
  await expectAccessible(page);
  await screenshot(page, info, "reset-password-used");
  await page.getByRole("link", { name: "Send me a new link" }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
});

for (const theme of ["light", "dark"] as const) {
  test(`an account nobody confirmed becomes its address's owner's, in ${theme}`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    person = await makePerson(info.project.name, `claim${theme}`, { left: true });
    await ask(page, person.email);
    await page.goto(await linkIn(person.email, "/reset-password"));
    const keep = page.getByTestId("take-over");
    await expect(keep).toContainText("we can't tell whether it was you who made the account");
    await expect(keep).toContainText("The invitation it sent");
    await expect(keep).toContainText(`Harbor claim${theme}`);
    for (const box of await keep.getByRole("checkbox").all()) await expect(box).not.toBeChecked();
    await keep.getByRole("checkbox", { name: /^Looker/ }).check();
    // What's ticked is still ticked after a refusal.
    await page.locator("form").evaluate((f) => f.setAttribute("novalidate", ""));
    await page.getByLabel("New password").fill("short");
    await page.getByRole("button", { name: "Set password" }).click();
    await expect(page.locator("#form-error")).toBeVisible();
    await expect(keep.getByRole("checkbox", { name: /^Looker/ })).toBeChecked();
    await expectAccessible(page);
    await screenshot(page, info, `reset-password-claim-${theme}`);
    await page.getByLabel("New password").fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Set password" }).click();
    await expect(page.locator("#new-password")).toBeVisible();
    expect(await keysOf(person)).toEqual(["Looker"]);
    await signInWith(page, person.email, NEW_PASSWORD);
  });
}

test("an address with no account gets the same answer, and no email", async ({ page }, info) => {
  person = await makePerson(info.project.name, "nobody");
  const nobody = `no-${person.email}`;
  const said: string[] = [];
  for (const email of [person.email, nobody]) {
    await ask(page, email);
    const panel = page.getByTestId("check-email");
    await expect(panel).toBeVisible();
    said.push((await panel.innerText()).replaceAll(email, "…"));
  }
  expect(said[0]).toBe(said[1]);
  await linkIn(person.email, "/reset-password");
  await page.waitForTimeout(1_000);
  expect(mailFilesTo(nobody)).toHaveLength(0);
});

test("asking again and again sends three that work, and says no different", async ({
  page,
}, info) => {
  person = await makePerson(info.project.name, "again", { confirmed: true });
  for (let i = 0; i < 5; i++) {
    await ask(page, person.email);
    await expect(page.getByTestId("check-email")).toBeVisible();
  }
  await expect.poll(() => mailFilesTo(person.email).length).toBe(3);
  await page.waitForTimeout(1_000);
  expect(mailFilesTo(person.email)).toHaveLength(3);
  await page.goto(await linkIn(person.email, "/reset-password"));
  await expect(page.getByText(`For ${person.email}.`)).toBeVisible();
});

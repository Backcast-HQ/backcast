import { createHash } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { systemQuery } from "./cleanup.ts";
import {
  agreeAs,
  keysOf,
  linkIn,
  makePerson,
  PASSWORD,
  removePerson,
  signInWith,
  waysOf,
  test,
  type Person,
} from "./sign-in-fixtures.ts";
import {
  expectAccessible,
  expectNoPolicyViolations,
  mailFilesTo,
  screenshot,
  toast,
  useTheme,
} from "./support.ts";

// Continue with Google or Microsoft, for an address that has an account already (ADR 0065). The
// providers are stand-ins: e2e/sign-in-fixtures.ts answers the browser, and e2e/fake-google-sign-in.mjs
// the app. Signed out throughout.
test.use({ storageState: { cookies: [], origins: [] } });

let person: Person;
test.afterEach(() => removePerson(person));

const continueWith = async (page: Page, name: "Google" | "Microsoft", next = "") => {
  await page.goto(`/sign-in${next}`);
  await page.getByRole("button", { name: `Continue with ${name}` }).click();
};
const brands = (page: Page) => page.getByRole("heading", { level: 1, name: "Brands" });

test("the password once, and both ways work from then on", async ({ page }, info) => {
  person = await makePerson(info.project.name, "once", { left: true });
  const settings = `/w/${person.slug}/settings/api-keys`;
  await agreeAs(page, person.email);
  await continueWith(page, "Google", `?next=${encodeURIComponent(settings)}`);
  await expect(page).toHaveURL(/\/sign-in\/account$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("You already have an account");
  // Only this browser's cookie has it, and no script can read that.
  const cookie = (await page.context().cookies()).find((c) => c.name.endsWith("held-sign-in"));
  expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax" });
  await expectAccessible(page);
  await screenshot(page, info, "held-sign-in");

  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("#password-error")).toContainText("not this account's password");
  await expect(page.getByLabel("Password")).toBeFocused();
  await expect(page.getByLabel("Password")).toHaveValue("");
  await expectAccessible(page);
  await screenshot(page, info, "held-sign-in-wrong-password");

  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${settings}$`));
  await expect(toast(page)).toContainText("You can sign in with Google from now on.");
  await expectNoPolicyViolations(page);
  expect(await waysOf(person)).toEqual(["credential", "google"]);
  expect(await keysOf(person)).toEqual(["Looker", "Old laptop"]);
  expect((await page.context().cookies()).some((c) => c.name.endsWith("held-sign-in"))).toBe(false);
  // Said once.
  await page.reload();
  await expect(page.getByRole("heading", { name: "API keys" })).toBeVisible();
  await expect(toast(page)).toHaveCount(0);

  await page.context().clearCookies();
  await continueWith(page, "Google");
  await expect(brands(page)).toBeVisible();
  await page.context().clearCookies();
  await signInWith(page, person.email, PASSWORD);
});

test("a wrong password sent before the page's script loads still comes back to its box", async ({
  page,
}, info) => {
  person = await makePerson(info.project.name, "early");
  await agreeAs(page, person.email);
  await continueWith(page, "Google");
  await expect(page).toHaveURL(/\/sign-in\/account$/);
  // The same page again, on a connection so slow its scripts never come.
  const scripts = /\/_next\/static\/.*\.js/;
  await page.route(scripts, (route) => route.abort());
  await page.reload();
  await page.getByLabel("Password").fill("not the password");
  const posted = page.waitForRequest((r) => r.method() === "POST" && r.isNavigationRequest());
  await page.unroute(scripts);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await posted;
  await expect(page.locator("#password-error")).toContainText("not this account's password");
  await expect(page.getByLabel("Password")).toBeFocused();
});

for (const theme of ["light", "dark"] as const) {
  test(`without the password, the account is its address's owner's, in ${theme}`, async ({
    page,
    browser,
  }, info) => {
    await useTheme(page, theme);
    person = await makePerson(info.project.name, `mine${theme}`, { left: true });
    // Somebody else is in it, with the password they chose.
    const other = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    const theirs = await other.newPage();
    await signInWith(theirs, person.email, PASSWORD);
    await expect(brands(theirs)).toBeVisible();

    await agreeAs(page, person.email);
    await continueWith(page, "Google");
    await page.getByText("I don't remember it, or didn't choose it").click();
    const left = page.getByTestId("take-over");
    await expect(left).toContainText("Old laptop");
    await expect(left).toContainText("who's in it, which platforms are connected");
    for (const box of await left.getByRole("checkbox").all()) await expect(box).not.toBeChecked();
    await left.getByRole("checkbox", { name: /^Looker/ }).check();
    await expectAccessible(page);
    await screenshot(page, info, `held-sign-in-take-over-${theme}`);
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await expect(brands(page)).toBeVisible();
    await expect(toast(page)).toContainText(
      "This account is yours. Sign in with Google from now on. 1 API key and 1 invitation it had made stopped working.",
    );
    await expectAccessible(page);
    await screenshot(page, info, `held-sign-in-taken-over-${theme}`);
    expect(await waysOf(person)).toEqual(["google"]);
    expect(await keysOf(person)).toEqual(["Looker"]);

    // They're out at once, and their password is nobody's.
    await theirs.reload();
    await expect(theirs).toHaveURL(/\/sign-in/);
    await theirs.getByLabel("Email").fill(person.email);
    await theirs.getByLabel("Password").fill(PASSWORD);
    await theirs.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(theirs.locator("#form-error")).toContainText("don't match an account");
    await other.close();
    await expect.poll(() => mailFilesTo(person.email).length).toBe(1);
  });
}

test("a confirmed account is joined with no page between, and says so", async ({ page }, info) => {
  person = await makePerson(info.project.name, "joined", { confirmed: true });
  await agreeAs(page, person.email);
  for (const name of ["Google", "Microsoft"] as const) {
    await continueWith(page, name);
    await expect(brands(page)).toBeVisible();
    await expect(toast(page)).toContainText(`You can sign in with ${name} from now on.`);
    await page.context().clearCookies();
  }
  expect(await waysOf(person)).toEqual(["credential", "google", "microsoft"]);
});

test("a provider that hasn't checked the address gets one answer, account or not", async ({
  page,
}, info) => {
  person = await makePerson(info.project.name, "unchecked", { confirmed: true });
  const nobody = `no-${person.email}`;
  const said: string[] = [];
  for (const email of [person.email, nobody]) {
    await agreeAs(page, email, { vouched: false });
    await continueWith(page, "Microsoft");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Is this your email address?");
    if (email === person.email) {
      await expectAccessible(page);
      await screenshot(page, info, "held-sign-in-unchecked");
    }
    await page.getByLabel("Password").fill("not the password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.locator("#password-error")).toBeVisible();
    const refused = await page.getByRole("main").innerText();
    await page.getByRole("button", { name: "Email me a link" }).click();
    const mailed = await page.getByTestId("check-email").innerText();
    said.push(`${refused}\n${mailed}`.replaceAll(email, "…"));
  }
  expect(said[0]).toBe(said[1]);
  await linkIn(person.email, "/sign-in/account/link");
  await page.waitForTimeout(1_000);
  expect(mailFilesTo(nobody)).toHaveLength(0);
});

test("a mailed link proves the address only in the browser that asked", async ({
  page,
  browser,
}, info) => {
  person = await makePerson(info.project.name, "mailed", { confirmed: true });
  await agreeAs(page, person.email, { vouched: false });
  await continueWith(page, "Microsoft");
  await page.getByRole("button", { name: "Email me a link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeFocused();
  await screenshot(page, info, "held-sign-in-mailed");
  const link = await linkIn(person.email, "/sign-in/account/link");

  // Its owner, who never asked, opening it where they read their mail.
  const other = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const theirs = await other.newPage();
  await theirs.goto(link);
  await theirs.getByRole("button", { name: "Yes, go on" }).click();
  await expect(theirs.getByRole("heading", { name: "Start again" })).toBeFocused();
  await other.close();

  await page.goto(link);
  await expect.poll(() => new URL(page.url()).hash).toBe("");
  await expect(page.getByRole("button", { name: "Yes, go on" })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "held-sign-in-link");
  expect(await waysOf(person)).toEqual(["credential"]);
  await page.getByRole("button", { name: "Yes, go on" }).click();
  await expect(page).toHaveURL(/\/sign-in\/account$/);
  await page.getByRole("button", { name: "Continue with Microsoft" }).click();
  await expect(brands(page)).toBeVisible();
  expect(await waysOf(person)).toEqual(["credential", "microsoft"]);
});

test("someone invited, whose address Microsoft hasn't checked, proves it and gets an account", async ({
  page,
}, info) => {
  person = await makePerson(info.project.name, "invited");
  const email = `new-${person.email}`;
  const accept = async () => {
    await agreeAs(page, email, { vouched: false });
    await continueWith(page, "Microsoft");
    await page.getByRole("button", { name: "Email me a link" }).click();
    await expect(page.getByTestId("check-email")).toBeVisible();
  };
  await systemQuery("delete from users where email = $1", [email]);
  await systemQuery(
    `insert into invitations (workspace_id, id, email, role, token_hash, expires_at)
     values ($1, gen_random_uuid(), $2, 'member', $3, now() + interval '1 day')`,
    [person.workspaceId, email, createHash("sha256").update(email).digest("hex")],
  );
  await accept();
  await page.goto(await linkIn(email, "/sign-in/account/link"));
  await page.getByRole("button", { name: "Yes, go on" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Finish signing up");
  await expectAccessible(page);
  await screenshot(page, info, "held-sign-in-new-account");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).not.toHaveURL(/\/sign-in/);
  const { rows } = await systemQuery<{ name: string; email_verified: boolean }>(
    "select name, email_verified from users where email = $1",
    [email],
  );
  expect(rows).toEqual([{ name: "E2E Microsoft user", email_verified: true }]);
  await systemQuery("delete from users where email = $1", [email]);
});

test("the page with nothing waiting says to start again", async ({ page }, info) => {
  person = await makePerson(info.project.name, "none");
  const opened = await page.goto("/sign-in/account");
  expect(opened?.headers()).toMatchObject({
    "referrer-policy": "same-origin",
    "cache-control": expect.stringContaining("no-store"),
  });
  await expect(page.getByRole("heading", { name: "Start again" })).toBeFocused();
  await expectAccessible(page);
  await screenshot(page, info, "held-sign-in-none");
  await page.getByRole("link", { name: "Back to signing in" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("it works with JavaScript off", async ({ page: start, browser, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "one width is enough");
  person = await makePerson(info.project.name, "noscript");
  // The stand-in for Google only answers a page that has scripts, so the trip there is made with them.
  await agreeAs(start, person.email);
  await continueWith(start, "Google");
  await expect(start).toHaveURL(/\/sign-in\/account$/);
  const context = await browser.newContext({
    javaScriptEnabled: false,
    storageState: await start.context().storageState(),
    ...(baseURL ? { baseURL } : {}),
  });
  const page = await context.newPage();
  await page.goto("/sign-in/account");
  await page.getByLabel("Password").fill("not the password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator("#password-error")).toBeVisible();
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(brands(page)).toBeVisible();
  await context.close();
});

import { expect, test, type Browser, type TestInfo } from "@playwright/test";
import {
  addSignupSourceInvitation,
  removeSignupSourceFixture,
  signupSourceFixture,
  storedSignupSource,
} from "./cleanup.ts";

// Where a sign-up came from (users.signup_source): the UTM parameters on the sign-up page's URL are
// kept on the new account, and nothing is kept without them. Shown nowhere in the app.

const PASSWORD = "signup-source-only-password-not-secret";
const TAGS = ["utm", "none"] as const;

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  for (const tag of TAGS) await removeSignupSourceFixture(info.project.name, tag);
});

/** Signs someone new up with a password from the sign-up page, with `query` on its URL. */
async function signUpFrom(browser: Browser, info: TestInfo, tag: string, query: string) {
  const token = await addSignupSourceInvitation(info.project.name, tag);
  test.skip(token === null, "needs DATABASE_SYSTEM_URL to make the invitation");
  const { email, name } = signupSourceFixture(info.project.name, tag);
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: info.project.use.viewport ?? null,
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  try {
    const next = encodeURIComponent(`/invite/${token}`);
    await page.goto(`/sign-up?${query}${query ? "&" : ""}next=${next}`);
    await page.getByLabel("Your name").fill(name);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page.getByRole("button", { name: "Join Demo" })).toBeVisible();
    // The cookie that carried the parameters is spent.
    const cookies = await context.cookies();
    expect(cookies.map((c) => c.name)).not.toContain("backcast_signup_source");
  } finally {
    await context.close();
  }
  return email;
}

test("a sign-up from a URL with UTM parameters keeps them", async ({ browser }, info) => {
  const email = await signUpFrom(browser, info, "utm", "utm_source=x&utm_term=dropped");
  expect(await storedSignupSource(email)).toEqual({ utm_source: "x" });
});

test("a sign-up without UTM parameters keeps nothing", async ({ browser }, info) => {
  const email = await signUpFrom(browser, info, "none", "");
  expect(await storedSignupSource(email)).toBeNull();
});

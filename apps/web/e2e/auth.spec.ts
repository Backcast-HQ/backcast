import { expect } from "@playwright/test";
import { test } from "./sign-in-fixtures.ts";
import { clickUntilShown, E2E_USER, expectAccessible, screenshot, useTheme } from "./support.ts";

// Signed out: these start with no session.
test.use({ storageState: { cookies: [], origins: [] } });

test("a signed-out deep link goes to sign-in and comes back after", async ({ page }) => {
  await page.goto("/somewhere/deep?x=1");
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fsomewhere%2Fdeep%3Fx%3D1$/);
  await page.getByLabel("Email").fill(E2E_USER.email);
  await page.getByLabel("Password").fill(E2E_USER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/somewhere\/deep\?x=1$/);
});

test("the home page needs a session", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/);
});

for (const theme of ["light", "dark"] as const) {
  test(`sign-in is accessible in ${theme} mode, errors included`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto("/sign-in");
    await expectAccessible(page);
    await screenshot(page, info, `sign-in-${theme}`);
    await page.getByLabel("Email").fill(E2E_USER.email);
    await page.getByLabel("Password").fill("not-the-password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.locator("#form-error")).toHaveText(
      /^That email and password don't match an account\. If you've signed in here another way/,
    );
    // The email stays; the password doesn't.
    await expect(page.getByLabel("Email")).toHaveValue(E2E_USER.email);
    await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
    await expectAccessible(page);
    await screenshot(page, info, `sign-in-error-${theme}`);
  });
}

test("sign-up after the first account is by invitation", async ({ page }, info) => {
  await page.goto("/sign-up");
  await expectAccessible(page);
  await screenshot(page, info, "sign-up");
  await page.getByLabel("Your name").fill("Second Person");
  await page.getByLabel("Email").fill(`second-${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("a-long-enough-password");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.locator("#form-error")).toContainText("Sign-up needs an invitation link.");
});

test("signing out ends the session", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "one width is enough");
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(E2E_USER.email);
  await page.getByLabel("Password").fill(E2E_USER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Brands" })).toBeVisible();
  await page.getByRole("complementary").getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("an expired session comes back to the page it asked for", async ({
  page,
  context,
  baseURL,
}) => {
  // A session cookie the server no longer knows: the proxy lets it through, the page doesn't.
  await context.addCookies([
    { name: "better-auth.session_token", value: "expired.token", url: baseURL ?? "" },
  ]);
  await page.goto("/?y=2");
  await expect(page).toHaveURL(/\/sign-in\?next=%2F%3Fy%3D2$/);
});

test("a failed sign-up keeps the name and marks only the field at fault", async ({ page }) => {
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Second Person");
  await page.getByLabel("Email").fill(`second-${Date.now()}@example.com`);
  // Short, with the browser's own check off, so the server answers.
  await page.locator("form").evaluate((f) => f.setAttribute("novalidate", ""));
  await page.getByLabel("Password").fill("short");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.locator("#form-error")).toHaveText("Use a password of 12 to 128 characters.");
  await expect(page.getByLabel("Your name")).toHaveValue("Second Person");
  await expect(page.getByLabel("Password")).toHaveAttribute("aria-invalid", "true");
  // Described by the error and still by its own help text.
  await expect(page.getByLabel("Password")).toHaveAttribute(
    "aria-describedby",
    "form-error password-help",
  );
  await expect(page.getByLabel("Email")).not.toHaveAttribute("aria-invalid");
});

test("signed out, home with a query comes back to it after sign-in", async ({ page }) => {
  await page.goto("/?x=1");
  await expect(page).toHaveURL(/\/sign-in\?next=%2F%3Fx%3D1$/);
});

test("sign out still signs out when the session has gone bad", async ({
  page,
  context,
  baseURL,
}, info) => {
  test.skip(info.project.name !== "desktop", "one width is enough");
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(E2E_USER.email);
  await page.getByLabel("Password").fill(E2E_USER.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Brands" })).toBeVisible();
  // The session breaks while the page is open.
  await context.addCookies([
    { name: "better-auth.session_token", value: "broken.token", url: baseURL ?? "" },
  ]);
  await page.getByRole("complementary").getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("API paths answer for themselves, never with a sign-in redirect", async ({
  playwright,
  baseURL,
}) => {
  // A context with no session cookie, as an API brand would be.
  const api = await playwright.request.newContext(baseURL ? { baseURL } : {});
  for (const path of ["/v1/query", "/api/auth/get-session"]) {
    const response = await api.get(path, { maxRedirects: 0 });
    expect(response.headers().location ?? "", path).not.toContain("/sign-in");
  }
  await api.dispose();
});

test("password sign-in and sign-up only go through the forms", async ({ playwright, baseURL }) => {
  if (!baseURL) throw new Error("the e2e projects set baseURL");
  const api = await playwright.request.newContext({ baseURL });
  const origin = baseURL;
  const signIn = await api.post("/api/auth/sign-in/email", {
    headers: { origin },
    data: { email: E2E_USER.email, password: E2E_USER.password },
  });
  expect(signIn.status()).toBe(404);
  const signUp = await api.post("/api/auth/sign-up/email", {
    headers: { origin },
    data: { email: "direct@example.com", password: E2E_USER.password, name: "Direct" },
  });
  expect(signUp.status()).toBe(404);
  expect((await api.get("/api/auth/get-session")).status()).toBe(200);
  await api.dispose();
});

// The fake apps CI sets: the buttons show, and starting one goes to the provider with them.
const PROVIDERS = [
  { name: "Google", host: "accounts.google.com", client: "e2e-only-google-client", id: "google" },
  {
    name: "Microsoft",
    host: "login.microsoftonline.com",
    client: "e2e-only-microsoft-client",
    id: "microsoft",
  },
] as const;

for (const p of PROVIDERS) {
  test(`Continue with ${p.name} goes to ${p.name}, and back to where it started`, async ({
    page,
  }) => {
    // Stop at the provider's door: nothing here may reach the real one.
    let asked: URL | null = null;
    await page.route(`https://${p.host}/**`, async (route) => {
      asked = new URL(route.request().url());
      await route.fulfill({ status: 200, contentType: "text/plain", body: `${p.name} sign-in` });
    });
    await page.goto("/sign-in?next=%2Fw%2Fdemo");
    await page.getByRole("button", { name: `Continue with ${p.name}` }).click();
    await expect(page.getByText(`${p.name} sign-in`)).toBeVisible();
    const url = asked as URL | null;
    expect(url?.searchParams.get("client_id")).toBe(p.client);
    expect(url?.searchParams.get("redirect_uri")).toMatch(
      new RegExp(`/api/auth/callback/${p.id}$`),
    );
    expect(url?.searchParams.get("state")).toBeTruthy();
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`the button this browser used last is marked, and nothing else is kept, in ${theme}`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.route("https://accounts.google.com/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/plain", body: "Google sign-in" }),
    );
    await page.goto("/sign-in");
    await expect(page.getByText("Last used")).toHaveCount(0);
    await clickUntilShown(
      page.getByRole("button", { name: "Continue with Google" }),
      page.getByText("Google sign-in"),
    );
    await page.goto("/sign-in");
    await expect(
      page.getByRole("button", { name: "Continue with Google" }),
    ).toHaveAccessibleDescription("Last used");
    await expect(page.getByText("Last used")).toHaveCount(1);
    await expectAccessible(page);
    await screenshot(page, info, `sign-in-last-used-${theme}`);
    // Clear of the button's own words, and of everything round it, on a small phone and with text
    // set twice as large.
    const width = page.viewportSize()?.width ?? 0;
    for (const [w, size] of [
      [320, "100%"],
      [375, "100%"],
      [320, "200%"],
      [375, "200%"],
      [width, "200%"],
    ] as const) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.evaluate((s) => (document.documentElement.style.fontSize = s), size);
      const covers = await page.evaluate(() => {
        const mark = [...document.querySelectorAll("form span")]
          .find((e) => e.textContent === "Last used" && e.childElementCount === 0)
          ?.getBoundingClientRect();
        if (!mark) return ["no mark"];
        const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const over: string[] = [];
        for (let n = words.nextNode(); n; n = words.nextNode()) {
          const text = n.textContent?.trim();
          if (!text || text === "Last used" || !n.parentElement?.closest("main")) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          for (const r of range.getClientRects()) {
            const apart =
              r.right <= mark.left ||
              r.left >= mark.right ||
              r.bottom <= mark.top ||
              r.top >= mark.bottom;
            if (!apart) over.push(text);
          }
        }
        return over;
      });
      expect(covers, `${w}px at ${size}`).toEqual([]);
      if (w < 400 && width < 400) {
        await screenshot(page, info, `sign-in-last-used-${w}-${size.replace("%", "")}-${theme}`);
      }
    }
    await page.evaluate(() => (document.documentElement.style.fontSize = ""));
    await page.getByLabel("Email").fill(E2E_USER.email);
    await page.getByLabel("Password").fill(E2E_USER.password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).not.toHaveURL(/\/sign-in/);
    // Only which button, never whose sign-in it was.
    const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(kept).toContain('"backcast-last-sign-in":"password"');
    expect(kept).not.toContain(E2E_USER.email);
  });
}

test("a refused Google or Microsoft sign-in says why", async ({ page }, info) => {
  await page.goto("/sign-in?error=unable_to_create_user");
  await expect(page.locator("#social-error")).toContainText("can't sign in here");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "sign-in-providers");
  await page.goto("/sign-in?error=email_not_found");
  await expect(page.locator("#social-error")).toContainText("didn't give us an email address");
});

import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, deleteGoogleGrant, googleGrantFixture, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// "Connect Google": tick several Google products, sign in once for all their scopes, then pick
// accounts for each. Google's consent screen is stood in for here (each project's grant leaves
// GA4 unticked); its token endpoint by lib/e2e-google.ts and YouTube by e2e/fake-youtube.mjs, which
// owns one invented channel per project's refresh token.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const YOUTUBE = [
  "https://www.googleapis.com/auth/youtube.readonly",
  "https://www.googleapis.com/auth/yt-analytics.readonly",
];
const SHEETS = "https://www.googleapis.com/auth/spreadsheets.readonly";
const GA4 = "https://www.googleapis.com/auth/analytics.readonly";
const CHANNELS: Record<string, string> = {
  phone: "E2E Bakery Videos",
  desktop: "E2E Pottery Videos",
};
/** The refresh token each project's sign-in grants, which e2e/fake-youtube.mjs knows. */
const token = (project: string) => `e2e-fake-youtube-g${project}`;

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteGoogleGrant(token(info.project.name));
});

// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await deleteGoogleGrant(token(info.project.name));
});

/**
 * Stands in for Google's consent screen: checks what was asked, then sends the person back to the
 * callback with a code granting `granted` (GA4 left unticked).
 */
async function consentScreen(page: Page, project: string, granted: readonly string[]) {
  const grant = googleGrantFixture(token(project));
  // The browser follows the start route's redirect itself, which a route can't intercept, so the
  // start request is sent here and its redirect to Google answered in Google's place.
  await page.route("**/api/connect/start/google?**", async (route) => {
    const started = await route.fetch({ maxRedirects: 0 });
    const asked = new URL(started.headers().location ?? "");
    expect(asked.origin).toBe("https://accounts.google.com");
    expect(asked.searchParams.get("include_granted_scopes")).toBe("true");
    expect(asked.searchParams.get("scope")?.split(" ")).toEqual([
      "openid",
      GA4,
      ...YOUTUBE,
      SHEETS,
    ]);
    const back = new URL(asked.searchParams.get("redirect_uri") ?? "");
    // The app's own address, whatever the server was told it is.
    const callback = new URL(back.pathname, page.url());
    callback.searchParams.set("code", grant.code(granted));
    callback.searchParams.set("state", asked.searchParams.get("state") ?? "");
    // The nonce cookie the start route set goes to the browser, as it would have.
    await route.fulfill({
      status: 302,
      headers: {
        location: callback.toString(),
        "set-cookie": started.headers()["set-cookie"] ?? "",
      },
    });
  });
}

test("nothing ticked signs in to nothing, and says so", async ({ page }) => {
  await page.goto(`${CONNECTIONS}/new`);
  await page.getByRole("link", { name: /Google, several products/ }).click();
  await expect(page.getByRole("heading", { name: "Connect Google" })).toBeVisible();
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page.getByText("Tick at least one Google product")).toBeVisible();
  // A product that isn't Google's starts no sign-in either.
  const res = await page.request.get(
    `/api/connect/start/google?slug=demo&brandId=${DEMO_BRAND_ID}&product=ga4&product=meta-ads`,
    { maxRedirects: 0 },
  );
  expect(new URL(res.headers().location ?? "", "http://x").searchParams.get("oauth")).toBe("none");
});

test("one sign-in for several products, each product's accounts picked at once", async ({
  page,
}, info) => {
  const project = info.project.name;
  // YouTube's own page offers the chooser, with YouTube ticked.
  await page.goto(`${CONNECTIONS}/new?provider=youtube`);
  await page.getByRole("link", { name: "Connect several with one sign-in" }).click();
  const youtube = page.getByRole("checkbox", { name: /^YouTube/ });
  await expect(youtube).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /^Google Ads/ })).not.toBeChecked();
  for (const theme of ["light", "dark"] as const) {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new/google?product=youtube`);
    await page.getByRole("checkbox", { name: /^Google Analytics 4/ }).check();
    await page.getByRole("checkbox", { name: /^Google Sheets/ }).check();
    await expectAccessible(page);
    await screenshot(page, info, `connect-google-choose-${theme}`);
  }

  await consentScreen(page, project, ["openid", ...YOUTUBE, SHEETS]);
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page).toHaveURL(/\/connections\/new\/google\/accounts\?/);
  await expect(page.getByRole("heading", { name: "Pick Google accounts" })).toBeVisible();
  // GA4 wasn't granted: skipped, plainly, with a way to ask again.
  await expect(
    page.getByText(/Google didn't allow Backcast to read Google Analytics 4/),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Sign in again for Google Analytics 4" }),
  ).toBeVisible();
  // The products signed in, each going on to its own picker.
  await expect(page.getByRole("link", { name: /^Google Sheets/ })).toBeVisible();
  const url = page.url();
  for (const theme of ["light", "dark"] as const) {
    await useTheme(page, theme);
    await page.goto(url);
    await expect(page.getByRole("link", { name: /^YouTube/ })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `connect-google-signed-in-${theme}`);
  }
  // YouTube's picker lists the one channel the sign-in reaches, ticked.
  await page.getByRole("link", { name: /^YouTube/ }).click();
  const channel = page.getByRole("checkbox", { name: new RegExp(CHANNELS[project] ?? "") });
  await expect(channel).toBeChecked();
  await page.getByRole("button", { name: "Connect 1 account" }).click();
  await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
  await expect(page.getByText(CHANNELS[project] ?? "").first()).toBeVisible();
});

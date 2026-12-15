import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, deleteFakeYoutubeConnections, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// Connecting a YouTube channel, against the fake YouTube APIs in e2e/fake-youtube.mjs: each
// project's refresh token owns one invented channel, and nothing reaches Google. Each project
// connects its own channel and removes it when it's done.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const START = `/api/connect/start`;

const PICKS = {
  phone: { name: "E2E Kitchen Videos", channel: "UCe2eFakeChannelPhone001" },
  desktop: { name: "E2E Garden Videos", channel: "UCe2eFakeChannelDesk0001" },
} as const;
const project = (name: string) => (name === "phone" ? "phone" : "desktop");

/** Pastes the project's fake Google login and lands on the channel picker. */
async function addFakeLogin(page: Page, name: string): Promise<void> {
  await page.goto(`${CONNECTIONS}/new?provider=youtube`);
  await openPaste(page);
  const paste = page.locator("form").filter({ has: page.getByLabel("Refresh token") });
  await paste.getByLabel("OAuth client ID").fill("e2e-client.apps.example.com");
  await paste.getByLabel("OAuth client secret").fill("e2e-only-client-secret");
  await paste.getByLabel("Refresh token").fill(`e2e-fake-youtube-${project(name)}`);
  await paste.getByRole("button", { name: "Check and continue" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Pick YouTube accounts" }),
  ).toBeVisible();
}

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFakeYoutubeConnections([PICKS[project(info.project.name)].channel]);
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await deleteFakeYoutubeConnections([PICKS[project(info.project.name)].channel]);
});

test("YouTube signs in with Google, asking for read-only YouTube and Analytics", async ({
  page,
  request,
}) => {
  await page.goto(`${CONNECTIONS}/new`);
  await page
    .getByRole("list", { name: "Platforms" })
    .getByRole("link", { name: /^YouTube/ })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Connect YouTube" })).toBeVisible();
  await expect(page.getByText(/Backcast only reads data/)).toBeVisible();
  const res = await request.get(`${START}/youtube?slug=demo&brandId=${DEMO_BRAND_ID}`, {
    maxRedirects: 0,
  });
  const to = new URL(res.headers().location ?? "");
  expect(to.origin).toBe("https://accounts.google.com");
  expect(to.searchParams.get("scope")).toBe(
    "openid https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/yt-analytics.readonly",
  );
});

for (const theme of ["light", "dark"] as const) {
  test(`the YouTube channel picker is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await addFakeLogin(page, info.project.name);
    // A grant is one channel: its own.
    await expect(page.getByRole("checkbox")).toHaveCount(1);
    await expect(
      page.getByRole("checkbox", { name: new RegExp(PICKS[project(info.project.name)].name) }),
    ).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `youtube-pick-${theme}`);
  });
}

test("the picked channel connects", async ({ page }, info) => {
  const { name, channel } = PICKS[project(info.project.name)];
  await addFakeLogin(page, info.project.name);
  await page.getByRole("checkbox", { name }).check();
  await page.getByRole("button", { name: "Connect 1 account" }).click();
  // Everything connected: straight to the brand's connections, in Pacific days with no currency.
  await expect(page.getByRole("heading", { level: 1, name: "Connections" })).toBeVisible();
  const connection = page
    .getByRole("list", { name: "Connections" })
    .locator("> li")
    .filter({ has: page.getByRole("heading", { level: 2, name }) });
  await expect(connection).toHaveCount(1);
  await expect(connection).toContainText(`YouTube · ${channel}`);
  await expect(connection).toContainText("America/Los Angeles · No currency");
  await expectAccessible(page);
});

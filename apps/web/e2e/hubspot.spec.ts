import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, deleteFakeHubSpotConnection, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// Connecting HubSpot with a service key or private app token, against the fake API in e2e/fake-hubspot.mjs:
// nothing reaches HubSpot. Each project pastes its own token, which reaches its own portal.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
// Joined at run time: written out whole, a made-up token still looks like a real one to
// secret scanning.
const fakeToken = (end: string) => ["pat", "na1", `e2e00000-0000-0000-0000-${end}`].join("-");
const TOKENS = {
  phone: { token: fakeToken("000000000001"), portal: "4900001" },
  desktop: { token: fakeToken("000000000002"), portal: "4900002" },
};
const mine = (project: string) => TOKENS[project === "phone" ? "phone" : "desktop"];

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFakeHubSpotConnection(mine(info.project.name).portal);
});

for (const theme of ["light", "dark"] as const) {
  test(`HubSpot's token form is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=hubspot`);
    await expect(page.getByRole("heading", { level: 1, name: "Connect HubSpot" })).toBeVisible();
    await expect(page.getByText("crm.objects.deals.read", { exact: false })).toBeVisible();
    await expect(page.getByLabel("Service key or private app token")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `hubspot-token-${theme}`);
  });
}

test("a pasted token connects its portal on the brand's days, not the portal's", async ({
  page,
}, info) => {
  const { token, portal } = mine(info.project.name);
  await page.goto(`${CONNECTIONS}/new?provider=hubspot`);
  await page.getByLabel("Service key or private app token").fill(token);
  await page.getByRole("button", { name: "Check and continue" }).click();
  const name = `HubSpot ${portal} (app.hubspot.com)`;
  await page.getByRole("checkbox", { name }).check();
  await page.getByRole("button", { name: "Connect 1 account" }).click();
  await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
  const list = page.getByRole("list", { name: "Connections" });
  await expect(list.locator("> li").filter({ hasText: name })).toHaveCount(1);
  // The fake portal is set to US/Pacific; the demo brand reports in New York.
  expect(await deleteFakeHubSpotConnection(portal)).toBe("America/New_York");
});

test("a token HubSpot refuses is named as refused, and never sent back", async ({ page }) => {
  const token = fakeToken("00000000dead");
  await page.goto(`${CONNECTIONS}/new?provider=hubspot`);
  await page.getByLabel("Service key or private app token").fill(token);
  await page.getByRole("button", { name: "Check and continue" }).click();
  await expect(page.locator("#form-error")).toContainText("HubSpot refused these credentials");
  await expect(page.getByLabel("Service key or private app token")).toHaveValue("");
  expect(await page.content()).not.toContain(token);
});

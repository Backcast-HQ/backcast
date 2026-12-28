import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, expectFocusKept, openPaste, screenshot, useTheme } from "./support.ts";

// Connecting CallRail (ADR 0049): pasting a user's API key and picking the brand's company from
// every company the key reaches, against the stand-in in lib/e2e-google.ts. Nothing reaches
// CallRail. Each run's key is its own company, removed when done.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const keyFor = (prefix: string) => `${prefix}${randomBytes(8).toString("hex")}`;
const companyOf = (key: string) => `Example HVAC ${key.slice(-8)}`;

async function paste(page: Page, key: string): Promise<void> {
  await page.goto(`${CONNECTIONS}/new?provider=callrail`);
  await openPaste(page);
  await page.getByLabel("API key").fill(key);
  await page.getByRole("button", { name: "Check and continue" }).click();
}

async function remove(page: Page, name: string): Promise<void> {
  // Loaded wholly: sent before the page has its scripts, the form removes it by loading the page
  // again, where focus starts at the top, as on any page.
  await page.goto(CONNECTIONS, { waitUntil: "networkidle" });
  const card = page.getByRole("list", { name: "Connections" }).locator("> li").filter({
    hasText: name,
  });
  if ((await card.count()) === 0) return;
  await card.getByText("Remove…").click();
  await card.getByRole("button", { name: "Remove connection and its data" }).click();
  await expect(page.getByRole("main").getByText(name)).toHaveCount(0);
  await expectFocusKept(page);
}

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

for (const theme of ["light", "dark"] as const) {
  test(`the CallRail form asks for a user's API key, in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=callrail`);
    await openPaste(page);
    await expect(page.getByText(/a Reporting user limited to it is safest/)).toBeVisible();
    await expect(page.getByLabel("API key")).toHaveAttribute("type", "password");
    // CallRail's public API has no sign-in for other apps: the key is pasted.
    await expect(page.getByRole("button", { name: /Sign in with/ })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `connect-callrail-${theme}`);
  });
}

test("a key lists every company it reaches, and the brand's company connects", async ({
  page,
}, info) => {
  const key = keyFor("e2ecallrail");
  const company = companyOf(key);
  try {
    await paste(page, key);
    await expect(
      page.getByRole("heading", { level: 1, name: "Pick CallRail accounts" }),
    ).toBeVisible();
    await expect(page.getByText(/Each company is one brand's calls/)).toBeVisible();
    await expect(page.getByRole("checkbox", { name: new RegExp(company) })).toBeVisible();
    // A disabled company is listed, and says so.
    await expect(page.getByText(`Example Dental ${key.slice(-8)} (disabled)`)).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, "connect-callrail-pick");
    await page.getByRole("checkbox", { name: new RegExp(company) }).check();
    await page.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    const card = page.getByRole("list", { name: "Connections" }).locator("> li").filter({
      hasText: company,
    });
    await expect(card).toContainText(`CallRail · COMe2e${key.slice(-8)}`);
  } finally {
    await remove(page, company);
  }
});

test("a key whose user can't use CallRail's API is refused", async ({ page }) => {
  await paste(page, keyFor("e2ecallrailnoapi"));
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "CallRail won't let them read",
  );
});

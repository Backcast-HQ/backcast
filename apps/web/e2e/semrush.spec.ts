import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, openPaste, screenshot, useTheme } from "./support.ts";

// Connecting Semrush (ADR 0022): pasting an API key, picking a project's domain with the API unit
// cost said before anything is saved, and its SEO settings (the market, and the competitors saved
// on the brand), against the stand-in in lib/e2e-google.ts. Nothing reaches Semrush. Each run's
// key is its own domain, removed when done; the brand's competitors are put back as they were.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const keyFor = (prefix: string) => `${prefix}${randomBytes(8).toString("hex")}`;
const domainOf = (key: string) => `shop-${key.slice(-8)}.example`;

async function paste(page: Page, key: string): Promise<void> {
  await page.goto(`${CONNECTIONS}/new?provider=semrush`);
  await openPaste(page);
  await page.getByLabel("API key").fill(key);
  await page.getByRole("button", { name: "Check and continue" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Pick Semrush accounts" }),
  ).toBeVisible();
}

async function remove(page: Page, domain: string): Promise<void> {
  await page.goto(CONNECTIONS);
  const card = page.getByRole("list", { name: "Connections" }).locator("> li").filter({
    hasText: domain,
  });
  if ((await card.count()) === 0) return;
  await card.getByText("Remove…").click();
  await card.getByRole("button", { name: "Remove connection and its data" }).click();
  await expect(page.getByText(domain)).toHaveCount(0);
}

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

for (const theme of ["light", "dark"] as const) {
  test(`the Semrush form asks for an API key and says what reading costs, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${CONNECTIONS}/new?provider=semrush`);
    await openPaste(page);
    await expect(page.getByText(/Subscription info, then API units/)).toBeVisible();
    await expect(page.getByLabel("API key")).toHaveAttribute("type", "password");
    // Semrush has no sign-in to send anyone to: the key is pasted.
    await expect(page.getByRole("button", { name: /Sign in with/ })).toHaveCount(0);
    await expectAccessible(page);
    await screenshot(page, info, `connect-semrush-${theme}`);
  });
}

test("a key lists its projects' domains with the unit cost, and the SEO settings save", async ({
  page,
}, info) => {
  const key = keyFor("e2esemrush");
  const domain = domainOf(key);
  try {
    await paste(page, key);
    // What reading costs is said before anything is saved (ADR 0022).
    await expect(page.getByText(/Semrush bills API units for every read/)).toBeVisible();
    await expect(page.getByRole("checkbox", { name: new RegExp(domain) })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, "connect-semrush-pick");
    await page.getByRole("checkbox", { name: new RegExp(domain) }).check();
    await page.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));

    const card = page.getByRole("list", { name: "Connections" }).locator("> li").filter({
      hasText: domain,
    });
    await card.getByRole("link", { name: `SEO settings: ${domain}` }).click();
    await expect(page.getByRole("heading", { level: 1, name: "SEO settings" })).toBeVisible();
    const market = page.getByRole("combobox", { name: "Market" });
    await expect(market).toHaveValue("us");
    const competitors = page.getByLabel("Competitors");
    const before = await competitors.inputValue();
    await expect(page.getByText(/API units a week/)).toBeVisible();

    for (const theme of ["light", "dark"] as const) {
      await useTheme(page, theme);
      await page.reload();
      await expect(page.getByRole("heading", { level: 1, name: "SEO settings" })).toBeVisible();
      await expectAccessible(page);
      await screenshot(page, info, `semrush-seo-settings-${theme}`);
    }

    // What isn't a domain is refused, keeping what was typed; the brand's own domain too.
    await competitors.fill("rival.example\nnot a domain");
    await page.getByRole("button", { name: "Save SEO settings" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      '"not a domain" isn\'t a domain',
    );
    await expect(page.getByLabel("Competitors")).toHaveValue("rival.example\nnot a domain");
    await expectAccessible(page);
    await screenshot(page, info, "semrush-seo-settings-refused");
    await page.getByLabel("Competitors").fill(domain);
    await page.getByRole("button", { name: "Save SEO settings" }).click();
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "own domain can't be one of its competitors",
    );

    // The competitors are the demo brand's own: saved on one project only, so the phone and
    // desktop runs never race on them.
    if (info.project.name !== "desktop") return;
    await page.getByLabel("Competitors").fill("https://www.Rival.example/\nother.example");
    await page.getByRole("combobox", { name: "Market" }).selectOption("uk");
    await page.getByRole("button", { name: "Save SEO settings" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}#connection-`));
    await card.getByRole("link", { name: `SEO settings: ${domain}` }).click();
    await expect(page.getByRole("combobox", { name: "Market" })).toHaveValue("uk");
    await expect(page.getByLabel("Competitors")).toHaveValue("rival.example\nother.example");

    // The brand's competitors back as they were.
    await page.getByLabel("Competitors").fill(before);
    await page.getByRole("button", { name: "Save SEO settings" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}#connection-`));
  } finally {
    await remove(page, domain);
  }
});

test("a key with no API units says so when connecting, and saves nothing", async ({ page }) => {
  const key = keyFor("e2ezerounits");
  const domain = domainOf(key);
  try {
    await paste(page, key);
    await page.getByRole("checkbox", { name: new RegExp(domain) }).check();
    await page.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page.getByText(/no API units left/)).toBeVisible();
    await page.goto(CONNECTIONS);
    await expect(page.getByText(domain)).toHaveCount(0);
  } finally {
    await remove(page, domain);
  }
});

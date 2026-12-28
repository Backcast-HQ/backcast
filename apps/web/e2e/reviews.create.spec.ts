import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, openPaste, screenshot } from "./support.ts";

// Connecting the review apps (ADR 0047) on the demo brand, against the stand-ins in
// lib/e2e-google.ts: nothing reaches Okendo, Judge.me or Yotpo. Each run's credentials name their own
// store or shop, removed when done. A store without Merchant API access is refused, saving nothing.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;
const suffix = () => randomBytes(6).toString("hex");

async function remove(page: Page, name: string): Promise<void> {
  await page.goto(CONNECTIONS);
  const card = page.getByRole("list", { name: "Connections" }).locator("> li").filter({
    hasText: name,
  });
  if ((await card.count()) === 0) return;
  await card.getByText("Remove…").click();
  await card.getByRole("button", { name: "Remove connection and its data" }).click();
  await expect(page.getByRole("main").getByText(name)).toHaveCount(0);
}

async function pick(page: Page, title: string): Promise<void> {
  // Click again only while the form is still there: a check that's slow on CI may still land on
  // the picker, and a second click would wait for a button that's gone.
  const check = page.getByRole("button", { name: "Check and continue" });
  await expect(async () => {
    if (await check.isVisible()) await check.click({ timeout: 5_000 });
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible({
      timeout: 10_000,
    });
  }).toPass();
}

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

test("an Okendo User ID and key list their one store, and connect it in the brand's zone", async ({
  page,
}, info) => {
  const userId = `${suffix()}-0000-4000-a000-000000000001`;
  const name = `Okendo store ${userId.slice(0, 8)}`;
  try {
    await page.goto(`${CONNECTIONS}/new?provider=okendo`);
    await openPaste(page);
    await page.getByLabel("Okendo User ID").fill(userId);
    await page.getByLabel("Merchant API key").fill("e2eokendo-key");
    await pick(page, "Pick Okendo accounts");
    const store = page.getByRole("checkbox", { name: new RegExp(name) });
    await expect(store).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, "connect-okendo-pick");
    await store.check();
    await page.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    await expect(
      page.getByRole("list", { name: "Connections" }).locator("> li").filter({ hasText: name }),
    ).toBeVisible();
  } finally {
    await remove(page, name);
  }
});

test("a store without Merchant API access is refused when listing, and saves nothing", async ({
  page,
}, info) => {
  const userId = `${suffix()}-0000-4000-a000-000000000002`;
  await page.goto(`${CONNECTIONS}/new?provider=okendo`);
  await openPaste(page);
  await page.getByLabel("Okendo User ID").fill(userId);
  await page.getByLabel("Merchant API key").fill("e2enoaccess-key");
  await expect(async () => {
    await page.getByRole("button", { name: "Check and continue" }).click({ timeout: 5_000 });
    // The form's paste help says to ask Okendo support to turn on Merchant API access.
    await expect(page.getByRole("main").getByRole("alert")).toContainText(
      "Okendo won't let them read that account",
      { timeout: 5_000 },
    );
  }).toPass();
  await expectAccessible(page);
  await screenshot(page, info, "connect-okendo-refused");
  await page.goto(CONNECTIONS);
  await expect(page.getByText(`Okendo store ${userId.slice(0, 8)}`)).toHaveCount(0);
});

test("a Judge.me token lists its shop by name, from a domain typed any way", async ({
  page,
}, info) => {
  const shop = `e2e-${suffix()}`;
  const name = `E2E shop ${shop}`;
  try {
    await page.goto(`${CONNECTIONS}/new?provider=judge-me`);
    await openPaste(page);
    await page.getByLabel("Shop domain").fill(`https://${shop.toUpperCase()}.myshopify.com/`);
    await page.getByLabel("Private API token").fill(`e2ejudgeme${suffix()}`);
    await pick(page, "Pick Judge.me accounts");
    const account = page.getByRole("checkbox", { name: new RegExp(name) });
    await expect(account).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, "connect-judge-me-pick");
    await account.check();
    await page.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    await expect(
      page.getByRole("list", { name: "Connections" }).locator("> li").filter({ hasText: name }),
    ).toBeVisible();
  } finally {
    await remove(page, name);
  }
});

test("a Yotpo store ID and secret list their one store, and connect it", async ({ page }, info) => {
  const storeId = `${suffix()}E2eYotpoStore`;
  const name = `Yotpo store ${storeId.slice(0, 8)}`;
  try {
    await page.goto(`${CONNECTIONS}/new?provider=yotpo`);
    await openPaste(page);
    await page.getByLabel("Store ID").fill(` ${storeId} `);
    await page.getByLabel("API secret").fill(`e2eyotpo${suffix()}`);
    await pick(page, "Pick Yotpo accounts");
    const store = page.getByRole("checkbox", { name: new RegExp(name) });
    await expect(store).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, "connect-yotpo-pick");
    await store.check();
    await page.getByRole("button", { name: "Connect 1 account" }).click();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    await expect(
      page.getByRole("list", { name: "Connections" }).locator("> li").filter({ hasText: name }),
    ).toBeVisible();
  } finally {
    await remove(page, name);
  }
});

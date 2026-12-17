import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { DEMO_BRAND_ID, makeDemoAdmin } from "./fixtures.ts";
import { expectAccessible, openPaste, screenshot } from "./support.ts";

// A Klaviyo account with no "Placed Order" metric, answered by lib/e2e-google.ts: connected by
// pasting a key, given a conversion metric from the account's own list, then removed again.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

test("a Klaviyo connection's conversion metric is chosen from the account's metrics", async ({
  page,
}, info) => {
  // Its own account each run: a removed connection's account can't be connected again until its
  // data is purged, and no worker runs against the e2e database.
  const account = `E2E${randomUUID().slice(0, 8)}`;
  await page.goto(`${CONNECTIONS}/new?provider=klaviyo`);
  await openPaste(page);
  await page.getByLabel("Private API key").fill(`pk_e2e_${account}`);
  await page.getByRole("button", { name: "Check and continue" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Pick Klaviyo accounts" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /^Connect/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Connections/ })).toBeVisible();

  const card = page.getByRole("listitem").filter({ hasText: account });
  await card.getByRole("link", { name: "Conversion metric: E2E Klaviyo account" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Conversion metric" })).toBeVisible();
  await expect(page.getByText("This account has no Placed Order metric")).toBeVisible();
  const select = page.getByRole("combobox", { name: "Conversion metric", exact: true });
  await expect(select.locator("option")).toHaveText([
    "Choose a metric",
    "Opened Email (Klaviyo)",
    "Ordered Product (API)",
  ]);
  await expectAccessible(page);
  await screenshot(page, info, "klaviyo-conversion-metric");

  // Saving without a choice says what's needed; a choice is kept and shown next time.
  await page.getByRole("button", { name: "Save conversion metric" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "choose the one that counts orders",
  );
  await select.selectOption({ label: "Ordered Product (API)" });
  await page.getByRole("button", { name: "Save conversion metric" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Connections/ })).toBeVisible();
  await card.getByRole("link", { name: "Conversion metric: E2E Klaviyo account" }).click();
  await expect(page.getByRole("combobox", { name: "Conversion metric", exact: true })).toHaveValue(
    "E2eOrd",
  );

  await page.goto(CONNECTIONS);
  await card.getByText("Remove…").click();
  await card.getByRole("button", { name: "Remove connection and its data" }).click();
  await expect(page.getByText(account)).toHaveCount(0);
});

import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// Share links (ADR 0020), the team's side: making a link from the Report and the Overview, seeing
// it on the Sharing tab, copying it again and revoking it. The app runs with
// BACKCAST_SHARE_LINKS=on. Every link here has a label of its own, so runs never collide.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

// Each project's links carry its name, so the phone and desktop runs, in parallel, never touch
// each other's. They stop when the project's done, so none is left working in the shared database:
// the app's role can't delete them, and revoked, they sort after every live one.
const prefix = (project: string) => `E2E ${project} `;

// Playwright reads fixtures from a destructured first argument, so it must be there, even empty.
// eslint-disable-next-line no-empty-pattern
test.afterAll(async ({}, info) => {
  await inDemo((c) =>
    c
      .query(
        "update share_links set revoked_at = now() where workspace_id = $1 and starts_with(label, $2) and revoked_at is null",
        [DEMO_WORKSPACE_ID, prefix(info.project.name)],
      )
      .then(() => undefined),
  );
});

const label = (what: string) =>
  `${prefix(test.info().project.name)}${what} ${randomBytes(3).toString("hex")}`;

async function makeLink(page: Page, name: string, pick?: string): Promise<string> {
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Share a read-only link" });
  await expect(dialog).toBeVisible();
  if (pick) await dialog.getByLabel(pick).check();
  await dialog.getByLabel("Label (optional)").fill(name);
  await dialog.getByRole("button", { name: "Make link" }).click();
  const made = page.getByRole("dialog", { name: "Your link is ready" });
  const url = (await made.getByTestId("new-share-link").textContent()) ?? "";
  expect(url).toMatch(/\/r\/[a-z0-9]{16}_[A-Za-z0-9_-]{43}$/);
  return url;
}

test("a link to the report is made, copied, and listed on the Sharing tab", async ({
  page,
}, info) => {
  const name = label("report");
  await page.goto(`${BRAND}/report`);
  const url = await makeLink(page, name, "November 2026 only");
  const made = page.getByRole("dialog", { name: "Your link is ready" });
  await expectAccessible(page);
  await screenshot(page, info, "share-link-made", { fullPage: false });
  await made.getByRole("button", { name: "Copy link" }).click();
  await expect(made.getByRole("status")).toHaveText("Copied to the clipboard.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
  await made.getByRole("button", { name: "Done" }).click();
  await expect(made).toBeHidden();

  await page.getByRole("link", { name: "Sharing", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sharing");
  const card = page.getByRole("listitem").filter({ hasText: name });
  await expect(card).toContainText("Live");
  await expect(card).toContainText("Report · November 2026");
  await expect(card).toContainText("No end date");
  await expect(card).toContainText("Not yet");
});

test("a live link can be copied again, then revoked", async ({ page }) => {
  const name = label("copy");
  await page.goto(`${BRAND}/report`);
  const url = await makeLink(page, name);
  await page.getByRole("button", { name: "Done" }).click();
  await page.goto(`${BRAND}/sharing`);
  const card = page.getByRole("listitem").filter({ hasText: name });
  await expect(card).toContainText("Report · latest complete month");

  await card.getByRole("button", { name: `Copy link: ${name}` }).click();
  await expect(card.getByRole("status").first()).toHaveText("Copied to the clipboard.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

  await card.getByText("Revoke…").click();
  await card.getByRole("button", { name: "Revoke link" }).click();
  await expect(card.getByRole("status").last()).toHaveText(
    `Revoked “${name}”. It no longer works.`,
  );
  await expect(card.getByRole("heading", { name })).toBeFocused();
  await expect(card).toContainText("Revoked");
  await expect(card.getByRole("button", { name: `Copy link: ${name}` })).toHaveCount(0);
});

test("a link to the Overview keeps the dates on screen", async ({ page }) => {
  const name = label("overview");
  await page.goto(`${BRAND}?range=last-28&compare=previous_year`);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Share a read-only link" });
  await expect(dialog).toContainText("Last 28 days, compared with same days last year");
  await dialog.getByLabel("Label (optional)").fill(name);
  await dialog.getByLabel("Works through (optional)").fill("2027-01-31");
  await dialog.getByRole("button", { name: "Make link" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.goto(`${BRAND}/sharing`);
  const card = page.getByRole("listitem").filter({ hasText: name });
  await expect(card).toContainText("Overview · Last 28 days, vs same days last year");
  await expect(card).toContainText("Jan 31, 2027");
});

for (const theme of ["light", "dark"] as const) {
  test(`the share dialog and the Sharing tab are accessible in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto(`${BRAND}/report`);
    await page.getByRole("button", { name: "Share", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Share a read-only link" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `share-dialog-${theme}`, { fullPage: false });
    await page.goto(`${BRAND}/sharing`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sharing");
    await expectAccessible(page);
    await screenshot(page, info, `sharing-${theme}`, { fullPage: false });
  });
}

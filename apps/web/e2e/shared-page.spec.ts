import { randomBytes } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { DEMO_BRAND_ID, DEMO_WORKSPACE_ID, inDemo, seedBrandLink } from "./fixtures.ts";
import { E2E_NOW, expectAccessible, openShareDialog, screenshot, useTheme } from "./support.ts";

// A share link's page (ADR 0020), as the person it was sent to sees it: signed out, read-only,
// shared targets only, and the same "doesn't work" page for a revoked or expired link. Overview
// links are made through the team's Share dialog; monthly report links, which the app no longer
// makes, are written as an earlier version made them, since those already sent keep working. All
// are labeled per project, and revoked when the project's done.
const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
// Not "E2E <project> ": that prefix is the Sharing spec's, which revokes its own links when it's done.
const prefix = (project: string) => `E2E reader ${project} `;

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

/** Makes a link from the page at `from` as the signed-in team member, and returns its path. */
async function makeLink(page: Page, from: string): Promise<string> {
  const label = `${prefix(test.info().project.name)}${randomBytes(3).toString("hex")}`;
  await page.goto(from);
  const dialog = await openShareDialog(page);
  await dialog.getByLabel("Label (optional)").fill(label);
  await dialog.getByRole("button", { name: "Make link" }).click();
  const url = (await page.getByTestId("new-share-link").textContent()) ?? "";
  return new URL(url).pathname;
}

/** A monthly report link as an earlier version made it, for `month` ("latest" or `YYYY-MM`). */
function reportLink(month = "latest"): Promise<string> {
  const label = `${prefix(test.info().project.name)}${randomBytes(3).toString("hex")}`;
  return seedBrandLink("brand_report", { month }, label);
}

/** A browser with nobody signed in, as the link's reader. */
async function reader(browser: Browser): Promise<Page> {
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
    viewport: test.info().project.use.viewport ?? null,
    reducedMotion: "reduce",
  });
  return context.newPage();
}

test("an older report link opens signed out, read-only, with the month the reader picks", async ({
  browser,
}) => {
  const path = await reportLink("2026-11");
  const r = await reader(browser);
  const res = await r.goto(path);
  expect(res?.status()).toBe(200);
  expect(res?.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  expect(res?.headers()["referrer-policy"]).toBe("no-referrer");
  expect(res?.headers()["cache-control"]).toContain("no-store");
  await expect(r.getByRole("heading", { level: 1 })).toHaveText("Report: November 2026");
  await expect(r.getByText("Read-only", { exact: true })).toBeVisible();
  await expect(r.getByText("Powered by")).toBeVisible();
  // No workspace around it, and no way to see internal targets.
  await expect(r.getByRole("navigation")).toHaveCount(0);
  await expect(r.getByRole("button", { name: "Choose a brand" })).toHaveCount(0);
  await expect(r.getByRole("link", { name: /^Backcast (v\d|dev)/ })).toHaveCount(0);
  await expect(r.getByLabel("Include internal targets")).toHaveCount(0);
  await expect(r.getByText("Internal", { exact: true })).toHaveCount(0);
  await expect(r.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

  // The month is the one control a reader has; a parameter outside it changes nothing.
  await r.getByLabel("Month").selectOption("2026-10");
  await r.getByRole("button", { name: "Show" }).click();
  await expect(r.getByRole("heading", { level: 1 })).toHaveText("Report: October 2026");
  await r.goto(`${path}?internal=1`);
  await expect(r.getByRole("heading", { level: 1 })).toHaveText("Report: November 2026");
  await expect(r.getByText("Internal", { exact: true })).toHaveCount(0);

  await r.context().close();
});

test("an Overview link keeps its metric and lets the reader change the dates", async ({
  page,
  browser,
}) => {
  const path = await makeLink(page, `${BRAND}?range=last-28&compare=previous_period`);
  const r = await reader(browser);
  await r.goto(path);
  await expect(r.getByRole("heading", { level: 1 })).toHaveText(/Fernhill/);
  await expect(r.getByRole("region", { name: "Totals" })).toBeVisible();
  // Tiles are plain on a shared page: the charted metric is locked.
  await expect(r.getByRole("region", { name: "Totals" }).getByRole("link")).toHaveCount(0);
  await r.getByLabel("Dates").selectOption("last-7");
  await r.getByRole("button", { name: "Show" }).click();
  await expect(r).toHaveURL(/range=last-7/);
  await expect(r.getByLabel("Dates")).toHaveValue("last-7");
  await r.context().close();
});

test("a revoked or expired link, and a made-up one, all get the same page", async ({ browser }) => {
  const revoked = await reportLink();
  const expired = await reportLink();
  const linkId = (path: string) => path.split("/").pop()?.split("_")[0] ?? "";
  await inDemo(async (c) => {
    await c.query("update share_links set revoked_at = now() where link_id = $1", [
      linkId(revoked),
    ]);
    // An expiry in the past can only be stored after the link was made. Past for the app too, whose
    // clock `next dev` pins to E2E_NOW.
    await c.query(
      "update share_links set created_at = least(now(), $2::timestamptz) - interval '2 days', expires_at = least(now(), $2::timestamptz) - interval '1 day' where link_id = $1",
      [linkId(expired), E2E_NOW],
    );
  });
  const r = await reader(browser);
  for (const path of [revoked, expired, `/r/${"a".repeat(16)}_${"b".repeat(43)}`, "/r/nonsense"]) {
    const res = await r.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(r.getByRole("heading", { level: 1 }), path).toHaveText("This link doesn't work");
  }
  await expectAccessible(r);
  await r.context().close();
});

for (const theme of ["light", "dark"] as const) {
  test(`the shared report is accessible in ${theme} mode`, async ({ browser }, info) => {
    const path = await reportLink();
    const r = await reader(browser);
    await useTheme(r, theme);
    await r.goto(path);
    await expect(r.getByRole("img", { name: /by day/ }).locator("svg")).toBeVisible();
    await expectAccessible(r);
    await screenshot(r, info, `shared-report-${theme}`);
    await r.context().close();
  });
}

test("prints in light, without the page's controls", async ({ browser }, info) => {
  const path = await reportLink();
  const r = await reader(browser);
  await useTheme(r, "dark");
  await r.goto(path);
  await expect(r.getByRole("img", { name: /by day/ }).locator("svg")).toBeVisible();
  await r.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  expect(await r.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(false);
  await r.emulateMedia({ media: "print" });
  await expect(r.getByRole("button", { name: "Print or save as PDF" })).toBeHidden();
  await expect(r.getByLabel("Month")).toBeHidden();
  await expect(r.getByText("Powered by")).toBeVisible();
  // No page margin, so the browser prints no header or footer with the link's address in it.
  expect(
    await r.evaluate(() =>
      [...document.querySelectorAll("style")].some((s) =>
        s.textContent?.includes("@page { margin: 0; }"),
      ),
    ),
  ).toBe(true);
  await screenshot(r, info, "shared-report-print");
  await r.context().close();
});

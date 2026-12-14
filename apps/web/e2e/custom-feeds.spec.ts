import { expect, test } from "@playwright/test";
import { addFeedsFixture, FEEDS_FIXTURES, makeDemoAdmin, removeFeedsFixture } from "./fixtures.ts";
import { expectAccessible, screenshot, useTheme } from "./support.ts";

// A sheet or CSV connection's card lists the custom metrics it feeds (ADR 0015), and which other
// connections in reports each one is summed with, since their currencies or units may differ.
const CONNECTIONS = "/w/demo/b/8d1c3f0e-5a7b-4c2d-9e6f-0de0de0de002/connections";
const project = (name: string) => (name === "phone" ? "phone" : "desktop");

test.beforeEach(async () => {
  await addFeedsFixture(project(test.info().project.name));
});

test.afterEach(async () => {
  await removeFeedsFixture(project(test.info().project.name));
});

for (const theme of ["light", "dark"] as const) {
  test(`each file's card says what it feeds and what that's summed with, in ${theme} mode`, async ({
    page,
  }, info) => {
    const { a, b, metric, only } = FEEDS_FIXTURES[project(info.project.name)];
    await useTheme(page, theme);
    await page.goto(CONNECTIONS);
    const cards = page.getByRole("list", { name: "Connections" }).locator("> li");
    const first = cards.filter({ has: page.getByRole("heading", { name: a.name }) });
    const feeds = first.getByRole("region", { name: /Feeds$/ });
    await expect(feeds.getByText(`custom.${metric}`, { exact: true })).toBeVisible();
    await expect(feeds).toContainText("from “Spend ($)”");
    await expect(feeds).toContainText(`Summed with ${b.name}.`);
    await expect(feeds.getByText(`custom.${only}`, { exact: true })).toBeVisible();
    await expect(feeds.locator("li").filter({ hasText: `custom.${only}` })).not.toContainText(
      "Summed with",
    );
    const second = cards.filter({ has: page.getByRole("heading", { name: b.name }) });
    await expect(second.getByRole("region", { name: /Feeds$/ })).toContainText(
      `Summed with ${a.name}.`,
    );
    await first.scrollIntoViewIfNeeded();
    await expectAccessible(page);
    await screenshot(page, info, `custom-feeds-${theme}`, { fullPage: false });
  });
}

test("taking one file out of reports leaves the other summed with nothing", async ({
  page,
  request,
}, info) => {
  const { a, b, metric } = FEEDS_FIXTURES[project(info.project.name)];
  await makeDemoAdmin(request);
  await page.goto(CONNECTIONS);
  const cards = page.getByRole("list", { name: "Connections" }).locator("> li");
  const first = cards.filter({ has: page.getByRole("heading", { name: a.name }) });
  const second = cards.filter({ has: page.getByRole("heading", { name: b.name }) });
  const reports = first.getByRole("switch", { name: "Use in reports" });
  await reports.click();
  await expect(reports).toHaveAttribute("aria-checked", "false");
  await page.reload();
  const feeds = second.getByRole("region", { name: /Feeds$/ });
  await expect(feeds.getByText(`custom.${metric}`, { exact: true })).toBeVisible();
  await expect(feeds).not.toContainText("Summed with");
  await expect(first.getByRole("region", { name: /Feeds$/ })).not.toContainText("Summed with");
});

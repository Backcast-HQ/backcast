// CallRail's calls and form submissions as leads (ADR 0049), chosen in the Leads half of the
// Conversions page. The demo brand is a store with no CallRail, so this spec gives it leads and a
// CallRail connection for a while; that changes what every page on the demo brand shows, so it
// runs with the create specs, on one project only, and puts everything back.
import { randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import {
  clearDemoCallRailLeads,
  DEMO_BRAND_ID,
  makeDemoAdmin,
  withDemoBrandType,
} from "./fixtures.ts";
import { expectAccessible, openPaste, useTheme } from "./support.ts";

const BRAND = `/w/demo/b/${DEMO_BRAND_ID}`;
const CONVERSIONS = `${BRAND}/conversions`;

test.beforeAll(async ({ request }) => {
  await makeDemoAdmin(request);
});

async function connect(page: Page, key: string, company: string): Promise<void> {
  await page.goto(`${BRAND}/connections/new?provider=callrail`);
  await openPaste(page);
  await page.getByLabel("API key").fill(key);
  await page.getByRole("button", { name: "Check and continue" }).click();
  await page.getByRole("checkbox", { name: new RegExp(company) }).check();
  await page.getByRole("button", { name: "Connect 1 account" }).click();
  await expect(page).toHaveURL(new RegExp(`${BRAND}/connections$`));
}

async function remove(page: Page, company: string): Promise<void> {
  await page.goto(`${BRAND}/connections`);
  const card = page.getByRole("list", { name: "Connections" }).locator("> li").filter({
    hasText: company,
  });
  if ((await card.count()) === 0) return;
  await card.getByText("Remove…").click();
  await card.getByRole("button", { name: "Remove connection and its data" }).click();
  await expect(page.getByText(company)).toHaveCount(0);
}

async function shoot(page: Page, name: string): Promise<void> {
  const dir = process.env.SCREENSHOT_DIR;
  if (!dir) return;
  const region = page.getByRole("region", { name: "Leads from CallRail" });
  for (const theme of ["light", "dark"] as const) {
    await useTheme(page, theme);
    for (const [width, viewport] of [
      ["phone", { width: 375, height: 812 }],
      ["desktop", { width: 1280, height: 900 }],
    ] as const) {
      await page.setViewportSize(viewport);
      await page.goto(`${CONVERSIONS}#callrail-leads`);
      await expect(region).toBeVisible();
      await expectAccessible(page);
      // Landing on the card by its link, its title sits below the phone's sticky header.
      const title = await region
        .getByRole("heading", { name: "Leads from CallRail" })
        .boundingBox();
      expect(title?.y ?? 0).toBeGreaterThanOrEqual(viewport.width < 1024 ? 56 : 0);
      await page.screenshot({ path: `${dir}/${name}-${theme}-${width}.png` });
    }
  }
  await useTheme(page, "light");
  await page.setViewportSize({ width: 1280, height: 900 });
}

test("an admin chooses which CallRail calls and forms count as leads", async ({ page }, info) => {
  test.skip(info.project.name !== "create-desktop", "only one project changes the demo brand");
  const key = `e2ecallrail${randomBytes(8).toString("hex")}`;
  const company = `Example HVAC ${key.slice(-8)}`;
  await clearDemoCallRailLeads();
  await withDemoBrandType(true, async () => {
    try {
      // Before the brand has CallRail, the Leads half offers no CallRail choice.
      await page.goto(CONVERSIONS);
      await expect(page.getByRole("region", { name: "Leads from CallRail" })).toHaveCount(0);

      await connect(page, key, company);
      await page.goto(CONVERSIONS);
      const region = page.getByRole("region", { name: "Leads from CallRail" });
      await expect(region).toContainText("never added to Google Analytics");
      const calls = region.getByRole("group", { name: "Calls that count" });
      const forms = region.getByRole("group", { name: "Form submissions that count" });
      await expect(calls.getByRole("radio", { name: "None" })).toBeChecked();
      await expect(calls.getByRole("radio")).toHaveCount(5);
      await expectAccessible(page);

      await expect(async () => {
        await calls.getByRole("radio", { name: "Answered calls from first-time callers" }).check();
        await expect(
          calls.getByRole("radio", { name: "Answered calls from first-time callers" }),
        ).toBeChecked();
      }).toPass();
      await forms.getByRole("radio", { name: "Submissions marked Good lead in CallRail" }).check();
      await region.getByRole("button", { name: "Save CallRail leads" }).click();
      await expect(page.getByText("CallRail leads saved.")).toBeVisible();
      await page.reload();
      await expect(
        page.getByText(
          "CallRail leads count answered first-time callers and submissions marked Good lead.",
        ),
      ).toBeVisible();
      await expect(
        page
          .getByRole("region", { name: "Leads from CallRail" })
          .getByRole("radio", { name: "Answered calls from first-time callers" }),
      ).toBeChecked();
      await shoot(page, "conversions-callrail-leads");

      // A choice saved stays offered after the connection goes, so it can be cleared.
      await remove(page, company);
      await page.goto(CONVERSIONS);
      await expect(page.getByRole("region", { name: "Leads from CallRail" })).toBeVisible();
    } finally {
      await remove(page, company);
      await clearDemoCallRailLeads();
    }
  });
});

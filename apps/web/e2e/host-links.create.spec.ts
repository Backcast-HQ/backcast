import { expect, test, type Locator } from "@playwright/test";
import { appMenu, expectAccessible, screenshot, useTheme, type Theme } from "./support.ts";

// A host's links in the workspace's menu, with their icons. The app runs a stand-in host
// (lib/e2e-plugins.ts, BACKCAST_E2E_HOST_LINKS in playwright.config.ts) that adds Billing and Help
// center with icons, Account with none, and Status with an icon it doesn't know, in workspaces
// whose address starts "e2e-hostlinks-". Runs with the create specs (its name ends in
// create.spec.ts), since it makes a workspace; the setup step removes it.

const iconOf = (link: Locator) => link.locator("svg path").getAttribute("d");

for (const theme of ["light", "dark"] satisfies Theme[]) {
  test(`a host's links show their icons in the menu, in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    const slug = `e2e-hostlinks-${theme}-${info.project.name}-${Date.now().toString(36)}`;
    await page.goto("/workspaces/new");
    await page.getByLabel("Workspace name").fill("Host links");
    await page.getByLabel("Address").fill(slug);
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));

    const nav = (await appMenu(page)).getByRole("navigation", { name: "Main" });
    const link = (name: string) => nav.getByRole("link", { name, exact: true });
    await expect(link("Billing")).toHaveAttribute("href", "https://host.example/billing");
    await expect(link("Help center")).toHaveAttribute("href", "/help");

    // Billing and Help center have icons of their own; Account (none) and Status (an icon not in
    // the set) still show, with the menu's usual icon for a host's link, Settings's.
    const usual = await iconOf(link("Settings"));
    const billing = await iconOf(link("Billing"));
    const help = await iconOf(link("Help center"));
    expect(billing).not.toBe(usual);
    expect(help).not.toBe(usual);
    expect(help).not.toBe(billing);
    expect(await iconOf(link("Account"))).toBe(usual);
    expect(await iconOf(link("Status"))).toBe(usual);

    // Send feedback is the host's too, in a tab of its own, told the page it was chosen on.
    await page.goto(`/w/${slug}/health?private=1`);
    const send = (await appMenu(page)).getByRole("link", { name: "Send feedback" });
    const [tab] = await Promise.all([page.waitForEvent("popup"), send.click()]);
    await tab.waitForURL(/\/geo\/feedback\?/);
    expect(Object.fromEntries(new URL(tab.url()).searchParams)).toEqual({
      workspace: slug,
      role: "owner",
      page: "/health",
      appVersion: expect.any(String) as unknown,
    });
    await tab.close();

    await page.goto(`/w/${slug}`);
    await appMenu(page);
    await expectAccessible(page);
    await screenshot(page, info, `host-links-${theme}`, { fullPage: false });
  });
}

test("a host that can't say where feedback goes gets an answer, not a public issue", async ({
  page,
}, info) => {
  const slug = `e2e-hostlinks-nofeedback-${info.project.name}-${Date.now().toString(36)}`;
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("No feedback");
  await page.getByLabel("Address").fill(slug);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
  await page.goto(`/w/${slug}/send-feedback?from=%2Fhealth`);
  await expect(page.getByRole("heading", { level: 1, name: "Send feedback" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "right now" })).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "send-feedback-failed", { fullPage: false });
});

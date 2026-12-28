import { expect, test, type Page, type TestInfo } from "@playwright/test";
import {
  appMenu,
  clickUntilShown,
  expectAccessible,
  screenshot,
  useTheme,
  type Theme,
  toast,
} from "./support.ts";

// People held to some of a workspace's brands, and clients (ADR 0060). The app runs a stand-in host
// (lib/e2e-plugins.ts) that offers both in workspaces whose address starts "e2e-scopes-", and
// nowhere else, so the first test sees what every install without a plugin does. Runs with the
// create specs, since it makes workspaces; the setup step removes them.

async function makeWorkspace(page: Page, info: TestInfo, prefix: string): Promise<string> {
  const slug = `${prefix}${info.project.name}-${Date.now().toString(36)}`;
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("Orchard Agency");
  await page.getByLabel("Address").fill(slug);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
  return slug;
}

async function addBrand(page: Page, slug: string, name: string): Promise<string> {
  await page.goto(`/w/${slug}/brands/new`);
  await page.getByLabel("Brand name").fill(name);
  await page.getByRole("button", { name: "Add brand" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/b/[0-9a-f-]{36}$`));
  return page.url();
}

const inviteDialog = (page: Page) => page.getByRole("dialog", { name: "Invite someone" });
const openInvite = (page: Page) =>
  clickUntilShown(page.getByRole("button", { name: "Invite someone" }), inviteDialog(page));

test("without a host's say, the invite form offers the two roles it always has", async ({
  page,
}, info) => {
  const slug = await makeWorkspace(page, info, "e2e-plain-");
  await page.goto(`/w/${slug}/settings/members`);
  await openInvite(page);
  const role = inviteDialog(page).getByLabel("Role", { exact: true });
  await expect(role.getByRole("option")).toHaveText(["Member", "Admin"]);
  await expect(inviteDialog(page).getByText("Brands they can open")).toHaveCount(0);
  await inviteDialog(page).getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Change access…")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change role" })).toBeVisible();
});

test("an owner invites a client to one brand, who sees that brand and nothing else", async ({
  page,
  browser,
}, info) => {
  test.slow();
  const slug = await makeWorkspace(page, info, "e2e-scopes-");
  const acorn = await addBrand(page, slug, "Acorn Tea");
  const birch = await addBrand(page, slug, "Birch Bikes");
  await page.goto(`/w/${slug}/settings/members`);
  await openInvite(page);
  const dialog = inviteDialog(page);
  const client = `${slug}@example.com`;
  await dialog.getByLabel("Email", { exact: true }).fill(client);

  // A member may have some brands; a client always does.
  await expect(dialog.getByRole("radio", { name: /Every brand/ })).toBeChecked();
  await dialog.getByRole("radio", { name: /Only some brands/ }).check();
  await expect(dialog.getByRole("group", { name: "Which brands" })).toBeVisible();
  await dialog.getByLabel("Role", { exact: true }).selectOption({ label: "Client" });
  await expect(dialog.getByRole("radio")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Choose at least one brand.");
  // Focus is on what to choose, not lost with the button that was waiting.
  await expect(dialog.getByRole("checkbox", { name: "Acorn Tea" })).toBeFocused();
  // What was typed and picked is still there after the refusal.
  await expect(dialog.getByLabel("Email", { exact: true })).toHaveValue(client);
  await expect(dialog.getByLabel("Role", { exact: true })).toHaveValue("client");
  await dialog.getByRole("checkbox", { name: "Acorn Tea" }).check();
  await expectAccessible(page);
  await screenshot(page, info, "members-invite-client", { fullPage: false });
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  const link = await page.getByTestId("invite-link").textContent();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("list", { name: "Invitations" })).toContainText("Client · Acorn Tea");

  // The client, in a browser of their own.
  const theirs = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const them = await theirs.newPage();
  await them.goto(new URL(link ?? "").pathname);
  await expect(them.getByText(`invited as client, for ${client}`)).toBeVisible();
  await them.getByRole("link", { name: "Create your account with a password" }).click();
  await them.getByLabel("Your name").fill("Cleo Client");
  await them.getByLabel("Password").fill("correct horse battery staple");
  await them.getByRole("button", { name: "Create account" }).click();
  await them.getByRole("button", { name: "Join Orchard Agency" }).click();
  await expect(them).toHaveURL(new RegExp(`/w/${slug}$`));

  // One brand, and no word of the other, the walkthrough, or anything to change.
  const brands = them.getByRole("main").getByRole("list", { name: "Brands" });
  await expect(brands.getByRole("listitem")).toHaveCount(1);
  await expect(brands).toContainText("Acorn Tea");
  await expect(them.getByRole("dialog", { name: "How Backcast works" })).toHaveCount(0);
  expect(await them.content()).not.toContain("Birch");
  await expect(them.getByRole("link", { name: "Add a brand" })).toHaveCount(0);

  const path = (url: string, sub = "") => `${new URL(url).pathname}${sub}`;
  await them.goto(path(acorn));
  await expect(them.getByRole("heading", { level: 1, name: "Acorn Tea" })).toBeVisible();
  await expect(them.getByRole("link", { name: "Edit the Dashboard" })).toHaveCount(0);
  await expect(them.getByText("Include internal targets and notes")).toHaveCount(0);
  await expect(them.getByRole("button", { name: /assistant/i })).toHaveCount(0);
  for (const theme of ["light", "dark"] satisfies Theme[]) {
    await useTheme(them, theme);
    // Asking for internal targets in the address changes nothing.
    await them.goto(path(acorn, "?internal=1"));
    await expect(them.getByRole("heading", { level: 1, name: "Acorn Tea" })).toBeVisible();
    await expect(them.getByText("Includes internal targets")).toHaveCount(0);
    await expectAccessible(them);
    await screenshot(them, info, `client-overview-${theme}`, { fullPage: false });
  }
  const menu = await appMenu(them);
  await expect(menu.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText([
    "Brands",
    "Your access",
  ]);
  await expect(menu.getByRole("navigation", { name: "Acorn Tea" }).getByRole("link")).toHaveText([
    "Overview",
    "Reports",
    "Social posts",
  ]);

  await them.goto(path(acorn, "/reports"));
  await expect(them.getByRole("heading", { name: "No reports yet" })).toBeVisible();
  await expect(them.getByRole("button", { name: "New report" })).toHaveCount(0);
  await them.goto(path(acorn, "/social"));
  await expect(them.getByRole("heading", { name: "No social accounts yet" })).toBeVisible();
  await expect(them.getByRole("link", { name: "Add a connection" })).toHaveCount(0);

  await expect(them).toHaveTitle("Social posts · Acorn Tea · Backcast");

  // A title is named only once the brand is theirs to open: another's reads as one that never was.
  const titled = async (at: string) =>
    /<title>(.*?)<\/title>/.exec((await (await them.request.get(at)).text()) ?? "")?.[1];
  const stranger = birch.replace(/[0-9a-f]{4}$/, "0000");
  const theirTitle = await titled(path(birch, "/reports"));
  expect(theirTitle).toBeTruthy();
  expect(theirTitle).toBe(await titled(path(stranger, "/reports")));

  // Everything else is as if it weren't there: the other brand, and every page of the team's. They
  // read word for word as an address that never was, and nothing sent names the other brand.
  await them.goto(`/w/${slug}/no-such-page`);
  const nowhere = await them.getByRole("main").innerText();
  await expectAccessible(them);
  for (const closed of [
    path(birch),
    path(birch, "/reports"),
    ...[
      "/connections",
      "/notes",
      "/efforts",
      "/engagements",
      "/fields",
      "/conversions",
      "/settings",
    ].map((sub) => path(acorn, sub)),
    ...[
      "health",
      "brands/new",
      "settings/api-keys",
      "settings/mcp",
      "settings/integrations",
      "settings/ai",
      "settings/notifications",
      "settings/workspace",
    ].map((sub) => `/w/${slug}/${sub}`),
  ]) {
    const res = await them.goto(closed);
    expect(res?.status(), closed).toBe(404);
    expect((await res?.text()) ?? "", closed).not.toContain("Birch");
    await expect(them.getByRole("heading", { level: 1 }), closed).toHaveText("Page not found");
    await expect(them, closed).toHaveTitle("Page not found · Backcast");
    expect(await them.getByRole("main").innerText(), closed).toBe(nowhere);
  }

  await them.goto(`/w/${slug}/settings/members`);
  await expect(them.getByRole("heading", { level: 1, name: "Your access" })).toBeVisible();
  await expect(them.getByRole("list", { name: "Your brands" })).toHaveText("Acorn Tea");
  await expect(them).toHaveTitle("Your access · Orchard Agency · Backcast");
  await expect(them.getByRole("main")).not.toContainText("e2e-owner");
  await expectAccessible(them);
  await useTheme(them, "light");
  await them.reload();
  await screenshot(them, info, "client-access", { fullPage: false });

  // The owner makes them a member of both brands; it holds from their next page.
  await page.goto(`/w/${slug}/settings/members`);
  const card = page
    .getByRole("list", { name: "Members" })
    .getByRole("listitem")
    .filter({ hasText: "Cleo Client" });
  await expect(card).toContainText("Brands: Acorn Tea");
  const access = card.getByRole("form", { name: "Access for Cleo Client" });
  await clickUntilShown(card.getByText("Change access…"), access);
  await access.getByRole("checkbox", { name: "Birch Bikes" }).check();
  await access.getByLabel("Role for Cleo Client").selectOption({ label: "Member" });
  await expect(access.getByRole("radio", { name: /Only some brands/ })).toBeChecked();
  await expectAccessible(page);
  // From the top, so the phone's header doesn't sit over the page in the picture.
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot(page, info, "members-access");
  await access.getByRole("button", { name: "Save access" }).click();
  await expect(toast(page)).toHaveText("Access for Cleo Client saved.");
  // The form closes, with focus on what opened it.
  await expect(access).toBeHidden();
  await expect(card.locator("summary", { hasText: "Change access…" })).toBeFocused();
  await expect(card).toContainText("Brands: Acorn Tea, Birch Bikes");
  await them.goto(path(birch, "/notes"));
  await expect(them.getByRole("heading", { level: 1, name: "Notes" })).toBeVisible();
  await them.goto(`/w/${slug}/settings/api-keys`);
  await expect(them.getByRole("button", { name: "Make a key" })).toHaveCount(0);
  await theirs.close();
});

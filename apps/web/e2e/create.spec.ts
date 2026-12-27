import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { CREATED_PREFIX, makeMemberBrand, makeMemberWorkspace, seedKeyEvents } from "./cleanup.ts";
import {
  addDemoAuthoredReport,
  DEMO_BRAND_ID,
  removeDemoAuthoredReport,
  removeDemoMember,
} from "./fixtures.ts";
import {
  clickUntilShown,
  closeFirstWalkthrough,
  expectAccessible,
  followMenuLink,
  lastMailTo,
  openMenu,
  screenshot,
  toast,
  useTheme,
} from "./support.ts";

// Runs after the other specs (its own projects), since it gives the e2e user more workspaces than
// the demo; the setup step removes them again on the next run.

/** A slug no other test in this run uses. */
function freshSlug(info: TestInfo, what: string): string {
  return `${CREATED_PREFIX}${what}-${info.project.name}-${Date.now().toString(36)}`;
}

async function createWorkspace(page: Page, name: string, slug: string): Promise<void> {
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill(name);
  await page.getByLabel("Address").fill(slug);
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
}

test("someone creates a workspace, then adds its first brand", async ({ page }, info) => {
  const slug = freshSlug(info, "flow");
  await page.goto("/?all");
  await page.getByRole("link", { name: "Create a workspace" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Create a workspace" })).toBeVisible();
  await page.getByLabel("Workspace name").fill("Northwind Agency");
  await page.getByLabel("Address").fill(slug);
  await page.getByRole("button", { name: "Create workspace" }).click();

  // The new, empty workspace: its creator owns it, so they may add a brand.
  await expect(page).toHaveURL(new RegExp(`/w/${slug}$`));
  await expect(page.getByText("No brands yet")).toBeVisible();
  await page.getByRole("link", { name: "Add a brand" }).click();
  await page.getByLabel("Brand name").fill("Harbor Tea");
  await page.getByLabel("Reporting time zone").selectOption("Europe/London");
  await page.getByLabel("Reporting currency").selectOption("GBP");
  await page.getByRole("button", { name: "Add brand" }).click();

  // Its Overview, in the zone and currency chosen, with no data yet.
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/b/[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Harbor Tea");
  await expect(page.getByText("GBP · Europe/London")).toBeVisible();
  await page.goto(`/w/${slug}`);
  await expect(page.getByRole("list", { name: "Brands" })).toContainText("Harbor Tea");
});

// The Overview is the brand's Dashboard: its numbers, chart, campaigns and targets.
const tiles = (page: Page) => page.getByRole("main");

test("a brand's kind of business picks its Dashboard's numbers, and its Conversions page changes it", async ({
  page,
}, info) => {
  const slug = freshSlug(info, "kind");
  await createWorkspace(page, "Kind Test", slug);
  await page.goto(`/w/${slug}/brands/new`);
  await page.getByLabel("Brand name").fill("BLKDG Test");
  await page.getByRole("radio", { name: /Lead generation/ }).check();
  await page.getByRole("button", { name: "Add brand" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/b/[0-9a-f-]{36}$`));
  const overview = page.url();

  // A lead generation business starts from leads, with no store tiles. Cost per lead divides ad
  // spend by GA4's leads, two sources, so it's no tile: only a team's custom metric makes one
  // (ADR 0042, 0045).
  await expect(tiles(page)).toContainText("Leads");
  await expect(tiles(page)).not.toContainText("Revenue");

  // What it counts is on Conversions: leads, without assuming a store, which is one button away.
  // It has no ad accounts, and the halves show anyway.
  await followMenuLink(page, "Conversions");
  await expect(page.getByRole("heading", { level: 1, name: "Conversions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No ad accounts in reports" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Leads", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Online sales" })).toHaveCount(0);
  await expect(page.getByText(/set when the brand was added/)).toBeVisible();
  // With only leads, leads can't be removed.
  await expect(page.getByRole("button", { name: "Remove leads" })).toHaveCount(0);
  await page.getByRole("button", { name: "Add online sales" }).click();
  await expect(page.getByRole("heading", { name: "Online sales" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add online sales" })).toHaveCount(0);

  // Nobody edited the Dashboard, so it followed the new type: the starter for both halves.
  await expect(page).toHaveURL(/\/conversions\?dashboard=reset$/);
  await expect(page.getByRole("status").filter({ hasText: "The Dashboard is now" })).toContainText(
    "the starter for online sales and leads",
  );
  await useTheme(page, "light");
  await page.reload();
  await screenshot(page, info, "conversions-both-halves-light");
  await useTheme(page, "dark");
  await page.reload();
  await screenshot(page, info, "conversions-both-halves-dark");

  // Settings keep only how the brand looks.
  await page.goto(`${overview}/settings`);
  await expect(page.getByRole("heading", { name: "Online sales" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Leads" })).toHaveCount(0);
  await expect(page.getByText("Time zone", { exact: true })).toHaveCount(0);
  await page.getByLabel("Brand name").fill("BLKDG");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(toast(page)).toHaveText("Brand name saved.");
  await page.goto(overview);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("BLKDG");
  await expect(tiles(page)).toContainText("Revenue");
  await expect(tiles(page)).toContainText("Leads");

  // Choosing which key events count gives leads a source, though this brand has no data yet.
  // They're chosen under Lead events from Google Analytics on Conversions, which Settings links to.
  await page.goto(`${overview}/settings`);
  await page.getByRole("main").getByRole("link", { name: "Conversions", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Lead events from Google Analytics" }),
  ).toBeVisible();
  await expect(page.getByText("No key events from Google Analytics yet")).toBeVisible();
  const eventName = page.getByLabel("Add an event name");
  await eventName.fill("form-submit");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.locator("#lead-error")).toContainText(`"form-submit" isn't a GA4 event name`);
  await expect(eventName).toHaveAttribute("aria-invalid", "true");
  await eventName.fill("form_submit_quote");
  await eventName.press("Enter");
  await eventName.fill("call_click");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const chips = page.getByRole("list", { name: "Other events" });
  await expect(chips.getByRole("listitem")).toHaveText(["form_submit_quote", "call_click"]);
  await chips.getByRole("button", { name: "Remove call_click" }).click();
  await eventName.fill("call_click");
  await eventName.press("Enter");
  await page.getByRole("button", { name: "Save leads" }).click();
  await expect(toast(page)).toHaveText("Leads saved. They now count these events.");
  await screenshot(page, info, "lead-events");

  // Removing leads leaves a store, and the leads section becomes a button again.
  await page.goto(`${overview}/conversions`);
  await page.getByRole("button", { name: "Remove leads" }).click();
  await expect(page.getByRole("button", { name: "Add leads" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Leads", exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Lead events from Google Analytics" }),
  ).toHaveCount(0);
  await useTheme(page, "light");
  await page.reload();
  await screenshot(page, info, "conversions-one-half-light");
  await useTheme(page, "dark");
  await page.reload();
  await screenshot(page, info, "conversions-one-half-dark");
  // The events chosen are kept: adding leads back brings them back.
  await page.getByRole("button", { name: "Add leads" }).click();
  await expect(page.getByText("Leads count 2 Google Analytics key events")).toBeVisible();
  await page.getByRole("button", { name: "Remove leads" }).click();
  await expect(page.getByRole("button", { name: "Remove online sales" })).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`a change of type asks before resetting an edited Dashboard, in ${theme} mode`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    const slug = freshSlug(info, `dash-${theme}`);
    await createWorkspace(page, "Dashboard Type", slug);
    await page.goto(`/w/${slug}/brands/new`);
    await page.getByLabel("Brand name").fill("Harbor Tea");
    await page.getByRole("radio", { name: /Online store/ }).check();
    await page.getByRole("button", { name: "Add brand" }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${slug}/b/[0-9a-f-]{36}$`));
    const overview = page.url();

    // Someone edits the Dashboard: its targets go.
    await page.getByRole("link", { name: "Edit the Dashboard" }).click();
    // On the canvas, a module's Remove shows once it's selected.
    await page.getByRole("button", { name: "Edit Targets", exact: true }).click();
    await page.getByRole("button", { name: "Remove Targets from the page" }).click();
    await expect(page.getByRole("button", { name: "Edit Targets", exact: true })).toHaveCount(0);
    await expect(page.getByText("Draft saved.")).toBeVisible();

    // Adding leads, on Conversions, asks there, and says what a reset replaces and that nothing
    // is lost.
    await page.goto(`${overview}/conversions`);
    await page.getByRole("button", { name: "Add leads" }).click();
    await expect(page).toHaveURL(/\/conversions\?dashboard=ask$/);
    const choice = page.getByRole("region", {
      name: "Reset the Dashboard for online sales and leads?",
    });
    await expect(choice).toContainText("stays in its History");
    await expectAccessible(page);
    await screenshot(page, info, `dashboard-type-choice-${theme}`, { fullPage: false });
    await choice.getByRole("link", { name: "Keep my Dashboard" }).click();
    await expect(choice).toBeHidden();
    await expect(page).toHaveURL(/\/conversions$/);
    await page.goto(overview);
    await page.getByRole("link", { name: "Edit the Dashboard" }).click();
    // The canvas is drawn (its modules each have Edit), and the targets aren't among them.
    await expect(page.getByRole("button", { name: /^Edit / }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit Targets", exact: true })).toHaveCount(0);

    // Removing them asks again; a reset brings the starter back, targets and all.
    await page.goto(`${overview}/conversions`);
    await page.getByRole("button", { name: "Remove leads" }).click();
    await page
      .getByRole("region", { name: "Reset the Dashboard for an online store?" })
      .getByRole("button", { name: "Reset to the starter" })
      .click();
    await expect(
      page.getByRole("status").filter({ hasText: "The Dashboard is now" }),
    ).toContainText("the starter for an online store");
    await expect(page).toHaveURL(/\/conversions\?dashboard=reset$/);
    await page.goto(overview);
    await expect(page.getByRole("heading", { name: "Targets" })).toBeVisible();
  });
}

test("a member reads a brand's settings but can't change them", async ({ page }, info) => {
  const made = await makeMemberBrand(`kind-member-${info.project.name}-${Date.now().toString(36)}`);
  test.skip(!made, "needs DATABASE_SYSTEM_URL to make a workspace the user is only a member of");
  if (!made) return;
  await page.goto(`/w/${made.slug}/b/${made.brandId}/settings`);
  await expect(page.getByText("Only owners and admins can change a brand.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
});

test("a slug already in use is refused, and what was typed stays", async ({ page }) => {
  await page.goto("/workspaces/new");
  await page.getByLabel("Workspace name").fill("Another demo");
  await page.getByLabel("Address").fill("demo");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(page.locator("#form-error")).toContainText("That address is taken");
  await expect(page.getByLabel("Address")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Workspace name")).toHaveValue("Another demo");
  await expect(page.getByLabel("Workspace name")).not.toHaveAttribute("aria-invalid", "true");
});

test("a member can't add brands", async ({ page }, info) => {
  const slug = await makeMemberWorkspace(`member-${info.project.name}-${Date.now().toString(36)}`);
  test.skip(!slug, "needs DATABASE_SYSTEM_URL to make a workspace the user is only a member of");
  await page.goto(`/w/${slug}`);
  await expect(page.getByText("No brands yet")).toBeVisible();
  await expect(page.getByRole("link", { name: "Add a brand" })).toHaveCount(0);
  await page.goto(`/w/${slug}/brands/new`);
  await expect(
    page.getByText("Only the workspace's owners and admins can add brands."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add brand" })).toHaveCount(0);
});

test("the workspace switcher leads on to creating another", async ({ page }, info) => {
  // The switcher is in the sidebar from 1024 px, and in the menu on a phone.
  await page.goto("/w/demo");
  const nav = info.project.name === "create-phone" ? await openMenu(page) : page;
  await nav.getByRole("link", { name: /^Demo \(/ }).click();
  await expect(page.getByRole("link", { name: "Create a workspace" })).toBeVisible();
});

for (const theme of ["light", "dark"] as const) {
  test(`the create forms are accessible in ${theme} mode, errors included`, async ({
    page,
  }, info) => {
    await useTheme(page, theme);
    await page.goto("/workspaces/new");
    await expect(page.getByRole("heading", { level: 1, name: "Create a workspace" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `workspace-new-${theme}`);
    await page.getByLabel("Workspace name").fill("Bad address");
    await page.getByLabel("Address").fill("-nope-");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.locator("#form-error")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `workspace-new-error-${theme}`);

    const slug = freshSlug(info, theme);
    await createWorkspace(page, "Northwind Agency", slug);
    await expect(page.getByText("No brands yet")).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `brands-empty-${theme}`);
    await page.goto(`/w/${slug}/brands/new`);
    await expect(page.getByRole("heading", { level: 1, name: "Add a brand" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `brand-new-${theme}`);

    await page.getByLabel("Brand name").fill("Harbor Tea");
    await page.getByRole("button", { name: "Add brand" }).click();
    await expect(page).toHaveURL(new RegExp(`/w/${slug}/b/[0-9a-f-]{36}$`));
    await followMenuLink(page, "Settings");
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `brand-settings-${theme}`);
  });
}

test("a lead generation brand's Conversions page offers the key events its analytics reported, with no ad accounts", async ({
  page,
}, info) => {
  const slug = freshSlug(info, "events");
  await createWorkspace(page, "Events Test", slug);
  await page.goto(`/w/${slug}/brands/new`);
  await page.getByLabel("Brand name").fill("Quotes Test");
  await page.getByRole("radio", { name: /Lead generation/ }).check();
  await page.getByRole("button", { name: "Add brand" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/b/[0-9a-f-]{36}$`));
  const brandId = page.url().split("/").at(-1) ?? "";
  test.skip(!(await seedKeyEvents(brandId, ["sign_up", "purchase"])), "needs DATABASE_SYSTEM_URL");

  // Its only source is GA4: no ad accounts, and the lead events still show.
  await page.goto(`/w/${slug}/b/${brandId}/conversions`);
  await expect(page.getByRole("heading", { name: "No ad accounts in reports" })).toBeVisible();
  const card = page.getByRole("region", { name: "Lead events from Google Analytics" });
  await expect(card).toBeVisible();
  const events = card.getByRole("group", { name: /Key events from Google Analytics/ });
  await expect(events.getByRole("checkbox", { name: "sign_up" })).toBeVisible();
  await expect(events.getByRole("checkbox", { name: "purchase" })).toBeVisible();
  // The month picker is a form of its own: the lead events save apart from it.
  await expect(page.getByRole("button", { name: "Show" })).toBeVisible();
  for (const theme of ["light", "dark"] as const) {
    await useTheme(page, theme);
    await page.reload();
    await expect(card).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `conversions-lead-events-${theme}`);
  }

  // A reported name typed in ticks its box rather than adding a chip; a bad one is refused there.
  await page.getByLabel("Add an event name").fill("sign_up");
  await page.getByLabel("Add an event name").press("Enter");
  await expect(events.getByRole("checkbox", { name: "sign_up" })).toBeChecked();
  await expect(page.getByRole("list", { name: "Other events" })).toHaveCount(0);
  await page.getByLabel("Add an event name").fill("not-a-name");
  await page.getByLabel("Add an event name").press("Enter");
  await expect(page.locator("#lead-error")).toContainText(`"not-a-name" isn't a GA4 event name`);
  await expect(page.getByLabel("Add an event name")).toHaveValue("not-a-name");
  // Saving with it still typed refuses it there too, rather than dropping it.
  await page.getByRole("button", { name: "Save leads" }).click();
  await expect(page.locator("#lead-error")).toContainText(`"not-a-name" isn't a GA4 event name`);

  // A good name typed but not added is saved with the rest.
  await page.getByLabel("Add an event name").fill("quote_call");
  await page.getByRole("button", { name: "Save leads" }).click();
  await expect(toast(page)).toHaveText("Leads saved. They now count these events.");
  await page.reload();
  await expect(events.getByRole("checkbox", { name: "sign_up" })).toBeChecked();
  await expect(events.getByRole("checkbox", { name: "purchase" })).not.toBeChecked();
  await expect(page.getByRole("list", { name: "Other events" })).toContainText("quote_call");
});

async function createBrand(page: Page, slug: string, name: string): Promise<string> {
  await page.goto(`/w/${slug}/brands/new`);
  await page.getByLabel("Brand name").fill(name);
  await page.getByRole("button", { name: "Add brand" }).click();
  await expect(page).toHaveURL(new RegExp(`/w/${slug}/b/[0-9a-f-]{36}$`));
  return page.url().split("/").at(-1) ?? "";
}

test("fields copy from one brand to another, and one becomes the workspace's", async ({
  page,
}, info) => {
  const slug = freshSlug(info, "copy");
  await createWorkspace(page, "Copy Test", slug);
  const first = await createBrand(page, slug, "First Brand");
  const second = await createBrand(page, slug, "Second Brand");

  // The first brand gets a field of its own.
  await page.goto(`/w/${slug}/b/${first}/fields`);
  const dialog = page.getByRole("dialog", { name: "New field" });
  await clickUntilShown(page.getByRole("button", { name: "New field" }), dialog);
  await dialog.getByLabel("Name").fill("Channel");
  await dialog.getByLabel("Rule 1, condition 1: value").fill("search");
  await dialog.getByLabel("Then the value is: text").fill("Search");
  await dialog.getByRole("button", { name: "Save field" }).click();
  await expect(page.getByRole("region", { name: "Channel" })).toBeVisible();

  // The second copies it.
  await page.goto(`/w/${slug}/b/${second}/fields`);
  const copy = page.getByRole("dialog", { name: "Copy fields from a brand" });
  const copyFrom = page.getByRole("button", { name: "Copy from a brand" });
  await clickUntilShown(copyFrom, copy);
  await expect(copy.getByLabel("Brand", { exact: true })).toHaveValue(first);
  await screenshot(page, info, "fields-copy");
  await copy.getByRole("button", { name: "Copy fields" }).click();
  await expect(toast(page)).toHaveText("Copied 1 field.");
  await expect(copy).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Channel" })).toBeVisible();
  // Copying again keeps what's there unless asked to replace it.
  await clickUntilShown(copyFrom, copy);
  await copy.getByRole("button", { name: "Copy fields" }).click();
  await expect(toast(page)).toHaveText("Copied 0 fields. Kept 1 field this brand already had.");

  // The first makes its field the workspace's: it inherits it now, and the second's own copy
  // overrides it, with a way back to the workspace's.
  await page.goto(`/w/${slug}/b/${first}/fields`);
  const mine = page.getByRole("region", { name: "Channel" });
  // The first click asks to confirm, with the same button name, so it waits for "Not now".
  await clickUntilShown(
    mine.getByRole("button", { name: "Use for every brand" }),
    mine.getByRole("button", { name: "Not now" }),
  );
  await mine.getByRole("button", { name: "Use for every brand" }).click();
  await expect(mine.getByText("Workspace field")).toBeVisible();
  await page.goto(`/w/${slug}/b/${second}/fields`);
  const theirs = page.getByRole("region", { name: "Channel" });
  await expect(theirs.getByText("Changed for this brand")).toBeVisible();
  await clickUntilShown(
    theirs.getByRole("button", { name: "Reset to the workspace's" }),
    theirs.getByRole("button", { name: "Keep it" }),
  );
  await theirs.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(theirs.getByText("Workspace field")).toBeVisible();
});

test("an owner invites someone, who opens the link, makes an account and joins", async ({
  page,
  browser,
}, info) => {
  const slug = freshSlug(info, "team");
  await createWorkspace(page, "Team Test", slug);
  await page.goto(`/w/${slug}/settings/members`);
  await expect(page.getByRole("heading", { level: 1, name: "Members" })).toBeVisible();
  const people = page.getByRole("list", { name: "Members" });
  await expect(people.getByRole("listitem")).toHaveCount(1);
  // The only owner can't leave.
  await expect(people).toContainText("(you)");
  await expect(people.getByText("Leave…")).toHaveCount(0);

  const invitee = `${slug}@example.com`;
  // The button needs JavaScript; a click before hydration does nothing, so it tries again.
  const dialog = page.getByRole("dialog", { name: "Invite someone" });
  await expect(async () => {
    await page.getByRole("button", { name: "Invite someone" }).click();
    await expect(dialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await dialog.getByLabel("Email", { exact: true }).fill(invitee.toUpperCase());
  await dialog.getByLabel("Role", { exact: true }).selectOption("admin");
  await dialog.getByRole("button", { name: "Send invitation" }).click();
  const sent = page.getByRole("dialog", { name: `Invitation emailed to ${invitee}` });
  await expect(sent).toBeVisible();
  await expect(
    sent.getByRole("heading", { name: `Invitation emailed to ${invitee}` }),
  ).toBeFocused();
  const link = await sent.getByTestId("invite-link").textContent();
  expect(link).toMatch(new RegExp(`/invite/[A-Za-z0-9_-]{43}$`));
  // The email that arrived carries the same link, and names the workspace.
  const mail = await lastMailTo(invitee);
  expect(mail).toContain("Subject: ");
  expect(mail).toContain("Team Test");
  expect(mail).toContain(link ?? "missing");
  await expectAccessible(page);
  await screenshot(page, info, "members-invited");
  // Done puts the link away and lands on the invitation, marked New.
  await sent.getByRole("button", { name: "Done" }).click();
  const invitations = page.getByRole("list", { name: "Invitations" });
  await expect(invitations.getByText(invitee, { exact: true })).toBeFocused();
  await expect(invitations.getByRole("listitem").filter({ hasText: invitee })).toContainText("New");
  await expectAccessible(page);
  await screenshot(page, info, "members-waiting");

  // The invited person, signed out, in a browser of their own.
  const theirs = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const them = await theirs.newPage();
  const path = new URL(link ?? "").pathname;
  await them.goto(path);
  await expect(them.getByRole("heading", { level: 1 })).toHaveText("Join Team Test");
  await expect(them.getByText(`invited as admin, for ${invitee}`)).toBeVisible();
  await expectAccessible(them);
  await screenshot(them, info, "invite-signed-out");
  await them.getByRole("link", { name: "Create your account with a password" }).click();
  await expect(them.getByLabel("Email")).toHaveValue(invitee);
  await them.getByLabel("Your name").fill("Invited Person");
  await them.getByLabel("Password").fill("correct horse battery staple");
  await them.getByRole("button", { name: "Create account" }).click();
  // Back on the invitation, signed in as the address it's for.
  await expect(them).toHaveURL(new RegExp(`${path}$`));
  await them.getByRole("button", { name: "Join Team Test" }).click();
  await expect(them).toHaveURL(new RegExp(`/w/${slug}$`));
  // Their first visit opens the walkthrough (e2e/walkthrough.spec.ts): close it.
  const tour = them.getByRole("dialog", { name: "How Backcast works" });
  await expect(tour).toBeVisible();
  await closeFirstWalkthrough(them, () => tour.getByRole("button", { name: "Close" }).click());

  // The link works once.
  await them.goto(path);
  await expect(them.getByText("This invitation has already been used.")).toBeVisible();

  // As an admin they make an API key, which ends when they're removed (below).
  await them.goto(`/w/${slug}/settings/api-keys`);
  const keyDialog = them.getByRole("dialog", { name: "Make an API key" });
  await expect(async () => {
    await them.getByRole("button", { name: "Make a key" }).click();
    await expect(keyDialog).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await keyDialog.getByLabel("Name").fill("Their script");
  await keyDialog.getByRole("button", { name: "Make key" }).click();
  const shownKey = them.getByRole("dialog", { name: "Copy your key now" });
  const theirKey = (await shownKey.getByTestId("new-key-token").textContent()) ?? "";
  expect(theirKey).toMatch(/^bck_/);
  await shownKey.getByRole("button", { name: "Done" }).click();

  // With a workspace of their own, they're still offered the demo, on the workspace list the
  // workspace card leads to, in light and dark.
  const offer = them.getByRole("button", { name: "Open the demo workspace" });
  for (const theme of ["light", "dark"] as const) {
    await useTheme(them, theme);
    await them.goto("/?all");
    await expect(offer).toBeVisible();
    await expectAccessible(them);
    await screenshot(them, info, `workspaces-demo-offer-${theme}`);
  }
  // It adds them to the demo as a member, and isn't offered again.
  const report = await addDemoAuthoredReport(page.request, info.project.name);
  const admin = (await (await page.request.get("/api/auth/get-session")).json()) as {
    user: { name: string | null; email: string };
  };
  try {
    await clickUntilShown(offer, them.getByRole("heading", { level: 1, name: "Brands" }));
    await expect(them).toHaveURL(/\/w\/demo$/);
    await them.goto("/?all");
    await expect(
      them
        .getByRole("list", { name: "Workspaces" })
        .getByRole("listitem")
        .filter({ hasText: "Demo" }),
    ).toContainText("Member");
    await expect(offer).toHaveCount(0);

    // Anyone on the install can join the demo, so its members never see who else did: only
    // their own row on Members, and "Demo member" where a page names who saved something.
    await them.goto("/w/demo/settings/members");
    const demoPeople = them.getByRole("list", { name: "Members" }).getByRole("listitem");
    await expect(demoPeople).toHaveCount(1);
    await expect(demoPeople).toContainText("(you)");
    await expect(them.getByRole("heading", { name: "People (1)" })).toBeVisible();
    await them.goto(`/w/demo/b/${DEMO_BRAND_ID}/reports`);
    await expect(them.getByRole("link", { name: report })).toContainText("by Demo member");
    for (const who of [admin.user.email, admin.user.name].filter((w): w is string => !!w)) {
      await expect(them.locator("main")).not.toContainText(who);
    }
  } finally {
    await theirs.close();
    // Out of the demo again, so the demo's people stay the same run to run.
    await removeDemoAuthoredReport(info.project.name);
    await removeDemoMember(invitee);
  }

  // The owner sees them as an admin, and can take them out again.
  await page.goto(`/w/${slug}/settings/members`);
  await expect(people.getByRole("listitem")).toHaveCount(2);
  const row = people.getByRole("listitem").filter({ hasText: "Invited Person" });
  await expect(row).toContainText("Admin");
  await expect(page.getByRole("list", { name: "Invitations" })).toHaveCount(0);
  await row.getByText("Remove…").click();
  // The confirmation says what else stops working.
  await expect(row).toContainText("1 API key they made will stop working.");
  await expectAccessible(page);
  await screenshot(page, info, "members-remove-revokes");
  await row.getByRole("button", { name: "Remove Invited Person" }).click();
  await expect(people.getByRole("listitem")).toHaveCount(1);
  // Their key was revoked with them: it's listed as revoked, and the API turns it away.
  await page.goto(`/w/${slug}/settings/api-keys`);
  await expect(page.getByRole("listitem").filter({ hasText: "Their script" })).toContainText(
    "Revoked",
  );
  const refused = await page.request.post("/v1/query", {
    headers: { authorization: `Bearer ${theirKey}` },
    data: {},
  });
  expect(refused.status()).toBe(401);
});

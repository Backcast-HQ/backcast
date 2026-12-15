import { expect, test, type Page } from "@playwright/test";
import {
  DEMO_BRAND_ID,
  deleteFakeMetaConnections,
  makeDemoAdmin,
  unlinkFakeMetaConnection,
} from "./fixtures.ts";
import { expectAccessible, openPaste, screenshot, toast, useTheme } from "./support.ts";

// Picking the accounts a login reaches, against the fake Graph API in e2e/fake-meta.mjs: its
// tokens list invented ad accounts, and nothing reaches Meta. Each project ticks its own accounts,
// so the phone and desktop runs never race, and removes its connections when it's done.
const CONNECTIONS = `/w/demo/b/${DEMO_BRAND_ID}/connections`;

const PICKS = {
  phone: {
    search: "tea",
    names: ["E2E Tea House – Brand", "E2E Tea House – Catalog"],
    partial: "E2E Roasters – Wholesale",
    partialId: "act_9000000003",
    typed: "9000000098",
    typedName: "E2E Roasters – Unlisted 1",
    accounts: ["act_9000000004", "act_9000000005", "act_9000000003", "act_9000000098"],
  },
  desktop: {
    search: "bakery",
    names: ["E2E Bakery – Local", "E2E Bakery – Holiday"],
    partial: "E2E Roasters – Retargeting",
    partialId: "act_9000000002",
    typed: "9000000099",
    typedName: "E2E Roasters – Unlisted 2",
    accounts: ["act_9000000006", "act_9000000007", "act_9000000002", "act_9000000099"],
  },
} as const;

const picks = (project: string) => PICKS[project === "phone" ? "phone" : "desktop"];

/** Pastes one of the fake tokens and lands on the account picker. */
async function addFakeLogin(page: Page, token = "e2e-fake-meta-token"): Promise<void> {
  await page.goto(`${CONNECTIONS}/new?provider=meta-ads`);
  await openPaste(page);
  await page.getByLabel("Access token").fill(token);
  await page.getByRole("button", { name: "Check and continue" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Pick Meta Ads accounts" }),
  ).toBeVisible();
}

test.beforeAll(async ({ request }, info) => {
  await makeDemoAdmin(request);
  await deleteFakeMetaConnections(picks(info.project.name).accounts);
});

// eslint-disable-next-line no-empty-pattern
test.afterEach(async ({}, info) => {
  await deleteFakeMetaConnections(picks(info.project.name).accounts);
});

for (const theme of ["light", "dark"] as const) {
  test(`the account picker is accessible in ${theme} mode`, async ({ page }, info) => {
    await useTheme(page, theme);
    await addFakeLogin(page);
    await expect(page.getByRole("checkbox")).toHaveCount(8);
    // On a phone the list grows with the page, with no scroll box inside the scrolling page; wider,
    // a long list keeps a height of its own.
    await expect(page.locator("#account-list")).toHaveCSS(
      "overflow-y",
      info.project.name === "phone" ? "visible" : "auto",
    );
    await page.getByLabel("Search accounts").fill(picks(info.project.name).search);
    await expect(page.getByRole("checkbox")).toHaveCount(2);
    await page.getByRole("button", { name: "Tick these" }).click();
    await expect(page.getByText(/^2 of \d ticked · 2 shown$/)).toBeVisible();
    // An account in another zone says so at connect time, once, not later on every chart.
    // Rows the search hides stay in the page, so look only in the shown row.
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: picks(info.project.name).names[1] })
        .getByText("Counts its days in America/Los Angeles, not the brand's America/New York."),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "How Backcast counts days" })).toBeVisible();
    await expectAccessible(page);
    await screenshot(page, info, `connect-pick-${theme}`);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`ticking several accounts connects each as its own connection, in ${theme} mode`, async ({
    page,
  }, info) => {
    const { search, names } = picks(info.project.name);
    await useTheme(page, theme);
    await addFakeLogin(page);
    await page.getByLabel("Search accounts").fill(search);
    await page.getByRole("button", { name: "Tick these" }).click();
    // Clearing the search keeps what was ticked.
    await page.getByLabel("Search accounts").fill("");
    await expect(page.getByText(/^2 of \d ticked$/)).toBeVisible();
    for (const name of names) await expect(page.getByRole("checkbox", { name })).toBeChecked();
    await page.getByRole("button", { name: "Connect 2 accounts" }).click();
    // The list keeps its order, platform then name, so the new ones sit mid-list, below the fold on
    // a phone. The first is brought into view with focus on its name, both are marked New, and the
    // toast says what was connected. Then the address drops its ?added=.
    const list = page.getByRole("list", { name: "Connections" });
    // The first of them in the list's order, which sorts by name.
    const [top = "", next = ""] = [...names].sort();
    const first = list.locator("> li").filter({ hasText: top });
    await expect(first.getByRole("heading", { level: 2, name: top })).toBeFocused();
    await expect(first).toBeInViewport();
    for (const name of names) {
      const card = list.locator("> li").filter({ hasText: name });
      await expect(card.getByText("New", { exact: true })).toBeVisible();
      // Not synced yet, and nothing for the person to do: the worker starts it.
      await expect(card.getByText("Not synced yet", { exact: true })).toBeVisible();
      await expect(
        card.getByText("Its first sync starts on its own within a few minutes."),
      ).toBeVisible();
    }
    await expect(toast(page)).toHaveText(
      `Connected 2 accounts: ${top} and ${next}. They're marked New in the list.`,
    );
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    // Only these are marked.
    await expect(list.getByText("New", { exact: true })).toHaveCount(2);
    await expectAccessible(page);
    await screenshot(page, info, `connections-added-${theme}`, { fullPage: false });
    // A reload forgets them.
    await page.reload();
    await expect(list.getByRole("heading", { level: 2, name: names[0] })).toBeVisible();
    await expect(list.getByText("New", { exact: true })).toHaveCount(0);
  });
}

test("Connect is disabled, with the reason beside it, until an account is ticked", async ({
  page,
}, info) => {
  await addFakeLogin(page);
  const connect = page.getByRole("button", { name: "Connect accounts" });
  await expect(connect).toBeDisabled();
  await expect(connect).toHaveAccessibleDescription("Tick at least one account to connect.");
  await expect(page.getByText("Tick at least one account to connect.")).toBeVisible();
  await page.getByRole("checkbox", { name: picks(info.project.name).partial }).check();
  const one = page.getByRole("button", { name: "Connect 1 account" });
  await expect(one).toBeEnabled();
  await expect(page.getByText("Tick at least one account to connect.")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`an account that fails is named, and the rest still connect, in ${theme} mode`, async ({
    page,
  }, info) => {
    const { partial, partialId } = picks(info.project.name);
    await useTheme(page, theme);
    await addFakeLogin(page);
    await page.getByRole("checkbox", { name: partial }).check();
    await page.getByRole("checkbox", { name: "E2E Roasters – Access removed" }).check();
    await page.getByRole("button", { name: "Connect 2 accounts" }).click();
    const status = page.getByRole("status").filter({ hasText: "accounts connected" });
    await expect(status).toContainText("1 of 2 accounts connected.");
    const results = page.getByRole("list", { name: "What happened" });
    await expect(results.getByRole("listitem").filter({ hasText: partial })).toContainText(
      "Connected",
    );
    await expect(results.getByRole("listitem").filter({ hasText: "Access removed" })).toContainText(
      "won't let them read that account",
    );
    // Only the one that failed stays ticked, to try again; the one that connected now says so, and
    // can't be ticked again or counted.
    await expect(
      page.getByRole("checkbox", { name: "E2E Roasters – Access removed" }),
    ).toBeChecked();
    const done = page.getByRole("checkbox", { name: partial });
    await expect(done).toBeDisabled();
    await expect(done).toHaveAccessibleName(/Connected.*Already connected with this login\./);
    await expect(page.getByRole("button", { name: "Connect 1 account" })).toBeEnabled();
    await page.getByRole("button", { name: "Tick all" }).click();
    await expect(done).toBeDisabled();
    await expect(page.getByRole("button", { name: /^Connect \d accounts$/ })).toBeVisible();
    await page.getByRole("button", { name: "Untick all" }).click();
    await page.getByRole("checkbox", { name: "E2E Roasters – Access removed" }).check();
    await expectAccessible(page);
    await screenshot(page, info, `connect-pick-partial-${theme}`);
    // The one that connected is a link away, marked New there.
    await page.getByRole("link", { name: "See the new connection" }).click();
    const card = page
      .getByRole("list", { name: "Connections" })
      .locator("> li")
      .filter({ hasText: partial });
    await expect(card.getByRole("heading", { level: 2, name: partial })).toBeFocused();
    await expect(card.getByText("New", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
    // Served by no other login, the account can still be ticked to add this login to it.
    await unlinkFakeMetaConnection(partialId);
    await page.goBack();
    await page.reload();
    const other = page.getByRole("checkbox", { name: partial });
    await expect(other).toBeEnabled();
    await expect(other).toHaveAccessibleName(/Connected.*Already connected\. Ticking it adds/);
  });
}

test("an ID typed by hand is checked with the platform, then connected", async ({ page }, info) => {
  const { typed, typedName } = picks(info.project.name);
  await addFakeLogin(page);
  await page.getByText("Type an account ID instead").click();
  const field = page.getByLabel("Ad account ID");
  await field.fill("not an id");
  await page.getByRole("button", { name: "Check and connect" }).click();
  await expect(page.locator("#typed-id-error")).toContainText(
    "That isn't a Meta Ads ad account id",
  );
  await expect(field).toHaveValue("not an id");
  await field.fill("9000000077");
  await page.getByRole("button", { name: "Check and connect" }).click();
  await expect(page.locator("#typed-id-error")).toContainText("won't let them read that account");
  await field.fill(typed);
  await page.getByRole("button", { name: "Check and connect" }).click();
  const card = page
    .getByRole("list", { name: "Connections" })
    .locator("> li")
    .filter({ hasText: typedName });
  await expect(card.getByRole("heading", { level: 2, name: typedName })).toBeFocused();
  await expect(card).toBeInViewport();
  await expect(card.getByText("New", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${CONNECTIONS}$`));
});

test("a login that lists no accounts says why, and offers typing the ID", async ({
  page,
}, info) => {
  await addFakeLogin(page, "e2e-fake-meta-empty");
  await expect(
    page.getByRole("heading", { level: 2, name: "Meta Ads listed no accounts for this login" }),
  ).toBeVisible();
  await expect(page.getByText(/assign them to the ad account/)).toBeVisible();
  await expect(page.getByLabel("Ad account ID")).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "connect-pick-empty");
});

test("a saved login is offered before signing in again", async ({ page }, info) => {
  await addFakeLogin(page);
  const picker = new URL(page.url()).pathname;
  await page.goto(`${CONNECTIONS}/new?provider=meta-ads`);
  const saved = page.getByRole("list", { name: "Saved logins" });
  await expect(saved).toBeVisible();
  // Its label can be the platform's name alone, so it says when it was saved, to the minute.
  await expect(saved.locator(`a[href="${picker}"]`)).toContainText(
    /[A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M · \d+ connections?/,
  );
  // Signing in or pasting stays available below.
  await expect(page.getByRole("heading", { level: 2, name: "Or add another login" })).toBeVisible();
  await openPaste(page);
  await expect(page.getByLabel("Access token")).toBeVisible();
  await expectAccessible(page);
  await screenshot(page, info, "connect-saved-login");
  await saved.locator(`a[href="${picker}"]`).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Pick Meta Ads accounts" }),
  ).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(8);
  await expect(
    page.getByText(/^Login: Meta Ads login · saved .+ · \d+ connections?$/),
  ).toBeVisible();
});
